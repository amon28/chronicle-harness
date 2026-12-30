import { beforeEach, describe, expect, it } from 'vitest';
import { POINT_BEFORE, injectAtDepth } from '../../src/rp.js';
import { anthropicParams } from '../../src/anthropic.js';
import { withCacheMarks } from '../../src/api.js';
import { mergeSameRole } from '../../src/group.js';
import { setSpeed, speedSwitches } from '../../src/speedswitch.js';

// A note at a depth (author's note, character's note, world info) stands before the 4th message from the end, so it moves
// with every turn: a cache point before it is what lets Claude find the history again.
beforeEach(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
});

const S = { role: 'system', content: 'You are Mira.' };
const SHEET = { role: 'system', content: 'scene: night' };
const u = (n) => ({ role: 'user', content: `u${n}` });
const a = (n) => ({ role: 'assistant', content: `a${n}` });
const chat = (turns) => [a(0), ...Array.from({ length: turns }, (_, i) => [u(i + 1), a(i + 1)]).flat().slice(0, -1)]; // a0 u1 a1 … u(turns)
const NOTE = { depth: 4, content: 'NOTE' };
const M5 = { type: 'ephemeral' };
const H1 = { type: 'ephemeral', ttl: '1h' };
const params = (messages, o = {}) => anthropicParams({ model: 'm', messages, ...o }).params;
const named = (b) => b.text || b.tool_use_id || b.id || b.type;
const blocks = (p) => [...(p.system || []), ...p.messages.flatMap((m) => m.content)];
/** [what carries a point, how long], in the order they are sent. */
const points = (p) => blocks(p).filter((b) => b.cache_control).map((b) => [named(b), b.cache_control.ttl || '5m']);
const bare = (x) => JSON.stringify(x, (k, v) => (k === 'cache_control' ? undefined : v));
const off = (fn) => {
  setSpeed('claude-depth-point', false);
  const r = fn();
  setSpeed('claude-depth-point', true);
  return r;
};

