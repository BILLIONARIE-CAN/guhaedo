/**
 * fetch_buildings.js — 아구구 3D용 단지 건물 데이터 만들기
 *
 * 1순위: 브이월드 '도로명주소 건물'(LT_C_SPBD) — 모양 + 동 이름 + 지상층수, 새 단지도 빨리 들어옴
 * 2순위: 브이월드 GIS건물통합정보(WFS) + 건축HUB 표제부 — 도로명주소 건물이 없을 때만
 *
 * 준비 (Node 18 이상, 설치할 패키지 없음)
 *   파일은 수정할 필요 없음. 키는 실행할 때 --key 뒤에 붙임.
 *
 * 실행
 *   node fetch_buildings.js --key 브이월드키 --name 힐스테이트자이아산센텀 --lat 36.7780 --lon 127.0965
 *   옵션: --r 450 (주변 반경 m) · --hub 공공데이터포털키 (2순위 데이터 쓸 때만)
 *
 * 결과: apt3d_out/<단지명>.json
 */
const fs = require('fs');
const path = require('path');

// ---------- 설정 ----------
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const NAME = arg('name');
const LAT = parseFloat(arg('lat'));
const LON = parseFloat(arg('lon'));
const R = parseFloat(arg('r', '450'));
const VKEY = arg('key') || process.env.VWORLD_KEY;
const VDOMAIN = arg('domain') || process.env.VWORLD_DOMAIN || 'a99.co.kr';
const HUB_KEY = arg('hub') || process.env.HUB_KEY || '';
// 결과 폴더: 스크립트가 apt3d_out 안에 있으면 그 폴더, 아니면 옆에 apt3d_out
const OUT_DIR = path.basename(__dirname) === 'apt3d_out' ? __dirname : path.join(__dirname, 'apt3d_out');
const FLOOR_H = 2.9;

if (!NAME || !isFinite(LAT) || !isFinite(LON)) { console.log('사용법: node fetch_buildings.js --key 브이월드키 --name 단지명 --lat 위도 --lon 경도 [--r 450]'); process.exit(1); }
if (!VKEY) { console.log('--key 뒤에 브이월드 키를 붙여서 실행해줘.'); process.exit(1); }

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
const norm = s => (s || '').replace(/\s|아파트|APT|apt/g, '');
const isAptSpbd = p => (+p.gro_flo_co || 0) >= 5 && (/^\d{3,4}동?$/.test((p.buld_nm_dc || '').trim()) || /아파트|오피스텔|APT/i.test(p.buld_nm || ''));

async function fromSpbd() {
  const dLat = R / KY, dLon = R / KX;
  const feats = await spbd(LON - dLon, LAT - dLat, LON + dLon, LAT + dLat);
  const apts = feats.filter(f => isAptSpbd(f.properties || {}));
  console.log(`  도로명주소 건물 ${feats.length}개 중 아파트·오피스텔 ${apts.length}개`);
  if (!apts.length) return null;
  // 주변 단지 이름 목록
  const names = {}; apts.forEach(f => { const n = f.properties.buld_nm || '(이름없음)'; names[n] = (names[n] || 0) + 1; });
  console.log('  찾은 단지: ' + Object.entries(names).map(([n, c]) => `${n}(${c})`).join(', '));
  // 대상 단지 = 이름이 겹치는 단지, 없으면 중심에서 가장 가까운 동의 단지
  const key = norm(NAME);
  let target = Object.keys(names).find(n => norm(n) && (norm(n).includes(key) || key.includes(norm(n))));
  if (!target) {
    let best = null; apts.forEach(f => { const r = rings(f.geometry)[0]; if (!r) return; const [x, y] = toXY(r[0]); const d = Math.hypot(x, y); if (!best || d < best.d) best = { d, n: f.properties.buld_nm }; });
    target = best && best.n;
  }
  console.log(`  대상 단지: ${target}`);
  const buildings = [];
  for (const f of apts) {
    const p = f.properties;
    for (const ring of rings(f.geometry)) {
      buildings.push({ inside: p.buld_nm === target, name: p.buld_nm || '', dong: (p.buld_nm_dc || '').replace(/동$/, '').trim(),
        floors: +p.gro_flo_co || 0, floorsFrom: '도로명주소', id: p.bd_mgt_sn, pts: ring.map(toXY).flat() });
    }
  }
  return { buildings, target, source: '브이월드 도로명주소 건물(LT_C_SPBD)' };
}

// ---------- 실행 ----------
(async () => {
  console.log(`[1/2] 도로명주소 건물에서 ${NAME} 주변 ${R}m 받는 중…`);
  let sp = null;
  try { sp = await fromSpbd(); } catch (e) { console.log('  ' + e.message); }
  if (sp && sp.buildings.some(b => b.inside)) {
    const out = { name: NAME, matched: sp.target, center: [LON, LAT], radius: R, made: new Date().toISOString().slice(0, 10), source: sp.source, buildings: sp.buildings };
    const dir = OUT_DIR; fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, NAME.replace(/[\\/:*?"<>|]/g, '_') + '.json');
    fs.writeFileSync(file, JSON.stringify(out));
    const inn = sp.buildings.filter(b => b.inside);
    console.log(`[2/2] 저장: 단지 동 ${inn.length}개 (${inn.map(b => b.dong + '동 ' + b.floors + '층').join(', ')}) · 주변 동 ${sp.buildings.length - inn.length}개`);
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
