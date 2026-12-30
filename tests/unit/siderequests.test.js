import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';

// a background request (a title, the story goal's check) must not be taken for the chat itself by a phone model: the
// chat's memory is set aside for it and put back (decisions 295, 438). The app knows one by its session's name, so the
// names are read here from the code that makes them – a new one that localllm.js does not know fails
const root = new URL('../../src/', import.meta.url);
const files = readdirSync(root, { recursive: true }).filter((f) => /\.js$/.test(f)).sort();
const code = files.map((f) => [f, readFileSync(new URL(f, root), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')]);
const CHAT = '3f0c1c62-0000-4000-8000-0123456789ab';

// not side requests, on purpose (the comment at isSideRequest says why)
const OWN = ['`talk-${uid()}`', '`captions-${uid()}`', "'council'"];
// not a request to a model, or the name comes from the caller, which is read below
const PASSED_ON = ["''", 'undefined', "r.headers['mcp-session-id']", "conv.id + '-' + tag", '`${conv.id}-${tag}`', 'conv.id + tag'];

/** The value after `key` up to the comma or bracket that ends it. */
function valueAt(text, i) {
  let depth = 0;
  let quote = '';
  let k = i;
  for (; k < text.length; k++) {
    const c = text[k];
    if (quote) {
      if (c === '\\') k++;
      else if (c === quote) quote = '';
    } else if ('\'"`'.includes(c)) quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && !depth--) break;
    else if (/[,;]/.test(c) && !depth) break;
  }
  return text.slice(i, k).trim();
}
const values = (re) => code.flatMap(([f, text]) => [...text.matchAll(re)].map((m) => ({ f, v: valueAt(text, m.index + m[0].length) })));
/** A session name as the code writes it → one it makes. Unknown forms: null, so that the test says so. */
function made(v) {
  const s = v
    .replace(/^\((conv|c)\?\.id \|\| 'x'\)/, 'conv.id')
    .replace(/^`\$\{(conv|r)\.id\}(-[a-z]+)`$/, "conv.id + '$2'")
    .replace(/^`\$\{(conv|r)\.id\}(-[a-z]+-)\$\{i\}`$/, "conv.id + '$2' + 12");
  if (s === 'conv.id') return CHAT;
  const m = /^(?:(conv\.id|uid\(\)) \+ )?'([a-z-]+)'(?: \+ (uid\(\)|Date\.now\(\)|12|manifest\.id))?$/.exec(s);
  if (!m) return null;
  return (m[1] ? CHAT : '') + m[2] + (m[3] === 'uid()' ? CHAT : m[3] === 'Date.now()' ? '1766600000000' : m[3] === '12' ? '12' : m[3] ? 'my.mod-2' : '');
}

const calls = [];
let streamLocal;
beforeAll(async () => {
  globalThis.__ocmLlama = { addListener: async () => ({ remove() {} }), unload: async () => {}, cancel: async () => {}, chat: async (o) => void calls.push(o) };
  ({ streamLocal } = await import('../../src/localllm.js'));
});
/** Is it a side request for a phone model? Asked of the app: what it hands to the engine. */
async function isSide(sessionId) {
  const n = calls.length;
  streamLocal({ model: 'local:qwen3.5-2b-mtp', sessionId, reasoningEffort: 'on', messages: [{ role: 'user', content: 'x' }] }, {});
  for (let k = 0; k < 50 && calls.length === n; k++) await new Promise((r) => setTimeout(r, 1));
  const o = calls[n];
  expect(o.thinking).toBe(!o.side); // a one-off never thinks
  return o.side;
}

describe('side requests, by the names the code gives them', () => {
  // the sessions written where the request is made, and those of helperChat (its second argument)
  const direct = [...values(/\bsessionId: /g), ...values(/\bconst sessionId = /g), ...values(/\bhelperChat\(\w+, (?!sessionId\b)/g)].filter((x) => !/^(acp|codex|antigravity|localllm)|acp-ui/.test(x.f));
  // the endings handed to rewriteText, requestText (tag:) and goalAsk (its last argument)
  const tags = values(/\btag: /g).filter((x) => !OWN.includes(x.v) && !/runscript|mods\.js|pointpage|pagescript|imagehistory|maptiles|pulls\.js/.test(x.f));
  const goals = [...code.find(([f]) => f === 'app/engine.js')[1].matchAll(/await goalAsk\(.*?, ('-[a-z]+')\)/g)].map((m) => ({ f: 'app/engine.js', v: `conv.id + ${m[1]}` }));

  it('every one is of a form this test can read', () => {
    const odd = [...direct.filter((x) => !OWN.includes(x.v) && !PASSED_ON.includes(x.v)), ...goals].filter((x) => made(x.v) == null);
    expect(odd).toEqual([]);
    expect(tags.filter((x) => made(`conv.id + '-' + ${x.v}`.replace("'-' + '", "'-")) == null)).toEqual([]);
    // the reading itself works: the places known today are found
    expect(direct.length).toBeGreaterThanOrEqual(30);
    expect(tags.length).toBeGreaterThanOrEqual(10);
    expect(goals.map((x) => x.v)).toEqual(["conv.id + '-goal'", "conv.id + '-goalcheck'"]);
    // a new caller of goalAsk, or a new way through, is looked at
    expect(code.flatMap(([, t]) => t.match(/\bgoalAsk\(/g) || [])).toHaveLength(goals.length + 1);
  });

  it('a phone model takes each of them for a side request, and only the chat for the chat', async () => {
    const names = new Set([...direct.filter((x) => !OWN.includes(x.v) && !PASSED_ON.includes(x.v)), ...goals].map((x) => made(x.v)));
    for (const x of tags) names.add(made(`conv.id + '-' + ${x.v}`.replace("'-' + '", "'-")));
    expect(names.delete(CHAT)).toBe(true);
    for (const n of ['-goal', '-goalcheck', '-title', '-vision', '-translate-12', '-mod-my.mod-2']) expect([...names]).toContain(CHAT + n);
    expect([...names]).toContain(`persona-${CHAT}`);
    const missed = [];
    for (const n of names) if (!(await isSide(n))) missed.push(n);
    expect(missed).toEqual([]);
  });

  it('the chat itself is not one, nor are the council, the talk, the captions and the roleplay test', async () => {
    for (const id of [CHAT, `${CHAT}-council`, `rptest-${CHAT}`, `talk-${CHAT}`, `captions-${CHAT}`, '1766600000000-k3j9x2']) expect([id, await isSide(id)]).toEqual([id, false]);
  });
});