describe('Claude: a cache point before the first note at a depth', () => {
  it('stands on the last block before the note; the points of before stay', () => {
    const p = params([S, ...injectAtDepth(chat(5), [NOTE]), SHEET]);
    expect(points(p)).toEqual([['You are Mira.', '5m'], ['u3', '5m'], ['u5', '5m']]);
    expect(p.cache_control).toEqual(M5);
    // what ends at the point is the start of the next turn's request too, so it is read there
    const upTo = (r, text) => bare(blocks(r)).split(text)[0];
    const next = params([S, ...injectAtDepth(chat(6), [NOTE]), SHEET]);
    expect(points(next)[1]).toEqual(['u4', '5m']);
    expect(upTo(next, 'u3')).toBe(upTo(p, 'u3'));
    expect(bare(blocks(next)).indexOf('NOTE')).toBeGreaterThan(bare(blocks(next)).indexOf('u3'));
  });
  it('several notes: before the deepest one', () => {
    expect(points(params([S, ...injectAtDepth(chat(6), [{ depth: 1, content: 'N1' }, { depth: 6, content: 'N6' }]), SHEET])).map((x) => x[0])).toEqual(['You are Mira.', 'u3', 'u6']);
  });
  it('switched off: the request is the one of before', () => {
    const build = () => [S, ...injectAtDepth(chat(5), [NOTE]), SHEET];
    expect(points(off(() => params(build()))).map((x) => x[0])).toEqual(['You are Mira.', 'u5']);
    expect(off(() => withCacheMarks(build())).messages.filter((m) => Array.isArray(m.content))).toHaveLength(2);
    expect(bare(off(() => params(build())))).toBe(bare(params(build())));
    expect(speedSwitches().some((s) => s.id === 'claude-depth-point' && s.on)).toBe(true);
  });
  it('no note, or a note that is not at a depth: nothing changes', () => {
    expect(points(params([S, ...chat(5), SHEET])).map((x) => x[0])).toEqual(['You are Mira.', 'u5']);
    // the lines around example dialogues are system messages too, and they never move
    expect(points(params([S, u(0), { role: 'system', content: '[The chat starts here]' }, ...chat(5)])).map((x) => x[0])).toEqual(['You are Mira.']);
    // deeper than the chat is long: it is part of the system prompt
    expect(points(params([S, ...injectAtDepth(chat(1), [NOTE])]))).toHaveLength(1);
    // after the last message: the point at the end of the history is there already
    expect(points(params([S, ...injectAtDepth(chat(5), [{ depth: 0, content: 'NOTE' }])])).map((x) => x[0])).toEqual(['You are Mira.', 'u5']);
  });
  it('never on thinking or an empty text: on the block before them', () => {
    const T = { type: 'thinking', thinking: 'hm', signature: 's' };
    const hist = [u(1), { role: 'assistant', content: '', anthropic: [T] }, { role: 'user', content: ' ' }, a(2), u(2)];
    const p = params([S, ...injectAtDepth(hist, [{ depth: 2, content: 'NOTE' }]), SHEET]);
    expect(p.messages.flatMap((m) => m.content).some((b) => b.type === 'thinking')).toBe(true);
    expect(points(p).map((x) => x[0])).toEqual(['You are Mira.', 'u1', 'u2']);
    // nothing else before it: no point, also not before the next note
    const only = [{ role: 'user', content: ' ' }, a(2), u(2)];
    expect(points(params([S, ...injectAtDepth(only, [{ depth: 2, content: 'N2' }, { depth: 1, content: 'N1' }])]))).toHaveLength(1);
  });
  it('the hour: the same length when the end of the history is kept so long, else the request of before', () => {
    const list = injectAtDepth(chat(5), [NOTE]);
    expect(points(params([S, ...list, SHEET], { longCache: true }))).toEqual([['You are Mira.', '1h'], ['u3', '1h'], ['u5', '1h']]);
    // nothing after the history: only five minutes there today, and an hour's price would be lost after a long pause
    const now = params([S, ...list], { longCache: true });
    expect(points(now)).toEqual([['You are Mira.', '1h']]);
    expect(JSON.stringify(now)).toBe(JSON.stringify(off(() => params([S, ...injectAtDepth(chat(5), [NOTE])], { longCache: true }))));
    expect(points(params([S, ...list]))).toEqual([['You are Mira.', '5m'], ['u3', '5m']]);
  });
  it('a note above the whole chat (depth 999) never moves: the point goes to the one that does', () => {
    const EX = [{ role: 'system', content: '[Example chat]' }, u(90), a(90), { role: 'system', content: '[The chat starts here]' }];
    for (const role of ['system', 'user', 'assistant'])
      for (const before of [[S], [S, ...EX]]) {
        const list = () => [...before, ...injectAtDepth(chat(5), [NOTE, { depth: 999, content: 'LORE', role }, { depth: 500, content: 'MORE', role }]), SHEET];
        expect(points(params(list())).map((x) => x[0]).slice(1), role).toEqual(['u3', 'u5']);
        expect(withCacheMarks(list()).messages.filter((m) => Array.isArray(m.content)).map((m) => m.content[0].text)).toContain('u3');
      }
    // only such a note: the request of before
    const only = () => params([S, ...EX, ...injectAtDepth(chat(5), [{ depth: 999, content: 'LORE' }]), SHEET]);
    expect(JSON.stringify(only())).toBe(JSON.stringify(off(only)));
  });
  it("a group: not between two messages of the users' side, they are one text next turn", () => {
    // Mira's view of a group with Bo: his replies are user turns; the note at depth 4 stands between b2 and u3
    const b = (n) => ({ role: 'user', content: `[Bo]: b${n}` });
    const hist = (turns) => [a(0), ...Array.from({ length: turns }, (_, i) => [u(i + 1), a(i + 1), b(i + 1)]).flat().slice(0, -2)];
    const req = (turns, note) => params(mergeSameRole([S, ...injectAtDepth(hist(turns), [note]), SHEET]));
    expect(blocks(req(4, NOTE)).map(named)).toEqual(['You are Mira.', '(The conversation starts.)', 'a0', 'u1', 'a1', '[Bo]: b1\n\nu2', 'a2', '[Bo]: b2', '[System note]\nNOTE', 'u3', 'a3', '[Bo]: b3\n\nu4', '[System note]\nscene: night']);
    expect(points(req(4, NOTE))[1][0]).toBe('a2');
    // a note of the user's side is joined to the message before it
    expect(points(req(4, { depth: 4, content: 'NOTE', role: 'user' }))[1][0]).toBe('a2');
    expect(points(req(4, { depth: 3, content: 'NOTE', role: 'user' }))[1][0]).toBe('a2'); // after u3
    expect(points(req(4, { depth: 2, content: 'NOTE' }))[1][0]).toBe('a3');
    // nobody but the users' side so far: no point
    expect(points(params(mergeSameRole([S, ...injectAtDepth([u(1), b(1), u(2)], [{ depth: 1, content: 'NOTE' }]), SHEET])))).toHaveLength(2);
  });
  it('any growing chat: what ends at the point is there again next turn, word for word', () => {
    let seed = 11;
    const r = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), (seed >>> 8) % n);
    let checked = 0;
    for (let round = 0; round < 800; round++) {
      const members = 1 + r(3); // the one who replies, and up to two others: their replies are user turns
      const depths = [r(9), r(9), 999];
      const roles = depths.map(() => ['system', 'user', 'assistant'][r(3)]);
      const inj = depths.map((depth, i) => ({ depth, role: roles[i], content: `N${i}` })).slice(r(3));
      const withTools = r(2) === 1;
      const tools = withTools && r(2) ? [{ type: 'function', function: { name: 'look', parameters: { type: 'object', properties: {} } } }] : undefined;
      const hist = [a(0)];
      let was = null;
      for (let t = 1; t < 14; t++) {
        hist.push(u(t));
        if (hist.length > 9) {
          const list = [S, ...injectAtDepth(hist, inj), { role: 'system', content: `scene ${t}` }];
          const messages = members > 1 ? mergeSameRole(list) : list;
          for (const [way, p] of [['own', params(messages, { tools })], ['router', { messages: withCacheMarks(messages).messages.map((m) => (Array.isArray(m.content) ? m : { ...m, content: [{ type: 'text', text: m.content, calls: m.tool_calls }] })) }]]) {
            const all = blocks(p);
            const old = was?.[way];
            if (old) {
              expect(all.slice(0, old.length).map(bare)).toEqual(old);
              checked++;
            }
            // the point before the notes: the last one but the end of the history's
            const at = all.map((x, i) => (x.cache_control ? i : -1)).filter((i) => i >= 0).slice(0, -1).at(-1);
            was = { ...was, [way]: at > 0 ? all.slice(0, at + 1).map(bare) : null };
          }
        }
        if (withTools && r(3) === 0) hist.push({ role: 'assistant', content: 'x', tool_calls: [{ id: `t${t}`, function: { name: 'look', arguments: '{}' } }] }, { role: 'tool', tool_call_id: `t${t}`, content: `r${t}` });
        hist.push(a(t));
        for (let k = 1; k < members; k++) if (r(3)) hist.push({ role: 'user', content: `[B${k}]: ${t}` });
      }
    }
    expect(checked).toBeGreaterThan(5000);
  });
  it('the mark is never sent and never saved', () => {
    const list = injectAtDepth(chat(5), [NOTE]);
    expect(list.filter((m) => m[POINT_BEFORE])).toHaveLength(1);
    expect(JSON.stringify(list)).toBe(JSON.stringify(off(() => injectAtDepth(chat(5), [NOTE]))));
    expect(Reflect.ownKeys(structuredClone(list.find((m) => m[POINT_BEFORE])))).toEqual(['role', 'content']);
  });

  it('any chat: 4 points at most, on blocks that take one, longer ones first, the old ones where they were', () => {
    let seed = 7;
    const r = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0), (seed >>> 8) % n);
    const tools = [{ type: 'function', function: { name: 'look', parameters: { type: 'object', properties: {} } } }];
    let four = 0;
    let more = 0;
    for (let round = 0; round < 3000; round++) {
      const hist = [];
      for (let i = r(12); i >= 0; i--) {
        const kind = r(7);
        if (kind === 0) hist.push({ role: 'assistant', content: 'x', tool_calls: [{ id: `t${i}`, function: { name: 'look', arguments: '{}' } }] }, { role: 'tool', tool_call_id: `t${i}`, content: `r${i}` });
        else if (kind === 1) hist.push({ role: 'user', content: [{ type: 'text', text: `p${i}` }, { type: 'image_url', image_url: { url: 'https://x/y.png' } }] });
        else if (kind === 2) hist.push({ role: 'assistant', content: `k${i}`, anthropic: [{ type: 'thinking', thinking: 'hm', signature: 's' }, { type: 'text', text: `k${i}` }] });
        else if (kind === 3) hist.push({ role: 'assistant', content: '', anthropic: [{ type: 'redacted_thinking', data: 'd' }] });
        else if (kind === 4) hist.push({ role: 'user', content: ['', ' ', 'w'][r(3)] });
        else hist.push(kind === 5 ? u(i) : a(i));
      }
      const inj = Array.from({ length: r(4) }, (_, i) => ({ depth: r(10), role: ['system', 'user', 'assistant'][r(3)], content: `N${i}` }));
      const tail = [[], [SHEET], [SHEET, SHEET], [{ role: 'assistant', content: 'Once', prefill: true }]][r(4)];
      const o = { longCache: r(2) === 1, tools: r(2) ? tools : undefined };
      const build = () => [S, ...injectAtDepth(hist, inj), ...tail];
      const before = off(() => params(build(), o));
      const p = params(build(), o);
      expect(bare(p)).toBe(bare(before));
      const all = blocks(p);
      const old = blocks(before);
      const added = all.filter((b, i) => !!b.cache_control !== !!old[i].cache_control);
      expect(added.length).toBeLessThanOrEqual(1);
      all.forEach((b, i) => old[i].cache_control && expect(b.cache_control).toEqual(old[i].cache_control));
      const marked = all.filter((b) => b.cache_control);
      expect(marked.length + 1).toBeLessThanOrEqual(4); // and the automatic one
      for (const b of added) expect(b.type === 'text' ? b.text.trim() : !/thinking/.test(b.type)).toBeTruthy();
      const lasts = [...marked.map((b) => b.cache_control), p.cache_control].map((c) => (c.ttl ? 60 : 5));
      expect(lasts).toEqual([...lasts].sort((x, y) => y - x));
      if (o.longCache) expect(all.at(-1).cache_control?.ttl).toBeUndefined(); // the automatic point is a five-minute one
      four += marked.length === 3;
      more += added.length;

      const wasMarks = off(() => withCacheMarks(build(), o.longCache));
      const w = withCacheMarks(build(), o.longCache);
      const parts = (x) => x.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.cache_control);
      expect(parts(w).length + (w.cache_control ? 1 : 0)).toBeLessThanOrEqual(4);
      expect(parts(w).length - parts(wasMarks).length).toBeLessThanOrEqual(1);
      expect(w.cache_control).toEqual(wasMarks.cache_control);
      wasMarks.messages.forEach((m, i) => Array.isArray(m.content) && m.content.some((b) => b.cache_control) && expect(JSON.stringify(w.messages[i])).toBe(JSON.stringify(m)));
    }
    expect(four).toBeGreaterThan(100);
    expect(more).toBeGreaterThan(500);
  });
});

describe('Claude through OpenRouter: the same point', () => {
  it("on the user's message before the note; an assistant's message stays plain text", () => {
    const marks = (list, hour) => {
      const w = withCacheMarks(list, hour);
      return [w.messages.filter((m) => Array.isArray(m.content)).map((m) => [m.role, m.content[0].text, m.content[0].cache_control]), w.cache_control];
    };
    const at = (depth) => injectAtDepth(chat(5), [{ depth, content: 'NOTE' }]);
    expect(marks([S, ...at(4), SHEET])).toEqual([[['system', 'You are Mira.', M5], ['user', 'u3', M5], ['user', 'u5', M5]], undefined]);
    expect(marks([S, ...at(3), SHEET])[0][1]).toEqual(['user', 'u3', M5]); // a3 stands between
    // nothing after the history: the whole request's mark lasts the hour too, so this one costs nothing more
    expect(marks([S, ...at(4)], true)).toEqual([[['system', 'You are Mira.', H1], ['user', 'u3', H1]], H1]);
    expect(marks([S, ...chat(5), SHEET])[0]).toHaveLength(2);
  });
});
