// Watch page — spike for 3.0 (WATCH-3.0.md): plays an episode inside Tsuzuki with the player that
// YummyAnime publishes for it (/api/anime/{id}/videos → iframe_url), and checks that the player's
// postMessage events and commands work when the embedding page is chrome-extension://.
// Not linked for regular users yet (the drawer shows "▶ Here (test)" to staff only).
import { getState } from '../shared/store.mjs';
import { applyTheme } from '../shared/theme.mjs';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const abs = u => (u || '').startsWith('//') ? 'https:' + u : u;

let videos = [], current = null, frame = null, sentAt = 0;

function log(line) {
  const p = $('pLog');
  p.textContent = (new Date().toLocaleTimeString() + '  ' + line + '\n' + p.textContent).slice(0, 4000);
}
function stage(msg) { $('stage').innerHTML = `<div class="msg">${msg}</div>`; frame = null; }

function yummyOf(url) {
  try {
    const u = new URL(url), m = u.pathname.match(/^\/catalog\/item\/([^/]+)/);
    return /yummy|yani/i.test(u.hostname) && m ? { origin: u.origin, slug: m[1] } : null;
  } catch { return null; }
}

const dubKey = v => `${v.data.player}|${v.data.dubbing}`;

function renderDubs(item) {
  const groups = new Map();
  for (const v of videos) groups.set(dubKey(v), (groups.get(dubKey(v)) || 0) + 1);
  const keys = [...groups.keys()].sort((a, b) => (/kodik/i.test(b) - /kodik/i.test(a)) || groups.get(b) - groups.get(a));
  const saved = item.dub && keys.find(k => k === `${item.dub.player}|${item.dub.dubbing}`);
  const pick = saved || keys[0];
  $('dub').innerHTML = keys.map(k => { const [p, d] = k.split('|'); return `<option value="${k}" ${k === pick ? 'selected' : ''}>${d} · ${p.replace(/^Плеер /, '')} (${groups.get(k)})</option>`; }).join('');
  return pick;
}

function renderEps(key, item, ep) {
  const list = videos.filter(v => dubKey(v) === key).sort((a, b) => parseFloat(a.number) - parseFloat(b.number));
  const seen = new Set(item.watched || []);
  $('eps').innerHTML = list.map(v => `<button data-ep="${v.number}" class="${seen.has(+v.number) ? 'seen' : ''}" aria-current="${v.number == ep}">${v.number}</button>`).join('');
  return list;
}

function play(v) {
  current = v;
  const src = abs(v.iframe_url);
  $('stage').innerHTML = `<iframe src="${src}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="origin"></iframe>`;
  frame = $('stage').querySelector('iframe');
  log(`load ep ${v.number}: ${v.data.player} · ${v.data.dubbing} → ${new URL(src).host}`);
}

addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow) return;
  const d = e.data, s = typeof d === 'string' ? d : JSON.stringify(d);
  if (/"title":"(mousemove|click|progress)"|^flow_/.test(s)) return;           // UI noise from the player
  if (/time_update/.test(s) && Date.now() - (log.lastTime || 0) < 5000) return;   // keep the log readable
  if (/time_update/.test(s)) log.lastTime = Date.now();
  $('pEvents').textContent = 'є ✓'; $('pEvents').className = 'ok';
  if (sentAt && Date.now() - sentAt < 4000 && /kodik_player_(pause|play|seek)/.test(s)) { $('pControl').textContent = 'працює ✓'; $('pControl').className = 'ok'; }
  log(s.slice(0, 140));
});

function command(method, extra = {}) {
  if (!frame) return;
  sentAt = Date.now();
  frame.contentWindow.postMessage({ key: 'kodik_player_api', value: { method, ...extra } }, '*');
  log(`→ ${method} ${extra.seconds ?? ''}`);
}
$('tPause').onclick = () => command('pause');
$('tPlay').onclick = () => command('play');
$('tSeek').onclick = () => command('seek', { seconds: (log.t || 0) + 10 });
addEventListener('message', e => {
  const d = e.data;
  if (d && d.key === 'kodik_player_time_update') log.t = d.value;
});

async function main() {
  const { items, settings } = await getState();
  applyTheme(settings);
  const item = items.find(i => i.id === params.get('id'));
  if (!item) return stage('Тайтл не знайдено.');
  $('title').textContent = item.title;
  document.title = `${item.title} — Tsuzuki`;
  const y = yummyOf(item.url);
  if (!y) return stage('Цей тайтл не з YummyAnime. Пошук його на YummyAnime за назвою буде у 3.0.');
  $('onSite').href = item.url;
  stage('Завантажую плеєри…');
  try {
    const anime = (await (await fetch(`${y.origin}/api/anime/${y.slug}`)).json()).response;
    videos = (await (await fetch(`${y.origin}/api/anime/${anime.anime_id}/videos`)).json()).response || [];
  } catch (e) { return stage('Не вдалося отримати плеєри з YummyAnime: ' + e.message); }
  if (!videos.length) return stage('YummyAnime не має плеєрів для цього тайтлу.');
  const watched = new Set(item.watched || []);
  let ep = params.get('ep') || '';
  let key = renderDubs(item);
  const pickEp = list => list.find(v => v.number == ep) || list.find(v => !watched.has(+v.number)) || list[0];
  let list = renderEps(key, item, ep);
  let v = pickEp(list); ep = v.number; renderEps(key, item, ep);
  play(v);
  $('dub').onchange = () => { key = $('dub').value; list = renderEps(key, item, ep); v = pickEp(list); ep = v.number; renderEps(key, item, ep); play(v); };
  $('eps').onclick = e => { const b = e.target.closest('[data-ep]'); if (!b) return; ep = b.dataset.ep; renderEps(key, item, ep); play(list.find(x => x.number == ep)); };
}
main();
