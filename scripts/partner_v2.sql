-- =============================================================
--  파트너 가입 2판 + 고객센터 (2026-12-29)   ⚠️ "Run without RLS" 로 한 번만 실행
--  · 휴대폰(필수) / 사무실 전화(선택) 를 따로 받는다. phone = 지도에 보이는 번호(사무실이 있으면 사무실, 없으면 휴대폰)
--  · 아이디 찾기: 성함 + 휴대폰이 맞으면 아이디·이메일을 일부만 가려서 보여준다
--  · 고객센터 문의(inquiries)와 단지제보(apt_reports)를 매니저가 본다
-- =============================================================
begin;

alter table public.broker_accounts
  add column mobile     text not null default '',
  add column office_tel text not null default '';

-- 전화번호: 숫자만 남기고 보기 좋게 줄을 넣는다. 이상한 값이면 빈칸
create function public.tel_fmt(t text) returns text language sql immutable set search_path = '' as $$
  with d as (select regexp_replace(coalesce(t,''), '[^0-9]', '', 'g') n)
  select case
    when n ~ '^02[0-9]{7,8}$'  then regexp_replace(n, '^(02)([0-9]{3,4})([0-9]{4})$', '\1-\2-\3')
    when n ~ '^050[0-9]{8,9}$' then regexp_replace(n, '^(050[0-9])([0-9]{3,4})([0-9]{4})$', '\1-\2-\3')
    when n ~ '^0[0-9]{9,10}$'  then regexp_replace(n, '^(0[0-9]{2})([0-9]{3,4})([0-9]{4})$', '\1-\2-\3')
    when n ~ '^1[0-9]{7}$'     then regexp_replace(n, '^([0-9]{4})([0-9]{4})$', '\1-\2')
    else '' end from d $$;
update public.broker_accounts set mobile = case when public.tel_fmt(phone) ~ '^01' then public.tel_fmt(phone) else '' end, office_tel = case when public.tel_fmt(phone) ~ '^01' then '' else public.tel_fmt(phone) end;

-- 중복 확인: 같은 이메일로 가입하다 만 사람은 자기 아이디를 다시 쓸 수 있다
drop function public.check_login_id(text);
create function public.check_login_id(p_id text, p_email text default null) returns text
language sql stable security definer set search_path = '' as $fn$
  select case
    when p_id is null or p_id !~ '^[a-z][a-z0-9]{3,19}$' then 'bad'
    when p_id ~ '^(admin|manager|master|agugu|root|system|support|partner|operator|test)' then 'used'
    when exists (select 1 from public.broker_accounts b join auth.users u on u.id = b.user_id
                 where b.login_id = p_id
                   and (u.email_confirmed_at is not null or u.created_at > now() - interval '1 day')
                   and not (u.email_confirmed_at is null and p_email is not null and lower(u.email) = lower(btrim(p_email)))) then 'used'
    else 'ok' end
$fn$;
revoke all on function public.check_login_id(text,text) from public;
grant execute on function public.check_login_id(text,text) to anon, authenticated;

