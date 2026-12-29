-- =============================================================
--  파트너 3판 (2026-12-29)   ⚠️ "Run without RLS" 로 한 번만 실행
--  · 승인된 중개사도 '아직 안 올린' 서류는 올릴 수 있다 (이미 있는 것은 못 바꾼다)
--  · 매니저: 회원 정보 고치기 / 계정 찾아주기(로그인 이메일 바꾸기)
--  · 회원 탈퇴: 신청하면 지도에서 바로 내려가고, 7일 동안 취소할 수 있다. 7일이 지나면 scripts/run_job.mjs 가 서류와 계정을 지운다
-- =============================================================
begin;
drop policy broker_docs_insert on storage.objects;
create policy broker_docs_insert on storage.objects for insert to authenticated with check (
  bucket_id='broker-docs' and name in ((select auth.uid())::text||'/reg', (select auth.uid())::text||'/biz')
  and exists (select 1 from public.broker_accounts b where b.user_id=(select auth.uid())
    and (b.status<>'approved' or (objects.name like '%/reg' and b.doc_reg_at is null) or (objects.name like '%/biz' and b.doc_biz_at is null))));

-- 매니저: 회원 정보 고치기. 지도에 나가는 정보와 운영 사무소 정보도 같이 바뀐다
create function public.manager_edit_broker(p_user uuid, p jsonb) returns void
language plpgsql security definer set search_path = '' as $fn$
declare o public.broker_accounts; a public.broker_accounts; mb text := public.tel_fmt(p->>'mobile'); ot text := public.tel_fmt(p->>'office_tel');
begin
  if not public.is_manager() then raise exception '권한이 없습니다'; end if;
  if btrim(coalesce(p->>'name',''))='' or btrim(coalesce(p->>'office_name',''))='' or btrim(coalesce(p->>'reg_no',''))='' or btrim(coalesce(p->>'addr',''))='' then raise exception '성함·사무소명·등록번호·주소는 비울 수 없습니다'; end if;
  if mb !~ '^01[016789]-' then raise exception '휴대폰 번호를 확인해 주세요'; end if;
  if btrim(coalesce(p->>'office_tel',''))<>'' and ot='' then raise exception '사무실 전화번호를 확인해 주세요'; end if;
  select * into o from public.broker_accounts where user_id=p_user for update;
  if o.user_id is null then raise exception '회원을 찾을 수 없습니다'; end if;
  update public.broker_accounts set name=public.clean_txt(p->>'name',50), mobile=mb, office_tel=ot, phone=coalesce(nullif(ot,''),mb),
    office_name=public.clean_txt(p->>'office_name',80), reg_no=public.clean_txt(p->>'reg_no',50), biz_no=public.clean_txt(p->>'biz_no',30),
    addr=public.clean_txt(p->>'addr',200), addr_detail=public.clean_txt(p->>'addr_detail',100), updated_at=now()
  where user_id=p_user returning * into a;
  if a.broker_id is not null then update public.brokers set name=a.office_name, phone=a.phone, addr=btrim(a.addr||' '||a.addr_detail) where id=a.broker_id; end if;
  if a.status='approved' then update public.offices set name=a.office_name, ceo=a.name, reg_no=a.reg_no, biz_no=nullif(a.biz_no,''), addr=btrim(a.addr||' '||a.addr_detail), tel=a.phone, updated_at=now() where reg_no=o.reg_no; end if;
  insert into public.audit_log(actor, action, target, target_id) values ('매니저','broker.edit', a.office_name, p_user::text);
end $fn$;

-- 매니저: 이메일도 비밀번호도 못 쓰는 회원을 찾아줄 때. 새 이메일로 바꾸고, 옛 비밀번호와 로그인 중인 기기는 모두 끊는다
create function public.manager_change_email(p_user uuid, p_email text) returns text
language plpgsql security definer set search_path = '' as $fn$
declare em text := lower(btrim(coalesce(p_email,''))); a public.broker_accounts;
begin
  if not public.is_manager() then raise exception '권한이 없습니다'; end if;
  if em !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]{2,}$' or length(em) > 200 then raise exception '이메일 주소를 확인해 주세요'; end if;
  if exists (select 1 from public.managers where user_id=p_user) then raise exception '매니저 계정은 여기서 바꿀 수 없습니다'; end if;
  select * into a from public.broker_accounts where user_id=p_user for update;
  if a.user_id is null then raise exception '회원을 찾을 수 없습니다'; end if;
  if exists (select 1 from auth.users where lower(email)=em and id<>p_user) then raise exception '이미 다른 계정이 쓰는 이메일입니다'; end if;
  update auth.users set email=em, email_confirmed_at=coalesce(email_confirmed_at,now()), encrypted_password=extensions.crypt(gen_random_uuid()::text||gen_random_uuid()::text, extensions.gen_salt('bf')), updated_at=now() where id=p_user;
  update auth.identities set identity_data=identity_data||jsonb_build_object('email',em,'email_verified',true), updated_at=now() where user_id=p_user and provider='email';
  delete from auth.sessions where user_id=p_user;
  update public.broker_accounts set email=em, updated_at=now() where user_id=p_user;
  insert into public.audit_log(actor, action, target, target_id) values ('매니저','broker.email', a.office_name, p_user::text);
  return em;
