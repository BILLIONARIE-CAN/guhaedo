// =============================================================
//  Cloudflare 배포용 빌드  —  node cf/build.mjs
//  1) 공개할 파일만 dist/ 로 모은다 (스크립트·백업·메모는 올리지 않는다)
//  2) 13MB 단지 파일을 작은 조각(dist/_d/apt/*.json)으로 나눈다. 원본은 그대로 둔다.
//  3) 지역 페이지와 단지 사이트맵은 미리 만들어 둔다
//  4) api/aptpage.js, api/search.js, api/trade.js 를 Cloudflare 용으로 변환한다 (cf/.gen/)
//     ⚠️ 화면을 고칠 때는 원본 api/*.js 만 고치면 된다. cf/.gen 은 자동 생성물이다.
//     ⚠️ 원본 구조가 바뀌어 변환이 안 맞으면 빌드가 실패한다. 이때 예전 사이트는 그대로 유지된다.
// =============================================================
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist'), GEN = path.join(ROOT, 'cf', '.gen');
const require = createRequire(import.meta.url);
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const SHARDS = 512;
function shardOf(code) { let h = 2166136261; for (let i = 0; i < code.length; i++) h = Math.imul(h ^ code.charCodeAt(i), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) % SHARDS; }

fs.rmSync(DIST, { recursive: true, force: true }); fs.rmSync(GEN, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, '_d', 'apt'), { recursive: true }); fs.mkdirSync(GEN, { recursive: true });

// ── 1) 공개 파일 ─────────────────────────────────────────────
const ROOT_FILES = /^(index|brief|privacy|terms)\.html$|^(favicon|og-).*\.(png|ico|svg)$|^robots.*\.txt$|^ads\.txt$|^[0-9a-f]{32}\.txt$|^(google|naver).*\.html$|sitemap.*\.xml$|^coords\.json$|^aptfix_regions\.json$/;
for (const f of fs.readdirSync(ROOT)) if (ROOT_FILES.test(f)) fs.copyFileSync(path.join(ROOT, f), path.join(DIST, f));
const PUBLIC_EXT = /\.(html|json|png|jpe?g|webp|gif|svg|ico|xml|txt|css|js)$/i;
for (const d of ['banners', 'icons', 'split_output', 'apt', 'manager', 'partner']) {
  if (!fs.existsSync(path.join(ROOT, d))) continue;
  fs.cpSync(path.join(ROOT, d), path.join(DIST, d), { recursive: true, filter: s => fs.statSync(s).isDirectory() || (PUBLIC_EXT.test(s) && !s.endsWith('kapt_detail.json')) });
}

