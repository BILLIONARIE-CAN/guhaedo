/* 아구구 파트너스 공용 (로그인 상태·서버 부르기·서류 올리기). 규칙은 scripts/broker_accounts.sql, partner_v2.sql
   · 로그인·저장은 전부 슈파베이스가 확인한다. 여기 키는 공개용이다.
   · 로그인 정보는 이 탭을 닫으면 사라진다. 그래서 파트너 화면에는 광고·통계 코드를 넣지 않는다. */
var SUPA_URL='https://nqnbbccazjanjhktknyz.supabase.co', SUPA_KEY='sb_publishable_05kz_04DKrC-UW6gBohfjQ_kcNgku7_';
/* 주소: https://partner.a99.co.kr/ (Cloudflare 규칙이 /partner/ 화면을 보여준다). a99.co.kr/partner/ 로도 열린다. */
var SUB=/^partner\./.test(location.hostname), HOME=SUB?'https://'+location.hostname.slice(8):'', PHOME=SUB?'/':'/partner/';
// 약관·개인정보처리방침의 판 번호(시행일). 내용을 고치면 날짜를 올리고 AGREE_CHANGES 도 새로 적는다 → 모든 중개사가 다음에 들어올 때 한 번씩 다시 동의한다
var AGREE_VERSION='2026-12-30';
var AGREE_CHANGES=[
  ['계정에 저장','매물 안내서 인쇄 기록, 즐겨찾기 단지, 전단지 색 설정을 회원님 계정에 저장합니다. 전에는 쓰던 컴퓨터에만 남았습니다.'],
  ['볼 수 있는 사람','회원님 본인만 화면에서 볼 수 있습니다. 다른 중개사에게는 보이지 않습니다.'],
  ['보관 기간','직접 지우거나 탈퇴할 때까지 보관합니다.']];
