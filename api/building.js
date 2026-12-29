// api/building.js — 건축물대장 (국토교통부 건축HUB)
//  기본: 총괄표제부(단지 전체) + 표제부(동별).  동이 하나인 건물은 총괄이 없고, 오래된 단지는 총괄에 면적·승인일이 비어 있어 둘 다 준다.
//  dong·ho 를 주면 그 집의 전유·공용면적(unit)까지. one 은 '101' 처럼 동인지 호인지 모르는 글자 하나 — 동 이름에 있으면 동, 없으면 호로 본다.
const KEY = encodeURIComponent(((process.env.DATA_KEY || '').trim() || '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf'));
const norm = s => String(s || '').replace(/\s/g, '').replace(/^제(?=.)/, '').replace(/[동호]$/, '').toUpperCase();
const clean = s => String(s || '').trim().slice(0, 20);
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const { sigunguCd, bjdongCd, bun, ji, san } = req.query;
  if (!/^\d{5}$/.test(sigunguCd || '') || !/^\d{5}$/.test(bjdongCd || '') || !/^\d{1,4}$/.test(bun || '') || !/^\d{0,4}$/.test(ji || '')) {
    return res.status(400).json({ error: '주소 번호가 맞지 않습니다' });
  }
  const get = async (op, more) => {
    const r = await fetch(`https://apis.data.go.kr/1613000/BldRgstHubService/${op}?serviceKey=${KEY}&sigunguCd=${sigunguCd}&bjdongCd=${bjdongCd}&platGbCd=${san === '1' ? 1 : 0}&bun=${bun.padStart(4, '0')}&ji=${(ji || '0').padStart(4, '0')}&_type=json&numOfRows=100&pageNo=1${more || ''}`, { signal: AbortSignal.timeout(12000) });
    const b = JSON.parse(await r.text())?.response?.body;
    if (!b) throw new Error('응답 없음');
    return { total: Number(b.totalCount) || 0, list: [].concat(b.items?.item || []) };
  };
  const [recap, title] = await Promise.allSettled([get('getBrRecapTitleInfo'), get('getBrTitleInfo')]);
  if (title.status === 'rejected' && recap.status === 'rejected') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: '건축물대장을 받지 못했습니다', detail: String(title.reason?.message || title.reason).slice(0, 120) });
  }
  const list = title.value?.list || [], out = { ok: true, partial: title.status !== 'fulfilled' || recap.status !== 'fulfilled', recap: recap.value?.list || [], list, total: title.value?.total || 0 };

  let dong = clean(req.query.dong), ho = clean(req.query.ho), one = clean(req.query.one), hit = null;
  const find = x => list.find(b => norm(b.dongNm) && norm(b.dongNm) === norm(x)) || null;
  if (one && !dong && !ho) { if (find(one)) dong = one; else ho = one; }
  if (dong) hit = find(dong);
  out.ask = { dong: norm(dong), ho: norm(ho) };
  out.dong = hit ? hit.dongNm : null;
  if (ho && (hit || !dong)) {   // 그 집 찾기 (호 이름은 건물마다 1201 · 1201호 · 제1201호 로 다르게 적혀 있다)
    const n = norm(ho), at = hit ? '&dongNm=' + encodeURIComponent(hit.dongNm) : '';
    try {
      for (const name of [n, n + '호', '제' + n + '호']) {
        const u = await get('getBrExposPubuseAreaInfo', at + '&hoNm=' + encodeURIComponent(name));
        if (!u.list.length) continue;
        const own = u.list.filter(x => x.exposPubuseGbCdNm === '전유'), ids = [...new Set(own.map(x => x.mgmBldrgstPk))];
        if (ids.length > 1) { out.many = [...new Set(own.map(x => String(x.dongNm || '').trim()).filter(Boolean))].slice(0, 40); break; }   // 같은 호수가 여러 동에 있다 → 동을 물어본다
        out.unit = u.list.filter(x => !ids.length || x.mgmBldrgstPk === ids[0]);
        if (!hit) out.dong = String(out.unit[0].dongNm || '').trim() || null;
        break;
      }
    } catch { out.unitError = true; }
  }
  res.setHeader('Cache-Control', out.partial || out.unitError ? 'no-store' : 'public, max-age=3600, s-maxage=86400');
  res.json(out);
}
