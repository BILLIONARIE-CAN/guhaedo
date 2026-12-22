/**
 * fetch_buildings.js — 아구구 3D용 단지 건물 데이터 만들기
 *
 * 1순위: 브이월드 '도로명주소 건물'(LT_C_SPBD) — 모양 + 동 이름 + 지상층수, 새 단지도 빨리 들어옴
 * 2순위: 브이월드 GIS건물통합정보(WFS) + 건축HUB 표제부 — 도로명주소 건물이 없을 때만
 *
 * 준비 (Node 18 이상, 설치할 패키지 없음)
 *   아래 MY_VWORLD_KEY = '
79A897D8-B433-4138-A72F-AB16ECE0CC39' 따옴표 안에 브이월드 키만 붙여넣고 저장.
 *
 * 실행
 *   node fetch_buildings.js --name 힐스테이트자이아산센텀 --lat 36.7780 --lon 127.0965
 *   옵션: --r 450 (주변 반경 m) · --hub 공공데이터포털키 (2순위 데이터 쓸 때만)
 *
 * 결과: apt3d_out/<단지명>.json
 */
const fs = require('fs');
const path = require('path');

// ========== 키 넣는 곳 (따옴표 '' 안에만 붙여넣기) ==========
const MY_HUB_KEY = '';      // 비워두면 fill_meta.js 키를 씀
const MY_VWORLD_KEY = '79A897D8-B433-4138-A72F-AB16ECE0CC39';
// ===========================================================

// ---------- 설정 ----------
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const NAME = arg('name');
const LAT = parseFloat(arg('lat'));
const LON = parseFloat(arg('lon'));
const R = parseFloat(arg('r', '450'));
const VKEY = arg('key') || process.env.VWORLD_KEY || MY_VWORLD_KEY.trim();
const VDOMAIN = arg('domain') || process.env.VWORLD_DOMAIN || 'a99.co.kr';
// 공공데이터포털 키: 비어 있으면 fill_meta.js에 있는 키를 그대로 씀
const HUB_KEY = arg('hub') || process.env.HUB_KEY || MY_HUB_KEY.trim() || (() => {
  try { const m = fs.readFileSync(path.join(__dirname, 'fill_meta.js'), 'utf8').match(/API_KEY\s*=\s*encodeURIComponent\(\s*['"]([^'"]+)['"]/); return m ? m[1] : ''; } catch { return ''; }
})();
// 결과 폴더: 스크립트가 apt3d_out 안에 있으면 그 폴더, 아니면 옆에 apt3d_out
const OUT_DIR = path.basename(__dirname) === 'apt3d_out' ? __dirname : path.join(process.cwd(), 'apt3d_out');
const FLOOR_H = 2.9;

if (!NAME || !isFinite(LAT) || !isFinite(LON)) { console.log('사용법: node fetch_buildings.js --key 브이월드키 --name 단지명 --lat 위도 --lon 경도 [--r 450]'); process.exit(1); }
if (!VKEY) { console.log("파일 위쪽 MY_VWORLD_KEY = '' 따옴표 안에 브이월드 키를 넣어줘."); process.exit(1); }

const KX = Math.cos(LAT * Math.PI / 180) * 111320, KY = 110574;
const toXY = ([lon, lat]) => [Math.round((lon - LON) * KX * 10) / 10, Math.round((lat - LAT) * KY * 10) / 10];
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1) 브이월드 WFS: 건물 모양 ----------
async function wfs(xmin, ymin, xmax, ymax, depth = 0) {
  const q = new URLSearchParams({
    key: VKEY, domain: VDOMAIN, typename: 'dt_d010',
    // EPSG:4326은 (ymin,xmin,ymax,xmax) 순서
    bbox: [ymin, xmin, ymax, xmax].map(v => v.toFixed(7)).join(',') + ',EPSG:4326',
    maxFeatures: '1000', resultType: 'results', srsName: 'EPSG:4326', output: 'application/json',
  });
  const res = await fetch('https://api.vworld.kr/ned/wfs/getBldgisSpceWFS?' + q);
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('브이월드 응답이 JSON이 아님: ' + text.slice(0, 300)); }
  const feats = j.features || [];
  // 1000개 꽉 차면 4등분해서 다시
  if (feats.length >= 1000 && depth < 4) {
    const mx = (xmin + xmax) / 2, my = (ymin + ymax) / 2, out = [];
    for (const [a, b, c, d] of [[xmin, ymin, mx, my], [mx, ymin, xmax, my], [xmin, my, mx, ymax], [mx, my, xmax, ymax]]) {
      out.push(...await wfs(a, b, c, d, depth + 1)); await sleep(200);
    }
    return out;
  }
  return feats;
}

// 용도코드: 02xxx 공동주택, 14202 오피스텔
const isHome = p => /^02/.test(p.buld_prpos_code || '') || p.buld_prpos_code === '14202';

