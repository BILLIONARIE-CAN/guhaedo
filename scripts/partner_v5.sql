-- =============================================================
--  파트너 5판 (2026-12-29)   ⚠️ "Run without RLS" 로 한 번만 실행
--  · 매물 안내서 기록과 즐겨찾기를 컴퓨터가 아니라 '계정' 에 저장한다 → 어느 컴퓨터에서든 본인 것만 보인다
--  · broker_accounts 가 지워지면(탈퇴) 같이 지워진다
-- =============================================================
begin;
create table public.broker_sheets (          -- 안내서 한 장 = 한 줄
  user_id    uuid not null default auth.uid() references public.broker_accounts(user_id) on delete cascade,
  id         bigint not null,                -- 만든 시각(밀리초)
  data       jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 20000),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create table public.broker_prefs (           -- 즐겨찾기·전단지 색 같은 개인 설정. 한 사람에 한 줄
  user_id    uuid primary key default auth.uid() references public.broker_accounts(user_id) on delete cascade,
  data       jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 60000),
  updated_at timestamptz not null default now()
);
alter table public.broker_sheets enable row level security;
alter table public.broker_prefs  enable row level security;
revoke all on public.broker_sheets, public.broker_prefs from anon, authenticated;
grant select, delete on public.broker_sheets, public.broker_prefs to authenticated;
grant insert (id, data) on public.broker_sheets to authenticated;
grant insert (user_id, data, updated_at), update (user_id, data, updated_at) on public.broker_prefs to authenticated;

-- 보기·지우기는 본인 것만. 새로 쓰기는 승인됐고 탈퇴 신청 중이 아닌 중개사만. 매니저도 볼 수 없다
create policy broker_sheets_read on public.broker_sheets for select to authenticated using (user_id = (select auth.uid()));
create policy broker_sheets_del  on public.broker_sheets for delete to authenticated using (user_id = (select auth.uid()));
create policy broker_sheets_add  on public.broker_sheets for insert to authenticated with check (user_id = (select auth.uid())
  and exists (select 1 from public.broker_accounts a where a.user_id = (select auth.uid()) and a.status = 'approved' and a.withdraw_at is null));
create policy broker_prefs_read on public.broker_prefs for select to authenticated using (user_id = (select auth.uid()));
create policy broker_prefs_del  on public.broker_prefs for delete to authenticated using (user_id = (select auth.uid()));
create policy broker_prefs_add  on public.broker_prefs for insert to authenticated with check (user_id = (select auth.uid())
  and exists (select 1 from public.broker_accounts a where a.user_id = (select auth.uid()) and a.status = 'approved' and a.withdraw_at is null));
create policy broker_prefs_set  on public.broker_prefs for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid())
  and exists (select 1 from public.broker_accounts a where a.user_id = (select auth.uid()) and a.status = 'approved' and a.withdraw_at is null));

create function public.limit_broker_sheets() returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  if (select count(*) from public.broker_sheets where user_id = new.user_id) >= 3000 then raise exception '저장할 수 있는 기록 3,000건이 찼습니다. 오래된 기록을 지워주세요'; end if;
  return new;
end $fn$;
revoke all on function public.limit_broker_sheets() from public, anon, authenticated;
create trigger broker_sheets_limit before insert on public.broker_sheets for each row execute function public.limit_broker_sheets();
commit;
