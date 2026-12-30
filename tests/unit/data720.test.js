import { describe, expect, it, afterEach } from 'vitest';
import { askedClock, changeTask, firstRun, runScheduleTool, takeDue } from '../../src/autonomy.js';
import { groupConvs, timeOf } from '../../src/convgroups.js';
import { keepShown, noteWas, settledMessages, olderVersions, versionsBefore } from '../../src/versions.js';
import { buildChatExport, planChatImport } from '../../src/chatexport.js';
import { parseStChat } from '../../src/stchat.js';

// Decision 720: the chat list and the user's data, gone through again.
describe('a daily task in the hour the clocks skip', () => {
  const was = process.env.TZ;
  afterEach(() => (was === undefined ? delete process.env.TZ : (process.env.TZ = was)));
  const at = (t) => `${new Date(t).getDate()}. ${new Date(t).toTimeString().slice(0, 5)}`;
  const days = (t, n) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      t = takeDue([t], t.next + 1000).keep[0];
      out.push(at(t.next));
    }
    return [out, t];
  };
  it('goes back to its own time the day after', () => {
    process.env.TZ = 'Europe/Berlin'; // 28 March 2027: 02:00 → 03:00
    const t = { id: 'x', prompt: 'p', every: 1440, next: new Date(2027, 2, 26, 2, 30).getTime() };
    const [out, last] = days(t, 4);
    expect(out).toEqual(['27. 02:30', '28. 03:30', '29. 02:30', '30. 02:30']);
    expect(last.clock).toBeUndefined();
  });
  it('a new time given on that day counts', () => {
    process.env.TZ = 'Europe/Berlin';
    const t = { id: 'x', prompt: 'p', every: 1440, next: new Date(2027, 2, 28, 3, 30).getTime(), clock: 150 };
    changeTask(t, { next: new Date(2027, 2, 28, 9, 0).getTime() });
    expect(days(t, 2)[0]).toEqual(['29. 09:00', '30. 09:00']);
  });
  it('set for a time the first day does not have: its own time from the day after', () => {
    process.env.TZ = 'Europe/Berlin';
    const now = new Date(2027, 2, 27, 12, 0).getTime();
    const next = firstRun({ at: '02:30' }, now);
    expect(at(next)).toBe('28. 03:30');
    const t = { id: 'x', prompt: 'p', every: 1440, next, clock: askedClock('02:30', next) };
    expect(days(t, 2)[0]).toEqual(['29. 02:30', '30. 02:30']);
    const u = changeTask({ id: 'y', prompt: 'p', every: 1440, next: now }, { next, clock: askedClock('2027-03-28T02:30', next) });
    expect(days(u, 1)[0]).toEqual(['29. 02:30']);
    // later that day, for the next one
    expect(at(firstRun({ at: '02:30' }, new Date(2027, 2, 28, 12, 0).getTime()))).toBe('29. 02:30');
  });
  it('a time every day has, or one with its own zone, is nothing to remember', () => {
    process.env.TZ = 'Europe/Berlin';
    for (const x of ['08:00', '2027-03-28 08:00', '2027-03-28T08:00:00Z', '2027-03-28T08:00+05:00', '']) expect(askedClock(x, new Date(x.includes('Z') || x.includes('+') ? x : '2027-03-28T08:00').getTime())).toBeUndefined();
  });
  it('and so does one the assistant sets', async () => {
    process.env.TZ = 'Europe/Berlin';
    const list = [];
    const s = { list: () => list, add: (t) => list.push(t), update: (id, fn) => fn(list[0]) };
    await runScheduleTool({ action: 'add', prompt: 'p', at: '2027-03-28 02:30', every_minutes: 1440 }, { schedules: s });
    expect(days(list[0], 1)[0]).toEqual(['29. 02:30']);
    await runScheduleTool({ action: 'edit', id: list[0].id, at: '2028-03-26 02:15' }, { schedules: s });
    expect(days(list[0], 1)[0]).toEqual(['27. 02:15']);
  });
});

it('a chat saved with a time that is none does not end the list', () => {
  const g = groupConvs([{ id: 'a', updatedAt: 1e18, createdAt: 5 }, { id: 'b', updatedAt: 1e18 }], Date.now(), 'en');
  expect(g.flatMap((x) => x.items.map((c) => c.id))).toEqual(['a', 'b']);
  expect(parseStChat('{"mes":"hi","is_user":true,"send_date":1e18}').messages[0].at).toBeUndefined();
});

