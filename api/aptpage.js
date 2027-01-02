// =============================================================
//  전국 단지 검색페이지 - 서버 즉석 생성(serverless)
//  요청: /apt/{코드}  (vercel.json rewrite → /api/aptpage?code={코드})
//  데이터: split_output/coords_all_apt.json (전국) + kapt_tel.json (전화번호)
//  → 파일 2만개 안 만들고 페이지 2만개를 서버가 그때그때 렌더링
// =============================================================
const APTS = require('../split_output/coords_all_apt.json');
let INFO = {};
try { INFO = require('../split_output/kapt_info.json'); } catch (e) {
  // 구버전 폴백: kapt_tel.json
  try { INFO = require('../split_output/kapt_tel.json'); } catch (e2) {}
}

// code → 단지 조회용 Map (콜드스타트 1회, 이후 warm 캐시)
const BY_CODE = new Map();
for (const a of APTS) if (a && a.code) BY_CODE.set(a.code, a);

// 시군구별 그룹 (주변 단지 내부링크용) — 콜드스타트 1회
const BY_SGG = new Map();
for (const a of APTS) {
  if (!a || !a.code) continue;
  const k = a.sigunguCode || (a.sido + '|' + a.sigungu);
  if (!BY_SGG.has(k)) BY_SGG.set(k, []);
  BY_SGG.get(k).push(a);
}

const BASE = 'https://a99.co.kr';
const MAP = 'https://a99.co.kr';
const SUPABASE_URL = 'https://nqnbbccazjanjhktknyz.supabase.co';
const SUPABASE_ANON = 'sb_publishable_05kz_04DKrC-UW6gBohfjQ_kcNgku7_';
const AD_UNIT = 'DAN-VVNFKrpvthFpw6PS'; // 애드핏 광고단위(300x250, 하단)
const AD_UNIT_SIDE = 'DAN-6hzBUhx1qcJKOIsS'; // 애드핏 광고단위(160x600, PC 우측 사이드)
const AD_UNIT_SIDE_L = 'DAN-A9WnwICFDEl16jU1'; // 애드핏 광고단위(160x600, PC 좌측 사이드)
const AD_UNIT_TOP = 'DAN-MS50ssMpQLYwDL5r'; // 애드핏 광고단위(320x100, 최상단 얇은 배너 — 320x100 재사용, 나중에 PC 728x90 분기 가능)
const SIDO_LIST = ['서울특별시','부산광역시','대구광역시','인천광역시','광주광역시','대전광역시','울산광역시','세종특별자치시','경기도','강원특별자치도','충청북도','충청남도','전북특별자치도','전라남도','경상북도','경상남도','제주특별자치도'];
// 도 → 시군구 목록 (콜드스타트 1회 계산, 페이지 스크립트에 주입 → 도 선택 시 시군구 자동 채움)
const SGG_BY_SIDO = (function () {
  const m = {};
  for (const a of APTS) if (a && a.sido && a.sigungu) { (m[a.sido] = m[a.sido] || new Set()).add(a.sigungu); }
  const o = {}; for (const k in m) o[k] = Array.from(m[k]).sort();
  return o;
})();
const SGG_JSON = JSON.stringify(SGG_BY_SIDO);

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fmtTel(raw) {
  if (!raw) return '';
  let d = String(raw).replace(/[^0-9]/g, ''); if (!d) return '';
  if (d.startsWith('82')) d = '0' + d.slice(2);
  if (d.length === 8 && /^1[568]/.test(d)) return d.slice(0, 4) + '-' + d.slice(4);
  const area = d.startsWith('02') ? 2 : 3, a = d.slice(0, area), rest = d.slice(area);
  if (rest.length === 8) return a + '-' + rest.slice(0, 4) + '-' + rest.slice(4);
  if (rest.length === 7) return a + '-' + rest.slice(0, 3) + '-' + rest.slice(3);
  if (rest.length > 4) return a + '-' + rest.slice(0, rest.length - 4) + '-' + rest.slice(-4);
  if (rest.length === 4) return a + '-' + rest;
  return d;
}

// 주변 단지 내부링크 (같은 동 우선 → 같은 시군구) — 크롤러 순회·색인 가속 + 키워드 앵커
function nearbyLinks(a) {
  const k = a.sigunguCode || (a.sido + '|' + a.sigungu);
  const pool = BY_SGG.get(k) || [];
  const sameEmd = [], sameSgg = [];
  for (const b of pool) {
    if (!b || !b.code || b.code === a.code) continue;
    if (a.emd && b.emd === a.emd) sameEmd.push(b); else sameSgg.push(b);
  }
  const list = sameEmd.concat(sameSgg).slice(0, 12);
  if (!list.length) return '';
  const items = list.map(b =>
    '<li><a href="/apt/' + b.code + '">' + esc(b.name) + ' 관리사무소 전화번호</a></li>').join('');
  const label = esc(a.emd || a.sigungu || '') + ' 주변 아파트 단지';
  // 지역 허브 + 랭킹으로 가는 내부링크. 단지페이지 2만여 개가 랭킹을 가리켜 색인을 끌어올림.
  const sido2 = String(a.sigunguCode || '').slice(0, 2);
  const sidoNm = (typeof SIDO2 !== 'undefined' && SIDO2[sido2]) ? SIDO2[sido2] : '';
  const rankLink = sidoNm
    ? ' · <a href="/rank/py/' + sido2 + '" style="font-size:13px;color:#1652DC;font-weight:600">' + esc(sidoNm) + ' 평당가 순위</a>'
    : ' · <a href="/rank" style="font-size:13px;color:#1652DC;font-weight:600">아파트 랭킹</a>';
  const hubLink = '<div style="margin-top:10px"><a href="/region/' + encodeURIComponent(k) + '" style="font-size:13px;color:#1652DC;font-weight:600">→ ' + esc(a.sigungu || a.sido || '') + ' 아파트 단지 전체 보기</a>' + rankLink + '</div>';
  return '<section class="nearby"><h2>' + label + '</h2><ul class="nearby-list">' + items + '</ul>' + hubLink + '</section>';
}

// 평형대별 관리비 추정 섹션
// avgFee: 세대당 월 평균 관리비(원), useArea: 총 전용면적(㎡), units: 세대수
// areaBreak: { u60, u85, u135, o135 } — 각 구간 세대 수
function feeSection(avgFee, useArea, units, areaBreak) {
  if (!avgFee || !useArea || !units) return '';
  const sqmPrice = avgFee * Number(units) / Number(useArea); // 원/㎡
  if (!sqmPrice || sqmPrice < 100 || sqmPrice > 20000) return ''; // 비정상 데이터 제외

  // 평형대 대표 면적 (구간별 중앙값 기준)
  const bands = [
    { key: 'u60',  label: '20평 이하', rep: 49  },
    { key: 'u85',  label: '25평형대',  rep: 84  },
    { key: 'u135', label: '33평형대',  rep: 110 },
    { key: 'o135', label: '40평형 이상', rep: 150 },
  ];
  const ab = areaBreak || {};
  const rows = bands
    .filter(b => ab[b.key] > 0)
    .map(b => {
      const est = Math.round(sqmPrice * b.rep / 10000); // 만원 단위 반올림
      return '<div class="fee-row">'
        + '<span class="fee-py">' + b.label + '<small> (' + b.rep + '㎡)</small></span>'
        + '<span class="fee-amt">약 ' + est + '만원</span>'
        + '</div>';
    }).join('');

  if (!rows) return '';
  const sqmStr = Math.round(sqmPrice).toLocaleString();
  return '<section>'
    + '<h2 class="hy">관리비 추정 <small style="font-size:11px;font-weight:400;color:#999">(K-apt 기준, ㎡당 ' + sqmStr + '원)</small></h2>'
    + '<div class="fee-box">' + rows + '</div>'
    + '<p style="font-size:11px;color:#aaa;margin-top:6px">* 단지 평균 기준 추정치. 사용량·타입에 따라 실제와 다를 수 있어요.</p>'
    + '</section>';
}

// 받침에 맞는 조사: josa('주공','은','는') → '주공은'
function josa(w, a, b) {
  const c = String(w || '').trim().replace(/[)\]\s]+$/, '').slice(-1), n = c.charCodeAt(0) - 0xAC00;
  if (n >= 0 && n < 11172) return w + (n % 28 ? a : b);
  if (/[0-9]/.test(c)) return w + (/[013678]/.test(c) ? a : b);
  return w + (/[lmnrLMNR]/.test(c) ? a : b);
}
// '주공'·'현대' 처럼 이름만으로는 어느 단지인지 모르는 곳은 뒤에 '아파트' 를 붙여 부른다
function fullName(a) { const n = String(a.name || '').trim(); return n.replace(/\s/g, '').length <= 4 && !/(아파트|빌라|빌|맨션|타운|시티|파크|오피스텔)$/.test(n) ? n + '아파트' : n; }
// 짧은 지역 이름: '서울 강동구 둔촌동' / '이천시 안흥동'
function shortRegion(a) {
  const s2 = String(a.sigunguCode || '').slice(0, 2), city = /(특별시|광역시|통합특별시)$/.test(a.sido || '') ? SIDO2[s2] || String(a.sido).slice(0, 2) : '';
  return [city, a.sigungu === a.sido ? '' : a.sigungu, a.emd].filter(Boolean).join(' ').replace(/^세종특별자치시/, '세종시');
}

