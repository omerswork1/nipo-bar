// Personal page: wallet, my tickets (view, sell back with a confirmation), buy more. Needs app.js (window.Nipo).
(function () {
  'use strict';
  var N = window.Nipo, h = N.h, bi = N.bi, $ = function (id) { return document.getElementById(id); };
  var state = { tickets: [], loaded: false };
  var MAX = 1000;
  var num = function (n) { return new Intl.NumberFormat('en').format(n); };
  var fDate = {
    he: N.fmt('he-IL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    en: N.fmt('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  };
  function whenOf(iso) { var d = new Date(iso); return bi(fDate.he.format(d), fDate.en.format(d)); }
  var title = function (s) { return bi(s.title.he, s.title.en); };
  var plain = function (s) { return N.lang() === 'he' ? s.title.he : s.title.en; };

  var tDlg = $('ticketdlg'), sDlg = $('selldlg');
  [tDlg, sDlg].forEach(function (d) { d.addEventListener('click', function (e) { if (e.target === d) N.closeDlg(d); }); });

  // a barcode-looking strip drawn from the code, so each ticket looks different (decorative)
  function barcode(code) {
    var bars = h('div', { class: 'barcode', 'aria-hidden': 'true' });
    for (var i = 0; i < code.length * 3; i++) {
      var c = code.charCodeAt(i % code.length) + i * 7;
      bars.appendChild(h('i', { style: 'width:' + (1 + (c % 4)) + 'px' }));
    }
    return bars;
  }

  function showTicket(t) {
    var box = $('ticket-box'); N.clear(box);
    var s = t.show;
    box.appendChild(h('div', { class: 'ticket', style: '--h:' + s.hue },
      h('div', { class: 'poster', style: '--h:' + s.hue }, h('b', null, s.glyph)),
      h('div', { class: 'stub' },
        h('h4', null, title(s)),
        h('div', { class: 'row' }, h('span', null, whenOf(s.startsAt)), h('span', null, num(t.price) + ' ', bi('מטבעות', 'coins'))),
        barcode(t.code), h('div', { class: 'code' }, t.code))));
    N.openDlg(tDlg);
  }

  function askSell(t) {
    var s = t.show;
    N.clear($('sell-sum'));
    $('sell-sum').appendChild(h('span', null,
      bi('למכור את הכרטיס ל', 'Sell your ticket for '), title(s), bi(' ולקבל ' + num(t.price) + ' מטבעות בחזרה?', ' and get ' + num(t.price) + ' coins back?')));
    N.say($('sell-msg'), '');
    var ok = $('sell-ok'); ok.disabled = false;
    ok.onclick = function () {
      ok.disabled = true;
      N.api('DELETE', '/tickets/' + t.id).then(function (r) {
        N.setBalance(r.balance); N.closeDlg(sDlg);
        N.say($('me-msg'), 'ok', bi('הכרטיס נמכר. חזרו ' + num(r.refunded) + ' מטבעות', 'Ticket sold. ' + num(r.refunded) + ' coins refunded'));
        return load();
      }).catch(function (e) {
        N.say($('sell-msg'), 'err', N.errText(e.code)); ok.disabled = false;
        if (e.code === 'already_sold' || e.code === 'show_started') load();
      });
    };
    N.openDlg(sDlg);
  }

  function load() {
    if (!N.user()) { state.tickets = []; state.loaded = true; render(); return Promise.resolve(); }
    return N.api('GET', '/tickets').then(function (r) { state.tickets = r.tickets; state.loaded = true; })
      .catch(function (e) { N.say($('me-msg'), 'err', N.errText(e.code)); }).then(render);
  }

  function topup(amount) {
    N.api('POST', '/wallet/topup', { amount: amount }).then(function (r) {
      N.setBalance(r.balance); N.say($('me-msg'), 'ok', bi('נוספו ' + num(amount) + ' מטבעות', num(amount) + ' coins added'));
    }).catch(function (e) { N.say($('me-msg'), 'err', N.errText(e.code)); });
  }

  function wallet(u) {
    var room = MAX - (u.balance || 0), bal = u.balance || 0;
    var btns = [100, 250, 500].map(function (a) {
      return h('button', { class: 'btn ghost', type: 'button', dir: 'ltr', disabled: a > room, onclick: function () { topup(a); } }, '+' + num(a));
    });
    btns.push(h('button', { class: 'btn', type: 'button', disabled: room <= 0, onclick: function () { topup(room); } }, bi('מילוי עד ' + num(MAX), 'Fill to ' + num(MAX))));
    return h('div', { class: 'card' }, h('h3', null, bi('הארנק שלי', 'My wallet')),
      h('div', { class: 'wallet-bal' }, h('b', null, num(bal)), h('small', null, bi('מטבעות', 'coins'))),
      h('p', { class: 'wallet-note' }, bi('כסף מדומה, לא אמיתי. אפשר להחזיק עד ' + num(MAX) + '.', 'Fake money, not real. You can hold up to ' + num(MAX) + '.')),
      h.apply(null, ['div', { class: 'topups' }].concat(btns)));
  }

  function tickets() {
    var list = h('ul', { class: 'tix' });
    state.tickets.forEach(function (t) {
      var s = t.show;
      list.appendChild(h('li', { class: t.canSell ? '' : 'off' },
        h('div', { class: 'poster', style: '--h:' + s.hue }, h('b', null, s.glyph)),
        h('div', { class: 'info' }, h('b', null, title(s)), h('span', null, whenOf(s.startsAt)), h('span', { dir: 'ltr', style: 'text-align:start' }, t.code),
          h('div', { class: 'acts' },
            h('button', { class: 'btn ghost small', type: 'button', onclick: function () { showTicket(t); } }, bi('הצגת כרטיס', 'View ticket')),
            t.canSell ? h('button', { class: 'btn ghost small danger', type: 'button', onclick: function () { askSell(t); } }, bi('מכירה חזרה', 'Sell back'))
              : h('span', { class: 'tag' }, bi('ההופעה התחילה', 'Show started'))))));
    });
    return h('div', { class: 'card' }, h('h3', null, bi('הכרטיסים שלי', 'My tickets')),
      state.tickets.length ? list : h('p', { class: 'empty' }, bi('אין כרטיסים עדיין', 'No tickets yet')),
      h('div', { class: 'mine-actions' }, h('a', { class: 'btn', href: 'shows.html' }, state.tickets.length ? bi('קנו עוד כרטיסים', 'Buy more tickets') : bi('לכל ההופעות', 'Browse shows'))));
  }

  function render() {
    var root = $('me-root'); if (!root) return; N.clear(root);
    var u = N.user();
    if (!u) {
      root.appendChild(h('div', { class: 'card res-gate' }, h('p', null, bi('כדי לראות את הכרטיסים והארנק צריך להתחבר.', 'Log in to see your wallet and tickets.')),
        h('div', { class: 'cta' }, h('button', { class: 'btn', type: 'button', onclick: function () { N.showAuth('login'); } }, bi('התחברות', 'Log in')),
          ' ', h('button', { class: 'btn ghost', type: 'button', onclick: function () { N.showAuth('register'); } }, bi('יצירת חשבון', 'Create account')))));
      return;
    }
    root.appendChild(h('div', { class: 'me-grid' }, wallet(u), tickets()));
  }

  var lastUser = null;
  N.onRender(function () { var u = N.user(); var id = u && u.id; if (id !== lastUser) { lastUser = id; load(); } else render(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && N.user()) load(); });
})();