// 개인정보처리방침 시행일과 파트너스 동의 판 번호가 다르면 멈춘다 (방침만 고치고 다시 동의받는 걸 빠뜨리지 않게)
{
  const v = (read('partner/pt.js').match(/AGREE_VERSION='(\d{4})-(\d{2})-(\d{2})'/) || []).slice(1).map(Number), d = (read('privacy.html').match(/시행일: (\d{4})년 (\d{1,2})월 (\d{1,2})일/) || []).slice(1).map(Number);
  if (v.length !== 3 || v.join() !== d.join()) throw new Error(`[동의 확인] privacy.html 시행일(${d.join('-')})과 partner/pt.js AGREE_VERSION(${v.join('-')})이 다릅니다`);
}
// ── 1-b) 파트너스 도구 화면(/partner/tools): index.html 의 중개사 도구 부분을 그대로 쓰고, 광고·통계·검색용 표시는 뺀다 ──
//     (파트너스에는 로그인 정보가 있어서 바깥 광고 코드가 같이 돌면 안 된다)
{
  let t = read('index.html');
  const cut = (re, what) => { if (!re.test(t)) throw new Error('[변환 실패] 파트너스 도구: ' + what); t = t.replace(re, ''); };
  cut(/<!-- Google Analytics \(GA4\) -->\s*<script async[^>]*><\/script>\s*<script>[\s\S]*?<\/script>\s*/, '통계 코드');
  cut(/<script async src="https:\/\/pagead2[^>]*><\/script>\s*/, '구글 광고');
  cut(/<script[^>]*ba\.min\.js[^>]*><\/script>\s*/, '카카오 광고');
  t = t.replaceAll('//t1.kakaocdn.net/kas/static/ba.min.js', '');
  cut(/<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/g, '검색 정보');
  cut(/<meta (property="og:|name="(twitter:|google-|naver-|description))[^>]*>\s*/g, '검색 표시');
  cut(/<link rel="canonical"[^>]*>\s*/, '대표 주소');
  const has = (a, b) => { if (!t.includes(a)) throw new Error('[변환 실패] 파트너스 도구: ' + a.slice(0, 40)); t = t.replace(a, () => b); };
  has('<title>아구구 - 아파트 구할땐 구해줘!</title>', `<title>매물 안내서·공문서 — 아구구 파트너스</title>
<meta name="robots" content="noindex,nofollow">
<script>window.PARTNER_TOOLS=1;</script>
<link rel="stylesheet" href="/partner/shell.css">
<style>body{display:block!important;height:auto!important;overflow:auto!important}body>header,body>.page,.partner-bar{display:none!important}.ag-body .page{overflow:visible!important;height:auto!important}
.pro-wrap{padding:0}.pro-tabs,#pro-screen-mypage>div:first-child{display:none!important}#pro-sub-0>div{max-width:760px!important}#pro-sub-1,#pro-sub-2{max-width:900px;margin:0 auto}</style>`);
  const end = t.lastIndexOf('</body>');   // 안쪽 인쇄 코드에도 </body> 글자가 있어서 맨 끝 것을 쓴다
  t = t.slice(0, end) + `<script src="/partner/pt.js"></script>
<script>
approvedOnly(function(a){
  proUser={name:a.name,office:a.office_name,tel:a.office_tel||a.mobile||a.phone,addr:(a.addr+' '+a.addr_detail).trim(),reg:a.reg_no};
var T={'#doc':[1,'doc','공문서 조회','주소를 찾고 필요한 서류를 누르세요. 건축물대장과 토지대장은 여기서 바로, 나머지는 공식 사이트에서 열립니다.'],'#hist':[2,'hist','인쇄 기록','이 컴퓨터에서 만든 안내서입니다. 누르면 다시 인쇄할 수 있습니다.'],'':[0,'tools','매물 안내서','단지를 고르면 단지 정보가 채워집니다. 인쇄하거나 링크로 손님께 보낼 수 있습니다.']};
  shell(true).appendChild(document.getElementById('page-pro')); showPage('pro');
  function go(){ var t=T[location.hash]||T['']; showProTab(t[0]); head(t[1],t[2],t[3]); window.scrollTo(0,0); }
  window.addEventListener('hashchange',go); go();
  Promise.all([loadSheets(),loadPrefs()]).then(function(){ acctReady=1; myApts=(prefs.favs||[]).filter(function(x){ return x&&x.key; }); renderFavApts(); renderHistory(); },function(e){ acctReady=-1; renderHistory(); toast('내 계정 자료를 받아오지 못했습니다. '+friendly(e)); });
});
</script>
` + t.slice(end);
  if (/googletagmanager|googlesyndication|G-B2NJPFNP69/.test(t)) throw new Error('[변환 실패] 파트너스 도구에 광고·통계 코드가 남아 있음');
  fs.writeFileSync(path.join(DIST, 'partner', 'tools.html'), t);
}

// ── 화면 검사: 페이지 안 자바스크립트가 문법 오류면 배포를 멈춘다 ──
//    (2026-12-22 index.html 에 코드가 엉뚱한 곳에 들어가 첫 화면이 통째로 깨진 적이 있다)
(function check(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { check(p); continue; }
    if (!e.name.endsWith('.html')) continue;
    for (const m of fs.readFileSync(p, 'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/\bsrc\s*=|type\s*=\s*["']?(application|module|text\/(?!javascript))/i.test(m[1])) continue;
      try { new vm.Script(m[2]); } catch (err) { throw new Error(`[화면 검사 실패] ${path.relative(DIST, p)}: ${err.message}`); }
    }
  }
})(DIST);

