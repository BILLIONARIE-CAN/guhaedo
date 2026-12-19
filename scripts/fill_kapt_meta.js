/**
 * fill_kapt_meta.js — 핀박스/단지정보 빈 칸 채우기 (K-apt 공동주택 기본정보 V5)
 *
 * 왜 필요한가 (2026-12-16 진단):
 *   split_output/coords_apt_*.json 21,718개 중 6,756개가 난방·분양형태·준공·도로명주소가 비어 있다.
 *   랜덤이 아니라 시도 단위로 통째로 비었다 → 예전 수집이 일일한도에 걸려 중간에 멈춘 것.
 *   인천·광주·강원·충북·전남·세종·제주 = 100% 결측, 부산 25% / 경기 25% / 대구 8%.
 *
 * ⚠️ 반드시 사용자 PC(한국 IP)에서 실행할 것.
 *    Claude 샌드박스와 데스크톱 리눅스VM은 둘 다 data.go.kr 접속이 막혀 있다(403).
 *
 * 실행:  cd C:\Users\essoz\GitHub\guhaedo
 *        node scripts/fill_kapt_meta.js
 *   재실행하면 이어서 한다. 일일한도(기본 9000)에 걸리면 멈추고 다음날 다시 실행.
 *   한도 바꾸기:  set BUDGET=3000 && node scripts/fill_kapt_meta.js      (Windows cmd)
 *                 $env:BUDGET=3000; node scripts/fill_kapt_meta.js        (PowerShell)
 *
 * 끝나면: GitHub Desktop 으로 split_output/ 푸시.
 */
const fs = require('fs');
const path = require('path');

