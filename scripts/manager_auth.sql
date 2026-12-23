-- =============================================================
--  매니저 로그인 (2026-12-23)  ⚠️ "Run without RLS" 로 실행
--  · managers 표에 있는 계정만 관리자 표를 고칠 수 있다. 이 표는 브라우저에서 볼 수도 고칠 수도 없다.
--  · 매니저 추가: 슈파베이스 Authentication → Users 에서 계정을 만든 뒤 맨 아래 insert 를 실행
-- =============================================================
begin;
create table public.managers (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);
alter table public.managers enable row level security;
revoke all on public.managers from anon, authenticated;

create function public.is_manager() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.managers m where m.user_id = (select auth.uid())) $$;
revoke all on function public.is_manager() from public;
grant execute on function public.is_manager() to anon, authenticated;

create policy brokers_manager     on public.brokers     for all to authenticated using ((select public.is_manager())) with check ((select public.is_manager()));
create policy banners_manager     on public.banners     for all to authenticated using ((select public.is_manager())) with check ((select public.is_manager()));
create policy broker_apts_manager on public.broker_apts for all to authenticated using ((select public.is_manager())) with check ((select public.is_manager()));
create policy businesses_manager  on public.businesses  for all to authenticated using ((select public.is_manager())) with check ((select public.is_manager()));
create policy apt_fix_manager     on public.apt_fix     for all to authenticated using ((select public.is_manager())) with check ((select public.is_manager()));
create policy apt_fix_read_auth   on public.apt_fix     for select to authenticated using (true);
create policy apartments_manager  on public.apartments  for update to authenticated using ((select public.is_manager())) with check ((select public.is_manager()));

-- 사무소 저장·삭제·기록 조회 함수는 전부 이 함수로 자격을 확인한다. 옛 비밀번호 대신 매니저 로그인으로 바꾼다.
create or replace function public.check_admin_pw(p_pw text) returns boolean
language sql security definer set search_path = public, extensions as
$$ select public.is_manager() $$;
revoke all on function public.set_admin_pw(text, text) from public, anon, authenticated;
commit;

-- 매니저 등록 (이메일만 바꿔서 실행)
-- insert into public.managers(user_id, note) select id, '대표' from auth.users where email = '여기에_이메일';
