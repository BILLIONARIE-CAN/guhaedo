-- =============================================================
--  metrics_functions.sql — 시세 계산 함수 "원본"
--
--  🔴 2026-12-19 신설 이유
--   매일 밤 도는 것은 이 파일이 아니라 **Supabase 안의 함수**다.
--   그런데 그 함수 원본이 레포 어디에도 없었다. build_metrics.sql 을 고쳐도
--   실제 동작은 하나도 안 바뀌는 상태였다 — 설명서와 실물이 따로 놀았다.
--   → **이제 이 파일이 원본이다. 계산식을 바꾸면 이 파일을 고치고 통째로 다시 Run 할 것.**
--
--  사용법
--   Supabase SQL Editor 에 전체를 붙여넣고 Run. 함수 정의만 하므로 몇 초면 끝난다.
--   실제 계산은 크론('rebuild-metrics')이 매일 새벽 4시(KST)에 돌린다.
--   손으로 당장 돌리려면 조각별로 (SQL Editor 는 2분 제한이라 한 방은 안 된다):
--     select public.rebuild_metrics_chunk(0,8);  ...  (7) 까지
--
--  ⚠️ statement_timeout 함정 (2026-12-18, 12일간 매일 실패했다)
--   함수에 SET 을 붙여도 **이미 시작된 statement 의 타이머는 안 바뀐다.**
--   그래서 크론 command 가 두 문장이다:
--     set statement_timeout to '30min'; select public.rebuild_metrics(8);
--
--  ⚠️ far/bcr 은 apartments 에 **text** 로 들어있다. 그냥 numeric 에 넣으면 ERROR 42804.
--     (이 함정에 2026-09, 2026-11 두 번 걸렸다) → regexp_replace 로 숫자만 뽑아 캐스팅.
-- =============================================================

-- 새 컬럼 (있으면 무시) — 2026-12-19 전세가율 '평균 ÷ 평균' 전환
alter table apt_metrics add column if not exists jeonse_avg_m bigint;   -- 대표평형 평균 전세가
alter table apt_metrics add column if not exists jeonse_cnt   integer;  -- 대표평형 전세 건수(신뢰도)

create or replace function public.rebuild_metrics_chunk(p_chunk integer, p_total integer default 8)
returns void language plpgsql
set statement_timeout to '30min'
as $fn$
begin

