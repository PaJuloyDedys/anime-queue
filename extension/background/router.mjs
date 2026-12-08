// Message router: every message from popup, dashboard and content script.
import { getState, decodeItems, DEFAULT_SETTINGS, normUrl, hostOf, STATUSES, setWatched, resumeEpisode, migrate, newEpisodes, cleanTitle } from '../shared/store.mjs';
import { isAnimeUrl, isTitleUrl, isAdultUrl, ANIME_MATCHES, YUMMY_HOST } from '../shared/sites.mjs';
import * as Sync from './sync.mjs';
import * as Notes from './notes.mjs';
import { t, setLang } from '../shared/i18n.mjs';
import { setToolbarIcon } from './icon.mjs';
import * as Release from './release.mjs';
import * as Friends from './friends.mjs';
import * as Rooms from './rooms.mjs';
import * as Perf from './perf.mjs';
import { accountStatus, forgetAccount, listAccounts, makeBackup, parkAccount, setSavedRole, pollFriends, rememberCurrent, switchAccount, syncNow, updateStatus, wipeLocal } from './account.mjs';
import { NO_TIMING, canAdmin, diagnostics, perfSnapshot, qaAction, reportPerf, role } from './admin.mjs';
import { newItem, titleFromUrl } from './items.mjs';
import { refreshMeta, searchYummy, catalogYummy, catalogFilters } from './meta.mjs';
import { mutate } from './state.mjs';
import { EDITABLE, addFromTab, addUrl, importYummy, offerNext, onHello, onProgress, openDashboard, openItem, parkAll } from './tabs.mjs';
import { refreshIcon } from './toolbar.mjs';

