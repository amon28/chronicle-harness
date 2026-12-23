import { describe, it, expect } from 'vitest';
import { prefillAsk, stripPrefill } from '../../src/prefill.js';
import { cleanParts, lastWords, withLastWords } from '../../src/acp.js';
import { cleanReply } from '../../src/rpmarks.js';
import { toAnthropicMessages, anthropicParams } from '../../src/anthropic.js';
import { trimTurn } from '../../src/rpturn.js';
import { memoryPieces } from '../../src/memory.js';
import { earlierIsCut } from '../../src/ccmodels.js';

// decision 608: the roleplay clean-ups, the prefill and a mod's editReply on an agent's reply

describe('the prefill for models that take none', () => {
  it('is asked for in words, and taken out of a reply that repeats it', () => {
    expect(prefillAsk(' Mira: ')).toContain('exactly this text');
    expect(prefillAsk(' Mira: ').endsWith('\nMira:')).toBe(true);
    expect(stripPrefill('Mira: *waves* Hello.', 'Mira:')).toBe('*waves* Hello.');
    expect(stripPrefill('*waves* Hello.', 'Mira:')).toBe('*waves* Hello.');
  });
  it('stays when taking it out would leave a mark or a word cut, or nothing', () => {
    expect(stripPrefill('*looks up* Hi.', '*')).toBe('*looks up* Hi.');
    expect(stripPrefill('*She looks up* Hi.', '*She')).toBe('*She looks up* Hi.');
    expect(stripPrefill('“Well, come in.”', '“Well')).toBe('“Well, come in.”');
    expect(stripPrefill('Sureness is rare.', 'Sure')).toBe('Sureness is rare.');
    expect(stripPrefill('Mira:', 'Mira:')).toBe('Mira:');
    expect(stripPrefill('Hello', '')).toBe('Hello');
  });
  it('on the Claude API the marked prefill is an instruction after the last message; the cache point stays on the history', () => {
    const msgs = [
      { role: 'system', content: 'Card' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello.' },
      { role: 'user', content: 'Who are you?' },
      { role: 'assistant', content: 'Mira:', prefill: true },
    ];
    const r = toAnthropicMessages(msgs);
    expect(r.messages.at(-1)).toEqual({ role: 'user', content: [{ type: 'text', text: 'Who are you?' }, { type: 'text', text: `[System note]\n${prefillAsk('Mira:')}` }] });
    expect(r.histEnd.text).toBe('Who are you?');
    expect(JSON.stringify(anthropicParams({ model: 'claude-opus-5-5', messages: msgs }).params)).not.toContain('"prefill"');
    // the reply before it is still there when nothing was said after it
    const after = toAnthropicMessages([...msgs.slice(0, 3), msgs[4]]).messages;
    expect(after.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });
});

describe("the clean-ups on an agent's parts", () => {
  const note = { t: 'text', app: true, s: '_(A new session.)_\n\n' };
  const tool = { t: 'tool', id: 't1', title: 'look 🔍' };
  it('emojis go from all its words, the unfinished end only from the last ones; notes and steps stay', () => {
    const parts = [note, { t: 'text', s: 'Let me look 😀 first' }, tool, { t: 'text', s: '\n\nShe smiles at you. 😀 "Come in." And then she wal' }];
    const out = cleanParts(parts, { noEmoji: true, trim: true, fix: true });
    expect(out[0]).toEqual(note);
    expect(out[1].s).toBe('Let me look first');
    expect(out[2]).toBe(tool);
    expect(lastWords(out)).toBe('She smiles at you. "Come in."');
    expect(parts[1].s).toContain('😀'); // the parts it was given are not changed
  });
  it('a stopped reply keeps its end; nothing switched on changes nothing', () => {
    const parts = [{ t: 'text', s: 'She smiles at you warmly. "Come i' }];
    expect(lastWords(cleanParts(parts, { trim: true, fix: true, stopped: true }))).toBe('She smiles at you warmly. "Come i');
    expect(lastWords(cleanParts(parts, {}))).toBe('She smiles at you warmly. "Come i');
    expect(lastWords(cleanParts(parts, { fix: true }))).toBe('She smiles at you warmly. "Come i"');
  });
  it('a reply that was continued is one text: a quote opened before stays closed where it was', () => {
    const parts = [{ t: 'text', s: '"Come' }, { t: 'text', s: ' ' }, { t: 'text', s: 'in," she says.' }];
    expect(lastWords(cleanParts(parts, { fix: true }))).toBe('"Come in," she says.');
  });
  it('a reply that ends with a step has no last words to trim', () => {
    const parts = [{ t: 'text', s: 'I will look at it now. Then' }, tool];
    expect(cleanParts(parts, { trim: true })).toEqual(parts);
  });
  it('a mod gets the words after the last step, and only those are replaced', () => {
    const parts = [{ t: 'text', s: 'First.' }, tool, note, { t: 'text', s: 'Done' }, { t: 'text', s: ' now.' }];
    expect(lastWords(parts)).toBe('Done now.');
    expect(withLastWords(parts, 'READY')).toEqual([parts[0], tool, note, { t: 'text', s: 'READY' }]);
  });
  it('cleanReply leaves a choices block at the end alone', () => {
    expect(cleanReply('She nods at you slowly. Then she\n<choices>\nGo\n</choices>', { trim: true })).toBe('She nods at you slowly.\n<choices>\nGo\n</choices>');
  });
});

describe('pieces of the turn context with their own rule', () => {
  const send = (t, sent) => trimTurn({ pieces: { before: [], after: [t] } }, sent, 's1', { every: 3, worldEvery: 3 });
  it('always: sent with every message, however long', () => {
    const p = { k: 'prefill', always: true, t: 'x'.repeat(500) };
    expect(send(p, send(p, null).next).after).toContain('xxx');
  });
  it('once: sent when new or changed, never again, and not named as still in force', () => {
    const p = { k: 'mem:1', once: true, t: 'Alex likes tea.' };
    let r = send(p, null);
    expect(r.after).toBe('Alex likes tea.');
    for (let i = 0; i < 5; i++) {
      r = send(p, r.next);
      expect(r.after).toBe('');
    }
    expect(send({ ...p, t: 'Alex likes coffee.' }, r.next).after).toBe('Alex likes coffee.');
  });
});

describe('what the app remembers, for an agent that keeps every message', () => {
  const now = Date.now();
  const mem = (id, text, over = {}) => ({ id, text, scope: 'lia', createdAt: now, updatedAt: now, ...over });
  const list = [
    mem('a', 'Alex plays the violin.'),
    mem('b', 'Alex wants short answers.', { pinned: true }),
    mem('c', 'Alex has a dog called Biscuit.'),
    mem('g', 'Alex lives near the harbour.', { scope: 'global' }),
    mem('d', 'Alex dislikes coriander.'),
  ];
  const opts = { limit: 12, query: 'the dog needs a walk' };
  const ids = (l) => l.map((p) => p.k);
  it('only the pinned facts and those that fit; the first message of a session also gets a few of the rest', () => {
    expect(ids(memoryPieces(list, 'lia', 'c1', opts))).toEqual(['mem:b', 'mem:c']);
    expect(memoryPieces(list, 'lia', 'c1', { ...opts, first: true }).length).toBe(4);
  });
  it('each goes once in a session, under one heading, and again when it was changed', () => {
    const turn = (l, sent) => trimTurn({ pieces: { before: memoryPieces(l, 'lia', 'c1', opts), after: [] } }, sent, 's1');
    const one = turn(list, null);
    expect(one.before.match(/## What you know about the user/g)).toHaveLength(1);
    expect(one.before).toContain('- Alex wants short answers.\n- Alex has a dog called Biscuit.');
    const two = turn(list, one.next);
    expect(two.before).toBe('');
    const three = turn(list.map((m) => (m.id === 'c' ? { ...m, text: 'Alex has two dogs.' } : m)).concat(mem('e', 'The dog is afraid of thunder.')), two.next);
    expect(three.before).not.toContain('short answers');
    expect(three.before).toContain('The dog is afraid of thunder.');
  });
  it('a roleplay: facts about you stay out, its own go only when the session does not hold the whole chat', () => {
    const rp = [mem('r', 'The dog guards the gate.', { conv: 'c1' }), mem('g', 'Alex walks the dog daily.', { scope: 'global' }), { ...mem('n', '- I promised the dog a bone\n- We crossed the river', { conv: 'c1', kind: 'event' }), title: 'Library' }];
    expect(memoryPieces(rp, 'lia', 'c1', { ...opts, rp: true })).toEqual([]);
    const cut = memoryPieces(rp, 'lia', 'c1', { ...opts, rp: true, trimmed: true });
    expect(cut.map((p) => p.t)).toEqual(['- The dog guards the gate.', '- I promised the dog a bone']);
  });
  it('a chat too long to be given whole to a new session is known as cut', () => {
    expect(earlierIsCut([{ content: 'x'.repeat(1000) }])).toBe(false);
    expect(earlierIsCut([{ content: 'x'.repeat(200000) }, { content: 'y'.repeat(60000) }])).toBe(true);
  });
});
