// "New version" and "What's new" banner, shared by popup and dashboard.
import { esc, send } from './store.mjs';
import { t, getLang } from './i18n.mjs';

const pick = notes => (notes && (notes[getLang()] || notes.en || notes.uk)) || [];
// "Headline — details": the headline is bold (older versions show the same text plainly).
const item = n => { const i = n.indexOf(' — '); return i > 0 && i < 60 ? `<b>${esc(n.slice(0, i))}</b> — ${esc(n.slice(i + 3))}` : esc(n); };
const list = notes => `<ul>${pick(notes).map(n => `<li>${item(n)}</li>`).join('')}</ul>`;

// Returns true when something was shown.
// updater: dashboard passes { run(url, version, onStep) } for the one-click update;
// the popup passes { open() } to send the user to the dashboard instead.
const FRESH_MS = 5 * 60e3;   // opening the popup/dashboard re-checks if the last check is older

export async function renderUpdate(box, opts = {}) {
  const shown = await paint(box, opts);
  // Render from the cached answer first (never wait for the network), then refresh in the
  // background and repaint if a new version turned up.
  send({ type: 'update-status' }).then(s => {
    if (Date.now() - (s.checkedAt || 0) < FRESH_MS) return;
    send({ type: 'update-check' }).then(n => { if (n.available?.version !== s.available?.version) paint(box, opts); }).catch(() => {});
  }).catch(() => {});
  return shown;
}

async function paint(box, { compact = false, onChange, updater } = {}) {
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
        <span class="upd-acts">${updater ? `<button class="primary" data-upd="now">${t('Оновити')}</button>
          <a class="quiet" href="${esc(a.url)}" target="_blank" rel="noopener" title="${t('Завантажити zip вручну')}">zip</a>`
          : `<a class="btn primary" href="${esc(a.url)}" target="_blank" rel="noopener">${t('Завантажити')}</a>`}
        <button class="quiet" data-upd="later" data-v="${esc(a.version)}">${t('Пізніше')}</button></span></div>
      <details ${compact ? '' : 'open'}><summary>${t('Що змінилось')}</summary>${list(a.notes)}</details>
      ${updater ? `<p class="upd-step" hidden></p><p class="upd-hint">${t('«Оновити» сам замінить файли в папці розширення і перезапустить його. Першого разу обери папку Tsuzuki; Chrome попросить дозвіл на доступ до неї.')}</p>`
        : `<details><summary>${t('Як оновити')}</summary><ol>
        <li>${t('Завантаж zip і розпакуй його в ту саму папку, де вже лежить Tsuzuki, із заміною файлів.')}</li>
        <li>${t('Відкрий chrome://extensions і натисни ⟳ на картці Tsuzuki.')}</li>
        <li>${t('Список і акаунт залишаться на місці.')}</li></ol></details>`}`;
  } else { box.hidden = true; box.innerHTML = ''; return false; }
  box.hidden = false;
  box.onclick = async e => {
    const b = e.target.closest('[data-upd]');
    if (!b) return;
    if (b.dataset.upd === 'seen') await send({ type: 'whats-new-seen' });
    if (b.dataset.upd === 'later') await send({ type: 'update-dismiss', version: b.dataset.v });
    if (b.dataset.upd === 'now' && updater?.run) {
      const step = box.querySelector('.upd-step');
      b.disabled = true;
      try {
        await updater.run(a.url, a.version, text => { step.hidden = false; step.className = 'upd-step'; step.textContent = text; });
      } catch (x) {
        step.hidden = false; step.className = 'upd-step err';
        step.textContent = x.name === 'AbortError' ? t('Скасовано.') : t('Не вдалося:') + ' ' + x.message;
        b.disabled = false;
      }
      return;
    }
    if (b.dataset.upd === 'now' && updater?.open) { updater.open(); return; }
    await paint(box, { compact, onChange, updater });
    onChange?.();
  };
  return true;
}
