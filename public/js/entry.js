// Chooses what to load: the public website at "/" or the application at "/app".
(function () {
  var onApp = /^\/app(\/|$)/.test(location.pathname);
  // old bookmarks such as https://host/#/dashboard keep working
  if (!onApp && /^#\//.test(location.hash)) { location.replace('/app' + location.hash); return; }
  function css(href) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); }
  function js(src) { return new Promise(function (ok) { var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ok; document.head.appendChild(s); }); }
  if (onApp) {
    css('/css/app.css?v=20261128a');
    Promise.all([js('/vendor/qrcode.js'), js('/vendor/xlsx.mini.min.js')]).then(function () { return import('/js/app.js?v=20261128a'); });
  } else {
    css('/css/site.css?v=20261128a');
    import('/js/site.js?v=20261128a');
  }
})();
