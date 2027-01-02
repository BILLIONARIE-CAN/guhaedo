// ===== 공용관리비 온디맨드 (원래 api/mgmtcost.js — Hobby 12함수 한도 때문에 apt.js에 통합) =====
//   /api/apt?type=mgmtcost&code=KAPT_CODE&units=세대수
const MGMT_KEY  = ((process.env.DATA_KEY || '').trim() || '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf');
// ⚠️ 2027-01-02: 나라 쪽이 V2 를 없애고 V3 로 바꿨는데(2026-09) 우리는 V2 로 묻고 있었다. 실패를 '관리비 0원' 으로 저장해서 11월 하순부터 거의 모든 단지의 관리비가 사라졌다.
//    → 실패와 '자료 없음'(03)을 반드시 구분하고, 실패는 저장하지 않는다. 안 나오면 응답의 why 를 볼 것.
const MGMT_BASE = 'https://apis.data.go.kr/1613000/AptCmnuseManageCostServiceV3';
const MGMT_OPS = [
  ['getHsmpLaborCostInfoV3',              '인건비'],
  ['getHsmpOfcrkCostInfoV3',              '제사무비'],
  ['getHsmpTaxdueInfoV3',                 '제세공과금'],
  ['getHsmpClothingCostInfoV3',           '피복비'],
  ['getHsmpEduTraingCostInfoV3',          '교육훈련비'],
  ['getHsmpVhcleMntncCostInfoV3',         '차량유지비'],
  ['getHsmpEtcCostInfoV3',                '그밖의 부대비용'],
  ['getHsmpCleaningCostInfoV3',           '청소비'],
  ['getHsmpGuardCostInfoV3',              '경비비'],
  ['getHsmpDisinfectionCostInfoV3',       '소독비'],
  ['getHsmpElevatorMntncCostInfoV3',      '승강기 유지비'],
  ['getHsmpHomeNetworkMntncCostInfoV3',   '홈네트워크 유지비'],
  ['getHsmpRepairsCostInfoV3',            '수선비'],
  ['getHsmpFacilityMntncCostInfoV3',      '시설유지비'],
  ['getHsmpSafetyCheckUpCostInfoV3',      '안전점검비'],
  ['getHsmpDisasterPreventionCostInfoV3', '재해예방비'],
  ['getHsmpConsignManageFeeInfoV3',       '위탁관리 수수료'],
];
function mgmtHeaders() {
  const k = process.env.SUPABASE_KEY;
  return { 'apikey': k, 'Content-Type': 'application/json' };
}
async function mgmtReadCache(code) {
  const U = process.env.SUPABASE_URL, K = process.env.SUPABASE_KEY;
  if (!U || !K) return null;
  try {
    const r = await fetch(`${U}/rest/v1/apt_mgmtcost?kapt_code=eq.${encodeURIComponent(code)}&select=ym,total,per_hshld,detail,fetched_at`, { headers: mgmtHeaders() });
    if (!r.ok) return null;
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) return null;
    const row = rows[0];
    return row.total > 0 ? row : null;   // 0원으로 저장된 것은 실패였을 수 있어 믿지 않는다
  } catch (e) { return null; }
}
async function mgmtWriteCache(code, ym, total, per, detail) {
  const U = process.env.SUPABASE_URL, K = process.env.SUPABASE_KEY;
  if (!U || !K) return;
  // ★ await 필수: 서버리스는 응답 후 즉시 종료돼 fire-and-forget 쓰기가 잘림 → 캐시 저장 안 됨
  try {
    await fetch(`${U}/rest/v1/apt_mgmtcost`, {
      method: 'POST',
      headers: { ...mgmtHeaders(), 'Prefer': 'resolution=merge-duplicates' },
      body: JSON.stringify([{ kapt_code: code, ym, total, per_hshld: per, detail, fetched_at: new Date().toISOString() }]),
    });
  } catch (e) {}
}
function mgmtSumItem(item) {
  if (!item) return 0;
  const arr = Array.isArray(item) ? item : [item];
  let s = 0;
  for (const it of arr) {
    if (!it || typeof it !== 'object') continue;
    for (const k in it) {
      if (k === 'kaptCode' || k === 'kaptName') continue;
      const v = Number(it[k]);
      if (!isNaN(v)) s += v;
    }
  }
  return s;
}
// 항목 1개 조회. 나라 쪽 서버가 두 번에 한 번꼴로 'HTTP 에러' 를 줄 때가 있다(2027-01-02 실측 14번 중 6번) → 그 항목만 다시 묻는다.
// 받은 값은 MGMT_MEM 에 잠깐 기억해, 다음 요청은 못 받은 항목만 묻는다.
// ctx.left = 이번 요청에서 더 물을 수 있는 횟수 (Cloudflare 무료는 요청 1번에 밖으로 50번까지), ctx.end = 마감 시각
const MGMT_MEM = new Map();
async function mgmtFetchOp(op, code, ym, ctx) {
  const key = op + code + ym;
  if (MGMT_MEM.has(key)) return { amount: MGMT_MEM.get(key), ok: true };
  const url = `${MGMT_BASE}/${op}?serviceKey=${encodeURIComponent(MGMT_KEY)}&kaptCode=${encodeURIComponent(code)}&searchDate=${ym}&_type=json`;
  let why = '', again = true;
  for (let attempt = 0; attempt < 6 && ctx.left > 0 && Date.now() < ctx.end; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 150));
    ctx.left--;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
      const t = await r.text();
      let j = null; try { j = JSON.parse(t); } catch (e) {}
      const h = j && j.response && j.response.header, rc = h && h.resultCode;
      if (rc === '00' || rc === '000' || rc === '03') {   // 03 = 해당 항목 없음(정상)
        const amount = rc === '03' ? 0 : mgmtSumItem(j.response.body && j.response.body.item);
        if (MGMT_MEM.size > 3000) MGMT_MEM.clear();
        MGMT_MEM.set(key, amount);
        return { amount, ok: true };
      }
      const m = h || (j && j.OpenAPI_ServiceResponse && j.OpenAPI_ServiceResponse.cmmMsgHeader) || {};
      why = (r.status + ' ' + (m.resultMsg || m.returnAuthMsg || m.errMsg || (t.match(/<(?:returnAuthMsg|errMsg)>([^<]*)/) || [])[1] || t.replace(/<[^>]+>/g, ' ').trim().slice(0, 60))).slice(0, 90);
      if (r.status === 401 || r.status === 403 || r.status === 429 || /LIMITED|REGISTERED|DENIED|EXPIRED|서비스키|초과/.test(why)) { again = false; break; }   // 한도·권한 문제는 다시 물어도 같다
    } catch (e) { why = String(e && e.name || e).slice(0, 40); }
  }
  return { amount: 0, ok: false, why: why || '시간 초과', again };
}
async function mgmtFindYm(code, ctx) {
  const now = new Date();
  for (let back = 2; back <= 7; back++) {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const ym = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
    const r = await mgmtFetchOp('getHsmpCleaningCostInfoV3', code, ym, ctx);
    if (r.amount > 0) return { ym };
    if (!r.ok) return { ym: null, failed: true, why: r.why, again: r.again };   // 못 받은 달을 건너뛰면 옛 달을 최신으로 보여주게 된다
  }
  return { ym: null, failed: false };
}
// 응답: 기본 JSON. ?format=html 이면 헬스체크(web_fetch)가 읽을 수 있게 간단 HTML로.
function mgmtRespond(req, res, obj) {
  if (req.query && req.query.format === 'html') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const ok = !obj.empty && obj.perHousehold > 0;
    return res.status(200).end('<!doctype html><meta charset="utf-8"><body>'
      + 'MGMTCOST_STATUS=' + (ok ? 'OK' : 'EMPTY')
      + ' perHousehold=' + (obj.perHousehold || 0)
      + ' ym=' + (obj.ym || '')
      + ' items=' + ((obj.detail || []).length)
      + ' cached=' + (!!obj.cached) + '</body>');
  }
  return res.status(200).json(obj);
}
async function handleMgmtCost(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const code = req.query.code;
  const units = parseInt(req.query.units) || 0;
  if (!code) return res.status(400).json({ error: 'code 필요' });
  const keep = sec => res.setHeader('Cache-Control', `public, max-age=3600, s-maxage=${sec}`);   // 같은 단지는 서버 저장분을 그대로 (나라 쪽 하루 한도 보호)
  const now = new Date(), old = new Date(now.getFullYear(), now.getMonth() - 6, 1), oldYm = old.getFullYear() * 100 + old.getMonth() + 1;
  const row = await mgmtReadCache(code);
  const fromRow = () => mgmtRespond(req, res, { cached: true, ym: row.ym, total: row.total, perHousehold: units > 0 ? Math.round(row.total / units) : row.per_hshld, detail: row.detail || [], units, empty: false });
  if (row && Number(row.ym) >= oldYm) { keep(604800); return fromRow(); }
  const ctx = { left: 44, end: Date.now() + 20000 };
  const f = await mgmtFindYm(code, ctx);
  if (!f.ym) {
    if (row) { keep(f.failed ? 3600 : 604800); return fromRow(); }
    if (f.again) res.setHeader('Cache-Control', 'no-store'); else keep(f.failed ? 600 : 604800);
    if (!f.failed) await mgmtWriteCache(code, '', 0, 0, []);
    return mgmtRespond(req, res, { ym: null, total: 0, perHousehold: 0, detail: [], units, empty: true, again: !!f.again, why: f.failed ? f.why : 'nodata' });
  }
  const ym = f.ym;
  const results = [], todo = MGMT_OPS.slice();
  await Promise.all([1, 2, 3, 4, 5].map(async () => {   // 한꺼번에 5개씩만
    for (let x; (x = todo.shift());) {
      const r = await mgmtFetchOp(x[0], code, ym, ctx);
      results.push({ label: x[1], amount: r.amount, ok: r.ok, why: r.why, again: r.again });
    }
  }));
  const allOk = results.every(x => x.ok), miss = results.find(x => !x.ok), again = !!miss && results.every(x => x.ok || x.again);
  const total = results.reduce((s, x) => s + x.amount, 0);
  const detail = results.filter(x => x.amount > 0).sort((a, b) => b.amount - a.amount).map(x => ({ label: x.label, amount: x.amount, ok: true }));
  const per = units > 0 ? Math.round(total / units) : 0;
  if (!allOk && row) { keep(3600); return fromRow(); }   // 일부 항목만 받은 합계는 실제보다 낮다
  if (again) res.setHeader('Cache-Control', 'no-store'); else keep(allOk ? 2592000 : 600);
  if (allOk) await mgmtWriteCache(code, ym, total, per, detail);
  return mgmtRespond(req, res, { cached: false, ym, total, perHousehold: allOk ? per : 0, detail, units, empty: !allOk || total === 0, partial: !allOk, again, why: miss ? miss.why : undefined });
}