// 단지 소개 문단(단지마다 고유 본문 → 얇은 페이지 보강)
function introText(a, tel) {
  // ⚠️ 2026-12-17 — 공백 한 칸(' ')은 자바스크립트에서 '참' 이다.
  //    K-apt 가 시공사를 ' ' 로 보내는 단지가 86곳 있어서
  //    "시공사는  입니다." 라는 깨진 문장이 그대로 구글에 나갔다.
  //    아래 txt() 로 공백만 든 값을 빈 값으로 취급한다.
  const txt = v => { const t = (v === undefined || v === null) ? '' : String(v).trim(); return t && t !== '-' ? t : ''; };
  const region = [a.sido, a.sigungu === '세종시' ? '' : a.sigungu, a.emd].filter(Boolean).join(' ');
  const y = a.built ? String(a.built).slice(0, 4) : '';
  const builder = txt(a.builder), heat = txt(a.heat);
  const p = [];
  p.push('<b>' + esc(fullName(a)) + '</b>' + josa(fullName(a), '은', '는').slice(fullName(a).length) + ' ' + esc(region) + '에 있는'
    + (a.units ? ' ' + Number(a.units).toLocaleString() + '세대' : '') + ' 규모의 ' + esc(a.aptType || '아파트') + ' 단지입니다.');
  if (y) p.push(esc(y) + '년에 준공되었' + (builder ? '으며, 시공사는 ' + esc(builder) + '입니다.' : '습니다.'));
  const scale = [a.dongCnt ? esc(a.dongCnt) : '', a.topFloor ? '최고 ' + esc(String(a.topFloor)) + '층' : ''].filter(Boolean).join(', ');
  // ⚠️ 난방이 없을 때 '…14층이며입니다.' 로 문장이 깨졌다(난방 결측 6,748단지 전부).
  if (scale) p.push('단지 규모는 ' + scale + (heat ? '이며 난방방식은 ' + esc(heat) + '입니다.' : '입니다.'));
  if (tel) p.push('관리사무소(관리실) 전화번호는 ' + esc(tel) + '입니다.');
  return '<p class="intro">' + p.join(' ') + '</p>';
}
// ── 실거래 자세히 (2026-12-31, 반복되던 자동 질문·답 자리) ──────────────
//  비슷한 사이트도 다 있는 문장 대신 이 단지에만 있는 것: 평형별 가격, 동·층까지 나오는 최근 거래, 주변 단지 비교.
//  조회 실패는 false, 거래 없음은 [] 로 구분한다(실패한 화면이 하루 동안 저장되지 않게).
async function supaRows(q) {
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/' + q, { headers: { apikey: SUPABASE_ANON }, signal: AbortSignal.timeout(3000) });
    const j = r.ok ? await r.json() : null;
    return Array.isArray(j) ? j : false;
  } catch (e) { return false; }
}
function ymAgo(n) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - n); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0'); }
const fetchDeals = code => supaRows('apt_transactions?select=buy,jeonse,monthly&kapt_code=eq.' + encodeURIComponent(code) + '&ym=gte.' + ymAgo(18));
const nearList = a => { const pool = BY_SGG.get(a.sigunguCode || (a.sido + '|' + a.sigungu)) || []; const e = [], g = []; for (const b of pool) { if (!b || b.code === a.code) continue; if (a.emd && b.emd === a.emd) e.push(b); else g.push(b); } return e.concat(g).slice(0, 12); };
const fetchNear = a => { const c = nearList(a).map(b => b.code); return c.length ? supaRows('apt_metrics?select=kapt_code,units,movein,rep_area_m2,price_avg_m,jeonse_avg_m&kapt_code=in.(' + c.map(encodeURIComponent).join(',') + ')') : Promise.resolve([]); };
const pyOf = m2 => Math.round(m2 / 0.75 / 3.3058);
const midOf = v => { v = v.slice().sort((x, y) => x - y); const n = v.length; return n ? (n % 2 ? v[n >> 1] : (v[n / 2 - 1] + v[n / 2]) / 2) : 0; };
const dongOf = g => String(g || '').replace(/^제\s*(?=\d)/, '').replace(/\s*동$/, '');
const wm = v => wonMan(v).replace(/원$/, '');   // 표 안에서는 '원' 을 뗀다
function dealSection(rows, a) {
  if (!rows || !rows.length) return '';
  const get = k => rows.flatMap(r => r[k] || []).filter(x => x && !x.x);
  const day = x => String(x.t || '') + '-' + String(x.day || '').padStart(2, '0');
  const desc = v => v.sort((x, y) => day(y).localeCompare(day(x)));
  const buy = desc(get('buy').filter(x => !x.pre)), jeonse = desc(get('jeonse')), monthly = desc(get('monthly'));
  if (!buy.length && !jeonse.length && !monthly.length) return '';
  const nm = esc(fullName(a)), when = x => esc(String(x.t || '').slice(2).replace('-', '.') + (x.day ? '.' + String(x.day).padStart(2, '0') : ''));
  const size = m => Math.round(m) + '㎡<small>&nbsp;' + pyOf(m) + '평</small>', fl = x => (x.g ? esc(dongOf(x.g)) + '동 ' : '') + (x.f ? esc(x.f) + '층' : '-');
  // 평형별: 거래가 많은 순 5개
  const by = new Map(); const add = (x, k) => { const m = Math.round(x.a); if (!m) return; if (!by.has(m)) by.set(m, { b: [], j: [] }); by.get(m)[k].push(x.p); };
  buy.forEach(x => add(x, 'b')); jeonse.forEach(x => add(x, 'j'));
  const sizes = [...by].sort((x, y) => (y[1].b.length + y[1].j.length) - (x[1].b.length + x[1].j.length)).slice(0, 5).sort((x, y) => x[0] - y[0]);
  const cell = v => v.length ? '<b>' + wm(midOf(v)) + '</b><small>' + v.length + '건' + (v.length > 1 ? '<br>' + wm(Math.min(...v)) + '~' + wm(Math.max(...v)) : '') + '</small>' : '-';
  const t1 = sizes.length ? '<section><h2>' + nm + ' 평형별 실거래가</h2><table class="dt s"><thead><tr><th>전용면적</th><th>매매</th><th>전세</th></tr></thead><tbody>'
    + sizes.map(([m, v]) => '<tr><td>' + size(m) + '</td><td>' + cell(v.b) + '</td><td>' + cell(v.j) + '</td></tr>').join('')
    + '</tbody></table><p class="mgmt-note">최근 18개월 거래를 값 순서로 세웠을 때 한가운데 가격입니다. 아래 작은 글씨는 거래 수와 최저~최고 가격입니다.</p></section>' : '';
  const tbl = (title, list, price) => list.length ? '<h3 class="dh">' + title + '</h3><table class="dt"><thead><tr><th>계약일</th><th>면적</th><th>동·층</th><th>가격</th></tr></thead><tbody>'
    + list.map(x => '<tr><td>' + when(x) + '</td><td>' + size(x.a) + '</td><td>' + fl(x) + '</td><td><b>' + price(x) + '</b></td></tr>').join('') + '</tbody></table>' : '';
  const t2 = '<section><h2 class="hy">' + nm + ' 최근 실거래 내역</h2>'
    + tbl('매매', buy.slice(0, 12), x => wm(x.p)) + tbl('전세', jeonse.slice(0, 6), x => wm(x.p)) + tbl('월세', monthly.slice(0, 6), x => wm(x.d) + ' / ' + Number(x.m).toLocaleString() + '만원')
    + '<p class="mgmt-note">국토교통부 공개 자료입니다. 동은 2023년 이후 계약 중 등기까지 끝난 매매만 공개되고, 호수는 공개되지 않습니다. 취소된 거래는 뺐습니다.</p></section>';
  return t1 + t2;
}
function compareSection(rows, a, m) {
  if (!rows) return '';
  const M = new Map(rows.map(r => [r.kapt_code, r])), list = nearList(a).filter(b => (M.get(b.code) || {}).price_avg_m).slice(0, 6);
  if (list.length < 2) return '';
  const row = (name, r, link) => '<tr' + (link ? '' : ' class="me"') + '><td>' + (link ? '<a href="' + link + '">' + esc(name) + '</a>' : esc(name)) + '<small>' + [r.units ? Number(r.units).toLocaleString() + '세대' : '', r.movein ? r.movein + '년' : ''].filter(Boolean).join(' · ') + '</small></td><td>'
    + (r.rep_area_m2 ? Math.round(r.rep_area_m2) + '㎡' : '-') + '</td><td><b>' + (r.price_avg_m ? wm(r.price_avg_m) : '-') + '</b></td><td>' + (r.jeonse_avg_m ? wm(r.jeonse_avg_m) : '-') + '</td></tr>';
  return '<section><h2>' + esc(a.emd || a.sigungu || '') + ' 주변 아파트 시세 비교</h2><table class="dt c"><thead><tr><th>단지</th><th>면적</th><th>매매 평균</th><th>전세 평균</th></tr></thead><tbody>'
    + (m && m.price_avg_m ? row(fullName(a), { units: a.units, movein: String(a.built || '').slice(0, 4), rep_area_m2: m.rep_area_m2, price_avg_m: m.price_avg_m, jeonse_avg_m: m.jeonse_avg_m }, '') : '')
    + list.map(b => row(b.name, M.get(b.code), '/apt/' + b.code)).join('') + '</tbody></table><p class="mgmt-note">단지마다 가장 많이 거래되는 면적의 최근 18개월 평균입니다. 면적이 서로 다를 수 있습니다.</p></section>';
}
// 만원 → "3억 5,000만원"
// ── 우리 시 중간값과 비교 (2027-01-02) — 값은 빌드 때 cf/build.mjs 가 계산해 a.cmp 로 넣는다 ──
//  cmp = { n 단지수, u:[순위,대상수,중간값], b:[…], p:[…] }   u 세대수 / b 준공연도 / p 세대당 주차
function regionSgg(a) { return shortRegion({ sido: a.sido, sigungu: a.sigungu, sigunguCode: a.sigunguCode }) || a.sido || ''; }
function rankSection(a) {
  const c = a.cmp; if (!c) return '';
  const rg = regionSgg(a), nm = fullName(a), won = [], rows = [];
  const nth = v => v[0] === 1 ? '가장' : Number(v[0]).toLocaleString() + '번째로';
  if (c.u) { won.push(Number(a.units) < c.u[2] ? '세대수가 중간보다 적' : '세대수가 ' + nth(c.u) + ' 많'); rows.push(['세대수', Number(a.units).toLocaleString() + '세대', Number(c.u[2]).toLocaleString() + '세대', c.u]); }
  if (c.b) { won.push(parseInt(a.built, 10) < c.b[2] ? '중간보다 오래되었' : nth(c.b) + ' 새 단지이'); rows.push(['준공', String(a.built).slice(0, 4) + '년', c.b[2] + '년', c.b]); }
  if (c.p) { won.push(Number(a.totalPark) / Number(a.units) < c.p[2] ? '세대당 주차가 중간보다 적' : '세대당 주차가 ' + nth(c.p) + ' 넉넉하'); rows.push(['세대당 주차', (Number(a.totalPark) / Number(a.units)).toFixed(2) + '대', Number(c.p[2]).toFixed(2) + '대', c.p]); }
  if (!rows.length) return '';
  const fin = { '이': '입니다', '하': '합니다' };   // 많·적·었 은 '습니다'
  const txt = won.map((w, i) => i < won.length - 1 ? w + '고' : fin[w.slice(-1)] ? w.slice(0, -1) + fin[w.slice(-1)] : w + '습니다').join(', ');
  return '<section><h2 class="hd">' + esc(rg) + ' 안에서 비교</h2>'
    + '<p class="cmp">' + esc(josa(nm, '은', '는')) + ' ' + esc(rg) + ' 아파트 ' + Number(c.n).toLocaleString() + '곳 가운데 ' + txt + '.</p>'
    + '<table class="dt c"><tr><th>항목</th><th>이 단지</th><th>' + esc(rg) + ' 중간값</th><th>순위</th></tr>'
    + rows.map(r => '<tr><td>' + r[0] + '</td><td><b>' + r[1] + '</b></td><td>' + r[2] + '</td><td>' + Number(r[3][0]).toLocaleString() + '위<small style="display:block">' + Number(r[3][1]).toLocaleString() + '곳 중</small></td></tr>').join('')
    + '</table><div class="mgmt-note">중간값은 값 순서로 세웠을 때 한가운데 단지의 값입니다. 자료가 있는 단지끼리만 비교했습니다.</div></section>';
}
// ── 주차·시설 (K-apt 공개 엑셀, scripts/build_kapt_detail.py → split_output/kapt_detail.json) ──
const WF_NAMES = ['경로당', '어린이집', '유치원', '문고', '주민공동시설', '커뮤니티 공간', '휴게시설', '어린이놀이터', '자전거 보관소'];
function facilitySection(a) {
  const d = a.det; if (!d) return '';
  const N = v => Number(v).toLocaleString(), rows = [], tot = (d.g || 0) + (d.u || 0);
  if (tot) rows.push(['주차 자리', [d.u ? '지하 ' + N(d.u) + '대' : '', d.g ? '지상 ' + N(d.g) + '대' : ''].filter(Boolean).join(' · ')]);
  if (d.r) rows.push(['등록된 차', N(d.r) + '대' + (tot ? '<small>주차 자리 100개당 ' + N(Math.round(d.r / tot * 100)) + '대</small>' : '')]);
  if (d.v) rows.push(['전기차 충전기', N(d.v) + '기' + (d.vf ? ' (급속 ' + N(d.vf) + '기)' : '') + (d.vo ? '<small>외부인도 이용 가능</small>' : '')]);
  if (d.e) rows.push([d.es ? '승강기 (승객용)' : '승강기', N(d.e) + '대']);
  if (d.c) rows.push(['CCTV', N(d.c) + '대']);
  if (d.h) rows.push(['홈네트워크', '있음']);
  if (d.b) rows.push(['지하층', '지하 ' + d.b + '층']);
  if (d.f) rows.push(['음식물 쓰레기', ({ '음식물쓰레기종량제': '종량제', '차량수거방식': '차량 수거', '거점장비수거방식': '거점 장비 수거' })[d.f] || esc(d.f)]);
  const w = String(d.w || '').split('').map(i => WF_NAMES[+i]).filter(Boolean);
  if (!rows.length && !w.length) return '';
  return '<section><h2 class="hd">' + esc(fullName(a)) + ' 주차·시설</h2>'
    + rows.map(r => '<div class="info-row"><span class="k">' + r[0] + '</span><span class="v">' + r[1] + '</span></div>').join('')
    + (w.length ? '<div class="wf"><span class="k">단지 안 시설</span>' + w.map(x => '<i>' + x + '</i>').join('') + '</div>' : '')
    + '<div class="mgmt-note">관리사무소가 K-apt(공동주택관리정보시스템)에 등록한 2026년 6월 자료입니다. 지금과 다를 수 있습니다.</div></section>';
}
function wonMan(man){man=Math.round(Number(man)||0);if(man===0)return '-';var neg=man<0;man=Math.abs(man);var e=Math.floor(man/10000),r=man%10000;var s=e?e+'억':'';if(r)s+=(e?' ':'')+r.toLocaleString()+'만';return (neg?'-':'')+s+'원';}  // 음수=역전세(전세>매매). 예전엔 <=0을 '-'로 지워서 역전세가 안 보였음
// apt_metrics 단건 조회 (렌더당 1회 — 페이지 CDN 1일 캐시라 부담 없음)
async function fetchMetrics(code){
  try{
    const r=await fetch(SUPABASE_URL+'/rest/v1/apt_metrics?kapt_code=eq.'+encodeURIComponent(code)+'&select=rep_area_m2,price_m,py_m,jeonse_m,j_rate,gap_m,deal_cnt,price_avg_m,jeonse_avg_m',{headers:{apikey:SUPABASE_ANON},signal:AbortSignal.timeout(2500)});
    if(!r.ok) return false;
    const rows=await r.json();
    if(!Array.isArray(rows)) return false;
    return (rows[0]&&rows[0].price_m)?rows[0]:null;
  }catch(e){return false;}   // ⚠️ 조회 실패(false) 와 '정말 시세가 없음'(null) 을 반드시 구분한다.
  //    둘 다 null 로 돌려버리면 슈파베이스가 한 번 느려질 때마다
  //    멀쩡한 페이지에 noindex 가 박혀 색인에서 빠진다.
}
// 실거래·시세 섹션 — 실제 숫자를 서버 HTML에 박아 색인·검색노출 강화
// ⚠️ 시세가 없을 때 그냥 빈칸으로 두면 "데이터가 빠졌나" 로 보인다.
//    임대단지는 분양 세대가 없어서 원래 매매 실거래가 안 잡히는 것이니
//    "거래가 없다" 가 아니라 "임대단지라 매매가 없다" 라고 이유를 써준다.
function saleSection(m, a){
  if(!m||!m.price_m){
    const st = String((a && a.sale) || '').trim();
    if(st === '임대')
      return '<section class="nodeal"><h2>실거래가·시세</h2>'
        + '<p>임대단지입니다. 분양 세대가 없어 매매 실거래가가 집계되지 않습니다.</p></section>';
    if(st === '혼합')
      return '<section class="nodeal"><h2>실거래가·시세</h2>'
        + '<p>분양·임대가 섞인 단지입니다. 최근 18개월 매매 실거래가 없어 시세를 표시하지 않습니다.</p></section>';
    return '<section class="nodeal"><h2>실거래가·시세</h2>'
      + '<p>최근 18개월 국토교통부 공개 실거래가 없습니다.</p></section>';
  }
  const py=m.rep_area_m2?Math.round(m.rep_area_m2/0.75/3.3058*10)/10:0;
  const repArea=m.rep_area_m2?(Math.round(m.rep_area_m2)+'㎡'+(py?' ('+py+'평형)':'')):'';
  const pct=Math.max(0,Math.min(100,Number(m.j_rate)||0));
  // 전세가율은 평균끼리 계산한 값 → 큰 금액도 평균. 마지막 거래 1건은 작은 글씨로.
  const avgB=m.price_avg_m||m.price_m, avgJ=m.jeonse_avg_m||0;
  const top='<div class="pr"><div class="pb s"><span>매매 평균</span><b>'+wonMan(avgB)+'</b><small>최근 거래 '+wonMan(m.price_m)+'</small></div>'
    +(avgJ?'<div class="pb j"><span>전세 평균</span><b>'+wonMan(avgJ)+'</b><small>'+(m.jeonse_m?'최근 거래 '+wonMan(m.jeonse_m):'')+'</small></div>':'')+'</div>'
    +(pct?'<div class="jr" role="img" aria-label="전세가율 '+esc(m.j_rate)+'%"><i style="width:'+pct+'%"></i></div><div class="jl"><span>전세가율 '+esc(m.j_rate)+'%</span><span>매매가 100%</span></div>':'');
  const rows=[];
  if(m.gap_m!=null&&Number(m.gap_m)!==0) rows.push([Number(m.gap_m)<0?'매매·전세 갭 (역전세)':'매매·전세 갭', wonMan(m.gap_m)]);
  if(m.py_m) rows.push(['평당 가격 (최근 거래)', Number(m.py_m).toLocaleString()+'만원']);
  if(m.deal_cnt) rows.push(['최근 18개월 매매 (전체 면적)', m.deal_cnt+'건']);
  return '<section><h2>실거래가·시세'+(repArea?' <small style="font-size:11px;font-weight:400;color:#1652DC">대표 '+repArea+' · 최근 18개월</small>':'')+'</h2>' + top
    + rows.map(r=>'<div class="info-row"><span class="k">'+esc(r[0])+'</span><span class="v">'+esc(r[1])+'</span></div>').join('')
    + '<div class="mgmt-note" style="margin-top:8px">※ 가장 많이 거래되는 면적의 최근 18개월 평균입니다. 국토교통부 공개 실거래가 자료 기반이며 실제와 차이가 있을 수 있습니다.</div>'
    + '</section>';
}
function page(a, m, deals, near) {
  const inf = INFO[a.code] || {};
  const tel = fmtTel(inf.tel || '');
  const fax = fmtTel(inf.fax || '');
  const region = [a.sido, a.sigungu, a.emd].filter(Boolean).join(' › ');
  const builtY = a.built ? String(a.built).slice(0, 4) : '';
  // 손님은 '관리사무소' 와 '관리실' 을 둘 다 쓴다 → 제목·설명·전화 칸에 한 번씩만 자연스럽게(같은 말 반복은 네이버가 불리하게 본다)
  const nmF = fullName(a), reg = shortRegion(a);
  const title = (nmF !== a.name ? reg + ' ' + nmF + ' 관리사무소(관리실) 전화번호·실거래가' : nmF + ' 관리사무소(관리실) 전화번호·실거래가 - ' + reg) + ' | 아구구';
  const desc = reg + ' ' + nmF + ' 관리실 전화번호' + (tel ? ' ' + tel : '') + '. '
    + [a.units ? Number(a.units).toLocaleString() + '세대' : '', builtY ? builtY + '년 준공' : ''].filter(Boolean).join(', ')
    + (m && m.price_m ? ', 최근 매매 ' + wonMan(m.price_m) + (m.jeonse_m ? ' · 전세 ' + wonMan(m.jeonse_m) : '') : '') + '. 관리비, 주차, 동·층별 실거래 내역까지 볼 수 있습니다.';
  const url = BASE + '/apt/' + a.code;
  const telBlock = tel
    ? '<a class="tel" href="tel:' + tel.replace(/-/g, '') + '"><span class="tel-lab">관리사무소<small>관리실</small></span>' + tel + '</a>'
      + (fax ? '<div class="fax"><span class="fax-lab">팩스</span>' + fax + '</div>' : '')
    : '';
  const facts = [
    ['세대수', a.units ? a.units + '세대' : '-'],
    ['준공', builtY ? builtY + '년' : '-'],
    ['최고층', a.topFloor ? a.topFloor + '층' : '-'],
    ['동수', a.dongCnt || '-'],
    ['난방', a.heat || '-'],
    ['총주차', a.totalPark ? Number(a.totalPark).toLocaleString() + '대' : '-'],
    ['세대당 주차', (a.totalPark && a.units) ? (Number(a.totalPark) / Number(a.units)).toFixed(2) + '대' : '-'],
    ['시공사', a.builder || '-'],
    ['관리방식', a.mgrType || '-'],
  ].map(x => '<div class="cell"><div class="k">' + esc(x[0]) + '</div><div class="v">' + esc(x[1]) + '</div></div>').join('');

  const sidoOpts = '<option value="">전국</option>' + SIDO_LIST.map(s => '<option>' + s + '</option>').join('');
  const sggOpts = '<option value="">전체 시군구</option>';

  return '<!DOCTYPE html><html lang="ko"><head>'
+ '<script async src="https://www.googletagmanager.com/gtag/js?id=G-B2NJPFNP69"></script>'
+ '<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag(\'js\',new Date());gtag(\'config\',\'G-B2NJPFNP69\');</script>'
+ '<meta name="google-adsense-account" content="ca-pub-3915435017395988">'
+ '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3915435017395988" crossorigin="anonymous"></script>'
+ '<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
+ '<title>' + esc(title) + '</title>'
+ '<meta name="description" content="' + esc(desc) + '">'
// 시세(실거래) 가 없는 단지는 **구글에만** 숨긴다.
//    2026-10 에 구글 때문에 모든 검색엔진에서 뺐더니 11월부터 네이버 방문이 16% 줄었다(손님 97%가 네이버, 대부분 전화번호를 찾음).
//    → 2026-12-31 네이버에는 다시 연다. robots 로 바꾸지 말 것.
+ (m === null ? '<meta name="googlebot" content="noindex,follow">' : '')
+ '<link rel="canonical" href="' + url + '">'
+ '<link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="apple-touch-icon" href="/favicon-180.png">'
+ '<meta property="og:type" content="website"><meta property="og:title" content="' + esc(title) + '">'
+ '<meta property="og:description" content="' + esc(desc) + '"><meta property="og:url" content="' + url + '"><meta property="og:site_name" content="아구구">'
+ '<script type="application/ld+json">' + JSON.stringify({"@context":"https://schema.org","@type":"WebSite","name":"아구구","alternateName":"a99","url":BASE + '/'}).replace(/</g,'\\u003c') + '</script>'
+ '<script type="application/ld+json">' + JSON.stringify({"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"아구구","item":BASE + '/'},{"@type":"ListItem","position":2,"name":a.name + ' 관리사무소 전화번호','item':url}]}).replace(/</g,'\\u003c') + '</script>'
+ '<style>'
+ '*{margin:0;padding:0;box-sizing:border-box}body{font-family:-apple-system,\'Malgun Gothic\',sans-serif;background:#f5f7fa;color:#1a1a1a;line-height:1.5}'
+ '.wrap{max-width:640px;margin:0 auto;background:#fff;min-height:100vh}'
+ 'header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #eee}'
+ '.logo{display:inline-flex;align-items:center;font-weight:800;font-size:18px;color:#1a1a1a}.logo span{color:#1652DC}'
+ '.bc{font-size:12px;color:#888;padding:10px 16px 0}.hero{padding:6px 16px 16px}'
+ '.badge{display:inline-block;background:#F1F5FE;color:#1652DC;font-size:11px;font-weight:700;padding:3px 8px;border-radius:6px;margin-bottom:8px}'
+ 'h1{font-size:22px;font-weight:800}.addr{color:#666;font-size:13px;margin-top:4px}'
+ '.telbox{margin:14px 0;background:#fff;border:2px solid #1652DC;border-radius:12px;overflow:hidden}'
+ '.tel{display:flex;align-items:center;gap:14px;padding:14px 16px;font-size:25px;font-weight:800;color:#1652DC;text-decoration:none;letter-spacing:-.3px}.tel-lab{background:#1652DC;color:#fff;font-size:14px;font-weight:700;padding:6px 12px;border-radius:7px;letter-spacing:0;white-space:nowrap;text-align:center;line-height:1.25}.tel-lab small{display:block;font-size:12px;font-weight:600}'
+ '.tel-sub{font-size:14px;font-weight:700;color:#1652DC;margin-top:2px}.tel-none{color:#999;font-size:14px}'
+ '.fax{display:flex;align-items:center;gap:14px;padding:10px 16px;background:#F3F4F6;font-size:16px;font-weight:700;color:#374151}.fax-lab{background:#6B7280;color:#fff;font-size:13px;font-weight:700;padding:5px 12px;border-radius:7px;min-width:88px;text-align:center}'
+ '.mgmt-box{margin:14px 0}.mgmt-load{padding:14px;color:#999;font-size:13px;text-align:center;background:#fafafa;border-radius:12px}'
+ '.mgmt{background:#F1F5FE;border:1px solid #C5D6FB;border-radius:12px;padding:16px}.mgmt h2{border-color:#FFC800;margin:0 0 10px}.mgmt h2 small{font-size:11px;font-weight:400;color:#1652DC;margin-left:4px}'
+ '.mgmt-avg{display:flex;justify-content:space-between;align-items:baseline;padding:10px 12px;background:#fff;border-radius:10px}.mgmt-avg span{font-size:13px;color:#444}.mgmt-avg b{font-size:22px;font-weight:800;color:#1652DC}'
+ '.mgmt-det{margin-top:8px}.mgmt-det summary{cursor:pointer;font-size:13px;color:#1652DC;font-weight:600;padding:6px 2px;list-style:revert}.mgmt-list{margin-top:4px;background:#fff;border-radius:10px;overflow:hidden}'
+ '.mgmt-row{display:flex;justify-content:space-between;padding:9px 12px;font-size:13px;border-bottom:1px solid #F1F5FE}.mgmt-row:last-child{border-bottom:none}.mgmt-row span:first-child{color:#555}.mgmt-row span:last-child{font-weight:600;color:#333}'
+ '.mgmt-note{margin-top:8px;font-size:11px;color:#9ca3af;line-height:1.5}'
+ '.intro{font-size:14px;line-height:1.75;color:#374151;margin:14px 0;padding:14px 16px;background:#fff;border:1px solid #eee;border-radius:12px}'
+ '.nodeal{margin:16px 0;background:#f8f9fa;border:1px solid #eee;border-radius:10px;padding:13px 15px}.nodeal h2{margin:0 0 8px}.nodeal p{font-size:13px;color:#666;line-height:1.7}'
+ '.dt{width:100%;border-collapse:collapse;font-size:13.5px}.dt th{font-size:12px;color:#5B6470;font-weight:600;text-align:right;padding:7px 4px;background:#F1F5FE;white-space:nowrap}.dt td{padding:9px 4px;border-bottom:1px solid #f1f3f5;text-align:right;vertical-align:top}.dt th:first-child,.dt td:first-child{text-align:left;padding-left:8px}.dt th:last-child,.dt td:last-child{padding-right:8px}.dt b,.dt.s td,.dt.c td:not(:first-child){white-space:nowrap}.dt b{font-weight:700}.dt small{color:#8A919B;font-size:11.5px}.dt td>b+small,.dt td>a+small,.dt .me small{display:block;margin-top:1px}.dt a{color:#1652DC;text-decoration:none;font-weight:600}.dt .me td{background:#FFFBEB}.dh{font-size:14px;font-weight:700;margin:16px 0 6px}.dh:first-of-type{margin-top:0}'
+ '.cta{display:block;width:100%;background:#1652DC;color:#fff;text-align:center;font-weight:700;font-size:16px;padding:15px;border-radius:12px;text-decoration:none;box-shadow:0 4px 12px rgba(22,82,220,.3)}'
+ '.cta small{display:block;font-weight:400;font-size:12px;opacity:.9;margin-top:2px}'
+ '.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:#eee;border-top:1px solid #eee;border-bottom:1px solid #eee}'
+ '.cell{background:#fff;padding:14px 6px;text-align:center}.cell .k{font-size:12.5px;color:#5B6470}.cell .v{font-size:16px;font-weight:800;margin-top:3px;color:#111827;word-break:keep-all}.cell:nth-child(-n+3){background:#F1F5FE}.cell:nth-child(-n+3) .v{color:#1243B8}'
+ 'section{padding:18px 16px;border-bottom:8px solid #f5f7fa}h2{font-size:17px;font-weight:800;margin-bottom:12px;padding-left:11px;border-left:5px solid #1652DC;line-height:1.35}h2.hy{border-color:#FFC800}h2.hd{border-color:#374151}'
+ '.pr{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin-bottom:12px}.pb{border-radius:12px;padding:14px 16px}.pb span{display:block;font-size:13px;font-weight:700}.pb b{display:block;font-size:23px;font-weight:800;letter-spacing:-.5px;line-height:1.35}.pb small{font-size:13px}.pb.s{background:#1652DC;color:#fff}.pb.j{background:#FFF3C4;color:#4A3500}'
+ '.jr{height:12px;border-radius:6px;background:#1652DC;overflow:hidden}.jr i{display:block;height:100%;background:#FFC800;border-right:2px solid #fff;box-sizing:border-box}.jl{display:flex;justify-content:space-between;font-size:12.5px;color:#4B5563;margin:4px 0 8px}'
+ '.cmp{font-size:14px;line-height:1.75;color:#374151;margin:2px 0 10px;word-break:keep-all}.info-row .v small{display:block;font-size:12px;color:#8A94A3;font-weight:400}.wf{padding:10px 0 2px;font-size:14px}.wf .k{display:block;color:#5B6470;margin-bottom:7px}.wf i{display:inline-block;font-style:normal;font-size:13px;background:#F1F5FE;color:#1243B8;border-radius:7px;padding:5px 9px;margin:0 6px 6px 0}'
+ '.info-row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #f5f5f5;font-size:14px}.info-row .k{color:#5B6470}.info-row .v{font-weight:600;text-align:right}'
+ '.fee-box{border:1px solid #e8f5e9;border-radius:10px;overflow:hidden;margin-bottom:6px}'
+ '.fee-row{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #F1F5FE;font-size:14px}.fee-row:last-child{border-bottom:none}'
+ '.fee-py{color:#444}.fee-py small{color:#aaa;font-size:11px}.fee-amt{font-weight:600;color:#1652DC}'
+ '.ad{margin:0 16px 14px;border-radius:12px;padding:12px;text-align:center;font-size:11px}'
+ '.adA{background:linear-gradient(90deg,#fff7ed,#ffedd5);border:1.5px dashed #fdba74;color:#c2410c}'
+ 'footer{padding:18px 16px 40px;font-size:11px;color:#aaa;text-align:center}'
+ '.nearby ul{list-style:none;margin:0;padding:0}.nearby li{border-bottom:1px solid #f5f5f5}.nearby a{display:block;padding:11px 2px;font-size:14px;color:#1a1a1a;text-decoration:none}.nearby a:hover{color:#1652DC}'
+ '.top-ad-bar{width:100%;background:#fff;border-bottom:1px solid #eee;text-align:center;padding:5px 0;line-height:0}.top-ad-bar ins{line-height:normal}'
+ '.side-ad{display:none}@media(min-width:1040px){.side-ad{display:block;position:fixed;top:50%;left:calc(50% + 340px);transform:translateY(-50%);z-index:50}}'
+ '.side-ad-l{display:none}@media(min-width:1040px){.side-ad-l{display:block;position:fixed;top:50%;left:calc(50% - 500px);transform:translateY(-50%);z-index:50}}'
+ '.sbar{position:relative;padding:12px 16px;background:#fff;border-bottom:1px solid #eee}'
+ '.srow{display:flex;gap:6px}.srow:first-child{margin-bottom:6px}'
+ '.sbar select{flex:1;min-width:0;padding:10px 6px;border:1px solid #ddd;border-radius:8px;font-size:13px;background:#fff}'
+ '.sbar input{flex:1;min-width:0;padding:10px 12px;border:1px solid #ddd;border-radius:8px;font-size:14px}'
+ '.sbar button{flex:0 0 auto;padding:10px 16px;background:#1652DC;color:#fff;border:none;border-radius:8px;font-weight:700;font-size:14px;cursor:pointer}'
+ '.sug{position:absolute;top:100%;left:16px;right:16px;background:#fff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 10px 10px;box-shadow:0 8px 24px rgba(0,0,0,.12);z-index:60;max-height:320px;overflow:auto;display:none}'
+ '.sug.on{display:block}.sug-item{padding:11px 14px;border-bottom:1px solid #f3f4f6;cursor:pointer}.sug-item:hover{background:#F1F5FE}'
+ '.sug-item b{font-size:14px;font-weight:700}.sug-item span{display:block;font-size:11px;color:#999;margin-top:2px}.sug-none{padding:12px 14px;color:#999;font-size:13px}'
+ '.share-btn{background:#F1F5FE;color:#0F3FB0;border:1px solid #C5D6FB;border-radius:8px;padding:6px 14px;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit}'
+ '.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(20px);background:#1a1a1a;color:#fff;padding:10px 18px;border-radius:20px;font-size:13px;opacity:0;transition:.25s;pointer-events:none;z-index:100}.toast.on{opacity:1;transform:translateX(-50%) translateY(0)}'
+ '</style></head><body>'
+ '<div class="top-ad-bar"><ins class="kakao_ad_area" style="display:none;" data-ad-unit="' + AD_UNIT_TOP + '" data-ad-width="320" data-ad-height="100"></ins></div>'
+ '<div class="wrap">'
+ '<header><a href="/" class="logo" style="text-decoration:none;cursor:pointer"><svg viewBox="0 0 48 48" aria-hidden="true" style="width:26px;height:26px;margin-right:8px;flex:none"><rect width="48" height="48" rx="11" fill="#1652DC"/><path d="M24 14.5 42 32h-6.2L24 20.6 12.2 32H6z" fill="#FFC800"/></svg>아구<span>구</span></a><button class="share-btn" onclick="shareApt()">공유</button></header>'
+ '<div class="sbar"><div class="srow"><select id="sido-sel">' + sidoOpts + '</select><select id="sgg-sel">' + sggOpts + '</select></div><div class="srow"><input id="apt-q" type="text" placeholder="아파트 이름·초성 검색" autocomplete="off"><button id="apt-go" type="button">검색</button></div><div id="sug" class="sug"></div></div>'
+ '<div class="bc">' + esc(region) + ' › <b style="color:#555">' + esc(a.name) + '</b></div>'
+ '<div class="hero">'
+ '<span class="badge">아파트 단지정보</span>'
+ '<h1>' + esc(nmF) + '</h1>'
+ '<div class="addr">' + esc(a.addr || a.jibunAddr || '') + '</div>'
+ (tel ? '<div class="telbox">' + telBlock + '</div>' : '')
+ '<a class="cta" href="' + MAP + '/?apt=' + a.code + '">아구구 지도에서 실거래가·시세 보기<small>매매·전세 실거래 추이 · 주변 학교·매물 문의</small></a>'
+ '</div>'
+ introText(a, tel)
+ '<div class="grid">' + facts + '</div>'
+ saleSection(m, a)
+ dealSection(deals, a)
+ '<div id="mgmt-box" class="mgmt-box" data-code="' + a.code + '" data-units="' + (a.units || 0) + '"></div>'
+ '<div class="ad adA">' + esc(a.emd || a.sigungu || '') + ' 지역 광고 자리 (이사·청소·인테리어)</div>'
+ facilitySection(a)
+ rankSection(a)
+ '<section><h2 class="hd">주소 · 기본정보</h2>'
+ '<div class="info-row"><span class="k">도로명주소</span><span class="v">' + esc(a.addr || '-') + '</span></div>'
+ '<div class="info-row"><span class="k">단지분류</span><span class="v">' + esc(a.aptType || '아파트') + '</span></div>'
+ '<div class="info-row"><span class="k">현관구조</span><span class="v">' + esc(a.entrance || '-') + '</span></div>'
+ (a.det && a.det.s ? '<div class="info-row"><span class="k">건물구조</span><span class="v">' + esc(a.det.s) + '</span></div>' : '')
+ '</section>'
+ compareSection(near, a, m)
+ nearbyLinks(a)
+ '<div class="side-ad"><ins class="kakao_ad_area" style="display:none;" data-ad-unit="' + AD_UNIT_SIDE + '" data-ad-width="160" data-ad-height="600"></ins></div>'
+ '<div class="side-ad-l"><ins class="kakao_ad_area" style="display:none;" data-ad-unit="' + AD_UNIT_SIDE_L + '" data-ad-width="160" data-ad-height="600"></ins></div>'
+ '<div style="text-align:center;padding:14px 16px 4px"><ins class="kakao_ad_area" style="display:none;" data-ad-unit="' + AD_UNIT + '" data-ad-width="300" data-ad-height="250"></ins></div><script type="text/javascript" src="//t1.kakaocdn.net/kas/static/ba.min.js" async></script>'
+ '<div class="hero"><a class="cta" href="' + MAP + '/?apt=' + a.code + '">지도에서 자세히 보기<small>실거래가 · 주변 단지 비교 · 협력 중개사에게 집내놓기</small></a></div>'
+ '<footer>공공데이터 기반 참고용 정보이며 실제와 차이가 있을 수 있습니다.<br><a href="/privacy" style="color:#1652DC;text-decoration:none">개인정보처리방침</a> · <a href="/terms" style="color:#1652DC;text-decoration:none">이용약관</a><br>© 아구구</footer>'
+ '</div>'
+ '<div id="toast" class="toast"></div>'
+ '<script>var SGG=' + SGG_JSON + ';function shareApt(){var d={title:document.title,url:location.href};if(navigator.share){navigator.share(d).catch(function(){});}else if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(location.href).then(function(){showToast("링크가 복사됐어요");},function(){fallbackCopy();});}else{fallbackCopy();}}function fallbackCopy(){var ta=document.createElement("textarea");ta.value=location.href;ta.style.position="fixed";ta.style.opacity="0";document.body.appendChild(ta);ta.select();try{document.execCommand("copy");showToast("링크가 복사됐어요");}catch(e){showToast(location.href);}document.body.removeChild(ta);}function showToast(m){var t=document.getElementById("toast");if(!t)return;t.textContent=m;t.className="toast on";setTimeout(function(){t.className="toast";},1800);}(function(){var sido=document.getElementById("sido-sel"),sgg=document.getElementById("sgg-sel"),q=document.getElementById("apt-q"),go=document.getElementById("apt-go"),sug=document.getElementById("sug"),selCode="",t;'
+ 'function fillSgg(){var list=SGG[sido.value]||[];sgg.innerHTML="";var o0=document.createElement("option");o0.value="";o0.textContent="전체 시군구";sgg.appendChild(o0);for(var i=0;i<list.length;i++){var o=document.createElement("option");o.textContent=list[i];sgg.appendChild(o);}}'
+ 'function render(list){sug.innerHTML="";if(!list.length){var n=document.createElement("div");n.className="sug-none";n.textContent="검색 결과가 없어요";sug.appendChild(n);sug.className="sug on";return;}'
+ 'list.forEach(function(a){var it=document.createElement("div");it.className="sug-item";var b=document.createElement("b");b.textContent=a.name;it.appendChild(b);var s=document.createElement("span");s.textContent=a.sido+" "+a.sigungu+(a.emd?" "+a.emd:"");it.appendChild(s);it.onclick=function(){q.value=a.name;selCode=a.code;sug.className="sug";};sug.appendChild(it);});sug.className="sug on";}'
+ 'function doSearch(){var v=q.value.trim();if(!v){sug.className="sug";sug.innerHTML="";return;}fetch("/api/search?sido="+encodeURIComponent(sido.value)+"&sgg="+encodeURIComponent(sgg.value)+"&q="+encodeURIComponent(v)).then(function(r){return r.json();}).then(render).catch(function(){});}'
+ 'function goInfo(){if(selCode){location.href="/apt/"+selCode;}else{doSearch();}}'
+ 'sido.addEventListener("change",function(){fillSgg();selCode="";if(q.value.trim())doSearch();});'
+ 'sgg.addEventListener("change",function(){selCode="";if(q.value.trim())doSearch();});'
+ 'q.addEventListener("input",function(){selCode="";clearTimeout(t);t=setTimeout(doSearch,180);});'
+ 'go.addEventListener("click",goInfo);'
+ 'q.addEventListener("keydown",function(e){if(e.key==="Enter"){e.preventDefault();goInfo();}});'
+ 'document.addEventListener("click",function(e){if(!e.target.closest(".sbar")){sug.className="sug";}});'
+ '})();</script>'
+ '<script>(function(){var box=document.getElementById("mgmt-box");if(!box)return;var code=box.getAttribute("data-code"),units=box.getAttribute("data-units")||0;box.innerHTML=`<div class="mgmt-load">관리비 불러오는 중…</div>`;(function ask(n){fetch("/api/apt?type=mgmtcost&code="+encodeURIComponent(code)+"&units="+units).then(function(r){return r.json();}).then(function(d){if(d&&d.again&&n<3){setTimeout(function(){ask(n+1);},1200);return;}if(!d||d.empty||!d.perHousehold){box.innerHTML="";return;}var won=function(n){return (n||0).toLocaleString("ko-KR");};var ymTxt=d.ym?(d.ym.slice(0,4)+"."+d.ym.slice(4,6)):"";var rows=(d.detail||[]).map(function(x){return `<div class="mgmt-row"><span>${x.label}</span><span>${won(x.amount)}원</span></div>`;}).join("");box.innerHTML=`<section class="mgmt"><h2>관리비 <small>공용관리비 · ${ymTxt} 기준</small></h2><div class="mgmt-avg"><span>세대당 월 공용관리비 (평균)</span><b>${won(d.perHousehold)}원</b></div>`+(rows?`<details class="mgmt-det"><summary>자세히 보기 · 단지 전체 월 ${won(d.total)}원</summary><div class="mgmt-list">${rows}</div></details>`:``)+`<div class="mgmt-note">※ 개별사용료(전기·수도·난방 등)·장기수선충당금은 제외한 공용관리비예요. K-apt 공개자료 기준.</div></section>`;}).catch(function(){box.innerHTML="";});})(0);})();</script>'
+ '</body></html>';
}

// ===== 지역 허브 페이지 (SEO 내부링크: /region, /region/{시군구코드}) =====
const SIDO_MAP = new Map(); // sido -> Map(sgCode -> {sigungu, count})
const SGG_INFO = new Map(); // sgCode -> {sido, sigungu}
for (const a of APTS) {
  if (!a || !a.sido || !a.sigungu) continue;
  const sg = a.sigunguCode || (a.sido + '|' + a.sigungu);
  if (!SIDO_MAP.has(a.sido)) SIDO_MAP.set(a.sido, new Map());
  const m = SIDO_MAP.get(a.sido);
  if (!m.has(sg)) m.set(sg, { sigungu: a.sigungu, count: 0 });
  m.get(sg).count++;
  if (!SGG_INFO.has(sg)) SGG_INFO.set(sg, { sido: a.sido, sigungu: a.sigungu });
}
function hubHtml(title, desc, canonical, body, noAd) {   // noAd: 문의처럼 광고를 넣지 않는 화면
  return '<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + (noAd ? '' : '<meta name="google-adsense-account" content="ca-pub-3915435017395988">'
    + '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3915435017395988" crossorigin="anonymous"></script>')
    + '<title>' + esc(title) + '</title><meta name="description" content="' + esc(desc) + '">'
    + '<meta property="og:title" content="' + esc(title) + '"><meta property="og:image" content="https://a99.co.kr/og-agugu.png"><meta property="og:site_name" content="아구구"><meta property="og:type" content="website">'
    + '<link rel="canonical" href="' + canonical + '"><link rel="icon" href="/favicon.ico" sizes="any">'
    + '<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Malgun Gothic",sans-serif;margin:0;background:#f7f8fa;color:#1a1a1a}'
    + '.wrap{max-width:760px;margin:0 auto;padding:18px 16px 60px}a{color:#1652DC;text-decoration:none}a:hover{text-decoration:underline}'
    + '.bc{font-size:13px;color:#888;margin-bottom:10px}h1{font-size:21px;margin:6px 0 4px;line-height:1.35}.sub{color:#666;font-size:13px;margin-bottom:16px}'
    + 'h2{font-size:15px;margin:22px 0 8px;padding-bottom:6px;border-bottom:1px solid #e5e7eb}'
    + '.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{background:#fff;border:1px solid #e5e7eb;border-radius:20px;padding:7px 13px;font-size:13px}.chip small{color:#aaa;font-size:11px}'
    + '.list{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:1fr 1fr;gap:1px;background:#eee;border:1px solid #eee;border-radius:10px;overflow:hidden}'
    + '.list li{background:#fff;padding:11px 13px;font-size:14px}.list li small{color:#999;font-size:11px;display:block;margin-top:1px}'
    + '@media(max-width:560px){.list{grid-template-columns:1fr}}footer{margin-top:30px;font-size:12px;color:#999;text-align:center}.rg-ad{text-align:center;margin:12px 0}'
    // 상단 고정 헤더 — 로고를 누르면 지도(아구구 홈)로 돌아감. 랭킹/지역 페이지에서 길 잃지 않게.
    + '.gnb{position:sticky;top:0;z-index:10;background:#fff;border-bottom:1px solid #e9ecef;display:flex;align-items:center;gap:10px;padding:9px 14px}'
    + '.gnb-logo{display:flex;align-items:center;gap:7px;text-decoration:none!important}'
    + '.gnb-ico{width:26px;height:26px;border-radius:8px;background:#1652DC;display:flex;align-items:center;justify-content:center}'
    + '.gnb-ico svg{width:26px;height:26px;fill:#FFC800}'
    + '.gnb-tx{font-size:16px;font-weight:800;color:#1a1a1a;letter-spacing:-.5px}.gnb-tx b{color:#1652DC;font-weight:800}'
    + '.gnb-nav{margin-left:auto;display:flex;gap:4px}'
    + '.gnb-nav a{font-size:12.5px;font-weight:600;color:#555;padding:6px 10px;border-radius:7px;background:#f4f6f7}'
    + '.gnb-nav a:hover{background:#1652DC;color:#fff;text-decoration:none}'
    + '.gnb-nav a.home{background:#E8EFFD;color:#1652DC}'
    + '</style></head><body>'
    + '<div class="gnb"><a class="gnb-logo" href="' + BASE + '/">'
    + '<span class="gnb-ico"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 14.5 42 32h-6.2L24 20.6 12.2 32H6z"/></svg></span>'
    + '<span class="gnb-tx">아구<b>구</b></span></a>'
    + '<span class="gnb-nav"><a class="home" href="' + BASE + '/">지도</a>'
    + '<a href="/rank">랭킹</a><a href="/region">지역별</a></span></div>'
    + '<div class="wrap">'
    + (noAd ? '' : '<div class="rg-ad"><ins class="kakao_ad_area" style="display:none;" data-ad-unit="' + AD_UNIT_TOP + '" data-ad-width="320" data-ad-height="100"></ins></div>')
    + body
    + (noAd ? '' : '<div class="rg-ad"><ins class="kakao_ad_area" style="display:none;" data-ad-unit="' + AD_UNIT + '" data-ad-width="300" data-ad-height="250"></ins></div>'
    + '<script type="text/javascript" src="//t1.kakaocdn.net/kas/static/ba.min.js" async></script>')
    + '<footer><a href="/rank">아파트 랭킹</a> · <a href="/region">전국 지역별 아파트</a> · <a href="/about">소개</a> · <a href="/contact">고객센터</a> · <a href="/privacy">개인정보처리방침</a> · <a href="' + BASE + '/">아구구 홈</a> · © 아구구</footer></div></body></html>';
}
// ===== 사무소 정보 (offices 테이블, 대표 사무소 1건) =====
//  매니저(/manager/) → [사무소] 탭에서 입력한 값이 그대로 반영된다.
//  코드에 상호·연락처를 박지 않기 위한 구조. 값이 없으면 안내문만 보여준다.
async function fetchOffice() {
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/offices?select=*&is_primary=is.true&limit=1',
      { headers: { apikey: SUPABASE_ANON }, signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const rows = await r.json();
    if (Array.isArray(rows) && rows.length) return rows[0];
    // 대표 지정이 없으면 가장 먼저 등록된 사무소를 쓴다
    const r2 = await fetch(SUPABASE_URL + '/rest/v1/offices?select=*&order=id.asc&limit=1',
      { headers: { apikey: SUPABASE_ANON }, signal: AbortSignal.timeout(3000) });
    if (!r2.ok) return null;
    const rows2 = await r2.json();
    return (Array.isArray(rows2) && rows2.length) ? rows2[0] : null;
  } catch (e) { return null; }
}
const OF_CSS = '<style>'
  + '.of-tb{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;font-size:14px}'
  + '.of-tb th{text-align:left;width:150px;background:#fafbfc;color:#555;font-weight:600;padding:11px 13px;border-bottom:1px solid #eef0f2;white-space:nowrap}'
  + '.of-tb td{padding:11px 13px;border-bottom:1px solid #eef0f2;color:#1a1a1a}'
  + '.of-tb tr:last-child th,.of-tb tr:last-child td{border-bottom:none}'
  + '.of-intro{background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:16px;font-size:14.5px;line-height:1.8;white-space:pre-wrap}'
  + '.of-cta{display:inline-block;background:#1652DC;color:#fff!important;padding:12px 20px;border-radius:10px;font-weight:700;font-size:15px;margin:4px 8px 4px 0}'
  + '.of-cta.sub{background:#fff;color:#1652DC!important;border:1px solid #b8e0cf}'
  + '.of-cta:hover{text-decoration:none;opacity:.92}'
  + '.of-empty{background:#fffbeb;border:1px dashed #fbbf24;color:#92400e;border-radius:10px;padding:16px;font-size:14px;line-height:1.7}'
  + '@media(max-width:560px){.of-tb th{width:104px;font-size:13px}.of-tb td{font-size:13px}}'
  + '</style>';
function ofRow(label, val) { return val ? '<tr><th>' + label + '</th><td>' + esc(val) + '</td></tr>' : ''; }
function ofRowRaw(label, html) { return html ? '<tr><th>' + label + '</th><td>' + html + '</td></tr>' : ''; }
function ofTable(o) {
  return '<table class="of-tb">'
    + ofRow('상호', o.name) + ofRow('대표자', o.ceo)
    + ofRow('중개사무소 등록번호', o.reg_no) + ofRow('사업자등록번호', o.biz_no)
    + ofRow('주소', o.addr)
    + ofRowRaw('전화', o.tel ? '<a href="tel:' + esc(String(o.tel).replace(/[^0-9+]/g, '')) + '">' + esc(o.tel) + '</a>' : '')
    // 이메일은 보여주지 않는다 (사장님 2026-12-26). 온라인으로 결제를 받게 되면 표시 의무를 다시 확인할 것
    + ofRow('영업시간', o.hours)
    + '</table>';
}
function ofEmpty() {
  // ⚠️ 손님이 보는 화면이다. 관리자용 안내를 적지 말 것.
  return '<div class="of-empty"><b>연락처를 준비하고 있습니다.</b><br>등록되는 대로 이 자리에 안내해 드리겠습니다.</div>';
}
async function aboutPage() {
  const o = await fetchOffice();
  let body = '<div class="bc"><a href="' + BASE + '/">아구구</a> › 소개</div><h1>아구구 소개</h1>'
    + '<div class="sub">아파트 실거래가·관리비·관리사무소 연락처를 지도 한 장에서 확인하는 서비스입니다.</div>'
    + '<div class="of-intro">아구구(a99.co.kr)는 전국 아파트 단지 정보를 지도 위에서 한눈에 보여주는 서비스입니다.\n\n'
    + '· 국토교통부 실거래가를 단지·평형별로 정리해 보여줍니다.\n'
    + '· 다른 곳에서 찾기 어려운 <b>관리사무소 전화번호</b>와 <b>월별 관리비</b>를 전국 단지 기준으로 제공합니다.\n'
    + '· 평당가·전세가율·매매전세갭 등으로 지역별 <a href="/rank">아파트 순위</a>를 볼 수 있습니다.\n'
    + '· 단지별 상세 페이지와 <a href="/region">지역별 목록</a>을 제공합니다.\n\n'
    + '모든 시세·실거래 정보는 공공데이터(국토교통부 실거래가, K-apt 공동주택관리정보시스템)를 기반으로 하며, '
    + '참고용입니다. 실제 거래 전에는 반드시 현장 확인과 전문가 상담을 거치시기 바랍니다.</div>'
    + '<h2>운영 사무소</h2>'
    + (o ? ofTable(o) + (o.intro ? '<h2>사무소 소개</h2><div class="of-intro">' + esc(o.intro) + '</div>' : '')
        : ofEmpty('소개'))
    + '<h2>문의</h2><div class="of-intro">서비스 이용 중 궁금한 점이나 정보 정정 요청은 <a href="/contact">고객센터</a>를 이용해 주세요.</div>'
    + '<p style="margin-top:22px"><a class="of-cta" href="/contact">문의하기</a>'
    + '<a class="of-cta sub" href="' + BASE + '/">지도 보러가기</a></p>';
  return hubHtml('아구구 소개 — 아파트 실거래가·관리비·관리사무소 정보',
    '아구구(a99.co.kr) 서비스 소개와 운영 사무소 정보입니다. 국토교통부 실거래가와 K-apt 관리비 데이터를 지도에서 제공합니다.',
    BASE + '/about', OF_CSS + body);
}
async function contactPage() {
  const o = await fetchOffice();
  const tel = o && o.tel ? String(o.tel).replace(/[^0-9+]/g, '') : '';
  // 카드: [그림, 제목, 설명, 버튼 글자, 주소]. 연락 방법이 실제로 있는 것만 넣는다 (답장 못 하는 약속은 적지 않는다)
  const cards = [
    ['pin', '단지 정보가 틀려요', '전화번호·세대수·위치가 다르거나 지도에 없는 단지를 알려주세요. 확인하고 고칩니다.', '단지 제보하기', BASE + '/#report', ''],
    ['broker', '공인중개사이신가요', '가입하고 승인을 받으면 지도에 사무소가 표시되고, 전단지·안내서 도구를 쓸 수 있습니다.', '파트너스로 가기', 'https://partner.a99.co.kr/', ' rel="nofollow"'],
  ].map(c => '<a class="ct-card" href="' + c[4] + '"' + c[5] + '><img class="ct-ico" src="/icons/' + c[0] + '.png" width="48" height="48" alt="">'
    + '<b>' + c[1] + '</b><span class="ct-d">' + c[2] + '</span><span class="ct-go">' + c[3] + ' →</span></a>').join('');
  const css = '<style>.ct-h{padding:26px 0 20px;text-align:center}.ct-h h1{font-size:26px;letter-spacing:-.6px;margin:0 0 8px}.ct-h p{margin:0;color:#5b6470;font-size:15px;line-height:1.6}'
    + '.ct-tel{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;background:#1243B8;color:#fff;border-radius:14px;padding:20px 22px;margin-bottom:14px}'
    + '.ct-tel small{display:block;font-size:13px;opacity:.85;margin-bottom:3px}.ct-tel b{font-size:18px}.ct-tel a{background:#fff;color:#1243B8;font-weight:800;font-size:17px;padding:12px 20px;border-radius:10px;white-space:nowrap}'
    + '.ct-g{display:grid;grid-template-columns:1fr 1fr;gap:12px}'
    + '.ct-card{display:flex;flex-direction:column;background:#fff;border:1px solid #e3e7eb;border-radius:14px;padding:20px 18px;color:#1a1a1a}.ct-card:hover{text-decoration:none;border-color:#1652DC}'
    + '.ct-card:focus-visible,.ct-tel a:focus-visible{outline:3px solid #1652DC;outline-offset:2px}'
    + '.ct-ico{display:block;margin-bottom:12px}'
    + '.ct-card b{font-size:16px;margin-bottom:6px}.ct-d{font-size:13.5px;line-height:1.6;color:#5b6470;flex:1}.ct-go{margin-top:14px;font-size:14px;font-weight:700;color:#1243B8}'
    + '.fq details{background:#fff;border:1px solid #e3e7eb;border-radius:10px;margin-bottom:8px}.fq summary{padding:13px 16px;font-size:14.5px;font-weight:700;cursor:pointer}.fq p{margin:0;padding:0 16px 14px;font-size:14px;line-height:1.7;color:#444}'
    + '.ask{background:#fff;border:1px solid #e3e7eb;border-radius:14px;padding:20px 18px}.ask label{display:block;font-size:13.5px;font-weight:700;margin:14px 0 5px}.ask label:first-child{margin-top:0}.ask small{font-weight:400;color:#5b6470}'
    + '.ask select,.ask textarea,.ask input[type=text]{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #9aa3ad;border-radius:9px;font:15px/1.5 inherit;font-family:inherit;background:#fff}.ask textarea{min-height:120px;resize:vertical}'
    + '.ask .ag{display:flex;gap:8px;align-items:flex-start;font-weight:400;font-size:13px;line-height:1.6}.ask .ag input{margin-top:4px}.ask button{width:100%;margin-top:16px;padding:13px;border:0;border-radius:9px;background:#1243B8;color:#fff;font:700 15px inherit;font-family:inherit;cursor:pointer}.ask button:disabled{background:#737a82}#askMsg{margin-top:12px;font-size:14px;font-weight:700}'
    + '@media(max-width:640px){.ct-g{grid-template-columns:1fr}.ct-h h1{font-size:23px}.ct-tel a{width:100%;text-align:center}}</style>';
  const faq = '<h2>자주 묻는 질문</h2><div class="fq">' + [
    ['방금 계약한 거래가 안 보여요', '실거래가는 국토교통부에 신고된 자료를 가져옵니다. 계약 후 30일 안에 신고하게 되어 있어서, 최근 거래는 늦게 나타날 수 있습니다.'],
    ['관리사무소 전화번호가 달라요', '위의 <a href="' + BASE + '/#report">단지 제보하기</a>로 단지 이름과 맞는 번호를 알려주시면 확인하고 고칩니다.'],
    ['중개사 아이디나 비밀번호를 잊었어요', '<a href="https://partner.a99.co.kr/" rel="nofollow">파트너스</a> 첫 화면의 아이디 찾기 · 비밀번호 찾기를 이용해 주세요. 휴대폰과 이메일이 모두 바뀌었다면 아래로 문의해 주세요.'],
    ['회원가입을 해야 하나요?', '아닙니다. 지도·실거래가·단지 정보는 가입 없이 볼 수 있습니다. 가입은 공인중개사만 합니다.'],
  ].map(f => '<details><summary>' + f[0] + '</summary><p>' + f[1] + '</p></details>').join('') + '</div>';
  const ask = '<h2 id="ask">문의 남기기</h2><form class="ask" onsubmit="askSend(event)">'
    + '<label for="q-kind">어떤 문의인가요?</label><select id="q-kind" required><option value="">골라주세요</option><option value="use">이용 방법</option><option value="price">실거래가·단지 정보</option><option value="partner">중개사 회원 (가입·아이디)</option><option value="ad">광고</option><option value="privacy">개인정보</option><option value="etc">기타</option></select>'
    + '<label for="q-body">내용</label><textarea id="q-body" maxlength="2000" required></textarea>'
    + '<label for="q-contact">답장 받을 연락처 <small>(선택 · 전화번호나 이메일)</small></label><input type="text" id="q-contact" maxlength="100">'
    + '<label class="ag" id="q-agbox" hidden><input type="checkbox" id="q-ag"><span>답장을 위해 연락처를 수집·이용하는 것에 동의합니다. 처리가 끝나고 1년 뒤 지웁니다. 동의하지 않으시면 연락처를 비우고 보내실 수 있지만 답장은 드릴 수 없습니다. <a href="/privacy" target="_blank" rel="noopener">자세히</a></span></label>'
    + '<button type="submit" id="q-btn">보내기</button><div id="askMsg" role="status"></div></form>'
    + '<script>(function(){var g=function(i){return document.getElementById(i)};g("q-contact").addEventListener("input",function(){g("q-agbox").hidden=!this.value.trim()});'
    + 'window.askSend=async function(e){e.preventDefault();var m=g("askMsg"),b=g("q-btn"),c=g("q-contact").value.trim();function say(ok,t){m.style.color=ok?"#1243B8":"#b91c1c";m.textContent=t}'
    + 'if(c&&!g("q-ag").checked){say(0,"연락처 이용 동의에 체크해 주세요.");return}b.disabled=true;say(1,"보내는 중…");'
    + 'try{var r=await fetch(' + JSON.stringify(SUPABASE_URL + '/rest/v1/rpc/submit_inquiry') + ',{method:"POST",headers:{apikey:' + JSON.stringify(SUPABASE_ANON) + ',"Content-Type":"application/json"},body:JSON.stringify({p:{kind:g("q-kind").value,body:g("q-body").value,contact:c,agree:!!c}})});'
    + 'var j=await r.json().catch(function(){return null});if(!r.ok)throw new Error(j&&j.message||"보내지 못했습니다. 잠시 후 다시 해주세요.");e.target.reset();g("q-agbox").hidden=true;say(1,c?"잘 받았습니다. 확인하고 연락드리겠습니다.":"잘 받았습니다. 알려주셔서 감사합니다.")}'
    + 'catch(x){say(0,/fetch/i.test(x.message)?"인터넷 연결을 확인해 주세요.":x.message)}b.disabled=false}})()</script>';
  const body = '<div class="ct-h"><h1>아구구 고객센터</h1><p>무엇을 도와드릴까요?</p></div>'
    + (tel ? '<div class="ct-tel"><div><small>운영 사무소</small><b>' + esc(o.name) + '</b></div><a href="tel:' + esc(tel) + '">' + esc(o.tel) + '</a></div>' : '')
    + '<div class="ct-g">' + cards + '</div>' + faq + ask
    + (o ? '<h2>운영 사무소 정보</h2>' + ofTable(o) : '');
  return hubHtml('고객센터 — 아구구',
    '아구구 고객센터입니다. 자주 묻는 질문, 단지 정보 정정 요청, 공인중개사 가입 안내와 문의 남기기.',
    BASE + '/contact', OF_CSS + css + body, true);
}

function regionTopPage() {
  let body = '<div class="bc"><a href="' + BASE + '/">아구구</a> › 지역별 아파트</div>'
    + '<h1>전국 지역별 아파트 관리사무소 전화번호·관리비</h1>'
    + '<div class="sub">시·도와 시·군·구를 선택해 아파트 단지 정보를 확인하세요.</div>';
  for (const sido of SIDO_MAP.keys()) {
    const chips = [...SIDO_MAP.get(sido).entries()].map(([sg, info]) =>
      '<a class="chip" href="/region/' + encodeURIComponent(sg) + '">' + esc(info.sigungu) + ' <small>' + info.count + '</small></a>').join('');
    body += '<h2>' + esc(sido) + '</h2><div class="chips">' + chips + '</div>';
  }
  return hubHtml('전국 지역별 아파트 관리사무소 전화번호·관리비 | 아구구',
    '전국 시도·시군구별 아파트 단지 관리사무소 전화번호·관리비·실거래가를 아구구에서 확인하세요.', BASE + '/region', body);
}
function regionSggPage(sgCode) {
  const info = SGG_INFO.get(sgCode);
  const pool = BY_SGG.get(sgCode) || [];
  if (!info || !pool.length) return null;
  const apts = pool.slice().sort((x, y) => (x.name || '').localeCompare(y.name || '', 'ko'));
  const items = apts.map(b =>
    '<li><a href="/apt/' + b.code + '">' + esc(b.name) + '</a><small>' + esc(b.emd || '') + (b.units ? ' · ' + b.units + '세대' : '') + '</small></li>').join('');
  const title = info.sido + ' ' + info.sigungu + ' 아파트 관리사무소(관리실) 전화번호·관리비 (' + apts.length + '개 단지) | 아구구';
  const body = '<div class="bc"><a href="' + BASE + '/">아구구</a> › <a href="/region">지역</a> › ' + esc(info.sido) + '</div>'
    + '<h1>' + esc(info.sido) + ' ' + esc(info.sigungu) + ' 아파트 관리사무소 전화번호·관리비</h1>'
    + '<div class="sub">' + esc(info.sigungu) + ' 아파트 단지 ' + apts.length + '개. 단지를 눌러 관리사무소 전화번호·관리비·실거래가를 확인하세요.</div>'
    + '<ul class="list">' + items + '</ul>';
  return hubHtml(title, esc(info.sido) + ' ' + esc(info.sigungu) + ' 아파트 단지 ' + apts.length + '개의 관리사무소 전화번호·관리비·실거래가 정보. 아구구.',
    BASE + '/region/' + encodeURIComponent(sgCode), body);
}

// ===== 랭킹 페이지 (/rank, /rank/{kind}, /rank/{kind}/{sido2}) — 2026-09-03 =====
// api/rank.js 를 따로 못 만드는 이유: Vercel 서버리스 함수 12개 한도가 이미 꽉 참.
// 그래서 aptpage.js 에 병합(관리비를 apt.js 에 합친 것과 같은 이유).
const SIDO2 = { '11':'서울','26':'부산','27':'대구','28':'인천','29':'광주','30':'대전','31':'울산',
  '36':'세종','41':'경기','43':'충북','44':'충남','46':'전남','47':'경북','48':'경남','50':'제주',
  '51':'강원','52':'전북' };

// ⚠️ chg_pct 등은 build_metrics.sql 재실행 전엔 없는 컬럼 → 400. 1회 폴백 후 기본 컬럼만 사용.
const RANK_SEL_FULL = 'kapt_code,name,dong,units,movein,rep_area_m2,price_m,py_m,jeonse_m,j_rate,gap_m,deal_cnt,chg_pct,deal_cnt_prev,price_prev_m,chg_base_ym,chg_cur_m,chg_cnt,price_avg_m,jeonse_avg_m';
const RANK_SEL_BASE = 'kapt_code,name,dong,units,movein,rep_area_m2,price_m,py_m,jeonse_m,j_rate,gap_m,deal_cnt';
// 같은 거래를 나눠 쓰는 쌍둥이 단지(분양·임대로 따로 등록된 한 단지 등)는 순위에 하나만 올린다.
//  숫자가 전부 같으면 쌍둥이로 본다. 남길 것: 임대가 아닌 쪽 → 세대수 많은 쪽.
async function dropTwins(rows, limit) {
  const key = r => r.price_m ? [r.dong, r.rep_area_m2, r.price_m, r.price_avg_m, r.deal_cnt, r.jeonse_m].join('|') : r.kapt_code;
  const g = new Map(); rows.forEach(r => { const k = key(r); if (!g.has(k)) g.set(k, []); g.get(k).push(r); });
  const twins = [...g.values()].filter(v => v.length > 1).flat().map(r => r.kapt_code);
  const sale = {};
  if (twins.length) try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/apt_map?select=code,sale&code=in.(' + twins.map(encodeURIComponent).join(',') + ')', { headers: { apikey: SUPABASE_ANON }, signal: AbortSignal.timeout(2500) });
    (await r.json()).forEach(x => { sale[x.code] = x.sale || ''; });
  } catch (e) {}
  const rent = r => /임대/.test(r.name || '') || /임대/.test(sale[r.kapt_code] || '') ? 1 : 0;
  return [...g.values()].map(v => v.length < 2 ? v[0] : v.slice().sort((a, b) => rent(a) - rent(b) || (b.units || 0) - (a.units || 0))[0]).slice(0, limit);
}
async function rankQuery(filters, order, limit) {
  const run = async (sel) => {
    const q = ['select=' + sel, 'order=' + order, 'limit=' + (limit + 20)].concat(filters).join('&');
    const r = await fetch(SUPABASE_URL + '/rest/v1/apt_metrics?' + q, {
      headers: { apikey: SUPABASE_ANON },
      signal: AbortSignal.timeout(4000)
    });
    return r;
  };
  try {
    let full = true;
    let r = await run(RANK_SEL_FULL);
    // 신규 컬럼(chg_pct 등)이 아직 없으면 이번 요청만 기본 컬럼으로. 상태를 남기지 않아야
    // SQL 실행 후 곧바로 정상 동작함(예전엔 전역에 남아 계속 '준비 중'이었음).
    if (!r.ok) { full = false; r = await run(RANK_SEL_BASE); }
    if (!r.ok) return { rows: [], full: false };
    const rows = await r.json();
    return { rows: !Array.isArray(rows) ? [] : /^(units|movein)/.test(order) ? rows.slice(0, limit) : await dropTwins(rows, limit), full };
  } catch (e) { return { rows: [], full: false }; }
}

