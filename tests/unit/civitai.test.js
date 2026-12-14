// Decision 482: a LoRA looked up on Civitai by its file's SHA-256 – what of its answer is kept, and how.
import { describe, it, expect } from 'vitest';
import { baseModelNote, civitaiImageOk, civitaiLookupUrl, civitaiThumb, exampleLine, htmlText, loraBrief, lookupLora, parseCivitaiModel, parseCivitaiVersion, suggestedWeight } from '../../src/civitai.js';
import { loraWords } from '../../src/loras.js';

const SHA = 'df7c757437ef3696e76ee5cc18c063681478639132547b6292b0b4d773814ba5';
// the shape of Civitai's answer (GET /api/v1/model-versions/by-hash/<sha256>), as it came for a real LoRA
const ANSWER = {
  id: 297861,
  modelId: 264290,
  name: 'Abstract Painting',
  baseModel: 'Pony',
  trainedWords: ['abstractionism, brush stroke, traditional media, '],
  model: { name: 'Not Artists Styles for Pony Diffusion V6 XL', type: 'LORA', nsfw: false, poi: false },
  images: [
    { url: 'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/7c79113b/original=true/64739376.jpeg', nsfwLevel: 1, width: 768, height: 1152, type: 'image', meta: { prompt: 'score_9, 1girl, abstractionism', negativePrompt: 'lowres', steps: 25, cfgScale: 7, sampler: 'Euler a', seed: 123 } },
    { url: 'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/abc/original=true/2.mp4', nsfwLevel: 1, type: 'video' },
    { url: 'https://evil.example/x.jpeg', nsfwLevel: 1, type: 'image' },
    { url: 'https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/def/width=1024/3.jpeg', nsfwLevel: 8, type: 'image', meta: null },
  ],
};

// the model's page (GET /api/v1/models/<id>), as it came for the same LoRA
const PAGE = { id: 264290, name: 'Not Artists Styles', tags: ['anime', 'style', 'ponyxl'], description: '<p>Styles are trained on synthetic data and do not copy the styles of artists!</p><p>[M] Merged LoRAs</p><p>Recommended LoRA Strength (Weight): 0.8-1</p><p>Preview generated without using ADetailer &amp; Hires. fix</p><script>x()</script>' };

describe("a LoRA's model page on Civitai (decision 483)", () => {
  it('plain text of the description, the tags, the strength suggested', () => {
    expect(parseCivitaiModel(PAGE)).toEqual({ about: 'Styles are trained on synthetic data and do not copy the styles of artists! [M] Merged LoRAs Recommended LoRA Strength (Weight): 0.8-1 Preview generated without using ADetailer & Hires. fix', tags: ['anime', 'style', 'ponyxl'], weight: '0.8–1' });
    expect(htmlText('<b>a</b>&nbsp;&lt;b&gt; &#39;c&#39;')).toBe("a <b> 'c'");
  });
  it('the strength in the ways authors write it', () => {
    expect(suggestedWeight('Use weight 0.6')).toBe('0.6');
    expect(suggestedWeight('strength: 0.7 ~ 0.9 works best')).toBe('0.7–0.9');
    expect(suggestedWeight('Recommended weights 1 to 1.2')).toBe('1–1.2');
    expect(suggestedWeight('trained for 20 epochs')).toBe('');
    expect(suggestedWeight('weight 50')).toBe('');
  });
  it('the line a chat model gets: name, tags, strength, the start of the description quoted', () => {
    const b = loraBrief({ model: 'Anima Colorfix', tags: ['style', 'anime'], weight: '0.8–1', about: 'Fixes "washed out" colors. ' + 'x'.repeat(200) }, 'colorfix');
    expect(b).toMatch(/^Anima Colorfix; style, anime; strength 0.8–1 suggested; its page says: “Fixes 'washed out' colors\. x+…”$/);
    expect(loraBrief({ model: 'colorfix', tags: [] }, 'colorfix')).toBe('');
    expect(loraBrief(null)).toBe('');
  });
});

