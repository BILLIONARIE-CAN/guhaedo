/**
 * kapt_diag.js — data.go.kr 공공 API 2종이 왜 빈손으로 오는지 눈으로 확인한다.
 *   ① K-apt 단지 기본정보 (핀박스 난방·분양형태·준공)
 *   ② 국토부 실거래   (매일 도는 워밍 작업 — 2026-12-16부터 실패 중)
 * 둘 다 같은 serviceKey 를 쓴다. 키가 죽으면 둘 다 죽는다.
 * 느리게(1.5초 간격) 몇 건만 부르고 응답 원문을 그대로 보여준다.
 * 실행: node scripts/kapt_diag.js
 */
const fs = require('fs'), path = require('path');
const KEY = '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf';
const DIR = path.join(__dirname, '..', 'split_output');
const blank = v => v===undefined||v===null||v===''||v==='-'||(typeof v==='string'&&!v.trim());

async function show(label, url) {
  let status='?', body='';
  try { const r = await fetch(url); status = r.status; body = await r.text(); }
  catch (e) { body = 'FETCH ERROR: ' + e.message; }
  console.log(label);
  console.log('  HTTP ' + status + ' · ' + body.length + 'bytes');
  console.log('  ' + body.replace(/\s+/g,' ').slice(0, 600));
  console.log('');
  await new Promise(s=>setTimeout(s,1500));
  return body;
}

(async () => {
  // --- 대상 고르기: 빈 단지 2개 + 이미 찬 단지 1개(대조군) ---
  let empty=[], full=[];
  for (const f of fs.readdirSync(DIR).filter(f=>/^coords_apt_\d+\.json$/.test(f))) {
    for (const a of JSON.parse(fs.readFileSync(path.join(DIR,f),'utf8'))) {
      if (blank(a.heat) && empty.length<2) empty.push(a);
      else if (!blank(a.heat) && full.length<1) full.push(a);
    }
    if (empty.length>=2 && full.length>=1) break;
  }

  console.log('================ ① K-apt 단지 기본정보 ================\n');
  for (const a of [...empty, ...full]) {
    const tag = (blank(a.heat) ? '[빈칸] ' : '[정상] ') + a.code + ' ' + a.name + ' (' + (a.sigungu||'') + ')';
    const body = await show(tag,
      'https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5'
      + '?serviceKey=' + encodeURIComponent(KEY) + '&kaptCode=' + a.code + '&_type=json');
    try {
      const it = JSON.parse(body)?.response?.body?.item;
      if (it) console.log('  >> 난방=' + it.codeHeatNm + ' / 분양=' + it.codeSaleNm +
                          ' / 준공=' + it.kaptUsedate + ' / 도로명=' + it.doroJuso + '\n');
    } catch(e) {}
  }

  console.log('================ ② 국토부 실거래 (워밍) ================\n');
  const ym = (() => { const d=new Date(); d.setMonth(d.getMonth()-1);
    return d.getFullYear() + String(d.getMonth()+1).padStart(2,'0'); })();
  await show('[매매] 서울 종로구(11110) ' + ym,
    'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade'
    + '?serviceKey=' + encodeURIComponent(KEY) + '&LAWD_CD=11110&DEAL_YMD=' + ym + '&numOfRows=5&_type=json');
  await show('[전월세] 서울 종로구(11110) ' + ym,
    'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent'
    + '?serviceKey=' + encodeURIComponent(KEY) + '&LAWD_CD=11110&DEAL_YMD=' + ym + '&numOfRows=5&_type=json');
  await show('[분양권] 서울 종로구(11110) ' + ym,
    'https://apis.data.go.kr/1613000/RTMSDataSvcSilvTrade/getRTMSDataSvcSilvTrade'
    + '?serviceKey=' + encodeURIComponent(KEY) + '&LAWD_CD=11110&DEAL_YMD=' + ym + '&numOfRows=5&_type=json');

  console.log('끝. 이 화면(또는 kapt_diag_result.txt)을 통째로 복사해서 Claude에게 붙여넣으세요.');
})();
