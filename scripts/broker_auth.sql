-- =============================================================
--  broker_auth.sql — 중개사 가입·로그인 구조  (1단계: 스키마만)
--
--  🔴 2026-12-19 배경
--   · admin-vkz/hub.html 의 "중개사 등록" 버튼은 **껍데기**였다.
--     submitSignup() 이 alert 만 띄우고 아무것도 저장하지 않았다(7월부터).
--   · api/kakao-callback.js 도 죽어 있었다 — redirect_uri 가 옛 도메인(guhaedo.kr),
--     vercel.json 에 /kakao-callback 경로가 없어 404, DB 저장도 "추후 연동" 주석뿐.
--     게다가 이메일·카카오ID를 **URL 쿼리스트링**에 실어 넘겨 브라우저 기록에 남겼다.
--   · brokers·banners·broker_apts 는 공개 anon 키로 **쓰기가 실제로 먹는다**(2026-12-19 실측).
--
--  방침 (사용자 결정 2026-12-19)
--   · 중개사 로그인 = **이메일 + 비밀번호** (Supabase Auth). 카카오는 쓰지 않는다.
--   · 가입은 **사장님 승인제**. 승인 전에는 단지에 노출되지 않는다.
--   · (나중) 중개사가 일반 손님으로도 가입하면 DB에서 연결 — 지금은 범위 밖.
--
--  단계
--   1단계(이 파일) 스키마 추가 — 기존 동작 안 깨짐. 지금 실행 OK.
--   2단계 가입·로그인 화면 (partner.a99.co.kr)
--   3단계 사장님 승인 화면 (manager.a99.co.kr)
--   4단계 RLS 잠그기 ← **화면이 다 된 뒤에.** 먼저 잠그면 기존 관리자 화면이 죽는다.
-- =============================================================

-- ── 중개사 ────────────────────────────────────────────────────
alter table brokers add column if not exists user_id      uuid references auth.users(id) on delete set null;
alter table brokers add column if not exists email        text;
alter table brokers add column if not exists office_name  text;     -- 사무소명 (name 은 중개사 성함)
alter table brokers add column if not exists reg_no       text;     -- 중개사무소 등록번호 ← 신원 확인의 핵심
alter table brokers add column if not exists biz_no       text;     -- 사업자등록번호
alter table brokers add column if not exists status       text not null default 'pending';  -- pending|approved|rejected
alter table brokers add column if not exists role         text not null default 'broker';   -- broker|manager
alter table brokers add column if not exists reject_memo  text;     -- 거절 사유 (본인에게 보여줄 말)
alter table brokers add column if not exists approved_at  timestamptz;

-- 개인정보 동의 기록 — **체크만 받고 안 남기면 법적으로 의미가 없다**
alter table brokers add column if not exists agreed_at         timestamptz;  -- 필수 동의 시각
alter table brokers add column if not exists agree_version     text;         -- 그때 보여준 약관 버전
alter table brokers add column if not exists marketing_agreed  boolean default false;
alter table brokers add column if not exists marketing_at      timestamptz;

-- 상태값 오타 방지
do $$ begin
  alter table brokers add constraint brokers_status_chk check (status in ('pending','approved','rejected'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table brokers add constraint brokers_role_chk check (role in ('broker','manager'));
exception when duplicate_object then null; end $$;

-- 한 계정에 중개사 하나, 이메일 중복 금지
create unique index if not exists brokers_user_id_uidx on brokers(user_id) where user_id is not null;
create unique index if not exists brokers_email_uidx   on brokers(lower(email)) where email is not null;
create index        if not exists brokers_status_idx   on brokers(status);

-- ── 기존 3건은 이미 쓰고 있던 데이터다. 승인 상태로 둔다 ──────
update brokers set status='approved', approved_at=coalesce(approved_at, created_at)
 where status='pending' and created_at < now() - interval '1 day';

-- ── 확인 ──────────────────────────────────────────────────────
select status, role, count(*) from brokers group by status, role order by 1,2;


-- =============================================================
--  2단계 (2026-12-22) — 가입하면 brokers 행이 자동으로 생기게
--
--  왜 트리거인가
--   Supabase 가입(auth.signUp)은 **이메일 인증을 켜면 세션을 바로 안 준다.**
--   그러면 화면에서 brokers 행을 못 넣는다(권한이 없어서).
--   → DB 안에서 auth.users 가 생길 때 자동으로 넣는다. 인증 켜든 끄든 똑같이 동작한다.
--
--  화면은 가입할 때 이렇게 보내면 된다:
--    options.data = { name, phone, office_name, reg_no, biz_no, addr,
--                     agree_version, marketing_agreed }
--  → raw_user_meta_data 로 들어오고, 아래 트리거가 brokers 로 옮긴다.
-- =============================================================

create or replace function public.handle_new_broker()
returns trigger language plpgsql security definer set search_path = public
as $fn$
declare m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  -- 중개사 가입으로 들어온 것만 처리한다(나중에 일반 손님 가입이 생겨도 안 섞이게)
  if coalesce(m->>'signup_type','') <> 'broker' then
    return new;
  end if;

  insert into brokers (
    user_id, email, name, phone, office_name, reg_no, biz_no, addr,
    status, role, active,
    agreed_at, agree_version, marketing_agreed, marketing_at
  ) values (
    new.id, new.email,
    nullif(m->>'name',''), nullif(m->>'phone',''), nullif(m->>'office_name',''),
    nullif(m->>'reg_no',''), nullif(m->>'biz_no',''), nullif(m->>'addr',''),
    'pending',            -- ⚠️ 승인 전에는 단지에 노출되지 않는다
    'broker',
    false,                -- active 도 false. 사장님이 승인해야 true
    now(),
    nullif(m->>'agree_version',''),
    coalesce((m->>'marketing_agreed')::boolean, false),
    case when coalesce((m->>'marketing_agreed')::boolean, false) then now() end
  )
  on conflict (user_id) do nothing;

  return new;
end;
$fn$;

drop trigger if exists on_auth_user_created_broker on auth.users;
create trigger on_auth_user_created_broker
  after insert on auth.users
  for each row execute function public.handle_new_broker();

-- 확인
select tgname, tgenabled from pg_trigger where tgname = 'on_auth_user_created_broker';
