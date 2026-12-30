import { test, expect, send, lastRequest } from './helpers.js';

// grep_files with a pattern that runs away: a worker of the built app is ended after 5 seconds, the other files are searched, the app answers all along.
const T = Date.now();
const EVIL = 'import.*from.*react';
const calls = (list) => `DOCALLS ${JSON.stringify(list)}`;
const open = async (app) => {
  await app.evaluate(
    ([T, long]) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction(['conversations', 'workspaces'], 'readwrite');
          tx.objectStore('conversations').put({ id: 'g1', title: 'Grep chat', createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hello', at: T }, { role: 'assistant', content: 'Hi.', personaId: 'general', model: 'glm-5.3', at: T }] });
          const enc = (s) => ({ data: new TextEncoder().encode(s), mtime: T });
          tx.objectStore('workspaces').put({ id: 'g1', files: { 'src/a.js': enc('import x from "react";\nconst b = 1;\n'), 'src/b.js': enc('import y from "other";\n'), 'min.js': enc(long), 'mid.js': enc(long.slice(0, 12000)) } });
          tx.oncomplete = res;
        };
      }),
    [T, 'import from '.repeat(3334)],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: 'Grep chat' }).locator('.conv-title').click();
  await expect(app.locator('#messages > .msg').first()).toBeVisible();
};
const told = async (request) => (await lastRequest(request)).messages.filter((m) => m.role === 'tool').map((m) => m.content);
const watch = (app) => {
  const seen = [];
  app.on('worker', (w) => /grep/.test(w.url()) && seen.push(w));
  return seen;
};
// the longest time the page answered nothing
const clock = (app) =>
  app.evaluate(() => {
    let last = performance.now();
    globalThis.__held = 0;
    setInterval(() => ((globalThis.__held = Math.max(globalThis.__held, performance.now() - last)), (last = performance.now())), 20);
  });
const heldFor = (app) => app.evaluate(() => [Math.round(globalThis.__held), (globalThis.__held = 0)][0]);
test.use({ appSettings: { prefs: { tools: true } } });

test('a pattern that would freeze the app: the file it hangs on is left out and named, the rest is found', async ({ app, request }) => {
  await open(app);
  const workers = watch(app);
  await clock(app);
  await send(app, calls([['grep_files', { pattern: EVIL }]]));
  const said = (await told(request)).at(-1);
  expect(said).toContain('src/a.js\n  1: import x from "react";\n\n1 match in 1 file.\n(not searched: min.js – this pattern takes too long on its long lines');
  const held = await heldFor(app);
  console.log(`stopped search: the page was held for ${held} ms at most`);
  expect(held).toBeLessThan(2000);
  await expect.poll(() => app.workers().filter((w) => /grep/.test(w.url())).length).toBe(0); // ended
  await send(app, calls([['grep_files', { pattern: EVIL, glob: 'src/*' }]]));
  expect((await told(request)).at(-1)).toContain('src/a.js\n  1: import x from "react";\n\n1 match in 1 file.');
  expect(workers).toHaveLength(3); // one that was ended, one for the files after it, one for the second search
});

test('a plain pattern is searched on the page, one that ends by itself in a worker', async ({ app, request }) => {
  await open(app);
  const workers = watch(app);
  await send(app, calls([['grep_files', { pattern: 'import [xy]' }]]));
  expect((await told(request)).at(-1)).toMatch(/2 matches in 2 files\./);
  expect(workers).toHaveLength(0);
  // a line short enough to end by itself (the time is only shown: it depends on the machine)
  await clock(app);
  await send(app, calls([['grep_files', { pattern: EVIL, glob: 'mid.js' }]]));
  expect((await told(request)).at(-1)).toMatch(/^No match/);
  console.log(`a line of 12,000: the page was held for ${await heldFor(app)} ms at most`);
  expect(workers).toHaveLength(1);
});
