// api/land.js — 토지 정보(지목·면적·용도지역·공시지가). 브이월드(국토교통부) 토지특성
// 2026-12-29: 공공데이터포털의 옛 주소(nsdi/EnsLandCharacterService)가 없어져서 브이월드로 바꿨다.
const KEY = process.env.VWORLD_KEY || '79A897D8-B433-4138-A72F-AB16ECE0CC39';
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const pnu = String(req.query.pnu || '');
  if (!/^\d{19}$/.test(pnu)) return res.status(400).json({ error: '필지 번호가 맞지 않습니다' });
  const url = `https://api.vworld.kr/ned/data/getLandCharacteristics?key=${KEY}&domain=a99.co.kr&pnu=${pnu}&format=json&numOfRows=100&pageNo=1`;
  try {
    const r = await fetch(url, { headers: { Referer: 'https://a99.co.kr/' }, signal: AbortSignal.timeout(9000) });
    const j = JSON.parse(await r.text()), box = j.landCharacteristicss;
    if (!box || (box.resultCode && !/^(00?|OK)?$/i.test(box.resultCode) && !box.field)) throw new Error((box && box.resultMsg) || '브이월드 응답 없음');
    const all = [].concat(box.field || []).sort((a, b) => (b.stdrYear + b.lastUpdtDt).localeCompare(a.stdrYear + a.lastUpdtDt));
    const price = [], seen = new Set();
    for (const x of all) if (!seen.has(x.stdrYear)) { seen.add(x.stdrYear); price.push([x.stdrYear, Number(x.pblntfPclnd) || 0]); }
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.json({ ok: true, item: all[0] || null, price: price.slice(0, 5) });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: '토지 자료를 받지 못했습니다', detail: String(e.message || e).slice(0, 120) });
  }
}