// 퍼센트와 금액은 반드시 같은 기준(가운데 가격)이어야 한다. 마지막 거래 1건(price_m)은 따로 적는다.
const chgSub = r => wonMan(r.price_prev_m) + ' → ' + wonMan(r.chg_cur_m) + '<br>최근 거래 ' + wonMan(r.price_m);
// 전세가율·갭은 평균끼리 계산한 값 → 금액도 평균을 보여준다.
const avgSub = r => r.price_avg_m && r.jeonse_avg_m ? '평균 매매 ' + wonMan(r.price_avg_m) + ' · 전세 ' + wonMan(r.jeonse_avg_m) : '';

// 랭킹 정의. scope = 시도 2자리(''이면 전국)
// ⚠️ 건수 조건은 chg_cnt(그 평형 매매 건수)·jeonse_cnt(그 평형 전세 건수)로. deal_cnt 는 다른 평형까지 센 단지 전체라 쓰면 안 된다(2026-12-30).
const RANKS = {
  py: {
    name: '평당가', h1: s => s + ' 아파트 평당가 순위',
    lead: '최근 18개월 실거래 기준 평당가가 높은 단지입니다.',
    base: ['units=gte.300', 'chg_cnt=gte.3', 'py_m=not.is.null'],
    order: 'py_m.desc',
    val: r => wonMan(r.py_m) + ' / 평',
    sub: r => '매매 ' + wonMan(r.price_m) + ' · ' + Math.round(r.rep_area_m2) + '㎡'
  },
  jrate: {
    name: '전세가율', h1: s => s + ' 전세가율 높은 아파트',
    lead: '매매가 대비 전세가 비율이 높은 단지입니다. 전세 계약 전 보증금 회수 위험을 함께 살펴보세요.',
    base: ['units=gte.300', 'chg_cnt=gte.3', 'jeonse_cnt=gte.3', 'jeonse_avg_m=not.is.null', 'j_rate=gte.80'],
    order: 'j_rate.desc',
    val: r => r.j_rate + '%',
    sub: avgSub,
    warn: true
  },
  up: {
    name: '상승', h1: s => s + ' 아파트 실거래가 상승 순위',
    lead: '가장 많이 거래되는 평형의 매매가가 그 전 1년보다 많이 오른 단지입니다.',
    base: ['units=gte.300', 'chg_cnt=gte.3', 'deal_cnt_prev=gte.3', 'chg_pct=gt.0'],
    order: 'chg_pct.desc', needChg: true,
    val: r => '+' + r.chg_pct + '%',
    sub: chgSub
  },
  down: {
    name: '하락', h1: s => s + ' 아파트 실거래가 하락 순위',
    lead: '가장 많이 거래되는 평형의 매매가가 그 전 1년보다 많이 내린 단지입니다.',
    base: ['units=gte.300', 'chg_cnt=gte.3', 'deal_cnt_prev=gte.3', 'chg_pct=lt.0'],
    order: 'chg_pct.asc', needChg: true,
    val: r => r.chg_pct + '%',
    sub: chgSub
  },
  // ↓ 아래 둘은 세대수·입주년도(공동주택 기본정보) 기반이라 실거래 매칭 품질과 무관하다.
  //   실거래 건수를 쓰는 랭킹(거래량·거래회전율)은 형제단지 교차매칭 이슈가 정리된 뒤에 추가할 것.
  big: {
    name: '대단지', h1: s => s + ' 세대수 많은 아파트 순위',
    lead: '세대수가 많은 대단지입니다. 단지가 크면 거래가 잦고 시세가 잘 형성되는 편입니다.',
    base: ['units=not.is.null', 'units=gte.500'],
    order: 'units.desc.nullslast', noAge: true,
    basis: '공동주택 기본정보(세대수) 기준',
    note: '500세대 이상 단지를 세대수 순으로 정리했습니다. 세대수는 공동주택관리정보시스템(K-apt) 공개 자료 기준입니다. 옆에 붙은 매매가는 최근 18개월 실거래가 있는 경우에만 표시됩니다.',
    val: r => Number(r.units).toLocaleString('ko-KR') + '세대',
    sub: r => (r.movein ? r.movein + '년 입주' : '') + (r.price_m ? ' · 매매 ' + wonMan(r.price_m) : '')
  },
  newest: {
    name: '신축', h1: s => s + ' 최근 입주 아파트',
    lead: '입주가 가장 최근인 단지입니다. 신축은 거래 표본이 적어 시세가 아직 덜 다져졌을 수 있습니다.',
    // Cloudflare 는 서버가 켜질 때 날짜를 1970년으로 준다 → 올해는 요청이 올 때 계산해야 함(get)
    get base() { return ['movein=not.is.null', 'movein=gte.2015', 'movein=lte.' + (new Date().getFullYear() + 1), 'units=gte.300']; },
    order: 'movein.desc.nullslast', noAge: true,
    basis: '입주(준공) 연도 기준',
    note: '300세대 이상 · 2015년 이후 입주 단지를 입주가 최근인 순으로 정리했습니다. 신축은 실거래 표본이 적어 시세가 아직 덜 다져졌을 수 있으니, 몇 건이 거래됐는지 함께 보세요.',
    val: r => r.movein + '년',
    sub: r => Number(r.units || 0).toLocaleString('ko-KR') + '세대'
        + (r.price_m ? ' · 매매 ' + wonMan(r.price_m) : ' · 실거래 준비중')
  }
};
// 갭은 가격대별 3구간이라 별도 취급
const GAP_BANDS = [
  { key: 'a', label: '매매 3억 이하', f: ['price_avg_m=lt.30000'] },
  { key: 'b', label: '매매 3~6억',   f: ['price_avg_m=gte.30000', 'price_avg_m=lt.60000'] },
  { key: 'c', label: '매매 6억 이상', f: ['price_avg_m=gte.60000'] }
];

