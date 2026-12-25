// Before the first paint: look and language. Both belong to the phone, not to the account.
(function () {
  var r = document.documentElement, mode = 'system', lang = '';
  try {
    mode = localStorage.getItem('tz-mode') || 'system';
    lang = localStorage.getItem('aq-lang') || '';
    if (!lang) {
      lang = (navigator.languages || [navigator.language || 'en']).map(function (l) { return l.slice(0, 2); })
        .filter(function (l) { return l === 'uk' || l === 'ru' || l === 'en'; })[0] || 'en';
      localStorage.setItem('aq-lang', lang);
    }
  } catch (e) { /* storage closed */ }
  r.dataset.theme = 'yummy';
  r.dataset.mode = mode;
  r.lang = lang || 'en';
})();
