// Theme picker (dark / light / rose). Runs in <head> so the saved theme is applied before first paint.
(function () {
  var NAMES = { dark: ['כהה', 'Dark'], light: ['בהיר', 'Light'], pink: ['ורוד', 'Pink'] };
  var BAR = { dark: '#161513', light: '#f6f1e8', pink: '#24101b' };
  var root = document.documentElement, theme = 'dark';
  try { var saved = localStorage.getItem('nipo-theme'); if (NAMES[saved]) theme = saved; } catch (e) {}

  function apply(t) {
    theme = t; root.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', BAR[t]);
    var b = document.getElementById('theme');
    if (!b) return;
    var s = b.querySelectorAll('span');
    s[0].textContent = NAMES[t][0]; s[1].textContent = NAMES[t][1];
    b.setAttribute('aria-label', 'Theme: ' + NAMES[t][1]);
    document.querySelectorAll('.tp-menu [data-t]').forEach(function (o) { o.setAttribute('aria-checked', String(o.getAttribute('data-t') === t)); });
  }
  apply(theme);

  document.addEventListener('DOMContentLoaded', function () {
    var b = document.getElementById('theme'), menu = document.querySelector('.tp-menu');
    if (!b || !menu) return;
    apply(theme);
    function open(o) {
      menu.hidden = !o; b.setAttribute('aria-expanded', String(o));
      if (o) { var cur = menu.querySelector('[aria-checked="true"]'); if (cur) cur.focus(); }
    }
    b.addEventListener('click', function () { open(menu.hidden); });
    menu.addEventListener('click', function (e) {
      var o = e.target.closest('[data-t]'); if (!o) return;
      apply(o.getAttribute('data-t'));
      try { localStorage.setItem('nipo-theme', theme); } catch (x) {}
      open(false); b.focus();
    });
    document.addEventListener('click', function (e) { if (!menu.hidden && !e.target.closest('#themepick')) open(false); });
    document.addEventListener('keydown', function (e) {
      if (menu.hidden) return;
      if (e.key === 'Escape') { open(false); b.focus(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        var items = Array.prototype.slice.call(menu.querySelectorAll('[data-t]')), i = items.indexOf(document.activeElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); e.preventDefault();
      }
    });
  });
})();
