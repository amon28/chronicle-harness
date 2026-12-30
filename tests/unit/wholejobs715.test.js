// Decision 715, after its review: the jobs whose answer must be whole, and what goes out to models that need more care.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetApi, forgetUnsupported, listProviderModels, setModelRoutes, setPicturesRefusedListener, streamChat } from '../../src/api.js';
import { setOwnKeys } from '../../src/ownkeys.js';
import { setModelSettings, llamaMessages, textModelById } from '../../src/ondevice.js';
import { addPart, phoneStoryRoom, storyDue, wholeLines } from '../../src/storyparts.js';
import { cutOff, cutWords, picturesRefused } from '../../src/transient.js';
import { jobRoom, streamJob } from '../../src/wholejobs.js';

const sse = (...events) => new Response(events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const refuse = (message) => new Response(JSON.stringify({ error: { message } }), { status: 400 });
const words = (content, finish_reason) => sse({ choices: [{ delta: { content }, ...(finish_reason ? { finish_reason } : {}) }] });
const provider = (more = {}) => ({ id: 'pvj', name: 'Mine', baseUrl: 'https://ai.example/v1', apiKey: 'k', auth: 'bearer', api: 'chat', ...more });
const model = (more = {}) => ({ id: 'pvj:m', source: 'custom', providerId: 'pvj', apiModel: 'm', limit: { context: 32768 }, ...more });
const settings = (p) => ({ providers: [p] });
/** Runs a request against answer(body) → { text, why, error, sent } */
const run = (stream, answer) => {
  const sent = [];
  vi.stubGlobal('fetch', async (_url, init) => (sent.push(JSON.parse(init.body)), answer(sent.at(-1), sent.length)));
  return new Promise((res) => {
    let text = '';
    stream({ onContent: (t) => (text += t), onReasoning() {}, onDone: (why) => res({ text, why, sent }), onError: (e) => res({ text, error: e.message, sent }) });
  });
};
const job = (p, m, answer, messages = [{ role: 'user', content: 'x'.repeat(3000) }]) => {
  setModelRoutes([m], [p]);
  return run((h) => streamJob(settings(p), [m], { model: m.id, messages, sessionId: 'c-story' }, h), answer);
};
afterEach(() => (vi.unstubAllGlobals(), setModelSettings({}), forgetApi('pvj')));

describe('room for an answer that must be whole', () => {
  const vllm = (ctx) => (b) => (b.max_tokens + 1000 > ctx ? refuse(`'max_tokens' is too large: ${b.max_tokens}. This model's maximum context length is ${ctx} tokens and your request has 1000 input tokens`) : words('whole', 'stop'));
  it('more than a short Max reply, within the context and the longest answer of the model', async () => {
    expect((await job(provider({ maxTokens: 500 }), model(), vllm(32768))).sent.map((b) => b.max_tokens)).toEqual([4000]);
    expect((await job(provider({ maxTokens: 500 }), model({ limit: { context: 32768, output: 1500 } }), vllm(32768))).sent[0].max_tokens).toBe(1500);
    const small = await job(provider({ maxTokens: 500 }), model({ limit: { context: 4096 } }), vllm(4096));
    expect(small.text).toBe('whole');
    expect(small.sent).toHaveLength(1);
    expect(small.sent[0].max_tokens).toBeGreaterThan(2000);
  });
  it('never less than Max reply, and nothing where the endpoint has none', () => {
    const p = provider({ maxTokens: 500 });
    const ask = (chars, pr = p, m = model({ limit: { context: 4096 } })) => jobRoom(settings(pr), [m], { model: m.id, messages: [{ role: 'user', content: 'x'.repeat(chars) }] });
    expect(ask(11500)).toBe(0);
    expect(ask(30, provider({ maxTokens: 6000 }), model())).toBe(0);
    expect(ask(30, provider())).toBe(0);
  });
  it('refused for its size: once more with the endpoint’s own, and the limit it named is kept to', async () => {
    const p = provider({ maxTokens: 500 });
    const m = model({ id: 'pvj:wrong', apiModel: 'wrong' }); // its list says 32K
    const r = await job(p, m, vllm(4096));
    expect(r.text).toBe('whole');
    expect(r.sent.map((b) => b.max_tokens)).toEqual([4000, 500]);
    const again = await job(p, m, vllm(4096));
    expect(again.sent).toHaveLength(1);
    expect(again.text).toBe('whole');
  });
  it('a phone model: more than its longest reply, where its context has the room', () => {
    const m = textModelById('k2-horizon-3.7b');
    const ask = (chars) => jobRoom({}, [], { model: m.id, messages: [{ role: 'user', content: 'x'.repeat(chars) }] });
    setModelSettings({ [m.id]: { ctx: 8192, maxOut: 512 } });
    const full = phoneStoryRoom(m);
    expect(ask(full)).toBeGreaterThan(1500);
    expect(llamaMessages([{ role: 'user', content: 'x'.repeat(full) }], 8192, ask(full)).at(-1).content).toHaveLength(full); // …and all it reads still fits
    setModelSettings({ [m.id]: { ctx: 2048 } });
    expect(ask(4600)).toBe(0);
  });
});

describe('how an answer ended', () => {
  it('Mistral’s model_length, a filter and an error are no whole answer', () => {
    for (const why of ['model_length', 'length', 'max_tokens', 'incomplete', 'content_filter', 'error']) expect(cutOff(why), why).toBe(true);
    for (const why of ['stop', 'tool_calls', '', undefined]) expect(cutOff(why)).toBe(false);
    expect(cutWords('model_length')).toContain('Max reply');
    expect(cutWords('incomplete')).not.toContain('Max reply');
  });
  it('an endpoint that never says it is taken at its word; one that did is not', async () => {
    const p = provider();
    expect(await job(p, model(), () => words('whole'))).toMatchObject({ text: 'whole', why: 'stop' });
    expect((await job(p, model(), () => sse())).why).toBe('incomplete'); // nothing came
    expect((await job(p, model(), () => words('whole', 'stop'))).why).toBe('stop');
    expect((await job(p, model(), () => words('half'))).why).toBe('incomplete');
  });
  it('a chat reply without an end is marked as before', async () => {
    setModelRoutes([model()], [provider()]);
    expect((await run((h) => streamChat({}, { model: 'pvj:m', messages: [], sessionId: 'c' }, h), () => words('x'))).why).toBe('incomplete');
  });
});

describe('the story memory that does not fit', () => {
  const at = (t, length) => storyDue(t && { upto: 0, model: 'm', cuts: 0, ...t }, { from: 0, length, every: 6, model: 'm' });
  it('waits longer after each failure, and stops only after three answers that were too long', () => {
    expect(at(null, 6)).toBe(true);
    expect([10, 12].map((n) => at({ n: 1, cuts: 1, at: 6 }, n))).toEqual([false, true]);
    expect([22, 24].map((n) => at({ n: 2, cuts: 2, at: 12 }, n))).toEqual([false, true]);
    expect(at({ n: 3, cuts: 3, at: 24 }, 900)).toBe(false);
    expect([47, 48].map((n) => at({ n: 9, cuts: 0, at: 24 }, n))).toEqual([false, true]); // lost connections: it goes on trying
    expect(at({ n: 1, free: true, at: 6 }, 8)).toBe(true); // refused, no network: once more at the next reply
    expect(at({ n: 2, free: true, at: 8 }, 10)).toBe(false);
    expect(storyDue({ upto: 0, model: 'other', n: 3, cuts: 3, at: 24 }, { from: 0, length: 26, every: 6, model: 'm' })).toBe(true);
  });
  it('the whole lines of a cut-off answer', () => {
    expect(wholeLines('**Key events**\n- She healed him.\n- They le')).toBe('**Key events**\n- She healed him.');
    expect(wholeLines('- One.\n\n**Current situation**\n- Th')).toBe('- One.');
    expect(wholeLines('They met. She smi')).toBe('They met.');
    expect(wholeLines('She smi')).toBe('');
  });
  it('never take the place of a memory: they go under it', () => {
    const had = '**Key events**\n- They met.\n\n**Current situation**\n- They are at the mill; the goal is to find the lamp.';
    // more than half as long as the memory, and its last sections missing
    expect(addPart(had, '**Key events**\n- They met.\n- She healed the wound that he got at the old mill in the rain.\n- They l')).toBe(`${had}\n- She healed the wound that he got at the old mill in the rain.`);
    expect(addPart('', '- They met.\n- Sh')).toBe('- They met.');
    expect(addPart(had, '- They met.\n- Sh')).toBe(''); // nothing new
  });
  it('and not without end', () => {
    let had = '- They met.';
    let rounds = 0;
    for (let next; (next = addPart(had, `- The same thing said in other words, for the ${rounds}. time, here.\n- x`)); rounds++) had = next;
    expect(rounds).toBeGreaterThan(10);
    expect(had.length).toBeLessThanOrEqual(4000);
    const own = 'y'.repeat(9000); // what you wrote yourself stays, however long
    expect(addPart(own, '- New.\n- x')).toBe('');
  });
});

describe('pictures', () => {
  it('a model that reads none is told from everything else', () => {
    for (const t of ['HTTP 400 – Failed to deserialize the JSON body into the target type: messages[1]: unknown variant `image_url`, expected `text`', 'HTTP 404 – No endpoints found that support image input', 'HTTP 500 – image input is not supported - hint: if this is unexpected, you may need to provide the mmproj', 'HTTP 400 – my-model is not a multimodal model', 'HTTP 400 – messages.1.content must be a string', 'HTTP 400 – Invalid content type. image_url is only supported by certain models.', 'HTTP 400 – invalid_request_error: This model does not support image input.']) expect(picturesRefused(t), t).toBe(true);
    for (const t of [
      'HTTP 400 – You uploaded an unsupported image. Please make sure your image is valid.',
      'HTTP 400 – This model does not support more than 1 image',
      'HTTP 400 – Multiple images are not supported',
      'HTTP 400 – Animated GIF images are not supported',
      'HTTP 400 – SVG images are not supported',
      'HTTP 400 – image URLs are not supported, use base64',
      'HTTP 400 – tools are not supported with image input',
      'HTTP 503 – vision backend not enabled right now',
      'HTTP 400 – Unable to process input image. Please retry or report in https://example.com/troubleshooting',
      'HTTP 400 – CMYK images are not supported',
      'HTTP 400 – This model does not support images with an alpha channel',
      'HTTP 400 – image exceeds 5 MB maximum',
      'HTTP 400 – unsupported image format',
      'HTTP 400 – temperature is not supported',
      'HTTP 500 – vision is not supported',
      'HTTP 401 – no key',
    ])
      expect(picturesRefused(t), t).toBe(false);
    expect(picturesRefused('HTTP 400 – min_p is not supported by grok-2-vision', ['grok-2-vision'])).toBe(false);
  });

  const messages = [{ role: 'user', content: [{ type: 'text', text: 'what?' }, { type: 'image_url', image_url: { url: 'data:x' } }] }];
  const ask = async (notePictures, text, more = {}) => {
    const m = model({ id: 'pvj:grok-2-vision', apiModel: 'grok-2-vision' });
    setModelRoutes([m], [provider()]);
    const learned = [];
    setPicturesRefusedListener((id) => learned.push(id));
    const r = await run((h) => streamChat({}, { model: m.id, messages, sessionId: 'c', notePictures, ...more }, h), (_b, n) => (n === 1 ? refuse(text) : words('ok', 'stop')));
    setPicturesRefusedListener(null);
    forgetUnsupported('pvj:');
    return { ...r, learned, pictures: r.sent.map((b) => JSON.stringify(b.messages).includes('image_url')) };
  };
  it('are left out only where nobody says that the model sees them', async () => {
    const no = 'This model does not support image input.';
    expect(await ask(() => true, no)).toMatchObject({ text: 'ok', pictures: [true, false], learned: ['pvj:grok-2-vision'] });
    expect(await ask(() => false, no)).toMatchObject({ error: expect.stringContaining('image input'), pictures: [true], learned: [] });
  });
  it('a refused parameter is that, whatever the model is called', async () => {
    expect(await ask(() => true, 'min_p: image input not supported by the grok-2-vision backend is not supported', { samplers: { min_p: 0.1 } })).toMatchObject({ text: 'ok', pictures: [true, true], learned: [] });
  });
});

describe('Gemini as the model that takes over', () => {
  const call = (id, more) => ({ id, type: 'function', function: { name: 'read_file', arguments: '{}' }, ...more });
  const step = (...tool_calls) => [{ role: 'assistant', content: '', tool_calls }, ...tool_calls.map((c) => ({ role: 'tool', tool_call_id: c.id, content: 'x' }))];
  const sig = { extra_content: { google: { thought_signature: 'OWN' } } };
  const messages = [{ role: 'user', content: 'a' }, ...step(call('old')), { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }, ...step(call('1'), call('2')), ...step(call('3', sig), call('4'))];
  const signed = async (baseUrl, apiModel) => {
    const m = model({ apiModel });
    setModelRoutes([m], [provider({ baseUrl })]);
    const r = await run((h) => streamChat({}, { model: m.id, messages, sessionId: 'c' }, h), () => words('ok', 'stop'));
    return r.sent[0].messages.flatMap((x) => (x.tool_calls || []).map((c) => c.extra_content?.google?.thought_signature || ''));
  };
  it('the first call of each step of this turn says it has no signature', async () => {
    expect(await signed('https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-3-pro-preview')).toEqual(['', 'skip_thought_signature_validator', '', 'OWN', '']);
  });
  it('nobody else gets that', async () => {
    expect(await signed('https://openrouter.ai/api/v1', 'google/gemini-3-pro')).toEqual(['', '', '', 'OWN', '']);
    expect(await signed('https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-pro')).toEqual(['', '', '', 'OWN', '']);
  });
});

it('a key that Anthropic’s refusal repeats is not in the line about the model list', async () => {
  const apiKey = 'sk-ant-made-up-1234567890';
  setOwnKeys({ providers: { a: apiKey } });
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `invalid header x-api-key ${apiKey}` } }), { status: 400, headers: { 'content-type': 'application/json' } }));
  const r = await listProviderModels({ id: 'pva', kind: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey, models: 'claude-x' });
  setOwnKeys({});
  expect(r.error).toBeTruthy();
  expect(r.error).not.toContain(apiKey);
});
