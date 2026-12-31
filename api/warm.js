// =============================================================
//  실거래가 캐시 워밍 — 시군구(lawd_cd)+월 단위로 국토부에서 받아
//  그 시군구 안 모든 단지에 매칭해서 apt_transactions에 저장.
//  - 진행상황은 warm_state 테이블(id=1)에 cursor로 기록 → 이어하기
//  - 하루 국토부 호출 한도(DAILY_CALL_CAP) 넘으면 자동 정지, 다음날 재개
//  - 외부 크론(cron-job.org 등)이 /api/warm?secret=... 를 몇 분마다 호출
//  전국 ≈ 6,000 태스크(250시군구 × 24개월), 하루 3,000태스크 → 약 2일
// =============================================================
const APTS = require('../split_output/coords_all_apt.json');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const GKEY = encodeURIComponent(((process.env.DATA_KEY || '').trim() || '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf'));
const WARM_SECRET = '3c4fc034da972bac20f024ef003bf1ec';

const DAILY_CALL_CAP = 9000;  // 국토부 하루 호출 한도 여유분 (3콜/태스크 → 3000태스크/일)
const RUN_TASK_CAP = 6;       // 1회 실행당 태스크 수 (Hobby 10초 대응)
const TIME_BUDGET_MS = 7000;

// ── 주소 파싱: jibunAddr/addr → 법정동, 지번 ── (trade.js 와 동기화)
// ⚠️ '782-' = 782번지, 부번 없음. K-apt 가 이렇게 주는 단지가 933곳인데 예전엔 번지로 못 읽어 거래를 못 이었다(2026-12-31). '782-0' 으로 바꿔 옆 번지(782-3) 거래는 안 섞이게 한다.
function deriveDongJibun(a) {
  const addr = (a.jibunAddr || a.addr || '').trim();
  let dong = '', jibun = '';
  if (addr) {
    const parts = addr.replace(/\s+/g, ' ').split(' ');
    let passedGungu = false; const dongs = [];
    for (const p of parts) {
      if (/^산?\d+(-\d*)?(번지)?$/.test(p)) { jibun = p.replace(/번지$/, '').replace(/-$/, '-0'); break; }   // '782-' → 아래 설명
      if (!passedGungu) { if (/[시군구]$/.test(p)) passedGungu = true; continue; }
      if (/[동읍면리가]$/.test(p)) dongs.push(p);
    }
    if (dongs.length) dong = dongs.join(' ');
  }
  return { dong, jibun };
}

// ── 시군구별 단지 그룹 (콜드스타트 1회) ──
const APT_BY_LAWD = new Map();
for (const a of APTS) {
  if (!a || !a.code) continue;
  const lawd = String(a.sigunguCode || '').slice(0, 5);
  if (lawd.length !== 5) continue;
  const { dong, jibun } = deriveDongJibun(a);
  const rec = { code: a.code, name: (a.name || '').trim(), dong, jibun, built: parseInt(String(a.built || '').slice(0, 4)) || 0 };
  if (!APT_BY_LAWD.has(lawd)) APT_BY_LAWD.set(lawd, []);
  APT_BY_LAWD.get(lawd).push(rec);
}
// 시(4자리) 단위 그룹 — 행정구역 개편으로 구코드가 갈라진 시 대응(예: 화성 41591/2/3 ↔ 국토부 41597)
const APT_BY_PREFIX = new Map();
for (const [lawd, arr] of APT_BY_LAWD) {
  const p4 = lawd.slice(0, 4);
  if (!APT_BY_PREFIX.has(p4)) APT_BY_PREFIX.set(p4, []);
  for (const r of arr) APT_BY_PREFIX.get(p4).push(r);
}
// 한 시(4자리)에 구코드가 2개 이상이면(=개편된 시) 형제코드 0~9 전부 조회대상에 포함 → 국토부 신규코드도 훑음
const lawdSet = new Set(APT_BY_LAWD.keys());
const p4count = new Map();
for (const lawd of APT_BY_LAWD.keys()) { const p = lawd.slice(0, 4); p4count.set(p, (p4count.get(p) || 0) + 1); }
for (const [p, cnt] of p4count) { if (cnt >= 2) { for (let d = 0; d <= 9; d++) lawdSet.add(p + d); } }
// ── 행정구역 개편 대응: 우리 코드 → 국토부에 실제로 물어야 할 코드 ──────────
//  ⚠️ 왜 필요한가: 국토부는 폐지된 시군구코드에 '에러'가 아니라 '0건'을 돌려준다.
//     그래서 워밍이 멀쩡히 "100% 완료"로 끝나는데 데이터는 통째로 비어 있었다.
//     (2026-10 발견 — 광주·전남 26곳, 인천 4곳, 경기 3곳이 한 달 넘게 빈 채로 방치)
//  · 전남광주통합특별시 출범: 광주 29xxx · 전남 46xxx → 12xxx (번호도 새로 매김)
//  · 인천 중구+동구 → 제물포구·영종구 / 서구 → 서구·검단구 (1:N 분할이라 둘 다 조회)
//  · 경기 3곳은 우리 coords 파일의 코드가 애초에 한 자리 틀렸던 것
const LAWD_ALIAS = {
  // 광주 (29) → 12
  '29110': ['12210'], '29140': ['12240'], '29155': ['12270'], '29170': ['12300'], '29200': ['12330'],
  // 전남 (46) → 12
  '46110': ['12110'], '46130': ['12130'], '46150': ['12150'], '46170': ['12170'], '46230': ['12190'],
  '46710': ['12710'], '46720': ['12720'], '46730': ['12730'], '46770': ['12740'], '46780': ['12750'],
  '46790': ['12760'], '46800': ['12770'], '46810': ['12780'], '46820': ['12790'], '46830': ['12800'],
  '46840': ['12810'], '46860': ['12820'], '46870': ['12830'], '46880': ['12840'], '46890': ['12850'],
  '46900': ['12860'],
  // 인천 — 분할/통합이라 1:N
  '28110': ['28125', '28155'],   // 중구 → 제물포구 + 영종구
  '28140': ['28125'],            // 동구 → 제물포구
  '28260': ['28275', '28290'],   // 서구 → 서구 + 검단구
  // 경기 — 우리 쪽 코드 오타
  '41551': ['41550'], '41571': ['41570'], '41631': ['41630'],
};
function lawdTargets(code) { return LAWD_ALIAS[code] || [code]; }

