import { describe, expect, it } from 'vitest';
import { cleanTalk, hearError, langOfPhone, speechCode, TALK_LANGS, talkLang, talkMessages, talkPage, voiceFor } from '../../src/interpreter.js';
import { TRANSLATE_TO } from '../../src/asr.js';

describe('the talk translator (decision 619)', () => {
  it('offers every language the other translations offer, each with words of its own on the button', () => {
    expect(TRANSLATE_TO.filter((n) => !TALK_LANGS.some((l) => l.name === n))).toEqual([]);
    expect(new Set(TALK_LANGS.map((l) => l.code)).size).toBe(TALK_LANGS.length);
    for (const l of TALK_LANGS) expect([l.own, l.say, l.hear].every(Boolean), l.name).toBe(true);
  });
  it("takes your language from the phone's, and hears it in the phone's own region", () => {
    expect(['es-MX', 'pt-PT', 'zh-Hant-HK', 'zh-CN', 'in-ID', 'tl', 'xx'].map(langOfPhone)).toEqual(['Spanish', 'Portuguese', 'Chinese (Traditional)', 'Chinese (Simplified)', 'Indonesian', 'Filipino', 'English']);
    expect(speechCode(talkLang('Spanish'), 'es-MX')).toBe('es-MX');
    expect(speechCode(talkLang('Spanish'), 'en-GB')).toBe('es-ES');
    expect(speechCode(talkLang('Chinese (Simplified)'), 'zh-TW')).toBe('zh-CN');
    expect(speechCode(talkLang('English'), 'en')).toBe('en-US');
  });
  it('picks a voice that reads the language: yours if it does, then one without the network, then the region', () => {
    const v = [
      { name: 'en-net', lang: 'en-US', network: true, quality: 500 },
      { name: 'en-gb', lang: 'en-GB', network: false, quality: 300 },
      { name: 'en-us', lang: 'en-US', network: false, quality: 300 },
      { name: 'he', lang: 'iw-IL' },
      { name: 'tw', lang: 'zh-TW' },
    ];
    expect(voiceFor(v, talkLang('English')).name).toBe('en-us');
    expect(voiceFor(v, talkLang('English'), { phone: 'en-GB' }).name).toBe('en-gb');
    expect(voiceFor(v, talkLang('English'), { prefer: 'en-net' }).name).toBe('en-net');
    expect(voiceFor(v, talkLang('Hebrew')).name).toBe('he');
    expect(voiceFor(v, talkLang('Chinese (Simplified)'))).toBeNull(); // not read out in the other one
    expect(voiceFor(v, talkLang('Thai'))).toBeNull();
    expect(voiceFor(null, talkLang('Thai'))).toBeNull();
  });
  it('knows a busy recogniser from a language it cannot do without the network', () => {
    expect(hearError('Voice input failed (error 13)', true)).toBe('pack');
    expect(hearError('Voice input failed (error 2)', true)).toBe('pack');
    expect(hearError('Voice input failed (error 2)', false)).toBe('no');
    expect(hearError('Voice input failed (error 13)', false)).toBe('no');
    expect(hearError('Voice input failed (error 8)', true)).toBe('again');
    expect(hearError('Microphone not allowed', true)).toBe('no');
  });
  it('asks for the words only, with what was said before', () => {
    const m = talkMessages('where is the station', 'English', 'Spanish', [{ from: 'Spanish', text: 'Hola', out: 'Hello' }]);
    expect(m[0].content).toContain('one in English, the other in Spanish');
    expect(m[0].content).toContain('Spanish: Hola\n→ Hello');
    expect(m[1]).toEqual({ role: 'user', content: 'where is the station' });
    expect(cleanTalk('<think>hm</think>→ "¿Dónde está la estación?"', 'where')).toBe('"¿Dónde está la estación?"');
    expect(cleanTalk('“Hola”', 'hi')).toBe('Hola');
  });
  it('writes the talk down for a chat, without what was never translated', () => {
    const t = [{ side: 'mine', text: 'Hi', out: 'Hola' }, { side: 'theirs', text: 'Adiós', out: '' }, { side: 'theirs', text: '¿Qué tal?', out: 'How are\nyou?' }];
    expect(talkPage(t, 'English', 'Spanish')).toBe('**Me** (English): Hi\n> Spanish: Hola\n\n**The other person** (Spanish): ¿Qué tal?\n> English: How are\n> you?');
  });
});