var AGREE_OPEN='2026-12-29';   // 지도 공개 동의 문구가 마지막으로 바뀐 판. 이보다 옛 판에 동의한 사람에게만 지도 공개 동의를 다시 받는다
function mustAgree(a){ return !a.withdraw_at&&(a.agree_version||'')<AGREE_VERSION; }
var STORE='agugu_partner', ses=null, app=null;
try{ ses=JSON.parse(sessionStorage.getItem(STORE)||'null'); }catch(e){}
function el(id){ return document.getElementById(id); }
function esc(s){ return String(s==null?'':s).replace(/[<>&"]/g,function(c){return {'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c];}); }
function show(kind,text){ var m=el('msg'); m.className='msg '+kind; m.textContent=text; if(kind==='err') m.scrollIntoView({block:'nearest'}); }
function clearMsg(){ el('msg').className='msg'; el('msg').textContent=''; }
function val(id){ return el(id).value.trim(); }
function note(k,v){ try{ if(v==='') return ''; if(v===undefined){ var x=sessionStorage.getItem('agugu_'+k); sessionStorage.removeItem('agugu_'+k); return x||''; } sessionStorage.setItem('agugu_'+k,v); }catch(e){} return ''; }   // 다음 화면에 한 번만 전할 말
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
// ── 내 계정에 저장하는 것: 안내서 기록(broker_sheets), 즐겨찾기·전단지 색(broker_prefs). 규칙은 scripts/partner_v5.sql ──
var sheets=[], prefs={};
var JH={'Content-Type':'application/json',Prefer:'return=minimal'};
function tidy(h){ var o={}; Object.keys(h).forEach(function(k){ o[k]=typeof h[k]==='string'?h[k].replace(/[<>]/g,''):h[k]; }); return o; }   // 화면에 그대로 찍히는 글이라 꺾쇠는 뺀다
async function loadSheets(n){   // n: 몇 건만 (비우면 전부)
  var out=[], from=0, size=n||1000;
  for(;;){ var r=await call('/rest/v1/broker_sheets?select=data&order=id.desc&limit='+size+'&offset='+from); out=out.concat(r.map(function(x){ return tidy(x.data); })); if(n||r.length<size) break; from+=size; }
  return sheets=out;
}
async function loadPrefs(){ var r=await call('/rest/v1/broker_prefs?select=data&user_id=eq.'+encodeURIComponent(ses.uid)); return prefs=(r&&r[0]&&r[0].data)||{}; }
async function putSheets(list){ list=list.map(tidy).filter(function(h){ return !sheets.some(function(x){ return x.id===h.id; }); }); if(!list.length) return;
  await call('/rest/v1/broker_sheets',{method:'POST',headers:Object.assign({},JH,{Prefer:'return=minimal,resolution=ignore-duplicates'}),body:JSON.stringify(list.map(function(h){ return {id:h.id,data:h}; }))});
  sheets=list.concat(sheets).sort(function(a,b){ return b.id-a.id; }); }
function putSheet(h){ return putSheets([h]); }
async function dropSheet(id){ await call('/rest/v1/broker_sheets?'+(id===null?'id=gt.0':'id=eq.'+(+id)),{method:'DELETE',headers:JH}); sheets=id===null?[]:sheets.filter(function(x){ return x.id!==id; }); }
async function savePrefs(p){ await loadPrefs(); var d=Object.assign({},prefs,p);   // 다른 창에서 바꾼 것을 덮지 않게 방금 값을 다시 받아 합친다
  await call('/rest/v1/broker_prefs?on_conflict=user_id',{method:'POST',headers:Object.assign({},JH,{Prefer:'return=minimal,resolution=merge-duplicates'}),body:JSON.stringify({user_id:ses.uid,data:d,updated_at:new Date().toISOString()})}); prefs=d; }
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
function upload(kind,blob,over){   // over: 이미 있으면 바꾸기 (승인된 뒤에는 없는 서류만 새로 올릴 수 있다)
  return call('/storage/v1/object/broker-docs/'+ses.uid+'/'+kind,{method:'POST',headers:{'Content-Type':blob.type,'x-upsert':over===false?'false':'true','cache-control':'no-store'},body:blob}); }
function logout(){
  if(ses) fetch(SUPA_URL+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:SUPA_KEY,Authorization:'Bearer '+ses.at}}).catch(function(){});
  keep(null); app=null; location.href=PHOME;
}
// 승인된 중개사만 쓰는 화면(전단지·안내서)에서 맨 처음 부른다. 아니면 첫 화면으로 돌려보낸다.
async function approvedOnly(cb){
  if(!ses){ note('say','로그인해 주세요.'); location.replace(PHOME); return; }
  var a=null; try{ if(ses) a=await myApp(); }catch(e){}
  if(!a||a.status!=='approved'||a.withdraw_at||mustAgree(a)){ note('say',!a?'로그인해 주세요.':a.withdraw_at?'!탈퇴 신청 중에는 쓸 수 없습니다.':mustAgree(a)?'':'승인된 뒤에 쓸 수 있습니다.'); location.replace(PHOME); return; }
  cb(a);
}
// ── 공통 틀: 위 메뉴 + 왼쪽 메뉴 + 오른쪽 화면 (모양은 shell.css) ──
var MENU=[['매물 자료',[['flyer','전단지 메이커','/partner/flyer'],['tools','매물 안내서','/partner/tools'],['hist','인쇄 기록','/partner/tools#hist']]],
  ['조회',[['doc','공문서 조회','/partner/tools#doc']]],
  ['내 사무소',[['info','사무소 정보·서류',PHOME+'#info']]]];
function topBar(inside){
  var t=document.createElement('div'); t.className='ag-top';
  t.innerHTML=(inside?'<button type="button" class="ag-mb" aria-label="메뉴 열기" aria-expanded="false">☰</button>':'')+'<a class="ag-logo" href="'+PHOME+'"><svg viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="11"/><path d="M24 14.5 42 32h-6.2L24 20.6 12.2 32H6z"/></svg>아구<i>구</i><b>파트너스</b></a><div class="ag-nav" role="navigation" aria-label="위 메뉴">'
    +(inside?'<a class="w" data-k="home" href="'+PHOME+'">홈</a>':'')+'<a class="w" href="'+HOME+'/contact">고객센터</a><a class="w" href="'+HOME+'/">아구구 지도</a>'+(inside?'<button type="button" onclick="logout()">로그아웃</button>':'')+'</div>';
  document.body.insertBefore(t,document.body.firstChild); return t;
}
// 틀을 한 번 만들고, 내용이 들어갈 칸을 돌려준다. ok=false(승인 전)면 도구 메뉴는 잠근다
function shell(ok,wait){
  var old=document.querySelector('.ag-side'); if(old) old.remove(); var top=document.querySelector('.ag-top'); if(top) top.remove(); top=topBar(true);
  var s=document.createElement('div'); s.className='ag-side'; s.id='ag-side'; s.setAttribute('role','navigation'); s.setAttribute('aria-label','왼쪽 메뉴');
  s.innerHTML='<a class="m top" data-k="home" href="'+PHOME+'">홈</a>'+MENU.map(function(g){ return '<h2>'+g[0]+'</h2>'+g[1].map(function(m){ return ok||m[0]==='info'?'<a class="m" data-k="'+m[0]+'" href="'+m[2]+'">'+m[1]+'</a>':'<span class="m">'+m[1]+'<small>'+(wait||'승인 후')+'</small></span>'; }).join(''); }).join('')
    +'<div class="b"><a class="go" href="'+HOME+'/">아구구 지도 바로가기<span aria-hidden="true">→</span></a><div class="h"><b>도움이 필요하세요?</b><a href="'+HOME+'/contact#ask">고객센터에 문의 남기기</a></div></div>';
  top.after(s);
  var m=document.querySelector('.ag-main');
  if(!m){ m=document.createElement('div'); m.className='ag-main'; m.innerHTML='<div class="ag-head"><h1></h1><p></p></div><div class="ag-body" role="main"></div>'; s.after(m); var d=document.createElement('div'); d.className='ag-dim'; m.after(d); d.onclick=function(){ drawer(false); }; }
  function drawer(on){ document.body.classList.toggle('ag-open',on); top.querySelector('.ag-mb').setAttribute('aria-expanded',on); }
  top.querySelector('.ag-mb').onclick=function(){ drawer(!document.body.classList.contains('ag-open')); }; s.addEventListener('click',function(e){ if(e.target.closest('a')) drawer(false); });
  return m.querySelector('.ag-body');
}
function head(key,title,desc){   // 제목과 지금 메뉴 표시
  document.querySelector('.ag-head h1').textContent=title; document.querySelector('.ag-head p').textContent=desc||'';
  document.querySelectorAll('.ag-top [data-k],.ag-side [data-k]').forEach(function(a){ var on=a.getAttribute('data-k')===key; a.classList.toggle('on',on); on?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'); });
}
if(SUB) document.addEventListener('DOMContentLoaded',function(){ document.querySelectorAll('.foot a[href^="/"],.agree a[href^="/"]').forEach(function(a){ a.href=HOME+a.getAttribute('href'); }); });