const LAWDS = [...lawdSet].sort();
const MONTHS = (function () { const out = []; const now = new Date(); for (let i = 0; i < 24; i++) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); out.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`); } return out; })();
const TOTAL_TASKS = LAWDS.length * MONTHS.length;

// ─────────────────────────────────────────────────────────────
//  ⚠️ 백필이 끝나도 멈추면 안 된다 (2026-10-26 수정)
//  예전엔 cursor >= TOTAL_TASKS 가 되면 '전체 워밍 완료' 로 바로 끝내버렸다.
//  그런데 MONTHS 는 '오늘부터 지난 24개월' 이라 달이 바뀔 때마다 한 칸씩 밀린다.
//  2026-09-23 에 9000/9000 을 찍고 끝난 뒤, 10월이 새로 들어왔는데
//  커서는 9000 에 멈춰 있어서 아무도 10월치를 안 채웠다.
//  (사이트에 뜨는 시세가 9월에 얼어붙었던 이유)
//  → 백필이 끝나면 **최근 3개월만 계속 돌면서 갱신**한다.
//    최근월은 신고가 늦게 들어오기 때문에 한 번 긁어서 끝낼 수 없다.
//    DB 스키마는 그대로 두고, cursor 를 TOTAL_TASKS 너머로 계속 올리면서
//    (cursor - TOTAL_TASKS) 를 갱신 순회 인덱스로 쓴다.
// ─────────────────────────────────────────────────────────────
//  (2026-12-29) 동 공개는 등기 뒤라 몇 달 늦다 → 최근 3개월만 돌던 것을 **DB 에 있는 달 전부**(2024-08~)로 넓혔다.
//    8번 중 3번은 최근 3개월(하루 한 바퀴), 5번은 그 앞 달들(5~6일에 한 바퀴). 하루 호출 수는 그대로.
//    2024-08 이전은 DB 에 거의 없고, 손님이 볼 때 api/trade.js 가 국토부에 바로 물어 동까지 받아온다.
//    (전부 저장하면 무료 용량 500MB 를 훌쩍 넘는다: 한 달에 약 18MB)
//    안 바뀐 줄을 다시 쓰지 않게 하는 일은 DB 규칙(scripts/tx_skip_same.sql)이 한다.
const REFRESH_MONTHS = MONTHS.slice(0, 3);                      // 최근 3개월
const DB_FROM = '202408';                                       // DB 가 통째로 갖고 있는 첫 달. ⚠️ trade.js 와 동기화
const OLDER_MONTHS = (function () { const out = [], now = new Date(); for (let i = 3; ; i++) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1), ym = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`; if (ym < DB_FROM) break; out.push(ym); } return out.length ? out : MONTHS.slice(3); })();
const REFRESH_TASKS = LAWDS.length * REFRESH_MONTHS.length;
const OLDER_TASKS = LAWDS.length * OLDER_MONTHS.length;
const pickTask = (i, ms) => ({ lawd: LAWDS[Math.floor(i / ms.length)], ym: ms[i % ms.length], refresh: true });
// 백필이 끝난 뒤 r번째 일 → 최근 몇 번째 / 지난달 몇 번째
function refreshPos(r) { const q = Math.floor(r / 8), k = r % 8; return { recent: q * 3 + Math.min(k, 3), older: q * 5 + Math.max(k - 3, 0), isRecent: k < 3 }; }

function taskAt(c) {
  if (c < TOTAL_TASKS) {
    return { lawd: LAWDS[Math.floor(c / MONTHS.length)], ym: MONTHS[c % MONTHS.length], refresh: false };
  }
  const pos = refreshPos(c - TOTAL_TASKS);
  return pos.isRecent ? pickTask(pos.recent % REFRESH_TASKS, REFRESH_MONTHS) : pickTask(pos.older % OLDER_TASKS, OLDER_MONTHS);
}

