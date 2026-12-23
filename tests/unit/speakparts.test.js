import { beforeEach, describe, expect, it, vi } from 'vitest';

// decision 613: a reply in several voices, one part after the other
const said = [];
let done = null;
globalThis.__ocmSpeech = {
  addListener: (name, fn) => name === 'speechDone' && (done = fn),
  speak: async (o) => void said.push(o),
  stop: async () => {},
};
const asked = [];
globalThis.Audio = class {
  pause() {}
  play() {
    setTimeout(() => this.onended?.());
    return Promise.resolve();
  }
};
URL.createObjectURL = () => 'blob:x';
URL.revokeObjectURL = () => {};
const { setVoiceFallback, speakParts, stopSpeaking } = await import('../../src/speech.js');
const { setElevenConfig } = await import('../../src/elevenlabs.js');
const A = 'aaaaaaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbbbbbb';

beforeEach(() => {
  said.length = 0;
  asked.length = 0;
  setElevenConfig(() => ({ key: 'k', model: 'eleven_flash_v2_5' }));
});

describe('several voices', () => {
  it('the phone reads the parts in order, each in its voice, and ends once', async () => {
    const end = vi.fn();
    speakParts([{ text: 'One', voice: 'n', engine: null }, { text: 'Two', voice: 'x', engine: 'e' }], { rate: 1.2, onEnd: end });
    expect(said.map((s) => [s.text, s.voice, s.engine, s.rate])).toEqual([['One', 'n', undefined, 1.2]]);
    done({ id: said[0].id, how: 'done' });
    expect(said.map((s) => s.text)).toEqual(['One', 'Two']);
    expect(said[1].engine).toBe('e');
    expect(end).not.toHaveBeenCalled();
    done({ id: said[1].id, how: 'done' });
    expect(end.mock.calls).toEqual([['done']]);
  });
  it('Stop ends all of it', () => {
    const end = vi.fn();
    speakParts([{ text: 'One' }, { text: 'Two' }], { onEnd: end });
    stopSpeaking();
    expect(end.mock.calls).toEqual([['stopped']]);
    expect(said.map((s) => s.text)).toEqual(['One']);
  });
  it('ElevenLabs is asked for each part once, for its own words', async () => {
    globalThis.fetch = vi.fn(async (url, o) => {
      asked.push([url.match(/speech\/(\w+)/)[1], JSON.parse(o.body).text]);
      return new Response(new Uint8Array([1]), { status: 200 });
    });
    await new Promise((res) => speakParts([{ text: 'Night fell.', voice: A, engine: 'elevenlabs' }, { text: 'Hello', voice: B, engine: 'elevenlabs' }, { text: 'She left.', voice: A, engine: 'elevenlabs' }], { onEnd: res }));
    expect(asked.sort()).toEqual([[A, 'Night fell.'], [A, 'She left.'], [B, 'Hello']]);
  });
  it('without credits the phone reads the rest, said once', async () => {
    const told = vi.fn();
    setVoiceFallback(told);
    globalThis.fetch = vi.fn(async () => new Response('{"detail":{"code":"insufficient_credits"}}', { status: 402 }));
    const end = vi.fn();
    speakParts([{ text: 'One more', voice: A, engine: 'elevenlabs' }, { text: 'Two more', voice: B, engine: 'elevenlabs' }], { onEnd: end });
    await vi.waitFor(() => expect(said).toHaveLength(1));
    done({ id: said[0].id, how: 'done' });
    await vi.waitFor(() => expect(said).toHaveLength(2));
    done({ id: said[1].id, how: 'done' });
    expect(said.map((s) => [s.text, s.voice])).toEqual([['One more', undefined], ['Two more', undefined]]);
    expect(told).toHaveBeenCalledTimes(1);
    expect(end.mock.calls).toEqual([['done']]);
  });
});
