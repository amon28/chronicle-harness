// Decision 614: chats with their files as one .zip – what goes in, what stays out, and back in again.
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../src/store.js', () => ({ workspaces: { get: async () => null, put: async () => {}, ids: async () => [] }, conversations: {}, pics: {} }));
const { filesFromZip, keepOut, readChatsZip, secretValues, withoutKeys, writeChatsZip } = await import('../../src/chatzip.js');
const { openZip } = await import('../../src/zipread.js');
const { changedCharacters, planChatImport } = await import('../../src/chatexport.js');

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const f = (s, more = {}) => ({ data: enc(s), mtime: Date.UTC(2026, 5, 1), ...more });
const blobOf = (parts) => new Blob(parts);
const chat = (id, text) => ({ name: `${id}.chronicle.json`, bytes: enc(JSON.stringify({ format: 'chronicle-chat', version: 1, chat: { id, messages: [{ role: 'user', content: text }] } })) });
async function make(chats, opts) {
  const parts = [];
  const r = await writeChatsZip(chats, { ...opts, now: Date.UTC(2026, 10, 1) }, async (b) => parts.push(b.slice()));
  return { r, z: await openZip(blobOf(parts)) };
}

describe('what stays out', () => {
  const secrets = ['my-own-saved-key-1'];
  it('files with keys, sign-ins and private keys', () => {
    for (const p of ['.env', 'app/.env.local', 'id_ed25519', 'keys/release.jks', '.git-credentials', '.codex/auth.json']) expect(keepOut(p, enc('x'), secrets), p).not.toBe('');
    expect(keepOut('notes.txt', enc('use my-own-saved-key-1 here'), secrets)).toContain('saved keys');
    expect(keepOut('a.pem', enc('-----BEGIN RSA PRIVATE KEY-----\nabc'), [])).toContain('private key');
    expect(keepOut('b.js', enc(`const t = "ghp_${'a'.repeat(36)}"`), [])).toContain('looks like a key');
  });
  it('ordinary files go in', () => {
    for (const [p, t] of [['.env.example', 'KEY='], ['a.md', 'hello'], ['cert.pem', '-----BEGIN CERTIFICATE-----'], ['empty', '']]) expect(keepOut(p, enc(t), secrets), p).toBe('');
  });
  it('saved keys of every kind are known, and taken out of the words of a chat', () => {
    const v = secretValues({ exaKey: 'exa-123456', providers: { a: 'sk-provider' }, mcpOauth: { m: { access: 'tok"en-quoted', refresh: '' } } });
    expect(v).toEqual(['exa-123456', 'sk-provider', 'tok"en-quoted']);
    const s = withoutKeys(JSON.stringify({ t: 'it is tok"en-quoted, ok' }), v);
    expect(JSON.parse(s).t).toBe('it is [a key was here], ok');
  });
});

describe('the zip', () => {
  const spaces = { s1: { 'a/b.txt': f('one', { mode: 0o755, exec: true }), '.env': f('KEY=1'), 'pic.png': { data: new Uint8Array([1, 2]), mtime: 0 } } };
  const files = async (k) => spaces[k] || null;
  it('without files unless asked', async () => {
    const { r, z } = await make([{ title: 'A', space: 's1', file: chat('a', 'hi') }], {});
    expect(r).toEqual({ chats: 1, files: 0, left: [] });
    expect(z.names).toEqual(['chats/a.chronicle.json', 'chats.json']);
  });
  it('files, once for chats that share them, and back', async () => {
    const { r, z } = await make([{ title: 'A', space: 's1', file: chat('a', 'hi') }, { title: 'B', space: 's1', file: async () => chat('a', 'ho') }, { title: 'C', space: 'none', file: chat('c', 'x') }], { files });
    expect(r.files).toBe(2);
    expect(r.left).toEqual([{ path: '.env', why: 'keys are usually kept in it' }]);
    expect(z.names.some((n) => n.includes('.env'))).toBe(false);
    const { chats, meta } = await readChatsZip(z);
    expect(chats.map((c) => [c.title, c.dir, c.count])).toEqual([['A', 'files/1', 2], ['B', 'files/1', 2], ['C', '', 0]]);
    expect(new Set(chats.map((c) => c.file)).size).toBe(3);
    const back = await filesFromZip(z, 'files/1', meta['files/1']);
    expect(dec(back['a/b.txt'].data)).toBe('one');
    expect(back['a/b.txt']).toMatchObject({ mode: 0o755, exec: true, mtime: Date.UTC(2026, 5, 1) });
  });
  it('a name in the file cannot lead outside, and other zips are refused', async () => {
    const z = { names: ['files/1/../../etc/passwd', 'files/1/ok.txt'], get: async () => enc('x') };
    expect(Object.keys(await filesFromZip(z, 'files/1'))).toEqual(['etc/passwd', 'ok.txt']);
    await expect(readChatsZip({ get: async () => enc('{"format":"other"}') })).rejects.toThrow('not made by');
    await expect(readChatsZip({ get: async () => enc('{"format":"chronicle-chats","version":9}') })).rejects.toThrow('newer version');
  });
});

describe('a character that was changed on one side', () => {
  const here = { id: 'p1', name: 'Mira', prompt: 'New text', noMemory: true };
  const data = { chat: { id: 'c', personaId: 'p1', messages: [] }, characters: [{ id: 'p1', name: 'Mira', prompt: 'Old text' }], lorebooks: [], memories: [] };
  let n = 0;
  const ctx = (choices) => ({ personas: [here], userPersonas: [], lorebooks: [], choices, newId: () => `n${++n}`, newPersonaId: () => `p_new${++n}`, newMemoryId: () => `m${++n}` });
  it('is noticed only when it differs', () => {
    expect(changedCharacters(data, [here])).toEqual([{ id: 'p1', name: 'Mira' }]);
    expect(changedCharacters({ characters: [{ ...here }] }, [here])).toEqual([]);
    expect(changedCharacters({ characters: [{ id: 'other', name: 'X' }] }, [here])).toEqual([]);
  });
  it('both, the one here, or the file’s', () => {
    const both = planChatImport(structuredClone(data), ctx({}));
    expect(both.addPersonas).toHaveLength(1);
    expect(both.conv.personaId).toBe(both.addPersonas[0].id);
    const mine = planChatImport(structuredClone(data), ctx({ p1: 'mine' }));
    expect([mine.addPersonas.length, mine.replacePersonas.length, mine.conv.personaId]).toEqual([0, 0, 'p1']);
    const file = planChatImport(structuredClone(data), ctx({ p1: 'file' }));
    expect(file.addPersonas).toHaveLength(0);
    expect(file.replacePersonas[0]).toMatchObject({ id: 'p1', prompt: 'Old text', noMemory: true });
    expect(file.conv.personaId).toBe('p1');
  });
});