// 순위 배지 — 1~3위 금·은·동, 4~5위 초록, 6~10위 연한 왕관, 11위부터 숫자만
// 집계 기준일 — 언제 기준인지 한눈에
function asOf(withPrev, basis) {
  const d = new Date();
  const ds = d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  return '<div class="asof"><img src="/icons/calendar.png" width="18" height="18" alt="">' + ds + ' 집계 · ' + (basis || '최근 18개월 실거래 기준')
    + (withPrev ? ' · 직전 1년 구간과 비교' : '') + '</div>';
}
const CROWN = '<svg viewBox="0 0 24 24"><path d="M3 8.5l4.2 3.1L12 4.6l4.8 7 4.2-3.1-1.7 9.9H4.7z"/></svg>';
function rankBadge(i) {
  const n = i + 1;
  const cls = n === 1 ? 'rk-b1' : n === 2 ? 'rk-b2' : n === 3 ? 'rk-b3'
            : n <= 5 ? 'rk-b45' : n <= 10 ? 'rk-b10' : 'rk-bn';
  return '<span class="rk-b ' + cls + '">' + (n <= 10 ? CROWN : '') + '<b>' + n + '</b></span>';
}
function rankRows(rows, cfg) {
  if (!rows.length) return '<div class="rk-empty">조건에 맞는 단지가 아직 없습니다.</div>';
  return '<ol class="rk">' + rows.map((r, i) => {
    const sgg = SGG_INFO.get(String(r.dong || '').slice(0, 5));
    // ⚠️ '충청남도'.slice(0,2) = '충청' → 충남/충북, 전남/전북, 경남/경북이 구분이 안 된다.
    //    시도 2자리 코드(SIDO2)로 줄임말을 얻어야 정확하다.
    const loc = sgg ? ((SIDO2[String(r.dong || '').slice(0, 2)] || sgg.sido.slice(0, 2)) + ' ' + sgg.sigungu) : '';
    const py = r.rep_area_m2 ? Math.round(r.rep_area_m2 / 0.75 / 3.3058 * 10) / 10 + '평형' : '';
    const risk = (cfg.warn && r.j_rate >= 95) ? '<span class="rk-risk">보증금 주의</span>' : '';
    return '<li class="' + (i < 3 ? 'top3' : '') + '">' + rankBadge(i)
      + '<a href="/apt/' + r.kapt_code + '"><span class="rk-nm">' + esc(r.name || '') + risk + '</span>'
      + '<span class="rk-loc">' + esc(loc) + (r.units ? ' · ' + Number(r.units).toLocaleString() + '세대' : '')
      + (r.movein ? ' · ' + r.movein + '년' : '') + (py ? ' · ' + py : '') + '</span></a>'
      + '<span class="rk-v"><b>' + cfg.val(r) + '</b><small>' + cfg.sub(r) + '</small></span></li>';
  }).join('') + '</ol>';
}

