// Decision 387: test_roleplay_reply – the assistant tries a roleplay reply with a character and a preset (never saved)
// and reads its length and what in the prompt and settings shapes it.
import { describe, it, expect } from 'vitest';
import { runCreatorTool, creatorDefs, rpTestReport } from '../../src/creatortools.js';
import { ON_DEMAND } from '../../src/deferred.js';
import { isWriteCall } from '../../src/planmode.js';

const people = [
  { id: 'p_mira', name: 'Mira', character: true },
  { id: 'p_mira2', name: 'Mira Vale', character: true },
  { id: 'p_coder', name: 'Coder', character: false },
];
const result = (over = {}) => ({
  character: 'Mira',
  preset: 'Tight',
  model: 'glm-5.3',
  effort: '',
  samplers: { max_tokens: 300, temperature: 0.9 },
  maxFrom: 'the preset "Tight"',
  trims: { rpTrim: false, rpNoEmoji: false, rpFixMarks: true },
  card: { greetingWords: 180, altGreetingWords: [220, 90], exampleReplyWords: [150], descriptionWords: 400 },
  fields: { rpMain: 12, rpPhi: 7, rpNote: 0, rpPrefill: 0 },
  lengthSays: [{ where: 'preset instructions after the chat (rpPhi)', line: 'Write 3–4 detailed paragraphs.' }],
  prompt: { parts: 4, chars: 4000, systemChars: 3000, messages: [{ role: 'system', content: 'You are Mira.' }, { role: 'user', content: 'Hi' }] },
  runs: [{ shown: 'Para one.\n\nPara two.', text: 'Para one.\n\nPara two.', words: 4, rawWords: 4, chars: 20, paragraphs: 2, finish: 'stop', ms: 1200, thought: 0, usage: { completion_tokens: 9 } }],
  ...over,
});
const host = (calls, r = result()) => ({
  creator: {
    find: (q) => {
      const hits = people.filter((p) => p.name.toLowerCase().includes(String(q).toLowerCase()) || p.id === q);
      const exact = hits.find((p) => p.name.toLowerCase() === String(q).toLowerCase());
      if (exact || hits.length === 1) return { id: (exact || hits[0]).id, name: (exact || hits[0]).name, character: (exact || hits[0]).character };
      return hits.length ? { ambiguous: hits.map((p) => p.name) } : null;
    },
    list: () => people.map((p) => ({ ...p, kind: p.character ? 'character' : 'persona' })),
  },
  presets: { settings: () => ({ rpPresets: [{ id: 'rpp_t', name: 'Tight' }, { id: 'rpp_v', name: 'Vivid' }], rpPresetId: 'rpp_v' }) },
  rpTest: async (opts) => {
    calls.push(opts);
    return r;
  },
});

