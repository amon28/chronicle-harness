// Decision 614: the data exports of ChatGPT and Claude, read one conversation at a time.
import { describe, it, expect } from 'vitest';
import { zipSync } from 'fflate';
import { JsonItems, conversationFiles, eachConversation, exportedFile, readConversation, toChat } from '../../src/chatimport.js';
import { openZip } from '../../src/zipread.js';

const enc = (s) => new TextEncoder().encode(s);
const node = (id, parent, role, text, more = {}) => ({ id, parent, children: [], message: role && { id, author: { role }, create_time: 1750000000 + Number(id.slice(1)), content: { content_type: 'text', parts: [text] }, ...more } });
const gpt = {
  title: 'Pasta "night"',
  conversation_id: 'conv-1',
  create_time: 1750000000,
  update_time: 1750000900,
  current_node: 'n6',
  mapping: Object.fromEntries(
    [
      node('n0', null, null),
      node('n1', 'n0', 'system', 'hidden'),
      node('n2', 'n1', 'user', 'How long, café?', { metadata: { attachments: [{ id: 'file-ABCDEFGH1', name: 'label.png' }] } }),
      node('n3', 'n2', 'assistant', 'The first answer'),
      node('n4', 'n2', 'assistant', 'search("pasta")', { recipient: 'browser' }),
      node('n5', 'n4', 'assistant', 'Nine minutes.\ue200cite\ue202turn0search1\ue201'),
      node('n6', 'n5', 'assistant', 'Salt the water.'),
    ].map((x) => [x.id, x]),
  ),
};
const claude = {
  uuid: 'c-1',
  name: '',
  created_at: '2026-01-02T10:00:00Z',
  updated_at: '2026-01-03T10:00:00Z',
  chat_messages: [
    { uuid: 'a', sender: 'human', text: 'Read this please', created_at: '2026-01-02T10:00:00Z', attachments: [{ file_name: 'notes.txt', extracted_content: 'milk' }], files: [{ file_name: 'photo.jpg' }] },
    { uuid: 'b', sender: 'assistant', text: 'x', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'It says milk.' }, { type: 'tool_use', input: { command: 'rm -rf /' } }], created_at: '2026-01-02T10:01:00Z' },
  ],
};

describe('cutting the list into its conversations', () => {
  const text = JSON.stringify([{ a: 'brackets ]}[{ and "quotes\\" é😀' }, { b: [1, { c: 2 }] }, []], null, 1);
  it('however the pieces fall', () => {
    for (const size of [1, 2, 7, 1000]) {
      const it2 = new JsonItems();
      const b = enc(text);
      const out = [];
      for (let o = 0; o < b.length; o += size) out.push(...it2.push(b.slice(o, o + size)));
      expect(out.map((x) => JSON.parse(x)), `pieces of ${size}`).toEqual(JSON.parse(text));
      expect(it2.whole).toBe(true);
    }
  });
  it('refuses what is not a list, and says when it is cut short', async () => {
    expect(() => new JsonItems().push(enc('{"a":[]}'))).toThrow('not a list');
    const run = async (s) => {
      for await (const c of eachConversation([enc(s)])) void c;
    };
    await expect(run('[{"mapping":{}},{"mapp')).rejects.toThrow('cut short');
  });
});

describe('a conversation', () => {
  it('ChatGPT: the branch that was shown, without tools and hidden messages', () => {
    const c = readConversation(gpt);
    expect(c).toMatchObject({ source: 'chatgpt', id: 'conv-1', title: 'Pasta "night"', createdAt: 1750000000000, updatedAt: 1750000900000, branches: 1 });
    expect(c.messages.map((m) => [m.role, m.text])).toEqual([['user', 'How long, café?'], ['assistant', 'Nine minutes.\n\nSalt the water.']]);
    expect(c.messages[0].files).toEqual([{ name: 'label.png', id: 'file-ABCDEFGH1' }]);
  });
  it('Claude: words only, a title from the first message', () => {
    const c = readConversation(claude);
    expect(c.title).toBe('Read this please');
    expect(c.messages[1].text).toBe('It says milk.');
    expect(JSON.stringify(c)).not.toContain('rm -rf');
  });
  it('a loop in the file ends, and other things are not conversations', () => {
    const loop = { mapping: { a: { ...node('a1', 'b', 'user', 'x'), parent: 'b' }, b: { ...node('b1', 'a', 'user', 'y'), parent: 'a' } }, current_node: 'a' };
    expect(readConversation(loop).messages).toHaveLength(2);
    expect(readConversation({ hello: 1 })).toBe(null);
    expect(readConversation(null)).toBe(null);
  });
  it('becomes a chat: dates kept, a missing file named, a pasted text with its words', async () => {
    const c = await toChat(readConversation(claude), { id: 'new', personaId: 'default', folderId: 'f1', now: 5 });
    expect(c).toMatchObject({ id: 'new', personaId: 'default', folderId: 'f1', createdAt: Date.parse('2026-01-02T10:00:00Z'), updatedAt: Date.parse('2026-01-03T10:00:00Z'), importedFrom: { source: 'claude', id: 'c-1' } });
    expect(c.messages[0].files[0]).toMatchObject({ name: 'notes.txt', text: 'milk' });
    expect(c.messages[0].files[1]).toMatchObject({ name: 'photo.jpg', missing: true });
    expect(c.permMode).toBeUndefined();
    const g = await toChat(readConversation(gpt), { id: 'g', personaId: 'default', put: async (f) => `imported/${f.name}` });
    expect(g.messages[0].files[0]).toMatchObject({ inWorkspace: 'imported/label.png' });
  });
});

it('from the zip itself, in pieces, with a file of it found by its id', async () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ ...gpt, conversation_id: `c${i}`, title: `T${i} ${'word '.repeat(2000)}` }));
  const z = await openZip(new Blob([zipSync({ 'conversations.json': enc(JSON.stringify([...many, { odd: 1 }])), 'file-ABCDEFGH1-label.png': new Uint8Array([1]) })]));
  let bad = 0;
  const ids = [];
  for await (const c of eachConversation(z.stream('conversations.json'), () => bad++)) ids.push(c.id);
  expect([ids.length, ids[299], bad]).toEqual([300, 'c299', 1]);
  expect(exportedFile(z.names, 'file-ABCDEFGH1')).toBe('file-ABCDEFGH1-label.png');
  expect(exportedFile(z.names, '')).toBe('');
  expect(conversationFiles(['x/conversations-001.json', 'conversations.json.bak', 'x/conversations-000.json', 'shared_conversations.json'])).toEqual(['x/conversations-000.json', 'x/conversations-001.json']);
});
