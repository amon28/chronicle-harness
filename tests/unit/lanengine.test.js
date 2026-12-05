import { describe, expect, it } from 'vitest';
import { cleanLanRequest, lanUseNow, offerOf, showCode, typedCode } from '../../src/lanengine.js';

describe('another phone\'s engine (decision 322)', () => {
  it('the code is shown in groups and read back however it was typed', () => {
    expect(showCode('ABCDEFGHJK')).toBe('ABCD-EFGH-JK');
    expect(typedCode(' abcd-efgh jk ')).toBe('ABCDEFGHJK');
  });
  it('a request is taken only for a model offered, with a prompt, and every value checked', () => {
    const offered = ['sd-a'];
    expect(cleanLanRequest(null, offered).ok).toBe(false);
    expect(cleanLanRequest({ prompt: 'x', modelId: 'sd-b' }, offered)).toEqual({ ok: false, why: 'that model is not offered by this phone' });
    expect(cleanLanRequest({ prompt: '  ', modelId: 'sd-a' }, offered)).toEqual({ ok: false, why: 'no prompt' });
    expect(cleanLanRequest({ prompt: 'x'.repeat(4001), modelId: 'sd-a' }, offered).ok).toBe(false);
    const r = cleanLanRequest({ prompt: ' a boat ', negative: 'blur', modelId: 'sd-a', steps: 12.4, cfg: 7.5, sampler: 'euler_a', seed: 5, shape: 'portrait', size: 512, start: { canvas: 1 }, references: ['x'], convId: 'c1', image: 'AAAA' }, offered);
    expect(r).toEqual({ ok: true, ask: { prompt: 'a boat', negative: 'blur', modelId: 'sd-a', steps: 12, cfg: 7.5, sampler: 'euler_a', seed: 5, shape: 'portrait', size: 512 } });
  });
  it('values out of range are left out, and the model\'s own are used', () => {
    const r = cleanLanRequest({ prompt: 'x', modelId: 'sd-a', steps: 500, cfg: -1, sampler: 'x; rm', seed: -3, shape: 'weird', size: 99999 }, ['sd-a']);
    expect(r.ask).toEqual({ prompt: 'x', negative: '', modelId: 'sd-a' });
    expect(cleanLanRequest({ prompt: 'x', modelId: 'sd-a', shape: 'custom', width: 640 }, ['sd-a']).ask.shape).toBeUndefined();
    expect(cleanLanRequest({ prompt: 'x', modelId: 'sd-a', shape: 'custom', width: 640, height: 832 }, ['sd-a']).ask).toMatchObject({ shape: 'custom', width: 640, height: 832 });
  });
  it('what is offered is the id and name alone', () => {
    expect(offerOf([{ id: 'a', name: 'A', repo: 'x', sha256: 'y' }])).toEqual([{ id: 'a', name: 'A' }]);
  });
  it('the paired phone is used on the Wi-Fi it was paired on only, at a private address', () => {
    const net = { ssid: 'Home', gateway: '192.168.1.1', subnet: '192.168.1.0/24', dns: '192.168.1.1' };
    expect(lanUseNow({ host: '192.168.1.40', net }, net)).toEqual({ ok: true });
    expect(lanUseNow({ host: '192.168.1.40', net }, { ...net, gateway: '10.0.0.1', subnet: '10.0.0.0/24' })).toEqual({ ok: false, why: 'other-network' });
    expect(lanUseNow({ host: '8.8.8.8', net }, net).ok).toBe(false);
    expect(lanUseNow(null, net).ok).toBe(false);
  });
});