// ── 2) 단지 조각 ─────────────────────────────────────────────
const APTS = JSON.parse(read('split_output/coords_all_apt.json'));
const INFO = JSON.parse(read('split_output/kapt_info.json'));
const keyOf = a => a.sigunguCode || (a.sido + '|' + a.sigungu);
const bySgg = new Map(), byCode = new Map();
for (const a of APTS) { if (!a || !a.code) continue; byCode.set(a.code, a); const k = keyOf(a); if (!bySgg.has(k)) bySgg.set(k, []); bySgg.get(k).push(a); }
// 우리 시 중간값과 순위 (단지 페이지 '안에서 비교'). 자료가 10곳도 안 되는 지역·항목은 뺀다.
const DET = JSON.parse(read('split_output/kapt_detail.json')), cmpOf = new Map();
const CMP = { u: a => Number(a.units) || 0, b: a => { const y = parseFloat(a.built); return y > 1950 ? y : 0; }, p: a => { const r = Number(a.totalPark) / Number(a.units); return r >= 0.05 && r <= 10 ? r : 0; } };
for (const list of bySgg.values()) for (const k in CMP) {
  const v = list.map(a => [a.code, CMP[k](a)]).filter(x => x[1]), s = v.map(x => x[1]).sort((x, y) => y - x), n = s.length;
  if (n < 10) continue;
  const mid = n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2, m = k === 'u' ? Math.round(mid) : k === 'b' ? Math.floor(mid) : Math.round(mid * 100) / 100;
  for (const [c, x] of v) { const o = cmpOf.get(c) || { n: list.length }; o[k] = [s.indexOf(x) + 1, n, m]; cmpOf.set(c, o); }
}
const shards = Array.from({ length: SHARDS }, () => ({}));
for (const a of byCode.values()) {
  const same = [], other = [];
  for (const b of bySgg.get(keyOf(a))) { if (b.code === a.code) continue; if (a.emd && b.emd === a.emd) { if (same.push(b) >= 12) break; } else if (other.length < 12) other.push(b); }
  const near = same.concat(other).slice(0, 12).map(b => ({ code: b.code, name: b.name, emd: b.emd }));
  shards[shardOf(a.code)][a.code] = { ...a, near, inf: INFO[a.code] || {}, det: DET[a.code], cmp: cmpOf.get(a.code) };
}
shards.forEach((s, i) => fs.writeFileSync(path.join(DIST, '_d', 'apt', i + '.json'), JSON.stringify(s)));

// ── 변환 도우미: 정확히 1번 나올 때만 바꾼다 ─────────────────
function sub(src, from, to, name) { const n = src.split(from).length - 1; if (n !== 1) throw new Error(`[변환 실패] ${name}: ${n}번 발견 (1번이어야 함). api 원본 구조가 바뀌었습니다.`); return src.replace(from, () => to); }
function cut(src, start, end, to, name) { const i = src.indexOf(start), j = i < 0 ? -1 : src.indexOf(end, i); if (i < 0 || j < 0) throw new Error(`[변환 실패] ${name} 구간을 못 찾음. api 원본 구조가 바뀌었습니다.`); return src.slice(0, i) + to + src.slice(j + end.length); }

