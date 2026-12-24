// Decision 650: a server that sends its token counts as text ("1000") must still be counted as numbers.
import { describe, it, expect } from 'vitest';
import { learnCandidates } from '../../src/memory.js';
import { hideOwnKeys, setOwnKeys } from '../../src/ownkeys.js';
import { tokensOf, addTokens } from '../../src/usage.js';

describe('usage numbers sent as text', () => {
  it('adds them up as numbers', () => {
    const x = tokensOf({ prompt_tokens: '1000', completion_tokens: '5' });
    const sum = addTokens(addTokens({}, x), x);
    expect(sum.in).toBe(2000);
    expect(sum.out).toBe(10);
  });
});

describe('a chat on a model of this phone', () => {
  const models = [{ id: 'deepseek-v4.1-flash', name: 'x' }];
  it('does its background jobs itself, unless a model is picked for them', () => {
    expect(learnCandidates(models, 'auto', 'local:gemma')).toEqual(['local:gemma']);
    expect(learnCandidates(models, 'deepseek-v4.1-flash', 'local:gemma')).toEqual(['deepseek-v4.1-flash']);
    expect(learnCandidates(models, 'auto', 'local:gemma', { anywhere: true })[0]).toBe('deepseek-v4.1-flash');
    expect(learnCandidates(models, 'auto', 'glm-5.3')[0]).toBe('deepseek-v4.1-flash');
  });
});

describe('your own keys in a server\u2019s error', () => {
  it('are not shown; short ones and headers are left alone', () => {
    setOwnKeys({ apiKey: 'abcdefgh1234', elevenKey: 'short', providers: { p: 'proxykey-9f8e' }, mcpHeaders: { m: 'Accept: text/plain' } });
    expect(hideOwnKeys('Received proxykey-9f8e and abcdefgh1234, short, Accept: text/plain')).toBe('Received [your key] and [your key], short, Accept: text/plain');
    setOwnKeys({});
    expect(hideOwnKeys('abcdefgh1234')).toBe('abcdefgh1234');
  });
});