export async function handle(msg, sender) {
  switch (msg.type) {
    case 'hello': return onHello(msg, sender.tab);
    case 'progress': return onProgress(msg, sender.tab);
    case 'add-tab': {
      const tab = await chrome.tabs.get(msg.tabId);
      return addFromTab(tab, !!msg.close);
    }
    case 'park-all': return parkAll();
    case 'open': return openItem(msg.id);
    case 'add-url': return addUrl(msg.url, msg.title, msg.status);
    case 'import-yummy': return importYummy(msg.entries || []);
    case 'update': return mutate(items => {
      const it = items.find(i => i.id === msg.id);
      if (!it) return;
      const wasDone = it.status === 'done';
      for (const k of EDITABLE) if (k in msg.patch) it[k] = msg.patch[k];
      if ('total' in msg.patch) it.total = Math.max(0, Number(it.total) || 0);
      if ('url' in msg.patch) it.lastUrl = it.url;
      if ('title' in msg.patch) it.autoTitle = false;
      if ('watched' in msg.patch) setWatched(it, msg.patch.watched, { bulk: 3 });
      if ('status' in msg.patch) { it.statusAt = Date.now(); if (it.status !== 'deleted') it.deletedAt = 0; }
      if ('myRating' in msg.patch) { it.myRating = Math.max(0, Math.min(10, Number(it.myRating) || 0)); it.ratedAt = Date.now(); }
      return { item: it, finished: !wasDone && it.status === 'done' };
    }).then(r => { if (r?.finished) offerNext(r.item.id); return r; });
    // "Delete" moves the item to "deleted", from where it can be restored.
    case 'delete': return mutate(items => {
      const it = items.find(i => i.id === msg.id);
      if (!it) return;
      const prevStatus = it.status;
      it.prevStatus = prevStatus;
      it.status = 'deleted';
      it.deletedAt = Date.now();
      it.openTabId = null;
      return { item: it, prevStatus };
    });
    case 'restore': return mutate(items => {
      const it = items.find(i => i.id === msg.id);
      if (!it) return;
      it.status = msg.status || (it.prevStatus && it.prevStatus !== 'deleted' ? it.prevStatus : 'watching');
      it.deletedAt = 0;
      return { item: it };
    });
    // Permanent deletion: dashboard only, behind a confirmation.
    case 'purge-deleted': await makeBackup('before-purge'); return mutate(items => {
      const before = items.length;
      for (let i = items.length - 1; i >= 0; i--) if (items[i].status === 'deleted') items.splice(i, 1);
      return { removed: before - items.length };
    });
    case 'import': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); await makeBackup('before-import'); return mutate(items => {
      const incoming = Array.isArray(msg.items) ? msg.items : [];
      const keys = new Set(items.map(i => normUrl(i.url)));
      let added = 0;
      for (const raw of incoming) {
        if (!raw || !raw.url || keys.has(normUrl(raw.url))) continue;
        const it = migrate(newItem({
          title: raw.title || titleFromUrl(raw.url), url: raw.url, lastUrl: raw.lastUrl || raw.url,
          poster: raw.poster || '', status: STATUSES[raw.status] || raw.status === 'deleted' ? raw.status : 'watching',
          watched: Array.isArray(raw.watched) ? raw.watched : undefined, episode: Number(raw.episode) || 0,
          current: Number(raw.current) || 0, total: Number(raw.total) || 0, note: raw.note || '',
          addedAt: raw.addedAt || Date.now(), lastOpenedAt: raw.lastOpenedAt || 0, lastClosedAt: raw.lastClosedAt || 0,
          episodeAt: raw.episodeAt || 0, deletedAt: raw.deletedAt || 0, meta: raw.meta || undefined
        }));
        items.push(it);
        keys.add(normUrl(raw.url));
        added++;
      }
      return { added };
    });
    case 'settings': {
      const { settings } = await getState();
      const next = { ...settings, ...msg.settings };
      next.staleDays = Math.max(1, Math.min(365, Number(next.staleDays) || 14));
      if (!Array.isArray(next.customSites)) next.customSites = [];
      if (!Array.isArray(next.adultSites)) next.adultSites = [];
      next.adultSites = next.adultSites.filter(h => next.customSites.includes(h));
      next.adult = !!next.adult;
      if (!['auto', 'classic', 'yummy', 'violet', 'custom'].includes(next.theme)) next.theme = 'auto';
      if (!['system', 'light', 'dark'].includes(next.mode)) next.mode = 'system';
      if (!['auto', 'winter', 'spring', 'summer', 'autumn', 'off'].includes(next.season)) next.season = 'auto';
      next.motion = next.motion !== false;
      next.holidays = next.holidays !== false;
      next.recap = next.recap !== false;
      next.watchIn = next.watchIn === 'site' ? 'site' : 'tsuzuki';
      if (next.custom) {
        const c = next.custom;
        next.custom = {
          accent: /^#[0-9a-f]{6}$/i.test(c.accent || '') ? c.accent.toLowerCase() : '#d9363e',
          bg: c.bg === 'tinted' ? 'tinted' : 'plain', side: c.side === 'light' ? 'light' : 'dark', yummy: c.yummy !== false
        };
      }
      next.seasonIcon = next.seasonIcon !== false;
      next.notifyRooms = next.notifyRooms !== false;
      if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(next.birthday || '')) next.birthday = '';
      await chrome.storage.local.set({ settings: next });
      refreshIcon();
      if (String(next.adultSites) !== String(settings.adultSites || []) || String(next.customSites) !== String(settings.customSites || [])) {
        await mutate(() => {});   // re-mark 18+ titles after the site lists changed
      }
      return { settings: next };
    }
    case 'search': return { results: await searchYummy(msg.q, msg.limit) };
    case 'catalog': return { results: await catalogYummy(msg) };
    case 'catalog-filters': return await catalogFilters();
    case 'notes-list': {
      const notes = await Notes.resolveNotes((await getState()).items);
      return { notes: notes.filter(Notes.isActive), snoozed: notes.filter(n => !n.dismissed && !Notes.isActive(n)).length };
    }
    case 'notes-seen': await Notes.markAllSeen(); refreshIcon(); return {};
    case 'note-action': {
      if (msg.action === 'dismiss') await Notes.updateNote(msg.id, { dismissed: true });
      if (msg.action === 'snooze') await Notes.updateNote(msg.id, { snoozeUntil: Notes.tomorrowMorning(), seen: false });
      if (msg.action === 'plan') {
        const n = await Notes.updateNote(msg.id, { dismissed: true, handled: true });
        if (n?.url) await addUrl(n.url, n.newTitle || n.title || '', 'planned');
        if (n?.recId) Friends.answer(n.recId, 'planned').catch(() => {});
      }
      if (msg.action === 'room') {
        const n = await Notes.updateNote(msg.id, { dismissed: true, handled: true });
        if (n?.roomId) chrome.notifications?.clear('room:' + n.roomId);
        if (n?.roomId) chrome.tabs.create({ url: chrome.runtime.getURL(`watch/watch.html?room=${encodeURIComponent(n.roomId)}`) });
      }
      if (msg.action === 'dismiss') {
        const n = (await Notes.getNotes()).find(x => x.id === msg.id);
        if (n?.recId) Friends.answer(n.recId, 'dismissed').catch(() => {});
      }
      refreshIcon();
      return {};
    }
    case 'account-status': {
      if (msg.fresh && (await Sync.getSession())) { try { await Sync.loadRole(); } catch {} }
      return accountStatus();
    }
    case 'diag': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); return diagnostics();
    case 'qa': return qaAction(msg.kind, msg);
    case 'perf': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); return perfSnapshot();
    case 'perf-page': {
      await Perf.record('page:' + msg.name, msg.ms);
      if (msg.heapMB) await chrome.storage.local.set({ perfPages: { heapMB: msg.heapMB, at: Date.now() } });
      return {};
    }
    case 'perf-users': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); return { users: await Sync.rpc('perf_overview') };
    case 'perf-report': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); await reportPerf(true); return {};
    case 'perf-reset': if (!canAdmin(await role())) throw new Error(t('Лише для адміна')); await Perf.reset(); return {};
    // friends
    case 'friends': return Friends.overview();
    case 'friend-add': return Friends.addFriend(msg.code);
    case 'friend-respond': await Friends.respond(msg.id, msg.accept); return {};
    case 'friend-remove': await Friends.removeFriend(msg.id); return {};
    // watching together (3.1); every answer is the room view { id, channel, state, seq, members, now… }
    case 'room-create': return { room: await Rooms.create(msg.room || {}) };
    case 'room-join': return { room: await Rooms.join(msg.code) };
    case 'room-poll':
      try { return { room: await Rooms.poll(msg.room, msg.ready) }; }
      catch (e) { if (e.code) return { gone: true, message: e.message }; throw e; }   // left or deleted
    case 'room-set': return { room: await Rooms.set(msg.room, msg.state, msg.episode, msg.dub) };
    case 'room-leave': await Rooms.leave(msg.room); return {};
    case 'room-invite': await Rooms.invite(msg.room, msg.friend); return {};
    case 'room-invites': await Rooms.pollInvites(); return {};
    case 'set-name': await Friends.setName(msg.name); return {};
    case 'friend-items': return { items: await Friends.friendItems(msg.id) };
    case 'list-create': return { id: await Friends.createList(msg.name, msg.members || []) };
    case 'list-member': await Friends.addMember(msg.id, msg.member); return {};
    case 'list-leave': await Friends.leaveList(msg.id); return {};
    case 'list-detail': return Friends.listDetail(msg.id, (await getState()).items);
    case 'list-add': await Friends.addToList(msg.id, msg.item); return {};
    case 'list-remove': await Friends.removeFromList(msg.id, msg.key); return {};
    case 'recommend': await Friends.recommend(msg.to, msg.item, msg.message); return {};
    case 'rec-answer': {
      if (msg.status === 'planned') await addUrl(msg.url, msg.title || '', 'planned');
      await Friends.answer(msg.id, msg.status);
      const notes = await Notes.getNotes();
      for (const n of notes.filter(n => n.recId === msg.id)) await Notes.updateNote(n.id, { dismissed: true, handled: true });
      refreshIcon();
      return {};
    }
    case 'friends-poll': await pollFriends(); return {};
    case 'update-status': return updateStatus();
    case 'release-links': return { latestUrl: Sync.publicFileUrl('tsuzuki-latest.zip') };
    case 'update-check': await Release.checkForUpdate(); return updateStatus();
    case 'update-dismiss': await Release.dismissUpdate(msg.version); return {};
    case 'whats-new-seen': await chrome.storage.local.remove('whatsNew'); return {};
    case 'publish': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); return Release.publish();
    case 'sign-up':
    case 'sign-in': {
      await makeBackup('before-sign-in');
      const r = msg.type === 'sign-up' ? await Sync.signUp(msg.email, msg.password) : await Sync.signIn(msg.email, msg.password);
      if (r.needsConfirm) return r;
      // Titles saved without an account: add them to the account, or start from what the account has.
      if (msg.keepLocal === false) await wipeLocal();
      await Sync.setSyncMeta({ lastPushAt: 0, lastPullAt: '1970-01-01T00:00:00Z' }); // first sync uploads/downloads everything
      chrome.alarms.create('sync', { periodInMinutes: 30 });
      const s = await syncNow('sign-in');
      if (msg.remember !== false) await rememberCurrent();
      return { ...r, ...s, ...(await accountStatus()) };
    }
    // Signing out pushes pending changes, then clears this browser: the titles live in the account.
    case 'sign-out': {
      let synced = true, error = '';
      try { await syncNow('sign-out'); } catch (e) { synced = false; error = String(e.message || e); }
      if (!synced && !msg.force) return { needsForce: true, syncError: error };
      if (!synced) await makeBackup('before-sign-out');   // keep unsynced changes recoverable
      await wipeLocal({ keepBackups: !synced });
      const me = (await Sync.getSession())?.user?.id;
      if (me) await forgetAccount(me);     // "Sign out" also forgets the account on this device
      await Sync.signOut();
      return accountStatus();
    }
    case 'accounts': return { accounts: await listAccounts() };
    case 'switch-account': return switchAccount(msg.id, { force: !!msg.force });
    case 'park-account': return parkAccount({ force: !!msg.force });
    case 'forget-account': await forgetAccount(msg.id); return { accounts: await listAccounts() };
    case 'sync-now': { const r = await syncNow('manual'); return { ...r, ...(await accountStatus()) }; }
    case 'admin-users': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); return { users: await Sync.listUsers() };
    case 'admin-set-role': if ((await role()) !== 'admin') throw new Error(t('Лише для адміна')); await Sync.setRole(msg.id, msg.role); await setSavedRole(msg.id, msg.role); return { ok: true };
    case 'backup-now': return makeBackup(msg.reason === 'before-update' ? 'before-update' : 'manual');
    case 'backups-list': {
      const { backups = [] } = await chrome.storage.local.get('backups');
      return { backups: backups.map(({ at, reason, count }) => ({ at, reason, count })) };
    }
    case 'backup-get': {
      const { backups = [] } = await chrome.storage.local.get('backups');
      return { backup: backups.find(x => x.at === msg.at) || null };
    }
    case 'backup-restore': {
      if (!canAdmin(await role())) throw new Error(t('Лише для адміна'));
      const { backups = [] } = await chrome.storage.local.get('backups');
      const snap = backups.find(x => x.at === msg.at);
      if (!snap) throw new Error(t('Копію не знайдено'));
      await makeBackup('before-restore');
      return mutate((items, _s, progress) => {
        const open = new Map(items.map(i => [i.id, i.openTabId]));
        items.length = 0;
        for (const it of snap.data.items) items.push({ ...it, openTabId: open.get(it.id) || null });
        for (const k of Object.keys(progress)) delete progress[k];
        Object.assign(progress, snap.data.progress || {});
        return { restored: items.length };
      });
    }
    case 'refresh-meta': return refreshMeta({ force: !!msg.force, ids: msg.ids || null });
    case 'open-dashboard': await openDashboard(msg); return {};
    case 'open-update': await openDashboard({ list: 'home', update: true }); return {};
    default: throw new Error('Unknown action: ' + msg.type);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const t0 = performance.now();
  handle(msg, sender).then(r => sendResponse(r || {}), e => sendResponse({ error: String(e.message || e) }))
    .finally(() => { if (msg?.type && !NO_TIMING.has(msg.type)) Perf.record('msg:' + msg.type, performance.now() - t0); });
  return true;
});
