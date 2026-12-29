// 공공데이터포털 인증키. 순서: 환경변수 DATA_KEY → 저장소 맨 위 .data_key 파일(깃에 안 올라감) → 옛 키(새 키로 바꾸면 이 줄을 지운다)
const fs = require('fs'), path = require('path');
let k = (process.env.DATA_KEY || '').trim();
if (!k) try { k = fs.readFileSync(path.join(__dirname, '..', '.data_key'), 'utf8').trim(); } catch {}
module.exports = k || '8dfbbd6dc2fff98040507b95b9688bc24cbdfb35e253494d734a697d4658f1cf';
