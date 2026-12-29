// api/building.js — 건축물대장 (국토교통부 건축HUB). 총괄표제부(단지 전체) + 표제부(동별)를 함께 준다.
// 총괄표제부만 보면 동이 하나인 건물은 아예 없고, 오래된 단지는 면적·승인일이 비어 있다.
const KEY = encodeURIComponent('8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf');
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const { sigunguCd, bjdongCd, bun, ji, san } = req.query;
  if (!/^\d{5}$/.test(sigunguCd || '') || !/^\d{5}$/.test(bjdongCd || '') || !/^\d{1,4}$/.test(bun || '') || !/^\d{0,4}$/.test(ji || '')) {
    return res.status(400).json({ error: '주소 번호가 맞지 않습니다' });
  }
  const get = async op => {
    const r = await fetch(`https://apis.data.go.kr/1613000/BldRgstHubService/${op}?serviceKey=${KEY}&sigunguCd=${sigunguCd}&bjdongCd=${bjdongCd}&platGbCd=${san === '1' ? 1 : 0}&bun=${bun.padStart(4, '0')}&ji=${(ji || '0').padStart(4, '0')}&_type=json&numOfRows=100&pageNo=1`, { signal: AbortSignal.timeout(12000) });
    const b = JSON.parse(await r.text())?.response?.body;
    if (!b) throw new Error('응답 없음');
    return { total: Number(b.totalCount) || 0, list: [].concat(b.items?.item || []) };
  };
  const [recap, title] = await Promise.allSettled([get('getBrRecapTitleInfo'), get('getBrTitleInfo')]);
  if (title.status === 'rejected' && recap.status === 'rejected') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: '건축물대장을 받지 못했습니다', detail: String(title.reason?.message || title.reason).slice(0, 120) });
  }
  const both = title.status === 'fulfilled' && recap.status === 'fulfilled';
  res.setHeader('Cache-Control', both ? 'public, max-age=3600, s-maxage=86400' : 'no-store');
  res.json({ ok: true, partial: !both, recap: recap.value?.list || [], list: title.value?.list || [], total: title.value?.total || 0 });
}
