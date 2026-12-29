// 쓰지 않는다 (2026-12-29). 브이월드가 해외 서버 접속을 막아서(520) 토지 정보는 화면에서 바로 받는다 → index.html 의 docLand()
export default function handler(req, res) { res.status(410).json({ error: '더 이상 쓰지 않는 주소입니다' }); }
