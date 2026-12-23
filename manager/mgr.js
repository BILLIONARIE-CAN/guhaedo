/* 아구구 매니저 로그인 (매니저 화면과 그 안의 탭들이 함께 쓴다)
   - 비밀번호 확인은 슈파베이스가 한다. 코드에는 비밀번호가 없다.
   - 진짜 자물쇠는 DB 쪽(is_manager 정책)이다. 이 화면을 우회해도 매니저 계정이 아니면 아무것도 못 고친다.
   - 로그인 정보는 이 탭을 닫으면 사라진다(sessionStorage). 광고 코드가 도는 본 사이트와 섞이지 않게 일부러 그렇게 했다.
   쓰는 법:  MGR.start(function(){ ...로그인 뒤 할 일... });   MGR.logout(); */
(function () {
  // 매니저 화면 안에 끼워진 탭(ads·check·pins)은 로그인을 따로 하지 않고 바깥 화면 것을 그대로 쓴다.
  // (각자 로그인 연장을 하면 서로의 로그인을 무효로 만든다)
  var top_ = null; try { if (window.top !== window && window.top.MGR) top_ = window.top.MGR; } catch (e) {}
  if (top_) {
    window.fetch = function (u, o) { return top_.fetch(u, o); };
    window.MGR = { embedded: true, start: top_.ready, logout: top_.logout, email: top_.email, fetch: top_.fetch, ready: top_.ready };
    document.documentElement.classList.add('in-mgr');
    var st = document.createElement('style'); st.textContent = '.in-mgr .mgr-hide{display:none!important}'; document.head.appendChild(st);
    return;
  }
  var URL_ = 'https://nqnbbccazjanjhktknyz.supabase.co', KEY = 'sb_publishable_05kz_04DKrC-UW6gBohfjQ_kcNgku7_';
  var STORE = 'agugu_mgr', rawFetch = window.fetch.bind(window), ses = null, onReady = null, started = false, refreshing = null;
  try { ses = JSON.parse(sessionStorage.getItem(STORE) || 'null'); } catch (e) { ses = null; }
  function keep(j) {
    ses = j ? { at: j.access_token, rt: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, email: (j.user && j.user.email) || (ses && ses.email) || '' } : null;
    try { ses ? sessionStorage.setItem(STORE, JSON.stringify(ses)) : sessionStorage.removeItem(STORE); } catch (e) {}
  }
  function auth(path, body, token) {
    var h = { apikey: KEY, 'Content-Type': 'application/json' }; if (token) h.Authorization = 'Bearer ' + token;
    return rawFetch(URL_ + '/auth/v1/' + path, { method: 'POST', headers: h, body: JSON.stringify(body || {}) });
  }
  // 로그인은 1시간마다 만료된다. 만료 전에 조용히 연장한다. (동시에 여러 번 연장하면 서로 무효가 되므로 하나만)
  function refresh() {
    if (!ses) return Promise.resolve(false);
    if (!refreshing) refreshing = auth('token?grant_type=refresh_token', { refresh_token: ses.rt })
      .then(function (r) { if (r.ok) return r.json().then(function (j) { keep(j); return true; }); if (r.status === 400 || r.status === 401 || r.status === 403) keep(null); return false; })
      .catch(function () { return false; }).then(function (v) { refreshing = null; return v; });
    return refreshing;
  }
  function fresh() { return !ses ? Promise.resolve(false) : (ses.exp - Date.now() < 60000 ? refresh() : Promise.resolve(true)); }
  function mine(u) { return u.indexOf(URL_ + '/rest/v1/') === 0 || u.indexOf(URL_ + '/storage/v1/') === 0 || u.indexOf('/api/diag') === 0; }
  // 이 화면에서 DB 를 부를 때마다 로그인 표를 자동으로 붙인다
  window.fetch = function (input, opt) {
    if (typeof input !== 'string' || !mine(input) || !ses) return rawFetch(input, opt);
    function go() { var h = new Headers((opt && opt.headers) || {}); if (ses) h.set('Authorization', 'Bearer ' + ses.at); return rawFetch(input, Object.assign({}, opt, { headers: h })); }
    return fresh().then(go).then(function (r) {
      if (r.status !== 401) return r;
      return refresh().then(function (ok) { if (ok) return go(); if (!ses) show('로그인이 만료됐습니다. 다시 로그인해 주세요. (저장 안 된 내용은 로그인 후 다시 저장하세요)'); return r; });
    });
  };
  function isManager() {
    return rawFetch(URL_ + '/rest/v1/rpc/is_manager', { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + ses.at, 'Content-Type': 'application/json' }, body: '{}' })
      .then(function (r) { if (!r.ok) throw new Error('확인 실패(' + r.status + ')'); return r.json(); });
  }
  var box;
  function show(msg) {
    if (!box) {
      box = document.createElement('div');
      box.setAttribute('style', 'position:fixed;inset:0;z-index:2147483000;background:#e9ecf0;display:flex;align-items:center;justify-content:center;font-family:-apple-system,"Malgun Gothic",sans-serif');
      var I = 'display:block;width:100%;box-sizing:border-box;padding:12px;margin:0 0 10px;border:1px solid #d1d5db;border-radius:8px;font-size:15px;color:#111;background:#fff';
      box.innerHTML = '<form style="width:340px;max-width:92vw;background:#fff;border:1px solid #6b7280;border-top:5px solid #1f2937;padding:26px 24px">'
        + '<div style="font-size:20px;font-weight:800;color:#111;margin-bottom:4px;text-align:center">아구구 매니저</div><div style="font-size:13px;color:#555;margin-bottom:18px;text-align:center">매니저 전용 화면입니다</div>'
        + '<label for="mgr-em" style="font-size:12px;color:#555">이메일</label><input id="mgr-em" type="email" autocomplete="username" required style="' + I + '">'
        + '<label for="mgr-pw" style="font-size:12px;color:#555">비밀번호</label><input id="mgr-pw" type="password" autocomplete="current-password" required style="' + I + '">'
        + '<button type="submit" style="width:100%;padding:13px;border:0;border-radius:8px;background:#15803d;color:#fff;font-size:15px;font-weight:700;cursor:pointer">로그인</button>'
        + '<div role="alert" style="min-height:18px;margin-top:12px;font-size:13px;line-height:1.5;color:#b91c1c"></div></form>';
      box.querySelector('form').addEventListener('submit', function (e) { e.preventDefault(); login(); });
      document.body.appendChild(box);
    }
    box.style.display = 'flex'; say(msg || ''); box.querySelector('#mgr-em').focus();
  }
  function say(t) { box.querySelector('[role=alert]').textContent = t; }
  function login() {
    var btn = box.querySelector('button'), pw = box.querySelector('#mgr-pw'); btn.disabled = true; btn.textContent = '확인 중…'; say('');
    auth('token?grant_type=password', { email: box.querySelector('#mgr-em').value.trim(), password: pw.value })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(r.status === 429 ? '시도가 너무 많습니다. 잠시 후 다시 해주세요.' : /not confirmed/i.test(JSON.stringify(j)) ? '이메일 인증이 안 된 계정입니다.' : '이메일 또는 비밀번호가 올바르지 않습니다.'); keep(j); }); })
      .then(isManager).then(function (ok) { if (ok !== true) { quit(); throw new Error('매니저로 등록되지 않은 계정입니다.'); } pw.value = ''; enter(); })
      .catch(function (e) { say(e.message === 'Failed to fetch' ? '인터넷 연결을 확인해 주세요.' : e.message); })
      .then(function () { btn.disabled = false; btn.textContent = '로그인'; });
  }
  var waiting = [];
  function enter() { if (box) box.style.display = 'none'; if (!started) { started = true; onReady && onReady(); waiting.splice(0).forEach(function (f) { f(); }); } }
  function quit() { if (ses) auth('logout?scope=local', {}, ses.at).catch(function () {}); keep(null); }
  window.MGR = {
    start: function (cb) {
      onReady = cb;
      fresh().then(function (ok) { return ok ? isManager() : false; }).then(function (ok) { if (ok === true) enter(); else { keep(null); show(''); } })
        .catch(function () { show('서버 확인에 실패했습니다. 다시 로그인해 주세요.'); });
    },
    logout: function () { quit(); location.reload(); },
    email: function () { return ses ? ses.email : ''; },
    fetch: window.fetch,
    ready: function (cb) { started ? cb() : waiting.push(cb); },
    // 비밀번호 바꾸기 (지금 비밀번호가 맞는지 먼저 확인한다)
    changePassword: function (cur, next) {
      return auth('token?grant_type=password', { email: ses.email, password: cur }).then(function (r) {
        if (!r.ok) throw new Error(r.status === 429 ? '시도가 너무 많습니다. 잠시 후 다시 해주세요.' : '지금 비밀번호가 맞지 않습니다.');
        return r.json();
      }).then(function (j) { keep(j); return rawFetch(URL_ + '/auth/v1/user', { method: 'PUT', headers: { apikey: KEY, Authorization: 'Bearer ' + ses.at, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: next }) }); })
        .then(function (r) { if (r.ok) return true; return r.json().catch(function () { return {}; }).then(function (e) { throw new Error(/same|different/i.test(e.msg || e.message || '') ? '지금과 다른 비밀번호를 넣어주세요.' : '변경 실패: ' + (e.msg || e.message || r.status)); }); });
    }
  };
  setInterval(function () { if (ses) fresh().then(function (ok) { if (!ok && !ses && started) show('로그인이 만료됐습니다. 다시 로그인해 주세요.'); }); }, 30000);
})();
