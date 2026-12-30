// Second review of decision 737 (the repairs of 1a32832), against the real scripts/pc-files.py: a random run against a simple model of
// what must stay, and one test for each thing found.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const B = await import('../../src/pcbackup.js');
const C = await import('../../src/pccable.js');

const DIR = 'Chronicle backups';
const phone = () => {
  const m = new Map();
  return { dir: mkdtempSync(join(tmpdir(), 'phone-')), store: { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }, n: 0, last: null };
};
let me;
const use = (p) => {
  globalThis.localStorage = p.store;
  globalThis.__ocmPhoneFolder = phoneFolder(p.dir);
  return (me = p);
};
beforeEach(() => {
  C.forgetCable();
  use(phone());
  globalThis.__ocmPcAwayMs = 1;
});
afterEach(async () => {
  await endAll();
  for (const k of ['__ocmPhoneFolder', 'localStorage', '__ocmPcHttp', '__ocmPcAwayMs']) delete globalThis[k];
});
const name = (i) => `chronicle-backup-2026-12-${String(1 + Math.floor(i / 60)).padStart(2, '0')}-08${String(i % 60).padStart(2, '0')}.zip`;
const on = (w) => B.changePcBackup((s) => Object.assign(s, { on: true, pc: w.pc.id }));
const go = (w) => B.copyWaiting({ pcs: [w.pc], now: true });
const at = (w, n = '') => join(w.share, DIR, n);
const there = (w) => (existsSync(at(w)) ? readdirSync(at(w)).sort() : []);
const make = (missing = 0) => {
  const f = { uri: 'content://b', name: name(++me.n), size: 2000 + me.n, picturesUnread: missing };
  writeFileSync(join(me.dir, f.name), randomBytes(f.size));
  B.queueBackup((me.last = f));
};
/** The PC does what it is asked, and its answer to these does not come back. */
const lose = (rx) => (globalThis.__ocmPcHttp = async (url, o) => {
  const r = await http(url, o);
  if (rx.test(url)) throw new Error('reset');
  return r;
});
const LAST = /\/put\/(done|drop)/;
/** pcbackup-ui.js: switched off and on, and then a tap on “Copy now”, where there is that button. */
const offOnAndCopyNow = (w) => {
  B.changePcBackup((s) => Object.assign(s, { on: false, waiting: null, why: '', tries: 0, at: 0 }));
  on(w);
  return !me.last || B.copyOf(B.readPcBackup(), me.last) ? false : (B.queueBackup(me.last), go(w));
};

describe('found', () => {
  it('a copy whose last answer was lost, and then a newer backup: it is not forgotten, so it goes when its turn comes', async () => {
    const w = await computer();
    on(w);
    for (let i = 0; i < 6; i++) {
      lose(LAST);
      make();
      expect(await go(w)).toBe(false); // it is there, but the phone does not know
      delete globalThis.__ocmPcHttp;
      make();
      expect(await go(w)).toBe(true);
    }
    expect(there(w)).toEqual([10, 11, 12].map(name));
  }, 30000);
  it('a lost last answer, off and on, Copy now: the same backup does not lie there twice for ever', async () => {
    const w = await computer();
    on(w);
    lose(LAST);
    make();
    await go(w);
    delete globalThis.__ocmPcHttp;
    await offOnAndCopyNow(w);
    for (let i = 0; i < 3; i++) make(), await go(w);
    expect(there(w)).toEqual([2, 3, 4].map(name));
  }, 30000);
  it('stopped (a restore begins) while the older ones are tidied: the next one that waits is not begun', async () => {
    const w = await computer();
    on(w);
    make();
    globalThis.__ocmPcHttp = async (url, o) => {
      if (/thin/.test(url) && me.n === 1) {
        make(); // made meanwhile
        B.stopPcCopy(); // hooks.stopBackup
      }
      return http(url, o);
    };
    await go(w);
    expect(there(w)).toEqual([name(1)]);
  }, 30000);
  it('the notice after 3 missed backups gives the day the copying to this computer began to fail, not that of a copy to another one', () => {
    B.changePcBackup((s) => Object.assign(s, { on: true, pc: 'b', last: { at: 1000, pc: 'Office', name: name(1), size: 1 } })); // copied to Office long ago; then Home was chosen
    const from = Date.now();
    for (let i = 0; i < 3; i++) B.countBackup();
    expect(Number(/since (\d+)/.exec(B.missedNotice('Home', String))[1])).toBeGreaterThanOrEqual(from);
  });
});

