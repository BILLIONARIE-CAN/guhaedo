/**
 * rebuild_all_apt.js — coords_all_apt.json 을 시군구 파일들과 맞춘다.
 *
 * 왜: coords_all_apt.json 은 지도 딥링크(?apt=코드)와 api/aptpage.js(BY_CODE)가 읽는
 *     전국 통합본인데, 시군구 파일만 갱신하면 여기가 뒤처진다.
 *     실제로 2026-12-16 에 1,034개가 뒤처져 있었다.
 *
 * 규칙: 통합본이 비어 있는 칸만 시군구 값으로 채운다. 차 있는 값은 건드리지 않는다.
 *       (단지 수·순서·통합본에만 있는 키는 그대로 유지)
 *
 * 실행: node scripts/rebuild_all_apt.js
 */
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..', 'split_output');
const P   = path.join(DIR, 'coords_all_apt.json');
const blank = v => v === undefined || v === null || v === '' || v === '-' ||
                   (typeof v === 'string' && !v.trim());

const all = JSON.parse(fs.readFileSync(P, 'utf8'));
const per = {};
for (const f of fs.readdirSync(DIR).filter(f => /^coords_apt_\d+\.json$/.test(f)))
  for (const a of JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))) per[a.code] = a;

let touched = 0; const byKey = {};
for (const a of all) {
  const p = per[a.code]; if (!p) continue;
  let ch = false;
  for (const k of Object.keys(p)) {
    if (k === 'code') continue;
    if ((!(k in a) || blank(a[k])) && !blank(p[k])) { a[k] = p[k]; byKey[k] = (byKey[k] || 0) + 1; ch = true; }
  }
  if (ch) touched++;
}
if (touched) {
  fs.copyFileSync(P, P + '.bak');
  // 임시파일 → rename (쓰는 도중 커밋되면 잘린 JSON 이 올라간다)
  const tmp = P + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(all), 'utf8');
  fs.renameSync(tmp, P);
}
console.log('보완된 단지 ' + touched + '개', byKey);
console.log('단지수 ' + all.length + ' (유지되어야 21,718)');
