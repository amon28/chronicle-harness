import { describe, expect, it } from 'vitest';
import { localParts, withLocalFigures } from '../../src/localfigures.js';

// decision 353: an on-device model's reply shows the engine's own figures, as a server's reply shows its usage
describe('the line under an on-device reply', () => {
  it("takes llama.cpp's figures: tokens in and out, speeds, the wait, the guesses, where", () => {
    const u = withLocalFigures({}, { backend: 'gpu (QUALCOMM Adreno(TM) 830)', tokens: 225, decodeTps: 22.5, prefillTps: 176.4, ttft: 0.42, prompt: 1210, drafted: 90, accepted: 47 });
    expect(u.usage).toEqual({ prompt_tokens: 1210, completion_tokens: 225 });
    expect(localParts(u.local)).toEqual(['22.5 tok/s', 'read 176 tok/s', '0.4 s to first', '47 of 90 guesses', 'GPU']);
  });
  it("takes LiteRT-LM's fewer figures", () => {
    const u = withLocalFigures(undefined, { backend: 'cpu', tokens: 40, decodeTps: 8, prefillTps: 0, ttft: 1.25 });
    expect(u.usage).toEqual({ completion_tokens: 40 });
    expect(localParts(u.local)).toEqual(['8.0 tok/s', '1.3 s to first', 'CPU']);
  });
  it('adds up tool rounds: tokens, writing time, guesses; the first wait stays', () => {
    let u = withLocalFigures({}, { backend: 'cpu', tokens: 100, decodeTps: 10, ttft: 2, prompt: 500, drafted: 10, accepted: 5 });
    u = withLocalFigures(u, { backend: 'cpu', tokens: 100, decodeTps: 20, ttft: 0.5, prompt: 700, drafted: 10, accepted: 9 });
    expect(u.usage).toEqual({ prompt_tokens: 1200, completion_tokens: 200 });
    // 200 tokens in 10 s + 5 s
    expect(localParts(u.local)).toEqual(['13.3 tok/s', '2.0 s to first', '14 of 20 guesses', 'CPU']);
  });
  it('a wait too short to show is left out (353 review)', () => {
    expect(localParts(withLocalFigures({}, { backend: 'cpu', tokens: 5, decodeTps: 50, ttft: 0.01 }).local)).toEqual(['50.0 tok/s', 'CPU']);
  });
  it("LiteRT-LM's prompt count is summed like llama.cpp's", () => {
    let u = withLocalFigures({}, { backend: 'gpu', tokens: 10, decodeTps: 20, prompt: 300 });
    u = withLocalFigures(u, { backend: 'gpu', tokens: 6, decodeTps: 20, prompt: 12 });
    expect(u.usage).toEqual({ prompt_tokens: 312, completion_tokens: 16 });
  });
  it('says nothing it does not know', () => {
    expect(localParts(withLocalFigures({}, { tokens: 3 }).local)).toEqual([]);
    expect(localParts(undefined)).toEqual([]);
  });
});