it('a message of a chat file keeps a time it can be shown with, and no other', () => {
  const chat = { title: 't', messages: [{ role: 'user', content: 'a', at: 'yesterday' }, { role: 'user', content: 'b', at: '2024-05-01T10:00:00Z' }, { role: 'user', content: 'c', at: 7 }] };
  const { conv } = planChatImport({ chat }, { newId: () => 'n', newPersonaId: () => 'p', newMemoryId: () => 'm' });
  expect(conv.messages.map((m) => m.at)).toEqual([undefined, Date.parse('2024-05-01T10:00:00Z'), 7]);
  expect([-5, 0, NaN, null, 'text', 1e18, {}, 8.64e15].map(timeOf)).toEqual([0, 0, 0, 0, 0, 0, 0, 8.64e15]);
});

describe('a copy of a chat while a reply is written', () => {
  const first = { role: 'user', content: 'q' };
  it('a new reply stays out', () => expect(settledMessages([first, { role: 'assistant', content: 'half', streaming: true }])).toEqual([first]));
  it('one written again is as it was before, with the later messages that went with it', () => {
    const later = [{ role: 'user', content: 'later' }, { role: 'assistant', content: 'later answer' }];
    const now = { role: 'assistant', content: 'ha', streaming: true, personaId: 'p', ...olderVersions([{ content: 'old', at: 3, tail: later }]) };
    expect(settledMessages([first, now])).toEqual([first, { role: 'assistant', content: 'old', at: 3 }, ...later]);
    expect(buildChatExport({ id: 'c', messages: [first, now] }).chat.messages.map((m) => m.content)).toEqual(['q', 'old', 'later', 'later answer']);
  });
  it('and keeps its other versions', () => {
    const now = { role: 'assistant', content: '', streaming: true, ...olderVersions([{ content: 'one' }, { content: 'two' }]) };
    expect(settledMessages([first, now])[1]).toEqual({ role: 'assistant', content: 'two', alts: [{ content: 'one' }, { content: 'two' }], altIndex: 1 });
  });
  it('one that is being continued is in it as it was, also without other versions (decision 729)', () => {
    const now = { role: 'assistant', content: 'half', reasoning: 'why', cut: { reason: 'length' }, rounds: [{ calls: [1] }] };
    noteWas(now);
    delete now.cut;
    Object.assign(now, { streaming: true, content: 'half and more', rounds: [...now.rounds, { calls: [2] }] });
    expect(settledMessages([first, now])[1]).toEqual({ role: 'assistant', content: 'half', reasoning: 'why', cut: { reason: 'length' }, rounds: [{ calls: [1] }] });
    expect(keepShown(now).was).toBeUndefined();
  });
  it('you had gone back to an older one: that is what the copy has, with what followed it', () => {
    const tail = [{ role: 'user', content: 'later' }];
    const was = { role: 'assistant', content: 'one', alts: [{ content: 'one' }, { content: 'two' }], altIndex: 0 };
    const now = JSON.parse(JSON.stringify({ role: 'assistant', content: 'ha', streaming: true, ...olderVersions(versionsBefore(was, tail)) }));
    const out = settledMessages([first, now]);
    expect(out.map((m) => m.content)).toEqual(['q', 'one', 'later']);
    expect(out[1]).toMatchObject({ altIndex: 0, alts: [{ content: 'one' }, { content: 'two' }] });
    expect(out[1]).not.toHaveProperty('altWas');
    expect(keepShown(now)).not.toHaveProperty('altWas');
  });
  it('one that is being continued is in it as it was when that began, without what followed another version', () => {
    const now = { role: 'assistant', content: 'B half and more', streaming: true, rounds: [{ text: 'x' }], alts: [{ content: 'A', tail: [{ role: 'user', content: 'old later' }] }, { content: 'B half', cut: { reason: 'length' } }], altIndex: 1 };
    const out = settledMessages([first, now]);
    expect(out.map((m) => m.content)).toEqual(['q', 'B half']);
    expect(out[1]).toMatchObject({ cut: { reason: 'length' }, altIndex: 1 });
    expect(out[1]).not.toHaveProperty('rounds');
  });
});

it('a time of 00:00 on a day that has none is remembered like any other', () => {
  const t = changeTask({ id: 'x', prompt: 'p', every: 1440, next: 1 }, { next: Date.now(), clock: 0 });
  expect(t.clock).toBe(0);
  expect(changeTask(t, { next: Date.now() })).not.toHaveProperty('clock');
});
