import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from './helpers.js';

const src = fileURLToPath(new URL('../../src/', import.meta.url));

// Base64 in one place (src/bytes64.js). The app runs in Chromium's own atob and fromBase64, not in Node's: what they
// take and refuse is compared here, on the module as it is in src.
test('in Chromium both ways, its own functions and the loop of an older WebView, give and refuse what the plain line does', async ({ page }) => {
  await page.route('http://bytes64.test/**', (r) => {
    const name = new URL(r.request().url()).pathname.slice(1);
    return name ? r.fulfill({ contentType: 'text/javascript', body: readFileSync(src + name, 'utf8') }) : r.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
  });
  await page.goto('http://bytes64.test/');
  const r = await page.evaluate(async () => {
    const { bytesFromB64, b64FromBytes } = await import('/bytes64.js');
    const was = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const outcome = (f, x) => {
      try {
        const b = f(x);
        return `${b.length}/${b.buffer.byteLength}:${b}`;
      } catch (e) {
        return `${e.name}: ${e.message}`;
      }
    };
    const letters = 'ABCxyz019+/+/==== \n\t\r\f-_é\u2028\0';
    const odd = ['', '=', 'Q', 'QQ', 'QQ=', 'QQ==', 'QQ===', 'QUI', 'QR==', 'QUJD=', 'QUJD====', 'QUJD\r\nREVG\r\n', '-_-_', undefined, null, 1234, ['QUJD']];
    for (let i = 0; i < 30000; i++) {
      const usual = i % 2 ? 14 : letters.length;
      // short ones, and ones long enough for the fast lanes inside the browser
      odd.push(Array.from({ length: Math.random() * (i % 3 ? 13 : 200) }, () => letters[Math.floor(Math.random() * (i % 3 ? usual : 13))]).join('') + (i % 5 ? '' : letters[Math.floor(Math.random() * usual)]));
    }
    const wrong = [];
    let taken = 0;
    const native = typeof Uint8Array.fromBase64;
    for (const own of [true, false]) {
      if (!own) (delete Uint8Array.fromBase64, delete Uint8Array.prototype.toBase64); // as in an older WebView
      for (const x of odd) {
        const [a, b] = [outcome(bytesFromB64, x), outcome(was, x)];
        if (a !== b) wrong.push([own, x, a, b]);
        if (/^\d/.test(b)) taken++;
      }
      const b = crypto.getRandomValues(new Uint8Array(40001));
      if (outcome(() => was(b64FromBytes(b))) !== outcome(() => b)) wrong.push([own, 'there and back']);
    }
    return { wrong: wrong.slice(0, 5), taken, native };
  });
  expect(r.wrong).toEqual([]);
  expect(r.native).toBe('function');
  expect(r.taken).toBeGreaterThan(1000); // the texts were not all broken ones
});
