// Decision 604: Japanese, Chinese and Thai have no spaces between words. A sentence was one "word", so no fact in them
// ever fitted a conversation.
import { describe, it, expect, vi } from 'vitest';
import { relevance, selectMemories, tokenize } from '../../src/memory.js';

const facts = (...texts) => texts.map((text, i) => ({ id: 'm' + i, text, updatedAt: i }));

describe('memory matching without spaces between words', () => {
  it('Japanese: the words of a sentence, one character too, without the particles', () => {
    expect(tokenize('私は猫が好きです')).toEqual(['猫']);
    expect(tokenize('昨日iPhoneを買いました')).toEqual(expect.arrayContaining(['iphone', '昨日']));
  });
  it('a fact goes when it shares a word with the conversation, not only a particle', () => {
    const ja = facts('猫を二匹飼っている', 'ピアノを習っている', '東京に住んでいる');
    expect(relevance(ja, 'うちの猫が病気です').map(Boolean)).toEqual([true, false, false]);
    expect(relevance(ja, '来週東京で会議があります').map(Boolean)).toEqual([false, false, true]);
    const zh = facts('用户养了两只猫', '我住在上海', '他喜欢喝咖啡');
    expect(relevance(zh, '你在上海工作吗？').map(Boolean)).toEqual([false, true, false]);
    expect(relevance(zh, '我的猫生病了').map(Boolean)).toEqual([true, false, false]);
    const th = facts('อาศัยอยู่ที่กรุงเทพ', 'เลี้ยงแมวสองตัว');
    expect(relevance(th, 'พรุ่งนี้อากาศในกรุงเทพเป็นอย่างไร').map(Boolean)).toEqual([true, false]);
  });
  it('the fitting one is sent, however many others there are', () => {
    const list = facts('猫を二匹飼っている', ...Array.from({ length: 15 }, (_, i) => `趣味${'一二三四五六七八九十'[i % 10]}番の話`));
    expect(selectMemories(list, '猫の餌は何がいい？', 12, null, { relevantOnly: true, base: 3 }).map((m) => m.id)).toContain('m0');
  });
  it('languages with spaces are as before', () => {
    expect(tokenize('Alex feeds the cats and Kaffee über alles')).toEqual(['alex', 'feed', 'cat', 'kaffee', 'uber', 'alle']); // without its accents, on both sides (decision 716)
    expect(tokenize('go to it')).toEqual([]);
  });
  it('an old WebView without Intl.Segmenter: pairs of characters', async () => {
    const real = Intl.Segmenter;
    vi.resetModules();
    Intl.Segmenter = undefined;
    try {
      const m = await import('../../src/memory.js');
      expect(m.relevance(facts('東京に住んでいる', 'ピアノを習っている'), '来週東京で会議があります').map(Boolean)).toEqual([true, false]);
    } finally {
      Intl.Segmenter = real;
    }
  });
});
