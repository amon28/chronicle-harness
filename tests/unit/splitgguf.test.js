import { afterEach, describe, expect, it } from 'vitest';
import { GB, allTextModels, customFromHf, fileName, ggufFiles, setCustomModels, suggestedFile, urlOf, whyNot } from '../../src/ondevice.js';

// decision 612: a GGUF cut into parts is one model
const sha = (c) => c.repeat(64);
const part = (name, i, n, c, size) => ({ rfilename: `${name}-0000${i}-of-0000${n}.gguf`, lfs: { sha256: sha(c), size } });
const repo = (siblings) => async () => ({ ok: true, json: async () => ({ sha: 'b'.repeat(40), gguf: { architecture: 'llama' }, siblings }) });
const phone = { totalMem: 15 * GB, abi: 'arm64-v8a', freeBytes: 100 * GB };

describe('a GGUF in parts', () => {
  afterEach(() => setCustomModels([]));
  it('is one entry with the size of all its parts, and left out when a part is missing', async () => {
    const info = await ggufFiles('a/Big-GGUF', repo([
      part('Q4_K_M/big-Q4_K_M', 2, 3, '2', 3e9),
      part('Q4_K_M/big-Q4_K_M', 1, 3, '1', 1e6),
      part('Q4_K_M/big-Q4_K_M', 3, 3, '3', 2e9),
      part('big-Q8_0', 1, 2, '4', 5e9), // its second part is not there
      { rfilename: 'big-Q2_K.gguf', lfs: { sha256: sha('5'), size: 2e9 } },
    ]));
    expect(info.files.map((f) => [f.path, f.size, f.quant, f.parts?.length])).toEqual([
      ['big-Q2_K.gguf', 2e9, 'Q2_K', undefined],
      ['Q4_K_M/big-Q4_K_M-00001-of-00003.gguf', 5001000000, 'Q4_K_M', 3],
    ]);
    expect(suggestedFile(info.files, phone, info).parts).toHaveLength(3);
  });
  it('is a folder on the phone, each part checked by its own SHA-256', async () => {
    const info = await ggufFiles('a/Big-GGUF', repo([part('x/big-Q4_K_M', 1, 2, '1', 1e9), part('x/big-Q4_K_M', 2, 2, '2', 2e9)]));
    const m = customFromHf(info, info.files[0]);
    expect(m).toMatchObject({ id: 'hf-333333333333', name: 'big-Q4_K_M', size: 3e9, engine: 'llama' });
    expect(fileName(m)).toBe('hf-333333333333');
    expect(m.files.map((f) => [f.local, f.size, f.sha256])).toEqual([
      ['hf-333333333333-00001-of-00002.gguf', 1e9, sha('1')],
      ['hf-333333333333-00002-of-00002.gguf', 2e9, sha('2')],
    ]);
    expect(urlOf(m.files[1])).toContain(`/a/Big-GGUF/resolve/${'b'.repeat(40)}/x/big-Q4_K_M-00002-of-00002.gguf`);
    // from settings (a backup, a sync): made again from the parts, whatever else it says
    setCustomModels([{ ...m, size: 5, file: '../x', files: [] }]);
    expect(allTextModels().find((x) => x.id === m.id)).toMatchObject({ size: 3e9, file: m.id, files: m.files });
    for (const bad of [{ parts: [m.parts[0]] }, { parts: [m.parts[1], m.parts[0]] }, { parts: [m.parts[0], { ...m.parts[1], sha256: sha('9') }] }, { parts: [m.parts[0], { ...m.parts[1], path: '../y-00002-of-00002.gguf' }] }, { parts: undefined }]) {
      setCustomModels([{ ...m, ...bad }]);
      expect(allTextModels().some((x) => x.custom)).toBe(false);
    }
  });
  it('two sizes whose first parts are the same file are still two models', () => {
    const info = { repo: 'a/Big-GGUF', commit: 'b'.repeat(40) };
    const f = (c) => ({ path: `m${c}-00001-of-00002.gguf`, size: 2, sha256: sha('1'), quant: '', parts: [{ path: `m${c}-00001-of-00002.gguf`, size: 1, sha256: sha('1') }, { path: `m${c}-00002-of-00002.gguf`, size: 1, sha256: sha(c) }] });
    expect(customFromHf(info, f('a')).id).not.toBe(customFromHf(info, f('c')).id);
  });
  it('the free space asked for is what is still to come', () => {
    const m = { id: 'x', engine: 'llama', size: 6e9, minRam: 8 };
    const low = { ...phone, freeBytes: 3e9 };
    expect(whyNot(m, low)).toMatch(/needs 5\.6 GB free/);
    expect(whyNot(m, low, 4e9)).toBe('');
    expect(whyNot(m, { ...low, freeBytes: 1e9 }, 4e9)).toMatch(/needs 1\.9 GB more free/);
  });
});
