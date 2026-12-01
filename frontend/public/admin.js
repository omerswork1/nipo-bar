// Admin: list, edit and remove every reservation. All checks are enforced by the API; this page only calls it.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var TZ = 'Asia/Jerusalem';
  function h(tag, attrs) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'class') el.className = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) el.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c == null || c === false) continue; el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return el;
  }
  function bi(he, en) { var f = document.createDocumentFragment(); f.appendChild(h('span', { 'data-he': true }, he)); f.appendChild(h('span', { 'data-en': true }, en)); return f; }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function say(el, kind, content) { clear(el); el.className = 'msg' + (kind ? ' ' + kind : ''); if (content) el.appendChild(content); }

  var ERR = {
    bad_credentials: ['שם משתמש או סיסמה שגויים', 'Wrong username or password'],
    rate_limited: ['יותר מדי ניסיונות. נסו שוב מאוחר יותר', 'Too many attempts. Try again later'],
    forbidden: ['לחשבון הזה אין הרשאת ניהול', 'This account is not an admin'],
    unauthenticated: ['צריך להתחבר', 'Please log in'],
    slot_full: ['השעה מלאה', 'That time is full'],
    already_booked_that_night: ['למשתמש כבר יש הזמנה בלילה הזה', 'That user already has a booking that night'],
    slot_in_past: ['השעה כבר עברה', 'That time has passed'],
    reservation_cancelled: ['ההזמנה בוטלה', 'The reservation is cancelled'],
    reservation_in_past: ['ההזמנה כבר התחילה', 'The reservation has already started'],
    not_found: ['ההזמנה לא נמצאה', 'Reservation not found'],
    network: ['אין חיבור לשרת', 'Cannot reach the server'],
    username_taken: ['שם המשתמש תפוס', 'That username is taken'],
    invalid_username: ['שם משתמש לא תקין (3 עד 64 תווים)', 'Invalid username (3 to 64 characters)'],
    invalid_name: ['נדרש שם (עד 80 תווים)', 'Enter a name (up to 80 characters)'],
    invalid_password: ['הסיסמה צריכה להיות 8 עד 128 תווים', 'Password must be 8 to 128 characters'],
    invalid_admin: ['ערך הרשאה לא תקין', 'Invalid role value'],
    cannot_delete_self: ['אי אפשר למחוק את החשבון שלך מכאן', 'You cannot delete your own account here'],
    cannot_demote_self: ['אי אפשר להסיר הרשאות ניהול מעצמך', 'You cannot remove your own admin role'],
    already_sold: ['אחד הכרטיסים כבר לא פעיל', 'One of the tickets is no longer active'],
    invalid_ids: ['בחירה לא תקינה', 'Invalid selection'],
    internal: ['שגיאה בשרת', 'Server error'],
  };
  function errText(code) { var e = ERR[code] || ERR.internal; return bi(e[0], e[1]); }

  function api(method, path, body) {
    var opt = { method: method, credentials: 'same-origin', headers: { 'X-Nipo': '1' } };
    if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch('/api' + path, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.ok) return j;
        var e = new Error(j.error || 'internal'); e.code = e.message; e.status = r.status; throw e;
      });
    }, function () { var e = new Error('network'); e.code = 'network'; throw e; });
  }

  var fTime = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var fDay = { he: new Intl.DateTimeFormat('he-IL', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }), en: new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }) };
  var night = function (n) { return new Date(n + 'T12:00:00Z'); };
  var dayLabel = function (n) { return bi(fDay.he.format(night(n)), fDay.en.format(night(n))); };

  var state = { user: null, rows: [], users: [], tickets: [], tStatus: 'valid', tUser: '', tTitle: '', tab: 'reservations', when: 'upcoming', status: '', night: '' };
  var fDate = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });
  var root = $('root'), msg = $('msg'), dlg = $('editdlg');

  // ---- login
  function renderLogin() {
    $('logout').hidden = true; clear(root);
    var username = h('input', { id: 'a-username', type: 'text', autocomplete: 'username', dir: 'ltr', required: true });
    var pass = h('input', { id: 'a-pass', type: 'password', autocomplete: 'current-password', dir: 'ltr', required: true });
    var err = h('p', { class: 'msg', role: 'alert' });
    var form = h('form', { class: 'card login', onsubmit: function (e) {
      e.preventDefault();
      api('POST', '/auth/login', { username: username.value, password: pass.value }).then(function (r) {
        if (!r.user.isAdmin) return api('POST', '/auth/logout', {}).then(function () { say(err, 'err', errText('forbidden')); });
        state.user = r.user; load();
      }).catch(function (x) { say(err, 'err', errText(x.code)); });
    } },
      h('div', { class: 'field' }, h('label', { for: 'a-username' }, bi('שם משתמש', 'Username')), username),
      h('div', { class: 'field' }, h('label', { for: 'a-pass' }, bi('סיסמה', 'Password')), pass),
      h('button', { class: 'btn', type: 'submit' }, bi('כניסה', 'Log in')), err);
    root.appendChild(form); username.focus();
  }

  // ---- list
  function select(id, opts, value, onchange) {
    var s = h('select', { id: id, onchange: function () { onchange(s.value); } });
    opts.forEach(function (o) { var el = h('option', { value: o[0] }, o[1]); if (o[0] === value) el.selected = true; s.appendChild(el); });
    return s;
  }
  function tabsEl() {
    function tab(id, he, en) { return h('button', { class: 'tabbtn', type: 'button', role: 'tab', 'aria-selected': String(state.tab === id), onclick: function () { state.tab = id; say(msg, ''); load(); } }, bi(he, en)); }
    return h('div', { class: 'tabs', role: 'tablist' }, tab('reservations', 'הזמנות', 'Reservations'), tab('users', 'משתמשים', 'Users'), tab('tickets', 'כרטיסים', 'Tickets'));
  }
  function render() {
    var ae = document.activeElement, keep = ae && ae.id && root.contains(ae) ? { id: ae.id, at: ae.selectionStart } : null; // keep typing in the search boxes
    $('logout').hidden = false; clear(root); root.appendChild(tabsEl());
    if (state.tab === 'users') renderUsers(); else if (state.tab === 'tickets') renderTickets(); else renderReservations();
    if (keep) { var el = $(keep.id); if (el) { el.focus(); try { el.setSelectionRange(keep.at, keep.at); } catch (e) {} } }
  }
  function renderReservations() {
    var L = function (he, en) { return document.documentElement.lang === 'en' ? en : he; };
    var nights = Array.from(new Set(state.rows.map(function (r) { return r.night; }))).sort();
    if (state.night && nights.indexOf(state.night) < 0) nights.push(state.night);
    var bar = h('div', { class: 'bar' },
      h('div', { class: 'field' }, h('label', { for: 'f-when' }, bi('מתי', 'When')), select('f-when', [['upcoming', L('עתידיות', 'Upcoming')], ['past', L('עברו', 'Past')], ['all', L('הכל', 'All')]], state.when, function (v) { state.when = v; load(); })),
      h('div', { class: 'field' }, h('label', { for: 'f-status' }, bi('סטטוס', 'Status')), select('f-status', [['', L('הכל', 'All')], ['active', L('פעילות', 'Active')], ['cancelled', L('בוטלו', 'Cancelled')]], state.status, function (v) { state.status = v; load(); })),
      h('div', { class: 'field' }, h('label', { for: 'f-night' }, bi('לילה', 'Night')), select('f-night', [['', L('הכל', 'All')]].concat(nights.map(function (n) { return [n, fDay[document.documentElement.lang === 'en' ? 'en' : 'he'].format(night(n))]; })), state.night, function (v) { state.night = v; load(); })),
      h('button', { class: 'btn ghost small', type: 'button', onclick: load }, bi('רענון', 'Refresh')),
      h('span', { class: 'count' }, bi(state.rows.length + ' הזמנות', state.rows.length + ' reservations')));
    var tbody = h('tbody');
    state.rows.forEach(function (r) {
      var active = r.status === 'active';
      tbody.appendChild(h('tr', { class: active ? '' : 'off' },
        h('td', { class: 'num' }, String(r.id)),
        h('td', null, dayLabel(r.night)),
        h('td', { dir: 'ltr' }, fTime.format(new Date(r.slot))),
        h('td', null, h('div', { class: 'who' }, h('span', null, r.user.name), h('small', { dir: 'ltr' }, r.user.username))),
        h('td', null, h('span', { class: 'pill' + (active ? ' ok' : '') }, active ? bi('פעילה', 'Active') : bi('בוטלה', 'Cancelled'))),
        h('td', null, h('div', { class: 'acts' },
          h('button', { class: 'btn ghost small', type: 'button', disabled: !r.canModify, onclick: function () { openEdit(r); } }, bi('עריכה', 'Edit')),
          h('button', { class: 'btn ghost small danger', type: 'button', onclick: function () { remove(r); } }, bi('מחיקה', 'Delete'))))));
    });
    var table = h('table', { class: 'res' },
      h('thead', null, h.apply(null, ['tr', null].concat(['#', bi('לילה', 'Night'), bi('שעה', 'Time'), bi('אורח', 'Guest'), bi('סטטוס', 'Status'), ''].map(function (x) { return h('th', null, x); })))), tbody);
    root.appendChild(bar);
    root.appendChild(state.rows.length ? h('div', { class: 'tw' }, table) : h('p', { class: 'empty' }, bi('אין הזמנות להצגה', 'No reservations to show')));
  }

  function fail(x) { if (x.status === 401 || x.status === 403) { state.user = null; renderLogin(); } else say(msg, 'err', errText(x.code)); }
  function load() { return state.tab === 'users' ? loadUsers() : state.tab === 'tickets' ? loadTickets() : loadReservations(); }
  function loadReservations() {
    var qs = [];
    if (state.when !== 'all') qs.push('when=' + state.when);
    if (state.status) qs.push('status=' + state.status);
    if (state.night) qs.push('night=' + state.night);
    return api('GET', '/admin/reservations' + (qs.length ? '?' + qs.join('&') : '')).then(function (r) { state.rows = r.reservations; render(); })
      .catch(fail);
  }

  // ---- tickets: grouped by buyer and show, searchable, refund all or some of a group
  var STATUS = { valid: ['פעיל', 'Active', 'ok'], sold: ['נמכר חזרה', 'Sold back', ''], cancelled: ['בוטל', 'Cancelled', ''] };
  var fStamp = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var langKey = function () { return document.documentElement.lang === 'en' ? 'en' : 'he'; };
  var nis = function () { return bi('ש"ח', 'NIS'); };
  var count = function (n) { return bi(n === 1 ? 'כרטיס אחד' : n + ' כרטיסים', n === 1 ? '1 ticket' : n + ' tickets'); };
  var rdlg = $('refunddlg'), searchTimer = null;

  function loadTickets() {
    var qs = [];
    if (state.tStatus) qs.push('status=' + state.tStatus);
    if (state.tUser.trim()) qs.push('user=' + encodeURIComponent(state.tUser.trim()));
    if (state.tTitle.trim()) qs.push('title=' + encodeURIComponent(state.tTitle.trim()));
    return api('GET', '/admin/tickets' + (qs.length ? '?' + qs.join('&') : '')).then(function (r) { state.tickets = r.tickets; render(); }).catch(fail);
  }
  function groupTickets() {
    var by = {}, out = [];
    state.tickets.forEach(function (t) {
      var k = t.user.username + '|' + t.show.id + '|' + t.status, g = by[k];
      if (!g) { g = by[k] = { user: t.user, show: t.show, status: t.status, tickets: [], total: 0 }; out.push(g); }
      g.tickets.push(t); g.total += t.price;
    });
    return out;
  }
  function searchField(id, he, en, key) {
    var input = h('input', { id: id, type: 'search', value: state[key], autocomplete: 'off', maxlength: '80', oninput: function () {
      state[key] = input.value; clearTimeout(searchTimer); searchTimer = setTimeout(loadTickets, 300);
    } });
    return h('div', { class: 'field' }, h('label', { for: id }, bi(he, en)), input);
  }
  function renderTickets() {
    var L = function (he, en) { return langKey() === 'en' ? en : he; };
    var groups = groupTickets();
    var bar = h('div', { class: 'bar' },
      h('div', { class: 'field' }, h('label', { for: 'f-tstatus' }, bi('סטטוס', 'Status')), select('f-tstatus', [['valid', L('פעילים', 'Active')], ['sold', L('נמכרו חזרה', 'Sold back')], ['cancelled', L('בוטלו', 'Cancelled')], ['', L('הכל', 'All')]], state.tStatus, function (v) { state.tStatus = v; load(); })),
      searchField('f-tuser', 'חיפוש משתמש', 'Search user', 'tUser'),
      searchField('f-ttitle', 'חיפוש הופעה', 'Search show', 'tTitle'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: load }, bi('רענון', 'Refresh')),
      h('span', { class: 'count' }, bi(groups.length + ' קבוצות · ' + state.tickets.length + ' כרטיסים', groups.length + ' groups · ' + state.tickets.length + ' tickets')));
    var tbody = h('tbody');
    groups.forEach(function (g) {
      var st = STATUS[g.status], active = g.status === 'valid', n = g.tickets.length;
      tbody.appendChild(h('tr', { class: active ? '' : 'off' },
        h('td', null, h('div', { class: 'who' }, h('span', null, bi(g.show.title.he, g.show.title.en)), h('small', { dir: 'ltr' }, fStamp.format(new Date(g.show.startsAt))))),
        h('td', null, h('div', { class: 'who' }, h('span', null, g.user.name), h('small', { dir: 'ltr' }, g.user.username))),
        h('td', null, h('div', { class: 'who' }, h('span', null, count(n)), h('small', { dir: 'ltr' }, g.tickets.map(function (t) { return t.code; }).join(', ')))),
        h('td', null, String(g.total), ' ', nis()),
        h('td', null, h('span', { class: 'pill' + (st[2] ? ' ' + st[2] : '') }, bi(st[0], st[1]))),
        h('td', null, h('div', { class: 'acts' },
          h('button', { class: 'btn ghost small danger', type: 'button', disabled: !active, onclick: function () { askRefund(g); } }, n > 1 ? bi('החזר...', 'Refund...') : bi('ביטול והחזר', 'Cancel & refund'))))));
    });
    var heads = [bi('הופעה', 'Show'), bi('משתמש', 'User'), bi('כרטיסים', 'Tickets'), bi('סכום', 'Total'), bi('סטטוס', 'Status'), ''];
    var table = h('table', { class: 'res' }, h('thead', null, h.apply(null, ['tr', null].concat(heads.map(function (x) { return h('th', null, x); })))), tbody);
    root.appendChild(bar);
    root.appendChild(groups.length ? h('div', { class: 'tw' }, table) : h('p', { class: 'empty' }, bi('אין כרטיסים להצגה', 'No tickets to show')));
  }

  // refund dialog: choose which tickets of the group, see the total, confirm
  function askRefund(g) {
    var chosen = {}; g.tickets.forEach(function (t) { chosen[t.id] = true; });
    var list = $('refund-list'), ok = $('refund-ok'), sum = $('refund-sum'), boxes = [], all = null;
    clear(list); say($('refund-msg'), '');
    function picked() { return g.tickets.filter(function (t) { return chosen[t.id]; }); }
    function refresh() {
      var p = picked(), total = p.reduce(function (a, t) { return a + t.price; }, 0);
      clear(sum);
      sum.appendChild(p.length
        ? h('span', null, bi('להחזיר ', 'Refund '), count(p.length), bi(' ל' + g.user.name + ' (', ' to ' + g.user.name + ' ('), bi(g.show.title.he, g.show.title.en), bi(') בסך ' + total + ' ש"ח?', ') for ' + total + ' NIS?'))
        : h('span', null, bi('בחרו כרטיסים', 'Choose tickets')));
      ok.disabled = !p.length;
      clear(ok); ok.appendChild(p.length > 1 ? bi('כן, להחזיר ' + p.length, 'Yes, refund ' + p.length) : bi('כן, להחזיר', 'Yes, refund'));
      if (all) all.checked = p.length === g.tickets.length;
    }
    if (g.tickets.length > 1) {
      all = h('input', { type: 'checkbox', checked: true, onchange: function () {
        g.tickets.forEach(function (t) { chosen[t.id] = all.checked; }); boxes.forEach(function (b) { b.checked = all.checked; }); refresh();
      } });
      list.appendChild(h('label', { class: 'all' }, all, h('span', null, bi('כל הכרטיסים', 'All tickets'))));
      g.tickets.forEach(function (t) {
        var b = h('input', { type: 'checkbox', checked: true, onchange: function () { chosen[t.id] = b.checked; refresh(); } });
        boxes.push(b);
        list.appendChild(h('label', null, b, h('span', { class: 'c' }, t.code), h('span', { class: 'p' }, t.price + ' ', nis())));
      });
    }
    refresh();
    ok.onclick = function () {
      var ids = picked().map(function (t) { return t.id; });
      if (!ids.length) return;
      ok.disabled = true;
      api('POST', '/admin/tickets/refund', { ids: ids }).then(function (r) {
        rdlg.close();
        return load().then(function () { say(msg, 'ok', bi(r.cancelled + ' כרטיסים בוטלו, הוחזרו ' + r.refunded + ' ש"ח', r.cancelled + ' ticket(s) cancelled, ' + r.refunded + ' NIS refunded')); });
      }).catch(function (x) {
        say($('refund-msg'), 'err', errText(x.code)); ok.disabled = false;
        if (x.code === 'already_sold' || x.code === 'not_found') load();
      });
    };
    if (rdlg.showModal) rdlg.showModal(); else rdlg.setAttribute('open', '');
  }
  rdlg.addEventListener('click', function (ev) { if (ev.target === rdlg) rdlg.close(); });

  // ---- users
  function loadUsers() { return api('GET', '/admin/users').then(function (r) { state.users = r.users; render(); }).catch(fail); }
  function renderUsers() {
    var tbody = h('tbody');
    state.users.forEach(function (u) {
      var me = u.id === state.user.id;
      tbody.appendChild(h('tr', null,
        h('td', { class: 'num' }, String(u.id)),
        h('td', null, u.name, me && h('small', { class: 'tag', style: 'margin-inline-start:8px' }, bi('(אתם)', '(you)'))),
        h('td', { dir: 'ltr' }, u.username),
        h('td', null, h('span', { class: 'pill' + (u.isAdmin ? ' ok' : '') }, u.isAdmin ? bi('מנהל', 'Admin') : bi('משתמש', 'User'))),
        h('td', null, String(u.upcoming)),
        h('td', { dir: 'ltr' }, fDate.format(new Date(u.createdAt))),
        h('td', null, h('div', { class: 'acts' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: function () { openUser(u); } }, bi('עריכה', 'Edit')),
          h('button', { class: 'btn ghost small danger', type: 'button', disabled: me, onclick: function () { removeUser(u); } }, bi('מחיקה', 'Delete'))))));
    });
    var heads = ['#', bi('שם', 'Name'), bi('שם משתמש', 'Username'), bi('תפקיד', 'Role'), bi('הזמנות עתידיות', 'Upcoming'), bi('הצטרף', 'Joined'), ''];
    var table = h('table', { class: 'res' }, h('thead', null, h.apply(null, ['tr', null].concat(heads.map(function (x) { return h('th', null, x); })))), tbody);
    root.appendChild(h('div', { class: 'bar' }, h('button', { class: 'btn ghost small', type: 'button', onclick: load }, bi('רענון', 'Refresh')),
      h('span', { class: 'count' }, bi(state.users.length + ' משתמשים', state.users.length + ' users'))));
    root.appendChild(h('div', { class: 'tw' }, table));
  }
  function removeUser(u) {
    var en = document.documentElement.lang === 'en';
    var q = en ? 'Delete user ' + u.username + ' and their ' + u.upcoming + ' upcoming reservation(s)? This cannot be undone.' : 'למחוק את המשתמש ' + u.username + ' ואת ' + u.upcoming + ' ההזמנות העתידיות שלו? אי אפשר לבטל.';
    if (!confirm(q)) return;
    api('DELETE', '/admin/users/' + u.id).then(load).then(function () { say(msg, 'ok', bi('המשתמש נמחק', 'User deleted')); }).catch(fail);
  }
  var udlg = $('userdlg'), editingUser = null;
  function openUser(u) {
    editingUser = u; say($('user-msg'), '');
    $('user-name').value = u.name; $('user-username').value = u.username; $('user-pass').value = '';
    $('user-admin').checked = u.isAdmin; $('user-admin').disabled = u.id === state.user.id;
    if (udlg.showModal) udlg.showModal(); else udlg.setAttribute('open', '');
  }
  $('user-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var u = editingUser, body = {};
    if ($('user-name').value !== u.name) body.name = $('user-name').value;
    if ($('user-username').value.trim().toLowerCase() !== u.username) body.username = $('user-username').value;
    if ($('user-pass').value) body.newPassword = $('user-pass').value;
    if ($('user-admin').checked !== u.isAdmin) body.isAdmin = $('user-admin').checked;
    if (!Object.keys(body).length) { udlg.close(); return; }
    api('PATCH', '/admin/users/' + u.id, body).then(function () { udlg.close(); return load(); })
      .then(function () { say(msg, 'ok', bi('המשתמש עודכן', 'User updated')); })
      .catch(function (x) { say($('user-msg'), 'err', errText(x.code)); });
  });
  udlg.addEventListener('click', function (ev) { if (ev.target === udlg) udlg.close(); });

  // ---- delete
  function remove(r) {
    var q = document.documentElement.lang === 'en' ? 'Delete reservation #' + r.id + ' for ' + r.user.name + '? This cannot be undone.' : 'למחוק את הזמנה #' + r.id + ' של ' + r.user.name + '? אי אפשר לבטל.';
    if (!confirm(q)) return;
    api('DELETE', '/admin/reservations/' + r.id).then(load).then(function () { say(msg, 'ok', bi('ההזמנה נמחקה', 'Reservation deleted')); })
      .catch(function (x) { say(msg, 'err', errText(x.code)); });
  }

  // ---- edit
  var editing = null;
  function fillTimes(selected) {
    var sel = $('edit-time'); clear(sel);
    return api('GET', '/slots?night=' + $('edit-night').value).then(function (r) {
      r.slots.forEach(function (s) {
        var mine = s.start === editing.slot, full = s.left === 0 && !mine;
        var o = h('option', { value: s.start, disabled: s.past || full }, fTime.format(new Date(s.start)) + (mine ? ' (current)' : s.past ? ' (passed)' : full ? ' (full)' : ' (' + s.left + ' left)'));
        if (s.start === selected) o.selected = true; sel.appendChild(o);
      });
    });
  }
  function openEdit(r) {
    editing = r; say($('edit-msg'), '');
    $('edit-who').textContent = r.user.name + ' · ' + r.user.username;
    api('GET', '/nights').then(function (n) {
      var list = n.nights.slice(); if (list.indexOf(r.night) < 0) list.unshift(r.night);
      var sel = $('edit-night'); clear(sel);
      list.forEach(function (x) { var o = h('option', { value: x }, fDay.en.format(night(x))); if (x === r.night) o.selected = true; sel.appendChild(o); });
      return fillTimes(r.slot);
    }).then(function () { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); });
  }
  $('edit-night').addEventListener('change', function () { fillTimes(null); });
  $('edit-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var slot = $('edit-time').value; if (!slot) return;
    api('PATCH', '/admin/reservations/' + editing.id, { slot: slot }).then(function () { dlg.close(); return load(); })
      .then(function () { say(msg, 'ok', bi('ההזמנה עודכנה', 'Reservation updated')); })
      .catch(function (x) { say($('edit-msg'), 'err', errText(x.code)); if (x.code === 'slot_full') fillTimes(null); });
  });
  document.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { b.closest('dialog').close(); }); });
  dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });

  $('logout').addEventListener('click', function () { api('POST', '/auth/logout', {}).catch(function () {}).then(function () { state.user = null; renderLogin(); }); });
  new MutationObserver(function () { if (state.user) render(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });

  api('GET', '/me').then(function (r) { if (r.user.isAdmin) { state.user = r.user; return load(); } renderLogin(); }, renderLogin);
})();
