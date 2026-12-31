// 실거래가 조회 - /api/trade?code=KAPT_CODE (매칭 v2: 주소 우선)
// 단일 월 스트리밍: ?code=XXX&ym=YYYYMM
// Supabase 캐시: 2개월 이상 지난 월은 영구, 최근 2개월은 24h TTL

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;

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

function supaHeaders() {
  return { 'apikey': SUPABASE_KEY, 'Content-Type': 'application/json' };
}

// 거래가 하나도 없는 캐시 행인지.
//  ⚠️ '0건'을 영구 캐시로 두면 신축 단지가 통째로 빈 화면이 된다.
//     (예: 이문아이파크자이 4,169세대 — 수집 당시엔 입주 전이라 0건,
//      이후 국토부에 122건이 쌓였는데도 영구 캐시라 다시 안 봄)
//     → 0건 행은 영구로 두지 않고 ZERO_TTL 마다 한 번씩 다시 확인한다.
const ZERO_TTL = 30 * 86400000;   // 30일
function rowEmpty(row) {
  const n = a => (Array.isArray(a) ? a.length : 0);
  return (n(row.buy) + n(row.jeonse) + n(row.monthly)) === 0;
}

// 자동 수집(워밍)이 살아 있으면 2024-08 부터는 DB 가 최신이다.
//  워밍은 **바뀐 줄만** 저장하므로(scripts/tx_skip_same.sql) 안 바뀐 줄은 fetched_at 이 옛날 그대로다.
//  → 날짜만 보고 '오래됐다'고 국토부를 다시 부르면 안 된다. 워밍이 이틀 넘게 멈추면 예전처럼 날짜로 판단한다.
//  동(g) 칸이 아직 없는 옛 줄은 믿지 않는다 (다시 받으면 동이 채워진다).
async function warmAlive() {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/briefs?id=eq.warm_status&select=ok:data->>okAt`, { headers: supaHeaders(), signal: AbortSignal.timeout(2000) });
    const a = await r.json();
    return !!(a && a[0] && a[0].ok && Date.now() - Date.parse(a[0].ok) < 2 * 86400000);
  } catch { return false; }
}
const DB_FROM = '202408';   // DB 가 통째로 갖고 있는 첫 달. ⚠️ warm.js 와 동기화
const hasDong = row => (row.buy || []).every(x => x.pre || 'g' in x);
function trusted(row, ym, alive) { return alive && ym >= DB_FROM && !rowEmpty(row) && hasDong(row); }
// 2024-08 이전은 워밍이 안 돈다. 동 칸이 없는 옛 줄은 국토부에 다시 물어야 동이 나온다.
const oldNoDong = (row, ym) => ym < DB_FROM && !hasDong(row);

// ⚠️ '782-' = 782번지, 부번 없음. K-apt 가 이렇게 주는 단지가 933곳인데 예전엔 번지로 못 읽어 거래를 못 이었다(2026-12-31). '782-0' 으로 바꿔 옆 번지(782-3) 거래는 안 섞이게 한다.
async function ownInfo(code) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/apt_map?code=eq.${encodeURIComponent(code)}&select=name,bjd_code,sigungu_code,jibun_addr`, { headers: supaHeaders(), signal: AbortSignal.timeout(2500) });
    const a = (await r.json())[0];
    return a ? { bjdCode: a.bjd_code || a.sigungu_code || '', kaptName: a.name || '', kaptAddr: a.jibun_addr || '' } : null;
  } catch { return null; }
}

// 캐시 조회
async function getCached(code, ym) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  try {
    const [r, alive] = await Promise.all([fetch(
      `${SUPABASE_URL}/rest/v1/apt_transactions?kapt_code=eq.${encodeURIComponent(code)}&ym=eq.${ym}&select=buy,jeonse,monthly,lawd_cd,apt_name,fetched_at`,
      { headers: supaHeaders(), signal: AbortSignal.timeout(2500) }
    ), warmAlive()]);
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows[0]) return null;
    const row = rows[0];
    // 필터 로직 v2(주소 우선 매칭) 이전에 저장된 캐시는 전부 무효 (잘못된 0건 박제 방지)
    if (new Date(row.fetched_at).getTime() < Date.parse('2026-06-14T07:00:00Z')) return null;
    // apt_name 컬럼에 "단지명|법정동|지번" 패킹돼 있음 (구버전은 단지명만)
    const packed = String(row.apt_name || '').split('|');
    row.apt_name_clean = packed[0] || '';
    row.legal_dong = packed[1] || '';
    row.jibun_full = packed[2] || '';
    // 거래취소(계약해제)가 뒤늦게 반영될 수 있어 3단계 TTL:
    //  최근 2개월=24h, 2~7개월=7일(취소 반영), 7개월+=영구
    const ymDate = new Date(parseInt(ym.slice(0,4)), parseInt(ym.slice(4,6))-1, 1);
    const cutPerm = new Date(); cutPerm.setMonth(cutPerm.getMonth()-7);
    const cutRecent = new Date(); cutRecent.setMonth(cutRecent.getMonth()-2);
    const age = Date.now() - new Date(row.fetched_at).getTime();
    const empty = rowEmpty(row);
    if (trusted(row, ym, alive)) return row;
    if (oldNoDong(row, ym)) return null;
    if (ymDate < cutPerm) return (!empty || age < ZERO_TTL) ? row : null;  // 7개월+ : 거래 있으면 영구, 0건이면 30일
    if (ymDate < cutRecent) return age < 7*86400000 ? row : null;          // 2~7개월 : 7일 TTL
    return age < 86400000 ? row : null;                                   // 최근 2개월 : 24시간 TTL
  } catch { return null; }
}