with cut as (select to_char(now() - interval '18 months','YYYYMM')::int as ym),
buys as (
  select t.kapt_code,
         round((e->>'a')::numeric) as ar,
         (e->>'p')::bigint as p,
         replace((e->>'t'),'-','')::int as ym,
         nullif(regexp_replace((e->>'day'),'[^0-9]','','g'),'')::int as d
  from apt_transactions t
  cross join lateral jsonb_array_elements(coalesce(t.buy,'[]'::jsonb)) as e
  where (e->>'pre') is null                       -- 일반매매만(분양권/입주권 제외)
    and coalesce(e->>'x','') = ''                 -- 🔴 취소(해제)된 거래 제외 — 허위 신고가가 시세를 부풀린다
    and (e->>'a') is not null and (e->>'a')::numeric > 0
    and replace((e->>'t'),'-','')::int >= (select ym from cut)
    and mod(abs(hashtext(t.kapt_code)), p_total) = p_chunk   -- 🔸 이 조각에 해당하는 단지만
),
-- 세대수 최다 평형 밴드 (전용㎡ 구간). apt_area_break 없으면 이 CTE가 비어 폴백됨.
band as (
  select kapt_code,
         case greatest(u60,u85,u135,o135)
           when u60 then 0 when u85 then 60 when u135 then 85 else 135 end as lo,
         case greatest(u60,u85,u135,o135)
           when u60 then 60 when u85 then 85 when u135 then 135 else 100000 end as hi,
         units as units_ab
  from apt_area_break
  where units > 0
),
rep as (
  select b.kapt_code,
         coalesce(
           -- ① 주력 밴드 안에서 최빈 (밴드 가드)
           mode() within group (order by b.ar)
             filter (where bd.lo is not null and b.ar >= bd.lo and b.ar < bd.hi),
           -- ② 밴드에 거래가 없거나 apt_area_break에 없으면 전체 최빈(기존 동작)
           mode() within group (order by b.ar)
         ) as rep_ar,
         count(*) as deal_cnt,
         max(bd.units_ab) as units_ab
  from buys b
  left join band bd on bd.kapt_code = b.kapt_code
  group by b.kapt_code
),
repprice as (
  select distinct on (b.kapt_code)
         b.kapt_code, r.rep_ar, r.deal_cnt, r.units_ab, b.p as price_m
  from buys b join rep r on r.kapt_code=b.kapt_code and b.ar=r.rep_ar
  order by b.kapt_code, b.ym desc, b.d desc nulls last  -- 대표평형 최신 거래
),
-- 변동률 비교용: 대표평형 '평균'가 (최신 1건이 아니라 평균이라 이상치에 덜 흔들림)
repavg as (
  select b.kapt_code, round(avg(b.p))::bigint as price_avg_m
  from buys b join rep r on r.kapt_code=b.kapt_code and b.ar=r.rep_ar
  group by b.kapt_code
),
jeon as (
  select t.kapt_code,
         round((e->>'a')::numeric) as ar,
         (e->>'p')::bigint as p,
         replace((e->>'t'),'-','')::int as ym,
         nullif(regexp_replace((e->>'day'),'[^0-9]','','g'),'')::int as d
  from apt_transactions t
  cross join lateral jsonb_array_elements(coalesce(t.jeonse,'[]'::jsonb)) as e
  where coalesce(e->>'x','') = ''                 -- 🔴 취소(해제)된 거래 제외
    and (e->>'a') is not null and (e->>'a')::numeric > 0
    and replace((e->>'t'),'-','')::int >= (select ym from cut)
    and mod(abs(hashtext(t.kapt_code)), p_total) = p_chunk   -- 🔸 이 조각에 해당하는 단지만
),
repjeon as (
  select distinct on (j.kapt_code) j.kapt_code, j.p as jeonse_m
  from jeon j join repprice p on p.kapt_code=j.kapt_code and j.ar=p.rep_ar
  order by j.kapt_code, j.ym desc, j.d desc nulls last  -- 대표평형 최신 전세 (화면의 '최근 전세')
),
-- [2026-12-19] 전세가율·갭을 '최신 1건 ÷ 최신 1건' 으로 계산하던 걸 '평균 ÷ 평균' 으로 바꾼다.
--  왜: 두 거래의 **시점도 층도 다르다.** 2년 전 1층 매매와 지난달 15층 전세를 나누면 176% 가 나온다.
--      실측(A10027850 복대두진하트리움 60㎡): 최신1건 방식 176% / 평균 방식 97%(매매87건·전세49건).
--      같은 18개월 창 안의 평균끼리 비교하면 시점·층 편차가 상쇄된다.
--  ⚠️ price_m·jeonse_m(최신 1건)은 화면의 '최근 매매/최근 전세' 표시용으로 **그대로 둔다.**
repjeonavg as (
  select j.kapt_code, round(avg(j.p))::bigint as jeonse_avg_m, count(*)::int as jeonse_cnt
  from jeon j join repprice p on p.kapt_code=j.kapt_code and j.ar=p.rep_ar
  group by j.kapt_code
)
insert into apt_metrics (kapt_code, rep_area_m2, price_m, price_avg_m, py_m, jeonse_m, jeonse_avg_m, jeonse_cnt, j_rate, gap_m, deal_cnt, turn_rate, updated_at)
select p.kapt_code,
       p.rep_ar,
       p.price_m,
       ra.price_avg_m,
       round(p.price_m / (p.rep_ar/0.75/3.3058))::int as py_m,
       rj.jeonse_m,
       ja.jeonse_avg_m,
       ja.jeonse_cnt,
       -- 전세가율 = 평균 전세 ÷ 평균 매매. 양쪽 다 거래가 있어야 계산한다.
       case when ja.jeonse_avg_m is not null and ra.price_avg_m > 0
            then round(ja.jeonse_avg_m::numeric/ra.price_avg_m*100)::int end as j_rate,
       -- 갭 = 평균 매매 − 평균 전세.
       -- ⚠️ 음수 = 역전세(전세가 매매보다 높음). **실제로 존재한다. 화면에서 지우거나 숨기지 말 것.**
       case when ja.jeonse_avg_m is not null and ra.price_avg_m is not null
            then ra.price_avg_m - ja.jeonse_avg_m end as gap_m,
       p.deal_cnt,
       case when coalesce(p.units_ab,0) > 0
            then round(p.deal_cnt::numeric / p.units_ab * 100, 1) end as turn_rate,
       now()
