// decision 405: backup.json is written a chat at a time (one JSON.stringify of every chat froze the app for seconds),
// with the same text as before, and the automatic backup waits between the pieces while you type.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => {
  const table = () => {
    const m = new Map();
    return { m, all: async () => [...m.values()], get: async (id) => m.get(id) ?? null, put: async (x) => void m.set(x.id, x), ids: async () => [...m.keys()], keys: async () => [...m.keys()] };
  };
  return { conversations: table(), workspaces: table(), art: { ...table(), read: async () => null }, kvMove: table(), pics: { keys: async () => [], get: async () => null } };
});
vi.mock('../../src/store.js', () => db);

import { unzipSync, strFromU8 } from 'fflate';
import { buildBackup, readBackup } from '../../src/backup.js';

beforeEach(() => db.conversations.m.clear());
const chat = (i) => ({ id: 'c' + i, title: `chat ${i} “ü” 😀`, updatedAt: i, messages: Array.from({ length: 40 }, (_, k) => ({ role: k % 2 ? 'assistant' : 'user', content: 'x'.repeat(500) + k })) });

describe('backup.json, a chat at a time', () => {
  it('is the same JSON as the whole thing at once, and reads back', async () => {
    for (let i = 0; i < 30; i++) db.conversations.m.set('c' + i, chat(i));
    const settings = { personas: [{ id: 'p', name: 'Alex' }], memories: [] };
    const pause = vi.fn(async () => {});
    const { zip, stats } = await buildBackup(settings, { pause });
    const text = strFromU8(unzipSync(zip)['backup.json']);
    const data = JSON.parse(text);
    expect(text).toBe(JSON.stringify({ app: 'chronicle', version: 1, exportedAt: data.exportedAt, settings: data.settings, conversations: [...db.conversations.m.values()] }));
    expect(data.conversations).toHaveLength(30);
    expect(stats.chats).toBe(30);
    expect(pause.mock.calls.length).toBeGreaterThan(1); // between pieces, not once for all of it
    expect(readBackup(zip).data.conversations[29].title).toBe('chat 29 “ü” 😀');
  });

  it('no chats, and a backup of everything, still make valid JSON', async () => {
    const { zip } = await buildBackup({ personas: [] }, { everything: true });
    const data = JSON.parse(strFromU8(unzipSync(zip)['backup.json']));
    expect(data).toMatchObject({ app: 'chronicle', conversations: [], everything: true });
  });
});