describe('a LoRA on Civitai', () => {
  it('the lookup address takes a SHA-256 only', () => {
    expect(civitaiLookupUrl(SHA.toUpperCase())).toBe(`https://civitai.com/api/v1/model-versions/by-hash/${SHA}`);
    expect(civitaiLookupUrl('DF7C757437')).toBe('');
    expect(civitaiLookupUrl('../../x')).toBe('');
  });
  it('keeps names, base model, the trigger words split, its page, and the pictures from Civitai only (no videos)', () => {
    const i = parseCivitaiVersion(ANSWER, 5);
    expect(i).toMatchObject({ versionId: 297861, modelId: 264290, model: 'Not Artists Styles for Pony Diffusion V6 XL', version: 'Abstract Painting', baseModel: 'Pony', type: 'LORA', at: 5 });
    expect(i.words).toEqual(['abstractionism', 'brush stroke', 'traditional media']);
    expect(i.url).toBe('https://civitai.com/models/264290?modelVersionId=297861');
    expect(i.images.map((x) => x.url.split('/').pop())).toEqual(['64739376.jpeg', '3.jpeg']);
    expect(i.images[0]).toMatchObject({ nsfw: 1, w: 768, h: 1152, prompt: 'score_9, 1girl, abstractionism', negative: 'lowres', steps: 25, cfg: 7, sampler: 'Euler a', seed: 123 });
    expect(i.images[1]).toMatchObject({ nsfw: 8, prompt: '' });
    expect(parseCivitaiVersion({ error: 'Model not found' })).toBeNull();
  });
  it('a small copy of a picture for the card, from Civitai only', () => {
    expect(civitaiThumb('https://image.civitai.com/a/b/original=true/1.jpeg')).toBe('https://image.civitai.com/a/b/width=450/1.jpeg');
    expect(civitaiThumb('https://image.civitai.com/a/b/width=1024/1.jpeg', 300)).toBe('https://image.civitai.com/a/b/width=300/1.jpeg');
    expect(civitaiThumb('http://image.civitai.com/a.jpeg')).toBe('');
    expect(civitaiImageOk('https://image.civitai.com.evil.example/x')).toBe(false);
  });
  it('says when it was made for another model than Anima', () => {
    expect(baseModelNote('Anima')).toBe('');
    expect(baseModelNote('')).toBe('');
    expect(baseModelNote('Pony')).toMatch(/Made for Pony, not Anima/);
    expect(baseModelNote('Other')).toMatch(/check its page/);
  });
  it('the settings line of an example', () => {
    expect(exampleLine({ steps: 25, cfg: 7, sampler: 'Euler a', seed: 0 })).toBe('25 steps · CFG 7 · Euler a · seed 0');
    expect(exampleLine({})).toBe('');
  });
  it('a lookup: found, not on Civitai, busy, and an answer that is not JSON', async () => {
    const asked = [];
    const got = await lookupLora(SHA, async (url) => (asked.push(url), url.includes(SHA) ? { status: 200, body: JSON.stringify(ANSWER) } : { status: 200, body: JSON.stringify(PAGE) }));
    expect(asked).toEqual([`https://civitai.com/api/v1/model-versions/by-hash/${SHA}`, 'https://civitai.com/api/v1/models/264290']);
    expect(got.info.model).toContain('Not Artists');
    // decision 483: the model page's tags, description and suggested strength
    expect(got.info).toMatchObject({ tags: ['anime', 'style', 'ponyxl'], weight: '0.8–1' });
    expect(got.info.about).toMatch(/^Styles are trained on synthetic data/);
    // the page failing leaves the version alone
    const alone = await lookupLora(SHA, async (url) => (url.includes(SHA) ? { status: 200, body: JSON.stringify(ANSWER) } : { status: 500, body: '' }));
    expect(alone.info.tags).toBeUndefined();
    expect(await lookupLora(SHA, async () => ({ status: 404, body: '{"error":"Model not found"}' }))).toEqual({ notFound: true });
    await expect(lookupLora(SHA, async () => ({ status: 429, body: '' }))).rejects.toThrow('busy');
    await expect(lookupLora(SHA, async () => ({ status: 200, body: '<html>' }))).rejects.toThrow('not its usual reply');
    await expect(lookupLora('nope', async () => ({}))).rejects.toThrow('No fingerprint');
  });
  it("the page's trigger words come before the file's; your own typed ones before both", () => {
    const entry = { triggers: ['fromfile'], civWords: ['fromcivitai'] };
    expect(loraWords(entry, null)).toMatchObject({ triggers: ['fromcivitai'], civitai: true, typed: false });
    expect(loraWords(entry, ['mine'])).toMatchObject({ triggers: ['mine'], civitai: false, typed: true });
    expect(loraWords({ triggers: ['fromfile'] }, null)).toMatchObject({ triggers: ['fromfile'], civitai: false });
  });
});

