import { describe, expect, it } from 'vitest';
import { elevenError, isElevenVoice, speechPieces } from '../../src/elevenlabs.js';
import { withoutSecrets } from '../../src/backup.js';

describe('ElevenLabs (decision 587)', () => {
  it('cuts long words at sentences and loses none', () => {
    const text = Array.from({ length: 300 }, (_, i) => `This is sentence number ${i}.`).join(' ');
    const p = speechPieces(text, 1000);
    expect(p.every((x) => x.length <= 1000 && x.endsWith('.'))).toBe(true);
    expect(p.join(' ')).toBe(text);
    expect(speechPieces('x'.repeat(2500), 1000).join('')).toHaveLength(2500);
    expect(speechPieces('  ')).toEqual([]);
  });
  it('says what went wrong', () => {
    expect(elevenError(401, '{"detail":{"status":"invalid_api_key","message":"Invalid API key"}}')).toBe('ElevenLabs did not accept the API key');
    expect(elevenError(401, '{"detail":{"status":"quota_exceeded","message":"x"}}')).toMatch(/credits are used up/);
    expect(elevenError(402, '{"detail":{"code":"insufficient_credits"}}')).toMatch(/credits are used up/);
    expect(elevenError(422, '{"detail":[{"msg":"bad model"}]}')).toBe('ElevenLabs: bad model');
    expect(elevenError(500, 'oops')).toBe('ElevenLabs: error 500');
  });
  it('knows its own voices from the phone’s', () => {
    expect(isElevenVoice('21m00Tcm4TlvDq8ikWAM')).toBe(true);
    expect(isElevenVoice('en-us-x-iol-local')).toBe(false);
    expect(isElevenVoice('Google UK English Female')).toBe(false);
  });
  it('the key is never in a backup made without keys', () => expect(withoutSecrets({ elevenKey: 'sk_x' }).elevenKey).toBeUndefined());
});
