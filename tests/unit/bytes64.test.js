import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { b64FromBytes, bytesFromB64 } from '../../src/bytes64.js';
import { bridgeBytes } from '../../src/bridgebytes.js';
import { filesFromBase64 } from '../../src/clip.js';

// the lines as they were in 17 files: what every way must give, and refuse
const wasBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const wasB64 = (b) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
};
const outcome = (f, x) => {
  try {
    const r = f(x);
    return r instanceof Uint8Array ? { at: r.byteOffset, of: r.buffer.byteLength, bytes: [...r] } : r;
  } catch (e) {
    return `${e.name}: ${e.message}`;
  }
};
let seed;
const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const random = (n) => Uint8Array.from({ length: n }, () => rnd(65536) >> 8);
const native = [Uint8Array.fromBase64, Uint8Array.prototype.toBase64];

beforeEach(() => {
  seed = 7;
  const m = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  [Uint8Array.fromBase64, Uint8Array.prototype.toBase64] = native;
});

const ways = {
  'the browser’s own functions': () => {},
  'an older WebView: the loop': () => {
    delete Uint8Array.fromBase64;
    delete Uint8Array.prototype.toBase64;
  },
};
describe.each(Object.entries(ways))('%s', (_name, set) => {
  beforeEach(set);

  test('bytes there and back, at each length around the pieces', () => {
    for (const n of [0, 1, 2, 3, 4, 100, 0x7fff, 0x8000, 0x8001, 200001]) {
      const b = random(n);
      const s = wasB64(b);
      expect(b64FromBytes(b) === s).toBe(true);
      expect(Buffer.compare(bytesFromB64(s), b)).toBe(0);
    }
    const all = random(50);
    expect(b64FromBytes(all.subarray(7, 30))).toBe(wasB64(all.subarray(7, 30))); // a part of a larger buffer
  });

  test('empty, wrapped, unpadded, broken, url-safe or no text: what atob gives or refuses, its error too', () => {
    const odd = ['', ' ', '=', '==', '===', '====', 'Q', 'QQ', 'QQ=', 'QQ==', 'QQ===', 'QQ====', 'QR==', 'QUI', 'QUJ=', 'QUJD=', 'QUJD====', 'QQ==QQ==', 'Q=Q=', 'QUJD\r\nREVG\r\n', ' Q\tQ\f=\n= ', 'QQ\v==', 'QQ\u00a0==', '-_-_', '+/+/', 'QUJD*', 'data:;base64,QQ==', 'Qé==', 'QQ\0==', 'QQ==\u2028', undefined, null, 1234, true, ['QUJD']];
    for (const x of odd) expect([x, outcome(bytesFromB64, x)]).toEqual([x, outcome(wasBytes, x)]);
  });

  test('random texts of base64’s letters, breaks and strange characters', () => {
    const letters = 'ABCxyz019+/+/==== \n\t\r-_é\u2028';
    for (let i = 0; i < 4000; i++) {
      const usual = i % 2 ? 14 : letters.length; // half of them without anything but letters and =
      const x = Array.from({ length: rnd(13) }, () => letters[rnd(usual)]).join('');
      const [got, was] = [outcome(bytesFromB64, x), outcome(wasBytes, x)];
      if (JSON.stringify(got) !== JSON.stringify(was)) expect([x, got]).toEqual([x, was]);
    }
  });

  test('bytes that were handed away read as empty, as before', () => {
    const b = random(10);
    structuredClone(b, { transfer: [b.buffer] });
    expect(b64FromBytes(b)).toBe('');
  });

  test('an answer from Android and pasted pictures', async () => {
    const b = random(5000);
    const wrapped = wasB64(b).replace(/.{76}/g, '$&\n'); // as Android writes it by default
    expect(Buffer.compare(await bridgeBytes({ base64: wrapped }), b)).toBe(0);
    expect((await bridgeBytes({})).length).toBe(0);
    const [f] = filesFromBase64([{ mime: 'image/png', base64: wrapped }]);
    expect(Buffer.compare(new Uint8Array(await f.arrayBuffer()), b)).toBe(0);
  });
});

test('the browser’s own functions do it where they are there', () => {
  const from = vi.spyOn(Uint8Array, 'fromBase64');
  const to = vi.spyOn(Uint8Array.prototype, 'toBase64');
  bytesFromB64(b64FromBytes(random(9)));
  expect([from.mock.calls.length, to.mock.calls.length]).toEqual([1, 1]);
});

test('the slow line stands nowhere else in the app', () => {
  const src = new URL('../../src/', import.meta.url);
  const slow = readdirSync(src, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.js') && !f.endsWith('bytes64.js'))
    .filter((f) => /Uint8Array\.from\(\s*atob\(/.test(readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8')));
  expect(slow).toEqual([]);
});

test('an older WebView keeps the plain loop when pdf.js has brought its own functions meanwhile', async () => {
  const kept = [Uint8Array.fromBase64, Uint8Array.prototype.toBase64];
  delete Uint8Array.fromBase64;
  delete Uint8Array.prototype.toBase64;
  try {
    vi.resetModules();
    const mod = await import('../../src/bytes64.js'); // the app starts
    Uint8Array.fromBase64 = vi.fn();
    Uint8Array.prototype.toBase64 = vi.fn();
    expect([...mod.bytesFromB64('AQID')]).toEqual([1, 2, 3]);
    expect(mod.b64FromBytes(new Uint8Array([1, 2, 3]))).toBe('AQID');
    expect(Uint8Array.fromBase64).not.toHaveBeenCalled();
    expect(Uint8Array.prototype.toBase64).not.toHaveBeenCalled();
  } finally {
    [Uint8Array.fromBase64, Uint8Array.prototype.toBase64] = kept;
  }
});