from repprice p
left join repjeon    rj on rj.kapt_code=p.kapt_code
left join repjeonavg ja on ja.kapt_code=p.kapt_code
left join repavg     ra on ra.kapt_code=p.kapt_code
on conflict (kapt_code) do update set
  rep_area_m2=excluded.rep_area_m2, price_m=excluded.price_m, price_avg_m=excluded.price_avg_m,
  py_m=excluded.py_m, jeonse_m=excluded.jeonse_m,
  jeonse_avg_m=excluded.jeonse_avg_m, jeonse_cnt=excluded.jeonse_cnt,
  j_rate=excluded.j_rate, gap_m=excluded.gap_m,
  deal_cnt=excluded.deal_cnt, turn_rate=excluded.turn_rate, updated_at=now();

end;
$fn$;


create or replace function public.rebuild_metrics(p_total integer default 8)
returns text language plpgsql
set statement_timeout to '30min'
as $fn$
declare
  i  int;
  t0 timestamptz := clock_timestamp();
begin
  for i in 0 .. p_total - 1 loop
    perform public.rebuild_metrics_chunk(i, p_total);
  end loop;

  -- ── 마무리 1: 회전율 보완 · 용적률/건폐율 복사 ───────────────
-- apt_area_break에 없던 단지는 apt_metrics.units(coords import)로 회전율 보완
update apt_metrics
   set turn_rate = round(deal_cnt::numeric / units * 100, 1)
 where turn_rate is null and deal_cnt is not null and coalesce(units,0) > 0;

-- 용적률/건폐율 복사 (핀 표시모드·필터용)
update apt_metrics m
   set far = nullif(regexp_replace(a.far::text,'[^0-9.]','','g'),'')::numeric,
       bcr = nullif(regexp_replace(a.bcr::text,'[^0-9.]','','g'),'')::numeric
  from apartments a
 where a.kapt_code = m.kapt_code
   and (a.far is not null or a.bcr is not null);

  -- ── 마무리 2: 변동률 ─────────────────────────────────────────
with win as (
  select to_char(now() - interval '30 months','YYYYMM')::int as ym_from,
         to_char(now() - interval '18 months','YYYYMM')::int as ym_to
),
prev as (
  select t.kapt_code,
         round((e->>'a')::numeric) as ar,
         (e->>'p')::bigint as p,
         replace((e->>'t'),'-','')::int as ym
  from apt_transactions t
  cross join lateral jsonb_array_elements(coalesce(t.buy,'[]'::jsonb)) as e
  where (e->>'pre') is null
    and coalesce(e->>'x','') = ''                 -- 🔴 취소(해제)된 거래 제외 — 허위 신고가가 시세를 부풀린다
    and (e->>'a') is not null and (e->>'a')::numeric > 0
    and replace((e->>'t'),'-','')::int >= (select ym_from from win)
    and replace((e->>'t'),'-','')::int <  (select ym_to   from win)
),
agg as (
  select p.kapt_code,
         round(avg(p.p))::bigint as prev_m,
         count(*)::int as cnt,
         min(p.ym)::int as base_ym
  from prev p
  join apt_metrics m
    on m.kapt_code = p.kapt_code
   and p.ar = round(m.rep_area_m2)          -- 같은 대표평형끼리만 비교
  group by p.kapt_code
)
update apt_metrics m
   set price_prev_m  = a.prev_m,
       deal_cnt_prev = a.cnt,
       chg_base_ym   = a.base_ym,
       chg_pct       = case when a.prev_m > 0 and m.price_avg_m is not null
                            then round((m.price_avg_m - a.prev_m)::numeric / a.prev_m * 100, 1) end
  from agg a
 where a.kapt_code = m.kapt_code;

-- 이전 구간 거래가 없던 단지는 변동률 없음으로 정리(옛 값 남지 않게)
update apt_metrics
   set chg_pct = null, price_prev_m = null, deal_cnt_prev = null, chg_base_ym = null
 where price_prev_m is not null and coalesce(deal_cnt_prev,0) = 0;

  return '조각 ' || p_total || '개 완료 · ' ||
         round(extract(epoch from clock_timestamp() - t0))::text || '초 · ' ||
         (select count(*) from apt_metrics where price_m is not null)::text || '단지';
end;
$fn$;
