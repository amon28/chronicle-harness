import { describe, expect, it } from 'vitest';
import { chatPics, hasWords, historyShown, seedsIn } from '../../src/picfind.js';
import { picTags } from '../../src/rppics.js';

const TAG = '![Mara at the pier](imagine: a woman with red hair, harbour)';
const key = picTags(TAG)[0].key;
const messages = [
  { role: 'user', content: 'What bird is this?', at: 1, images: ['data:image/jpeg;base64,xx'] },
  { role: 'assistant', content: `Look.\n${TAG}`, at: 2, pics: { [key]: { url: 'ocmpic:a.png', seed: 11, at: 5, who: ['Mara'] }, gone: { url: 'ocmpic:b.png', seed: 12 } } },
  { role: 'assistant', content: 'Here', at: 3, rounds: [{ calls: [{ name: 'make_image', arguments: '{"prompt":"a café in Zürich at night, long"}', display: { shown: [{ url: 'ocmpic:c.png', name: 'image-77.png' }], caption: 'a café · seed 77' } }, { name: 'show_image', arguments: 'broken', display: { shown: [{ url: 'ocmpic:d.png', name: 'chart.png', path: 'output/chart.png' }] } }, { name: 'read_file' }] }] },
  { role: 'assistant', content: '🎨 *a boat*', at: 4, shownImages: [{ shown: [{ url: 'ocmpic:e.png', name: 'x' }], caption: '512×512' }], imagined: { prompt: 'a boat' } },
  null,
];

describe('find my pictures (decision 619)', () => {
  it('finds every picture of a chat, with the words that go with it', () => {
    const p = chatPics({ title: 'Trip' }, messages, (m) => (m.role === 'user' ? 'you' : 'Mara'));
    expect(p.map((x) => [x.url.slice(-5), x.from, x.index])).toEqual([['64,xx', 'sent', 0], ['a.png', 'made', 1], ['b.png', 'made', 1], ['c.png', 'made', 2], ['d.png', 'shown', 2], ['e.png', 'made', 3]]);
    const find = (q) => p.filter((x) => hasWords(x.find, q)).map((x) => x.url.slice(-5));
    expect(find('zurich cafe')).toEqual(['c.png']);
    expect(find('hair pier')).toEqual(['a.png']);
    expect(find('chart')).toEqual(['d.png']);
    expect(find('bird')).toEqual(['64,xx']);
    expect(find('trip boat')).toEqual(['e.png']);
    expect(find('nothing')).toEqual([]);
    expect(find(' ')).toHaveLength(6);
    expect(p[1].at).toBe(5);
  });
  it("leaves a locked chat's pictures out of the history, also those from before a picture knew its chat", () => {
    const seeds = seedsIn([...messages, { role: 'assistant', content: 'b', alts: [{ content: 'c', shownImages: [{ shown: [{ url: 'u', name: 'image-99.png' }] }] }] }]);
    expect([...seeds].sort((a, b) => a - b)).toEqual([11, 12, 77, 99]);
    const records = [{ id: 1, chat: 'L', params: {} }, { id: 2, chat: 'O', params: { seed: 11 } }, { id: 3, params: { seed: 11 } }, { id: 4, params: { seed: 5 } }, { id: 5, params: {} }, { id: 6, chat: 'gone', params: {} }];
    expect(historyShown(records, [{ id: 'L', locked: true }, { id: 'O' }], seeds).map((r) => r.id)).toEqual([2, 4, 5, 6]);
  });
});
