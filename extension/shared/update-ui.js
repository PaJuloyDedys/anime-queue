// "New version" and "What's new" banner, shared by popup and dashboard.
import { esc, send } from './store.js';
import { t, getLang } from './i18n.js';

const pick = notes => (notes && (notes[getLang()] || notes.en || notes.uk)) || [];
const list = notes => `<ul>${pick(notes).map(n => `<li>${esc(n)}</li>`).join('')}</ul>`;

// Returns true when something was shown.
export async function renderUpdate(box, { compact = false, onChange } = {}) {
  if (!box) return false;
  let s;
  try { s = await send({ type: 'update-status' }); } catch { box.hidden = true; return false; }
  const a = s.available && s.dismissed !== s.available.version ? s.available : null;
  if (s.whatsNew) {
    box.innerHTML = `
      <div class="upd-head"><b>${t('Оновлено до версії {v}', { v: esc(s.whatsNew.to) })}</b>
        <button class="quiet" data-upd="seen">${t('Зрозуміло')}</button></div>
      ${s.whatsNew.notes ? (compact ? `<details><summary>${t('Що нового')}</summary>${list(s.whatsNew.notes)}</details>` : list(s.whatsNew.notes)) : ''}`;
  } else if (a) {
    box.innerHTML = `
      <div class="upd-head"><b>${t('Вийшла нова версія {v}', { v: esc(a.version) })}</b>
        <span class="upd-acts"><a class="btn primary" href="${esc(a.url)}" target="_blank" rel="noopener">${t('Завантажити')}</a>
        <button class="quiet" data-upd="later" data-v="${esc(a.version)}">${t('Пізніше')}</button></span></div>
      <details ${compact ? '' : 'open'}><summary>${t('Що змінилось')}</summary>${list(a.notes)}</details>
      <details><summary>${t('Як оновити')}</summary><ol>
        <li>${t('Завантаж zip і розпакуй його в ту саму папку, де вже лежить Tsuzuki, із заміною файлів.')}</li>
        <li>${t('Відкрий chrome://extensions і натисни ⟳ на картці Tsuzuki.')}</li>
        <li>${t('Список і акаунт залишаться на місці.')}</li></ol></details>`;
  } else { box.hidden = true; box.innerHTML = ''; return false; }
  box.hidden = false;
  box.onclick = async e => {
    const b = e.target.closest('[data-upd]');
    if (!b) return;
    if (b.dataset.upd === 'seen') await send({ type: 'whats-new-seen' });
    if (b.dataset.upd === 'later') await send({ type: 'update-dismiss', version: b.dataset.v });
    await renderUpdate(box, { compact, onChange });
    onChange?.();
  };
  return true;
}