describe('test_roleplay_reply', () => {
  it('is a creator tool, loaded on demand, and does not count as a change in plan mode', () => {
    const d = creatorDefs().find((x) => x.function.name === 'test_roleplay_reply');
    expect(d.function.parameters.required).toEqual(['character']);
    expect(d.function.description).toMatch(/Nothing is saved/);
    expect(ON_DEMAND.has('test_roleplay_reply')).toBe(true);
    expect(isWriteCall('test_roleplay_reply', { character: 'Mira' })).toBe(false);
  });
  it('finds the character and the preset: a name, "Standard", or none for the default', async () => {
    const calls = [];
    await runCreatorTool('test_roleplay_reply', { character: 'Mira', preset: 'tight', message: 'Hello', runs: 2 }, host(calls));
    await runCreatorTool('test_roleplay_reply', { character: 'p_mira', preset: 'Standard' }, host(calls));
    await runCreatorTool('test_roleplay_reply', { character: 'Mira' }, host(calls));
    expect(calls[0]).toMatchObject({ characterId: 'p_mira', presetId: 'rpp_t', message: 'Hello', runs: 2 });
    expect(calls[1].presetId).toBe('');
    expect(calls[2].presetId).toBeUndefined();
  });
  it('passes earlier turns, and a model to try instead', async () => {
    const calls = [];
    await runCreatorTool('test_roleplay_reply', { character: 'Mira', history: [{ role: 'char', text: 'Hi.' }, { role: 'user', text: 'Yo' }, { role: 'user', text: '  ' }], model: 'kimi-k2' }, host(calls));
    expect(calls[0].history).toEqual([{ role: 'char', text: 'Hi.' }, { role: 'user', text: 'Yo' }]);
    expect(calls[0].modelId).toBe('kimi-k2');
  });
  it('an unknown or ambiguous character or preset says what exists', async () => {
    const calls = [];
    await expect(runCreatorTool('test_roleplay_reply', { character: 'Nobody' }, host(calls))).rejects.toThrow(/No persona called "Nobody".*Mira \(p_mira\)/);
    await expect(runCreatorTool('test_roleplay_reply', { character: 'Mi' }, host(calls))).rejects.toThrow(/matches several: Mira, Mira Vale/);
    await expect(runCreatorTool('test_roleplay_reply', { character: 'Mira', preset: 'Noir' }, host(calls))).rejects.toThrow(/No preset “Noir”/);
    expect(calls).toEqual([]);
  });
  it('without the engine (a helper, Claude Code without the app) it says it is not available', async () => {
    const r = await runCreatorTool('test_roleplay_reply', { character: 'Mira' }, { creator: host([]).creator });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/not available here/);
  });
});

describe('the report', () => {
  it('gives the settings in effect, the card lengths, the lines about length, and the reply with its numbers', () => {
    const t = rpTestReport(result());
    expect(t).toMatch(/^Test of Mira with the preset "Tight" – model glm-5\.3\. Nothing was saved\./);
    expect(t).toContain('Samplers sent: max_tokens 300, temperature 0.9. Max reply length (max_tokens) from the preset "Tight".');
    expect(t).toContain('Card: greeting 180 words, other greetings 220/90 words; example replies 150 words; description 400 words.');
    expect(t).toContain('- preset instructions after the chat (rpPhi): “Write 3–4 detailed paragraphs.”');
    expect(t).toContain('--- Reply 1: 4 words, 2 paragraphs, 20 characters, 9 tokens, 1.2 s');
    expect(t).toContain('Para one.\n\nPara two.');
    expect(t).not.toMatch(/CUT OFF/);
    expect(t).not.toContain('=== The prompt sent ===');
  });
  it('a reply cut at the max length says so, and that a lower limit only cuts', () => {
    const t = rpTestReport(result({ runs: [{ ...result().runs[0], finish: 'length', maxTokens: 300 }] }));
    expect(t).toMatch(/CUT OFF at the max length \(max_tokens 300\).*only cuts replies; to make them shorter, say so in the prompts/);
  });
  it('several replies: their lengths side by side; a failed one says why', () => {
    const a = result().runs[0];
    const t = rpTestReport(result({ runs: [a, { ...a, words: 310 }, { text: '', shown: '', error: 'HTTP 429', ms: 100 }] }));
    expect(t).toContain('--- Reply 3 of 3: FAILED (HTTP 429)');
    expect(t).toContain('Lengths: 4, 310 words.');
  });
  it('what the clean-up removed is said; nothing about length is said too; the prompt on request', () => {
    const a = { ...result().runs[0], rawWords: 9 };
    const t = rpTestReport(result({ lengthSays: [], runs: [a] }), true);
    expect(t).toContain('(The model wrote 9 words; the clean-up left 4.)');
    expect(t).toContain('Nothing in the preset or the card says how long a reply should be.');
    expect(t).toContain('=== The prompt sent ===\n[system]\nYou are Mira.\n\n[user]\nHi');
  });
  it('a very long reply is cut in the report, saying how much more there was', () => {
    const long = 'x'.repeat(7000);
    const t = rpTestReport(result({ runs: [{ ...result().runs[0], shown: long }] }));
    expect(t).toContain('… [1000 more characters]');
  });
});
