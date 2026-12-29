/* 아구구 파트너스 공용 (로그인 상태·서버 부르기·서류 올리기). 규칙은 scripts/broker_accounts.sql, partner_v2.sql
   · 로그인·저장은 전부 슈파베이스가 확인한다. 여기 키는 공개용이다.
   · 로그인 정보는 이 탭을 닫으면 사라진다. 그래서 파트너 화면에는 광고·통계 코드를 넣지 않는다. */
var SUPA_URL='https://nqnbbccazjanjhktknyz.supabase.co', SUPA_KEY='sb_publishable_05kz_04DKrC-UW6gBohfjQ_kcNgku7_';
/* 주소: https://partner.a99.co.kr/ (Cloudflare 규칙이 /partner/ 화면을 보여준다). a99.co.kr/partner/ 로도 열린다. */
var SUB=/^partner\./.test(location.hostname), HOME=SUB?'https://'+location.hostname.slice(8):'', PHOME=SUB?'/':'/partner/';
var STORE='agugu_partner', ses=null, app=null;
try{ ses=JSON.parse(sessionStorage.getItem(STORE)||'null'); }catch(e){}
function el(id){ return document.getElementById(id); }
function esc(s){ return String(s==null?'':s).replace(/[<>&"]/g,function(c){return {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c];}); }
function show(kind,text){ var m=el('msg'); m.className='msg '+kind; m.textContent=text; if(kind==='err') m.scrollIntoView({block:'nearest'}); }
function clearMsg(){ el('msg').className='msg'; el('msg').textContent=''; }
function val(id){ return el(id).value.trim(); }
function note(k,v){ try{ if(v===undefined){ var x=sessionStorage.getItem('agugu_'+k); sessionStorage.removeItem('agugu_'+k); return x||''; } sessionStorage.setItem('agugu_'+k,v); }catch(e){} return ''; }   // 다음 화면에 한 번만 전할 말
function keep(j){
  ses=j&&j.access_token?{at:j.access_token,rt:j.refresh_token,exp:Date.now()+(j.expires_in||3600)*1000,uid:(j.user&&j.user.id)||(ses&&ses.uid)}:null;
  try{ ses?sessionStorage.setItem(STORE,JSON.stringify(ses)):sessionStorage.removeItem(STORE); }catch(e){}
}
function friendly(e){
  var s=String((e&&e.message)||e||'');
  if(/Invalid login credentials/i.test(s)) return '아이디 또는 비밀번호가 맞지 않습니다.';
  if(/Database error saving/i.test(s)) return '가입하지 못했습니다. 아이디 중복 확인을 다시 눌러주세요.';
  if(/Email not confirmed/i.test(s)) return '이메일 인증이 아직 안 됐습니다.';
  if(/already registered|already been registered/i.test(s)) return '이미 가입된 이메일입니다. 이 이메일로는 다시 가입할 수 없습니다.';
  if(/expired|invalid.*(token|otp)|otp/i.test(s)) return '인증번호가 맞지 않거나 시간이 지났습니다. 가장 최근에 받은 번호를 넣어주세요.';
  if(/Password should|weak_password/i.test(s)) return '비밀번호가 너무 쉽습니다. 8자 이상으로 다르게 정해주세요.';
  if(/security purposes|after \d+ second/i.test(s)) return '방금 메일을 보냈습니다. 1분 뒤에 다시 눌러주세요.';
  if(/not authorized|sending confirmation/i.test(s)) return '지금 인증 메일을 보내지 못했습니다. 잠시 뒤 다시 하시고, 계속 안 되면 고객센터(a99.co.kr/contact)로 알려주세요.';
  if(/validate email|email.*invalid/i.test(s)) return '이메일 주소를 다시 확인해 주세요.';
  if(/rate limit|too many|429/i.test(s)) return '요청이 많습니다. 잠시 후 다시 시도해 주세요.';
  if(/Failed to fetch|NetworkError|Load failed/i.test(s)) return '인터넷 연결을 확인해 주세요.';
  if(/exceeded the maximum|too large|413/i.test(s)) return '파일이 너무 큽니다. 5MB 이하로 올려주세요.';
  return s.slice(0,160)||'알 수 없는 오류가 발생했습니다.';
}
async function auth(path,body){
  var r=await fetch(SUPA_URL+'/auth/v1/'+path,{method:'POST',headers:{apikey:SUPA_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
  var j=await r.json().catch(function(){return {};});
  if(!r.ok) throw new Error(j.msg||j.error_description||j.message||j.error_code||j.error||('오류 '+r.status));
  return j;
}
async function pub(fn,body){   // 로그인 없이 부르기
  var r=await fetch(SUPA_URL+'/rest/v1/rpc/'+fn,{method:'POST',headers:{apikey:SUPA_KEY,'Content-Type':'application/json'},body:JSON.stringify(body)});
  var j=await r.json().catch(function(){return null;}); if(!r.ok) throw new Error((j&&j.message)||('오류 '+r.status)); return j;
}
async function call(path,opt){   // 로그인한 상태로 부르기 (만료 전에 연장)
  if(!ses) throw new Error('로그인이 필요합니다.');
  if(ses.exp-Date.now()<60000){ try{ keep(await auth('token?grant_type=refresh_token',{refresh_token:ses.rt})); }catch(e){ keep(null); note('say','로그인이 만료됐습니다. 다시 로그인해 주세요.'); location.href=PHOME; throw new Error('로그인이 만료됐습니다. 다시 로그인해 주세요.'); } }
  opt=opt||{}; var h=Object.assign({apikey:SUPA_KEY,Authorization:'Bearer '+ses.at},opt.headers||{});
  var r=await fetch(SUPA_URL+path,Object.assign({},opt,{headers:h}));
  var t=await r.text(), j=null; try{ j=t?JSON.parse(t):null; }catch(e){}
  if(!r.ok) throw new Error((j&&(j.message||j.msg||j.error))||('오류 '+r.status));
  return j;
}
function rpc(fn,body){ return call('/rest/v1/rpc/'+fn,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})}); }
async function myApp(){ var r=await call('/rest/v1/broker_accounts?select=*&user_id=eq.'+encodeURIComponent(ses.uid)); return app=(r&&r[0])||null; }
// 서류 사진은 줄여서 올린다 (촬영 위치 같은 사진 속 숨은 정보도 이때 사라진다)
function prepare(f){
  return new Promise(function(ok,no){
    if(f.type==='application/pdf'){ if(f.size>5242880) return no(new Error('PDF 는 5MB 이하로 올려주세요.')); return ok(f); }
    var u=URL.createObjectURL(f), im=new Image();
    im.onerror=function(){ URL.revokeObjectURL(u); no(new Error('사진을 열 수 없습니다. JPG 나 PNG 사진으로 올려주세요.')); };
    im.onload=function(){
      var k=Math.min(1,2200/Math.max(im.naturalWidth,im.naturalHeight)), c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(im.naturalWidth*k)); c.height=Math.max(1,Math.round(im.naturalHeight*k));
      var x=c.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,c.width,c.height); x.drawImage(im,0,0,c.width,c.height); URL.revokeObjectURL(u);
      c.toBlob(function(b){ b?ok(b):no(new Error('사진을 처리하지 못했습니다.')); },'image/jpeg',0.86);
    };
    im.src=u;
  });
}
function upload(kind,blob){ return call('/storage/v1/object/broker-docs/'+ses.uid+'/'+kind,{method:'POST',headers:{'Content-Type':blob.type,'x-upsert':'true','cache-control':'no-store'},body:blob}); }
function logout(){
  if(ses) fetch(SUPA_URL+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:SUPA_KEY,Authorization:'Bearer '+ses.at}}).catch(function(){});
  keep(null); app=null; location.href=PHOME;
}
// 승인된 중개사만 쓰는 화면(전단지·안내서)에서 맨 처음 부른다. 아니면 첫 화면으로 돌려보낸다.
async function approvedOnly(cb){
  var a=null; try{ if(ses) a=await myApp(); }catch(e){}
  if(!a||a.status!=='approved'){ note('say',a?'승인된 뒤에 쓸 수 있습니다.':'로그인해 주세요.'); location.replace(PHOME); return; }
  cb(a);
}
function bar(on){   // 도구 화면 위쪽 메뉴
  var s=document.createElement('style'); s.textContent=".ptbar{display:flex;align-items:center;gap:4px 14px;flex-wrap:wrap;padding:10px 18px;background:#fff;border-bottom:1px solid #e5e7eb;font:700 14px -apple-system,'Malgun Gothic',sans-serif}.ptbar a,.ptbar button{color:#374151;text-decoration:none;background:none;border:0;font:inherit;cursor:pointer;padding:6px 4px}.ptbar a.logo_{color:#1D9E75;font-size:17px;font-weight:800;margin-right:8px}.ptbar a.logo_ span{color:#1a1a1a}.ptbar .on{color:#0F6E56;border-bottom:2px solid #0F6E56}.ptbar .r{margin-left:auto;color:#666;font-weight:500}@media print{.ptbar{display:none!important}}"; document.head.appendChild(s);
  var d=document.createElement('div'); d.className='ptbar'; d.setAttribute('role','navigation');
  d.innerHTML='<a class="logo_" href="'+PHOME+'">아구<span>구</span> 파트너스</a>'
    +[['flyer','/partner/flyer','전단지 메이커'],['tools','/partner/tools','안내서·공문서']].map(function(x){ return '<a href="'+x[1]+'"'+(x[0]===on?' class="on" aria-current="page"':'')+'>'+x[2]+'</a>'; }).join('')
    +'<button type="button" class="r" onclick="logout()">로그아웃</button>';
  document.body.insertBefore(d,document.body.firstChild);
}
if(SUB) document.addEventListener('DOMContentLoaded',function(){ document.querySelectorAll('.foot a[href^="/"],.agree a[href^="/"]').forEach(function(a){ a.href=HOME+a.getAttribute('href'); }); });
