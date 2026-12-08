// Friends, shared lists and recommendations (Supabase functions and tables from
// supabase/upgrade-2.2-friends.sql). Everything here needs an account.
//
// Polling: with every sync the background asks for new recommendations and for titles friends
// added to shared lists since the last check, and turns them into bell notifications.

import * as Sync from './sync.mjs';
import { normUrl } from '../shared/store.mjs';

const POLL_KEY = 'friendsPoll';   // { lastSharedAt (ISO), seenRecs: [ids] }

export async function overview() {
  const [code, friends, lists, recs, names] = await Promise.all([
    Sync.rpc('my_friend_code'),
    Sync.rpc('list_friends'),
    Sync.rpc('my_shared_lists'),
    Sync.rest('recommendations?select=*&order=created_at.desc&limit=100'),
    Sync.rpc('friend_names')
  ]);
  const me = (await Sync.getSession())?.user?.id;
  const name = Object.fromEntries((names || []).map(n => [n.id, n.name]));
  return {
    me: { id: me, code, name: name[me] || '' },
    friends: friends || [],
    lists: lists || [],
    incoming: (recs || []).filter(r => r.to_user === me).map(r => ({ ...r, fromName: name[r.from_user] || '?' })),
    sent: (recs || []).filter(r => r.from_user === me).map(r => ({ ...r, toName: name[r.to_user] || '?' }))
  };
}

export const addFriend = code => Sync.rpc('send_friend_request', { code });
export const respond = (id, accept) => Sync.rpc('respond_friend_request', { other: id, accept });
export const removeFriend = id => Sync.rpc('remove_friend', { other: id });
export const setName = name => Sync.rpc('set_my_name', { name });
export const friendItems = id => Sync.rpc('friend_items', { friend: id });

export const createList = (name, members) => Sync.rpc('create_shared_list', { name, members });
export const addMember = (list, member) => Sync.rpc('add_list_member', { list, member });
export async function leaveList(id) {
  const me = (await Sync.getSession())?.user?.id;
  await Sync.rest(`shared_list_members?list_id=eq.${id}&user_id=eq.${me}`, { method: 'DELETE' });
}

// Items of a shared list plus every member's progress on them (from their own lists).
export async function listDetail(id, myItems) {
  const [items, lists] = await Promise.all([
    Sync.rest(`shared_list_items?list_id=eq.${id}&select=*&order=added_at.desc`),
    Sync.rpc('my_shared_lists')
  ]);
  const list = (lists || []).find(l => l.id === id);
  if (!list) throw new Error('not a member');
  const me = (await Sync.getSession())?.user?.id;
  const progress = {};
  for (const m of list.members || []) {
    const rows = m.id === me
      ? myItems.filter(i => i.status !== 'deleted').map(i => ({ url: i.url, status: i.status, watched: (i.watched || []).length, total: i.total || 0 }))
      : await friendItems(m.id).catch(() => []);
    progress[m.id] = Object.fromEntries((rows || []).map(r => [normUrl(r.url), { status: r.status, watched: r.watched, total: r.total }]));
  }
  return { list, items: items || [], progress };
}

export async function addToList(id, { url, title, poster }) {
  await Sync.rest('shared_list_items', {
    method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
    body: { list_id: id, item_key: normUrl(url), title, url, poster: poster || null }
  });
}
export const removeFromList = (id, key) =>
  Sync.rest(`shared_list_items?list_id=eq.${id}&item_key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' });

export async function recommend(to, { url, title, poster }, message) {
  const body = to.map(id => ({ to_user: id, item_key: normUrl(url), title, url, poster: poster || null, message: (message || '').slice(0, 500) || null }));
  await Sync.rest('recommendations', { method: 'POST', body, prefer: 'return=minimal' });
}
export const answer = (id, status) => Sync.rest(`recommendations?id=eq.${id}`, { method: 'PATCH', body: { status }, prefer: 'return=minimal' });

// New recommendations and titles friends added to shared lists -> notification records.
export async function poll() {
  if (!(await Sync.getSession())) return [];
  const st = (await chrome.storage.local.get(POLL_KEY))[POLL_KEY] || { lastSharedAt: new Date().toISOString(), seenRecs: [] };
  const me = (await Sync.getSession()).user.id;
  const [recs, shared, lists, names] = await Promise.all([
    Sync.rest(`recommendations?to_user=eq.${me}&status=eq.new&select=*&order=created_at.desc&limit=30`),
    Sync.rest(`shared_list_items?added_at=gt.${encodeURIComponent(st.lastSharedAt)}&added_by=neq.${me}&select=*&order=added_at.desc&limit=30`),
    Sync.rpc('my_shared_lists'),
    Sync.rpc('friend_names')
  ]);
  const name = Object.fromEntries((names || []).map(n => [n.id, n.name]));
  const listName = Object.fromEntries((lists || []).map(l => [l.id, l.name]));
  const out = [];
  for (const r of recs || []) {
    if (st.seenRecs.includes(r.id)) continue;
    out.push({ kind: 'recommend', itemId: 'rec:' + r.id, recId: r.id, url: r.url, title: r.title, poster: r.poster || '', who: name[r.from_user] || '?', message: r.message || '' });
    st.seenRecs.push(r.id);
  }
  for (const s of shared || []) {
    out.push({ kind: 'shared', itemId: `shared:${s.list_id}:${s.item_key}`, listId: s.list_id, listName: listName[s.list_id] || '', url: s.url, title: s.title, poster: s.poster || '', who: name[s.added_by] || '?' });
  }
  st.seenRecs = st.seenRecs.slice(-200);
  if (shared?.length) st.lastSharedAt = shared[0].added_at;
  await chrome.storage.local.set({ [POLL_KEY]: st });
  return out;
}
