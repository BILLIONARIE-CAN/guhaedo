-- =============================================================
--  RLS 3차 — 남은 표 쓰기 잠그기 (2026-12-22, 사용자 승인: "잠가")
--  대상: businesses(지역광고 업체) / apt_fix(단지정보 수정)
--  브라우저 = 읽기만. 쓰기는 서버(service_role)만. 데이터는 건드리지 않는다.
--  ⚠️ "Run without RLS" 로 실행.
--  ⚠️ admin-vkz 업체 관리, aptfix-vkz 저장은 매니저 로그인을 만들 때까지 안 된다.
-- =============================================================
begin;
create policy businesses_read on public.businesses for select to anon, authenticated using (true);
alter table public.businesses enable row level security;
drop policy "anon insert apt_fix" on public.apt_fix;
drop policy "anon update apt_fix" on public.apt_fix;
commit;

-- ── 되돌리기 (급할 때만) ──
-- alter table public.businesses disable row level security;
-- drop policy businesses_read on public.businesses;
-- create policy "anon insert apt_fix" on public.apt_fix for insert to anon with check (true);
-- create policy "anon update apt_fix" on public.apt_fix for update to anon using (true) with check (true);
