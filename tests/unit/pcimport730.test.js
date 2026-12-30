// Decision 730: a computer that falls asleep in the middle of a copy: what had come by then is said.
import { it, expect, vi, afterEach } from 'vitest';

vi.mock('../../src/api.js', () => ({ httpRequest: async () => Promise.reject(new Error('not used')) }));
const { runPcTool } = await import('../../src/pcfiles.js');
afterEach(() => delete globalThis.__ocmPcHttp);

const sleepsAfter = (n) => {
  let reads = 0;
  globalThis.__ocmPcHttp = async (url, { body }) => {
    const path = new URL(url).pathname;
    const answer = (j) => ({ status: 200, headers: {}, body: JSON.stringify(j) });
    if (path === '/stat') return answer({ exists: true, dir: true });
    if (path === '/list') return answer({ entries: ['a', 'b', 'c'].map((x) => ({ path: `docs/${x}.txt`, size: 2 })), left_out: [] });
    if (path === '/read' && reads++ < n) return answer({ size: 2, eof: true, data: btoa(JSON.parse(body).path.slice(5, 7)) });
    throw new Error('timed out');
  };
};
const copy = () => {
  const workspace = { files: {}, order: [] };
  return runPcTool('pc_import', { path: 'docs' }, { settings: { pcFiles: [{ id: 'p', name: 'Desk', url: 'http://10.0.0.2:8766', secret: 'made-up' }] }, workspace }).then(() => 'copied', (e) => ({ said: e.message, files: Object.keys(workspace.files) }));
};
it('says which files are in the workspace already', async () => {
  sleepsAfter(2);
  const r = await copy();
  expect(r.files).toEqual(['docs/a.txt', 'docs/b.txt']);
  expect(r.said).toContain('Desk did not answer');
  expect(r.said).toContain('2 of 3 files were copied before that');
});
it('says nothing of the kind when none came', async () => {
  sleepsAfter(0);
  const r = await copy();
  expect(r.files).toEqual([]);
  expect(r.said).not.toContain('were copied');
});
