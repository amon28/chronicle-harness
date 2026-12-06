import { test, expect } from '@playwright/test';
import { PAGE_SCRIPT } from '../../src/pagescript.js';

// Decision 379 (harness report): an eval script that builds a Blob, clicks an <a download> for it and revokes the
// address at once – the usual "save as file" code – must leave the file's bytes with the page script.
test.beforeEach(async ({ page }) => {
  await page.route('https://chords.test/', (r) => r.fulfill({ contentType: 'text/html', body: '<title>Song</title><h1>Song</h1>' }));
  await page.goto('https://chords.test/');
  await page.evaluate(PAGE_SCRIPT);
});
const caught = (page) =>
  page.waitForFunction(() => (window.__ocmDownloads || []).length && window.__ocmDownloads.every((d) => d.state !== 'fetching')).then(() =>
    page.evaluate(() => window.__ocmDownloads.map((d) => ({ name: d.name, state: d.state, size: d.size, text: d.b64 ? atob(d.b64) : '', error: d.error }))),
  );

test('an <a download> in the document, clicked and revoked at once: caught whole', async ({ page }) => {
  await page.evaluate(() => {
    const data = JSON.stringify({ chords: ['G', 'D', 'Em', 'C'], lyrics: 'ikaw ay '.repeat(3000) });
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'song.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  });
  const got = await caught(page);
  expect(got).toHaveLength(1);
  expect(got[0].name).toBe('song.json');
  expect(got[0].state).toBe('done');
  expect(JSON.parse(got[0].text).chords).toEqual(['G', 'D', 'Em', 'C']);
  expect(got[0].size).toBe(got[0].text.length);
});

test('an anchor never put in the document, clicked: caught too', async ({ page }) => {
  await page.evaluate(() => {
    const url = URL.createObjectURL(new Blob(['a,b\n1,2'], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 't.csv' });
    a.click();
    URL.revokeObjectURL(url);
  });
  const got = await caught(page);
  expect(got).toEqual([{ name: 't.csv', state: 'done', size: 7, text: 'a,b\n1,2' }]);
});

test('a revoke of an address nobody is reading still works at once', async ({ page }) => {
  const gone = await page.evaluate(async () => {
    const url = URL.createObjectURL(new Blob(['x']));
    URL.revokeObjectURL(url);
    try {
      await fetch(url);
      return false;
    } catch {
      return true;
    }
  });
  expect(gone).toBe(true);
});