// ── 4-a) 단지페이지 ──────────────────────────────────────────
const sggInfo = [], seenSgg = new Set(), sggBySido = {};
for (const a of APTS) if (a && a.sido && a.sigungu) {
  const k = keyOf(a); if (!seenSgg.has(k)) { seenSgg.add(k); sggInfo.push([k, { sido: a.sido, sigungu: a.sigungu }]); }
  (sggBySido[a.sido] = sggBySido[a.sido] || new Set()).add(a.sigungu);
}
for (const k in sggBySido) sggBySido[k] = [...sggBySido[k]].sort();
let ap = read('api/aptpage.js');
ap = cut(ap, "const APTS = require('../split_output/coords_all_apt.json');", 'BY_SGG.get(k).push(a);\n}', "const { loadApt } = require('../data.mjs');", 'aptpage 데이터');
ap = cut(ap, 'const SGG_BY_SIDO = (function () {', 'const SGG_JSON = JSON.stringify(SGG_BY_SIDO);', 'const SGG_JSON = ' + JSON.stringify(JSON.stringify(sggBySido)) + ';', 'aptpage 시군구 목록');
ap = cut(ap, 'const SIDO_MAP = new Map();', 'SGG_INFO.set(sg, { sido: a.sido, sigungu: a.sigungu });\n}', 'const SGG_INFO = new Map(' + JSON.stringify(sggInfo) + ');', 'aptpage 지역 표');
ap = sub(ap, 'const pool = BY_SGG.get(k) || [];\n  const sameEmd', 'const pool = a.near || [];\n  const sameEmd', 'aptpage 주변 단지');
ap = sub(ap, "const pool = BY_SGG.get(a.sigunguCode || (a.sido + '|' + a.sigungu)) || []; const e = []", 'const pool = a.near || []; const e = []', 'aptpage 주변 비교');
ap = sub(ap, 'const inf = INFO[a.code] || {};', 'const inf = a.inf || {};', 'aptpage 전화번호');
ap = sub(ap, 'const a = BY_CODE.get(code);', 'const a = await loadApt(code);', 'aptpage 단지 찾기');
ap = cut(ap, 'function regionTopPage() {', "BASE + '/region/' + encodeURIComponent(sgCode), body);\n}", 'function regionTopPage() { return null; }\nfunction regionSggPage() { return null; }', 'aptpage 지역 페이지');
ap = cut(ap, 'async function aptSitemapXml() {', "urls.join('\\n') + '\\n</urlset>\\n';\n}", "async function aptSitemapXml() { throw new Error('빌드 때 미리 만든다'); }", 'aptpage 사이트맵');
for (const w of ['APTS', 'BY_CODE', 'BY_SGG', 'INFO[', 'SIDO_MAP']) if (new RegExp('(^|[^_A-Z])' + w.replace('[', '\\[')).test(ap.replace(/\/\/.*$/gm, ''))) throw new Error('[변환 실패] aptpage 에 ' + w + ' 가 남아 있음');
fs.writeFileSync(path.join(GEN, 'aptpage.cjs'), ap);

// ── 4-b) 검색 ────────────────────────────────────────────────
const idx = APTS.filter(a => a && a.code && a.name).map(a => [a.code, a.name, a.sido || '', a.sigungu || '', a.emd || '']);
fs.writeFileSync(path.join(GEN, 'search_index.json'), JSON.stringify(idx));
let se = read('api/search.js');
se = sub(se, "const APTS = require('../split_output/coords_all_apt.json');", "const APTS = require('./search_index.json').map(f => ({ code: f[0], name: f[1], sido: f[2], sigungu: f[3], emd: f[4] }));", 'search 데이터');
se = sub(se, "cho: chosungOf(a.name.replace(/\\s/g, ''))", "nm: a.name.replace(/\\s/g, ''), cho: chosungOf(a.name.replace(/\\s/g, ''))", 'search 색인');
se = sub(se, "const nm = a.name.replace(/\\s/g, '');", 'const nm = a.nm;', 'search 이름');
fs.writeFileSync(path.join(GEN, 'search.cjs'), se);