create or replace function public.broker_form_write(p_user uuid, p_email text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $fn$
declare la double precision; ln double precision; lid text := nullif(p->>'login_id',''); mb text; ot text;
begin
  begin la := (p->>'lat')::double precision; ln := (p->>'lng')::double precision; exception when others then la := null; ln := null; end;
  if la is null or ln is null or la not between 32 and 40 or ln not between 123 and 133 then la := null; ln := null; end if;
  mb := public.tel_fmt(coalesce(p->>'mobile', p->>'phone')); ot := public.tel_fmt(p->>'office_tel');
  if lid is not null and exists (select 1 from public.broker_accounts where user_id = p_user and login_id is not null) then lid := null; end if;  -- 아이디는 처음 한 번만 정한다
  if lid is not null then
    if public.check_login_id(lid, p_email) <> 'ok' then raise exception '이미 쓰는 아이디이거나 쓸 수 없는 아이디입니다'; end if;
    delete from auth.users u using public.broker_accounts b where b.login_id = lid and u.id = b.user_id and u.id <> p_user and u.email_confirmed_at is null;
  end if;
  insert into public.broker_accounts as b (user_id, email, login_id, name, phone, mobile, office_tel, office_name, reg_no, biz_no, addr, addr_detail, lat, lng, agree_version, marketing_agreed)
  values (p_user, left(coalesce(p_email,''),200), lid, public.clean_txt(p->>'name',50), coalesce(nullif(ot,''), mb), mb, ot,
          public.clean_txt(p->>'office_name',80), public.clean_txt(p->>'reg_no',50), public.clean_txt(p->>'biz_no',30),
          public.clean_txt(p->>'addr',200), public.clean_txt(p->>'addr_detail',100), la, ln,
          left(p->>'agree_version',20), coalesce(p->>'marketing_agreed','') = 'true')
  on conflict (user_id) do update set
    login_id = coalesce(b.login_id, excluded.login_id),
    name = excluded.name, phone = excluded.phone, mobile = excluded.mobile, office_tel = excluded.office_tel,
    office_name = excluded.office_name, reg_no = excluded.reg_no, biz_no = excluded.biz_no,
    addr = excluded.addr, addr_detail = excluded.addr_detail, lat = excluded.lat, lng = excluded.lng,
    marketing_agreed = excluded.marketing_agreed,
    status = 'pending', reject_memo = null, updated_at = now()
  where b.status <> 'approved';
end $fn$;
revoke all on function public.broker_form_write(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.save_my_application(p jsonb) returns text
language plpgsql security definer set search_path = '' as $fn$
declare uid uuid := (select auth.uid()); st text; em text;
begin
  if uid is null then raise exception '로그인이 필요합니다'; end if;
  if btrim(coalesce(p->>'name',''))='' or btrim(coalesce(p->>'office_name',''))=''
     or btrim(coalesce(p->>'reg_no',''))='' or btrim(coalesce(p->>'addr',''))='' then raise exception '필수 항목이 비어 있습니다'; end if;
  if public.tel_fmt(coalesce(p->>'mobile', p->>'phone')) !~ '^01[016789]-' then raise exception '휴대폰 번호를 확인해 주세요'; end if;
  if btrim(coalesce(p->>'office_tel',''))<>'' and public.tel_fmt(p->>'office_tel')='' then raise exception '사무실 전화번호를 확인해 주세요'; end if;
  select status into st from public.broker_accounts where user_id = uid;
  if st = 'approved' then raise exception '승인된 뒤에는 직접 바꿀 수 없습니다. 고객센터로 알려주세요'; end if;
  select email into em from auth.users where id = uid;
  -- 방금 메일 인증을 마친 사람은, 가입을 다시 하면서 고른 새 아이디로 바꿀 수 있다
  if coalesce(p->>'first','')='1' and nullif(p->>'login_id','') is not null and st = 'pending'
     and exists (select 1 from auth.users where id = uid and email_confirmed_at > now() - interval '10 minutes') then
    if exists (select 1 from public.broker_accounts where user_id = uid and login_id is distinct from p->>'login_id') then
      if public.check_login_id(p->>'login_id', em) <> 'ok' then raise exception '이미 쓰는 아이디이거나 쓸 수 없는 아이디입니다'; end if;
      update public.broker_accounts set login_id = null where user_id = uid;
    end if;
  end if;
  perform public.broker_form_write(uid, em, p);
  return 'pending';
end $fn$;

-- 아이디 찾기: 성함 + 휴대폰. 가려서 돌려주고, 같은 곳에서 15분에 10번까지만
create function public.find_login_id(p_name text, p_mobile text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $fn$
declare ip text; kk text; mb text := public.tel_fmt(p_mobile); n int; r jsonb;
begin
  begin ip := current_setting('request.headers', true)::json->>'cf-connecting-ip'; exception when others then ip := null; end;
  kk := 'find:'||coalesce(left(ip,60),'-');
  delete from public.login_tries where since < now() - interval '15 minutes';
  insert into public.login_tries as t (k, fails) values (kk, 1) on conflict (k) do update set fails = t.fails + 1 returning fails into n;
  if n > 10 then return jsonb_build_object('lock', true); end if;
  if mb = '' or btrim(coalesce(p_name,'')) = '' then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', left(b.login_id,3)||repeat('*', greatest(length(b.login_id)-4,1))||right(b.login_id,1),
      'email', left(split_part(b.email,'@',1),2)||'***@'||split_part(b.email,'@',2),
      'at', to_char(b.created_at at time zone 'Asia/Seoul','YYYY-MM-DD'))), '[]'::jsonb) into r
  from public.broker_accounts b join auth.users u on u.id = b.user_id
  where b.login_id is not null and u.email_confirmed_at is not null and b.mobile = mb and replace(b.name,' ','') = replace(p_name,' ','');
  return r;
end $fn$;
revoke all on function public.find_login_id(text,text) from public;
grant execute on function public.find_login_id(text,text) to anon, authenticated;

