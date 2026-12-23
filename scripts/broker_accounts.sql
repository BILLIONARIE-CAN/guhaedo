-- =============================================================
--  중개사 가입 · 서류 · 승인 (2026-12-23)   ⚠️ "Run without RLS" 로 실행
--
--  [구조]
--   broker_accounts : 가입 신청서(이메일·등록번호·서류 등 개인정보). 본인과 매니저만 본다.
--   brokers         : 지도에 나가는 공개 정보(사무소명·전화·주소·위치). 승인되면 여기로 복사된다.
--   broker-docs     : 서류 사진 보관함(비공개). 파일은 사람마다 reg(개설등록증)·biz(사업자등록증) 두 개뿐.
--  [원칙] 중개사는 자기 신청서를 직접 고칠 수 없고, 아래 함수로만 고친다 → 스스로 '승인' 으로 못 바꾼다.
-- =============================================================
begin;

create table public.broker_accounts (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text not null default '',
  name         text not null default '',
  phone        text not null default '',
  office_name  text not null default '',
  reg_no       text not null default '',
  biz_no       text not null default '',
  addr         text not null default '',
  addr_detail  text not null default '',
  lat          double precision,
  lng          double precision,
  doc_reg_at   timestamptz,
  doc_biz_at   timestamptz,
  status       text not null default 'pending' check (status in ('pending','approved','rejected')),
  reject_memo  text,
  broker_id    uuid references public.brokers(id) on delete set null,
  reviewed_at  timestamptz,
  agree_version    text,
  agreed_at        timestamptz not null default now(),
  marketing_agreed boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.broker_accounts enable row level security;
revoke all on public.broker_accounts from anon, authenticated;
grant select on public.broker_accounts to authenticated;
create policy broker_accounts_read on public.broker_accounts for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_manager()));

-- 이름·주소는 나중에 사이트 화면에 그대로 찍힌다 → 화면을 망가뜨리는 글자(꺾쇠·따옴표 등)는 저장할 때 뺀다
create function public.clean_txt(t text, n int) returns text language sql immutable set search_path = '' as
$$ select left(btrim(regexp_replace(coalesce(t,''), '[<>"''`\\[:cntrl:]]', '', 'g')), n) $$;

-- 신청서 내용 채우기 (가입·수정 공용). 길이를 제한해 이상한 값이 못 들어오게 한다.
create function public.broker_form_write(p_user uuid, p_email text, p jsonb) returns void
language plpgsql security definer set search_path = '' as $fn$
declare la double precision; ln double precision;
begin
  begin la := (p->>'lat')::double precision; ln := (p->>'lng')::double precision; exception when others then la := null; ln := null; end;
  if la is null or ln is null or la not between 32 and 40 or ln not between 123 and 133 then la := null; ln := null; end if;
  insert into public.broker_accounts as b (user_id, email, name, phone, office_name, reg_no, biz_no, addr, addr_detail, lat, lng, agree_version, marketing_agreed)
  values (p_user, left(coalesce(p_email,''),200), public.clean_txt(p->>'name',50), public.clean_txt(p->>'phone',30),
          public.clean_txt(p->>'office_name',80), public.clean_txt(p->>'reg_no',50), public.clean_txt(p->>'biz_no',30),
          public.clean_txt(p->>'addr',200), public.clean_txt(p->>'addr_detail',100), la, ln,
          left(p->>'agree_version',20), coalesce(p->>'marketing_agreed','') = 'true')
  on conflict (user_id) do update set
    name = excluded.name, phone = excluded.phone, office_name = excluded.office_name, reg_no = excluded.reg_no, biz_no = excluded.biz_no,
    addr = excluded.addr, addr_detail = excluded.addr_detail, lat = excluded.lat, lng = excluded.lng,
    status = 'pending', reject_memo = null, updated_at = now()
  where b.status <> 'approved';
end $fn$;
revoke all on function public.broker_form_write(uuid, text, jsonb) from public, anon, authenticated;

-- 새 계정이 생길 때 (가입 화면에서 온 것만)
create or replace function public.handle_new_broker() returns trigger
language plpgsql security definer set search_path = '' as $fn$
begin
  if coalesce(new.raw_user_meta_data->>'signup_type','') = 'broker' then
    perform public.broker_form_write(new.id, new.email, new.raw_user_meta_data);
  end if;
  return new;
end $fn$;

