// decision 340: an on<key> handler property that returns false cancels the key – `onkeydown = (e) => e.key === 'Enter'
// && go()` returns false for every other key, so Backspace deleted nothing in the Hugging Face search box. Key and
// submit handlers are listeners (whose return value means nothing), never properties or inline attributes (340 review).
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../..');
const files = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith('.js') ? [join(d, f)] : []));

describe('key handlers', () => {
  it('no on-key or on-submit handler property in the app', () => {
    // not agentsim.js: its pages are test pages for the browser agent, written as strings, not the app's own UI
    const bad = files(join(root, 'src'))
      .filter((f) => !f.endsWith('agentsim.js'))
      .flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((l, i) => [i + 1, l])
        .filter(([, l]) => /\.on(keydown|keypress|keyup|beforeinput|submit)\s*=(?!=)/.test(l))
        .map(([i]) => `${f.slice(root.length + 1)}:${i}`),
    );
    expect(bad).toEqual([]);
  });
  it('no inline key or submit handler in index.html', () => {
    expect(readFileSync(join(root, 'index.html'), 'utf8')).not.toMatch(/\son(keydown|keypress|keyup|beforeinput|submit)\s*=/i);
  });
});
