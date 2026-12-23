-- =============================================================
--  RLS 2차 — 관리자 표 쓰기 잠그기 (2026-12-22)
--  대상: brokers / banners / broker_apts   (사용자 승인: "잠가")
--  브라우저(공개 anon 키, 로그인 사용자) = 읽기만. 쓰기는 서버(service_role)만.
--  데이터는 한 줄도 건드리지 않는다.
--
--  ⚠️ Supabase SQL Editor 에서 "Run without RLS" 로 실행.
--  ⚠️ admin-vkz 의 중개사·배너 등록/수정/삭제는 매니저 로그인을 만들 때까지 안 된다.
--  ⚠️ 읽기는 예전 그대로 전부 공개다. brokers 의 email·reg_no·biz_no 도 공개 키로 읽힌다.
--     → 중개사 가입을 열기 전에 반드시 읽기 범위도 줄일 것.
-- =============================================================
begin;
drop policy brokers_insert on public.brokers;
drop policy brokers_update on public.brokers;
drop policy brokers_delete on public.brokers;

create policy banners_read on public.banners for select to anon, authenticated using (true);
alter table public.banners enable row level security;

create policy broker_apts_read on public.broker_apts for select to anon, authenticated using (true);
alter table public.broker_apts enable row level security;
commit;

-- ── 되돌리기 (급할 때만. 다시 누구나 쓸 수 있게 된다) ──
-- create policy brokers_insert on public.brokers for insert to public with check (true);
-- create policy brokers_update on public.brokers for update to public using (true);
-- create policy brokers_delete on public.brokers for delete to public using (true);
-- alter table public.banners     disable row level security;
-- alter table public.broker_apts disable row level security;
-- drop policy banners_read on public.banners;
-- drop policy broker_apts_read on public.broker_apts;