// ---------- the random run ----------
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const walk = (d, out = {}) => {
  for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name), out) : (out[join(d, e.name)] = readFileSync(join(d, e.name), 'latin1'));
  return out;
};
async function run(seed, steps, lost, piles) {
  const rand = rng(seed);
  const pick = (l) => l[Math.floor(rand() * l.length)];
  let w = await computer();
  const id = w.pc.id;
  const phones = [phone(), phone()];
  for (const p of phones) use(p), on(w);
  const made = new Map(); // content → { who, partial }
  const ours = new Map(); // path → { text, n, who, partial, known }: arrived there by a copy and not touched by the user since
  let n = 0;
  let side = 0;
  const log = [];
  const fail = (why) => Promise.reject(new Error(`seed ${seed}: ${why}\n${log.slice(-14).join('\n')}`));
  for (let i = 0; i < steps; i++) {
    const p = pick(phones);
    use(p);
    const files = Object.keys(walk(w.share));
    const mine = files.filter((f) => ours.has(f));
    const what = pick(['whole', 'whole', 'whole', 'partial', 'partial', 'partial', 'again', ...(lost ? ['lost', 'lost'] : []), 'no thin', 'move', 'back', 'edit', 'touch', 'delete', 'user file', 'folder', 'restart']);
    log.push(`${phones.indexOf(p)} ${what}`);
    if (['whole', 'partial', 'again', 'lost', 'no thin'].includes(what)) {
      const before = walk(w.share);
      if (what === 'lost') lose(LAST);
      if (what === 'no thin') lose(/thin/);
      let ok;
      if (what === 'again') ok = await offOnAndCopyNow(w);
      else {
        make(what === 'partial' ? 2 : 0);
        made.set(readFileSync(join(p.dir, p.last.name), 'latin1'), { who: p, partial: what === 'partial' });
        ok = await go(w);
      }
      delete globalThis.__ocmPcHttp;
      const after = walk(w.share);
      for (const f of Object.keys(after)) {
        if (before[f] === after[f]) continue;
        if (f in before) return fail(`${f} was written over`);
        if (!made.has(after[f])) return fail(`${f} is not whole`);
        ours.set(f, { text: after[f], n: ++n, ...made.get(after[f]) });
      }
      log.push(`   → ${ok}: ${Object.keys(after).map((f) => f.split('/').pop().slice(17) + (ours.has(f) ? `#${ours.get(f).n}${ours.get(f).partial ? 'p' : ''}@${phones.indexOf(ours.get(f).who)}` : '')).join(' ')}`);
      if (ok && !after[Object.keys(after).find((f) => after[f] === readFileSync(join(p.dir, p.last.name), 'latin1'))]) return fail('said to be there, and is not');
      // the model: of this phone's untouched copies the newest 3 different ones, and the newest complete one
      const all = [...ours].filter(([f, o]) => o.who === p && (before[f] ?? after[f]) === o.text).sort((a, b) => b[1].n - a[1].n);
      const uniq = all.filter(([, o], k) => all.findIndex(([, x]) => x.text === o.text) === k);
      const stay = uniq.slice(0, 3);
      const whole = uniq.find(([, o]) => !o.partial);
      if (whole) stay.push(whole);
      for (const [f, o] of stay) if (!Object.values(after).includes(o.text)) return fail(`${f} (#${o.n}) should have stayed`);
      for (const f of Object.keys(before)) {
        if (f in after) continue;
        if (!ours.has(f) || ours.get(f).who !== p) return fail(`${f} was deleted and is not this phone's`);
        if (stay.some(([x]) => x === f)) return fail(`${f} should have stayed`);
        ours.delete(f);
      }
      if (piles && ok && what !== 'again' && what !== 'no thin') {
        const left = Object.keys(after).filter((f) => ours.get(f)?.who === p && f.startsWith(at(w)));
        const texts = new Set(left.map((f) => after[f]));
        if (left.length > (texts.size < 4 ? 5 : 4)) return fail(`they pile up: ${left.length} of this phone are there`);
      }
    } else if (what === 'move' && mine.length) {
      const f = pick(mine);
      const to = join(w.share, `moved-${++side}.zip`);
      renameSync(f, to);
      p.moved = [...(p.moved || []), [to, f, ours.get(f)]];
      ours.delete(f);
    } else if (what === 'back' && p.moved?.length) {
      const [to, f] = p.moved.pop();
      if (existsSync(to) && existsSync(at(w)) && !existsSync(f)) {
        renameSync(to, f);
        phones.back = (phones.back || 0) + 1;
        return log.length; // from here on it may count as ours or not: another round
      }
    } else if (what === 'edit' && mine.length) {
      const f = pick(mine);
      const b = readFileSync(f);
      b[5] ^= 1;
      writeFileSync(f, b);
      ours.delete(f);
    } else if (what === 'touch' && mine.length) utimesSync(pick(mine), 5 + i, 5 + i);
    else if (what === 'delete' && mine.length) {
      const f = pick(mine);
      unlinkSync(f);
      ours.delete(f);
    } else if (what === 'user file' && existsSync(at(w))) {
      const f = at(w, name(p.n + 1)); // the very name the next backup would get
      if (!existsSync(f)) writeFileSync(f, `the user's ${i}`);
    } else if (what === 'folder' && existsSync(at(w)) && rand() < 0.4) {
      renameSync(at(w), join(w.share, `old folder ${++side}`));
      for (const f of [...ours.keys()]) if (f.startsWith(at(w))) ours.delete(f);
    } else if (what === 'restart') {
      await w.end('SIGKILL');
      w = await computer({ dir: w.dir });
      w.pc.id = id;
    }
  }
  return log.length;
}
describe('a random run against a model', () => {
  for (const [what, lost, piles] of [
    ['the newest 3 different ones and the last complete one stay, nothing else goes, none pile up', false, true],
    ['the same when last answers are lost: what is to stay does, nothing else goes', true, false],
    ['the same when last answers are lost: none pile up', true, true], // fails on 4846a37
  ]) {
    it(what, async () => {
      const bad = [];
      let steps = 0;
      const from = Number(process.env.SEED || 1);
      for (let seed = from; seed < from + Number(process.env.RUNS || 8); seed++) await run(seed, 60, lost, piles).then((n) => (steps += n), (e) => bad.push(e.message));
      await endAll();
      if (process.env.RUNS) process.stderr.write(`${steps} lines, ${bad.length} bad\n`);
      expect(bad.slice(0, 2).join('\n\n')).toBe('');
    }, 600000);
  }
});