-- 본인: 신청서 저장(수정·재신청, 이미 있는 계정으로 신청)
create function public.save_my_application(p jsonb) returns text
language plpgsql security definer set search_path = '' as $fn$
declare uid uuid := (select auth.uid()); st text;
begin
  if uid is null then raise exception '로그인이 필요합니다'; end if;
  if btrim(coalesce(p->>'name',''))='' or btrim(coalesce(p->>'phone',''))='' or btrim(coalesce(p->>'office_name',''))=''
     or btrim(coalesce(p->>'reg_no',''))='' or btrim(coalesce(p->>'addr',''))='' then raise exception '필수 항목이 비어 있습니다'; end if;
  select status into st from public.broker_accounts where user_id = uid;
  if st = 'approved' then raise exception '승인된 뒤에는 직접 바꿀 수 없습니다. 문의해 주세요'; end if;
  perform public.broker_form_write(uid, (select email from auth.users where id = uid), p);
  return 'pending';
end $fn$;

-- 서류가 실제로 올라와 있는지 보관함을 직접 보고 기록한다
create function public.sync_broker_docs(p_user uuid default null) returns void
language plpgsql security definer set search_path = '' as $fn$
declare uid uuid := (select auth.uid());
begin
  if p_user is not null and p_user <> uid then
    if not public.is_manager() then raise exception '권한이 없습니다'; end if;
    uid := p_user;
  end if;
  update public.broker_accounts set
    doc_reg_at = (select max(coalesce(o.updated_at,o.created_at)) from storage.objects o where o.bucket_id='broker-docs' and o.name = uid::text||'/reg'),
    doc_biz_at = (select max(coalesce(o.updated_at,o.created_at)) from storage.objects o where o.bucket_id='broker-docs' and o.name = uid::text||'/biz')
  where user_id = uid;
end $fn$;

-- 매니저: 승인(다시 누르면 공개 정보와 위치를 고친다)
create function public.manager_approve_broker(p_user uuid, p_lat double precision, p_lng double precision, p_show boolean) returns uuid
language plpgsql security definer set search_path = '' as $fn$
declare a public.broker_accounts; bid uuid;
begin
  if not public.is_manager() then raise exception '권한이 없습니다'; end if;
  select * into a from public.broker_accounts where user_id = p_user for update;
  if a.user_id is null then raise exception '신청서를 찾을 수 없습니다'; end if;
  if p_show and (p_lat is null or p_lng is null) then raise exception '지도에 표시하려면 위치를 먼저 정해주세요'; end if;
  bid := a.broker_id;
  if bid is null then
    insert into public.brokers (name, phone, addr, lat, lng, active)
    values (a.office_name, a.phone, btrim(a.addr||' '||a.addr_detail), p_lat, p_lng, p_show) returning id into bid;
  elsif a.status = 'approved' then   -- 이미 승인된 곳: 위치와 표시 여부만 (이름·전화는 '중개사·업체·배너' 탭에서 고친 걸 존중)
    update public.brokers set lat=p_lat, lng=p_lng, active=p_show where id = bid;
  else
    update public.brokers set name=a.office_name, phone=a.phone, addr=btrim(a.addr||' '||a.addr_detail), lat=p_lat, lng=p_lng, active=p_show where id = bid;
  end if;
  update public.broker_accounts set status='approved', reject_memo=null, broker_id=bid, lat=p_lat, lng=p_lng, reviewed_at=now(), updated_at=now() where user_id = p_user;
  insert into public.audit_log(actor, action, target, target_id) values ('매니저', case when a.status='approved' then 'broker.update' else 'broker.approve' end, a.office_name, p_user::text);
  return bid;
end $fn$;

-- 매니저: 거절 (이미 승인된 사람이면 지도에서도 내린다)
create function public.manager_reject_broker(p_user uuid, p_memo text) returns void
language plpgsql security definer set search_path = '' as $fn$
declare a public.broker_accounts;
begin
  if not public.is_manager() then raise exception '권한이 없습니다'; end if;
  if btrim(coalesce(p_memo,''))='' then raise exception '사유를 적어주세요'; end if;
  update public.broker_accounts set status='rejected', reject_memo=left(btrim(p_memo),500), reviewed_at=now(), updated_at=now() where user_id=p_user returning * into a;
  if a.user_id is null then raise exception '신청서를 찾을 수 없습니다'; end if;
  if a.broker_id is not null then update public.brokers set active=false where id=a.broker_id; end if;
  insert into public.audit_log(actor, action, target, target_id) values ('매니저','broker.reject', a.office_name, p_user::text);
end $fn$;

