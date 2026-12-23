// bjdCode 저장 여부 확인
// 실행: cd C:\Users\essoz\GitHub\guhaedo && node check_bjdcode.js

const SUPABASE_URL = 'https://nqnbbccazjanjhktknyz.supabase.co';
const SUPABASE_KEY = 'sb_publishable_05kz_04DKrC-UW6gBohfjQ_kcNgku7_';
const headers = { apikey: SUPABASE_KEY };

async function main() {
  // 컬럼 존재 여부 + 값 채움 현황 확인
  const r = await fetch(
    `${SUPABASE_URL}/rest/v1/apartments?select=*&limit=1`,
    { headers }
  );
  const data = await r.json();
  console.log('컬럼 목록:', Object.keys(data[0] || {}).join(', '));
}

main().catch(console.error);