// 준공 몇 년 지난 단지만 볼지 — 방문자가 직접 고름.
// 신축은 입주 직후 급매가 기준가가 되어 변동률이 부풀려지므로 기본값 3년.
const AGE_OPTS = [['all', '전체'], ['2', '2년 이상'], ['3', '3년 이상'], ['5', '5년 이상'], ['10', '10년 이상']];
function ageNav(kind, scope, age) {
  const suf = scope ? '/' + scope : '';
  return '<div class="agebar"><span class="agebar-l">준공</span>'
    + AGE_OPTS.map(([v, n]) =>
        '<a class="chip sm' + (v === age ? ' on' : '') + '" href="/rank/' + kind + suf
        + '?age=' + v + '">' + n + '</a>').join('')
    + '</div>';
}
// 준공년차 버튼 — 페이지를 새로 넘어가지 않고 목록만 갈아끼움.
// 서버가 만든 HTML을 그대로 받아 바꿔 넣으므로 렌더 로직 중복이 없고,
// 자바스크립트가 꺼져 있어도 링크로 동작함(검색엔진도 그대로 읽음).
const RANK_JS = '<script>(function(){'
  + 'document.addEventListener("click", function(e){'
  + '  var a = e.target && e.target.closest ? e.target.closest("#rkall a") : null;'
  + '  if(!a) return;'
  + '  var h = a.getAttribute("href") || "";'
  + '  if(h.indexOf("/rank") !== 0) return;'          // 단지·지역별 링크는 그대로 이동
  + '  if(a.classList.contains("on")) { e.preventDefault(); return; }'
  + '  e.preventDefault();'
  + '  var all = document.getElementById("rkall");'
  + '  if(all) all.classList.add("rk-load");'
  + '  fetch(a.href).then(function(r){ return r.text(); }).then(function(t){'
  + '    var d = new DOMParser().parseFromString(t, "text/html");'
  + '    var nn = d.getElementById("rkall");'
  + '    if(nn && all){ all.innerHTML = nn.innerHTML; all.classList.remove("rk-load"); }'
  + '    var nb = d.querySelector(".bc"), ob = document.querySelector(".bc");'
  + '    if(nb && ob) ob.replaceWith(nb);'
  + '    if(d.title) document.title = d.title;'
  + '    history.pushState({}, "", a.href);'
  + '    window.scrollTo({ top: 0, behavior: "smooth" });'
  + '  }).catch(function(){ location.href = a.href; });'
  + '});'
  + 'window.addEventListener("popstate", function(){ location.reload(); });'
  + '})();<\/script>';

