// Chats from other apps (decision 614): the zip ChatGPT and Claude give you when you ask for your data. Their
// conversations.json can be hundreds of MB, so it is never held whole: one conversation at a time is cut out of the stream
// and read. Only the words come over – nothing in the file is run, and what tools did there is left out.

import { clock } from './convgroups.js';

/** Cuts a JSON array that arrives in pieces into its items (as text), however the pieces fall. */
export class JsonItems {
  constructor() {
    this.depth = 0;
    this.str = false;
    this.esc = false;
    this.began = false;
    this.kept = []; // pieces of the item being read
    this.dec = new TextDecoder();
  }
  /** bytes → the items that are whole now */
  push(b) {
    const out = [];
    let from = this.depth > 1 ? 0 : -1;
    for (let i = 0; i < b.length; i++) {
      const c = b[i];
      if (this.str) {
        if (this.esc) this.esc = false;
        else if (c === 92) this.esc = true;
        else if (c === 34) this.str = false;
        continue;
      }
      if (c === 34) this.str = true;
      else if (c === 123 || c === 91) {
        if (!this.began && c !== 91) throw new Error('this is not a list of conversations');
        this.began = true;
        this.depth++;
        if (this.depth === 2) from = i;
      } else if (c === 125 || c === 93) {
        this.depth--;
        if (this.depth === 1) {
          this.kept.push(b.subarray(from, i + 1));
          out.push(this.kept.map((k) => this.dec.decode(k, { stream: true })).join('') + this.dec.decode());
          this.kept = [];
          from = -1;
        }
      }
    }
    if (this.depth > 1 && from >= 0) this.kept.push(b.slice(from));
    return out;
  }
  /** After the last piece: was the list closed? */
  get whole() {
    return this.began && this.depth === 0;
  }
}

/** What a conversation came from: 'chatgpt' | 'claude' | '' */
export const sourceOf = (c) => (c && typeof c === 'object' ? (c.mapping && typeof c.mapping === 'object' ? 'chatgpt' : Array.isArray(c.chat_messages) ? 'claude' : '') : '');
export const SOURCE_NAME = { chatgpt: 'ChatGPT', claude: 'Claude' };

const ms = (t) => {
  const n = typeof t === 'number' ? t * (t < 1e11 ? 1000 : 1) : Date.parse(t || '');
  return clock(Math.round(n));
};
const str = (v) => (typeof v === 'string' ? v : '');
/** ChatGPT marks its sources with characters of its own (…cite…turn0search1…), which mean nothing outside it. */
const plain = (s) => str(s).replace(/\ue200[^\ue201]*\ue201/g, '').replace(/【[^【】]*†[^【】]*】/g, '').replace(/[\ue200-\ue206]/g, '');

