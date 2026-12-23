// /recap (decision 616): which chats, what of them, in what pieces.
import { describe, expect, it } from 'vitest';
import { chatPart, daysOf, inRecap, pack, periodTitle, planRecap, recapPage, recapSize, roomFor, since, storyNext } from '../../src/recap.js';

const now = new Date(2026, 11, 23, 15).getTime();
const u = (content, x = {}) => ({ role: 'user', content, at: now, ...x });
const a = (content, x = {}) => ({ role: 'assistant', content, at: now, ...x });

it('how far back', () => {
  expect(['', 'week', 'month', 'today', '14', '2 weeks', '3 months', '9999'].map(daysOf)).toEqual([7, 7, 30, 1, 14, 14, 90, 365]);
  expect(new Date(since(7, now)).toString()).toBe(new Date(2026, 11, 16).toString());
  expect(periodTitle(since(7, now), now, 'en-GB')).toMatch(/^16\s?–\s?23 December$/);
});
it('never a temporary or locked chat, nor an earlier recap, nor an old one', () => {
  const ok = { id: 'a', updatedAt: now };
  expect(inRecap(ok, since(7, now))).toBe(true);
  for (const x of [{ temp: true }, { locked: true }, { recap: true }, { updatedAt: 5 }]) expect(inRecap({ ...ok, ...x }, since(7, now))).toBe(false);
});
describe('what of a chat', () => {
  it('only the period, without what is hidden, failed or the app’s own', () => {
    const p = chatPart({ id: 'a', title: 'T', messages: [u('old', { at: 5 }), a('hi', { greeting: true }), u('Why?'), a('Because.'), u('no', { hidden: true }), u('[note]', { fromApp: true }), u('check', { scheduled: true }), a('x', { error: 'e' }), a('ha', { streaming: true }), u('ls', { shellCmd: true })] }, since(1, now));
    expect(p).toEqual({ id: 'a', title: 'T', rp: false, before: '', lines: ['User: Why?', 'Assistant: Because.'] });
    expect(chatPart({ id: 'a', messages: [u('Nobody answered')] }, 0)).toBe(null);
    expect(chatPart({ id: 'a' }, 0)).toBe(null);
  });
  it('code by its size, a long message by its start and its end', () => {
    const code = '```js\n' + 'let a = 1;\n'.repeat(40) + '```';
    const p = chatPart({ id: 'a', messages: [u('x'.repeat(2000) + 'END'), a(`Here:\n${code}\nDone.`)] }, 0);
    expect(p.lines[0].length).toBeLessThan(1300);
    expect(p.lines[0]).toMatch(/END$/);
    expect(p.lines[1]).toBe('Assistant: Here:\n[js, 41 lines]\nDone.');
  });
  it('a story brings what came before it', () => {
    expect(chatPart({ id: 'a', story: { text: 'They met.' }, messages: [a('Hello')] }, 0, { rp: true, name: () => 'Mira' })).toMatchObject({ rp: true, before: 'They met.', lines: ['Mira: Hello'] });
  });
});
describe('the pieces', () => {
  const part = (title, n, rp = false) => ({ id: title, title, rp, before: '', lines: Array.from({ length: n }, (_, i) => `User: ${title}${i} ${'w'.repeat(90)}`) });
  it('small chats share a request; one too long is cut between messages; nothing is lost', () => {
    const room = 6000;
    const plan = planRecap([part('A', 5), part('B', 5), part('C', 100), part('S', 5, true), part('L', 100, true)], room);
    const all = plan.talk.join('\n');
    for (let i = 0; i < 100; i++) expect(all).toContain(`C${i} `);
    expect(plan.talk[0]).toContain('title="A"');
    expect(plan.talk[0]).toContain('title="B"');
    expect(all).toContain('C (part 2)');
    for (const t of [...plan.talk, ...plan.short, ...plan.long.flatMap((l) => l.parts)]) expect(t.length).toBeLessThanOrEqual(room);
    expect(plan.short).toHaveLength(1);
    expect(plan.long).toHaveLength(1);
    expect(plan.long[0].parts.length).toBeGreaterThan(1);
    expect(recapSize(plan).requests).toBe(plan.talk.length + 1 + 1 + plan.long[0].parts.length);
  });
  it('one piece is one request; nothing is none', () => {
    expect(recapSize(planRecap([part('A', 2)], 9000)).requests).toBe(1);
    expect(recapSize(planRecap([], 9000))).toEqual({ requests: 0, tokens: 0, writes: 0 });
    expect(pack(['aa', 'bb', 'cc'], 4)).toEqual(['aa\n\nbb', 'cc']);
  });
  it('a small model gets small pieces, a big one not the whole window', () => {
    expect(roomFor(4096)).toBe(Math.round(2048 * 3.6));
    expect(roomFor(1000000)).toBe(86400);
    expect(roomFor(0)).toBe(86400);
  });
});
it('the page', () => {
  expect(recapPage('## Topics\n- a', [])).toBe('## Topics\n- a');
  expect(recapPage('', ['### S\nx', ' '])).toBe('## Previously on…\n\n### S\nx');
  expect(recapPage('t', ['a', 'b'])).toBe('t\n\n## Previously on…\n\na\n\nb');
  expect(storyNext('', 'p')).toBe('p');
  expect(storyNext('so', 'p')).toContain('<recap_so_far>\nso\n');
});
