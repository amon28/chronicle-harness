#!/usr/bin/env node
// What of the audit (docs/AUDIT.md, decision 650) is out of date? For each area: the files that changed since it was
// last tested, and the buttons and fields in index.html that no area describes yet.
//   node scripts/audit-stale.mjs            list what changed
//   node scripts/audit-stale.mjs --mark 07  area 07 was tested again just now (all: every area)
// It compares contents (git's own hash of each file), not commits, so it works in any copy of the repository.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const DIR = 'docs/audit';
const STATE = `${DIR}/tested.json`;
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const pages = readdirSync(DIR).filter((f) => /^\d\d-.*\.md$/.test(f)).sort();
const textOf = Object.fromEntries(pages.map((f) => [f, readFileSync(`${DIR}/${f}`, 'utf8')]));
/** The files an area names in its "Files:" line. */
const filesOf = (f) => [...new Set((/^Files:.*$/m.exec(textOf[f])?.[0] || '').match(/[\w./-]+\.(?:js|mjs|py|html|css|sh)\b/g) || [])].filter((p) => existsSync(p));
/** A source file no page names belongs to every area that has a file importing it, directly or through others like it. */
const named = Object.fromEntries(pages.map((f) => [f, filesOf(f)]));
const known = new Set(Object.values(named).flat());
const sources = git('ls-files', 'src').split('\n').filter((p) => /\.js$/.test(p) && existsSync(p));
const importsOf = Object.fromEntries(sources.map((p) => [p, [...readFileSync(p, 'utf8').matchAll(/(?:from|import\(|import|new URL\()\s*'(\.[^']+)'/g)].map((m) => posix.join(posix.dirname(p), m[1]))]));
for (const f of pages) {
  const all = new Set(named[f]);
  for (const p of all) for (const q of importsOf[p] || []) if (!known.has(q) && importsOf[q]) all.add(q);
  named[f] = [...all].sort();
}
const alone = sources.filter((p) => !/icon-names/.test(p) && !Object.values(named).some((l) => l.includes(p)));
const hash = (p) => git('hash-object', p).trim();
const state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};

const mark = process.argv.indexOf('--mark');
if (mark > 0) {
  const which = process.argv.slice(mark + 1);
  const chosen = pages.filter((f) => which.includes('all') || which.includes(f.slice(0, 2)));
  if (!chosen.length) {
    console.error(`Which area? --mark all, or one of ${pages.map((f) => f.slice(0, 2)).join(' ')}`);
    process.exit(1);
  }
  for (const f of chosen) state[f.slice(0, 2)] = { tested: new Date().toISOString().slice(0, 10), files: Object.fromEntries(named[f].map((p) => [p, hash(p)])) };
  writeFileSync(STATE, JSON.stringify(state, null, 1) + '\n');
  console.log(`Noted as tested today: ${chosen.join(', ')}`);
  process.exit(0);
}

const howMuch = (old, p) => {
  try {
    const [add, del] = git('diff', '--numstat', old, hash(p)).split('\t');
    return ` (+${add} −${del} lines)`;
  } catch {
    return ''; // the old contents are not in this repository
  }
};
let stale = 0;
for (const f of pages) {
  const s = state[f.slice(0, 2)];
  if (!s) {
    console.log(`${f}: never marked as tested`);
    stale++;
    continue;
  }
  const changed = named[f].filter((p) => s.files[p] !== hash(p));
  const gone = Object.keys(s.files).filter((p) => !existsSync(p));
  if (!changed.length && !gone.length) {
    console.log(`${f}: unchanged since ${s.tested}`);
    continue;
  }
  stale++;
  console.log(`${f}: tested ${s.tested}, changed since:`);
  for (const p of changed) console.log(`    ${p}${s.files[p] ? howMuch(s.files[p], p) : ' (new)'}`);
  for (const p of gone) console.log(`    ${p} (gone)`);
}
const all = Object.values(textOf).join('\n');
const html = readFileSync('index.html', 'utf8');
const fresh = [...html.matchAll(/<(?:button|input|select|textarea)\b[^>]*?\sid="([^"]+)"/g)].map((m) => m[1]).filter((id) => !all.includes(id));
if (fresh.length) console.log(`\nOn no page yet (new buttons and fields): ${fresh.join(', ')}`);
if (alone.length) console.log(`\nSource files that belong to no area: ${alone.join(', ')}`);
console.log(`\n${stale ? `${stale} of ${pages.length} areas changed: test what changed there, update the page, then --mark it.` : 'Nothing to test again.'}`);
