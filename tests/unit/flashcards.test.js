// Flashcards (decision 616): the ```cards block, when a card comes again, the CSV, the reminder.
import { describe, expect, it } from 'vitest';
import { addCards, cardReminder, dayOf, deckWith, decksCsv, dueCards, dueCount, expandCardBlocks, gradeCard, mergeDecks, newDeck, nextDays, parseCards, NEW_A_DAY } from '../../src/flashcards.js';
import { applySnippet, ensureSnippets } from '../../src/snippets.js';
import { planKey, wakePlan } from '../../src/wakeplan.js';

const DAY = 86400000;
const NOON = new Date(2026, 11, 23, 12).getTime();
const deckOf = (n) => {
  const d = newDeck('Spanish', NOON);
  addCards(d, Array.from({ length: n }, (_, i) => ({ q: `q${i}`, a: `a${i}` })), NOON);
  return d;
};

describe('reading a block', () => {
  it('questions, answers over several lines, a title and a quiz', () => {
    const r = parseCards('Title: Rivers\n\nQ: Longest river?\nA: The Nile\n(some say the Amazon)\n\n**Q:** Which is in Europe?\n- [ ] Nile\n- [x] Danube\nA: It ends in the Black Sea.\n---\n3. Q: `a - b`?\nA: minus');
    expect(r).toMatchObject({ ok: true, title: 'Rivers' });
    expect(r.cards).toEqual([
      { q: 'Longest river?', a: 'The Nile\n(some say the Amazon)' },
      { q: 'Which is in Europe?', a: 'It ends in the Black Sea.', opts: [{ t: 'Nile', right: false }, { t: 'Danube', right: true }] },
      { q: '`a - b`?', a: 'minus' },
    ]);
  });
  it('JSON too; choices with none right are an answer, not a quiz', () => {
    expect(parseCards('{"title":"T","cards":[{"front":"a","back":"b"},{"front":"no back"}]}')).toMatchObject({ title: 'T', cards: [{ q: 'a', a: 'b' }] });
    expect(parseCards('Q: Colours?\n- [ ] red\n- [ ] blue').cards).toEqual([{ q: 'Colours?', a: 'red\nblue' }]);
  });
  it('says why nothing could be read', () => {
    expect(parseCards('').error).toBe('the block is empty');
    expect(parseCards('just words').error).toContain('Q: …');
    expect(parseCards('[{"front":').error).toContain('mistake');
  });
});

describe('when a card comes again', () => {
  it('good answers push it further away each time, a wrong one starts it over', () => {
    const d = deckOf(1);
    const c = d.cards[0];
    expect(nextDays(c)).toEqual({ again: 0, hard: 1, good: 1, easy: 4 });
    const waits = [];
    let now = NOON;
    for (let i = 0; i < 5; i++) {
      gradeCard(d, c, 'good', now);
      waits.push(c.ivl);
      expect(c.due).toBe(dayOf(now, c.ivl));
      now += c.ivl * DAY;
    }
    expect(waits).toEqual([1, 3, 8, 20, 50]);
    const n = nextDays(c);
    expect(n.hard).toBeLessThan(n.good);
    expect(n.good).toBeLessThan(n.easy);
    gradeCard(d, c, 'again', now);
    expect(c).toMatchObject({ ivl: 0, ease: 2.3, due: dayOf(now) });
    expect(dueCards(d, now)).toEqual([c]); // still today
    for (let i = 0; i < 30; i++) gradeCard(d, c, 'again', now);
    expect(c.ease).toBe(1.3);
    for (let i = 0; i < 40; i++) gradeCard(d, c, 'easy', now);
    expect(c.ivl).toBe(365);
  });
  it('begins at most so many new cards a day', () => {
    const d = deckOf(NEW_A_DAY + 5);
    expect(dueCards(d, NOON)).toHaveLength(NEW_A_DAY);
    for (const c of dueCards(d, NOON)) gradeCard(d, c, 'good', NOON);
    expect(dueCards(d, NOON)).toHaveLength(0);
    expect(dueCount([d], NOON + DAY)).toBe(NEW_A_DAY + 5); // yesterday's again, and the five left
  });
  it('a day is a day of the calendar, over a clock change too', () => {
    expect(dayOf(new Date(2026, 9, 24, 23, 50).getTime(), 1)).toBe('2026-10-25');
    expect(dayOf(new Date(2026, 9, 25, 0, 10).getTime(), 1)).toBe('2026-10-26');
    expect(dayOf(new Date(2026, 11, 31, 1).getTime(), 1)).toBe('2027-01-01');
  });
});