// 매물 브리핑 짧은링크 뷰 — DB에서 데이터 읽어 OG(카톡 미리보기) 카드 생성 후 렌더로 리다이렉트
async function handleBrief(req, res) {
  const SUPABASE_URL = process.env.SUPABASE_URL, SUPABASE_KEY = process.env.SUPABASE_KEY;
  const id = String(req.query.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=3600');
  let data = null;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/briefs?id=eq.${encodeURIComponent(id)}&select=data`, { headers: { apikey: SUPABASE_KEY }, signal: AbortSignal.timeout(4000) });
    const rows = await r.json();
    if (Array.isArray(rows) && rows[0]) data = rows[0].data;
  } catch (e) {}
  const esc = s => String(s == null ? '' : s).replace(/[<>"&]/g, c => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', '&': '&amp;' }[c]));
  const eok = v => { v = parseInt(v) || 0; return v >= 10000 ? Math.floor(v / 10000) + '억' : v + '만'; };
  const office = esc((data && data.b && data.b.o) || '구해줘부동산중개');
  const cnt = (data && data.i && data.i.length) || 0;
  const desc = data ? esc((data.i || []).slice(0, 3).map(x => x.nm + ' ' + eok(x.p)).join(' / ') || '추천 매물 안내') : '매물 안내서';
  const title = office + ' · 추천매물 ' + cnt + '건';
  const idj = encodeURIComponent(id);
  res.status(200).end('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>'
    + '<meta property="og:type" content="website"><meta property="og:title" content="' + title + '"><meta property="og:description" content="' + desc + '"><meta property="og:image" content="https://a99.co.kr/og-brief.png"><meta property="og:url" content="https://a99.co.kr/b/' + idj + '">'
    + '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="' + title + '"><meta name="twitter:description" content="' + desc + '">'
    + '<script>location.replace("/brief.html?id=' + idj + '");</script>'
    + '</head><body style="font-family:sans-serif;text-align:center;padding:50px;color:#888">매물 안내서를 여는 중… <a href="/brief.html?id=' + idj + '">열기</a></body></html>');
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET');
  res.setHeader('Cache-Control', 's-maxage=3600');

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_KEY;
  const PUBLIC_API_KEY = ((process.env.DATA_KEY || '').trim() || '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf');

  const { type, code } = req.query;

  if (type === 'mgmtcost') return handleMgmtCost(req, res);
  if (type === 'brief') return handleBrief(req, res);

  try {
    // Supabase DB에서 데이터 조회
    if (type === 'sido') {
      // 시도별 세대수 집계 - limit 높여서 전체 가져오기
      let all = [];
      let offset = 0;
      const limit = 1000;
      while(true) {
        const r = await fetch(
          `${SUPABASE_URL}/rest/v1/apartments?select=sido,units&sido=not.is.null&limit=${limit}&offset=${offset}`,
          { headers: { apikey: SUPABASE_KEY, 'Range-Unit': 'items' } }
        );
        const data = await r.json();
        if (!Array.isArray(data) || data.length === 0) break;
        all = all.concat(data);
        if (data.length < limit) break;
        offset += limit;
      }
      const groups = {};
      all.forEach(d => {
        if (!d.sido) return;
        if (!groups[d.sido]) groups[d.sido] = { name: d.sido, units: 0, count: 0 };
        groups[d.sido].units += (d.units || 0);
        groups[d.sido].count++;
      });
      return res.status(200).json(Object.values(groups));

    } else if (type === 'sigungu') {
      // 시군구별 집계
      const sidoFilter = code ? `&sido=eq.${encodeURIComponent(code)}` : '';
      let data = [];
      let offset2 = 0;
      while(true) {
        const r = await fetch(
          `${SUPABASE_URL}/rest/v1/apartments?select=sido,sigungu,units,lat,lng${sidoFilter}&limit=1000&offset=${offset2}`,
          { headers: { apikey: SUPABASE_KEY } }
        );
        const chunk = await r.json();
        if (!Array.isArray(chunk) || chunk.length === 0) break;
        data = data.concat(chunk);
        if (chunk.length < 1000) break;
        offset2 += 1000;
      }
      const groups = {};
      data.forEach(d => {
        if (!d.sigungu) return;
        const key = `${d.sido}_${d.sigungu}`;
        if (!groups[key]) groups[key] = { name: d.sigungu, sido: d.sido, units: 0, count: 0, lats: [], lngs: [] };
        groups[key].units += (d.units || 0);
        groups[key].count++;
        if (d.lat) groups[key].lats.push(d.lat);
        if (d.lng) groups[key].lngs.push(d.lng);
      });
      return res.status(200).json(Object.values(groups).map(g => ({
        name: g.name, sido: g.sido, units: g.units, count: g.count,
        lat: g.lats.length ? g.lats.reduce((a,b)=>a+b,0)/g.lats.length : null,
        lng: g.lngs.length ? g.lngs.reduce((a,b)=>a+b,0)/g.lngs.length : null,
      })));

    } else if (type === 'dong') {
      // 읍면동별 집계
      const sigunguFilter = code ? `&sigungu=eq.${encodeURIComponent(code)}` : '';
      let data = [];
      let offset3 = 0;
      while(true) {
        const r = await fetch(
          `${SUPABASE_URL}/rest/v1/apartments?select=sido,sigungu,dong,units,lat,lng${sigunguFilter}&dong=not.is.null&limit=1000&offset=${offset3}`,
          { headers: { apikey: SUPABASE_KEY } }
        );
        const chunk = await r.json();
        if (!Array.isArray(chunk) || chunk.length === 0) break;
        data = data.concat(chunk);
        if (chunk.length < 1000) break;
        offset3 += 1000;
      }
      const groups = {};
      data.forEach(d => {
        if (!d.dong) return;
        const key = `${d.sido}_${d.sigungu}_${d.dong}`;
        if (!groups[key]) groups[key] = { name: d.dong, sigungu: d.sigungu, sido: d.sido, units: 0, count: 0, lats: [], lngs: [] };
        groups[key].units += (d.units || 0);
        groups[key].count++;
        if (d.lat) groups[key].lats.push(d.lat);
        if (d.lng) groups[key].lngs.push(d.lng);
      });
      return res.status(200).json(Object.values(groups).map(g => ({
        name: g.name, sigungu: g.sigungu, sido: g.sido, units: g.units, count: g.count,
        lat: g.lats.length ? g.lats.reduce((a,b)=>a+b,0)/g.lats.length : null,
        lng: g.lngs.length ? g.lngs.reduce((a,b)=>a+b,0)/g.lngs.length : null,
      })));

    } else if (type === 'apt') {
      // 단지 목록 (시군구 코드로 필터)
      const filter = code ? `&sigungu=eq.${encodeURIComponent(code)}` : '';
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/apartments?select=kapt_code,name,addr,lat,lng,units,built_year,type${filter}&limit=500`,
        { headers: { apikey: SUPABASE_KEY } }
      );
      const data = await r.json();
      return res.status(200).json(data);

    } else if (type === 'list') {
      // 기존 호환성 유지 - 공공데이터 API
      const sidoCode = code.substring(0, 2) + '00';
      const url = `https://apis.data.go.kr/1613000/AptListService4/getSigunguAptList4?serviceKey=${PUBLIC_API_KEY}&sidoCode=${sidoCode}&sigunguCode=${code}&numOfRows=1000&pageNo=1&_type=json`;
      const response = await fetch(url);
      const jsonData = await response.json();
      return res.status(200).json(jsonData);

    } else if (type === 'detail') {
      // 단지 상세정보 - Supabase 캐시 우선, 없으면 API 호출 후 저장
      if (!code) return res.status(400).json({ error: 'code 필요' });

      // 1. Supabase 캐시 확인
      const cacheRes = await fetch(
        `${SUPABASE_URL}/rest/v1/apartments?kapt_code=eq.${code}&select=far,bcr,heat_name,use_date,sale_name&limit=1`,
        { headers: { apikey: SUPABASE_KEY } }
      );
      const cacheData = await cacheRes.json();
      const cached = Array.isArray(cacheData) && cacheData[0];
      // far/bcr 둘 다 있을 때만 캐시 사용 (null이면 건축물대장 API 재시도)
      if (cached && cached.far && cached.bcr) {
        return res.status(200).json({
          far: cached.far,
          bcr: cached.bcr,
          heatType: cached.heat_name || null,
          completionYmd: cached.use_date || null,
          saleType: cached.sale_name || null,
        });
      }

      // 2. V4 API 호출
      const KEY = encodeURIComponent(PUBLIC_API_KEY);
      const detailUrl = `https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5?serviceKey=${KEY}&kaptCode=${code}&_type=json`;
      const detailRes = await fetch(detailUrl);
      const detailText = await detailRes.text();
      let item = null;
      try {
        const detailData = JSON.parse(detailText);
        item = detailData?.response?.body?.item;
      } catch(e) {}
      if (!item) return res.status(404).json({ error: '데이터 없음', raw: detailText.substring(0, 300) });

      const result = {
        far: null,
        bcr: null,
        heatType: item.codeHeatNm || null,
        completionYmd: item.kaptUsedate || null,
        saleType: item.codeSaleNm || null,
      };

      // 3. 건축물대장 API로 용적률/건폐율 조회
      // 우선 표제부(getBrTitleInfo, 동별), 없으면 총괄표제부(getBrRecapTitleInfo, 단지 전체) 순으로 시도
      const bjdCode = item.bjdCode || '';
      const kaptAddr = item.kaptAddr || '';
      if (bjdCode.length >= 10 && kaptAddr) {
        try {
          const sigunguCd = bjdCode.substring(0, 5);
          const bjdongCd = bjdCode.substring(5, 10);
          const addrMatch = kaptAddr.match(/[동읍면리가]\s+(\d+)-?(\d*)/);
          if (addrMatch) {
            const bun = addrMatch[1].padStart(4, '0');
            const ji = (addrMatch[2] || '0').padStart(4, '0');

            // 1차: 표제부 (getBrTitleInfo)
            // ⚠️ numOfRows=1이면 관리동 같은 부속건물이 첫 행일 때 용적률이 빈 값 →
            //    100행 받아서 용적률 있는 행 중 연면적 최대(주건축물) 선택
            const bldCtrl = new AbortController();
            const bldTimer = setTimeout(() => bldCtrl.abort(), 6000);
            const bldRes = await fetch(
              `https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?serviceKey=${KEY}&sigunguCd=${sigunguCd}&bjdongCd=${bjdongCd}&bun=${bun}&ji=${ji}&_type=json&numOfRows=100`,
              { signal: bldCtrl.signal }
            );
            clearTimeout(bldTimer);
            const bldData = JSON.parse(await bldRes.text());
            const bldItem = bldData?.response?.body?.items?.item;
            const bldList = bldItem ? (Array.isArray(bldItem) ? bldItem : [bldItem]) : [];
            const withRat = bldList.filter(b => parseFloat(b.vlRat) > 0);
            const bldOne = withRat.sort((a, b) => (parseFloat(b.totArea) || 0) - (parseFloat(a.totArea) || 0))[0] || bldList[0];
            if (bldOne) {
              if (parseFloat(bldOne.vlRat) > 0) result.far = String(bldOne.vlRat);
              if (parseFloat(bldOne.bcRat) > 0) result.bcr = String(bldOne.bcRat);
            }

            // 2차: 총괄표제부 (getBrRecapTitleInfo) — 표제부에 값 없을 때 또는 주차 보완용
            if (!result.far || !result.bcr) {
              const recapCtrl = new AbortController();
              const recapTimer = setTimeout(() => recapCtrl.abort(), 5000);
              const recapRes = await fetch(
                `https://apis.data.go.kr/1613000/BldRgstHubService/getBrRecapTitleInfo?serviceKey=${KEY}&sigunguCd=${sigunguCd}&bjdongCd=${bjdongCd}&bun=${bun}&ji=${ji}&_type=json&numOfRows=1`,
                { signal: recapCtrl.signal }
              );
              clearTimeout(recapTimer);
              const recapData = JSON.parse(await recapRes.text());
              const recapItem = recapData?.response?.body?.items?.item;
              const recapOne = Array.isArray(recapItem) ? recapItem[0] : recapItem;
              if (recapOne) {
                if (!result.far && recapOne.vlRat) result.far = String(recapOne.vlRat);
                if (!result.bcr && recapOne.bcRat) result.bcr = String(recapOne.bcRat);
                if (recapOne.totPkngCnt) result.totalPark = recapOne.totPkngCnt;
              }
            }
          }
        } catch(e) {}
      }

      // 4. Supabase에 저장 (비동기, 실패해도 응답은 정상 반환)
      fetch(
        `${SUPABASE_URL}/rest/v1/apartments?kapt_code=eq.${code}`,
        {
          method: 'PATCH',
          headers: {
            apikey: SUPABASE_KEY,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            far: result.far,
            bcr: result.bcr,
            heat_name: result.heatType,
            use_date: result.completionYmd,
            sale_name: result.saleType,
            ...(result.totalPark != null ? { total_park: result.totalPark } : {}),
          }),
        }
      ).catch(() => {});

      return res.status(200).json(result);

    } else {
      return res.status(400).json({ error: 'type 파라미터가 필요합니다' });
    }

  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
}
