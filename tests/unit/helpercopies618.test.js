// Several helpers that write at the same time (decision 618): what each changed in its copy, put into the chat's files.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { conflictParts, COPY_REFUSAL, copyReport, mergeCopy } from '../../src/helpercopies.js';
import { delegateDefs, runDelegate } from '../../src/delegate.js';
import { outsideAttempt } from '../../src/tries.js';
import { getWorkspaceById, passingCopy, recordCheckpoint, snapshotFiles, undoCheckpoint, wsPut } from '../../src/sandbox.js';

const f = (t, more = {}) => ({ data: new TextEncoder().encode(t), mtime: 1, ...more });
const text = (x) => new TextDecoder().decode(x.data);
const lines = (...l) => l.join('\n') + '\n';

describe('mergeCopy', () => {
  it('takes what only the helper changed, and leaves the rest alone', () => {
    const same = f('same');
    const base = { a: f('1'), b: same, gone: f('x') };
    const m = mergeCopy(base, { ...base, new2: f('by another helper') }, { a: f('2', { exec: true }), b: same, made: f('new') });
    expect(m.put.map(([p, x]) => [p, text(x), !!x.exec])).toEqual([['a', '2', true], ['made', 'new', false]]);
    expect(m.del).toEqual(['gone']);
    expect(m.conflicts).toEqual([]);
  });
  it('puts two changes in different places of one file together', () => {
    const base = { a: f(lines('1', '2', '3', '4', '5')) };
    const m = mergeCopy(base, { a: f(lines('one', '2', '3', '4', '5')) }, { a: f(lines('1', '2', '3', '4', 'five')) });
    expect(text(m.put[0][1])).toBe(lines('one', '2', '3', '4', 'five'));
    expect(m.conflicts).toEqual([]);
  });
  it('never writes over the chat’s version: the same lines, a delete, a picture, a name both made', () => {
    const base = { a: f(lines('1', '2')), d: f('d'), e: f('e'), p: f('\0one') };
    const ours = { a: f(lines('1', 'mine')), d: f('changed'), p: f('\0two'), n: f('n1') };
    const theirs = { a: f(lines('1', 'yours')), e: f('changed'), p: f('\0three'), n: f('n2') };
    const m = mergeCopy(base, ours, theirs);
    expect(m.put).toEqual([]);
    expect(m.del).toEqual([]);
    expect(Object.fromEntries(m.conflicts.map((c) => [c.path, c.why]))).toEqual({ a: 'both', d: 'they-deleted', e: 'we-deleted', p: 'whole', n: 'both' });
    expect(m.conflicts.find((c) => c.path === 'a').parts).toBe('1\n<<<<<<< the chat\nmine\n=======\nyours\n>>>>>>> the helper\n');
  });
  it('the same change on both sides is no conflict; long results and screenshots stay with the helper', () => {
    const m = mergeCopy({ a: f('1') }, { a: f('2') }, { a: f('2'), '.out/x.txt': f('long'), 'output/screenshots/s.jpg': f('pic') });
    expect(m).toEqual({ put: [], del: [], conflicts: [] });
  });
  it('shows each place of a conflict, cut when long', () => {
    expect(conflictParts('a\nb\nc\n<<<<<<< x\n1\n=======\n2\n>>>>>>> y\nd\ne\nf')).toBe('b\nc\n<<<<<<< x\n1\n=======\n2\n>>>>>>> y\nd\ne');
    expect(conflictParts('<<<<<<< x\n' + 'l\n'.repeat(3000) + '>>>>>>> y')).toMatch(/cut: read both files\]$/);
  });
});

describe('a copy of the files', () => {
  it('is found by its id, shares nothing that changes, and ↩ Undo of the reply takes the merged files back', async () => {
    const w = { id: 'w618', files: { a: f('1') } };
    const before = snapshotFiles(w);
    const c = passingCopy(w, 'copy-1');
    wsPut(c, 'a', '2');
    wsPut(c, 'b', 'new');
    expect(await getWorkspaceById('copy-1')).toBe(c);
    expect(Object.keys(w.files)).toEqual(['a']);
    expect(text(w.files.a)).toBe('1');
    const m = mergeCopy(before, w.files, c.files);
    for (const [p, x] of m.put) wsPut(w, p, x.data, { exact: true });
    const ck = recordCheckpoint(w, before);
    expect(ck.changes.map((x) => x.path).sort()).toEqual(['a', 'b']);
    undoCheckpoint(w, ck.id);
    expect(text(w.files.a)).toBe('1');
    expect(w.files.b).toBeUndefined();
  });
});

describe('what the assistant is told', () => {
  it('merged files, conflicts with both versions, a helper that failed', () => {
    const c = { dir: '.out/helper-ab', files: ['a', 'b (deleted)'], changed: ['a'], conflicts: [{ path: 'x.js', why: 'both', at: '.out/helper-ab/x.js', parts: '<<<<<<< the chat' }], stopped: 1 };
    expect(copyReport(c)).toMatch(/put into the chat's files: a, b \(deleted\)[^]*a command running[^]*CONFLICT[^]*x\.js: both changed the same lines\. The helper's version: \.out\/helper-ab\/x\.js/);
    expect(copyReport({ files: [], conflicts: [] })).toMatch(/changed none/);
    expect(copyReport({ failed: true, dir: '.out/h', aside: ['a'], files: [], conflicts: [] })).toMatch(/did not finish[^]*\.out\/h\/: a/);
    expect(copyReport(undefined)).toBe('');
  });
  it('delegate passes it on, with the files for the card', async () => {
    const copy = { dir: '.out/h', files: ['a'], changed: ['a'], conflicts: [{ path: 'x', why: 'whole' }] };
    const r = await runDelegate({ task: 'write a', tools: 'full' }, { delegate: async () => ({ text: 'done', steps: [], copy }) });
    expect(r.result).toMatch(/From the Chronicle app[^]*CONFLICT/);
    expect(r.display).toMatchObject({ files: ['a'], copy: { conflicts: ['x'] } });
  });
  it('is offered only where it is switched on', () => {
    expect(delegateDefs()[0].function.description).toMatch(/one at a time/);
    expect(delegateDefs([], [], '', [], { copies: true })[0].function.description).toMatch(/its own copy[^]*run the tests yourself/);
  });
  it('reaches no further than an attempt of /best', () => {
    for (const [n, a] of [['shell', { command: 'git push' }], ['pc_write', {}], ['phone_write', {}], ['memory', {}], ['browser', { action: 'click' }]]) expect(outsideAttempt(n, a, COPY_REFUSAL), n).toBe(COPY_REFUSAL);
    expect(outsideAttempt('write_file', { path: 'a' }, COPY_REFUSAL)).toBe('');
  });
  it('its scripts too are checked as a helper’s in a copy, not as the chat’s own', () => {
    const src = readFileSync(new URL('../../src/app/engine.js', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('async function delegateTo('), src.indexOf('hooks.sideTools ='));
    expect(body.match(/toolCtx\.gate\([^)]*\)/g)).toEqual(['toolCtx.gate(n, a, who, sig)', 'toolCtx.gate(call.name, call.arguments, who)']);
  });
});
