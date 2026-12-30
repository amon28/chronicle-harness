import { afterEach, describe, expect, it } from 'vitest';
import { changeTask, keepLocal, resumeTask, takeDue, wallText } from '../../src/autonomy.js';
import { wakePlan } from '../../src/wakeplan.js';

// Decision 733: a daily 08:00 task stays at 08:00 when the phone's time zone changes; each date has one run.
const was = process.env.TZ;
const zone = (z) => (process.env.TZ = z);
afterEach(() => (was === undefined ? delete process.env.TZ : (process.env.TZ = was)));
const H = 3600e3;
const shown = (t) => wallText(t.next).slice(0, 16);
/** A daily 08:00 whose next run is on that day of December 2026, in the zone the phone is in. */
const daily = (day, more = {}) => {
  const t = { id: 'x', prompt: 'news', every: 1440, next: new Date(2026, 11, day, 8, 0).getTime(), ...more };
  keepLocal(t);
  return t;
};
/** As the app does it: a look at the time every half minute (here: every step), the task run when it is due. → the runs as [date it was for, wall time it ran at] */
const live = (t, from, to, step = 5 * 60e3, zoneAt = null) => {
  const runs = [];
  for (let now = from; now < to; now += step) {
    if (zoneAt) zone(zoneAt(now));
    keepLocal(t, now);
    const { due, keep } = takeDue([t], now);
    if (due.length) runs.push([due[0].wall.time.slice(0, 10), wallText(now).slice(0, 16)]);
    t = keep[0];
  }
  return { runs, t };
};

/** The longest jump to the east of a journey, in hours. */
const hop = (legs) => Math.max(...legs.map(([at, z], i) => {
  const off = (zn) => (zone(zn), -new Date(at).getTimezoneOffset() / 60);
  return off(z) - off(i ? legs[i - 1][1] : 'Asia/Manila');
}));

describe('a daily 08:00 on a journey', () => {
  it('to the west after it ran: not a second time that day, and at 08:00 there the next', () => {
    zone('Asia/Manila');
    const start = new Date(2026, 11, 29, 7, 0).getTime();
    const { runs, t } = live(daily(29), start, start + 60 * H, undefined, (now) => (now < start + 5 * H ? 'Asia/Manila' : 'Europe/Berlin'));
    expect(runs).toEqual([['2026-12-29', '2026-12-29T08:00'], ['2026-12-30', '2026-12-30T08:00'], ['2026-12-31', '2026-12-31T08:00']]);
    expect(shown(t)).toBe('2027-01-01T08:00');
  });
  it('to the east before it ran, past its time: once on arrival, not left out, then at 08:00', () => {
    zone('Europe/Berlin');
    const start = new Date(2026, 11, 29, 6, 0).getTime();
    const { runs } = live(daily(29), start, start + 40 * H, undefined, (now) => (now < start + H ? 'Europe/Berlin' : 'Asia/Manila'));
    expect(runs).toEqual([['2026-12-29', '2026-12-29T14:00'], ['2026-12-30', '2026-12-30T08:00'], ['2026-12-31', '2026-12-31T08:00']].slice(0, runs.length));
    expect(runs.length).toBeGreaterThan(1);
  });
  it('over the date line and back', () => {
    zone('Asia/Manila');
    const start = new Date(2026, 11, 30, 7, 0).getTime();
    const { runs } = live(daily(30), start, start + 96 * H, undefined, (now) => (now < start + 2 * H || now > start + 50 * H ? 'Asia/Manila' : 'Pacific/Honolulu'));
    expect(runs.map((r) => r[0])).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'].slice(0, runs.length));
    expect(runs.length).toBeGreaterThan(3);
  });
  it('so far east that its date is over: that day has the one run at 08:00, not two within hours', () => {
    zone('Pacific/Honolulu');
    const start = new Date(2026, 11, 30, 6, 0).getTime(); // in Auckland it is the 31st, 05:00
    const { runs } = live(daily(30), start, start + 40 * H, undefined, (now) => (now < start + H ? 'Pacific/Honolulu' : 'Pacific/Auckland'));
    expect(runs.map((r) => r[1])).toEqual(['2026-12-31T08:00', '2027-01-01T08:00']);
  });
  it('a phone that jumps between two zones at a border, at the time itself', () => {
    zone('Europe/Lisbon');
    const start = new Date(2026, 11, 29, 6, 0).getTime();
    const { runs } = live(daily(29), start, start + 72 * H, 60e3, (now) => (Math.floor(now / (7 * 60e3)) % 2 ? 'Europe/Lisbon' : 'Europe/Madrid'));
    expect(runs.map((r) => r[0])).toEqual(['2026-12-29', '2026-12-30', '2026-12-31']);
  });
  it('any journey: every date once, in order, never two on one day, never before 08:00 of its day', () => {
    const zones = ['Pacific/Honolulu', 'America/Los_Angeles', 'America/New_York', 'America/St_Johns', 'Europe/London', 'Europe/Berlin', 'Asia/Kolkata', 'Asia/Manila', 'Australia/Lord_Howe', 'Pacific/Auckland'];
    let seed = 7;
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 40; k++) {
      zone('Asia/Manila');
      // half of them in the weeks the clocks change (March and April 2027)
      const start = k % 2 ? new Date(2026, 11, 29, 9, 0).getTime() : new Date(2027, 2, 8 + rnd(30), 9, 0).getTime();
      const legs = Array.from({ length: 6 }, (_, i) => [start + (i * 40 + rnd(40)) * H, zones[rnd(zones.length)]]);
      const t = { id: 'x', prompt: 'p', every: 1440, next: new Date(new Date(start).getFullYear(), new Date(start).getMonth(), new Date(start).getDate() + 1, 8, 0).getTime() };
      const { runs } = live(t, start, start + 240 * H, 20 * 60e3, (now) => legs.findLast((l) => l[0] <= now)?.[1] || 'Asia/Manila');
      const days = runs.map((r) => Date.parse(r[0]) / 864e5);
      expect(days.length).toBeGreaterThan(7);
      const on = runs.map((r) => r[1].slice(0, 10));
      expect(new Set(on).size, JSON.stringify([legs, runs])).toBe(runs.length); // never two on one day of the calendar
      for (let i = 1; i < days.length; i++) {
        const gap = days[i] - days[i - 1];
        // a date is left out only when a leg of more than 16 hours to the east went over the rest of it
        if (gap !== 1) expect([gap, legs.length > 0 && hop(legs) > 16], JSON.stringify([legs, runs])).toEqual([2, true]);
      }
      for (const [day, at] of runs) expect(at >= `${day}T08:00`, JSON.stringify([legs, runs])).toBe(true);
    }
  });
});

