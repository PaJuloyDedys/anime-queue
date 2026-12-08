// Import a YummyAnime list export (JSON from the profile page).
// Completed -> Completed, Planned -> Planned, Watching -> a checklist: ticked titles go to
// Watching, the rest to Planned. Favourites keep their heart, scores become "my score".
import { esc, send } from '../shared/store.mjs';
import { t } from '../shared/i18n.mjs';

const MAP = { completed: 'done', planned: 'planned', dropped: 'dropped', on_hold: 'paused', postponed: 'paused', rewatching: 'watching' };

export function parseExport(data) {
  if (!Array.isArray(data)) throw new Error(t('Це не схоже на експорт списку YummyAnime'));
  const rows = data.filter(x => x && x.ya_id && (x.target_type || 'Anime') === 'Anime');
  if (!rows.length) throw new Error(t('Це не схоже на експорт списку YummyAnime'));
  return rows.map(x => ({ yaId: x.ya_id, title: x.target_title || '', yStatus: x.status, fav: !!x.is_fav, score: Number(x.score) || 0 }));
}

export function openImport(rows, { onDone, toast }) {
  const known = rows.filter(r => r.yStatus);
  const watching = known.filter(r => r.yStatus === 'watching');
  const others = known.filter(r => r.yStatus !== 'watching');
  const count = s => known.filter(r => r.yStatus === s).length;
  const skipped = rows.length - known.length;
  const dlg = document.createElement('dialog');
  dlg.className = 'ym';
  dlg.innerHTML = `
    <form method="dialog">
      <h2>${t('Імпорт з YummyAnime')}</h2>
      <p class="hint">${t('У файлі {n} тайтлів. Ось куди вони потраплять:', { n: rows.length })}</p>
      <ul class="ym-map">
        <li><b>${count('completed')}</b> ${t('«Просмотрено» → «Переглянуто»')}</li>
        <li><b>${count('planned')}</b> ${t('«Запланировано» → «В планах»')}</li>
        ${others.length - count('completed') - count('planned') ? `<li><b>${others.length - count('completed') - count('planned')}</b> ${t('інші списки → «Відкладено» або «Кинув»')}</li>` : ''}
        <li><b>${watching.length}</b> ${t('«Смотрю»: познач нижче, що дивишся зараз. Решта піде в «В планах».')}</li>
        ${skipped ? `<li class="muted"><b>${skipped}</b> ${t('без списку, пропускаю')}</li>` : ''}
        <li class="muted">${t('♥ улюблене й оцінки перенесуться. Тайтли, які вже є в Tsuzuki, лишаться у своїх списках.')}</li>
      </ul>
      <div class="ym-tools">
        <input type="search" id="ymQ" placeholder="${t('Пошук серед «Смотрю»')}">
        <span id="ymCount"></span>
        <button type="button" class="quiet" data-all="0">${t('Зняти всі')}</button>
        <button type="button" class="quiet" data-all="1">${t('Позначити всі')}</button>
      </div>
      <div class="ym-list">${watching.map((r, i) => `
        <label data-t="${esc(r.title.toLowerCase())}"><input type="checkbox" data-i="${i}"> <span>${esc(r.title)}</span>${r.fav ? ' <i class="fav" title="' + t('Улюблене') + '">♥</i>' : ''}</label>`).join('')}</div>
      <p class="auth-error" id="ymErr"></p>
      <div class="dlg-acts">
        <button value="cancel" formnovalidate>${t('Скасувати')}</button>
        <button class="primary" id="ymGo" type="button">${t('Імпортувати')}</button>
      </div>
    </form>`;
  document.body.append(dlg);
  const boxes = [...dlg.querySelectorAll('.ym-list input')];
  const upd = () => { dlg.querySelector('#ymCount').textContent = t('у «Дивлюсь»: {n}', { n: boxes.filter(b => b.checked).length }); };
  upd();
  dlg.addEventListener('change', upd);
  dlg.querySelector('#ymQ').addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    for (const l of dlg.querySelectorAll('.ym-list label')) l.hidden = !!q && !l.dataset.t.includes(q);
  });
  dlg.addEventListener('click', e => {
    const b = e.target.closest('[data-all]');
    if (!b) return;
    for (const x of boxes) if (!x.closest('label').hidden) x.checked = b.dataset.all === '1';
    upd();
  });
  dlg.addEventListener('close', () => dlg.remove());
  dlg.querySelector('#ymGo').addEventListener('click', async e => {
    const go = e.currentTarget;
    const picked = new Set(boxes.filter(b => b.checked).map(b => +b.dataset.i));
    const entries = [
      ...watching.map((r, i) => ({ ...r, status: picked.has(i) ? 'watching' : 'planned' })),
      ...others.map(r => ({ ...r, status: MAP[r.yStatus] || 'planned' }))
    ];
    go.disabled = true;
    const timer = setInterval(async () => {
      const { importProgress: p } = await chrome.storage.session.get('importProgress');
      if (p) go.textContent = t('Імпортую… {done} з {total}', p);
    }, 400);
    try {
      const r = await send({ type: 'import-yummy', entries });
      dlg.close();
      toast(t('Імпортовано: нових {a}, оновлено {u}', { a: r.added, u: r.updated }) + (r.failed.length ? '. ' + t('Не знайдено на сайті: {n}', { n: r.failed.length }) : ''));
      onDone?.(r);
    } catch (x) {
      dlg.querySelector('#ymErr').textContent = x.message;
      go.disabled = false; go.textContent = t('Імпортувати');
    } finally { clearInterval(timer); }
  });
  dlg.showModal();
}
