// Chooses what to load: the public website at "/" or the application at "/app".
(function () {
  var onApp = /^\/app(\/|$)/.test(location.pathname);
  // old bookmarks such as https://host/#/dashboard keep working
  if (!onApp && /^#\//.test(location.hash)) { location.replace('/app' + location.hash); return; }
  // this script's own ?v= (a hash of the build) versions the stylesheets too
  var v = ((document.currentScript && document.currentScript.src.split('?v=')[1]) || '').replace(/[^a-z0-9]/gi, '');
  function css(href) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href + (v ? '?v=' + v : ''); document.head.appendChild(l); }
  function js(src) { return new Promise(function (ok) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ok; document.head.appendChild(s); }); }
  // anonymous visit counter for the admin dashboard: a random id kept in this browser, no cookies, no IP
  try {
    var vid = localStorage.getItem('cx.vid'); if (!vid) { vid = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('cx.vid', vid); }
    var hit = function () { fetch('/api/public/hit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vid: vid, area: onApp ? 'app' : 'site', path: location.pathname + (onApp ? location.hash.split('?')[0] : ''), ref: document.referrer }), keepalive: true }).catch(function () {}); };
    if (!sessionStorage.getItem('cx.hit')) { sessionStorage.setItem('cx.hit', '1'); hit(); }
  } catch (e) { /* storage blocked */ }
  // module URLs are versioned by the import map the server puts in index.html
  if (onApp) {
    css('/css/app.css');
    Promise.all([js('/vendor/qrcode.js'), js('/vendor/xlsx.mini.min.js')]).then(function () { return import('/js/app.js'); });
  } else {
    css('/css/site.css');
    import('/js/site.js');
  }
})();