function rings(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates[0]];
  if (geom.type === 'MultiPolygon') return geom.coordinates.map(p => p[0]);
  return [];
}

// ---------- 2) 건축HUB 표제부: 동 이름·지상층수 ----------
async function titles(pnu) {
  if (!HUB_KEY) return [];
  const q = new URLSearchParams({
    serviceKey: HUB_KEY, sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10),
    platGbCd: pnu[10] === '2' ? '1' : '0', bun: pnu.slice(11, 15), ji: pnu.slice(15, 19),
    numOfRows: '300', pageNo: '1', _type: 'json',
  });
  const res = await fetch('https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?' + q);
  const t = await res.text();
  try {
    const items = JSON.parse(t).response?.body?.items?.item;
    return items ? (Array.isArray(items) ? items : [items]) : [];
  } catch { console.log('  표제부 응답 확인 필요:', t.slice(0, 200)); return []; }
}


// ---------- 1순위) 도로명주소 건물 LT_C_SPBD ----------
async function spbd(xmin, ymin, xmax, ymax) {
  const all = [];
  for (let page = 1; page <= 20; page++) {
    const q = new URLSearchParams({
      service: 'data', request: 'GetFeature', data: 'LT_C_SPBD', key: VKEY, domain: VDOMAIN,
      geomFilter: `BOX(${xmin.toFixed(7)},${ymin.toFixed(7)},${xmax.toFixed(7)},${ymax.toFixed(7)})`,
      size: '1000', page: String(page), format: 'json', crs: 'EPSG:4326',
    });
    const res = await fetch('https://api.vworld.kr/req/data?' + q);
    const t = await res.text();
    let j; try { j = JSON.parse(t).response; } catch { throw new Error('도로명주소 건물 응답 확인 필요: ' + t.slice(0, 300)); }
    if (j.status === 'NOT_FOUND') break;
    if (j.status !== 'OK') throw new Error('도로명주소 건물 오류: ' + JSON.stringify(j.error || j).slice(0, 300));
    all.push(...(j.result?.featureCollection?.features || []));
    if (page >= +(j.page?.total || 1)) break;
    await sleep(200);
  }
  return all;
}
const isDong = dc => /^\d{2,4}동?$/.test((dc || '').trim());
const isAptName = n => /아파트|오피스텔|APT/i.test(n || '');
const digits = s => String(s || '').replace(/\D/g, '');
const norm = s => (s || '').replace(/\s|아파트|APT|apt/g, '');