// 배치 캐시 조회: 여러 월을 Supabase 쿼리 1번으로 (속도 핵심)
async function getCachedBatch(code, months) {
  if (!SUPABASE_URL || !SUPABASE_KEY || !months.length) return {};
  try {
    const [r, alive] = await Promise.all([fetch(
      `${SUPABASE_URL}/rest/v1/apt_transactions?kapt_code=eq.${encodeURIComponent(code)}&ym=in.(${months.join(',')})&select=ym,buy,jeonse,monthly,lawd_cd,apt_name,fetched_at`,
      { headers: supaHeaders(), signal: AbortSignal.timeout(3500) }
    ), warmAlive()]);
    const rows = await r.json();
    const out = {};
    if (Array.isArray(rows)) {
      const cutPerm = new Date(); cutPerm.setMonth(cutPerm.getMonth() - 7);
      const cutRecent = new Date(); cutRecent.setMonth(cutRecent.getMonth() - 2);
      for (const row of rows) {
        if (new Date(row.fetched_at).getTime() < Date.parse('2026-06-14T07:00:00Z')) continue; // 구버전 무효
        const ymDate = new Date(parseInt(row.ym.slice(0,4)), parseInt(row.ym.slice(4,6)) - 1, 1);
        const age = Date.now() - new Date(row.fetched_at).getTime();
        let ok;
        const empty = rowEmpty(row);
        if (trusted(row, row.ym, alive)) ok = true;
        else if (oldNoDong(row, row.ym)) ok = false;
        else if (ymDate < cutPerm) ok = !empty || age < ZERO_TTL;  // 7개월+ : 거래 있으면 영구, 0건이면 30일
        else if (ymDate < cutRecent) ok = age < 7*86400000;   // 2~7개월 : 7일 TTL(취소 반영)
        else ok = age < 86400000;                             // 최근 2개월 : 24시간 TTL
        if (ok) out[row.ym] = row;
      }
    }
    return out;
  } catch { return {}; }
}