// 지번을 2개 이상 단지가 공유하는 목록 (scripts/build_shared_jibun.js 생성)
let SHARED_JIBUN = {};
try { SHARED_JIBUN = require('../split_output/shared_jibun.json'); } catch (e) { SHARED_JIBUN = {}; }

// 이 단지에 존재하지 않는 평형의 거래는 이 단지 것이 아니다.
//  같은 지번의 형제 단지끼리 거래를 가를 때 쓴다 (국토부는 전용면적을 정확히 준다).
//  u60: 60㎡ 미만 / u85: 60~85 / u135: 85~135 / o135: 135 이상
function bandOf(area) {
  const a = parseFloat(area) || 0;
  if (!a) return null;
  if (a < 60) return 'u60';
  if (a < 85) return 'u85';
  if (a < 135) return 'u135';
  return 'o135';
}
function areaFitsComplex(ab, area) {
  if (!ab) return true;                                  // 평형 구성 모르면 통과
  const total = (ab.u60 | 0) + (ab.u85 | 0) + (ab.u135 | 0) + (ab.o135 | 0);
  if (!total) return true;
  const b = bandOf(area);
  if (!b) return true;                                   // 면적 없으면 통과
  return (ab[b] | 0) > 0;
}

// ── 지번 공유 단지 판정 (형제단지 교차매칭 방지) ────────────────────────
//  같은 필지에 여러 단지가 있는 경우(창원 성원1~5단지, 사당동 105 등)
//  "지번이 같으면 단지명 무시"가 서로의 거래를 통째로 섞어버렸다.
//  → 형제가 있으면 단지명으로 누구 것인지 가려낸다.
//    · 국토부가 단지를 구분해 주면(사당우성2/극동105/신동아4) 정확히 배분
//    · 국토부가 한 이름으로만 주면(창원 "성원") 아무도 못 이기므로 전원 인정 = 합산
function claimNum(s) { const m = String(s).match(/(\d+)\s*(?:단지|차)/); return m ? m[1] : null; }
function claimTailNum(s) { const m = String(s).match(/(\d+)$/); return m ? m[1] : null; }
function lcsLen(a, b) {           // 최장 공통 부분문자열 길이
  if (!a || !b) return 0;
  let best = 0; const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = (a[i - 1] === b[j - 1]) ? diag + 1 : 0;
      if (prev[j] > best) best = prev[j];
      diag = tmp;
    }
  }
  return best;
}
function claimScore(cand, mine) {
  if (!cand || !mine) return 0;
  if (cand === mine) return 1000;
  // 단지번호가 양쪽 다 있고 다르면 다른 단지
  const cn = claimNum(cand), mn = claimNum(mine);
  if (cn && mn && cn !== mn) return 0;
  // 국토부명이 숫자로 끝나면(예: "사당우성3") 내 단지번호와 달라선 안 된다
  const ct = claimTailNum(cand);
  if (ct && mn && ct !== mn) return 0;
  if (cand.includes(mine) || mine.includes(cand)) return Math.min(cand.length, mine.length) * 10;
  const l = lcsLen(cand, mine);
  return l >= 2 ? l : 0;
}

// ── 매칭 (trade.js 이식) ──
function parsePrice(s) { return parseInt(String(s || '0').replace(/[^0-9]/g, '')) || 0; }
// ── 해제(취소) · 재계약(갱신) 표식 ───────────────────────────────
// ⚠️ 예전엔 해제된 거래를 매칭에서 통째로 버렸다(217행). 그래서 화면에 안 보였다.
//    이제는 들고 와서 `x`(해제일) 플래그만 붙인다. 🔴 시세 계산에선 반드시 제외할 것.
//    ⚠️ trade.js 에 같은 함수가 있다 — 고칠 때 반드시 동기화.
function cxOf(x) {
  if (!String(x.cdealType || '').trim()) return '';
  return String(x.cdealDay || '').trim() || '1';
}
// 동(棟) — 국토부는 등기까지 끝난 매매만 동을 공개한다. 빈 값 '' = 아직 공개 안 됨(화면에 '미공개').
//    등기는 계약 몇 달 뒤에 끝나므로 지난 달도 계속 다시 받아야 채워진다(아래 taskAt). 호수는 어디에도 공개되지 않는다.
//    ⚠️ trade.js 에 같은 함수가 있다 — 고칠 때 반드시 동기화.
function dongOf(x) { return String(x.aptDong || '').trim(); }
function rnOf(x) { return String(x.contractType || '').trim() === '갱신' ? 1 : 0; }
function parseJibun(s) { const m = String(s || '').trim().match(/^산?(\d+)(?:-(\d+))?/); return m ? { bon: parseInt(m[1]), bu: m[2] != null ? parseInt(m[2]) : null } : null; }
function jbCompat(a, b) { return !!(a && b && a.bon === b.bon && (a.bu == null || b.bu == null || a.bu === b.bu)); }
const normalize = s => { let t = String(s || '').trim().replace(/[\s()（）·\-\/,，]/g, '').toUpperCase(); for (let i = 0; i < 2; i++) t = t.replace(/(아파트|APT|맨션|관리사무소|관리동)$/, ''); return t; };

