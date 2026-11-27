// Loaded in <head> before the stylesheet so the saved theme is applied with no flash.
(function () {
  var KEY = 'bsa.theme', LIST = ['light', 'dark', 'liquid'], COLOR = { light: '#ffffff', dark: '#161c24', liquid: '#070b16' };
  function get() { var v = null; try { v = localStorage.getItem(KEY); } catch (e) { /* private mode */ } return LIST.indexOf(v) > -1 ? v : 'light'; }
  function set(v) {
    if (LIST.indexOf(v) < 0) v = 'light';
    try { localStorage.setItem(KEY, v); } catch (e) { /* ignore */ }
    document.documentElement.setAttribute('data-theme', v);
    var m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', COLOR[v]);
    window.dispatchEvent(new CustomEvent('bsa-theme', { detail: v }));
  }
  window.BSATheme = { get: get, set: set, list: LIST };
  document.documentElement.setAttribute('data-theme', get());
  window.addEventListener('storage', function (e) { if (e.key === KEY) document.documentElement.setAttribute('data-theme', get()); });
})();
