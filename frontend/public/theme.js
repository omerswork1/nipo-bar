// Dark / light / pink switch. Runs in <head> so the saved theme is applied before first paint.
(function () {
  var NAMES = { dark: ['כהה', 'Dark'], light: ['בהיר', 'Light'], pink: ['ורוד', 'Pink'] };
  var ORDER = ['dark', 'light', 'pink'];
  var BAR = { dark: '#161513', light: '#f6f1e8', pink: '#fff0f6' };
  var root = document.documentElement, theme = 'dark';
  try { var saved = localStorage.getItem('nipo-theme'); if (NAMES[saved]) theme = saved; } catch (e) {}

  function apply(t) {
    theme = t; root.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute('content', BAR[t]);
    var b = document.getElementById('theme');
    if (b) {
      var s = b.querySelectorAll('span');
      s[0].textContent = NAMES[t][0]; s[1].textContent = NAMES[t][1];
      var next = NAMES[ORDER[(ORDER.indexOf(t) + 1) % ORDER.length]];
      b.setAttribute('aria-label', 'Theme: ' + NAMES[t][1] + '. Switch to ' + next[1]);
      b.title = NAMES[t][1] + ' / ' + NAMES[t][0];
    }
  }
  apply(theme);
  document.addEventListener('DOMContentLoaded', function () {
    var b = document.getElementById('theme');
    if (!b) return;
    apply(theme);
    b.addEventListener('click', function () {
      var t = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
      apply(t);
      try { localStorage.setItem('nipo-theme', t); } catch (e) {}
    });
  });
})();