function hubNav(kind, scope) {
  const items = [
    ['py', '평당가'], ['gap', '갭투자'], ['jrate', '전세가율'],
    ['up', '최고상승'], ['down', '최근하락'],
    ['big', '대단지'], ['newest', '신축']
  ];
  const suf = scope ? '/' + scope : '';
  const icons = items.map(([k, t]) =>
      '<a class="' + (k === kind ? 'on' : '') + '" href="/rank/' + k + suf + '">'
      + '<img class="hub-ic" src="/icons/' + (k === 'newest' ? 'new' : k) + '.png" width="42" height="42" alt="">'
      + '<span class="hub-t">' + t + '</span></a>').join('')
    + '<a href="/region"><img class="hub-ic" src="/icons/region.png" width="42" height="42" alt="">'
    + '<span class="hub-t">지역별</span></a>';
  const areas = '<a class="chip' + (!scope ? ' on' : '') + '" href="/rank/' + kind + '">전국</a>'
    + Object.keys(SIDO2).map(c =>
        '<a class="chip' + (c === scope ? ' on' : '') + '" href="/rank/' + kind + '/' + c + '">'
        + SIDO2[c] + '</a>').join('');
  return '<div class="hub">' + icons + '</div>'
    + '<div class="areabar"><span class="agebar-l">지역</span><div class="chips">' + areas + '</div></div>';
}

