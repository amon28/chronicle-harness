// Decision 762: where the parts of rounds 5 to 9 meet in the user's data.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const table = () => {
    const m = new Map();
    return { m, all: async () => [...m.values()], get: async (id) => m.get(id) ?? null, put: async (x) => void m.set(x.id, structuredClone(x)), remove: async (id) => void m.delete(id), clear: async () => m.clear(), ids: async () => [...m.keys()], keys: async () => [...m.keys()] };
  };
  return { lossMark: { at: undefined, get: async () => db.lossMark.at, put: async (x) => void (db.lossMark.at = x) }, liveReplies: { remove: async () => {}, all: async () => [] }, mergeMark: { put: async () => {} }, conversations: table(), workspaces: table(), art: { ...table(), read: async () => null }, pics: { keys: async () => [], get: async () => null, put: async () => {} }, pictures: { list: async () => [], remove: async () => {} }, phoneReviews: { removeAll: async () => {} }, kvMove: { keys: async () => [], get: async () => null, put: async () => {} }, gitData: { remove: async () => {} }, vectors: { remove: async () => {} } };
});
vi.mock('../../src/store.js', () => db);

import { fakeFs } from './helpers/fakefs.js';
import { GONE } from '../../src/copyrule.js';
import { holdsKeys, withKeysOf, withoutKeysIn } from '../../src/secretsout.js';
import { applyBackup, buildBackup, filesGone, readBackup } from '../../src/backup.js';

const file = (s, mtime = 1) => ({ data: new TextEncoder().encode(s), mtime });
const chat = (id, updatedAt, more = {}) => ({ id, title: id, updatedAt, messages: [{ role: 'user', content: 'words of ' + id }], ...more });
const names = (id) => Object.keys(db.workspaces.m.get(id)?.files || {}).sort();
const m = new Map();
beforeEach(() => {
  globalThis.__ocmFiles = fakeFs();
  m.clear();
  db.lossMark.at = undefined;
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
  for (const t of [db.conversations, db.workspaces]) t.m.clear();
});
// (each case has its own chats: sandbox.js keeps the files it has read in memory)
async function backupOf(chats, files = {}, settings = {}) {
  for (const c of chats) db.conversations.m.set(c.id, c);
  for (const [id, f] of Object.entries(files)) db.workspaces.m.set(id, { id, files: f });
  const { zip } = await buildBackup({ personas: [], ...settings });
  for (const t of [db.conversations, db.workspaces]) t.m.clear();
  return readBackup(zip);
}

