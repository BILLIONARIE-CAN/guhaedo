// =============================================================
//  GitHub Actions 에서 백그라운드 작업을 직접 돌린다 (2026-12-23, Vercel 탈출)
//    node scripts/run_job.mjs warm      실거래가 워밍
//    node scripts/run_job.mjs indexnow  네이버·빙에 새 주소 알리기
//
//  예전: Actions → 우리 사이트 주소(/api/warm) 호출 → Vercel 이 계산 → 한도 초과로 사이트 정지
//  지금: Actions 안에서 api/warm.js 를 바로 실행. 사이트는 전혀 거치지 않는다.
//  수집·매칭 규칙은 api/warm.js 원본을 그대로 쓴다. 고칠 일이 있으면 거기만 고친다.
//
//  필요한 것: GitHub 저장소 Secret  SUPABASE_KEY (슈파베이스 Secret key, sb_secret_…). ⚠️ 코드에 절대 적지 말 것.
// =============================================================
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const job = process.argv[2];
const sleep = ms => new Promise(r => setTimeout(r, ms));

process.env.SUPABASE_URL ||= 'https://nqnbbccazjanjhktknyz.supabase.co';
process.env.SUPABASE_KEY = (process.env.SUPABASE_KEY || '').trim();

// 슈파베이스 새 키(sb_secret_…)는 apikey 칸으로만 보내야 한다. Authorization 칸에 넣으면 거절당한다.
// api/warm.js 는 두 칸에 다 넣으므로 새 키일 때만 여기서 한 칸을 뺀다. (옛 service_role 키는 2027년 초에 없어진다)
if (process.env.SUPABASE_KEY.startsWith('sb_')) {
  const raw = globalThis.fetch;
  globalThis.fetch = (url, opt = {}) => {
    if (String(url).startsWith(process.env.SUPABASE_URL)) {
      const h = new Headers(opt.headers); h.delete('Authorization');
      opt = { ...opt, headers: h };
    }
    return raw(url, opt);
  };
}

// 사이트 주소로 부르던 것과 똑같은 모양으로 함수를 부른다
function call(handler, query) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200, setHeader() { return res; },
      status(c) { res.statusCode = c; return res; },
      json(o) { return res.end(JSON.stringify(o)); }, send(b) { return res.end(b); },
      end(b) { resolve({ status: res.statusCode, body: String(b ?? '') }); return res; },
    };
    Promise.resolve(handler({ method: 'GET', query, headers: {} }, res)).catch(reject);
  });
}
// 옛 비밀키 검사를 통과하기 위한 값. 이제 외부에 열린 주소가 없어 비밀이 아니다.
const passOf = (file, name) => (fs.readFileSync(new URL(file, import.meta.url), 'utf8').match(new RegExp(`const ${name} = '([^']+)'`)) || [])[1];