const RANK_CSS = '<style>'
  + '.rk{list-style:none;padding:0;margin:0 0 6px;counter-reset:rk}'
  + '.rk li{counter-increment:rk;display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #eee;border-top:none;padding:11px 13px}'
  + '.rk li:first-child{border-top:1px solid #eee;border-radius:10px 10px 0 0}.rk li:last-child{border-radius:0 0 10px 10px}'
  + '.rk li.top3{background:linear-gradient(90deg,#fbfdfc,#fff)}'
  + '.rk-b{flex:none;width:30px;height:34px;border-radius:9px;display:flex;flex-direction:column;'
  + 'align-items:center;justify-content:center;background:#f1f3f5;color:#8a929c;font-size:12.5px;font-weight:800}'
  + '.rk-b svg{width:12px;height:12px;margin-bottom:-1px;fill:currentColor}'
  + '.rk-b b{font-weight:800;line-height:1}'
  + '.rk-b1{background:linear-gradient(150deg,#f7cd55,#dd9812);color:#fff;box-shadow:0 2px 7px rgba(221,152,18,.38)}'
  + '.rk-b2{background:linear-gradient(150deg,#d3dae1,#a3aeb9);color:#fff;box-shadow:0 2px 6px rgba(163,174,185,.34)}'
  + '.rk-b3{background:linear-gradient(150deg,#e0aa80,#b87f4f);color:#fff;box-shadow:0 2px 6px rgba(184,127,79,.32)}'
  + '.rk-b45{background:#1652DC;color:#fff}'
  + '.rk-b10{background:#eef4f1;color:#1652DC;border:1px solid #d3e5db}'
  + '.rk-bn{font-size:12px}'
  + '.asof{display:inline-flex;align-items:center;gap:6px;background:#F1F5FE;border:1px solid #D6E2FB;'
  + 'border-radius:20px;padding:5px 12px;font-size:12px;color:#1243B8;font-weight:600;margin:0 0 13px}'
  + '.rk-load{opacity:.45;transition:opacity .15s}'
  + '#rkall{transition:opacity .15s}'
  + '.rk li a{flex:1;min-width:0;display:block}.rk-nm{display:block;font-size:14px;font-weight:600;color:#1a1a1a;line-height:1.35}'
  + '.rk-loc{display:block;font-size:11.5px;color:#999;margin-top:1px}'
  + '.rk-v{flex:none;text-align:right}.rk-v b{display:block;font-size:14.5px;font-weight:700}'
  + '.rk-v small{display:block;font-size:11px;color:#999;margin-top:1px}'
  + '.rk-risk{display:inline-block;background:#fdecea;color:#c0392f;font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:20px;margin-left:5px}'
  + '.rk-empty{background:#fff;border:1px solid #eee;border-radius:10px;padding:22px;text-align:center;color:#999;font-size:13px}'
  + '.chip.on{background:#1652DC;color:#fff;border-color:#1652DC}'
  + '.rk-note{font-size:12px;color:#999;margin:10px 0 0;line-height:1.6}'
  + '.rksep{height:1px;background:#e9ecef;margin:14px 0 15px}'
  + '.areabar{display:flex;align-items:flex-start;gap:6px;margin-top:12px}'
  + '.areabar .chips{gap:5px}'
  + '.areabar .agebar-l{margin-top:6px}'
  + '.hub a.on{background:#E1EAFD;box-shadow:inset 0 0 0 2px #1652DC}'
  + '.hub a.on .hub-t{color:#1652DC;font-weight:800}'
  + '.agebar{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:0 0 12px}'
  + '.agebar-l{font-size:12px;color:#888;margin-right:3px;font-weight:600;white-space:nowrap;flex:none}'
  + '.chip.sm{padding:5px 11px;font-size:12px}'
  + '</style>';

