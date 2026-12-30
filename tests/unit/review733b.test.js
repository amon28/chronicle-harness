// Decision 733, second review: the flashcards reminder when Android showed it (the page closed or frozen at that time).
import { afterEach, describe, expect, it } from 'vitest';
import { wallText } from '../../src/autonomy.js';
import { cardReminder, cardsDone, cardsNow } from '../../src/flashcards.js';

const was = process.env.TZ;
const zone = (z) => (process.env.TZ = z);
afterEach(() => (was === undefined ? delete process.env.TZ : (process.env.TZ = was)));
const H = 3600e3;
const M = 60e3;
const decks = [{ id: 'd', name: 'D', cards: [{ id: 'c', q: 'q', a: 'a', due: '2026-12-01' }] }];
/** The page looks every minute while it is awake (hooks.remindCards and the wake plan); asleep, Android shows the last plan's one. dies: closed, not frozen: what the page kept in memory is gone. */
const both = (zoneAt, awake, from, to, dies) => {
  const said = [];
  let done = null, look = null, plan = null, planned = null;
  for (let now = from; now < to; now += M) {
    zone(zoneAt(now));
    if (!awake(now)) {
      if (dies) look = null;
      if (plan && plan.at <= now) said.push(['android', wallText(now).slice(0, 16)]), (plan = null);
      continue;
    }
    const o = new Date(now).getTimezoneOffset();
    done = cardsDone(planned, '18:30', now, done);
    const r = cardsNow(decks, '18:30', now, done, !!look && look.o !== o && now - look.now < 120000);
    look = { now, o };
    if (r) {
      done = { day: wallText(r.at).slice(0, 10), at: '18:30' };
      said.push(['page', wallText(now).slice(0, 16)]);
    }
    plan = cardReminder(decks, '18:30', now, done);
    planned = plan && { at: plan.at, day: wallText(plan.at).slice(0, 10), time: '18:30' };
  }
  return said;
};

describe('the flashcards reminder is shown by Android, then a journey: once a date', () => {
  for (const dies of [true, false])
    it(`${dies ? 'closed' : 'frozen'} at 18:30 in Manila, opened in Berlin at 15:00 the same day: not again at 18:30`, () => {
      zone('Asia/Manila');
      const start = new Date(2026, 11, 29, 18, 0).getTime();
      const said = both((now) => (now < start + 3 * H ? 'Asia/Manila' : 'Europe/Berlin'), (now) => now < start + 10 * M || now >= start + 4 * H, start, start + 12 * H, dies);
      expect(said).toEqual([['android', '2026-12-29T18:30']]);
    });
  it('frozen at 18:30 in Manila, one hour east to Tokyo, opened at 22:00: not again at once', () => {
    zone('Asia/Manila');
    const start = new Date(2026, 11, 29, 18, 0).getTime();
    expect(both((now) => (now < start + 2 * H ? 'Asia/Manila' : 'Asia/Tokyo'), (now) => now < start + 10 * M || now >= start + 3 * H, start, start + 4 * H, false)).toEqual([['android', '2026-12-29T18:30']]);
  });
  it('no journey: frozen over the night the clocks change, opened that evening after Android showed it: not again', () => {
    zone('Europe/Berlin');
    const start = new Date(2027, 2, 27, 20, 0).getTime();
    expect(both(() => 'Europe/Berlin', (now) => now < start + H || now >= start + 24 * H, start, start + 25 * H, false)).toEqual([['android', '2027-03-28T18:30']]);
  });
});