function makeMatcher(rec) {
  const myJibun = parseJibun(rec.jibun);
  const myDongPart = (rec.dong || '').replace(/\s/g, '');
  const stripDev = s => String(s || '').replace(/^\s*(?:\(주\)|\(유\)|\(재\)|㈜|주식회사)\s*[^\s]*\s+/, '');
  const myName = normalize(stripDev(rec.name));
  const maulRe = /(?:^|\s)([가-힣]{2,5}마을)\s*(\d+)\s*단지/;
  const myMaul = String(rec.name).match(maulRe);
  const builtYear = rec.built;
  const buildYearMatch = x => { if (!builtYear) return true; const by = parseInt(x.buildYear || '0'); if (!by) return true; return by >= builtYear - 1 && by <= builtYear + 1; };
  const dongMatch = x => { if (!myDongPart) return true; const xd = (x.umdNm || '').replace(/\s/g, ''); if (!xd) return true; return myDongPart.includes(xd) || xd.includes(myDongPart); };
  const addrMatch = x => { if (!myJibun || !myDongPart) return false; const xj = parseJibun(x.jibun); if (!xj || xj.bon !== myJibun.bon) return false; if (myJibun.bu != null && xj.bu != null && xj.bu !== myJibun.bu) return false; return dongMatch(x); };
  const jibunSoft = x => { if (!myJibun) return true; const xj = parseJibun(x.jibun); return !xj || xj.bon === myJibun.bon; };
  // ⚠️ trade.js 와 반드시 동일하게 유지할 것 — 지번 공유 단지 판정
  const SH_ME = SHARED_JIBUN[String(rec.code || '')] || null;
  const siblingNames = ((SH_ME && SH_ME.sibs) || []).map(nm => normalize(stripDev(nm)));
  const myAreaBreak = SH_ME && SH_ME.ab;
  // K-apt는 한 단지로 등록했는데 국토부는 'N단지'로 쪼개 주는 경우
  //  예) 우리 '마포래미안푸르지오'(3,885세대) ↔ 국토부 '…1단지/2단지/4단지'
  //      우리 'DMC파크뷰자이'(4,300세대)      ↔ 국토부 '…1단지/2단지/3단지'
  //  ⚠️ 이때 대표지번도 다르다(우리 아현동 767 / 국토부 777) → 지번으로 검증할 수 없고
  //     법정동 + 건축년도(위에서 이미 검사)로만 판정한다.
  //  안전장치: 내 이름에 숫자가 전혀 없고 6자 이상일 때만. (짧거나 번호가 든 이름은 오매칭 위험)
  const splitBase = (!/\d/.test(myName) && myName.length >= 6) ? myName : null;
  const isSplitOf = n => {
    if (!splitBase || !n.startsWith(splitBase) || n === splitBase) return false;
    return /^\d{1,2}\s*(단지|차|블록|BL)$/.test(n.slice(splitBase.length));
  };

  const claimedByMe = x => {
    if (!siblingNames.length) return true;
    if (!areaFitsComplex(myAreaBreak, x.excluUseAr)) return false;  // 없는 평형 → 내 거래 아님
    const n = normalize(String(x.aptNm || ''));
    const mine = claimScore(n, myName);
    let best = mine;
    for (const sib of siblingNames) { const sc = claimScore(n, sib); if (sc > best) best = sc; }
    if (best === 0) return false;   // 아무 단지 이름과도 안 맞음 → 이 지번 단지가 아님
    return best <= mine;
  };
  return function (x) {
    // 예전엔 여기서 해제 거래를 버렸다. 이제는 cxOf() 로 표식만 붙인다.
    if (!buildYearMatch(x)) return false;
    if (addrMatch(x) && claimedByMe(x)) return true;
    const n = normalize(x.aptNm); if (!n || !myName) return false;
    const xj = parseJibun(x.jibun);
    if (n === myName) {
      if (dongMatch(x)) return myDongPart ? true : jibunSoft(x);
      // 법정동 표기 상이(가내리 vs 남성리) 대응 — 이름 완전일치 + 본번 일치면 인정
      return !!(xj && myJibun && xj.bon === myJibun.bon
                && (xj.bu == null || myJibun.bu == null || xj.bu === myJibun.bu));
    }
    // K-apt 한 단지 ↔ 국토부 N단지 쪼개기
    if (isSplitOf(n) && dongMatch(x)) return true;
    // 국토부명이 "기본명(브랜드)" 형태 → 괄호 떼면 우리 이름과 정확일치 + 같은 법정동이면 동일단지 (지번 상이 대응)
    var nBase = normalize(String(x.aptNm || '').replace(/\([^)]*\)/g, ''));
    if (nBase && nBase === myName && dongMatch(x)) return true;
    if (!dongMatch(x)) return false;
    const L = Math.min(n.length, myName.length); if (L < 4) return false;
    if (!(n.includes(myName) || myName.includes(n))) return false;
    const big = n.length >= myName.length ? n : myName; const small = big === n ? myName : n; const extra = big.replace(small, '');
    const bonOk = jbCompat(xj, myJibun);
    if (L >= 5) return bonOk || (!/\d/.test(extra) && extra.length <= 4);
    return bonOk;
  };
}