// 탈퇴 신청하고 7일이 지난 중개사: 서류 파일 → 계정 순서로 지운다. (규칙은 scripts/partner_v3.sql)
// 누구를 지웠는지는 남기지 않고 건수만 적는다. 이 기록은 공개 저장소에서 누구나 볼 수 있다.
async function purge() {
  const U = process.env.SUPABASE_URL, K = process.env.SUPABASE_KEY, H = { apikey: K, Authorization: 'Bearer ' + K, 'Content-Type': 'application/json' };
  const send = async (m, p, b) => { const r = await fetch(U + p, { method: m, headers: H, body: JSON.stringify(b), signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(p.split('?')[0].replace(/[0-9a-f-]{36}/g, '*') + ' ' + r.status); return r.json(); };
  let done = 0, bad = 0;
  try {
    for (const id of await send('POST', '/rest/v1/rpc/expired_withdrawals', {})) {
      try { await send('DELETE', '/storage/v1/object/broker-docs', { prefixes: [id + '/reg', id + '/biz'] }); if (await send('POST', '/rest/v1/rpc/purge_withdrawn', { p_user: id })) done++; }
      catch (e) { bad++; console.log('❌ 탈퇴 처리 실패: ' + e.message); }
    }
    console.log(`탈퇴 7일 지난 계정 정리: ${done}건` + (bad ? ` / 실패 ${bad}건 (다음 회차에 다시 시도)` : ''));
  } catch (e) { bad++; console.log('❌ 탈퇴 정리 실패: ' + e.message); }
  return !bad;
}

async function warm() {
  if (!process.env.SUPABASE_KEY) { console.log('❌ GitHub Secret 에 SUPABASE_KEY 가 없습니다. 저장소 Settings → Secrets and variables → Actions 에서 넣어주세요.'); process.exit(1); }
  const purged = await purge();
  const handler = require('../api/warm.js'), secret = passOf('../api/warm.js', 'WARM_SECRET');
  const until = Date.now() + (Number(process.env.WARM_MINUTES) || 25) * 60000;
  let ok = 0, soft = 0, stuck = 0, last = -1, stop = '정상완주';
  while (Date.now() < until) {
    let r; try { r = JSON.parse((await call(handler, { secret })).body); } catch (e) { r = { ok: false, reason: String(e) }; }
    if (r.paused) { stop = '한도도달'; console.log('⏸ 오늘 국토부 호출 한도 도달. 내일 이어서'); break; }
    if (r.error) { stop = '엔드포인트오류: ' + r.error; break; }
    if (r.stopped || r.ok === false) {
      console.log(`⚠️ ${r.stopped || r.reason} (${++soft}/5)`);
      if (soft >= 5) { stop = 'API오류'; break; }
      await sleep(20000); continue;
    }
    // ⚠️ warm.js 는 저장 실패를 조용히 넘긴다. 진행 위치가 안 움직이면 = 저장이 안 되고 있는 것(키가 틀렸거나 DB 장애).
    if (r.cursor <= last) { if (++stuck >= 3) { ok = 0; stop = '저장 안 됨 — SUPABASE_KEY 가 Secret key(sb_secret_…)인지 확인'; break; } await sleep(5000); continue; }
    last = r.cursor; stuck = 0; ok++; soft = 0;
    if (ok % 10 === 1) console.log(`[${ok}] ${JSON.stringify(r).slice(0, 300)}`);
    await sleep(1000);
  }
  console.log(`정상 처리: ${ok}회 / 종료사유: ${stop}`);
  await saveStatus(handler, ok > 0 || stop === '한도도달');
  if (!purged) { console.log('❌ 탈퇴한 회원 정리가 안 됐습니다. 위 내용을 확인하세요.'); process.exit(1); }   // 약속한 날에 안 지워지는 일이 조용히 넘어가지 않게
  // 빨간불은 진짜 문제일 때만: 한도 도달이 아닌데 한 건도 처리 못 했을 때
  if (!ok && stop !== '한도도달') { console.log('❌ 이번 회차에 한 건도 처리하지 못했습니다.'); process.exit(1); }
}

// okAt = 수집이 실제로 된 때. api/trade.js 가 이걸 보고 DB 를 믿을지 정한다(이틀 넘으면 국토부에 직접 물음).
// 상태 페이지(https://a99.co.kr/api/warm?status=1)가 보여줄 글을 DB 에 남긴다. 태그는 떼고 글자만.
async function saveStatus(handler, good) {
  try {
    const { body } = await call(handler, { status: '1' });
    const lines = body.replace(/<\/(p|h2)>/g, '\n').replace(/<title>.*?<\/title>/g, '').replace(/<[^>]*>/g, '').split('\n').map(s => s.trim()).filter(Boolean);
    lines.forEach(l => console.log(l));
    if (lines.length < 4) return;
    const k = process.env.SUPABASE_KEY;
    const r = await fetch(process.env.SUPABASE_URL + '/rest/v1/briefs', {
      method: 'POST', headers: { apikey: k, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({ id: 'warm_status', data: { at: new Date().toISOString(), lines, ...(good ? { okAt: new Date().toISOString() } : {}) } }), signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.log('상태 저장 실패 ' + r.status);
  } catch (e) { console.log('상태 저장 실패 ' + e); }
}

async function indexnow() {
  const r = await call(require('../api/indexnow.js'), { secret: passOf('../api/indexnow.js', 'KEY') });
  console.log(r.body);
  const j = JSON.parse(r.body);
  if (!j.batches.length || j.batches.some(b => !(b.status >= 200 && b.status < 300))) { console.log('❌ 제출 실패'); process.exit(1); }
}

if (job === 'warm') await warm(); else if (job === 'indexnow') await indexnow(); else { console.log('사용법: node scripts/run_job.mjs warm|indexnow'); process.exit(1); }
process.exit(0);
