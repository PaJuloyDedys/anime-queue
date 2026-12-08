// Runs on YummyAnime title pages: detects the selected episode and remembers watched ones.
(() => {
  if (window.__animeQueue) return;
  window.__animeQueue = true;

  const PLAYER = /kodik|aniboom|sibnet|alloha|cdnmovies|video/i;
  const WATCH_SHARE = 0.85;            // share of an episode that must be played to count as watched
  const NEXT_MIN_MS = 3 * 60 * 1000;   // switched to the next episode after 3+ min on this one: count it
  const FALLBACK_MS = 20 * 60 * 1000;  // player sends no events but the page was visible for 20 min: count it

  let pageUrl = location.href;
  let state = { tracked: false, watched: [], current: 0, total: 0 };
  let ep = null;            // currently selected episode
  let epVisibleMs = 0;      // how long the tab was visible with this episode
  let lastTick = Date.now();
  let duration = 0;
  let resumeDone = false;
  let resumeTarget = 0;     // episode to resume from (shown as a button on the chip)
  let ready = false;        // got the initial state from the extension
  let alive = true;

  // Tiny dictionary for the on-page chip (this is a classic script, it can't import i18n.mjs).
  const L = {
    en: { ep: 'Episode {e}', of: ' of {n}', listed: 'In queue', saved: 'Progress saved', seen: 'watched {n}', done: 'Watched ✓', mark: 'Mark as watched',
          unmarkT: 'Unmark this episode', markT: 'Count this episode manually', resume: 'Resume from {n}', hide: 'Hide until reload', added: 'Added to Watching' },
    uk: { ep: 'Серія {e}', of: ' з {n}', listed: 'В черзі', saved: 'Прогрес збережено', seen: 'переглянуто {n}', done: 'Переглянуто ✓', mark: 'Позначити переглянутою',
          unmarkT: 'Зняти позначку з цієї серії', markT: 'Зарахувати серію вручну', resume: 'Продовжити з {n}', hide: 'Сховати плашку до перезавантаження', added: 'Додано в «Дивлюсь»' },
    ru: { ep: 'Серия {e}', of: ' из {n}', listed: 'В очереди', saved: 'Прогресс сохранён', seen: 'просмотрено {n}', done: 'Просмотрено ✓', mark: 'Отметить просмотренной',
          unmarkT: 'Снять отметку с этой серии', markT: 'Засчитать серию вручную', resume: 'Продолжить с {n}', hide: 'Скрыть до перезагрузки', added: 'Добавлено в «Смотрю»' }
  };
  let lang = 'en';
  const tr = (k, v = {}) => (L[lang] || L.en)[k].replace(/\{(\w)\}/g, (_, x) => v[x] ?? '');
  try { chrome.storage.local.get('settings').then(r => { lang = r.settings?.lang || 'en'; render(); themeSite(r.settings); }); } catch {}
  try { chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.settings) themeSite(ch.settings.newValue); }); } catch {}

  // "Own" theme on YummyAnime (2.11): the site keeps its colours in CSS variables on
  // :root / body[data-theme]; override the accent (and backgrounds when "tinted") with a more specific rule.
  function themeSite(settings) {
    const c = settings?.custom || {};
    const on = settings?.theme === 'custom' && c.yummy !== false && /^#[0-9a-f]{6}$/i.test(c.accent || '');
    let el = document.getElementById('tsuzuki-theme');
    if (!on) { el?.remove(); return; }
    const a = c.accent, mix = (base, pct) => `color-mix(in oklab, ${base} ${pct}%, ${a})`;
    const tint = c.bg === 'tinted' ? {
      light: { '--background-first': mix('#fff', 97), '--background-second': mix('#f5f5f5', 94), '--background-third': mix('#ececec', 93),
               '--background-fourth': mix('#e2e2e2', 91), '--background-fifth': mix('#ccc', 90), '--border-first': mix('#e2e2e2', 90), '--border-second': mix('#ccc', 90) },
      dark: { '--background-first': mix('#333', 92), '--background-second': mix('#2c2c2c', 92), '--background-third': mix('#292929', 92),
              '--background-fourth': mix('#222', 92), '--background-fifth': mix('#4b4b4b', 90), '--border-first': mix('#444', 90), '--border-second': mix('#4b4b4b', 90) }
    } : { light: {}, dark: {} };
    const decl = o => Object.entries(o).map(([k, v]) => `${k}: ${v} !important;`).join(' ');
    const accent = { '--main-red': a, '--main-red-hover': `color-mix(in oklab, ${a} 88%, #000)` };
    // body has data-theme only after the user picks a mode on the site; !important beats its rules.
    const css = `html body { ${decl(accent)} ${decl(tint.light)} }
html body[data-theme="dark"] { ${decl(tint.dark)} }`;
    if (!el) { el = document.createElement('style'); el.id = 'tsuzuki-theme'; document.documentElement.append(el); }
    el.textContent = css;
  }

  const isTitlePage = () => /\/catalog\/item\//.test(location.pathname);

  function call(msg) {
    if (!alive) return Promise.resolve(null);
    try {
      return chrome.runtime.sendMessage({ ...msg, url: location.href }).catch(() => null);
    } catch {
      alive = false; // extension was reloaded: this script is orphaned
      return Promise.resolve(null);
    }
  }

  function playerFrame() {
    return [...document.querySelectorAll('iframe')].find(f => /kodik/i.test(f.src)) ||
      [...document.querySelectorAll('iframe')].find(f => PLAYER.test(f.src) && /episode=/.test(f.src));
  }

  function episodeFromPlayer() {
    const f = playerFrame();
    if (!f) return null;
    try {
      const n = Number(new URL(f.src, location.href).searchParams.get('episode'));
      return n > 0 ? n : null;
    } catch { return null; }
  }

  // Episode buttons: the container whose children are all plain numbers.
  function episodeButtons() {
    const scope = document.getElementById('video') || document.body;
    for (const el of scope.querySelectorAll('div, ul')) {
      const kids = el.children;
      if (kids.length < 2) continue;
      let ok = true;
      for (const k of kids) if (!/^\d{1,4}$/.test(k.textContent.trim())) { ok = false; break; }
      if (ok) return [...kids];
    }
    return [];
  }

  function totalEpisodes() {
    const scope = document.getElementById('video');
    if (scope) {
      const m = [...scope.innerText.matchAll(/\((\d+)\s*эп/g)].map(x => +x[1]);
      if (m.length) return Math.max(...m);
    }
    const btns = episodeButtons();
    return btns.length ? Math.max(...btns.map(b => +b.textContent.trim())) : 0;
  }

  function poster() {
    const og = document.querySelector('meta[property="og:image"]')?.content;
    try { return og ? new URL(og, location.href).href : ''; } catch { return ''; }
  }

  // --- watched markers on the site's episode buttons ---
  function paintButtons() {
    const w = new Set(state.watched);
    for (const b of episodeButtons()) {
      const n = +b.textContent.trim();
      if (w.has(n)) b.setAttribute('data-aq-seen', '');
      else b.removeAttribute('data-aq-seen');
    }
  }
  const style = document.createElement('style');
  style.textContent = `[data-aq-seen]{position:relative}
    [data-aq-seen]::after{content:"";position:absolute;right:3px;top:3px;width:7px;height:7px;border-radius:50%;
    background:#3442c4;box-shadow:0 0 0 2px #fff;pointer-events:none}`;
  document.documentElement.append(style);

  // --- floating chip on the site ---
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483646';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    .chip{font:500 13px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;align-items:center;gap:10px;
      background:#1e2140;color:#fff;padding:8px 8px 8px 12px;border-radius:12px;box-shadow:0 8px 24px rgba(20,22,50,.35)}
    .t{display:flex;flex-direction:column}
    .t small{color:#b8bbe0;font-weight:400;font-size:11.5px}
    button{font:inherit;font-size:12px;border:0;border-radius:8px;padding:6px 9px;cursor:pointer;background:#3442c4;color:#fff}
    button.off{background:#3a3d63}
    button:focus-visible{outline:2px solid #8d98ff;outline-offset:2px}
    .x{background:transparent;color:#b8bbe0;padding:4px 6px}
  </style>
  <div class="chip" part="chip"><div class="t"><span id="l1"></span><small id="l2"></small></div>
  <button id="resume" class="off" hidden></button><button id="mark"></button><button class="x" id="hide">✕</button></div>`;
  let chipHidden = false;
  root.getElementById('resume').onclick = () => { resumeDone = false; resumeTo(resumeTarget); };
  root.getElementById('hide').onclick = () => { chipHidden = true; host.remove(); };
  root.getElementById('mark').onclick = async () => {
    if (!ep) return;
    const seen = state.watched.includes(ep);
    const r = await call({ type: 'progress', episode: ep, total: totalEpisodes(), [seen ? 'unwatched' : 'watched']: ep, poster: poster() });
    if (r) { state = { ...state, ...r }; render(); addedToast(r); }
  };

  function render() {
    paintButtons();
    if (chipHidden || !isTitlePage() || !ep) { host.remove(); return; }
    if (!host.isConnected) document.body.append(host);
    const total = state.total || totalEpisodes();
    const seen = state.watched.length;
    root.getElementById('hide').title = tr('hide');
    root.getElementById('l1').textContent = tr('ep', { e: ep }) + (total ? tr('of', { n: total }) : '');
    root.getElementById('l2').textContent =
      `${tr(state.tracked ? 'listed' : 'saved')}: ${tr('seen', { n: seen })}${total ? tr('of', { n: total }) : ''}`;
    const m = root.getElementById('mark');
    const done = state.watched.includes(ep);
    m.textContent = tr(done ? 'done' : 'mark');
    m.className = done ? 'off' : '';
    m.title = tr(done ? 'unmarkT' : 'markT');
    const rb = root.getElementById('resume');
    rb.hidden = !(resumeTarget && resumeTarget !== ep);
    rb.textContent = tr('resume', { n: resumeTarget });
  }

  // Small toast in the top-right corner when the title was just added to the list.
  function addedToast(r) {
    if (!r?.added) return;
    const el = document.createElement('div');
    el.textContent = 'Tsuzuki · ' + tr('added');
    el.style.cssText = 'position:fixed;top:16px;right:16px;z-index:2147483647;padding:10px 14px;border-radius:10px;'
      + 'background:#1f9d55;color:#fff;font:600 13px/1.3 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);'
      + 'opacity:0;transform:translateY(-6px);transition:opacity .25s,transform .25s;pointer-events:none';
    document.body.append(el);
    requestAnimationFrame(() => { el.style.opacity = '1'; el.style.transform = 'none'; });
    setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3500);
  }

  async function markWatched(n) {
    if (!n || state.watched.includes(n)) return;
    const r = await call({ type: 'progress', episode: ep, watched: n, total: totalEpisodes(), poster: poster() });
    if (r) { state = { ...state, ...r }; render(); addedToast(r); }
  }

  async function onEpisodeChange(next) {
    const prev = ep;
    if (prev && next === prev + 1 && epVisibleMs >= NEXT_MIN_MS) await markWatched(prev);
    ep = next;
    epVisibleMs = 0;
    duration = 0;
    if (next === resumeTarget) resumeTarget = 0;
    // The episode the site auto-selects on load is not treated as "stopped here".
    const auto = prev === null && state.current > 0 && next !== state.current;
    const r = await call({ type: 'progress', episode: auto ? 0 : ep, total: totalEpisodes(), poster: poster() });
    if (r) state = { ...state, ...r };
    render();
  }

  // Jump to the resume episode when the title was opened from the extension.
  async function resumeTo(n) {
    for (let i = 0; i < 20 && !resumeDone; i++) {
      if (episodeFromPlayer() === n) { resumeDone = true; return; }
      const b = episodeButtons().find(x => +x.textContent.trim() === n);
      if (b) { b.click(); resumeDone = true; return; }
      await new Promise(r => setTimeout(r, 500));
    }
  }

  async function hello() {
    const r = await call({ type: 'hello', total: totalEpisodes(), poster: poster(), title: document.querySelector('h1')?.textContent?.trim() || '' });
    if (!r) return;
    state = { tracked: r.tracked, watched: r.watched || [], current: r.current || 0, total: r.total || 0 };
    ready = true;
    if (r.resume && r.resume !== episodeFromPlayer()) resumeTo(r.resume);
    else if (state.current || state.watched.length) {
      const w = new Set(state.watched);
      let next = state.current && !w.has(state.current) ? state.current : 1;
      while (w.has(next)) next++;
      if (!state.total || next <= state.total) resumeTarget = next;
    }
    render();
  }

  // Kodik player events (time, duration, ended), if the player posts them.
  window.addEventListener('message', e => {
    if (!/kodik/i.test(e.origin || '')) return;
    const d = e.data;
    const key = d && (d.key || d.event);
    if (!key || !ep) return;
    if (key === 'kodik_player_duration_update') duration = Number(d.value) || 0;
    if (key === 'kodik_player_time_update') {
      const t = Number(d.value) || 0;
      if (duration > 0 && t / duration >= WATCH_SHARE) markWatched(ep);
    }
    if (key === 'kodik_player_video_ended') markWatched(ep);
  });

  setInterval(() => {
    const now = Date.now();
    if (document.visibilityState === 'visible') epVisibleMs += now - lastTick;
    lastTick = now;

    if (location.href !== pageUrl) { // SPA navigation (URL changed without reload)
      pageUrl = location.href;
      ep = null; resumeDone = false; ready = false; resumeTarget = 0; state = { tracked: false, watched: [], current: 0, total: 0 };
      if (isTitlePage()) hello(); else render();
      return;
    }
    if (!isTitlePage() || !ready) return;
    const n = episodeFromPlayer();
    if (n && n !== ep) onEpisodeChange(n);
    else if (ep && epVisibleMs >= FALLBACK_MS && !state.watched.includes(ep)) markWatched(ep);
    paintButtons(); // the site re-renders buttons: re-apply markers
  }, 1500);

  if (isTitlePage()) hello();
})();