end $fn$;
revoke all on function public.manager_edit_broker(uuid,jsonb), public.manager_change_email(uuid,text) from public, anon;
grant execute on function public.manager_edit_broker(uuid,jsonb), public.manager_change_email(uuid,text) to authenticated;
-- ── 회원 탈퇴 7일 유예 ─────────────────────────────────────
alter table public.broker_accounts
  add column withdraw_at   timestamptz,                    -- 이 시각이 지나면 지운다. 비어 있으면 탈퇴 신청 안 함
  add column withdraw_show boolean not null default false; -- 신청할 때 지도에 보이고 있었나 (취소하면 되돌린다)

create function public.request_withdrawal() returns timestamptz
language plpgsql security definer set search_path = '' as $fn$
declare uid uuid := (select auth.uid()); a public.broker_accounts; w timestamptz;
begin
  select * into a from public.broker_accounts where user_id=uid for update;
  if a.user_id is null then raise exception '중개사 계정이 아닙니다'; end if;
  if a.withdraw_at is not null then return a.withdraw_at; end if;
  w := now() + interval '7 days';
  update public.broker_accounts set withdraw_at=w, withdraw_show=coalesce((select b.active from public.brokers b where b.id=a.broker_id),false) where user_id=uid;
  if a.broker_id is not null then update public.brokers set active=false where id=a.broker_id; end if;
  return w;
end $fn$;

create function public.cancel_withdrawal() returns void
language plpgsql security definer set search_path = '' as $fn$
declare uid uuid := (select auth.uid()); a public.broker_accounts;
begin
  select * into a from public.broker_accounts where user_id=uid for update;
  if a.user_id is null then raise exception '중개사 계정이 아닙니다'; end if;
  if a.withdraw_at is null then return; end if;
  if a.withdraw_at <= now() then raise exception '7일이 지나 탈퇴 처리 중입니다. 취소할 수 없습니다'; end if;
  update public.broker_accounts set withdraw_at=null, withdraw_show=false where user_id=uid;
  if a.broker_id is not null and a.status='approved' and a.withdraw_show then update public.brokers set active=true where id=a.broker_id; end if;
end $fn$;

-- 아래 둘은 서버 작업(비밀키)만 부를 수 있다
create function public.expired_withdrawals() returns setof uuid
language sql stable security definer set search_path = '' as
$$ select user_id from public.broker_accounts where withdraw_at <= now() limit 100 $$;

create function public.purge_withdrawn(p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $fn$
declare a public.broker_accounts;
begin
  select * into a from public.broker_accounts where user_id=p_user and withdraw_at <= now() for update;
  if a.user_id is null then return false; end if;
  if exists (select 1 from storage.objects where bucket_id='broker-docs' and name in (p_user::text||'/reg', p_user::text||'/biz')) then raise exception '서류가 아직 남아 있습니다'; end if;
  delete from public.broker_accounts where user_id=p_user;
  if a.broker_id is not null and not exists (select 1 from public.broker_accounts where reg_no=a.reg_no) then delete from public.offices where reg_no=a.reg_no; end if;
  if a.broker_id is not null then delete from public.broker_apts where broker_id=a.broker_id; delete from public.brokers where id=a.broker_id; end if;
  if not exists (select 1 from public.managers where user_id=p_user) then delete from auth.users where id=p_user; end if;
  return true;
end $fn$;
revoke all on function public.request_withdrawal(), public.cancel_withdrawal() from public, anon;
grant execute on function public.request_withdrawal(), public.cancel_withdrawal() to authenticated;
revoke all on function public.expired_withdrawals(), public.purge_withdrawn(uuid) from public, anon, authenticated;
grant execute on function public.expired_withdrawals(), public.purge_withdrawn(uuid) to service_role;
commit;
