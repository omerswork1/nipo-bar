// Shows page: browse shows and buy tickets with the fake wallet. Needs app.js (window.Nipo). No user text goes through innerHTML.
(function () {
  'use strict';
  var N = window.Nipo, h = N.h, bi = N.bi, $ = function (id) { return document.getElementById(id); };
  var state = { shows: [], max: 4, loaded: false, busy: null, qty: {}, focus: null };

  var fDate = {
    he: N.fmt('he-IL', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
    en: N.fmt('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  };
  function whenOf(iso) { var d = new Date(iso); return bi(fDate.he.format(d), fDate.en.format(d)); }
  var num = function (n) { return new Intl.NumberFormat('en').format(n); };

  function load() {
    return N.api('GET', '/shows').then(function (r) { state.shows = r.shows; state.max = r.maxPerShow; state.loaded = true; })
      .catch(function (e) { N.say($('shows-msg'), 'err', N.errText(e.code)); }).then(render);
  }

  function qtyOf(s) { return Math.max(1, Math.min(state.qty[s.id] || 1, state.max, s.left)); }
  function setQty(s, n, key) { state.qty[s.id] = n; state.focus = key; render(); }

  function card(s) {
    var soldOut = s.left === 0, few = s.left > 0 && s.left <= 5;
    var q = qtyOf(s), top = Math.min(state.max, s.left);
    var stepper = h('div', { class: 'stepper', role: 'group', 'aria-label': N.lang() === 'he' ? 'כמות כרטיסים' : 'Ticket quantity' },
      h('button', { type: 'button', 'data-k': 'dec' + s.id, disabled: q <= 1, 'aria-label': '−', onclick: function () { setQty(s, q - 1, 'dec' + s.id); } }, '−'),
      h('output', null, String(q)),
      h('button', { type: 'button', 'data-k': 'inc' + s.id, disabled: q >= top, 'aria-label': '+', onclick: function () { setQty(s, q + 1, 'inc' + s.id); } }, '+'));
    var btn = h('button', { class: 'btn', type: 'button', disabled: soldOut || state.busy === s.id, onclick: function () { buy(s); } },
      soldOut ? bi('אזל', 'Sold out') : q === 1 ? bi('קנו כרטיס', 'Buy ticket') : bi('קנו ' + q + ' כרטיסים', 'Buy ' + q + ' tickets'));
    return h('article', { class: 'show' },
      h('div', { class: 'poster', style: '--h:' + s.hue }, h('b', null, s.glyph)),
      h('div', { class: 'show-body' },
        h('h3', null, bi(s.title.he, s.title.en)),
        h('p', null, bi(s.blurb.he, s.blurb.en)),
        h('div', { class: 'show-meta' }, h('span', null, whenOf(s.startsAt)),
          h('span', { class: 'left' + (few ? ' few' : '') }, soldOut ? bi('אזל', 'Sold out') : few ? bi('נשארו ' + s.left, s.left + ' left') : bi(num(s.left) + ' מקומות', num(s.left) + ' seats')))),
      h('div', { class: 'show-buy' },
        h('div', { class: 'buy-row' }, h('span', { class: 'price' }, num(s.price * q), h('small', null, bi('ש"ח', 'NIS'), q > 1 ? ' · ' + q + ' × ' + num(s.price) : '')), soldOut ? null : stepper),
        btn));
  }

  function render() {
    var root = $('show-root'); if (!root) return;
    N.clear(root);
    if (!state.loaded) return;
    if (!state.shows.length) { root.appendChild(h('p', { class: 'empty' }, bi('אין הופעות קרובות כרגע', 'No upcoming shows right now'))); return; }
    var grid = h('div', { class: 'show-grid' });
    state.shows.forEach(function (s) { grid.appendChild(card(s)); });
    root.appendChild(grid);
    if (state.focus) { var f = root.querySelector('[data-k="' + state.focus + '"]'); if (f && !f.disabled) f.focus(); state.focus = null; }
  }

  function buy(s) {
    var msg = $('shows-msg');
    if (!N.user()) { N.say(msg, 'err', N.errText('unauthenticated')); N.showAuth('login'); return; }
    state.busy = s.id; render();
    N.api('POST', '/shows/' + s.id + '/tickets', { quantity: qtyOf(s) }).then(function (r) {
      N.setBalance(r.balance); state.qty[s.id] = 1;
      var n = r.tickets.length;
      N.say(msg, 'ok', h('span', null, bi(n === 1 ? 'הכרטיס שלכם מוכן: ' + s.title.he + '. ' : n + ' כרטיסים מוכנים: ' + s.title.he + '. ', n === 1 ? 'Your ticket is ready: ' + s.title.en + '. ' : n + ' tickets are ready: ' + s.title.en + '. '),
        h('a', { href: 'account.html' }, bi('לכרטיסים שלי', 'See my tickets'))));
    }).catch(function (e) {
      var c = N.errText(e.code);
      if (e.code === 'insufficient_funds') c = h('span', null, c, ' ', h('a', { href: 'account.html' }, bi('להוספת כסף', 'Add money')));
      N.say(msg, 'err', c);
    }).then(function () { state.busy = null; return load(); });
  }

  N.onRender(render);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) load(); });
  load();
})();
