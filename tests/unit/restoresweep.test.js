// The daily sweep of pictures (chatlist.js sweepPicsDaily, after every chat was read at the start) knows only the page's chats.
// It comes while a restore writes: the pictures of chats that only the backup has are "of no chat".
import { it, expect } from 'vitest';
import fs from 'node:fs';
import './helpers/fakeidb.js';
import * as store from '../../src/store.js';
import { applyBackup } from '../../src/backup.js';
import { picRefsIn, sweepPics, picIdOk } from '../../src/picstore.js';
const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
const src = fs.readFileSync(new URL('../../src/app/chatlist.js', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('async function sweepPicsDaily'), src.indexOf('/** The chat is saved: the copy an earlier run'));
const ID = '0123456789abcdef0123456789abcdef.png';
for (const mode of ['replace', 'merge'])
  it(`${mode}: a restored chat keeps its pictures`, async () => {
    m.clear();
    await store.pics.remove(ID);
    await store.conversations.clear();
    expect(picIdOk(ID)).toBe(true);
    const state = { convs: [{ id: 'mine', messages: [{ role: 'user', content: 'x' }] }], current: null };
    await store.conversations.put({ ...state.convs[0], updatedAt: 1 }, 'backup');
    const sweep = new Function('state', 'unloaded', 'failedMsgs', 'sweepPics', 'picRefsIn', 'liveByChat', 'chatsHeld', `${fn}; return sweepPicsDaily;`)(state, new WeakSet(), new WeakSet(), sweepPics, picRefsIn, new Map(), store.chatsHeld);
    const chat = { id: 'theirs', title: 't', updatedAt: 5, messages: [{ role: 'assistant', content: '', images: ['ocmpic:' + ID] }] };
    store.holdChats(); // stopForRestore
    await applyBackup({ data: { settings: { personas: [] }, conversations: [chat] }, ws: {}, pics: { [ID]: new Uint8Array([1, 2, 3]) } }, mode, {}, async () => {
      expect(await store.pics.get(ID)).toBeTruthy();
      await sweep(); // the last chat of a long list was just read
    });
    expect(await store.pics.get(ID)).toBeTruthy();
  });