async function rankPage(kind, scope, age) {
  const sName = scope ? (SIDO2[scope] || '') : '전국';
  if (scope && !SIDO2[scope]) return null;
  const areaF = scope ? ['dong=like.' + scope + '*'] : [];
  const ym = new Date(); const stamp = ym.getFullYear() + '년 ' + (ym.getMonth() + 1) + '월';

  let body = '<div class="bc"><a href="' + BASE + '/">아구구</a> › <a href="/rank">아파트 랭킹</a>'
    + (scope ? ' › ' + esc(sName) : '') + '</div>'
    + '<div id="rkall">' + hubNav(kind, scope) + '<div class="rksep"></div>';

  if (kind === 'gap') {
    body += '<h1>' + esc(sName) + ' 매매·전세 갭 작은 아파트</h1>'
      + '<div class="sub">전세가율 85% 이하인 단지만 담았습니다. 가격대별로 나눠 보세요.</div>'
      + asOf(false);
    for (const b of GAP_BANDS) {
      const { rows } = await rankQuery(
        ['units=gte.300', 'chg_cnt=gte.3', 'jeonse_cnt=gte.3', 'gap_m=gt.0', 'j_rate=lte.85', 'j_rate=gte.40'].concat(b.f, areaF),
        'gap_m.asc', 20);
      body += '<h2>' + b.label + '</h2>' + rankRows(rows, {
        val: r => '갭 ' + wonMan(r.gap_m),
        sub: r => avgSub(r) + '<br>전세가율 ' + r.j_rate + '%'
      });
    }
    body += '<p class="rk-note">※ 갭이 지나치게 작은 단지는 전세가가 매매가에 근접했다는 뜻이기도 합니다. '
      + '전세가율 85%를 넘는 단지는 이 목록에서 제외했고, <a href="/rank/jrate' + (scope ? '/' + scope : '') + '">전세가율 높은 아파트</a>에서 따로 확인하실 수 있습니다. '
      + '실제 계약 전에는 등기부·보증보험 가입 가능 여부를 반드시 확인하세요.</p>';
  } else {
    const cfg = RANKS[kind];
    if (!cfg) return null;
    // 변동률(상승·하락)만 준공년차 필터 적용. 평당가·전세가율엔 불필요.
    const useAge = !!cfg.needChg;
    // 주소에 age가 없으면 기본 3년. 'all'을 골라야 제한 없음.
    const ageSel = useAge ? (AGE_OPTS.some(o => o[0] === age) ? age : '3') : '';
    const ageF = (ageSel && ageSel !== 'all')
      ? ['movein=lte.' + (new Date().getFullYear() - parseInt(ageSel, 10)), 'movein=not.is.null'] : [];
    const { rows, full } = await rankQuery(cfg.base.concat(areaF, ageF), cfg.order, 30);
    if (cfg.needChg && !full) {
      body += '<h1>' + esc(cfg.h1(sName)) + '</h1><div class="sub">' + stamp + ' 기준</div>'
        + '<div class="rk-empty">변동률 데이터를 준비 중입니다.<br>잠시 후 다시 확인해 주세요.</div>';
    } else {
      body += '<h1>' + esc(cfg.h1(sName)) + '</h1>'
        + '<div class="sub">' + esc(cfg.lead) + '</div>'
        + asOf(cfg.needChg, cfg.basis)
        + (useAge ? ageNav(kind, scope, ageSel) : '')
        + rankRows(rows, cfg)
        + (cfg.note
          ? '<p class="rk-note">※ ' + cfg.note + '</p>'
          : '<p class="rk-note">※ 300세대 이상 · 최근 18개월 동안 같은 평형이 3건 이상 거래된 단지만 집계했습니다. '
        + (cfg.warn ? '전세도 같은 평형 3건 이상일 때만 넣고, 평균 매매가와 평균 전세가를 비교합니다. ' : '')
        + (cfg.needChg ? '같은 평형끼리 비교하고, 앞뒤 기간에 각각 3건 이상 거래된 단지만 담았습니다. '
            + '금액은 그 기간 거래를 값 순서로 세웠을 때 한가운데 가격이라, 유난히 싸거나 비싼 한 건에 흔들리지 않습니다. '
            + (ageSel && ageSel !== 'all'
                ? '준공 ' + ageSel + '년이 지난 단지만 보고 있습니다 — 신축은 입주 직후 급매가 기준가가 되어 상승률이 부풀려지기 쉽습니다. 위에서 범위를 바꿀 수 있습니다. '
                : '준공 연차 제한 없이 전체를 보고 있어, 신축의 상승률이 과장돼 보일 수 있습니다. ') : '')
        + '국토교통부 공개 실거래가 기준이며 실제와 차이가 있을 수 있습니다.</p>');
    }
  }

  body += '</div>' + RANK_CSS + RANK_HUB_CSS + RANK_JS;
  const kindName = kind === 'gap' ? '갭 작은' : RANKS[kind].name;
  const title = sName + ' 아파트 ' + kindName + ' 순위 | 아구구';
  return hubHtml(title,
    sName + ' 아파트 ' + kindName + ' 순위를 국토교통부 실거래가 기준으로 정리했습니다. ' + stamp + ' 기준.',
    BASE + '/rank/' + kind + (scope ? '/' + scope : ''), body);
}

const RANK_HUB_CSS = '<style>'
  // 아실 '부동산 스터디'식 — 작은 아이콘을 한 줄에 촘촘히
  + '.hub{display:grid;grid-template-columns:repeat(4,1fr);gap:2px;margin:2px 0 10px}'
  + '@media(max-width:560px){.hub{grid-template-columns:repeat(4,1fr)}}'
  + '@media(max-width:360px){.hub{grid-template-columns:repeat(3,1fr)}}'
  + '.hub a{display:flex;flex-direction:column;align-items:center;gap:7px;padding:11px 3px;'
  + 'border-radius:9px;text-decoration:none!important;transition:background .12s}'
  + '.hub a:hover{background:#E8EFFD}'
  + '.hub-ic{display:block}'
  + '.hub-t{font-size:12.5px;font-weight:700;color:#374151;text-align:center;line-height:1.25;word-break:keep-all}'
  + '.chip.on{background:#1652DC;color:#fff;border-color:#1652DC}'
  + '</style>';

function rankIndexPage(scope) {
  const code = (scope && SIDO2[scope]) ? scope : '';
  const sName = code ? SIDO2[code] : '전국';
  const suf = code ? '/' + code : '';
  const items = [
    ['py', '평당가'], ['gap', '갭투자'], ['jrate', '전세가율'],
    ['up', '최고상승'], ['down', '최근하락'],
    ['big', '대단지'], ['newest', '신축']
  ];
  let body = '<div class="bc"><a href="' + BASE + '/">아구구</a> › 아파트 랭킹'
    + (code ? ' › ' + esc(sName) : '') + '</div>'
    + '<h1>' + esc(sName) + ' 아파트 랭킹</h1>'
    + '<div class="sub">국토교통부 공개 실거래가를 단지별로 집계해 순위로 정리했습니다. 보고 싶은 순위를 눌러보세요.</div>'
    + '<div class="hub">'
    + items.map(([k, t]) =>
        '<a href="/rank/' + k + suf + '"><img class="hub-ic" src="/icons/' + (k === 'newest' ? 'new' : k) + '.png" width="42" height="42" alt="">'
        + '<span class="hub-t">' + t + '</span></a>').join('')
    + '<a href="/region"><img class="hub-ic" src="/icons/region.png" width="42" height="42" alt="">'
    + '<span class="hub-t">지역별</span></a>'
    + '</div>'
    + '<h2>지역 바꾸기</h2><div class="chips">'
    + '<a class="chip' + (code ? '' : ' on') + '" href="/rank">전국</a>'
    + Object.keys(SIDO2).map(c =>
        '<a class="chip' + (c === code ? ' on' : '') + '" href="/rank/all/' + c + '">' + SIDO2[c] + '</a>').join('')
    + '</div>' + RANK_HUB_CSS;
  return hubHtml(
    sName + ' 아파트 랭킹 — 평당가·갭·전세가율·상승률 | 아구구',
    sName + ' 아파트를 평당가·매매전세갭·전세가율·실거래가 변동률로 정리한 순위. 국토교통부 실거래가 기준.',
    BASE + '/rank', body);   // canonical은 항상 /rank — 지역별 허브는 중복 색인 방지
}

// =============================================================
//  동적 단지 사이트맵  (/apt-sitemap.xml)
//  ⚠️ 왜 정적 파일에서 바꿨나 — 2026-10 구글 색인 진단 결과
//     1) 옛 apt/sitemap.xml 은 21,718개를 lastmod 2026-07-23 으로 못박아 둔 채
//        3개월간 한 번도 안 바뀌었다. 구글은 "변한 게 없다"고 보고 재크롤링을 끊었다.
//        (크롤링 요청 하루 1,150회 → 8/3 이후 20~50회)
//     2) 시세(실거래) 없는 2,780개까지 들이밀어 사이트 전체 평가를 깎고 있었다.
//     2026-12-31: 2)는 네이버 방문까지 줄여서 되돌림 → 전화번호나 시세가 있는 단지 전부.
// =============================================================
async function aptSitemapXml() {
  const today = new Date().toISOString().slice(0, 10);
  let codes = null;
  try {
    const PAGE = 1000, WAVE = 5, MAXPAGE = 30;
    const got = [];
    let done = false;
    for (let w = 0; w < MAXPAGE / WAVE && !done; w++) {
      const reqs = [];
      for (let i = 0; i < WAVE; i++) {
        const off = (w * WAVE + i) * PAGE;
        reqs.push(fetch(SUPABASE_URL + '/rest/v1/apt_metrics?select=kapt_code&price_m=not.is.null&order=kapt_code&limit=' + PAGE + '&offset=' + off,
          { headers: { apikey: SUPABASE_ANON }, signal: AbortSignal.timeout(6000) })
          .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }));
      }
      const pages = await Promise.all(reqs);
      for (const pg of pages) {
        if (!Array.isArray(pg)) { done = true; continue; }     // 실패한 페이지가 있으면 더 돌지 않는다
        for (const row of pg) if (row && row.kapt_code) got.push(row.kapt_code);
        if (pg.length < PAGE) done = true;                      // 마지막 페이지
      }
    }
    // ⚠️ 한 건도 못 받아왔을 때 '빈 사이트맵'을 내보내면 구글이 전 페이지를 내려버린다.
    //    충분히 받아온 경우에만 필터링된 목록을 쓴다.
    //    시세가 없어도 관리사무소 전화번호가 있으면 넣는다 — 손님 대부분이 전화번호를 찾는다(2026-12-31).
    if (got.length > 5000) { const priced = new Set(got); codes = [...BY_CODE.keys()].filter(c => priced.has(c) || (INFO[c] || {}).tel); }
  } catch (e) { codes = null; }
  if (!codes) codes = Array.from(BY_CODE.keys());               // 폴백: 예전처럼 전부 내보낸다
  const seen = new Set(); const urls = [];
  for (const c of codes) {
    if (!BY_CODE.has(c) || seen.has(c)) continue;               // 실제 존재하는 단지만 (404 방지)
    seen.add(c);
    urls.push('  <url><loc>' + BASE + '/apt/' + c + '</loc><lastmod>' + today + '</lastmod><changefreq>weekly</changefreq></url>');
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>\n';
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // ===== 동적 단지 사이트맵 =====
  if (req.query && req.query.sitemap === 'apt') {
    const xml = await aptSitemapXml();
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    res.statusCode = 200; res.end(xml); return;
  }
  // ===== 랭킹 라우팅 (/rank, /rank/{kind}, /rank/{kind}/{시도2자리}) =====
  const rank = (req.query && req.query.rank) || '';
  if (rank) {
    const scope = (req.query && req.query.scope) || '';
    // /rank, /rank/all/{시도} 도 메뉴만 있는 화면이 아니라 바로 평당가 순위를 보여준다.
    const kind = (rank === 'index' || rank === 'all') ? 'py' : rank;
    const html = await rankPage(kind, scope, (req.query && req.query.age) || '');
    if (html) {
      res.setHeader('Cache-Control', 'public, max-age=1800, s-maxage=43200, stale-while-revalidate=604800');
      res.statusCode = 200; res.end(html); return;
    }
    res.statusCode = 404;
    res.end('<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>순위를 찾을 수 없습니다 | 아구구</title></head><body style="font-family:sans-serif;text-align:center;padding:60px"><h1>순위를 찾을 수 없습니다</h1><p><a href="/rank">아파트 랭킹</a> · <a href="https://a99.co.kr">아구구 홈</a></p></body></html>');
    return;
  }
  // ===== 소개 / 문의 (관리자가 등록한 사무소 정보를 서버렌더) =====
  const info = (req.query && req.query.info) || '';
  if (info === 'about' || info === 'contact') {
    const html = info === 'about' ? await aboutPage() : await contactPage();
    // 사무소 정보를 바꾸면 바로 반영되도록 캐시를 짧게 잡는다
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600');
    res.statusCode = 200; res.end(html); return;
  }
  const region = (req.query && req.query.region) || '';
  if (region) {
    const html = (region === 'all' || region === 'index') ? regionTopPage() : regionSggPage(region);
    if (html) {
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
      res.statusCode = 200; res.end(html); return;
    }
    res.statusCode = 404;
    res.end('<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>지역을 찾을 수 없습니다 | 아구구</title></head><body style="font-family:sans-serif;text-align:center;padding:60px"><h1>지역을 찾을 수 없습니다</h1><p><a href="/region">지역별 아파트</a> · <a href="https://a99.co.kr">아구구 홈</a></p></body></html>');
    return;
  }
  const code = (req.query && req.query.code) || '';
  const a = BY_CODE.get(code);
  if (!a) {
    res.statusCode = 404;
    res.end('<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>단지를 찾을 수 없습니다 | 아구구</title></head><body style="font-family:sans-serif;text-align:center;padding:60px"><h1>단지를 찾을 수 없습니다</h1><p><a href="https://a99.co.kr">아구구 홈으로</a></p></body></html>');
    return;
  }
  const [metrics, deals, near] = await Promise.all([fetchMetrics(code), fetchDeals(code), fetchNear(a)]);
  // 조회가 하나라도 실패한 화면은 5분만 저장한다 (빠진 화면이 하루 종일 나가지 않게)
  res.setHeader('Cache-Control', metrics === false || deals === false || near === false ? 'public, max-age=60, s-maxage=300' : 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
  res.statusCode = 200;
  res.end(page(a, metrics, deals, near));
};