describe('what else stays right', () => {
  it('a time you give after the journey counts, in the zone you are in', () => {
    zone('Asia/Manila');
    const t = daily(30);
    zone('Europe/Berlin');
    changeTask(t, { next: new Date(2026, 11, 30, 9, 30).getTime() });
    keepLocal(t);
    expect(shown(t)).toBe('2026-12-30T09:30');
    zone('Asia/Manila');
    keepLocal(t);
    expect(shown(t)).toBe('2026-12-30T09:30');
  });
  it('one that repeats every few hours, a one-off and a trigger keep their moment', () => {
    zone('Asia/Manila');
    const next = new Date(2026, 11, 30, 8, 0).getTime();
    const list = [{ id: 'a', every: 120, next }, { id: 'b', next }, { id: 'c', when: {}, every: 1440, next }];
    list.forEach((t) => keepLocal(t));
    zone('Europe/Berlin');
    expect(list.map((t) => keepLocal(t))).toEqual([false, false, false]);
    expect(list.map((t) => t.next)).toEqual([next, next, next]);
    const t = daily(30);
    changeTask(t, { every: 60 });
    keepLocal(t);
    expect(t).not.toHaveProperty('wall');
  });
  it('paused during the journey, resumed after it', () => {
    zone('Asia/Manila');
    const t = daily(30, { paused: true });
    zone('Europe/Berlin');
    resumeTask(t, new Date(2027, 0, 3, 12, 0).getTime());
    expect(shown(t)).toBe('2027-01-04T08:00');
  });
  it('a time that a day does not have there: its own again the day after', () => {
    zone('Asia/Manila');
    let t = { id: 'x', prompt: 'p', every: 1440, next: new Date(2027, 2, 28, 2, 30).getTime() };
    keepLocal(t);
    zone('Europe/Berlin'); // 28 March 2027: 02:00 → 03:00
    keepLocal(t);
    expect(shown(t)).toBe('2027-03-28T03:30');
    t = takeDue([t], t.next + 1000).keep[0];
    expect(shown(t)).toBe('2027-03-29T02:30');
    expect(t).toMatchObject({ clock: undefined });
  });
  it('the hour that comes twice: a task in the second one is not moved into the first', () => {
    zone('Europe/Berlin'); // 31 October 2027: 03:00 → 02:00
    const t = { id: 'x', prompt: 'p', every: 1440, next: Date.UTC(2027, 9, 31, 1, 30) };
    keepLocal(t);
    expect([keepLocal(t), t.next]).toEqual([false, Date.UTC(2027, 9, 31, 1, 30)]);
  });
  it('Android gets the day and the time with it', () => {
    zone('Asia/Manila');
    const now = new Date(2026, 11, 29, 12, 0).getTime();
    const hourly = { id: 'h', prompt: 'p', every: 60, next: now + H };
    const items = wakePlan([{ id: 'c', title: 'T', messages: [], schedules: [daily(30), hourly] }], { now });
    expect(items.map((x) => x.wall)).toEqual([undefined, '2026-12-30T08:00:00']);
  });
});
