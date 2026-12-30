// Two browser test files can run at the same moment, on two workers: a port that both use makes one of them fail, on some days.
// Each file has its own; a file that counts up from a first one (`let port = 23600`) keeps the next 30 for itself.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const dir = new URL('../e2e/', import.meta.url);
const STARTS = /\b(?:const PORT|let port) = (\d{5});|\bshell, (\d{5})\)|\bnew Fake\w+\((\d{5})\b|\blisten\((\d{5})\b|^ *\}, (\d{5})\);/gm;

test('no two browser test files use the same port', () => {
  const by = new Map();
  const twice = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.spec.js')).sort()) {
    const mine = new Set();
    for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(STARTS)) {
      const first = Number(m.slice(1).find(Boolean));
      for (let p = first; p < first + (m[0].startsWith('let ') ? 30 : 1); p++) mine.add(p);
    }
    for (const p of mine) by.has(p) ? twice.push(`${p}: ${by.get(p)} and ${f}`) : by.set(p, f);
  }
  expect(by.size).toBeGreaterThan(100); // it still finds them
  expect(twice).toEqual([]);
});