// 배치 캐시 저장 (여러 행 한 번에, fire-and-forget)
function setCachedBatch(rows) {
  if (!SUPABASE_URL || !SUPABASE_KEY || !rows.length) return;
  fetch(`${SUPABASE_URL}/rest/v1/apt_transactions`, {
    method: 'POST',
    headers: { ...supaHeaders(), 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify(rows),
    signal: AbortSignal.timeout(6000)
  }).catch(() => {});
}

async function pmapS(arr, fn, limit) {
  let i = 0; const ws = [];
  for (let w = 0; w < Math.min(limit, arr.length); w++) ws.push((async () => { while (i < arr.length) { const x = i++; await fn(arr[x]); } })());
  await Promise.all(ws);
}

// 캐시 저장 (fire-and-forget)
function setCached(code, ym, data) {
  if (!SUPABASE_URL || !SUPABASE_KEY) return;
  fetch(`${SUPABASE_URL}/rest/v1/apt_transactions`, {
    method: 'POST',
    headers: { ...supaHeaders(), 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({
      kapt_code: code, ym,
      buy: data.buy, jeonse: data.jeonse, monthly: data.monthly,
      lawd_cd: data.lawdCd, apt_name: data.aptName,
      fetched_at: new Date().toISOString()
    }),
    signal: AbortSignal.timeout(4000)
  }).catch(() => {});
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store'); // Supabase가 캐시 담당

  const { code } = req.query;
  if (!code) return res.status(400).json({ error: 'code 필요' });

  const ym = req.query.ym;

  // ── Supabase 캐시 히트 (단일 월 모드만) ──
  if (ym) {
    const cached = await getCached(code, ym);
    if (cached) {
      return res.status(200).json({
        aptName:   cached.apt_name_clean || '',
        lawdCd:    cached.lawd_cd  || '',
        legalDong: cached.legal_dong || '',
        jibunFull: cached.jibun_full || '',
        buy:       cached.buy      || [],
        jeonse:    cached.jeonse   || [],
        monthly:   cached.monthly  || [],
        fromCache: true
      });
    }
  }

  // ── 배치 모드 (?yms=202501,202502,...) : Supabase 쿼리 1번으로 캐시 일괄 조회 ──
  const ymsParam = req.query.yms ? String(req.query.yms).split(',').filter(m => /^\d{6}$/.test(m)).slice(0, 60) : null;
  let batchCached = null, batchMissing = null;
  if (ymsParam && ymsParam.length) {
    batchCached = await getCachedBatch(code, ymsParam);
    batchMissing = ymsParam.filter(m => !batchCached[m]);
    // 🔧 자가치유: 매칭 개선 이전에 '0건'으로 박제된 단지는 딱 한 번 재조회해서 채움.
    //    (재조회하면 fetched_at 갱신 → 다음부턴 재반복 안 함. 진짜 거래 없는 단지도 1회만 확인 후 통과.)
    if (!batchMissing.length) {
      let tot = 0, oldest = Infinity;
      for (const m of ymsParam) {
        const r2 = batchCached[m];
        tot += (r2.buy ? r2.buy.length : 0) + (r2.jeonse ? r2.jeonse.length : 0) + (r2.monthly ? r2.monthly.length : 0);
        const ft = Date.parse(r2.fetched_at || 0); if (ft < oldest) oldest = ft;
      }
      if (tot === 0 && oldest < Date.parse('2026-08-04T12:00:00Z')) batchMissing = ymsParam.slice();
    }
    // 전부 캐시 → V4/국토부 호출 0회, 즉시 응답 (아실급 속도)
    if (!batchMissing.length) {
      const first = batchCached[ymsParam[0]];
      const packed = String(first.apt_name || '').split('|');
      const buy = [], jeonse = [], monthly = [];
      for (const m of ymsParam) {
        const r2 = batchCached[m];
        (r2.buy || []).forEach(x => buy.push(x));
        (r2.jeonse || []).forEach(x => jeonse.push(x));
        (r2.monthly || []).forEach(x => monthly.push(x));
      }
      return res.status(200).json({
        aptName: packed[0] || '', lawdCd: first.lawd_cd || '',
        legalDong: packed[1] || '', jibunFull: packed[2] || '',
        buy, jeonse, monthly, missing: [], fromCache: true
      });
    }
  }

  const KEY = encodeURIComponent(((process.env.DATA_KEY || '').trim() || '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf'));

  // lawdCd / aptName 결정
  let lawdCd = req.query.lawdCd || '';
  let aptName = req.query.aptName ? decodeURIComponent(req.query.aptName) : '';
  let aptLegalDong = req.query.legalDong ? decodeURIComponent(req.query.legalDong) : '';
  let aptJibunNum  = parseInt(req.query.jibunNum || '0') || 0;
  let aptJibunFull = req.query.jibunFull ? decodeURIComponent(req.query.jibunFull) : '';

  if (!lawdCd || !aptName) {
    if (code.startsWith('DISC_')) {
      const parts = code.split('_');
      lawdCd = parts[1];
      aptName = parts.slice(2).join('_');
      if (!lawdCd || lawdCd.length !== 5) return res.status(400).json({ error: '잘못된 DISC 코드' });
    } else {
      let item;
      try {
        const v4 = await fetch(
          `https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5?serviceKey=${KEY}&kaptCode=${code}&_type=json`,
          { signal: AbortSignal.timeout(7000) }
        );
        item = (await v4.json())?.response?.body?.item;
      } catch(e) {}
      // K-apt 가 답을 안 주는 단지(예: 천내우방맨션) → 우리 DB 의 이름·주소로 찾는다. 예전엔 여기서 끝나 거래가 통째로 안 보였다.
      if (!item || !item.bjdCode) item = await ownInfo(code) || item;
      if (!item) return res.status(404).json({ error: '단지 정보 없음' });
      const bjdCode = item.bjdCode || '';
      aptName = (item.kaptName || '').trim();
      lawdCd = bjdCode.substring(0, 5);
      if (lawdCd.length < 5) return res.status(400).json({ error: 'lawd_cd 없음' });

      // 법정동명 + 지번 추출 (kaptAddr: "충남 아산시 배방읍 장재리 123-4")
      // 읍/면 아래 리까지 전부 수집 — 국토부 umdNm이 "배방읍"일 수도 "장재리"일 수도 있음
      const kaptAddr = (item.kaptAddr || '').trim();
      if (kaptAddr) {
        const parts = kaptAddr.replace(/\s+/g, ' ').split(' ');
        let passedGungu = false;
        const dongs = [];
        for (const p of parts) {
          if (/^산?\d+(-\d*)?(번지)?$/.test(p)) { aptJibunFull = p.replace(/번지$/, '').replace(/-$/, '-0'); break; }
          if (!passedGungu) { if (/[시군구]$/.test(p)) passedGungu = true; continue; }
          if (/[동읍면리가]$/.test(p)) dongs.push(p);
        }
        if (dongs.length) aptLegalDong = dongs.join(' ');
        if (aptJibunFull) aptJibunNum = parseInt(aptJibunFull.replace(/^산/, '').split('-')[0]) || 0;
      }
    }
  }

  // 조회 월 목록
  let months = [];
  if (ym) {
    months = [ym];
  } else {
    const monthCount = Math.min(parseInt(req.query.months) || 24, 24);
    const now = new Date();
    for (let i = 0; i < monthCount; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push(`${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
  }

  function parseItems(json) {
    const raw = json?.response?.body?.items?.item;
    if (!raw) return [];
    return Array.isArray(raw) ? raw : [raw];
  }
  function parsePrice(s) { return parseInt(String(s || '0').replace(/[^0-9]/g, '')) || 0; }
  // ── 해제(취소) · 재계약(갱신) 표식 ───────────────────────────────
  // ⚠️ 예전엔 해제된 거래를 aptMatch 에서 통째로 버렸다. 그래서 화면에 안 보였다.
  //    이제는 들고 와서 `x`(해제일) 플래그만 붙인다 — 화면에서 줄 긋고 회색으로 보여주기 위함.
  //    🔴 단, 평균가·최고가·시세 계산에선 반드시 제외할 것.
  //       높은 값에 신고했다 취소하는 식으로 호가를 올리는 경우가 있다.
  //    `x` 가 있으면 취소된 거래다. 값은 해제일(없으면 '1').
  function cxOf(x) {
    if (!String(x.cdealType || '').trim()) return '';
    return String(x.cdealDay || '').trim() || '1';
  }
  // 전월세 계약구분: '갱신' = 살던 세입자가 재계약한 건(새로 구한 시세가 아님)
  // 동(棟) — 등기까지 끝난 매매만 공개. '' = 아직 공개 안 됨. ⚠️ warm.js 와 동기화.
  function dongOf(x) { return String(x.aptDong || '').trim(); }
  function rnOf(x) { return String(x.contractType || '').trim() === '갱신' ? 1 : 0; }

  // 준공년도 (프론트에서 전달 → 건축년도 크로스체크용)
  const builtYear = parseInt(req.query.builtYear || '0') || 0;

  // 지번 소스 우선순위: kaptAddr 파싱 > jibunFull 파라미터 > jibunNum 파라미터 > 핀 데이터(jibun)
  if (!aptJibunFull && aptJibunNum) aptJibunFull = String(aptJibunNum);
  if (!aptJibunFull && /^\d/.test(String(req.query.jibun || ''))) aptJibunFull = String(req.query.jibun).trim().replace(/-$/, '-0');

  function parseJibun(s) {
    const m = String(s || '').trim().match(/^산?(\d+)(?:-(\d+))?/);
    return m ? { bon: parseInt(m[1]), bu: m[2] != null ? parseInt(m[2]) : null } : null;
  }
  const myJibun = parseJibun(aptJibunFull);
  const myDongPart = aptLegalDong.replace(/\s/g, ''); // "배방읍장재리"

  const normalize = s => {
    let t = String(s || '').trim().replace(/[\s()（）·\-\/,，]/g, '').toUpperCase();
    for (let i = 0; i < 2; i++) t = t.replace(/(아파트|APT|맨션|관리사무소|관리동)$/, '');
    return t;
  };
  // 시행사/시공사/관리사 접두 제거 후 매칭 (예: "(주)일택 호려울마을10단지" → "호려울마을10단지")
  const stripDev = s => String(s || '').replace(/^\s*(?:\(주\)|\(유\)|\(재\)|㈜|주식회사)\s*[^\s]*\s+/, '');
  const myName = normalize(stripDev(aptName));
  // 신도시 정준 식별자 "○○마을N단지" (브랜드 위치가 우리쪽 접두 / 국토부쪽 괄호로 달라도 매칭)
  const maulRe = /(?:^|\s)([가-힣]{2,5}마을)\s*(\d+)\s*단지/;
  const myMaul = String(aptName).match(maulRe);

  // 지번 완전 호환 (본번 일치 + 부번은 양쪽 다 있을 때만 비교)
  function jbCompat(a, b) {
    return !!(a && b && a.bon === b.bon && (a.bu == null || b.bu == null || a.bu === b.bu));
  }

  // 건축년도 ±1년 (필드 없으면 통과)
  function buildYearMatch(x) {
    if (!builtYear) return true;
    const by = parseInt(x.buildYear || '0');
    if (!by) return true;
    return by >= builtYear - 1 && by <= builtYear + 1;
  }

  // 법정동: umdNm("배방읍"/"장재리"/"배방읍 장재리")이 주소 동·읍·면·리 부분과 겹치면 OK
  function dongMatch(x) {
    if (!myDongPart) return true;
    const xd = (x.umdNm || '').replace(/\s/g, '');
    if (!xd) return true;
    return myDongPart.includes(xd) || xd.includes(myDongPart);
  }

  // ① 주소 일치 = 법정동 + 지번 본번 (부번은 양쪽 다 있을 때만 비교)
  //    같은 동, 같은 필지면 같은 단지 → 단지명 표기가 달라도 매칭
  function addrMatch(x) {
    if (!myJibun || !myDongPart) return false;
    const xj = parseJibun(x.jibun);
    if (!xj || xj.bon !== myJibun.bon) return false;
    if (myJibun.bu != null && xj.bu != null && xj.bu !== myJibun.bu) return false;
    return dongMatch(x);
  }

  // ② 이름 매칭 경로용 지번 soft 체크 (정보 있으면 본번 일치해야)
  function jibunSoft(x) {
    if (!myJibun) return true;
    const xj = parseJibun(x.jibun);
    return !xj || xj.bon === myJibun.bon;
  }

  // 나와 지번을 공유하는 형제 단지 이름들 (없으면 빈 배열)
  const SH_ME = SHARED_JIBUN[String(req.query.code || '')] || null;
  const siblingNames = ((SH_ME && SH_ME.sibs) || []).map(nm => normalize(stripDev(nm)));
  const myAreaBreak = SH_ME && SH_ME.ab;
  function claimedByMe(x) {
    if (!siblingNames.length) return true;        // 지번을 혼자 쓰는 단지 → 종전대로
    // ① 평형 구성에 없는 면적이면 내 단지 거래가 아니다 (가장 확실한 근거)
    if (!areaFitsComplex(myAreaBreak, x.excluUseAr)) return false;
    // ② 단지명으로 주인을 가린다
    const n = normalize(String(x.aptNm || ''));
    const mine = claimScore(n, myName);
    let best = mine;
    for (const sib of siblingNames) { const sc = claimScore(n, sib); if (sc > best) best = sc; }
    if (best === 0) return false;                 // 아무 단지 이름과도 안 맞음 → 이 지번 단지가 아님
    if (best > mine) return false;                // 형제가 더 잘 맞음 → 내 거래 아님
    return true;
  }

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

  function aptMatch(x) {
    // 예전엔 여기서 해제 거래를 버렸다. 이제는 cxOf() 로 표식만 붙여 화면까지 보낸다.
    if (!buildYearMatch(x)) return false;
    // ① 주소(법정동+지번) 일치 — 단, 같은 지번을 쓰는 형제 단지가 있으면 단지명으로 가려낸다.
    //    여기서 걸러져도 아래 이름 매칭(②③)으로 한 번 더 기회를 준다.
    if (addrMatch(x) && claimedByMe(x)) return true;
    const n = normalize(x.aptNm);
    if (!n || !myName) return false;
    const xj = parseJibun(x.jibun);
    // ② 단지명 완전일치
    if (n === myName) {
      if (dongMatch(x)) return myDongPart ? true : jibunSoft(x); // 동 일치 → 지번 무시 (모지번/합필 대응)
      // 동 불일치 → 본번이 같으면 인정. K-apt와 국토부가 같은 단지를 다른 법정동으로 적는 경우가 있다.
      //  예) 아산삼부르네상스더힐: 우리 '신창면 가내리 852' / 국토부 '신창면 남성리 852' (준공 2024 동일)
      //  이름 완전일치 + 본번 일치 + 건축년도 일치(위에서 검사)면 같은 단지로 본다.
      return !!(xj && myJibun && xj.bon === myJibun.bon
                && (xj.bu == null || myJibun.bu == null || xj.bu === myJibun.bu));
    }
    // ②-d K-apt 한 단지 ↔ 국토부 N단지 쪼개기 (지번이 달라도 법정동+건축년도로 인정)
    if (isSplitOf(n) && dongMatch(x)) return true;
    // ②-b 국토부명이 "기본명(브랜드/별칭)" 형태 → 괄호 떼면 우리 이름과 정확일치 + 같은 법정동이면 동일단지.
    //     (K-apt 대표지번 vs 국토부 실거래 지번이 달라도 인정 — 신도시 다필지 단지 대응. 예: 새샘마을3단지(모아미래도리버시티))
    const nBase = normalize(String(x.aptNm || '').replace(/\([^)]*\)/g, ''));
    if (nBase && nBase === myName && dongMatch(x)) return true;
    // ②-c 신도시 마을단지: "○○마을N단지" 정준 식별자 일치 + 같은 법정동
    if (myMaul) { const xm = String(x.aptNm || '').match(maulRe); if (xm && xm[1] === myMaul[1] && xm[2] === myMaul[2] && dongMatch(x)) return true; }
    // ③ 부분포함 (지역명·브랜드 접두/접미 차이)
    if (!dongMatch(x)) return false;
    const L = Math.min(n.length, myName.length);
    if (L < 4) return false;
    if (!(n.includes(myName) || myName.includes(n))) return false;
    const big = n.length >= myName.length ? n : myName;
    const small = big === n ? myName : n;
    const extra = big.replace(small, '');
    const bonOk = jbCompat(xj, myJibun);
    // 5자 이상: 지번 일치 OR 추가 글자가 숫자 없는 짧은 지역명(≤4자) — "전주"+"태평아이파크" 등
    //          차수/단지 숫자가 들어가면(2차, 3단지...) 지번 검증 필수 → 동명 1·2차 혼입 방지
    if (L >= 5) return bonOk || (!/\d/.test(extra) && extra.length <= 4);
    // ④ 4자 이름(황등오투, 동신진주 등)은 generic 위험 → 지번 완전일치일 때만
    return bonOk;
  }

  const buyBase  = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade';
  const rentBase = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent';
  const preBase  = 'https://apis.data.go.kr/1613000/RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade'; // 분양권/입주권 전매

  // ── 배치 모드: 캐시 미보유 월만 최대 12개 페치, 나머지는 missing으로 반환 (프론트가 이어서 요청) ──
  if (ymsParam && ymsParam.length) {
    const toFetch = batchMissing.slice(0, 12);
    const rest = batchMissing.slice(12);
    let fetched = {};
    const candPool = [];
    const mapT = x => `${parseInt(x.dealYear)}-${String(parseInt(x.dealMonth)||1).padStart(2,'0')}`;

    // 한 달치 국토부 조회+매칭 (현재 lawdCd 사용 — 형제코드 정정 시 재호출)
    async function grabMonth(m) {
      let errCore = false, errPre = false;
      const safeJ = (u, isPre) => fetch(u, { signal: AbortSignal.timeout(isPre ? 3000 : 5000) })
        .then(r => r.json())
        .then(j => { const c = j?.response?.header?.resultCode; if (c && c !== '00' && c !== '000') { if (isPre) errPre = true; else errCore = true; return []; } return parseItems(j); })
        .catch(() => { if (isPre) errPre = true; else errCore = true; return []; });
      const wantPre = !builtYear || parseInt(m.slice(0, 4)) <= builtYear + 1;
      const [bRaw, rRaw, pRaw] = await Promise.all([
        safeJ(`${buyBase}?serviceKey=${KEY}&LAWD_CD=${lawdCd}&DEAL_YMD=${m}&numOfRows=1000&_type=json`, false),
        safeJ(`${rentBase}?serviceKey=${KEY}&LAWD_CD=${lawdCd}&DEAL_YMD=${m}&numOfRows=1000&_type=json`, false),
        wantPre ? safeJ(`${preBase}?serviceKey=${KEY}&LAWD_CD=${lawdCd}&DEAL_YMD=${m}&numOfRows=1000&_type=json`, true) : Promise.resolve([])
      ]);
      const mBuy = bRaw.filter(x => aptMatch(x)).map(x => ({
        t: mapT(x), day: String(x.dealDay||'').trim(), p: parsePrice(x.dealAmount),
        a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), g: dongOf(x), x: cxOf(x)
      }));
      pRaw.filter(x => aptMatch(x)).forEach(x => {
        mBuy.push({ t: mapT(x), day: String(x.dealDay||'').trim(), p: parsePrice(x.dealAmount),
          a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), x: cxOf(x),
          pre: String(x.ownershipGbn||'').trim().startsWith('입') ? '입' : '분' });
      });
      const rents = rRaw.filter(x => aptMatch(x));
      if (candPool.length < 3000) candPool.push(...bRaw, ...rRaw, ...pRaw);
      return {
        buy: mBuy,
        jeonse: rents.filter(x => !parsePrice(x.monthlyRent)).map(x => ({
          t: mapT(x), day: String(x.dealDay||'').trim(), p: parsePrice(x.deposit),
          a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), x: cxOf(x), r: rnOf(x)
        })),
        monthly: rents.filter(x => parsePrice(x.monthlyRent) > 0).map(x => ({
          t: mapT(x), day: String(x.dealDay||'').trim(), d: parsePrice(x.deposit),
          m: parsePrice(x.monthlyRent), a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), x: cxOf(x), r: rnOf(x)
        })),
        _err: errCore
      };
    }

    await pmapS(toFetch, async m => { fetched[m] = await grabMonth(m); }, 12);

    // 🔧 형제 시군구코드 재시도: 1차 매칭 0건이지만 국토부에 데이터는 있었다면(=유효코드지만 우리 단지 없음),
    //    같은 시(앞4자리)의 다른 구코드로 프로브 → 매칭되면 그 코드로 전월 재조회.
    //    (K-apt 개편前 코드 vs 국토부 개편後 코드 불일치 대응. 예: 화성 41591→41597. 여전히 이름·주소 매칭 요구 → 오매칭 없음)
    let matchTot = 0;
    for (const m of toFetch) { const f = fetched[m]; if (f) matchTot += f.buy.length + f.jeonse.length + f.monthly.length; }
    if (matchTot === 0 && lawdCd && lawdCd.length === 5 && candPool.length) {
      const prefix = lawdCd.slice(0, 4), probeM = toFetch[0];
      let goodLawd = '';
      for (let d = 0; d <= 9; d++) {
        const sib = prefix + d;
        if (sib === lawdCd) continue;
        try {
          const items = parseItems(await fetch(`${buyBase}?serviceKey=${KEY}&LAWD_CD=${sib}&DEAL_YMD=${probeM}&numOfRows=1000&_type=json`, { signal: AbortSignal.timeout(4000) }).then(r => r.json()));
          if (items.some(x => aptMatch(x))) { goodLawd = sib; break; }
        } catch (e) {}
      }
      if (goodLawd) {
        lawdCd = goodLawd;
        fetched = {};
        await pmapS(toFetch, async m => { fetched[m] = await grabMonth(m); }, 12);
      }
    }

    // 캐시 업서트 (오류 월 제외 — 빈 데이터 박제 방지)
    setCachedBatch(toFetch.filter(m => fetched[m] && !fetched[m]._err).map(m => ({
      kapt_code: code, ym: m,
      buy: fetched[m].buy, jeonse: fetched[m].jeonse, monthly: fetched[m].monthly,
      lawd_cd: lawdCd, apt_name: [aptName, aptLegalDong, aptJibunFull].join('|'),
      fetched_at: new Date().toISOString()
    })));

    // 캐시분 + 페치분 조립
    const buy = [], jeonse = [], monthly = [];
    for (const m of ymsParam) {
      const src = batchCached[m] || fetched[m];
      if (!src) continue;
      (src.buy || []).forEach(x => buy.push(x));
      (src.jeonse || []).forEach(x => jeonse.push(x));
      (src.monthly || []).forEach(x => monthly.push(x));
    }

    // 전부 0건이면 같은 동네 국토부 등록명 후보 (진단용)
    let candidates;
    if (!buy.length && !jeonse.length && !monthly.length && candPool.length) {
      const inDong = candPool.filter(x => dongMatch(x) && !(x.cdealType || '').trim());
      const seen = new Set(); candidates = [];
      for (const x of (inDong.length ? inDong : candPool)) {
        const nm = (x.aptNm || '').trim();
        if (nm && !seen.has(nm)) { seen.add(nm); candidates.push(nm + (x.jibun ? '(' + String(x.jibun).trim() + ')' : '')); }
        if (candidates.length >= 8) break;
      }
    }

    return res.status(200).json({
      aptName, lawdCd, legalDong: aptLegalDong, jibunFull: aptJibunFull,
      buy, jeonse, monthly, missing: rest,
      ...(candidates && candidates.length ? { candidates } : {})
    });
  }

  const [buyRaw, rentRaw, preRaw] = await Promise.all([
    Promise.all(months.map(m =>
      fetch(`${buyBase}?serviceKey=${KEY}&LAWD_CD=${lawdCd}&DEAL_YMD=${m}&numOfRows=1000&_type=json`, { signal: AbortSignal.timeout(5000) })
        .then(r => r.json()).then(parseItems).catch(() => [])
    )),
    Promise.all(months.map(m =>
      fetch(`${rentBase}?serviceKey=${KEY}&LAWD_CD=${lawdCd}&DEAL_YMD=${m}&numOfRows=1000&_type=json`, { signal: AbortSignal.timeout(5000) })
        .then(r => r.json()).then(parseItems).catch(() => [])
    )),
    // 분양권은 준공+1년 이후엔 거래 없음 → 해당 월만 호출 (builtYear 모르면 전부 호출)
    Promise.all(months.map(m => {
      if (builtYear && parseInt(m.slice(0, 4)) > builtYear + 1) return Promise.resolve([]);
      return fetch(`${preBase}?serviceKey=${KEY}&LAWD_CD=${lawdCd}&DEAL_YMD=${m}&numOfRows=1000&_type=json`, { signal: AbortSignal.timeout(3000) })
        .then(r => r.json()).then(parseItems).catch(() => []);
    }))
  ]);

  const buy = buyRaw.flat().filter(x => aptMatch(x)).map(x => ({
    t: `${parseInt(x.dealYear)}-${String(parseInt(x.dealMonth)||1).padStart(2,'0')}`,
    day: String(x.dealDay||'').trim(), p: parsePrice(x.dealAmount),
    a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), g: dongOf(x), x: cxOf(x)
  }));

  // 분양권/입주권 전매 → 매매 시리즈에 병합 (pre: '분'|'입' 플래그로 구분)
  // 분양권 데이터엔 buildYear 없음 → buildYearMatch 자동 통과, 주소 매칭으로 식별
  preRaw.flat().filter(x => aptMatch(x)).forEach(x => {
    buy.push({
      t: `${parseInt(x.dealYear)}-${String(parseInt(x.dealMonth)||1).padStart(2,'0')}`,
      day: String(x.dealDay||'').trim(), p: parsePrice(x.dealAmount),
      a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), x: cxOf(x),
      pre: String(x.ownershipGbn||'').trim().startsWith('입') ? '입' : '분'
    });
  });

  const allRent = rentRaw.flat().filter(x => aptMatch(x));

  const jeonse = allRent.filter(x => !parsePrice(x.monthlyRent)).map(x => ({
    t: `${parseInt(x.dealYear)}-${String(parseInt(x.dealMonth)||1).padStart(2,'0')}`,
    day: String(x.dealDay||'').trim(), p: parsePrice(x.deposit),
    a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), x: cxOf(x), r: rnOf(x)
  }));

  const monthly = allRent.filter(x => parsePrice(x.monthlyRent) > 0).map(x => ({
    t: `${parseInt(x.dealYear)}-${String(parseInt(x.dealMonth)||1).padStart(2,'0')}`,
    day: String(x.dealDay||'').trim(), d: parsePrice(x.deposit),
    m: parsePrice(x.monthlyRent), a: parseFloat(x.excluUseAr||0), f: String(x.floor||'').trim(), x: cxOf(x), r: rnOf(x)
  }));

  // 매칭 0건 진단: 같은 법정동에 국토부가 등록해둔 단지명 후보 반환
  let candidates;
  if (!buy.length && !jeonse.length && !monthly.length) {
    const pool = [...buyRaw.flat(), ...rentRaw.flat(), ...preRaw.flat()];
    const inDong = pool.filter(x => dongMatch(x) && !(x.cdealType || '').trim());
    const seen = new Set();
    candidates = [];
    for (const x of (inDong.length ? inDong : pool)) {
      const nm = (x.aptNm || '').trim();
      if (nm && !seen.has(nm)) {
        seen.add(nm);
        candidates.push(nm + (x.jibun ? '(' + String(x.jibun).trim() + ')' : ''));
      }
      if (candidates.length >= 8) break;
    }
  }

  // 캐시 저장 (응답 블로킹 없음) — apt_name 컬럼에 법정동/지번 패킹
  if (ym) setCached(code, ym, { buy, jeonse, monthly, lawdCd, aptName: [aptName, aptLegalDong, aptJibunFull].join('|') });

  return res.status(200).json({
    aptName, lawdCd, legalDong: aptLegalDong, jibunNum: aptJibunNum, jibunFull: aptJibunFull,
    buy, jeonse, monthly,
    ...(candidates && candidates.length ? { candidates } : {})
  });
}