-- ── 고객센터 ────────────────────────────────────────────────
create table public.inquiries (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('use','price','partner','ad','privacy','etc')),
  body       text not null,
  name       text not null default '',
  contact    text not null default '',
  status     text not null default 'new' check (status in ('new','doing','done')),
  memo       text not null default '',
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index inquiries_created_idx on public.inquiries (created_at desc);
alter table public.inquiries enable row level security;
revoke all on public.inquiries from anon, authenticated;
grant select on public.inquiries to authenticated;
create policy inquiries_read on public.inquiries for select to authenticated using ((select public.is_manager()));

create function public.submit_inquiry(p jsonb) returns text
language plpgsql volatile security definer set search_path = '' as $fn$
declare ip text; kk text; n int; b text := btrim(coalesce(p->>'body',''));
begin
  if coalesce(p->>'kind','') not in ('use','price','partner','ad','privacy','etc') then raise exception '문의 종류를 골라주세요'; end if;
  if length(b) < 5 then raise exception '내용을 조금 더 적어주세요'; end if;
  if coalesce(p->>'agree','') <> 'true' and btrim(coalesce(p->>'contact',''))<>'' then raise exception '연락처를 남기려면 개인정보 동의가 필요합니다'; end if;
  begin ip := current_setting('request.headers', true)::json->>'cf-connecting-ip'; exception when others then ip := null; end;
  kk := 'ask:'||coalesce(left(ip,60),'-');
  delete from public.inquiries where status = 'done' and done_at < now() - interval '1 year';   -- 처리 끝난 문의는 1년 뒤 지운다(개인정보처리방침)
  delete from public.login_tries where since < now() - interval '15 minutes';
  insert into public.login_tries as t (k, fails) values (kk, 1) on conflict (k) do update set fails = t.fails + 1 returning fails into n;
  if n > 5 then raise exception '문의가 많습니다. 15분 뒤에 다시 보내주세요'; end if;
  insert into public.inquiries (kind, body, name, contact) values (p->>'kind', left(b,2000), public.clean_txt(p->>'name',50), public.clean_txt(p->>'contact',100));
  return 'ok';
end $fn$;
revoke all on function public.submit_inquiry(jsonb) from public;
grant execute on function public.submit_inquiry(jsonb) to anon, authenticated;

-- ── 단지제보: 매니저가 보고 처리한다 ─────────────────────────
alter table public.apt_reports
  add column manager_memo text not null default '',
  add column done_at timestamptz,
  add constraint apt_reports_len check (length(apt_name) <= 200 and length(coalesce(addr,'')) <= 300 and length(coalesce(memo,'')) <= 2000) not valid;
revoke all on public.apt_reports from anon, authenticated;
grant insert (apt_name, addr, memo, status) on public.apt_reports to anon, authenticated;
grant select on public.apt_reports to authenticated;
drop policy if exists apt_reports_insert on public.apt_reports;
create policy apt_reports_insert on public.apt_reports for insert to anon, authenticated with check (status = 'new');
create policy apt_reports_read on public.apt_reports for select to authenticated using ((select public.is_manager()));

create function public.manager_ticket(p_src text, p_id uuid, p_status text, p_memo text) returns void
language plpgsql security definer set search_path = '' as $fn$
begin
  if not public.is_manager() then raise exception '권한이 없습니다'; end if;
  if p_status not in ('new','doing','done') then raise exception '상태가 올바르지 않습니다'; end if;
  if p_src = 'report' then
    update public.apt_reports set status=p_status, manager_memo=left(coalesce(p_memo,''),1000), done_at=case when p_status='done' then coalesce(done_at,now()) end where id=p_id;
  elsif p_src = 'ask' then
    update public.inquiries set status=p_status, memo=left(coalesce(p_memo,''),1000), done_at=case when p_status='done' then coalesce(done_at,now()) end where id=p_id;
  else raise exception '종류가 올바르지 않습니다'; end if;
  if not found then raise exception '찾을 수 없습니다'; end if;
end $fn$;

create function public.manager_ticket_delete(p_src text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $fn$
begin
  if not public.is_manager() then raise exception '권한이 없습니다'; end if;
  if p_src = 'report' then delete from public.apt_reports where id=p_id;
  elsif p_src = 'ask' then delete from public.inquiries where id=p_id; end if;
end $fn$;
revoke all on function public.manager_ticket(text,uuid,text,text), public.manager_ticket_delete(text,uuid) from public, anon;
grant execute on function public.manager_ticket(text,uuid,text,text), public.manager_ticket_delete(text,uuid) to authenticated;

commit;