-- 매니저: 소개·문의 페이지에 나오는 '운영 사무소' 로 정하기 / 내리기
create function public.manager_set_operator(p_user uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $fn$
declare a public.broker_accounts; oid bigint;
begin
  if not public.is_manager() then raise exception '권한이 없습니다'; end if;
  select * into a from public.broker_accounts where user_id=p_user and status='approved';
  if a.user_id is null then raise exception '승인된 중개사만 정할 수 있습니다'; end if;
  update public.offices set is_primary=false where is_primary;
  if not p_on then delete from public.offices where reg_no=a.reg_no; return; end if;
  select id into oid from public.offices where reg_no=a.reg_no limit 1;
  if oid is null then insert into public.offices(name, reg_no) values (a.office_name, a.reg_no) returning id into oid; end if;
  update public.offices set name=a.office_name, ceo=a.name, biz_no=nullif(a.biz_no,''), addr=btrim(a.addr||' '||a.addr_detail), tel=a.phone, email=a.email, is_primary=true, updated_at=now() where id=oid;
  insert into public.audit_log(actor, action, target, target_id) values ('매니저','office.operator', a.office_name, p_user::text);
end $fn$;

-- 본인: 탈퇴 (서류 파일은 화면이 먼저 지운다. 남아 있으면 막는다)
create function public.delete_my_broker_account() returns void
language plpgsql security definer set search_path = '' as $fn$
declare uid uuid := (select auth.uid()); a public.broker_accounts;
begin
  select * into a from public.broker_accounts where user_id=uid;
  if a.user_id is null then raise exception '중개사 계정이 아닙니다'; end if;
  if exists (select 1 from storage.objects where bucket_id='broker-docs' and name in (uid::text||'/reg', uid::text||'/biz')) then raise exception '서류 삭제가 아직 안 끝났습니다. 다시 시도해 주세요'; end if;
  delete from public.broker_accounts where user_id=uid;
  -- 승인받았던 본인 것만. (남의 등록번호로 가입했다 탈퇴해서 남의 사무소 표시를 지우지 못하게)
  if a.broker_id is not null and not exists (select 1 from public.broker_accounts where reg_no=a.reg_no) then delete from public.offices where reg_no=a.reg_no; end if;
  if a.broker_id is not null then delete from public.broker_apts where broker_id=a.broker_id; delete from public.brokers where id=a.broker_id; end if;
  if not public.is_manager() then delete from auth.users where id=uid; end if;   -- 매니저 겸용 계정은 로그인은 남긴다
end $fn$;

do $x$ declare f text; begin
  foreach f in array array['save_my_application(jsonb)','sync_broker_docs(uuid)','manager_approve_broker(uuid,double precision,double precision,boolean)','manager_reject_broker(uuid,text)','manager_set_operator(uuid,boolean)','delete_my_broker_account()'] loop
    execute 'revoke all on function public.'||f||' from public, anon';
    execute 'grant execute on function public.'||f||' to authenticated';
  end loop; end $x$;

-- 서류 보관함 (비공개, 5MB, 사진·PDF 만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('broker-docs','broker-docs', false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf']);
create policy broker_docs_insert on storage.objects for insert to authenticated with check (
  bucket_id='broker-docs' and name in ((select auth.uid())::text||'/reg', (select auth.uid())::text||'/biz')
  and exists (select 1 from public.broker_accounts b where b.user_id=(select auth.uid()) and b.status<>'approved'));
create policy broker_docs_update on storage.objects for update to authenticated using (
  bucket_id='broker-docs' and name in ((select auth.uid())::text||'/reg', (select auth.uid())::text||'/biz')
  and exists (select 1 from public.broker_accounts b where b.user_id=(select auth.uid()) and b.status<>'approved'));
create policy broker_docs_read on storage.objects for select to authenticated using (
  bucket_id='broker-docs' and (name in ((select auth.uid())::text||'/reg', (select auth.uid())::text||'/biz') or (select public.is_manager())));
create policy broker_docs_delete on storage.objects for delete to authenticated using (
  bucket_id='broker-docs' and (name in ((select auth.uid())::text||'/reg', (select auth.uid())::text||'/biz') or (select public.is_manager())));

-- 지도에 나가는 brokers 표: 손님에게는 '켜진 것'의 '보여줄 칸'만 (메모·만료일 등은 안 보임)
drop policy brokers_read on public.brokers;
create policy brokers_read on public.brokers for select to anon using (active);
revoke select on public.brokers from anon;
grant select (id, name, phone, photo, lat, lng, addr, active) on public.brokers to anon;
commit;
