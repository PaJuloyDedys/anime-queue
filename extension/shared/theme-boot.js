// Applies the last used theme before the first paint, so pages never flash the default colours.
// Loaded as a plain (non-module) script in <head>; theme.js keeps the cached value up to date.
(() => {
  const r = document.documentElement;
  let t = null;
  try { t = JSON.parse(localStorage.getItem('aq-theme') || 'null'); } catch {}
  r.dataset.theme = t?.theme || 'yummy';
  r.dataset.mode = t?.mode || 'system';
  r.dataset.motion = t?.motion || 'on';
  r.dataset.season = t?.season || '';
  r.dataset.holiday = t?.holiday || '';
})();
