// Login, account and reservations. Talks to /api (same origin, proxied by nginx). No user text goes through innerHTML.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var TZ = 'Asia/Jerusalem';

  // ---- tiny helpers
  function h(tag, attrs) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'class') el.className = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null || c === false) continue;
      el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }
  // a Hebrew/English pair, switched by the same CSS as the rest of the page
  function bi(he, en) {
    var f = document.createDocumentFragment();
    f.appendChild(h('span', { 'data-he': true }, he));
    f.appendChild(h('span', { 'data-en': true }, en));
    return f;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  var lang = function () { return document.documentElement.lang === 'en' ? 'en' : 'he'; };

  var ERR = {
    unauthenticated: ['צריך להתחבר', 'Please log in'],
    bad_credentials: ['שם משתמש או סיסמה שגויים', 'Wrong username or password'],
    rate_limited: ['יותר מדי ניסיונות. נסו שוב בעוד כמה דקות', 'Too many attempts. Try again in a few minutes'],
    username_taken: ['שם המשתמש תפוס', 'That username is taken'],
    invalid_username: ['שם משתמש לא תקין: 3 עד 64 תווים, אותיות, ספרות ו-._@+-', 'Invalid username: 3 to 64 characters, letters, digits and . _ @ + -'],
    invalid_name: ['נדרש שם (עד 80 תווים)', 'Enter a name (up to 80 characters)'],
    invalid_password: ['הסיסמה צריכה להיות 8 עד 128 תווים', 'Password must be 8 to 128 characters'],
    wrong_password: ['הסיסמה הנוכחית שגויה', 'Current password is wrong'],
    slot_full: ['השעה הזו התמלאה. בחרו שעה אחרת', 'That time just filled up. Pick another'],
    already_booked_that_night: ['כבר יש לכם הזמנה בלילה הזה. אפשר לשנות אותה', 'You already have a booking that night. You can change it'],
    slot_in_past: ['השעה הזו כבר עברה', 'That time has already passed'],
    not_a_slot: ['השעה הזו לא זמינה להזמנה', 'That time cannot be booked'],
    bad_slot: ['שעה לא תקינה', 'Invalid time'],
    too_far: ['אפשר להזמין עד 30 יום מראש', 'You can book up to 30 days ahead'],
    reservation_cancelled: ['ההזמנה כבר בוטלה', 'That reservation is already cancelled'],
    reservation_in_past: ['ההזמנה כבר התחילה ואי אפשר לשנות אותה', 'That reservation has started and cannot be changed'],
    not_found: ['ההזמנה לא נמצאה', 'Reservation not found'],
    too_many_reservations: ['יש יותר מדי הזמנות עתידיות', 'Too many upcoming reservations'],
    csrf: ['הבקשה נדחתה. רעננו את הדף', 'Request rejected. Refresh the page'],
    network: ['אין חיבור לשרת. נסו שוב', 'Cannot reach the server. Try again'],
    internal: ['משהו השתבש אצלנו. נסו שוב', 'Something went wrong on our side. Try again'],
    closed: ['הבר סגור בלילה הזה', 'The bar is closed that night'],
    invalid_amount: ['סכום לא תקין', 'Invalid amount'],
    wallet_limit: ['הארנק מלא: אפשר להחזיק עד 1,000 ש"ח', 'Wallet is full: the limit is 1,000 NIS'],
    insufficient_funds: ['אין מספיק כסף בארנק. אפשר להוסיף בלחיצה אחת', 'Not enough money in the wallet. Topping up takes one click'],
    sold_out: ['אזלו הכרטיסים להופעה הזו', 'This show is sold out'],
    ticket_limit: ['אפשר להחזיק עד 4 כרטיסים לכל הופעה', 'You can hold up to 4 tickets per show'],
    not_enough_seats: ['אין מספיק מקומות פנויים לכמות הזו', 'Not enough seats left for that many tickets'],
    invalid_quantity: ['כמות לא תקינה', 'Invalid quantity'],
    invalid_ids: ['בחירה לא תקינה', 'Invalid selection'],
    show_over: ['ההופעה כבר התחילה', 'That show has already started'],
    show_started: ['ההופעה כבר התחילה ואי אפשר למכור את הכרטיס', 'The show has started, so the ticket cannot be sold back'],
    already_sold: ['הכרטיס כבר נמכר', 'That ticket was already sold'],
  };
  function errText(code) { var e = ERR[code] || ERR.internal; return bi(e[0], e[1]); }
  function say(el, kind, content) { if (!el) return; clear(el); el.className = 'msg' + (kind ? ' ' + kind : ''); if (content) el.appendChild(content); }

  function api(method, path, body) {
    var opt = { method: method, credentials: 'same-origin', headers: { 'X-Nipo': '1' } };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch('/api' + path, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.ok) return j;
        var code = j.error || (r.status >= 500 ? 'internal' : 'bad_request');
        if (r.status === 401 && code === 'unauthenticated' && state.user) { state.user = null; renderAll(); }
        var e = new Error(code); e.code = code; e.status = r.status; throw e;
      });
    }, function () { var e = new Error('network'); e.code = 'network'; throw e; });
  }

  // ---- formatting (always Jerusalem time, whatever the visitor's device says)
  function fmt(locale, opts) { opts.timeZone = TZ; return new Intl.DateTimeFormat(locale, opts); }
  var fTime = fmt('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var fDay = { he: fmt('he-IL', { weekday: 'long', day: 'numeric', month: 'long' }), en: fmt('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) };
  var nightDay = function (night) { return new Date(night + 'T12:00:00Z'); }; // noon UTC is the same calendar day in Jerusalem
  function when(iso, night) {
    var d = new Date(iso);
    return { time: fTime.format(d), he: fDay.he.format(nightDay(night)), en: fDay.en.format(nightDay(night)) };
  }
  function nightLabel(night) {
    return bi(fDay.he.format(nightDay(night)), fDay.en.format(nightDay(night)));
  }

  // ---- small API for the other pages (shows.js, account.js)
  var hooks = [];
  window.Nipo = {
    api: api, h: h, bi: bi, clear: clear, say: say, errText: errText, lang: lang, fmt: fmt, TZ: TZ,
    user: function () { return state.user; },
    showAuth: function (m) { showAuth(m); },
    onRender: function (f) { hooks.push(f); },                 // called whenever the user or language changes
    setBalance: function (n) { if (state.user) { state.user.balance = n; renderAll(); } },
    openDlg: function (d) { openDlg(d); }, closeDlg: function (d) { closeDlg(d); },
  };

  // ---- state
  var state ={ user: null, nights: [], night: null, slots: [], chosen: null, mine: [], editing: null, loading: false };

  // ---- account button + dialogs
  var authDlg = $('authdlg'), accDlg = $('accdlg'), acctBtn = $('acct');

  function openDlg(d) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
  function closeDlg(d) { if (d.close) d.close(); else d.removeAttribute('open'); }
  document.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { closeDlg(b.closest('dialog')); }); });
  [authDlg, accDlg].forEach(function (d) { d.addEventListener('click', function (e) { if (e.target === d) closeDlg(d); }); }); // backdrop click

  var authMode = 'login';
  function setAuthMode(m) {
    authMode = m;
    $('tab-login').setAttribute('aria-selected', String(m === 'login'));
    $('tab-register').setAttribute('aria-selected', String(m === 'register'));
    $('auth-name-field').hidden = m !== 'register';
    $('auth-name').required = m === 'register';
    $('auth-pass').autocomplete = m === 'register' ? 'new-password' : 'current-password';
    $('auth-submit').replaceChildren(m === 'register' ? bi('יצירת חשבון', 'Create account') : bi('התחברות', 'Log in'));
    say($('auth-msg'), '');
  }
  $('tab-login').addEventListener('click', function () { setAuthMode('login'); });
  $('tab-register').addEventListener('click', function () { setAuthMode('register'); });
  function showAuth(mode) { setAuthMode(mode || 'login'); openDlg(authDlg); $('auth-username').focus(); }

  $('auth-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('auth-submit'); btn.disabled = true;
    var body = { username: $('auth-username').value, password: $('auth-pass').value };
    if (authMode === 'register') body.name = $('auth-name').value;
    api('POST', '/auth/' + authMode, body).then(function (r) {
      state.user = r.user; $('auth-pass').value = '';
      closeDlg(authDlg); return loadAll();
    }).catch(function (err) { say($('auth-msg'), 'err', errText(err.code)); })
      .then(function () { btn.disabled = false; });
  });

  // the name goes to the personal page (wallet and tickets); the gear opens account settings
  acctBtn.addEventListener('click', function () {
    if (!state.user) return showAuth('login');
    if (/account\.html$/.test(location.pathname)) window.scrollTo({ top: 0 }); else location.href = 'account.html';
  });
  if ($('settings')) $('settings').addEventListener('click', function () {
    if (!state.user) return;
    $('acc-name').value = state.user.name; $('acc-username').value = state.user.username;
    ['acc-cur', 'acc-new', 'acc-del'].forEach(function (i) { $(i).value = ''; });
    say($('acc-msg'), ''); openDlg(accDlg);
  });

  $('acc-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var body = { name: $('acc-name').value }, cur = $('acc-cur').value;
    if ($('acc-username').value.trim().toLowerCase() !== state.user.username) body.username = $('acc-username').value;
    if ($('acc-new').value) body.newPassword = $('acc-new').value;
    if (cur) body.currentPassword = cur;
    api('PATCH', '/me', body).then(function (r) {
      state.user = r.user; $('acc-cur').value = ''; $('acc-new').value = '';
      say($('acc-msg'), 'ok', bi('נשמר', 'Saved')); renderAll();
    }).catch(function (err) { say($('acc-msg'), 'err', errText(err.code)); });
  });

  $('acc-logout').addEventListener('click', function () {
    api('POST', '/auth/logout', {}).catch(function () {}).then(function () { closeDlg(accDlg); resetUser(); });
  });

  $('acc-delete').addEventListener('click', function () {
    if (!confirm(lang() === 'he' ? 'למחוק את החשבון וכל ההזמנות? אי אפשר לבטל.' : 'Delete your account and all reservations? This cannot be undone.')) return;
    api('DELETE', '/me', { password: $('acc-del').value }).then(function () { closeDlg(accDlg); resetUser(); })
      .catch(function (err) { say($('acc-msg'), 'err', errText(err.code)); });
  });

  function resetUser() { state.user = null; state.mine = []; state.chosen = null; state.editing = null; renderAll(); }

  // ---- data
  function loadNights() {
    return api('GET', '/nights').then(function (r) {
      state.nights = r.nights;
      if (!state.night || state.nights.indexOf(state.night) < 0) state.night = state.nights[0] || null;
    });
  }
  function loadSlots() {
    if (!state.night) { state.slots = []; return Promise.resolve(); }
    return api('GET', '/slots?night=' + encodeURIComponent(state.night)).then(function (r) { state.slots = r.slots; });
  }
  function loadMine() {
    if (!state.user) { state.mine = []; return Promise.resolve(); }
    return api('GET', '/reservations').then(function (r) { state.mine = r.reservations; });
  }
  function loadAll() {
    if (!$('res-root')) { renderAll(); return Promise.resolve(); } // pages without the booking section only need the account button
    state.loading = true;
    return Promise.all([loadNights().then(loadSlots), loadMine()]).catch(function (err) {
      say($('res-msg'), 'err', errText(err.code));
    }).then(function () { state.loading = false; renderAll(); });
  }

  // ---- rendering
  function renderAcct() {
    var al = $('adminlink'); if (al) al.hidden = !(state.user && state.user.isAdmin); // only admins see the link
    var gear = $('settings'); if (gear) gear.hidden = !state.user;
    var bal = $('bal');
    if (bal) { // wallet chip: also the link to the personal page
      bal.hidden = !state.user;
      if (state.user) bal.replaceChildren(h('b', null, new Intl.NumberFormat('en').format(state.user.balance || 0)), h('small', null, bi('ש"ח', 'NIS')));
    }
    acctBtn.className = 'acct' + (state.user ? ' in' : '');
    if (state.user) acctBtn.textContent = state.user.name; else acctBtn.replaceChildren(bi('התחברות', 'Log in'));
  }

  function renderGate(root) {
    root.appendChild(h('div', { class: 'card res-gate' },
      h('p', null, bi('כדי להזמין מקום צריך חשבון. זה לוקח חצי דקה.', 'You need an account to reserve a table. It takes half a minute.')),
      h('div', { class: 'cta' },
        h('button', { class: 'btn', type: 'button', onclick: function () { showAuth('register'); } }, bi('יצירת חשבון', 'Create account')),
        h('button', { class: 'btn ghost', type: 'button', onclick: function () { showAuth('login'); } }, bi('התחברות', 'Log in')))));
  }

  function renderPicker(root) {
    var editing = state.editing && state.mine.filter(function (r) { return r.id === state.editing; })[0];
    var sel = h('select', { id: 'res-night', onchange: function () { state.night = sel.value; state.chosen = null; loadSlots().then(renderAll).catch(function (e) { say($('res-msg'), 'err', errText(e.code)); }); } });
    state.nights.forEach(function (n) {
      var d = nightDay(n), o = h('option', { value: n }, (lang() === 'he' ? fDay.he : fDay.en).format(d));
      if (n === state.night) o.selected = true; sel.appendChild(o);
    });
    var grid = h('div', { class: 'slots', role: 'group', 'aria-label': lang() === 'he' ? 'שעות' : 'Times' });
    state.slots.forEach(function (s) {
      var disabled = s.past || s.left === 0, pressed = state.chosen === s.start;
      var small = s.past ? bi('עבר', 'Passed') : s.left === 0 ? bi('מלא', 'Full') : s.left === 1 ? bi('נשאר מקום אחד', '1 spot left') : bi('נשארו ' + s.left, s.left + ' spots left');
      grid.appendChild(h('button', { type: 'button', class: 'slot' + (s.left === 1 && !disabled ? ' few' : ''), 'aria-pressed': String(pressed), disabled: disabled,
        'data-start': s.start, onclick: function () { state.chosen = s.start; renderAll(); var b = document.querySelector('.slot[data-start="' + s.start + '"]'); if (b) b.focus(); } },
        h('b', null, fTime.format(new Date(s.start))), h('small', null, small)));
    });
    var confirmBtn = h('button', { class: 'btn', type: 'button', disabled: !state.chosen, onclick: submit },
      editing ? bi('שמירת השינוי', 'Save change') : bi('אישור הזמנה', 'Confirm reservation'));
    root.appendChild(h('div', { class: 'card' },
      h('h3', null, editing ? bi('שינוי הזמנה', 'Change reservation') : bi('הזמנה חדשה', 'New reservation')),
      state.nights.length
        ? h('div', null, h('div', { class: 'field' }, h('label', { for: 'res-night' }, bi('לילה', 'Night')), sel), grid,
            h('div', { class: 'dlg-actions' }, confirmBtn, editing && h('button', { class: 'btn ghost', type: 'button', onclick: function () { state.editing = null; state.chosen = null; renderAll(); } }, bi('ביטול שינוי', 'Keep as is'))),
            h('p', { class: 'tag', style: 'margin-top:12px;color:var(--muted);font-size:13px' }, bi('עד 3 הזמנות לכל חצי שעה. הזמנה אחת ללילה.', 'Up to 3 reservations per half hour. One per night.')))
        : h('p', { class: 'empty' }, bi('אין כרגע לילות פתוחים להזמנה', 'No nights open for booking right now'))));
  }

  function renderMine(root) {
    var list = h('ul', { class: 'mine' });
    var shown = state.mine.filter(function (r) { return r.status === 'active'; });
    shown.sort(function (a, b) { return a.slot < b.slot ? -1 : 1; });
    shown.forEach(function (r) {
      var w = when(r.slot, r.night), past = !r.canModify;
      list.appendChild(h('li', { class: past ? 'off' : '' },
        h('div', { class: 'when' }, h('b', null, bi(w.he, w.en)), h('b', { dir: 'ltr' }, w.time)),
        h('span', { class: 'tag ' + (past ? '' : 'ok') }, past ? bi('עבר', 'Past') : bi('מאושר', 'Confirmed')),
        r.canModify && h('div', { class: 'acts' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: function () { state.editing = r.id; state.night = r.night; state.chosen = null; loadSlots().then(renderAll).then(function () { $('reserve').scrollIntoView({ behavior: 'smooth' }); }); } }, bi('שינוי', 'Change')),
          h('button', { class: 'btn ghost small danger', type: 'button', onclick: function () { cancel(r); } }, bi('ביטול', 'Cancel')))));
    });
    root.appendChild(h('div', { class: 'card' }, h('h3', null, bi('ההזמנות שלי', 'My reservations')),
      shown.length ? list : h('p', { class: 'empty' }, bi('אין הזמנות עדיין', 'No reservations yet'))));
  }

  function renderAll() {
    renderAcct();
    hooks.forEach(function (f) { f(); });
    var root = $('res-root'); if (!root) return; clear(root);
    if (!state.user) { renderGate(root); return; }
    var grid = h('div', { class: 'res-grid' }); root.appendChild(grid);
    renderPicker(grid); renderMine(grid);
  }

  // ---- actions
  function submit() {
    if (!state.chosen) return;
    var editing = state.editing, msg = $('res-msg'), done = function (r) {
      var w = when(r.reservation.slot, r.reservation.night);
      state.chosen = null; state.editing = null;
      return loadAll().then(function () { say(msg, 'ok', bi((editing ? 'ההזמנה עודכנה: ' : 'ההזמנה אושרה: ') + w.he + ' ' + w.time, (editing ? 'Updated: ' : 'Confirmed: ') + w.en + ' ' + w.time)); });
    };
    var p = editing ? api('PATCH', '/reservations/' + editing, { slot: state.chosen }) : api('POST', '/reservations', { slot: state.chosen });
    p.then(done).catch(function (err) {
      say(msg, 'err', errText(err.code));
      if (err.code === 'slot_full' || err.code === 'slot_in_past') { state.chosen = null; loadSlots().then(renderAll); }
    });
  }

  function cancel(r) {
    var w = when(r.slot, r.night);
    if (!confirm(lang() === 'he' ? 'לבטל את ההזמנה ל' + w.he + ' ' + w.time + '?' : 'Cancel your reservation on ' + w.en + ' at ' + w.time + '?')) return;
    api('DELETE', '/reservations/' + r.id).then(function () { return loadAll(); })
      .then(function () { say($('res-msg'), 'ok', bi('ההזמנה בוטלה', 'Reservation cancelled')); })
      .catch(function (err) { say($('res-msg'), 'err', errText(err.code)); });
  }

  // numbers on screen go stale while the page sits open: refresh when the tab comes back
  document.addEventListener('visibilitychange', function () { if (!document.hidden && !state.loading) loadAll(); });
  var langObs = new MutationObserver(function () { renderAll(); });
  langObs.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

  document.querySelectorAll('a[href="#reserve"]').forEach(function (a) { a.addEventListener('click', function () { setTimeout(function () { if (!state.user) { var b = $('res-root') && $('res-root').querySelector('button'); if (b) b.focus({ preventScroll: true }); } }, 400); }); });

  // boot: who am I, then what is open
  api('GET', '/me').then(function (r) { state.user = r.user; }, function () {}).then(loadAll);
})();
