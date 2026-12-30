import { beforeEach, describe, expect, it, vi } from 'vitest';
// On the phone the app's own HTTP client sends the requests (decision 665): what it is given for a form with files.
const h = vi.hoisted(() => ({ asked: [], answer: null }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true }, CapacitorHttp: { request: async (o) => (h.asked.push(o), h.answer) }, registerPlugin: () => null }));
const { elevenAsk, elevenFile, setElevenConfig } = await import('../../src/elevenlabs.js');
const { changeVoice, deleteVoice } = await import('../../src/elevenstudio.js');

describe('ElevenLabs from the phone (decision 665)', () => {
  beforeEach(() => {
    h.asked = [];
    setElevenConfig(() => ({ key: 'sk_test', model: '' }));
  });
  it('a recording goes as a form', async () => {
    h.answer = { status: 200, data: btoa('ID3!') };
    const bytes = Uint8Array.from({ length: 70000 }, (_, i) => i % 256);
    const out = await changeVoice({ name: 'Meine Stimme "1".wav', type: 'audio/wav', bytes }, 'v1', { clean: true });
    expect(String.fromCharCode(...out)).toBe('ID3!');
    const [o] = h.asked;
    expect([o.method, o.url, o.dataType, o.responseType, o.headers['Content-Type']]).toEqual(['POST', 'https://api.elevenlabs.io/v1/voice-changer/v1', 'formData', 'blob', 'multipart/form-data']);
    expect(o.data.every((f) => typeof f.value === 'string' && f.type)).toBe(true); // the client reads each as text
    expect(o.data[0]).toMatchObject({ key: 'audio', type: 'base64File', fileName: 'Meine_Stimme_1_.wav', contentType: 'audio/wav' });
    expect(Buffer.from(o.data[0].value, 'base64').equals(Buffer.from(bytes))).toBe(true);
    expect(o.data.slice(1)).toEqual([{ key: 'model_id', value: 'eleven_voice_changer_v2', type: 'string' }, { key: 'remove_background_noise', value: 'true', type: 'string' }]);
  });
  it('an error that comes back as a file is read', async () => {
    h.answer = { status: 400, data: btoa('{"detail":{"message":"the sound is too short"}}') };
    await expect(elevenAsk('/v1/music', { json: {}, bytes: true })).rejects.toThrow('ElevenLabs: the sound is too short');
    h.answer = { status: 200, data: '{"status":"ok"}' };
    await deleteVoice('a/b');
    expect([h.asked.at(-1).method, h.asked.at(-1).url, 'data' in h.asked.at(-1)]).toEqual(['DELETE', 'https://api.elevenlabs.io/v1/voices/a%2Fb', false]);
  });
  it('a finished dub is fetched without the key, over https only', async () => {
    h.answer = { status: 200, data: btoa('fLaC') };
    expect(await elevenFile('https://files.example/x')).toHaveLength(4);
    expect(h.asked[0].headers).toBeUndefined();
    await expect(elevenFile('http://files.example/x')).rejects.toThrow('no address');
  });
});
