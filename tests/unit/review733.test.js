// Decision 733, what its reviewer found (each failed before the repair).
import { afterEach, describe, expect, it } from 'vitest';
import { keepLocal, takeDue, wallText } from '../../src/autonomy.js';
import { cardReminder, cardsNow } from '../../src/flashcards.js';

const was = process.env.TZ;
const zone = (z) => (process.env.TZ = z);
afterEach(() => (was === undefined ? delete process.env.TZ : (process.env.TZ = was)));
const H = 3600e3;
const M = 60e3;
/** As the app does it every half minute. → { runs: [{ at (ms), date it was for, wall }], t } */
const live = (t, from, to, zoneAt, step = M) => {
  const runs = [];
  for (let now = from; now < to; now += step) {
    zone(zoneAt(now));
    keepLocal(t, now);
    const { due, keep } = takeDue([t], now);
    if (due.length) runs.push({ at: now, date: due[0].wall.time.slice(0, 10), wall: wallText(now).slice(0, 16) });
    t = keep[0];
  }
  return { runs, t };
};
const daily = (y, mo, d, h, mi) => ({ id: 'x', prompt: 'p', every: 1440, next: new Date(y, mo - 1, d, h, mi).getTime() });
const longest = (runs) => Math.max(...runs.slice(1).map((r, i) => (r.at - runs[i].at) / H));

describe('a late task is left out by a small step to the east', () => {
  it('daily 23:30, the phone goes one hour east at 23:10 (Berlin to Helsinki): the run of the 29th is not lost', () => {
    zone('Europe/Berlin');
    const start = new Date(2026, 11, 28, 23, 0).getTime();
    const { runs } = live(daily(2026, 12, 28, 23, 30), start, start + 72 * H, (now) => (now < start + 24 * H + 10 * M ? 'Europe/Berlin' : 'Europe/Helsinki'));
    expect(runs.map((r) => r.date)).toContain('2026-12-29');
  });
  it('daily 22:00, lands 7 hours to the east after midnight with the app closed at 22:00: the missed run is made up, as without a journey', () => {
    zone('Europe/Berlin');
    const t = daily(2026, 12, 29, 22, 0); // the 28th ran; closed since
    keepLocal(t, new Date(2026, 11, 28, 22, 1).getTime());
    zone('Asia/Manila');
    const now = new Date(2026, 11, 30, 6, 0).getTime(); // the 29th, 23:00 in Berlin
    const stayed = { ...daily(2026, 12, 29, 22, 0) }; // one that was always in Manila
    keepLocal(stayed, now);
    expect(takeDue([stayed], now).due.length).toBe(1);
    keepLocal(t, now);
    expect(takeDue([t], now).due.length).toBe(1);
  });
  it('the zone jumps for five minutes at a border (Madrid shown in Lisbon) at 23:20: the 23:30 run is not lost', () => {
    zone('Europe/Lisbon');
    const start = new Date(2026, 11, 28, 23, 0).getTime();
    const jump = start + 24 * H + 20 * M;
    const { runs } = live(daily(2026, 12, 28, 23, 30), start, start + 72 * H, (now) => (now >= jump && now < jump + 5 * M ? 'Europe/Madrid' : 'Europe/Lisbon'));
    expect(runs.map((r) => r.date)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30']);
  });
});

describe('over the date line to the west: the same date comes twice', () => {
  it('daily 08:00, Auckland to Honolulu: one run for each date (the rule chosen in 733; up to 47 hours apart, said there)', () => {
    zone('Pacific/Auckland');
    const start = new Date(2026, 11, 29, 7, 0).getTime();
    const { runs } = live(daily(2026, 12, 29, 8, 0), start, start + 72 * H, (now) => (now < start + 11 * H ? 'Pacific/Auckland' : 'Pacific/Honolulu')); // lands on the 28th, 19:00
    expect(runs.map((r) => r.date)).toEqual(['2026-12-29', '2026-12-30']);
    expect(longest(runs)).toBeLessThan(48);
  });
});

describe('the flashcards reminder (the decision says: likewise)', () => {
  const decks = [{ id: 'd', name: 'D', cards: [{ id: 'c', q: 'q', a: 'a', due: '2026-12-01' }] }];
  /** hooks.remindCards in flashcards-ui.js, without the page. Android's plan has the same day done (the last line) */
  const remind = (zoneAt, from, to) => {
    const said = [];
    let done = null;
    let off = null;
    for (let now = from; now < to; now += M) {
      zone(zoneAt(now));
      const o = new Date(now).getTimezoneOffset();
      const r = cardsNow(decks, '18:30', now, done, off !== null && off !== o);
      off = o;
      if (!r) continue;
      done = { day: wallText(r.at).slice(0, 10), at: '18:30' };
      said.push(wallText(now).slice(0, 16));
      expect(wallText(cardReminder(decks, '18:30', now, done).at).slice(0, 10) > done.day).toBe(true);
    }
    return said;
  };
  it('Manila to Berlin after it was shown: not a second time that day', () => {
    zone('Asia/Manila');
    const start = new Date(2026, 11, 29, 18, 0).getTime();
    expect(remind((now) => (now < start + H ? 'Asia/Manila' : 'Europe/Berlin'), start, start + 20 * H)).toEqual(['2026-12-29T18:30']);
  });
  it('another time given that day counts', () => {
    zone('Asia/Manila');
    const now = new Date(2026, 11, 29, 20, 0).getTime();
    expect(cardsNow(decks, '20:00', now, { day: '2026-12-29', at: '18:30' })).toBeTruthy();
    expect(cardsNow(decks, '20:00', now, { day: '2026-12-29', at: '20:00' })).toBe(null);
  });
  it('Berlin to Manila before it was shown: not left out', () => {
    zone('Europe/Berlin');
    const start = new Date(2026, 11, 29, 12, 0).getTime();
    expect(remind((now) => (now < start + H ? 'Europe/Berlin' : 'Asia/Manila'), start, start + 8 * H).length).toBe(1);
  });
});
