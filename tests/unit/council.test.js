// /council (decision 616): who can be asked, what the merging model is sent, and the cost said before.
import { describe, expect, it } from 'vitest';
import { answered, beforeIt, councilCost, councilModels, councilPicks, costWords, judgeMessages } from '../../src/council.js';
import { altSnapshot } from '../../src/versions.js';
import { chatIdOf, sourceName, sourceOf } from '../../src/usage.js';

const price = (i, o) => ({ cost: { text: { input: { price: i }, output: { price: o } } } });
const models = [
  { id: 'a', name: 'A', ...price(1, 2) },
  { id: 'b', name: 'B', source: 'custom', ...price(0, 0) },
  { id: 'c', name: 'C', source: 'custom' },
  { id: 'claude-code:opus', name: 'Opus', source: 'claudecode' },
  { id: 'x', source: 'codex' },
];

describe('who can sit in it', () => {
  it('no agent sessions, and only models a message could be sent to', () => {
    expect(councilModels({ apiKey: 'k' }, models).map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(councilModels({}, models).map((m) => m.id)).toEqual(['b', 'c']); // no OpenCode key: the endpoints' own
    expect(councilModels({}, null)).toEqual([]);
  });
  it('last time’s, else the chat’s model and the favourites', () => {
    const list = councilModels({ apiKey: 'k' }, models);
    expect(councilPicks(list, { last: ['c', 'gone', 'a'], here: 'b' })).toEqual(['c', 'a']);
    expect(councilPicks(list, { last: ['c'], here: 'b', favs: ['b', 'a', 'gone'] })).toEqual(['b', 'a']);
    expect(councilPicks(list, { last: ['a', 'b', 'c', 'a'] })).toHaveLength(3);
  });
});

it('the merging model gets the question and every answer by its name', () => {
  const [sys, user] = judgeMessages('Why?', [{ name: 'A "x">', text: ' one ' }, { name: 'B', text: 'two' }], 'User: hi');
  expect(sys.content).toContain('Where they disagree');
  expect(user.content).toBe('<earlier_in_the_chat>\nUser: hi\n</earlier_in_the_chat>\n\n<question>\nWhy?\n</question>\n\n<answer model="A x">\none\n</answer>\n\n<answer model="B">\ntwo\n</answer>');
  expect(judgeMessages('Why?', [], '')[1].content).not.toContain('earlier');
  expect(beforeIt([{ role: 'user', content: 'x'.repeat(5000) }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'no', hidden: true }])).toBe(`User: ${'x'.repeat(750)}\nAssistant: ok`);
});

describe('the cost', () => {
  it('each reads the chat, one reads the answers', () => {
    const c = councilCost(models, ['a', 'b'], 'a', 10000);
    expect(c).toMatchObject({ requests: 3, tokens: 22200, local: false });
    expect(c.usd).toBeCloseTo((10000 + 700 * 2 + 2200 + 700 * 2) / 1e6);
    expect(costWords(c)).toBe('3 requests, about 22200 tokens read, plus what is written: roughly $0.01 at list prices');
  });
  it('says when a price is not known, when it is free, and when it all stays on the phone', () => {
    expect(costWords(councilCost(models, ['a', 'c'], 'a', 10))).toContain('not known');
    expect(costWords(councilCost(models, ['b', 'b'], 'b', 10))).toContain('free of charge');
    expect(costWords(councilCost([], ['local:x', 'local:y'], 'local:x', 10))).toContain('on this phone');
    expect(costWords(councilCost(models, ['a', 'b'], 'b', 1))).toContain('$0.001');
  });
});

it('a stopped or failed answer is not merged; a version keeps its own council', () => {
  const council = { answers: [{ text: 'x' }, { text: '', cut: true }, { text: 'half', error: 'broke' }] };
  expect(answered(council)).toHaveLength(1);
  expect(altSnapshot({ content: 'm', council }).council).toBe(council);
});
it('its tokens are put down to it, and to the chat', () => {
  expect(chatIdOf('abc-council')).toBe('abc');
  expect(sourceName(sourceOf('', 'abc-council', 'helper'))).toBe('Council (/council)');
});