async function fromSpbd() {
  const dLat = R / KY, dLon = R / KX;
  const feats = await spbd(LON - dLon, LAT - dLat, LON + dLon, LAT + dLat);
  // 확인용: 받은 건물 전체 목록 저장
  try {
    const dump = feats.map(f => { const p = f.properties || {}, r = rings(f.geometry)[0] || []; let x = 0, y = 0; r.forEach(q => { const [a, b] = toXY(q); x += a / r.length; y += b / r.length; });
      return { nm: p.buld_nm || '', dc: p.buld_nm_dc || '', fl: p.gro_flo_co, rd: (p.rd_nm || '') + ' ' + (p.buld_no || ''), x: Math.round(x), y: Math.round(y) }; });
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, '_전체_' + NAME.replace(/[\\/:*?"<>|]/g, '_') + '.json'), JSON.stringify(dump, null, 1));
  } catch (e) { console.log('  전체 목록 저장 실패: ' + e.message); }

  // 도로명 주소(본번)로 단지 묶기 — 신축은 단지명·층수가 비어 있어서 주소로 묶음
  const groups = {};
  for (const f of feats) {
    const p = f.properties || {};
    if (!isDong(p.buld_nm_dc) && !isAptName(p.buld_nm)) continue;
    const k = (p.rd_nm || '') + ' ' + String(p.buld_no || '').split('-')[0];
    (groups[k] = groups[k] || []).push(f);
  }
  const cpx = Object.entries(groups).filter(([, fs]) => fs.length >= 2).map(([addr, fs]) => {
    const nc = {}; fs.forEach(f => { const n = f.properties.buld_nm; if (n) nc[n] = (nc[n] || 0) + 1; });
    const name = (Object.entries(nc).sort((a, b) => b[1] - a[1])[0] || [''])[0];
    let cx = 0, cy = 0, n = 0; fs.forEach(f => (rings(f.geometry)[0] || []).forEach(q => { const [a, b] = toXY(q); cx += a; cy += b; n++; }));
    return { addr, name, fs, c: [cx / n, cy / n], pnu: String(fs[0].properties.bd_mgt_sn || '').slice(0, 19) };
  });
  console.log(`  도로명주소 건물 ${feats.length}개 → 단지 ${cpx.length}개`);
  if (!cpx.length) return null;
  console.log('  찾은 단지: ' + cpx.map(c => `${c.name || '(이름없음)'}[${c.addr}](${c.fs.length})`).join(', '));

  // 대상 단지: 이름이 겹치면 그 단지, 아니면 중심에서 가장 가까운 단지
  const key = norm(NAME);
  let target = cpx.find(c => norm(c.name) && (norm(c.name).includes(key) || key.includes(norm(c.name))));
  if (!target) target = cpx.reduce((m, c) => Math.hypot(...c.c) < Math.hypot(...m.c) ? c : m);
  console.log(`  대상 단지: ${target.name || '(이름없음)'} [${target.addr}]`);

  // 층수가 비어 있으면(0~2) 건축물대장 표제부로 채우기
  for (const c of cpx) {
    if (!c.fs.some(f => (+f.properties.gro_flo_co || 0) < 3)) continue;
    if (!HUB_KEY) { c.note = 'HUB키 없음'; continue; }
    try {
      const tl = await titles(c.pnu);
      c.tmap = {}; tl.forEach(t => { const d = digits(t.dongNm); if (d) c.tmap[d] = +t.grndFlrCnt || 0; });
      c.note = `표제부 ${Object.keys(c.tmap).length}개 동`;
    } catch (e) { c.note = '표제부 실패: ' + e.message; }
    await sleep(150);
  }

  const buildings = [];
  for (const c of cpx) {
    for (const f of c.fs) {
      const p = f.properties, dong = digits(p.buld_nm_dc), g = +p.gro_flo_co || 0;
      let floors = g >= 3 ? g : 0, from = g >= 3 ? '도로명주소' : '';
      if (!floors && c.tmap && c.tmap[dong]) { floors = c.tmap[dong]; from = '표제부'; }
      for (const ring of rings(f.geometry))
        buildings.push({ inside: c === target, name: c.name || (c === target ? NAME : c.addr), dong, floors, floorsFrom: from, id: p.bd_mgt_sn, pts: ring.map(toXY).flat() });
    }
    if (c.note) console.log(`  ${c.name || c.addr}: ${c.note}`);
  }
  return { buildings, targetPnu: target.pnu, target: target.name || target.addr, source: '브이월드 도로명주소 건물(LT_C_SPBD) + 건축HUB 표제부' };
}


// ---------- 건축물대장 전유부: 동·층·호·전용면적 ----------
async function units(pnu) {
  if (!HUB_KEY || !pnu) return null;
  const out = {};
  for (let page = 1; page <= 30; page++) {
    const q = new URLSearchParams({
      serviceKey: HUB_KEY, sigunguCd: pnu.slice(0, 5), bjdongCd: pnu.slice(5, 10),
      platGbCd: pnu[10] === '2' ? '1' : '0', bun: pnu.slice(11, 15), ji: pnu.slice(15, 19),
      numOfRows: '1000', pageNo: String(page), _type: 'json',
    });
    const res = await fetch('https://apis.data.go.kr/1613000/BldRgstHubService/getBrExposPubuseAreaInfo?' + q);
    const t = await res.text();
    let body; try { body = JSON.parse(t).response?.body; } catch { console.log('  전유부 응답 확인 필요:', t.slice(0, 200)); break; }
    let items = body?.items?.item; if (!items) break; if (!Array.isArray(items)) items = [items];
    for (const it of items) {
      if (!/전유/.test(it.exposPubuseGbCdNm || '')) continue;
      if (!/주거|아파트|공동주택|오피스텔/.test((it.mainPurpsCdNm || '') + (it.etcPurps || ''))) continue;
      const d = digits(it.dongNm), ho = String(it.hoNm || '').replace(/호$/, '').trim();
      if (!d || !ho) continue;
      const k = d + '|' + ho;
      out[k] = out[k] || [d, ho, +it.flrNo || 0, 0];
      out[k][3] += +it.area || 0;
    }
    if (page * 1000 >= +(body.totalCount || 0)) break;
    await sleep(200);
  }
  // 동별로 정리: { '1101': [[호, 층, 전용면적], ...] }
  const byDong = {};
  Object.values(out).forEach(([d, ho, fl, ar]) => (byDong[d] = byDong[d] || []).push([ho, fl, Math.round(ar * 100) / 100]));
  return byDong;
}

// ---------- 실행 ----------
(async () => {
  console.log(`[1/2] 도로명주소 건물에서 ${NAME} 주변 ${R}m 받는 중…`);
  let sp = null;
  try { sp = await fromSpbd(); } catch (e) { console.log('  ' + e.message); }
  if (sp && sp.buildings.some(b => b.inside)) {
    console.log('  전유부(호별)도 받는 중…');
    let ho = null; try { ho = await units(sp.targetPnu); } catch (e) { console.log('  전유부 실패: ' + e.message); }
    if (ho) console.log('  호 ' + Object.values(ho).reduce((s, a) => s + a.length, 0) + '개 · ' + Object.entries(ho).map(([d, a]) => d + '동 ' + a.length).join(', '));
    const out = { name: NAME, matched: sp.target, center: [LON, LAT], radius: R, made: new Date().toISOString().slice(0, 10), source: sp.source + (ho ? ' + 전유부' : ''), units: ho, buildings: sp.buildings };
    const dir = OUT_DIR; fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, NAME.replace(/[\\/:*?"<>|]/g, '_') + '.json');
    fs.writeFileSync(file, JSON.stringify(out));
    const inn = sp.buildings.filter(b => b.inside);
    console.log(`[2/2] 저장: 단지 동 ${inn.length}개 (${inn.map(b => b.dong + '동 ' + (b.floors ? b.floors + '층' : '층수없음')).join(', ')}) · 주변 동 ${sp.buildings.length - inn.length}개`);
    console.log('  ' + file);
    return;
  }
  console.log('  도로명주소 건물에서 못 찾아서 GIS건물통합정보로 다시 시도');
  const dLat = R / KY, dLon = R / KX;
  console.log(`[1/3] 브이월드에서 ${NAME} 주변 ${R}m 건물 받는 중…`);
  const feats = await wfs(LON - dLon, LAT - dLat, LON + dLon, LAT + dLat);
  const homes = feats.filter(f => isHome(f.properties || {}));
  console.log(`  전체 ${feats.length}개 중 아파트·오피스텔 ${homes.length}개`);
  if (!homes.length) { console.log('  아파트가 하나도 없어. 좌표를 확인해줘.'); return; }

  // 단지 필지 = 중심 80m 안 아파트들이 가장 많이 속한 pnu
  const near = homes.filter(f => {
    const r = rings(f.geometry)[0] || []; if (!r.length) return false;
    const [x, y] = toXY(r[0]); return Math.hypot(x, y) < 80;
  });
  const cnt = {}; (near.length ? near : homes).forEach(f => { const p = f.properties.pnu; cnt[p] = (cnt[p] || 0) + 1; });
  const mainPnu = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0][0];
  console.log(`  단지 필지(pnu): ${mainPnu}`);

  console.log('[2/3] 건축HUB 표제부로 동 이름·층수 붙이는 중…');
  const tl = (await titles(mainPnu)).filter(t => /아파트|오피스텔|공동주택/.test((t.mainPurpsCdNm || '') + (t.etcPurps || '')));
  if (HUB_KEY) console.log(`  표제부 ${tl.length}개 동`);
  const used = new Set();

  const buildings = [];
  for (const f of homes) {
    const p = f.properties;
    for (const ring of rings(f.geometry)) {
      const inside = p.pnu === mainPnu;
      const b = { inside, pnu: p.pnu, ar: +p.ar || 0, hg: +p.hg || 0, use: p.buld_prpos_code, approved: p.use_confm_de || '', pts: ring.map(toXY).flat() };
      // 표제부 매칭: 건축면적이 가장 비슷한 동
      if (inside && tl.length) {
        let best = null;
        tl.forEach((t, i) => { if (used.has(i)) return; const d = Math.abs((+t.archArea || 0) - b.ar); if (!best || d < best.d) best = { d, i, t }; });
        if (best && (b.ar === 0 || best.d / Math.max(b.ar, 1) < 0.25)) {
          used.add(best.i); b.dong = (best.t.dongNm || '').replace(/동$/, ''); b.floors = +best.t.grndFlrCnt || 0; b.floorsFrom = '표제부';
        }
      }
      if (!b.floors && b.hg > 0) { b.floors = Math.max(1, Math.round((b.hg - 3) / FLOOR_H)); b.floorsFrom = '높이추정'; }
      buildings.push(b);
    }
  }

  console.log('[3/3] 파일 저장');
  const out = { name: NAME, center: [LON, LAT], radius: R, mainPnu, made: new Date().toISOString().slice(0, 10), source: '브이월드 GIS건물통합정보 + 건축HUB 표제부', buildings };
  const dir = OUT_DIR; fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, NAME.replace(/[\\/:*?"<>|]/g, '_') + '.json');
  fs.writeFileSync(file, JSON.stringify(out));
  const inn = buildings.filter(b => b.inside);
  console.log(`  단지 동 ${inn.length}개 (층수: 표제부 ${inn.filter(b => b.floorsFrom === '표제부').length} · 높이추정 ${inn.filter(b => b.floorsFrom === '높이추정').length} · 없음 ${inn.filter(b => !b.floors).length})`);
  console.log(`  주변 동 ${buildings.length - inn.length}개`);
  console.log('  저장: ' + file);
})().catch(e => { console.error('오류:', e.message); process.exit(1); });
