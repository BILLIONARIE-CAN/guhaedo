-- =============================================================
--  파트너 4판 (2026-12-29)   ⚠️ "Run without RLS" 로 한 번만 실행
--  · 약관·개인정보처리방침이 바뀌면 파트너스를 쓰기 전에 다시 동의받는다. 언제 어느 판에 동의했는지 모두 남긴다
--  · 화면이 비교하는 판 번호는 partner/pt.js 의 AGREE_VERSION
-- =============================================================
begin;
create table public.broker_agreements (
  id        bigint generated always as identity primary key,
  user_id   uuid not null references auth.users(id) on delete cascade,
  version   text not null,
  agreed_at timestamptz not null default now(),
  unique (user_id, version)
);
alter table public.broker_agreements enable row level security;
revoke all on public.broker_agreements from anon, authenticated;
grant select on public.broker_agreements to authenticated;
create policy broker_agreements_read on public.broker_agreements for select to authenticated using (user_id = (select auth.uid()) or (select public.is_manager()));
insert into public.broker_agreements(user_id, version, agreed_at) select user_id, agree_version, agreed_at from public.broker_accounts where coalesce(agree_version,'') <> '';

create function public.log_first_agreement() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  if coalesce(new.agree_version,'') <> '' then insert into public.broker_agreements(user_id, version) values (new.user_id, new.agree_version) on conflict do nothing; end if;
  return new;
end $fn$;
revoke all on function public.log_first_agreement() from public, anon, authenticated;
create trigger broker_first_agreement after insert on public.broker_accounts for each row execute function public.log_first_agreement();

create function public.agree_latest(p_version text) returns void language plpgsql security definer set search_path = '' as $fn$
declare uid uuid := (select auth.uid()); cur text;
begin
  if p_version is null or p_version !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then raise exception '판 번호가 올바르지 않습니다'; end if;
  select coalesce(agree_version,'') into cur from public.broker_accounts where user_id=uid for update;
  if not found then raise exception '중개사 계정이 아닙니다'; end if;
  if cur >= p_version then return; end if;   -- 이미 동의한 판이면 그대로 둔다
  update public.broker_accounts set agree_version=p_version, agreed_at=now() where user_id=uid;
  insert into public.broker_agreements(user_id, version) values (uid, p_version) on conflict do nothing;
end $fn$;
revoke all on function public.agree_latest(text) from public, anon;
grant execute on function public.agree_latest(text) to authenticated;
commit;
