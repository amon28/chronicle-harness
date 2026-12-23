import { describe, expect, it } from 'vitest';
import { awakeAt, cleanRoutine, entryAt, minutesOf, momentFor, parseDays, parseRoutine, phoneMoment, routineNow, storyMoment } from '../../src/routine.js';
import { nextProactive, dueProactive } from '../../src/proactive.js';
import { wakePlan } from '../../src/wakeplan.js';
import { personaToCard } from '../../src/cards.js';
import { parseTracker } from '../../src/tracker.js';

const r = cleanRoutine({
  entries: [
    { days: [1, 2, 3, 4, 5], from: '9:00', to: '17:00', place: 'the bakery', doing: 'serving customers' },
    { days: [], from: '22:30', to: '07:00', place: 'home', doing: 'asleep', asleep: true },
    { days: [6], from: '22:00', to: '02:00', place: 'the club', doing: 'dancing' },
  ],
});
// November 2026: the 11th is a Wednesday
const at = (day, h, m = 0) => new Date(2026, 10, day, h, m).getTime();
const now = (t) => routineNow(r, phoneMoment(t));

describe("a character's day (decision 619)", () => {
  it('reads times the way people write them', () => {
    expect(['7', '7:30', '07.30', '7pm', '12am', '12:15 PM', '24:00'].map(minutesOf)).toEqual([420, 450, 450, 1140, 0, 735, 0]);
    expect(['', 'noon', '25:00', '13pm', '7:61', null].map(minutesOf)).toEqual([null, null, null, null, null, null]);
  });
  it('keeps only what can be used, and stands for nothing when nothing is left', () => {
    expect(cleanRoutine(null)).toBeUndefined();
    expect(cleanRoutine({ entries: [{ from: '9:00', to: 'late', place: 'x' }, { from: '9:00', to: '10:00' }] })).toBeUndefined();
    const c = cleanRoutine({ on: false, follow: 'story', entries: [{ days: [0, 1, 2, 3, 4, 5, 6, 9], from: '9', to: '10', place: ' a\n b ', doing: 5, html: '<b>' }] });
    expect(c).toEqual({ on: false, follow: 'story', entries: [{ days: [], from: '09:00', to: '10:00', place: 'a b', doing: '5' }] });
  });
  it('knows where they are: at work, asleep past midnight, a night out over the usual sleep', () => {
    expect(now(at(11, 14, 10))).toEqual({ when: 'Wednesday afternoon', now: 'the bakery – serving customers (09:00–17:00)', asleep: false });
    expect(now(at(12, 3))).toEqual({ when: 'Thursday night', now: 'asleep – home (22:30–07:00)', asleep: true });
    expect(entryAt(r, phoneMoment(at(14, 23))).place).toBe('the club');
    expect(entryAt(r, phoneMoment(at(15, 1))).place).toBe('the club'); // Sunday, still Saturday's night out
    expect(entryAt(r, phoneMoment(at(15, 3))).asleep).toBe(true);
    expect(now(at(14, 10)).now).toBe('nothing planned (until 22:00)'); // a Saturday morning
  });
  it('says the same words for hours, so the prompt and a session are not told anew each minute', () => {
    expect(now(at(11, 13))).toEqual(now(at(11, 16, 59)));
  });
  it('says nothing when it is off, or the story has told no time', () => {
    expect(routineNow({ ...r, on: false }, phoneMoment(at(11, 14)))).toBeNull();
    expect(routineNow(undefined, phoneMoment())).toBeNull();
    expect(routineNow({ ...r, follow: 'story' }, momentFor({ ...r, follow: 'story' }, null))).toBeNull();
  });
  it("reads the story's time from the scene sheet", () => {
    const m = (v, k = 'Time & date') => storyMoment(parseTracker(`${k}: ${v}\nLocation: the market`));
    expect(m('Tuesday, 3:10 am')).toEqual({ day: 2, mins: 190 });
    expect(m('Late evening, around 21:45')).toEqual({ day: null, mins: 1305 });
    expect(m('March 3, 2026 – morning')).toEqual({ day: 2, mins: 540 });
    expect(m('2026-11-11, noon')).toEqual({ day: 3, mins: 720 });
    expect(m('8 PM on a Friday')).toEqual({ day: 5, mins: 1200 });
    expect(m('Day 3, dusk', 'Time')).toEqual({ day: null, mins: 1110 });
    expect(m('–')).toBeNull();
    expect(m('some years ago')).toBeNull();
    expect(storyMoment(parseTracker('Mood: sunny\nLocation: Monday Market, 5:00 stand'))).toBeNull();
  });
  it('with the day unknown it guesses the entry for most days, and names no day', () => {
    expect(routineNow(r, { day: null, mins: 23 * 60 })).toEqual({ when: 'night', now: 'asleep – home (22:30–07:00)', asleep: true });
    expect(routineNow(r, { day: null, mins: 20 * 60 }).now).toBe('nothing planned');
  });
  it("reads a model's lines", () => {
    const e = parseRoutine('Here is the week:\n- Mon-Fri | 08:30–17:00 | the harbour office | sorting letters\n* daily | 23:00 - 07:00 | home | asleep\nSat, Sun | 10am-1pm | market | selling | haggling\nnonsense | 1 | 2');
    expect(e).toEqual([
      { days: [1, 2, 3, 4, 5], from: '08:30', to: '17:00', place: 'the harbour office', doing: 'sorting letters' },
      { days: [], from: '23:00', to: '07:00', place: 'home', doing: 'asleep', asleep: true },
      { days: [0, 6], from: '10:00', to: '13:00', place: 'market', doing: 'selling, haggling' },
    ]);
    expect(parseDays('Fri–Mon')).toEqual([0, 1, 5, 6]);
    expect(parseDays('sometimes')).toBeNull();
    expect(parseRoutine('I cannot do that.')).toEqual([]);
  });
});

