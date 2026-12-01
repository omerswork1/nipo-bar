// Personal page: wallet, my tickets grouped by show (view, sell back one or many with a confirmation), buy more. Needs app.js (window.Nipo).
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
  var nis = function () { return bi('ש"ח', 'NIS'); };
  var count = function (n) { return bi(n === 1 ? 'כרטיס אחד' : n + ' כרטיסים', n === 1 ? '1 ticket' : n + ' tickets'); };

  var tDlg = $('ticketdlg'), sDlg = $('selldlg');
  [tDlg, sDlg].forEach(function (d) { d.addEventListener('click', function (e) { if (e.target === d) N.closeDlg(d); }); });

  // tickets of the same show are shown as one group
  function groups() {
    var by = {}, out = [];
    state.tickets.forEach(function (t) {
      var g = by[t.show.id];
      if (!g) { g = by[t.show.id] = { show: t.show, tickets: [], canSell: t.canSell, total: 0 }; out.push(g); }
      g.tickets.push(t); g.total += t.price;
    });
    return out;
  }

  // a barcode-looking strip drawn from the code, so each ticket looks different (decorative)
  function barcode(code) {
    var bars = h('div', { class: 'barcode', 'aria-hidden': 'true' });
    for (var i = 0; i < code.length * 3; i++) {
      var c = code.charCodeAt(i % code.length) + i * 7;
      bars.appendChild(h('i', { style: 'width:' + (1 + (c % 4)) + 'px' }));
    }
    return bars;
  }

  function showTickets(g) {
    var box = $('ticket-box'); N.clear(box);
    g.tickets.forEach(function (t) {
      var s = t.show;
      box.appendChild(h('div', { class: 'ticket', style: '--h:' + s.hue },
        h('div', { class: 'poster', style: '--h:' + s.hue }, h('b', null, s.glyph)),
        h('div', { class: 'stub' },
          h('h4', null, title(s)),
          h('div', { class: 'row' }, h('span', null, whenOf(s.startsAt)), h('span', null, num(t.price) + ' ', nis())),
          barcode(t.code), h('div', { class: 'code' }, t.code))));
    });
    N.openDlg(tDlg);
  }

  // sell dialog: pick which tickets of the show to sell, see the refund, confirm
  function askSell(g) {
    var chosen = {}; g.tickets.forEach(function (t) { chosen[t.id] = true; });
    var list = $('sell-list'), ok = $('sell-ok'); N.clear(list); N.say($('sell-msg'), '');
    var boxes = [], all = null;

    function picked() { return g.tickets.filter(function (t) { return chosen[t.id]; }); }
    function refresh() {
      var p = picked(), sum = p.reduce(function (a, t) { return a + t.price; }, 0);
      N.clear($('sell-sum'));
      $('sell-sum').appendChild(p.length
        ? h('span', null, bi('למכור ', 'Sell '), count(p.length), bi(' ל', ' for '), title(g.show), bi(' ולקבל ' + num(sum) + ' ש"ח בחזרה?', ' and get ' + num(sum) + ' NIS back?'))
        : h('span', null, bi('בחרו כרטיסים למכירה', 'Choose tickets to sell')));
      ok.disabled = !p.length;
      N.clear(ok); ok.appendChild(p.length > 1 ? bi('כן, למכור ' + p.length, 'Yes, sell ' + p.length) : bi('כן, למכור', 'Yes, sell it'));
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
        list.appendChild(h('label', null, b, h('span', { class: 'c' }, t.code), h('span', { class: 'p' }, num(t.price) + ' ', nis())));
      });
    }
    refresh();

    ok.onclick = function () {
      var ids = picked().map(function (t) { return t.id; });
      if (!ids.length) return;
      ok.disabled = true;
      N.api('POST', '/tickets/sell', { ids: ids }).then(function (r) {
        N.setBalance(r.balance); N.closeDlg(sDlg);
        N.say($('me-msg'), 'ok', bi(r.sold === 1 ? 'הכרטיס נמכר. חזרו ' + num(r.refunded) + ' ש"ח' : r.sold + ' כרטיסים נמכרו. חזרו ' + num(r.refunded) + ' ש"ח',
          r.sold === 1 ? 'Ticket sold. ' + num(r.refunded) + ' NIS refunded' : r.sold + ' tickets sold. ' + num(r.refunded) + ' NIS refunded'));
        return load();
      }).catch(function (e) {
        N.say($('sell-msg'), 'err', N.errText(e.code)); ok.disabled = false;
        if (e.code === 'already_sold' || e.code === 'show_started' || e.code === 'not_found') load();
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
      N.setBalance(r.balance); N.say($('me-msg'), 'ok', bi('נוספו ' + num(amount) + ' ש"ח', num(amount) + ' NIS added'));
    }).catch(function (e) { N.say($('me-msg'), 'err', N.errText(e.code)); });
  }

  function wallet(u) {
    var room = MAX - (u.balance || 0), bal = u.balance || 0;
    var btns = [100, 250, 500].map(function (a) {
      return h('button', { class: 'btn ghost', type: 'button', dir: 'ltr', disabled: a > room, onclick: function () { topup(a); } }, '+' + num(a));
    });
    btns.push(h('button', { class: 'btn', type: 'button', disabled: room <= 0, onclick: function () { topup(room); } }, bi('מילוי עד ' + num(MAX), 'Fill to ' + num(MAX))));
    return h('div', { class: 'card' }, h('h3', null, bi('הארנק שלי', 'My wallet')),
      h('div', { class: 'wallet-bal' }, h('b', null, num(bal)), h('small', null, nis())),
      h('p', { class: 'wallet-note' }, bi('כסף מדומה, לא אמיתי. אפשר להחזיק עד ' + num(MAX) + '.', 'Fake money, not real. You can hold up to ' + num(MAX) + '.')),
      h.apply(null, ['div', { class: 'topups' }].concat(btns)));
  }

  function tickets() {
    var gs = groups(), list = h('ul', { class: 'tix' });
    gs.forEach(function (g) {
      var s = g.show, n = g.tickets.length;
      list.appendChild(h('li', { class: g.canSell ? '' : 'off' },
        h('div', { class: 'poster', style: '--h:' + s.hue }, h('b', null, s.glyph), n > 1 ? h('span', { class: 'qty', dir: 'ltr' }, '×' + n) : null),
        h('div', { class: 'info' }, h('b', null, title(s)), h('span', null, whenOf(s.startsAt)),
          h('span', { class: 'total' }, count(n), ' · ' + num(g.total) + ' ', nis()),
          h('div', { class: 'acts' },
            h('button', { class: 'btn ghost small', type: 'button', onclick: function () { showTickets(g); } }, n > 1 ? bi('הצגת כרטיסים', 'View tickets') : bi('הצגת כרטיס', 'View ticket')),
            g.canSell ? h('button', { class: 'btn ghost small danger', type: 'button', onclick: function () { askSell(g); } }, n > 1 ? bi('מכירה חזרה...', 'Sell back...') : bi('מכירה חזרה', 'Sell back'))
              : h('span', { class: 'tag' }, bi('ההופעה התחילה', 'Show started'))))));
    });
    return h('div', { class: 'card' }, h('h3', null, bi('הכרטיסים שלי', 'My tickets')),
      gs.length ? list : h('p', { class: 'empty' }, bi('אין כרטיסים עדיין', 'No tickets yet')),
      h('div', { class: 'mine-actions' }, h('a', { class: 'btn', href: 'shows.html' }, gs.length ? bi('קנו עוד כרטיסים', 'Buy more tickets') : bi('לכל ההופעות', 'Browse shows'))));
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