it('the database was lost and the chats came back without files: a merge brings those of a deleted chat that this one works in', async () => {
  const parsed = await backupOf([chat('c1', 20, { workspace: 'dead1' })], { dead1: { 'plan.txt': file('the plan') } });
  db.conversations.m.set('c1', chat('c1', 20, { workspace: 'dead1' })); // from the second copy (758)
  filesGone(true);
  await applyBackup(parsed, 'merge', {});
  expect(names('dead1')).toEqual(['plan.txt']);
});
it('…and those of a chat that has got a new file meanwhile ("Not now", and you went on in it)', async () => {
  const parsed = await backupOf([chat('c2', 20)], { c2: { 'old.txt': file('old'), 'both.txt': file('older', 1) } });
  db.conversations.m.set('c2', chat('c2', 30));
  db.workspaces.m.set('c2', { id: 'c2', files: { 'new.txt': file('new', 5), 'both.txt': file('newer', 5) } });
  filesGone(true);
  await applyBackup(parsed, 'merge', {});
  expect(names('c2')).toEqual(['both.txt', 'new.txt', 'old.txt']);
  expect(new TextDecoder().decode(db.workspaces.m.get('c2').files['both.txt'].data)).toBe('newer');
});
it('…and when the chat itself is newer in the backup, and the deleted chat\'s files have got a new one here', async () => {
  const parsed = await backupOf([chat('c3', 40, { workspace: 'dead3' })], { dead3: { 'plan.txt': file('the plan') } });
  db.conversations.m.set('c3', chat('c3', 30, { workspace: 'dead3' }));
  db.workspaces.m.set('dead3', { id: 'dead3', files: { 'new.txt': file('new', 5) } });
  filesGone(true);
  await applyBackup(parsed, 'merge', {});
  expect(names('dead3')).toEqual(['new.txt', 'plan.txt']);
});
it('…and after a merge of a backup made since the loss, which has no files: the older one still brings them, once', async () => {
  const old = await backupOf([chat('g1', 20)], { g1: { 'a.txt': file('a'), 'b.txt': file('b') } });
  old.data.exportedAt = new Date(Date.now() - 864e5).toISOString();
  filesGone(true);
  const since = await backupOf([chat('g1', 20)]);
  since.data.exportedAt = new Date(Date.now() + 1000).toISOString();
  db.conversations.m.set('g1', chat('g1', 20));
  await applyBackup(since, 'merge', {}); // the automatic one of the night after
  expect(names('g1')).toEqual([]);
  await applyBackup(old, 'merge', {});
  expect(names('g1')).toEqual(['a.txt', 'b.txt']);
  expect(filesGone()).toBe(false);
});
it('…lost twice: the first time counts', () => {
  m.set('ocm_filesgone', '1700000000000');
  filesGone(true);
  expect(m.get('ocm_filesgone')).toMatch(/^1700000000000 1\d{12}$/);
  m.set('ocm_filesgone', '1'); // an earlier version's
  filesGone(true);
  expect(m.get('ocm_filesgone')).toMatch(/^(1\d{12}) \1$/);
});
it('…a Replace ends it, and so does a merge after the note of an earlier version, without a time', async () => {
  const later = await backupOf([chat('g2', 20)]);
  later.data.exportedAt = new Date(Date.now() + 1000).toISOString();
  filesGone(true);
  await applyBackup(later, 'replace', {});
  expect(filesGone()).toBe(false);
  m.set('ocm_filesgone', '1');
  await applyBackup(later, 'merge', {});
  expect(filesGone()).toBe(false);
});
it('…closed right after the loss was noted, or right after it was seen to: localStorage was not on the disk yet, the database knows', async () => {
  const parsed = await backupOf([chat('g3', 20)], { g3: { 'a.txt': file('a'), 'b.txt': file('b') } });
  parsed.data.exportedAt = '2026-01-01T00:00:00Z';
  db.conversations.m.set('g3', chat('g3', 20));
  filesGone(true);
  const late = m.get('ocm_filesgone');
  m.clear();
  await applyBackup(parsed, 'merge', {});
  expect(names('g3')).toEqual(['a.txt', 'b.txt']);
  m.set('ocm_filesgone', late);
  db.workspaces.m.set('g3', { id: 'g3', files: { 'b.txt': file('b') } }); // a.txt deleted since
  await applyBackup(parsed, 'merge', {});
  expect([names('g3'), filesGone()]).toEqual([['b.txt'], false]);
});
it('…but a merge with nothing lost leaves the files of a chat that is newer here as they are', async () => {
  const parsed = await backupOf([chat('c4', 20)], { c4: { 'deleted-since.txt': file('old') } });
  db.conversations.m.set('c4', chat('c4', 30));
  db.workspaces.m.set('c4', { id: 'c4', files: { 'new.txt': file('new', 5) } });
  await applyBackup(parsed, 'merge', {});
  expect(names('c4')).toEqual(['new.txt']);
});
it('Merge: a mod that comes with the backup has what it had saved', async () => {
  const parsed = await backupOf([], {}, { mods: [{ id: 'mod_a', name: 'Habits' }, { id: 'mod_b', name: 'Dice' }], modData: { mod_a: { days: 40 }, mod_b: { n: 1 } }, modPrefs: { mod_a: { colour: 'red' } } });
  const { settings } = await applyBackup(parsed, 'merge', { mods: [{ id: 'mod_b', name: 'Dice' }], modData: { mod_b: { n: 7 } } });
  expect(settings.modData).toEqual({ mod_a: { days: 40 }, mod_b: { n: 7 } });
  expect(settings.modPrefs).toEqual({ mod_a: { colour: 'red' } });
});
it('a backup without keys: none in the command or the address of an MCP server either; Replace keeps those of this phone', async () => {
  const mcpServers = [
    { id: 'm1', name: 'Local', transport: 'stdio', command: "NOTION_TOKEN='ntn_abc123' LANG=C npx -y @notion/mcp --api-key sk-zzz999 --port 8080", bridgeSecret: 'b' },
    { id: 'm2', name: 'Remote', url: 'https://mcp.example.com/mcp?api_key=geheim77&lang=en' },
    { id: 'm3', name: 'Plain', transport: 'stdio', command: 'npx -y some-server /workspace' },
  ];
  const parsed = await backupOf([], {}, { mcpServers });
  const text = JSON.stringify(parsed.data);
  for (const key of ['ntn_abc123', 'sk-zzz999', 'geheim77']) expect(text).not.toContain(key);
  expect(text).toContain('LANG=C npx -y @notion/mcp');
  expect(text).toContain('lang=en');
  expect(parsed.data.settings.mcpServers[2].command).toBe('npx -y some-server /workspace');
  const { settings } = await applyBackup(parsed, 'replace', { mcpServers });
  expect(settings.mcpServers.map((x) => x.command || x.url)).toEqual(mcpServers.map((x) => x.command || x.url));
});
it('what counts as a key in a command or an address', () => {
  for (const [line, is] of [
    ["GITHUB_PAT='ghp_x y' OPENAI_API_KEY=sk-1 KEYBOARD=us AUTHOR=alex npx srv", "GITHUB_PAT=… OPENAI_API_KEY=… KEYBOARD=us AUTHOR=alex npx srv"],
    ["K='it'\\''s' DB_PASSWORD='it'\\''s' x", "K='it'\\''s' DB_PASSWORD=… x"],
    ['npx srv --token=abc --no-auth /workspace --auth-mode none --access-token --port 80', "npx srv --token=… --no-auth /workspace --auth-mode none --access-token --port 80"],
    ['npx mcp-remote https://me:pw@x.example/sse --header "Authorization: Bearer abc" --header "Accept: a/b"', "npx mcp-remote https://…@x.example/sse --header \"Authorization: …\" --header \"Accept: a/b\""],
    ['https://x.example/mcp?token=abc&a=1#t', 'https://x.example/mcp?token=…&a=1#t'],
    ['npx -y token-counter @me/auth-server', 'npx -y token-counter @me/auth-server'],
    // found by the review: keys that stayed in
    [`OPENAPI_MCP_HEADERS='{"Authorization": "Bearer ntn_1", "Notion-Version": "2022"}' npx x`, `OPENAPI_MCP_HEADERS='{"Authorization": "…", "Notion-Version": "2022"}' npx x`],
    ["npx '-y' 'x' '--api-key' 'sk 1' '--token=t2' '--header' 'Authorization: Bearer t3'", "npx '-y' 'x' '--api-key' … '--token=…' '--header' 'Authorization: …'"],
    ['npx x --header Authorization:Bearer\\ t1 postgres://u:p@ss@h/db', "npx x --header Authorization:… postgres://…@h/db"],
    ["sh -c 'A_KEY=k1 npx x'", "sh -c 'A_KEY=… npx x'"],
    ['npx x -k abc --pat p1 && API_KEYS=a,b AUTH_HEADER="Bearer t1" y', 'npx x -k … --pat … && API_KEYS=… AUTH_HEADER=… y'],
    // …without a name: by their looks (765)
    ['https://x.example/s/3f2a9c1e8b7d6a5f/mcp', 'https://x.example/s/…/mcp'],
    ['FOO=a1b2c3d4e5f6g7h8 npx x a1b2c3d4e5f6g7h8 --profile a1b2c3d4e5f6g7h8', 'FOO=… npx x … --profile …'],
    // …and what is no key, or was cut out with one
    ['export A_KEY=k1;npx x', "export A_KEY=…;npx x"],
    ['A_KEY=k1&&npx x', "A_KEY=…&&npx x"],
    ...['npx x --auth none --api-key "$MY_KEY"', 'npx -y git+ssh://git@github.com/a/b', 'GOOGLE_APPLICATION_CREDENTIALS=/root/sa.json npx x', 'x --token $(cat /root/t.txt) --header "Authorization: Bearer ${T}"', 'A_KEY="" x --token \'\'', 'npx x --keyboard us --max-tokens 4096', 'npx -y text2sql4bigquery99x', 'npx -y git+https://github.com/a/b#0123456789abcdef0123456789abcdef01234567'].map((x) => [x, x]),
  ])
    expect(withoutKeysIn(line)).toBe(is);
  expect(withoutKeysIn(withoutKeysIn("A_KEY='x' b --key y https://h/?key=1"))).toBe('A_KEY=… b --key … https://h/?key=…');
});
it('a long line does not hold the app up (60,000 characters took 1 s)', () => {
  const t = performance.now();
  for (const x of ['a.', 'a-', "KEY='", ' -H "key:', ' --key', '?key=', '"key" ', '$(']) withoutKeysIn(x.repeat(30000));
  expect(performance.now() - t).toBeLessThan(700);
});
it('Replace with a backup without keys, the server changed here since: its keys stay, by their names, and go to no other host', async () => {
  const at = (command, url) => [{ id: 'm1', name: 'Local', transport: 'stdio', command, bridgeSecret: 'b' }, { id: 'm2', name: 'Remote', url }];
  const parsed = await backupOf([], {}, { mcpServers: at("NOTION_TOKEN='ntn_1' npx -y @notion/mcp '--api-key' 'k 2'", 'https://a.example/mcp?key=k3') });
  const go = async (...x) => (await applyBackup({ ...parsed, data: structuredClone(parsed.data) }, 'replace', { mcpServers: at(...x) })).settings.mcpServers.map((s) => s.command || s.url);
  expect(await go("NOTION_TOKEN='ntn_new$1' npx -y @notion/mcp@2 '--api-key' 'k 4' --port 1", 'https://a.example/v2?key=k5')).toEqual(["NOTION_TOKEN='ntn_new$1' npx -y @notion/mcp '--api-key' 'k 4'", 'https://a.example/mcp?key=k5']);
  expect((await go('npx other', 'https://b.example/mcp?key=k5&a=1')).join()).toBe("NOTION_TOKEN=… npx -y @notion/mcp '--api-key' …,https://a.example/mcp?key=…");
  expect(withKeysOf("A_KEY='mine'", "A_KEY='other'")).toBe("A_KEY='mine'");
  expect(withKeysOf('npx mcp-remote https://a.example/sse --header "Authorization: …"', 'npx mcp-remote https://b.example/sse --header "Authorization: Bearer t"')).toContain('…');
});
it('“Check a backup” sees a key that is only in a command or an address', () => {
  const has = (x) => holdsKeys({ mcpServers: [x] });
  expect([has({ command: "A_TOKEN='t' npx x" }), has({ url: 'https://h/mcp?api_key=1' }), has({ command: "A_TOKEN='' npx x --token …" }), has({ command: 'npx -y srv /workspace' })]).toEqual([true, true, false, false]);
});
it('a loss, "Not now", and merges of backups made since: a file you deleted on purpose stays away, one of a chat without any files comes', async () => {
  const since = await backupOf([chat('h1', 20), chat('h2', 20)], { h1: { 'a.txt': file('a'), 'deleted.txt': file('x') }, h2: { 'c.txt': file('c') } });
  since.data.exportedAt = new Date(Date.now() + 1000).toISOString();
  filesGone(true);
  for (const id of ['h1', 'h2']) db.conversations.m.set(id, chat(id, 20));
  db.workspaces.m.set('h1', { id: 'h1', files: { 'a.txt': file('a') } });
  await applyBackup(since, 'merge', {});
  expect([names('h1'), names('h2'), filesGone()]).toEqual([['a.txt'], ['c.txt'], true]);
});
it('lost twice: a backup made in between brings what was made in between, and does not end it', async () => {
  const between = await backupOf([chat('h3', 20)], { h3: { 'made-between.txt': file('b') } });
  between.data.exportedAt = new Date(Date.now() - 1000).toISOString();
  m.set('ocm_filesgone', String(Date.now() - 864e5));
  filesGone(true);
  db.conversations.m.set('h3', chat('h3', 30));
  db.workspaces.m.set('h3', { id: 'h3', files: { 'new.txt': file('n') } });
  await applyBackup(between, 'merge', {});
  expect([names('h3'), filesGone()]).toEqual([['made-between.txt', 'new.txt'], true]);
});
describe('a chat that came back with grey squares for its photos', () => {
  const photo = 'data:image/jpeg;base64,' + 'A'.repeat(9000), said = (images, more = []) => [{ role: 'user', content: 'look', at: 1, images }, { role: 'assistant', content: 'nice', at: 2 }, ...more], more = [{ role: 'user', content: 'and on', at: 3 }];
  it('you went on in it: Merge brings the photos, and your words stay', async () => {
    const parsed = await backupOf([{ ...chat('p1', 20), messages: said([photo]) }]);
    db.conversations.m.set('p1', { ...chat('p1', 30), locked: 1, messages: said([GONE], more) });
    await applyBackup(parsed, 'merge', {});
    expect(db.conversations.m.get('p1')).toMatchObject({ updatedAt: 30, locked: 1, messages: said([photo], more) });
  });
  it('a newer one with grey squares, of a backup made after the loss, does not take the photos away that are here', async () => {
    const parsed = await backupOf([{ ...chat('p2', 30), messages: said([GONE], more) }]);
    db.conversations.m.set('p2', { ...chat('p2', 20), messages: said([photo]) });
    await applyBackup(parsed, 'merge', {});
    expect(db.conversations.m.get('p2')).toMatchObject({ updatedAt: 30, messages: said([photo], more) });
  });
});