// ── 4-c) 실거래: 무료 한도(요청당 외부호출 50번)에 맞춰 한 번에 4개월씩 ──
let tr = read('api/trade.js');
tr = sub(tr, 'batchMissing.slice(0, 12)', 'batchMissing.slice(0, 4)', 'trade 묶음1');
tr = sub(tr, 'batchMissing.slice(12)', 'batchMissing.slice(4)', 'trade 묶음2');
tr = sub(tr, "require('../split_output/shared_jibun.json')", "require('../../split_output/shared_jibun.json')", 'trade 지번');
fs.writeFileSync(path.join(GEN, 'trade.mjs'), tr);

// ── 4-d) 공개 키(읽기 전용)는 index.html 에 있는 것을 그대로 쓴다 ──
const anon = read('index.html').match(/SUPABASE_ANON\s*=\s*['"]([^'"]+)/), surl = read('index.html').match(/https:\/\/[a-z0-9]+\.supabase\.co/);
if (!anon || !surl) throw new Error('[변환 실패] index.html 에서 공개 키를 못 찾음');
fs.writeFileSync(path.join(GEN, 'env.mjs'), `process.env.SUPABASE_URL ||= '${surl[0]}';\nprocess.env.SUPABASE_KEY ||= '${anon[1]}';\n`);

// ── 3) 지역 페이지 · 사이트맵 (원본 코드로 그대로 만든다) ─────
const orig = require('../api/aptpage.js');
const render = q => new Promise((ok, no) => { const res = { statusCode: 200, setHeader() {}, end(b) { ok({ status: this.statusCode, body: b }); } }; Promise.resolve(orig({ query: q }, res)).catch(no); });
fs.mkdirSync(path.join(DIST, 'region'), { recursive: true });
fs.writeFileSync(path.join(DIST, 'region.html'), (await render({ region: 'all' })).body);
let regions = 0;
for (const k of bySgg.keys()) { const r = await render({ region: k }); if (r.status !== 200) continue; fs.writeFileSync(path.join(DIST, 'region', k + '.html'), r.body); regions++; }
fs.writeFileSync(path.join(DIST, 'apt-sitemap.xml'), (await render({ sitemap: 'apt' })).body);

// ── 지역·동 목록 주소에 버전 붙이기: 내용이 바뀌면 주소도 바뀌어 손님 브라우저가 옛 목록을 계속 쓰지 않는다 ──
for (const f of ['index.html', 'partner/tools.html', 'manager/ads.html']) {
  const q = path.join(DIST, f); if (!fs.existsSync(q)) continue;
  fs.writeFileSync(q, fs.readFileSync(q, 'utf8').replace(/\/split_output\/coords_(sido|sigungu|dong)\.json/g, m => m + '?v=' + createHash('md5').update(read(m.slice(1))).digest('hex').slice(0, 8)));
}

// ── 헤더 ─────────────────────────────────────────────────────
fs.writeFileSync(path.join(DIST, '_headers'), `/split_output/*
  Cache-Control: public, max-age=86400, stale-while-revalidate=604800
/icons/*
  Cache-Control: public, max-age=604800
/region*
  Cache-Control: public, max-age=3600
/_d/*
  X-Robots-Tag: noindex
/manager/*
  X-Robots-Tag: noindex, nofollow
  X-Frame-Options: SAMEORIGIN
  Cache-Control: no-store
/partner/*
  X-Robots-Tag: noindex, nofollow
  X-Frame-Options: DENY
  Cache-Control: no-store
`);

let n = 0, big = 0; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { n++; big = Math.max(big, fs.statSync(p).size); } } })(DIST);
const maxShard = Math.max(...shards.map(s => JSON.stringify(s).length));
console.log(`빌드 완료: 파일 ${n}개(한도 20,000) · 가장 큰 파일 ${(big / 1048576).toFixed(1)}MB(한도 25) · 단지 ${byCode.size}개 → 조각 ${SHARDS}개(최대 ${(maxShard / 1024).toFixed(0)}KB) · 지역 ${regions}개`);
if (n > 19000 || big > 25 * 1048576) throw new Error('Cloudflare 무료 한도에 걸립니다');