describe('finding and downloading Anima LoRAs on Civitai (decision 485)', async () => {
  const { civitaiSearchUrl, civitaiNextOk, parseCivitaiRef, versionFile, parseCivitaiModelItem, parseCivitaiSearch, loraFileName, withCivitaiKey } = await import('../../src/civitai.js');
  it('the search: LoRAs made for Anima, most downloaded first, the words asked', () => {
    expect(civitaiSearchUrl('')).toBe('https://civitai.com/api/v1/models?types=LORA&baseModels=Anima&limit=20&sort=Most%20Downloaded');
    expect(civitaiSearchUrl(' blue archive ')).toContain('&query=blue%20archive');
    expect(civitaiNextOk('https://civitai.com/api/v1/models?cursor=abc')).toBe('https://civitai.com/api/v1/models?cursor=abc');
    expect(civitaiNextOk('https://evil.example/api/v1/models')).toBe('');
  });
  it('links and references to a model or a version', () => {
    expect(parseCivitaiRef('https://civitai.com/models/2435207/anima-colorfix?modelVersionId=2974168')).toEqual({ modelId: 2435207, versionId: 2974168 });
    expect(parseCivitaiRef('civitai.com/models/123')).toEqual({ modelId: 123 });
    expect(parseCivitaiRef('https://civitai.com/api/download/models/456')).toEqual({ versionId: 456 });
    expect(parseCivitaiRef('urn:air:anima:lora:civitai:123@456')).toEqual({ modelId: 123, versionId: 456 });
    expect(parseCivitaiRef('https://civitai.com.evil.example/models/1')).toBeNull();
    expect(parseCivitaiRef('blue archive')).toBeNull();
  });
  it("a version's file: its .safetensors with a SHA-256, the size exact when it is", () => {
    const v = { id: 9, files: [{ name: 'a.pt', type: 'Model', hashes: { SHA256: 'A'.repeat(64) } }, { name: 'a.safetensors', type: 'Model', primary: true, sizeKB: 74753.2578125, hashes: { SHA256: 'B'.repeat(64) } }] };
    expect(versionFile(v)).toEqual({ name: 'a.safetensors', bytes: 76547336, exact: true, sha256: 'b'.repeat(64), url: 'https://civitai.com/api/download/models/9' });
    expect(versionFile({ id: 9, files: [{ name: 'a.safetensors', sizeKB: 1.0001, hashes: { SHA256: 'B'.repeat(64) } }] }).exact).toBe(false);
    expect(versionFile({ id: 9, files: [{ name: 'a.safetensors', hashes: {} }] })).toBeNull();
  });
  it('a model of the list: its versions with a file, what each says; one with none is left out', () => {
    const m = { id: 1, name: 'Colorfix', type: 'LORA', nsfwLevel: 3, creator: { username: 'V' }, stats: { downloadCount: 5 }, tags: ['style'], description: 'weight 0.8', modelVersions: [{ id: 2, name: 'v1', baseModel: 'Anima', trainedWords: ['cf'], files: [{ name: 'cf.safetensors', sizeKB: 1, hashes: { SHA256: 'C'.repeat(64) } }] }, { id: 3, name: 'v0', files: [] }] };
    const it2 = parseCivitaiModelItem(m);
    expect(it2).toMatchObject({ modelId: 1, name: 'Colorfix', creator: 'V', downloads: 5, nsfw: 3 });
    expect(it2.versions.map((v) => v.versionId)).toEqual([2]);
    expect(it2.versions[0].info).toMatchObject({ model: 'Colorfix', modelId: 1, versionId: 2, words: ['cf'], tags: ['style'], weight: '0.8' });
    expect(parseCivitaiModelItem({ id: 1, modelVersions: [{ id: 3, files: [] }] })).toBeNull();
    expect(parseCivitaiSearch({ items: [m, { id: 'x' }], metadata: { nextPage: 'https://civitai.com/api/v1/models?cursor=2' } })).toMatchObject({ items: [{ modelId: 1 }], next: 'https://civitai.com/api/v1/models?cursor=2' });
  });
  it('the name it is kept under, and the key on the download address', () => {
    expect(loraFileName('Anima colorfix (v1).safetensors')).toBe('Anima_colorfix_v1_.safetensors');
    expect(loraFileName('..hidden.safetensors')).toBe('hidden.safetensors');
    expect(loraFileName('x.safetensors', ['X.safetensors'])).toBe('x-2.safetensors');
    expect(loraFileName('日本語')).toBe('lora.safetensors');
    expect(withCivitaiKey('https://civitai.com/api/download/models/1', 'a b')).toBe('https://civitai.com/api/download/models/1?token=a%20b');
    expect(withCivitaiKey('https://civitai.com/api/download/models/1', '')).toBe('https://civitai.com/api/download/models/1');
  });
});