describe('decks', () => {
  it('keeps a question once, and knows a block it already has', () => {
    const d = deckOf(2);
    expect(addCards(d, [{ q: ' Q1 ', a: 'other' }, { q: 'new', a: 'x' }])).toBe(1);
    expect(d.cards.map((c) => c.a)).toEqual(['a0', 'a1', 'x']);
    expect(deckWith([d], [{ q: 'q0' }, { q: 'new' }])).toBe(d);
    expect(deckWith([d], [{ q: 'q0' }, { q: 'nowhere' }])).toBeUndefined();
    expect(deckWith(undefined, [{ q: 'q0' }])).toBeUndefined();
  });
  it('a CSV that Anki and Quizlet read', () => {
    const d = newDeck('x');
    addCards(d, [{ q: 'Say "hi", twice', a: 'a\nb' }, { q: 'Pick', a: 'since…', opts: [{ t: 'no', right: false }, { t: 'yes', right: true }] }]);
    expect(decksCsv(d)).toBe('front,back\r\n"Say ""hi"", twice","a\nb"\r\n"Pick\n- no\n- yes","yes\nsince…"\r\n');
  });
  it('a backup merged in: the copy practised last wins, no card is lost', () => {
    const mine = deckOf(2);
    const theirs = { ...mine, updatedAt: mine.updatedAt + 1, cards: [{ ...mine.cards[0], ivl: 8 }] };
    const [d] = mergeDecks([mine], [theirs]);
    expect(d.cards).toHaveLength(2);
    expect(d.cards[0].ivl).toBe(8);
    expect(mergeDecks([mine], [deckOf(1)])).toHaveLength(2);
    expect(mergeDecks(undefined, [mine])).toEqual([mine]);
  });
  it('an exported chat has them as questions and answers', () => {
    expect(expandCardBlocks('See:\n```cards\nTitle: T\nQ: a?\nA: b\nQ: c?\n- [x] d\n- [ ] e\n```\nok')).toBe('See:\n**T**\n\n1. **a?**\n   b\n2. **c?**\n   - [x] d\n   - [ ] e\nok');
    expect(expandCardBlocks('```cards\nnothing\n```')).toBe('```cards\nnothing\n```');
  });
});

describe('the daily reminder', () => {
  it('is off without a time, and waits for the day something is due', () => {
    const d = deckOf(2);
    expect(cardReminder([d], '', NOON)).toBe(null);
    expect(cardReminder([], '18:30', NOON)).toBe(null);
    expect(cardReminder([d], '18:30', NOON)).toMatchObject({ at: new Date(2026, 11, 23, 18, 30).getTime(), kind: 'cards', body: '2 cards due today – tap to practise.' });
    d.cards.forEach((c) => gradeCard(d, c, 'easy', NOON));
    expect(cardReminder([d], '18:30', NOON).at).toBe(new Date(2026, 11, 27, 18, 30).getTime());
  });
  it('goes to Android with the scheduled tasks, and is planned anew when the number changes', () => {
    const r = cardReminder([deckOf(2)], '18:30', NOON);
    const plan = wakePlan([], { cards: r, now: NOON });
    expect(plan).toEqual([{ ...r, every: 1440, wall: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00$/) }]); // (the time of day, for another time zone: decision 733)
    expect(planKey(plan)).not.toBe(planKey(wakePlan([], { cards: cardReminder([deckOf(3)], '18:30', NOON), now: NOON })));
    expect(wakePlan([], { now: NOON })).toEqual([]);
  });
});

it('/flashcards asks for the block; one you had changed stays yours', () => {
  const s = {};
  ensureSnippets(s);
  const now = s.snippets.find((x) => x.id === 's_flashcards');
  expect(applySnippet(now, 'rivers')).toMatch(/```cards[\s\S]*rivers$/);
  const old = { snippetsV: 5, snippets: [{ ...now, text: 'Make flashcards from this: one card per key fact, term or idea – a short question or term on the front, a short answer on the back. Show them as a Markdown table (Front | Back), and save the same cards as a CSV with the columns front,back to /workspace/output/flashcards.csv (it imports into Anki and Quizlet):\n\n{{text}}' }] };
  expect(ensureSnippets(old)).toBe(true);
  expect(old.snippets[0].text).toBe(now.text);
  const mine = { snippetsV: 5, snippets: [{ ...now, text: 'my own {{text}}' }] };
  ensureSnippets(mine);
  expect(mine.snippets[0].text).toBe('my own {{text}}');
});