/** The messages of a ChatGPT conversation as it was last shown: from the current one up to the first (its other branches stay out). */
function gptPath(c) {
  const map = c.mapping;
  const has = (id) => typeof id === 'string' && Object.hasOwn(map, id);
  let id = has(c.current_node) ? c.current_node : null;
  // no current one named: the newest message that nothing follows
  if (!id) for (const [k, n] of Object.entries(map)) if (!n?.children?.length && (!id || ms(n?.message?.create_time) >= ms(map[id]?.message?.create_time))) id = k;
  const out = [];
  const seen = new Set();
  while (id && has(id) && !seen.has(id)) {
    seen.add(id);
    if (map[id]?.message) out.unshift(map[id].message);
    id = map[id]?.parent;
  }
  return { path: out, all: Object.values(map).filter((n) => n?.message).length };
}
function gptMessage(m) {
  const role = m.author?.role;
  if ((role !== 'user' && role !== 'assistant') || m.metadata?.is_visually_hidden_from_conversation) return null;
  if (m.recipient && m.recipient !== 'all') return null; // what it sent to a tool, not to you
  const c = m.content || {};
  if (!['text', 'multimodal_text'].includes(c.content_type)) return null; // its thoughts, code it ran, your custom instructions
  const files = (m.metadata?.attachments || []).map((a) => ({ name: str(a?.name) || 'file', id: str(a?.id) }));
  const text = [];
  for (const p of c.parts || []) {
    if (typeof p === 'string') text.push(p);
    else if (typeof p?.text === 'string') text.push(p.text); // what was said in a voice chat
    else if (p?.asset_pointer) {
      const id = String(p.asset_pointer).replace(/^[\w-]+:\/\//, '').split(/[?#]/)[0];
      if (!files.some((f) => f.id === id)) files.push({ name: p.content_type === 'image_asset_pointer' ? 'picture' : 'recording', id });
    }
  }
  return { role, text: plain(text.filter((t) => t.trim()).join('\n\n')).trim(), at: ms(m.create_time), files };
}

/** The same for a Claude conversation: its messages follow each other, or name the one before them. */
function claudePath(c) {
  const list = c.chat_messages;
  const byId = new Map(list.map((m) => [m?.uuid, m]));
  const linked = list.some((m) => byId.has(m?.parent_message_uuid));
  if (!linked) return { path: list, all: list.length };
  let at = byId.get(c.current_leaf_message_uuid) || list.reduce((a, b) => (ms(b?.created_at) >= ms(a?.created_at) ? b : a));
  const out = [];
  const seen = new Set();
  while (at && !seen.has(at)) {
    seen.add(at);
    out.unshift(at);
    at = byId.get(at.parent_message_uuid);
  }
  return { path: out, all: list.length };
}
function claudeMessage(m) {
  const role = m?.sender === 'human' ? 'user' : m?.sender === 'assistant' ? 'assistant' : null;
  if (!role) return null;
  const blocks = (Array.isArray(m.content) ? m.content : []).filter((b) => b?.type === 'text' && str(b.text).trim()).map((b) => b.text);
  const files = [
    // (a pasted or attached text is in the export itself)
    ...(Array.isArray(m.attachments) ? m.attachments : []).map((a) => ({ name: str(a?.file_name) || 'pasted text.txt', text: str(a?.extracted_content) })),
    ...(Array.isArray(m.files) ? m.files : []).map((f) => ({ name: str(f?.file_name) || 'file', id: str(f?.file_uuid) })),
  ];
  return { role, text: (blocks.join('\n\n') || str(m.text)).trim(), at: ms(m.created_at), files };
}

/**
 * One conversation of the export. → { source, id, title, createdAt, updatedAt, messages: [{ role, text, at, files }],
 * branches: messages left out because they are in another branch } or null when it is not one. Replies in a row (between
 * them it used tools) are one reply.
 */
export function readConversation(c) {
  const source = sourceOf(c);
  if (!source) return null;
  const { path, all } = source === 'chatgpt' ? gptPath(c) : claudePath(c);
  const messages = [];
  for (const raw of path) {
    const m = raw && (source === 'chatgpt' ? gptMessage(raw) : claudeMessage(raw));
    if (!m || (!m.text && !m.files.length)) continue;
    const last = messages[messages.length - 1];
    if (last?.role === m.role && m.role === 'assistant') {
      last.text = [last.text, m.text].filter(Boolean).join('\n\n');
      last.files.push(...m.files);
    } else messages.push(m);
  }
  const createdAt = ms(source === 'chatgpt' ? c.create_time : c.created_at) || messages[0]?.at || 0;
  return {
    source,
    id: str(source === 'chatgpt' ? c.conversation_id || c.id : c.uuid),
    title: (str(source === 'chatgpt' ? c.title : c.name).replace(/\s+/g, ' ').trim() || messages.find((m) => m.role === 'user')?.text.replace(/\s+/g, ' ').slice(0, 60) || 'Untitled').slice(0, 80),
    createdAt,
    updatedAt: ms(source === 'chatgpt' ? c.update_time : c.updated_at) || messages[messages.length - 1]?.at || createdAt,
    messages,
    branches: Math.max(0, all - path.length),
  };
}

/** The files of an export that hold conversations: conversations.json, or conversations-000.json, -001… */
export const conversationFiles = (names) => names.filter((n) => /(^|\/)conversations(-\d+)?\.json$/.test(n)).sort();

/** Every conversation of the export, one at a time. pieces: an async iterable of bytes. bad(): one could not be read. */
export async function* eachConversation(pieces, bad = () => {}) {
  const items = new JsonItems();
  for await (const b of pieces) {
    for (const text of items.push(b)) {
      let c = null;
      try {
        c = readConversation(JSON.parse(text));
      } catch {
        /* counted below */
      }
      if (c) yield c;
      else bad();
    }
  }
  if (!items.whole) throw new Error('the list of conversations is cut short or is not one');
}

/** The file of an export a message names by its id (ChatGPT puts the id at the start of the file's name), or ''. */
export function exportedFile(names, id) {
  if (!id || id.length < 8) return '';
  return names.find((n) => n.split('/').pop().startsWith(id)) || '';
}

/**
 * A conversation as a Chronicle chat. o: { id, personaId, folderId?, now, put(name, message) → the workspace path of a file
 * that is in the export, '' when it is not }. The ids of the export stay, so a second import knows it.
 */
export async function toChat(conv, { id, personaId, folderId, now = Date.now(), put = async () => '' }) {
  const messages = [];
  for (const m of conv.messages) {
    const at = m.at || conv.createdAt || now;
    const files = [];
    const said = [];
    for (const f of m.files) {
      const path = await put(f);
      if (m.role === 'assistant') said.push(path ? `📎 \`${path}\`` : `📎 ${f.name} (not in the export)`);
      else if (f.text) files.push({ name: f.name, size: f.text.length, lang: '', note: `from the ${SOURCE_NAME[conv.source]} export`, text: f.text.slice(0, 400_000), truncated: f.text.length > 400_000, ...(path ? { inWorkspace: path } : {}) });
      else files.push({ name: f.name, lang: '', binary: true, note: path ? `from the ${SOURCE_NAME[conv.source]} export` : `not in the ${SOURCE_NAME[conv.source]} export`, text: path ? `(${f.name}, a file from the export)` : `(${f.name} was attached here; the export does not have it)`, truncated: false, ...(path ? { inWorkspace: path } : { missing: true }) });
    }
    const content = [m.text, ...said].filter(Boolean).join('\n\n');
    messages.push(m.role === 'user' ? { role: 'user', content, at, ...(files.length ? { files } : {}) } : { role: 'assistant', content, at, personaId, model: '' });
  }
  return {
    id,
    title: conv.title,
    titleSource: 'user',
    createdAt: conv.createdAt || now,
    updatedAt: conv.updatedAt || now,
    personaId,
    messages,
    importedAt: now,
    importedFrom: { source: conv.source, id: conv.id },
    ...(folderId ? { folderId } : {}),
  };
}
