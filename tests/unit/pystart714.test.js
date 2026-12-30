// Python that did not start (decision 714): no network the first time, Stop or a deleted chat while it is still loading.
import { beforeEach, describe, it, expect, vi } from 'vitest';
vi.mock('../../src/store.js', () => ({ workspaces: { put: async () => {}, remove: async () => {} } }));
vi.mock('../../src/shellfs.js', () => ({ forgetChat: async () => {} }));
const { sandbox } = await import('../../src/sandbox.js');

let start = []; // how each next worker starts: 'ready' (default), 'fatal', 'hangs'
class FakeWorker {
  constructor() {
    this.how = start.shift() || 'ready';
  }
  postMessage(m) {
    setTimeout(() => {
      if (this.ended) return;
      if (m.type === 'init' && this.how !== 'hangs') this.onmessage({ data: this.how === 'fatal' ? { type: 'fatal', error: 'Failed to fetch' } : { type: 'ready' } });
      if (m.type === 'run') this.onmessage({ data: { type: 'result', id: m.id, stdout: 'hi', changed: [], deleted: [] } });
    }, 2);
  }
  terminate() {
    this.ended = true;
  }
}
globalThis.Worker = FakeWorker;
const chat = (id) => ({ id, files: Object.create(null) });
const within = (p, ms = 500) => Promise.race([p.then((r) => r.stdout, (e) => e.message), new Promise((r) => setTimeout(r, ms, 'still waiting'))]);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  start = [];
  sandbox.kill();
  sandbox.queue = Promise.resolve();
});

describe('Python that did not start', () => {
  it('no network the first time: the next run in the chat starts it again', async () => {
    start = ['fatal'];
    const w = chat('off');
    expect(await within(sandbox.run(w, 'print("hi")', { owner: 'off' }))).toBe('Failed to fetch');
    expect(await within(sandbox.run(w, 'print("hi")', { owner: 'off' }))).toBe('hi');
  });
  it('Stop while it is loading ends the wait, and another chat gets its turn', async () => {
    start = ['hangs'];
    const a = sandbox.run(chat('a'), '1', { owner: 'a' });
    const b = sandbox.run(chat('b'), '1', { owner: 'b' });
    await pause(10);
    sandbox.cancel('a');
    expect(await within(a)).toBe('Stopped');
    expect(await within(b)).toBe('hi');
  });
  it('its files replaced or its chat deleted while it is loading: Python goes on for the others', async () => {
    start = ['hangs'];
    const a = sandbox.run(chat('a'), '1', { owner: 'a' });
    await pause(10);
    sandbox.kill(); // deleteWorkspace, git-ui's filesReplaced
    expect(await within(a)).toBe('Sandbox restarted');
    expect(await within(sandbox.run(chat('b'), '1', { owner: 'b' }))).toBe('hi');
  });
});