const mapT = x => `${parseInt(x.dealYear)}-${String(parseInt(x.dealMonth) || 1).padStart(2, '0')}`;
function parseItems(json) { const raw = json?.response?.body?.items?.item; if (!raw) return []; return Array.isArray(raw) ? raw : [raw]; }

const buyBase = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade';
const rentBase = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent';
const preBase = 'https://apis.data.go.kr/1613000/RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade';

const supaHeaders = () => ({ apikey: SUPABASE_KEY, 'Content-Type': 'application/json' });

// ⚠️ 조회 실패와 '행이 아직 없음'을 반드시 구분해야 한다.
//    예전엔 둘 다 null 을 돌려줘서, 슈파베이스가 한 번만 느려도 cursor 가 0 으로 리셋되고
//    그 0 이 그대로 저장되면서 전국 워밍 진행률이 통째로 날아갔다. (51.9% → 14.3%)
async function getState() {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/warm_state?id=eq.1&select=*`, { headers: supaHeaders(), signal: AbortSignal.timeout(8000) });
    if (!r.ok) return { error: true };
    const rows = await r.json();
    if (!Array.isArray(rows)) return { error: true };
    return rows[0] ? rows[0] : { empty: true };
  } catch { return { error: true }; }
}
// cursor 는 절대 뒤로 가지 않는다 (동시 실행이 겹쳐도 진행률이 깎이지 않게)
async function saveState(cursor, calls_today, day, floor) {
  if (typeof floor === 'number' && cursor < floor) cursor = floor;
  await fetch(`${SUPABASE_URL}/rest/v1/warm_state`, { method: 'POST', headers: { ...supaHeaders(), Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ id: 1, cursor, calls_today, day }), signal: AbortSignal.timeout(4000) }).catch(() => {});
}

// ⚠️ 2026-12-17 — 분양권이 4개월간 0건이던 수수께끼의 답이 여기 있었다.
//    공공데이터포털은 '키 미등록' 을 { OpenAPI_ServiceResponse: { cmmMsgHeader: ... } } 라는
//    **다른 모양의 봉투**로 돌려준다. resultCode 가 아예 없으니 아래 검사를 그냥 통과했고,
//    parseItems 가 빈 배열을 내서 "그 달엔 거래가 없었다" 와 구분이 안 됐다.
//    → 이제 keyErr 로 드러낸다. (분양권 RTMSDataSvcSilvTrade 는 활용신청이 안 돼 있다)
const safeJ = (u, ms) => fetch(u, { signal: AbortSignal.timeout(ms) })
  .then(r => r.json())
  .then(j => {
    const cm = j?.OpenAPI_ServiceResponse?.cmmMsgHeader;
    if (cm) return { items: [], err: true, keyErr: String(cm.returnAuthMsg || cm.errMsg || '인증오류') };
    const c = j?.response?.header?.resultCode;
    if (c && c !== '00' && c !== '000') return { items: [], err: true };
    return { items: parseItems(j), err: false };
  })
  .catch(() => ({ items: [], err: true }));

// ⚠️ 2026-12-18 — 상태 페이지에 '시세 마지막 계산' 을 넣은 이유.
//    시세 계산 cron 이 12/5 부터 매일 2분 timeout 으로 죽었는데 **두 달간 아무도 몰랐다.**
//    이 페이지엔 워밍만 보였기 때문이다. 자동작업을 새로 만들면
//    **반드시 여기에 '마지막으로 성공한 시각' 한 줄을 추가할 것.**
async function latestAt(path) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: supaHeaders(), signal: AbortSignal.timeout(6000) });
    const a = await r.json();
    return (Array.isArray(a) && a[0] && a[0].updated_at) ? a[0].updated_at : null;
  } catch { return null; }
}

// 카운트 한 건 (PostgREST count=exact)
async function countOf(path) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { ...supaHeaders(), Prefer: 'count=exact', Range: '0-0' }, signal: AbortSignal.timeout(6000) });
    const cr = r.headers.get('content-range') || '';
    const n = parseInt((cr.split('/')[1] || '').trim());
    return isNaN(n) ? null : n;
  } catch { return null; }
}

module.exports = async (req, res) => {
  // ── 상태 확인은 비밀키 없이 (URL 에 키가 들어가면 자동화 도구가 차단한다) ──
  //    읽기 전용이고 진행률만 보여주므로 공개해도 문제 없음. 워밍 실행은 아래에서 키 검사.
  if (req.query.status === '1') {
    if (!SUPABASE_URL || !SUPABASE_KEY) { res.status(200).send('환경변수 없음'); return; }
    const st = await getState();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (st && st.error) { res.end('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:20px">상태 조회 실패 — 잠시 후 다시 확인하세요.</body>'); return; }
    const cursor = (st && !st.empty) ? (st.cursor || 0) : 0;
    const done = cursor >= TOTAL_TASKS;
    const pct = ((Math.min(cursor, TOTAL_TASKS) / TOTAL_TASKS) * 100).toFixed(1);
    // 백필이 끝난 뒤엔 최근 3개월·지난 21개월을 어디까지 다시 받았는지 보여준다
    const pos = refreshPos(Math.max(cursor - TOTAL_TASKS, 0));
    const lapPct = ((pos.recent % REFRESH_TASKS) / REFRESH_TASKS * 100).toFixed(1), oldPct = ((pos.older % OLDER_TASKS) / OLDER_TASKS * 100).toFixed(1);

    const [aptTotal, blank, newReports, discRow, metricsAt] = await Promise.all([
      countOf('apt_map?select=code'),
      countOf('apt_metrics?select=kapt_code&price_m=is.null'),
      // ⚠️ 내용은 안 보여준다 — 이 페이지는 비밀키 없이 열리는 공개 페이지다.
      //    손님이 적은 글이 그대로 노출되면 안 된다. 건수만.
      countOf('apt_reports?select=id&status=eq.new'),
      fetch(`${SUPABASE_URL}/rest/v1/briefs?id=eq.disc_state&select=data`, { headers: supaHeaders(), signal: AbortSignal.timeout(6000) })
        .then(r => r.json()).then(a => (a && a[0] && a[0].data) || null).catch(() => null),
      latestAt('apt_metrics?select=updated_at&order=updated_at.desc&limit=1'),
    ]);

    // '며칠 전' 을 사람이 바로 읽게. 이틀 넘으면 빨간 경고.
    const KST = t => new Date(new Date(t).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
    const daysAgo = t => (Date.now() - new Date(t).getTime()) / 86400000;
    const stale = (t, limitDays) => t === null ? true : daysAgo(t) > limitDays;
    const warn = txt => `<span style="color:#dc2626;font-weight:700"> ← ${txt}</span>`;

    const metricsLine = metricsAt
      ? `${KST(metricsAt)} (${Math.floor(daysAgo(metricsAt))}일 전)`
        + (stale(metricsAt, 2) ? warn('이틀 넘게 안 돌았습니다. 확인 필요') : '')
      : '조회실패' + warn('확인 필요');

    const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const warmDay = (st && st.day) || '-';
    const warmLine = warmDay + (warmDay !== today ? warn('오늘 한 번도 안 돌았습니다') : '');
    const d = discRow || {};
    const discLine = discRow
      ? `${d.i || 0} / ${d.total || 252} 시군구 · 누적 저장 ${d.saved || 0}개 · 갱신 ${d.at || '-'}`
      : '기록 없음 (브라우저 탐색 루프 미실행)';

    res.end(`<!doctype html><meta charset="utf-8"><title>아구구 작업 상태</title>`
      + `<body style="font-family:sans-serif;padding:20px;line-height:1.8">`
      + `<h2>아구구 백그라운드 작업 상태</h2>`
      + `<p>실거래가 워밍(전국 24개월 백필): <b>${pct}%</b> (${Math.min(cursor, TOTAL_TASKS)} / ${TOTAL_TASKS} 태스크) — ${done ? '✅ 완료' : '⏳ 진행 중'}</p>`
      + (done ? `<p>최근 3개월 다시 받기(하루 한 바퀴): 이번 바퀴 <b>${lapPct}%</b> (${REFRESH_MONTHS.join(', ')})</p><p>지난 달 전부 다시 받기(5~6일에 한 바퀴, 동·취소 반영): 이번 바퀴 <b>${oldPct}%</b> (${OLDER_MONTHS[OLDER_MONTHS.length - 1]}~${OLDER_MONTHS[0]})</p>` : '')
      + `<p>오늘 국토부 호출: ${(st && st.calls_today) || 0} · 마지막 실행일: ${warmLine}</p>`
      + `<p><b>시세 계산</b>(매일 새벽 4시): ${metricsLine}</p>`
      + `<p>누락단지 탐색: ${discLine}</p>`
      + `<p>지도 단지 수(apt_map): ${aptTotal === null ? '조회실패' : aptTotal}</p>`
      + `<p>시세 없는 단지: ${blank === null ? '조회실패' : blank}</p>`
      + `<p>새 단지제보: ${newReports === null ? '조회실패' : newReports + '건'}${newReports > 0 ? ' ← 확인 필요' : ''}</p>`
      + `</body>`);
    return;
  }

  if ((req.query.secret || '') !== WARM_SECRET) { res.status(403).json({ error: 'forbidden' }); return; }
  if (!SUPABASE_URL || !SUPABASE_KEY) { res.status(200).json({ ok: false, reason: 'no env' }); return; }

  // ── 특정 시군구만 다시 워밍 ────────────────────────────────────────
  //  행정구역 개편으로 빈 채 박제된 지역을 전체 재워밍 없이 복구할 때 쓴다.
  //    /api/warm?secret=...&lawd=29170[&from=0]
  //  응답의 next 를 다음 호출의 from 으로 넘기면 이어서 진행된다. done:true 면 끝.
  if (req.query.lawd) {
    const lawd = String(req.query.lawd).replace(/[^0-9]/g, '');
    if (lawd.length !== 5) { res.status(400).json({ error: 'lawd 5자리 필요' }); return; }
    const t1 = Date.now();
    const complexes = APT_BY_PREFIX.get(lawd.slice(0, 4)) || [];
    const targets = lawdTargets(lawd);
    let i = parseInt(req.query.from || '0') || 0, saved = 0, calls = 0, empty = 0;
    while (i < MONTHS.length && (Date.now() - t1) < TIME_BUDGET_MS) {
      const ym = MONTHS[i];
      const packs = [];
      for (const tg of targets) {
        packs.push(await Promise.all([
          safeJ(`${buyBase}?serviceKey=${GKEY}&LAWD_CD=${tg}&DEAL_YMD=${ym}&numOfRows=1000&_type=json`, 9000),
          safeJ(`${rentBase}?serviceKey=${GKEY}&LAWD_CD=${tg}&DEAL_YMD=${ym}&numOfRows=1000&_type=json`, 9000),
          safeJ(`${preBase}?serviceKey=${GKEY}&LAWD_CD=${tg}&DEAL_YMD=${ym}&numOfRows=1000&_type=json`, 9000),
        ]));
        calls += 3;
      }
      const bRaw = [].concat(...packs.map(p => p[0].items));
      const rRaw = [].concat(...packs.map(p => p[1].items));
      const pRaw = [].concat(...packs.map(p => p[2].items));
      if (packs.some(p => p[0].err || p[1].err)) {
        const ke = (packs.find(p => p[0].keyErr || p[1].keyErr) || {});
        res.status(200).json({ ok: true, stopped: 'API 오류 — 다음 호출에서 재개', lawd, next: i, saved, calls,
          keyErr: ke[0]?.keyErr || ke[1]?.keyErr || undefined });
        return;
      }
      // 분양권은 실패해도 멈추지 않는다(매매·전월세가 본체). 다만 원인은 남긴다.
      const preKeyErr = (packs.find(p => p[2].keyErr) || [])[2]?.keyErr;
      if (preKeyErr) console.log('[warm] 분양권 API 사용 불가: ' + preKeyErr);
      if (!bRaw.length && !rRaw.length && !pRaw.length) empty++;
      const rows = [];
      for (const rec of complexes) {
        const match = makeMatcher(rec);
        const buy = bRaw.filter(match).map(x => ({ t: mapT(x), day: String(x.dealDay || '').trim(), p: parsePrice(x.dealAmount), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), g: dongOf(x), x: cxOf(x) }));
        pRaw.filter(match).forEach(x => buy.push({ t: mapT(x), day: String(x.dealDay || '').trim(), p: parsePrice(x.dealAmount), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), x: cxOf(x), pre: String(x.ownershipGbn || '').trim().startsWith('입') ? '입' : '분' }));
        const rents = rRaw.filter(match);
        const jeonse = rents.filter(x => !parsePrice(x.monthlyRent)).map(x => ({ t: mapT(x), day: String(x.dealDay || '').trim(), p: parsePrice(x.deposit), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), x: cxOf(x), r: rnOf(x) }));
        const monthly = rents.filter(x => parsePrice(x.monthlyRent) > 0).map(x => ({ t: mapT(x), day: String(x.dealDay || '').trim(), d: parsePrice(x.deposit), m: parsePrice(x.monthlyRent), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), x: cxOf(x), r: rnOf(x) }));
        if (buy.length || jeonse.length || monthly.length) {
          rows.push({ kapt_code: rec.code, ym, buy, jeonse, monthly, lawd_cd: lawd, apt_name: [rec.name, rec.dong, rec.jibun].join('|'), fetched_at: new Date().toISOString() });
        }
      }
      if (rows.length) {
        await fetch(`${SUPABASE_URL}/rest/v1/apt_transactions`, { method: 'POST', headers: { ...supaHeaders(), Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(rows), signal: AbortSignal.timeout(8000) }).catch(() => {});
        saved += rows.length;
      }
      i++;
    }
    res.status(200).json({ ok: true, lawd, targets, 단지수: complexes.length, next: i,
      done: i >= MONTHS.length, months: MONTHS.length, saved, calls, 빈달: empty,
      경고: (i >= MONTHS.length && empty === MONTHS.length) ? '전 기간 0건 — 코드가 아직 틀렸을 수 있음' : undefined });
    return;
  }

  const t0 = Date.now();
  const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);   // 한국 날짜 (세계시로 적으면 아침 9시까지 상태 페이지에 '오늘 안 돌았다' 고 잘못 뜬다)
  const st = await getState();
  if (st && st.error) { res.status(200).json({ ok: false, reason: '상태 조회 실패 — 이번 실행 건너뜀(진행률 보호)' }); return; }
  const startCursor = (st && !st.empty) ? (st.cursor || 0) : 0;
  let cursor = startCursor;
  let calls_today = (st && !st.empty && st.day === today) ? (st.calls_today || 0) : 0;

  if (calls_today >= DAILY_CALL_CAP) { res.status(200).json({ ok: true, paused: 'daily cap 도달', cursor, percent: ((cursor / TOTAL_TASKS) * 100).toFixed(1) + '%', calls_today }); return; }

  let processed = 0;
  while (processed < RUN_TASK_CAP && calls_today < DAILY_CALL_CAP && (Date.now() - t0) < TIME_BUDGET_MS) {
    const task = taskAt(cursor);
    const lawd = task.lawd;
    const ym = task.ym;
    const complexes = APT_BY_PREFIX.get(lawd.slice(0, 4)) || [];

    // 개편된 지역은 새 코드(여럿일 수 있음)로 물어서 합친다
    const targets = lawdTargets(lawd);
    const packs = [];
    for (const tg of targets) {
      packs.push(await Promise.all([
        safeJ(`${buyBase}?serviceKey=${GKEY}&LAWD_CD=${tg}&DEAL_YMD=${ym}&numOfRows=1000&_type=json`, 9000),
        safeJ(`${rentBase}?serviceKey=${GKEY}&LAWD_CD=${tg}&DEAL_YMD=${ym}&numOfRows=1000&_type=json`, 9000),
        safeJ(`${preBase}?serviceKey=${GKEY}&LAWD_CD=${tg}&DEAL_YMD=${ym}&numOfRows=1000&_type=json`, 9000),
      ]));
      calls_today += 3;
    }
    const bR = { items: [].concat(...packs.map(p => p[0].items)), err: packs.some(p => p[0].err) };
    const rR = { items: [].concat(...packs.map(p => p[1].items)), err: packs.some(p => p[1].err) };
    const pR = { items: [].concat(...packs.map(p => p[2].items)), err: packs.some(p => p[2].err) };

    // 코어(매매·전월세) 에러 = 한도초과/장애 가능성 → 빈데이터 박제 방지 위해 캐싱 스킵 + 정지
    if (bR.err || rR.err) {
      await saveState(cursor, calls_today, today, startCursor);
      res.status(200).json({ ok: true, stopped: 'API 오류(한도초과 가능) — 다음 실행에서 재개', cursor, percent: ((cursor / TOTAL_TASKS) * 100).toFixed(1) + '%', calls_today });
      return;
    }

    const bRaw = bR.items, rRaw = rR.items, pRaw = pR.items;
    const rows = [];
    for (const rec of complexes) {
      const match = makeMatcher(rec);
      const buy = bRaw.filter(match).map(x => ({ t: mapT(x), day: String(x.dealDay || '').trim(), p: parsePrice(x.dealAmount), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), g: dongOf(x), x: cxOf(x) }));
      pRaw.filter(match).forEach(x => buy.push({ t: mapT(x), day: String(x.dealDay || '').trim(), p: parsePrice(x.dealAmount), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), x: cxOf(x), pre: String(x.ownershipGbn || '').trim().startsWith('입') ? '입' : '분' }));
      const rents = rRaw.filter(match);
      const jeonse = rents.filter(x => !parsePrice(x.monthlyRent)).map(x => ({ t: mapT(x), day: String(x.dealDay || '').trim(), p: parsePrice(x.deposit), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), x: cxOf(x), r: rnOf(x) }));
      const monthly = rents.filter(x => parsePrice(x.monthlyRent) > 0).map(x => ({ t: mapT(x), day: String(x.dealDay || '').trim(), d: parsePrice(x.deposit), m: parsePrice(x.monthlyRent), a: parseFloat(x.excluUseAr || 0), f: String(x.floor || '').trim(), x: cxOf(x), r: rnOf(x) }));
      // 데이터 있는 단지만 저장 — 시(4자리) 형제코드 조회로 같은 단지가 여러 코드 태스크에 걸리므로, 빈 결과가 데이터를 덮어쓰지 않게 함
      if (buy.length || jeonse.length || monthly.length) {
        rows.push({ kapt_code: rec.code, ym, buy, jeonse, monthly, lawd_cd: lawd, apt_name: [rec.name, rec.dong, rec.jibun].join('|'), fetched_at: new Date().toISOString() });
      }
    }
    if (rows.length) {
      await fetch(`${SUPABASE_URL}/rest/v1/apt_transactions`, { method: 'POST', headers: { ...supaHeaders(), Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(rows), signal: AbortSignal.timeout(8000) }).catch(() => {});
    }
    cursor++; processed++;
  }

  await saveState(cursor, calls_today, today, startCursor);
  res.status(200).json({ ok: true, mode: cursor >= TOTAL_TASKS ? '전체 다시 받기' : '백필', processed, cursor, totalTasks: TOTAL_TASKS, percent: ((Math.min(cursor, TOTAL_TASKS) / TOTAL_TASKS) * 100).toFixed(1) + '%', calls_today, day: today });
};
