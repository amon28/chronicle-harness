// A pin, a rename or a move saves only the chat's record (conversations.putHead) – and never loses a message by it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ctl } from './helpers/fakeidb.js';
import { conversations, setSaveErrorHandler } from '../../src/store.js';
import { idbSource } from '../../src/backupsource.js';
import { DB_NAME, STORE } from '../../src/dbnames.js';

const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
const chat = (id, n = 3) => ({ id, title: 'A', createdAt: 1, updatedAt: 1, messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i}` })) });
const texts = async (id) => (await conversations.get(id))?.messages.map((m) => m.content);
const db = () => new Promise((res) => { const q = indexedDB.open(DB_NAME); q.onsuccess = () => res(q.result); });
/** As the version before decision 260 wrote it: the messages in the record, no mark. */
const asBefore = async (c) => {
  const t = (await db()).transaction([STORE], 'readwrite');
  t.objectStore(STORE).put(c);
  await new Promise((res) => (t.oncomplete = res));
};
beforeEach(() => {
  ls.clear();
  ctl.delay = 0;
  ctl.fail = 0;
  ctl.puts.length = 0;
  setSaveErrorHandler(null);
});

describe('putHead', () => {
  it('a change of the record is saved and the messages stay, for the app and for a backup', async () => {
    const c = chat('a');
    await conversations.put(c);
    c.pinned = true;
    c.title = 'B';
    await conversations.putHead(c);
    expect(await conversations.get(c.id)).toEqual(c);
    expect(await idbSource(await db()).chat(c.id)).toEqual(c);
  });
  it('a chat an earlier version saved is saved whole', async () => {
    const c = chat('b');
    await conversations.get('open the database');
    await asBefore(c);
    await conversations.putHead({ ...c, pinned: true });
    expect(await conversations.get(c.id)).toEqual({ ...c, pinned: true });
    expect((await conversations.heads()).find((x) => x.id === c.id)).toMatchObject({ split: 1, pinned: true });
    expect(await conversations.messagesOf(c.id)).toHaveLength(3);
  });
  it('a chat that is not in the database yet is saved whole', async () => {
    await conversations.putHead(chat('c'));
    expect(await texts('c')).toHaveLength(3);
  });
  it('a chat whose messages are not loaded keeps them; a temporary one is not written', async () => {
    await conversations.put(chat('d'));
    const c = Object.defineProperty({ id: 'd', title: 'A', updatedAt: 1, pinned: true }, 'messages', { get: () => Object.freeze([]), enumerable: false });
    await conversations.putHead(c);
    expect(await conversations.get(c.id)).toMatchObject({ pinned: true });
    expect(await texts(c.id)).toHaveLength(3);
    await conversations.putHead({ ...chat('t'), temp: true });
    expect(await conversations.get('t')).toBeNull();
  });
  it('during a whole save of the same chat, and one after it: the last state of both is kept', async () => {
    const c = chat('e');
    await conversations.put(c);
    ctl.delay = 15;
    c.messages.push({ role: 'user', content: 'sent now' });
    const whole = conversations.put(c);
    c.pinned = true;
    const head = conversations.putHead(c);
    c.messages.push({ role: 'assistant', content: 'the reply' });
    const after = conversations.put(c);
    await Promise.all([whole, head, after]);
    expect(await conversations.get(c.id)).toEqual(c);
    c.title = 'Named';
    await Promise.all([conversations.putHead(c), conversations.remove(c.id)]); // deleted while it is saved: gone
    expect(await conversations.get(c.id)).toBeNull();
  });
  it('a value the database cannot copy is left out, the rest is saved', async () => {
    const c = chat('f');
    await conversations.put(c);
    await conversations.putHead({ ...c, pinned: true, odd: () => 1 });
    expect(await conversations.get(c.id)).toEqual({ ...c, pinned: true });
  });
  it('after a whole save that failed, the messages are written too', async () => {
    const c = chat('g');
    await conversations.put(c);
    c.messages.push({ role: 'user', content: 'the phone was full' });
    ctl.fail = 1;
    await expect(conversations.put(c)).rejects.toThrow();
    await conversations.putHead(c);
    expect(await texts(c.id)).toHaveLength(4);
  });
  it('only a greeting in it, or nothing: the messages go with the record (a new greeting is not saved by itself)', async () => {
    const c = { ...chat('k', 0), personaId: 'alba', messages: [{ role: 'assistant', greeting: true, personaId: 'alba', content: 'I am Alba.' }] };
    await conversations.put(c);
    c.personaId = 'boris';
    c.messages = [{ role: 'assistant', greeting: true, personaId: 'boris', content: 'I am Boris.' }];
    await conversations.putHead(c);
    expect(await conversations.get(c.id)).toEqual(c);
    c.messages = []; // a character without a greeting
    await conversations.putHead(c);
    expect(await texts(c.id)).toEqual([]);
  });
  it('a failed save is said, and rejects', async () => {
    const said = vi.fn();
    const c = chat('h');
    await conversations.put(c);
    setSaveErrorHandler(said);
    ctl.fail = 1;
    await expect(conversations.putHead({ ...c, title: 'B' })).rejects.toThrow(/aborted/);
    expect(said).toHaveBeenCalledTimes(1);
    expect((await conversations.get(c.id)).title).toBe('A');
  });
  it('writes no messages and makes no JSON copy', async () => {
    const c = chat('i');
    await conversations.put(c);
    ctl.puts.length = 0;
    const json = vi.spyOn(JSON, 'stringify');
    await conversations.putHead(c);
    const copies = json.mock.calls.length;
    json.mockRestore();
    expect([ctl.puts, copies]).toEqual([['conversations'], 0]);
  });
});

it('after the failed save was made good, only the record again', async () => {
  const c = chat('j');
  await conversations.put(c);
  ctl.fail = 1;
  await conversations.put(c).catch(() => {});
  await conversations.put(c);
  ctl.puts.length = 0;
  await conversations.putHead(c);
  expect(ctl.puts).toEqual(['conversations']);
});
