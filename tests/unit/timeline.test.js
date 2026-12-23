import { describe, it, expect } from 'vitest';
import { changesSince, filesBeforeStep, fmtMs, replayAt, replayCut, spanOf, timelineOf, totals } from '../../src/timeline.js';
import { recordCheckpoint } from '../../src/sandbox.js';

const f = (s) => ({ data: new TextEncoder().encode(s) });
const models = [{ id: 'm', cost: { text: { input: { price: 2, cache: { read: 0.2 } }, output: { price: 10 } } } }];
const t = (at, o = {}) => ({ at, first: at + 100, end: at + 1000, model: 'm', in: 1000, out: 100, cached: 0, ...o });
const msg = () => ({
  content: 'Done.',
  t: t(9000, { cached: 1000 }),
  usage: { usage: { prompt_tokens: 9 } },
  checkpoint: { id: 'x' },
  rounds: [
    { content: 'a', t: t(1000), calls: [{ name: 'read_file', arguments: '{}', status: 'done', at: 2000, ms: 500 }, { name: 'read_file', arguments: '{}', status: 'done', at: 2100, ms: 500 }] },
    { content: '', t: t(5000, { model: 'other' }), calls: [{ name: 'shell', arguments: '{}', status: 'error', at: 6000, ms: 2000 }] },
  ],
});

describe('the run timeline (decision 593)', () => {
  it('steps with their time, tokens and cost; the sums; calls that ran together counted once', () => {
    const s = timelineOf(msg(), models);
    expect(s.map((x) => [x.n, x.ms, x.first, x.last])).toEqual([[1, 1000, 100, false], [2, 1000, 100, false], [3, 1000, 100, true]]);
    expect(s[0].cost).toBeCloseTo(0.003);
    expect(s[1].cost).toBe(null); // no price known for that model
    expect(s[2].cost).toBeCloseTo(0.0012); // cached input at its own price
    expect(spanOf(s[0].calls)).toBe(600);
    const sum = totals(s);
    expect(sum).toMatchObject({ model: 3000, tools: 2600, in: 3000, out: 300, cached: 1000, partCost: true, calls: 3 });
    expect(sum.cost).toBeCloseTo(0.0042);
  });
  it('an older reply without times still lists its steps', () => {
    const s = timelineOf({ content: 'x', rounds: [{ content: '', calls: [{ name: 'a', status: 'done' }] }] }, models);
    expect(s.map((x) => [x.ms, x.cost, x.calls.length])).toEqual([[null, null, 1], [null, null, 0]]);
    expect(totals(s).cost).toBe(null);
  });
  it('says times as people do', () => {
    expect([5, 1500, 59960, 125000, null].map(fmtMs)).toEqual(['5 ms', '1.5 s', '1 min 0 s', '2 min 5 s', '']);
  });
  it('cuts the reply before the step, keeping what the kept steps cost', () => {
    const m = replayCut(msg(), 1);
    expect(m.rounds).toHaveLength(1);
    expect(m.usage.usage).toMatchObject({ prompt_tokens: 1000, completion_tokens: 100 });
    expect(m.checkpoint || m.t).toBeUndefined();
    expect(replayCut(msg(), 0)).toMatchObject({ rounds: [] });
  });
  it('puts the files back to before a step, with later replies undone – and leaves the original alone', () => {
    const w = { id: 'w', files: { 'a.txt': f('0') } };
    const before = { ...w.files };
    const steps = [];
    const step = (at, fn) => {
      const was = { ...w.files };
      fn();
      steps.push({ at, changes: changesSince(was, w.files) });
    };
    step(1000, () => (w.files['a.txt'] = f('1')));
    step(5000, () => ((w.files['a.txt'] = f('2')), (w.files['b.txt'] = f('b'))));
    const own = recordCheckpoint(w, before, { steps }).id;
    const b2 = { ...w.files };
    w.files['a.txt'] = f('3');
    const later = [recordCheckpoint(w, b2).id];
    const text = (r) => Object.fromEntries(Object.entries(r.files).map(([k, v]) => [k, new TextDecoder().decode(v.data)]));
    const at = (o) => filesBeforeStep(w, { own, later, ...o });
    expect(text(at({ at: 5000 }))).toEqual({ 'a.txt': '1' });
    expect(text(at({ at: 1000, first: true }))).toEqual({ 'a.txt': '0' });
    expect(text(at({ at: 9000 }))).toEqual({ 'a.txt': '2', 'b.txt': 'b' });
    expect(at({ at: 5000 }).known).toBe(true);
    // replayed from the answer: every step's files stay, also when the reply ended at its step limit (no time, decision 596)
    expect(replayAt({ rounds: [{ t: { at: 5 } }], t: { at: 9 } }, 0)).toBe(5);
    expect(text(at({ at: replayAt({ rounds: [{ t: { at: 1000 } }] }, 1) }))).toEqual({ 'a.txt': '2', 'b.txt': 'b' });
    expect(at({ at: 5000 }).checkpoint.steps.map((s) => s.at)).toEqual([1000]); // so the copy can be replayed and undone, too
    expect(at({ at: 1000, first: true }).checkpoint).toBe(null);
    expect(text({ files: w.files })).toEqual({ 'a.txt': '3', 'b.txt': 'b' });
    delete w.checkpoints.find((c) => c.id === own).steps; // from before this was kept
    expect(at({ at: 5000 }).known).toBe(false);
    expect(at({ at: 5000, own: 'gone' }).known).toBe(false);
  });
  it('step versions too big to keep are left out; the undo point stays', () => {
    const w = { id: 'w', files: {} };
    const big = { data: new Uint8Array(11 * 1024 * 1024) };
    w.files.a = f('x');
    const ck = recordCheckpoint(w, {}, { steps: [{ at: 1, changes: [{ path: 'a', before: big }] }] });
    expect(ck.steps).toBeUndefined();
    expect(ck.changes).toHaveLength(1);
  });
});