// ⚠️ 2026-12-19 — 쓰는 도중에 GitHub Desktop 이 커밋하면 **잘린 JSON** 이 올라간다.
//    그러면 그 시군구 지도가 통째로 깨진다. (사용자가 먼저 알아챘다)
//    → 임시파일에 다 쓰고 rename 으로 바꿔치기한다. rename 은 같은 디스크 안에서 원자적이라
//      어느 순간에 봐도 '예전 파일' 아니면 '새 파일' 이고, 반쪽짜리는 존재하지 않는다.
//    ⚠️ 앞으로 JSON 을 저장하는 스크립트는 전부 이 함수를 쓸 것.
function writeAtomic(file, text) {
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

const KEY    = '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf';
const DIR    = path.join(__dirname, '..', 'split_output');
const PROG   = path.join(__dirname, '.kapt_meta_progress.json');
const BUDGET = parseInt(process.env.BUDGET || '9000', 10);
const CONC   = parseInt(process.env.CONC   || '1', 10);   // 동시 호출 수
const GAP    = parseInt(process.env.GAP    || '1200', 10); // 호출 간 간격(ms)
// ⚠️ 속도 조정 두 번의 기록 — 더 올리지 말 것.
//  1차 (12/17) CONC=4·GAP=120 (초당 8건) → 6,759건 중 8건 성공 (0.1%)
//  2차 (12/18) CONC=2·GAP=600            → 6,751건 중 1,179건 성공 (17%)
//       왜 아직 느리지 않았나: 실패 시 fetchOne 이 **3번 재시도**해서
//       GAP 로 벌어놓은 간격을 재시도가 도로 메웠다. 간격만 벌려선 소용없다.
//  3차 (12,18) CONC=1·GAP=1200 + 재시도 백오프 2s/6s/15s
//       진단(1.5초 간격 단건)은 100% 성공했다. 그 속도에 맞춘 것.
//  전체 약 2시간. 느려도 다 되는 게 빠르게 해서 다 실패하는 것보다 낫다.

const blank = v => v === undefined || v === null || v === '' || v === '-' ||
                   (typeof v === 'string' && !v.trim());

// 채울 대상인지: 이 네 가지 중 하나라도 비었으면
const needs = a => blank(a.heat) || blank(a.sale) || blank(a.built) || blank(a.addr);

function loadProgress() {
  try { return JSON.parse(fs.readFileSync(PROG, 'utf8')); }
  catch (e) { return { done: {}, spent: 0, day: '' }; }
}
function today() { return new Date().toISOString().slice(0, 10); }

// 실제로 날린 HTTP 요청 수. 재시도까지 포함해서 센다.
// ⚠️ 예전엔 '단지 수' 만 셌다. 실패 시 3번 재시도하므로 실제 호출은 3배였고,
//    그래서 모르는 사이에 포털 일일한도를 태워먹었다.
let httpCalls = 0;
let lastErr = '';

async function fetchOne(code) {
  const url = 'https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5'
            + '?serviceKey=' + encodeURIComponent(KEY) + '&kaptCode=' + code + '&_type=json';
  for (let t = 0; t < 3; t++) {
    try {
      const ac = new AbortController();
      const to = setTimeout(() => ac.abort(), 15000);
      httpCalls++;
      const r  = await fetch(url, { signal: ac.signal });
      clearTimeout(to);
      const txt = await r.text();

      // ⚠️ 2026-12-18 — 포털은 오류를 '다른 모양의 봉투' 로 보낸다.
      //    XML 일 때도 있고, _type=json 이면 { OpenAPI_ServiceResponse: { cmmMsgHeader } } 다.
      //    예전엔 JSON 봉투를 못 알아보고 그냥 '응답 없음' 으로 세서,
      //    한도를 다 태우고도 계속 두들기고 있었다. 반드시 둘 다 본다.
      let msg = '';
      if (txt.trim().startsWith('<')) {
        msg = (txt.match(/<returnAuthMsg>([^<]*)<|<errMsg>([^<]*)</) || [])[1] || 'XML 오류';
      } else {
        const j = JSON.parse(txt);
        const cm = j?.OpenAPI_ServiceResponse?.cmmMsgHeader;
        if (cm) msg = String(cm.returnAuthMsg || cm.errMsg || '인증오류');
        else {
          const h = j?.response?.header;
          if (h && h.resultCode && h.resultCode !== '00' && h.resultCode !== '000') msg = String(h.resultMsg || h.resultCode);
          else return j?.response?.body?.item || null;
        }
      }
      lastErr = msg;
      if (/LIMIT|EXCEED|초과|한도/i.test(msg)) return { quota: true, msg };
      return null;                                 // 그 외 오류는 재시도해도 같다
    } catch (e) {
      lastErr = e.message || String(e);
      await new Promise(s => setTimeout(s, [2000, 6000, 15000][t] || 15000));
    }
  }
  return null;
}

// K-apt 응답 → coords 필드. 값이 있을 때만 쓴다(기존 값 안 지움).
function mapItem(it) {
  const out = {};
  const s = v => (v === undefined || v === null) ? '' : String(v).trim();
  if (s(it.codeHeatNm))  out.heat  = s(it.codeHeatNm);
  if (s(it.codeSaleNm))  out.sale  = s(it.codeSaleNm);
  if (s(it.codeHallNm))  out.entrance = s(it.codeHallNm);
  if (s(it.kaptAcompany))out.builder  = s(it.kaptAcompany);
  if (s(it.doroJuso))    out.addr  = s(it.doroJuso);
  const ymd = s(it.kaptUsedate).replace(/[^0-9]/g, '');
  if (ymd.length >= 6)   out.built = ymd.slice(0, 4) + '.' + ymd.slice(4, 6);
  const dong = parseInt(s(it.kaptDongCnt), 10);
  if (dong > 0)          out.dongCnt = dong + '동';
  const units = parseInt(s(it.kaptdaCnt), 10);
  if (units > 0)         out.units = units;
  const p1 = parseInt(s(it.kaptdPcnt),  10) || 0;   // 지상
  const p2 = parseInt(s(it.kaptdPcntu), 10) || 0;   // 지하
  if (p1 + p2 > 0)       out.totalPark = p1 + p2;
  return out;
}

(async () => {
  const files = fs.readdirSync(DIR).filter(f => /^coords_apt_\d+\.json$/.test(f)).sort();
  const prog  = loadProgress();
  if (prog.day !== today()) { prog.day = today(); prog.spent = 0; }

  // 대상 집계
  let targets = [];
  for (const f of files) {
    const arr = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    for (const a of arr) if (needs(a) && !prog.done[a.code]) targets.push({ f, code: a.code });
  }
  console.log('대상 ' + targets.length + '개 · 오늘 남은 한도 ' + (BUDGET - prog.spent));
  if (!targets.length) { console.log('더 채울 게 없습니다.'); return; }

  // 파일 단위로 묶어 처리 (파일 하나 끝낼 때마다 저장 → 언제 끊겨도 안전)
  const byFile = {};
  for (const t of targets) (byFile[t.f] = byFile[t.f] || []).push(t.code);

  let filled = 0, missed = 0, stop = '', noHeat = 0, missRun = 0;
  for (const f of Object.keys(byFile)) {
    if (stop) break;
    const p = path.join(DIR, f);
    const arr = JSON.parse(fs.readFileSync(p, 'utf8'));
    const idx = {}; arr.forEach((a, i) => idx[a.code] = i);
    const codes = byFile[f];
    let changed = false;

    for (let i = 0; i < codes.length; i += CONC) {
      // ⚠️ 2026-12-19 버그수정 — 예전엔 prog.spent + httpCalls 로 쟀다.
      //    단지 1개를 처리하면 spent 도 +1, httpCalls 도 +1 이라 **같은 일을 두 번 센다.**
      //    그래서 9,000 한도에 절반(4,500단지)만에 닿고 강원·제주를 못 돌았다.
      //    포털이 세는 것은 **실제 HTTP 요청** 뿐이다. httpCalls 만 본다.
      if (httpCalls >= BUDGET) { stop = '오늘 예산 소진 (HTTP 호출 ' + httpCalls + '회)'; break; }
      const slice = codes.slice(i, i + CONC);
      const items = await Promise.all(slice.map(c => fetchOne(c)));
      prog.spent += slice.length;

      for (let k = 0; k < slice.length; k++) {
        const code = slice[k], it = items[k];
        if (it && it.quota) { stop = '한도도달 — ' + (it.msg || ''); break; }
        // ⚠️ 2026-12-17 버그수정 — 예전엔 여기서 실패한 코드까지 done 으로 찍었다.
        //    그래서 다시 돌려도 6,759개를 전부 건너뛰고 "대상 0개"로 끝나버렸다.
        //    **응답을 받은 것만** done 이다. 실패는 다음 실행에서 다시 시도한다.
        if (!it) {
          missed++; missRun++;
          // ⚠️ 응답이 30건 연속 안 오면 그만둔다. 한도를 다 쓴 상태에서
          //    계속 두들겨봐야 내일 몫까지 깎아먹을 뿐이다.
          if (missRun >= 30) { stop = '연속 30건 실패 — 마지막 응답: ' + lastErr; break; }
          continue;
        }
        missRun = 0;
        prog.done[code] = 1;
        const m = mapItem(it);
        if (!m.heat) noHeat++;   // K-apt 원본에 난방이 빈 경우 (긁어와도 못 채우는 것)
        const a = arr[idx[code]];
        let any = false;
        for (const key of Object.keys(m)) {
          if (blank(a[key]) || a[key] === 0) { a[key] = m[key]; any = true; }
        }
        if (any) { filled++; changed = true; }
      }
      if (stop) break;
      process.stdout.write('\r' + f + '  ' + Math.min(i + CONC, codes.length) + '/' + codes.length +
                           '   채움 ' + filled + ' · 없음 ' + missed + ' · 호출 ' + httpCalls + '   ');
      await new Promise(s => setTimeout(s, GAP));
    }

    if (changed) writeAtomic(p, JSON.stringify(arr));
    writeAtomic(PROG, JSON.stringify(prog));
    console.log('');
  }

  writeAtomic(PROG, JSON.stringify(prog));
  console.log('\n채움 ' + filled + ' · 응답실패(다음에 재시도) ' + missed +
              ' · 난방이 원본에 없음 ' + noHeat + ' · 단지 ' + prog.spent + ' · 실제 HTTP 호출 ' + httpCalls +
              (stop ? '  → ' + stop + ' (내일 다시 실행하세요)' : '  → 완료'));
  console.log('이제 scripts/rebuild_all_apt.js 를 실행하고 split_output/ 을 푸시하세요.');
})();