describe('someone asleep does not write first', () => {
  const awake = (c, t) => awakeAt(c.routine, t);
  const conv = (t, routine = r) => ({ id: 'c', title: 'C', proactive: { hours: 2 }, routine, messages: [{ role: 'assistant', content: 'x', at: t }] });
  it('waits until they are up', () => {
    expect(awakeAt(r, at(12, 3))).toBe(at(12, 7));
    expect(awakeAt(r, at(12, 12))).toBe(at(12, 12));
    expect(awakeAt({ ...r, follow: 'story' }, at(12, 3))).toBe(at(12, 3));
    expect(awakeAt(cleanRoutine({ entries: [{ from: '0:00', to: '0:00', asleep: true }] }), at(12, 3))).toBe(0);
    expect(nextProactive(conv(at(11, 23)), { awake })).toBe(at(12, 7));
    expect(nextProactive(conv(at(11, 23)), { awake, quiet: { from: '22:00', to: '08:00' } })).toBe(at(12, 8));
    expect(nextProactive(conv(at(11, 23)), {})).toBe(at(12, 1));
  });
  it('is not "due" all night when its moment was missed, and does not wake the phone each minute', () => {
    const c = conv(at(11, 20)); // due at 22:00, the app was closed
    expect(dueProactive([c], { now: at(12, 3), awake })).toEqual([]);
    expect(dueProactive([c], { now: at(12, 7, 5), awake })).toEqual([c]);
    expect(wakePlan([c], { proactiveOn: true, now: at(12, 3), awake })[0].at).toBe(at(12, 7));
  });
});

describe('in a card file', () => {
  it('goes along with an export, and nothing is added without one', () => {
    const p = { name: 'Alex', card: { description: 'd' }, routine: r };
    expect(cleanRoutine(personaToCard(p, null).data.extensions.chronicle.routine)).toEqual(r);
    expect(personaToCard({ ...p, routine: undefined }, null).data.extensions.chronicle).toBeUndefined();
    expect(Object.keys(personaToCard(p, null, { stage: { name: 'S', html: '<p>' } }).data.extensions.chronicle)).toEqual(['stage', 'routine']);
  });
});
