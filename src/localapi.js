// The phone's own models for programs in the app's Linux (decision 620): the OpenAI chat API on 127.0.0.1, so a script
// or a command-line tool can use a downloaded model without internet. Here is what a request may say and how the answer
// is put; the port is LocalApiPlugin.java's (LocalHttp.java), the switch app/localapi-ui.js's. A request gets nothing of
// the app: no persona, memory, chat or tools of the app's own – only what the program sent.
import { hasToolTurns, withTools } from './localtools.js';
import { LOCAL_MAX_PICTURES, llamaMessages, nativeTurns } from './ondevice.js';

/** Below Linux's range for outgoing connections (decision 469), away from the MCP bridges' ports and from Ollama's. */
export const API_PORT = 18434;
export const apiBase = (port = API_PORT) => `http://127.0.0.1:${port}/v1`;
/** The two variables programs in Linux can read. Not OPENAI_…: the agents and tools that read those would change over by themselves. */
export const ENV_URL = 'CHRONICLE_AI_URL';
export const ENV_KEY = 'CHRONICLE_AI_KEY';
/** A key of its own, made here: 192 random bits. */
export const newApiKey = () => `chr-${[...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

const MAX_MESSAGES = 2000;
const DATA_PIC = /^data:image\/(jpeg|jpg|png|webp|gif|bmp);base64,[A-Za-z0-9+/=\s]+$/i;

/** An error as OpenAI's API gives one. retry: seconds after which asking again makes sense (busy), false: never by itself. */
export function apiError(status, message, code, retry = false) {
  const type = status === 401 ? 'authentication_error' : status === 404 ? 'not_found_error' : status < 500 ? 'invalid_request_error' : 'server_error';
  return { status, body: { error: { message, type, param: null, code } }, ...(retry ? { retryAfter: retry } : {}) };
}
const bad = (message, code = 'invalid_request') => Object.assign(new Error(message), { answer: apiError(400, message, code) });
const BUSY_AGAIN_S = 5;
export const busyError = (why) => apiError(503, `The phone's model is busy: ${why}. Try again in a moment.`, 'model_busy', BUSY_AGAIN_S);

/** The downloaded models a program may name: id without "local:". */
export function apiModels(models, loadedId = '') {
  const list = models.map((m) => ({ id: m.id.replace(/^local:/, ''), object: 'model', created: 0, owned_by: 'on-this-phone', name: m.name.replace(/ \(on this phone\)$/, ''), context_length: m.limit?.context || 0, vision: (m.modalities?.input || []).some((x) => x.startsWith('image')), loaded: m.id.replace(/^local:/, '') === loadedId }));
  return { object: 'list', data: list };
}
/** The model a request means: its id (with or without "local:"); none named or "default": the one in memory, else the only one. */
export function pickModel(name, list) {
  const n = String(name || '').trim().replace(/^local:/, '');
  if (n && n !== 'default') return list.find((m) => m.id === n) || null;
  return list.find((m) => m.loaded) || (list.length === 1 ? list[0] : null);
}

const num = (v, name, min, max) => {
  if (v == null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw bad(`${name} must be a number from ${min} to ${max}`);
  return v;
};
function cleanContent(c, where, vision) {
  if (c == null) return '';
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) throw bad(`${where}: content must be text or a list of parts`);
  let pics = false;
  const parts = c.map((p) => {
    if (typeof p === 'string') return { type: 'text', text: p };
    if (p?.type === 'text' || p?.type === 'input_text') return { type: 'text', text: String(p.text ?? '') };
    if (p?.type === 'image_url' || p?.type === 'input_image') {
      const url = String((typeof p.image_url === 'object' ? p.image_url?.url : p.image_url) || '');
      if (!vision) throw bad('This model cannot read pictures. GET /v1/models says which can ("vision": true); a GGUF model needs its vision file (On-device models › ⚙).', 'no_vision');
      // the app fetches nothing for a program: a link could point at the phone's own servers or the home network
      if (!DATA_PIC.test(url)) throw bad('Send a picture as data:image/jpeg;base64,… (or png, webp, gif, bmp) – links are not opened.', 'picture_link');
      pics = true;
      return { type: 'image_url', image_url: { url } };
    }
    throw bad(`${where}: a part of type "${String(p?.type).slice(0, 40)}" is not supported (text and image_url are)`);
  });
  return pics ? parts : parts.map((p) => p.text).join('\n');
}
/** A tool as the phone's models are told about it: a line of arguments, and the schema itself where a line cannot say it. */
function cleanTool(t) {
  const f = t?.function;
  if (t?.type !== 'function' || !/^[\w.-]{1,64}$/.test(f?.name || '')) throw bad('tools: each needs type "function" and a function with a name (letters, digits, _ and -)');
  const parameters = f.parameters && typeof f.parameters === 'object' ? f.parameters : { type: 'object', properties: {} };
  const nested = Object.values(parameters.properties || {}).some((p) => p && typeof p === 'object' && (p.properties || p.items?.properties || p.anyOf || p.oneOf || p.$ref || p.description));
  const description = String(f.description || '').replace(/\s+/g, ' ').trim();
  return { type: 'function', function: { name: f.name, description: nested ? `${description} Arguments as JSON schema: ${JSON.stringify(parameters.properties)}` : description, parameters } };
}

/**
 * What a program sent, checked, as localllm.js's streamLocal takes it. list: apiModels().data.
 * → { model (its entry), args, stream, usage (asked for in the stream), stops: [text] } – or throws with .answer (apiError)
 */
export function readChatRequest(b, list) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('The request must be a JSON object');
  const none = 'No text model is downloaded on this phone. Get one in Chronicle: Settings › Account & models › On-device models.';
  if (!list.length) throw Object.assign(new Error(none), { answer: apiError(404, none, 'no_model') });
  const model = pickModel(b.model, list);
  if (!model) {
    const have = `The models here: ${list.map((m) => m.id).join(', ')}.`;
    const say = b.model ? `There is no model "${String(b.model).slice(0, 80)}" on this phone. ${have}` : `Say which model. ${have}`;
    throw Object.assign(new Error(say), { answer: apiError(b.model ? 404 : 400, say, 'model_not_found') });
  }
  if (!Array.isArray(b.messages) || !b.messages.length) throw bad('messages must be a list with at least one message');
  if (b.messages.length > MAX_MESSAGES) throw bad(`Too many messages (${MAX_MESSAGES} at most)`);
  if (b.n != null && b.n !== 1) throw bad('n must be 1: a phone writes one answer at a time');
  // no grammar in the engines' interface here: said, not silently ignored – a script would trip over prose later
  if (b.response_format && b.response_format.type !== 'text') throw bad('response_format is not supported by the phone\'s models: ask for JSON in the message and check what comes back', 'unsupported');
  if (b.logprobs) throw bad('logprobs are not supported by the phone\'s models', 'unsupported');
  const known = new Set(['system', 'developer', 'user', 'assistant', 'tool']);
  let pictures = 0;
  const messages = b.messages.map((m, i) => {
    const where = `messages[${i}]`;
    if (!known.has(m?.role)) throw bad(`${where}: role must be system, user, assistant or tool`);
    const role = m.role === 'developer' ? 'system' : m.role;
    const content = cleanContent(m.content, where, model.vision && role === 'user');
    if (Array.isArray(content)) pictures += content.filter((p) => p.type === 'image_url').length;
    const calls = role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length ? m.tool_calls.map((c) => ({ id: String(c?.id || ''), type: 'function', function: { name: String(c?.function?.name || ''), arguments: String(c?.function?.arguments ?? '{}') } })) : null;
    return { role, content, ...(calls ? { tool_calls: calls } : {}), ...(role === 'tool' ? { tool_call_id: String(m.tool_call_id || ''), ...(m.name ? { name: String(m.name).slice(0, 64) } : {}) } : {}) };
  });
  if (pictures > LOCAL_MAX_PICTURES) throw bad(`At most ${LOCAL_MAX_PICTURES} pictures in a request (there are ${pictures})`, 'too_many_pictures');
  const choice = b.tool_choice;
  let tools = Array.isArray(b.tools) && b.tools.length && choice !== 'none' ? b.tools.map(cleanTool) : null;
  const only = typeof choice === 'object' && choice?.function?.name;
  if (only) {
    tools = tools?.filter((t) => t.function.name === only) || null;
    if (!tools?.length) throw bad(`tool_choice names ${String(only).slice(0, 64)}, which is not in tools`);
  }
  // "required" cannot be made sure of: the model is told, and may still answer in words
  if (tools && (only || choice === 'required')) messages.unshift({ role: 'system', content: `Answer with a call of ${only ? `the tool ${only}` : 'one of the tools'}, not with words.` });
  const stops = (Array.isArray(b.stop) ? b.stop : b.stop == null ? [] : [b.stop]).map(String).filter(Boolean).slice(0, 8);
  const max = num(b.max_completion_tokens ?? b.max_tokens ?? undefined, 'max_tokens', 1, 1e7);
  const samplers = {
    ...(max ? { max_tokens: Math.floor(max) } : {}),
    ...Object.fromEntries([['top_p', 0, 1], ['top_k', 0, 1000], ['min_p', 0, 1], ['repetition_penalty', 0.1, 3]].map(([k, lo, hi]) => [k, num(b[k], k, lo, hi)]).filter(([, v]) => v !== undefined)),
  };
  const effort = b.reasoning_effort ?? b.reasoning?.effort;
  return {
    model,
    args: { model: `local:${model.id}`, messages, temperature: num(b.temperature, 'temperature', 0, 2), samplers, tools, reasoningEffort: effort && !['none', 'minimal', 'off'].includes(effort) ? 'on' : undefined, outside: true, sessionId: '' },
    stream: b.stream === true,
    usage: b.stream_options?.include_usage === true,
    stops,
  };
}

const sizeOf = (msgs) => msgs.reduce((n, m) => n + (m.content || '').length, 0);
/**
 * Does the whole of it fit the model's chat length? In a chat the app leaves out the oldest words; a program would not
 * know, so it gets an error. m: the model as it runs (ondevice.js tuned()). → '' or what is wrong
 */
export function tooLongFor(m, args) {
  let { messages } = args;
  if (args.tools || hasToolTurns(messages)) messages = withTools(messages, args.tools, m.ctx);
  const asked = args.samplers?.max_tokens || m.maxOut;
  const out = asked ? Math.min(asked, m.ctx / 2) : Math.min(1024, m.ctx / 4); // as localllm.js takes it
  const ALL = 1e8;
  const [whole, kept] =
    m.engine === 'llama'
      ? [sizeOf(llamaMessages(messages, ALL, 1, 1, LOCAL_MAX_PICTURES)), sizeOf(llamaMessages(messages, m.ctx, out, 1, LOCAL_MAX_PICTURES))]
      : [ALL, m.ctx].map((ctx) => {
          const t = nativeTurns(messages, ctx);
          return t.system.length + t.context.length + t.prompt.length + sizeOf(t.history);
        });
  // LiteRT-LM's own prompt is never cut by nativeTurns: it must leave room for an answer
  if (kept >= whole && kept <= (m.ctx - Math.min(256, m.ctx / 8)) * 3) return '';
  return `Too long for this model: about ${Math.ceil(whole / 3).toLocaleString('en-US')} tokens, and its chat length is set to ${m.ctx.toLocaleString('en-US')} with room for the answer (instructions may take half). Send less, or raise Chat length in Chronicle › On-device models › ⚙.`;
}

/** Why a run failed, as an answer: busy, no memory, not downloaded, too long – else the engine's own words. */
export function runError(e) {
  // the engine's words, without this phone's file paths
  const text = String(e?.message || e || 'it failed').replace(/^On-device model(?: stopped)?: /, '').replace(/(?:\/[\w.-]+){2,}\/?/g, '…').slice(0, 400);
  if (e?.gaveWay) return apiError(503, 'Stopped: Chronicle itself needed the model (a chat in the app goes first). Try again in a moment.', 'gave_way', BUSY_AGAIN_S);
  if (e?.tooLong || /context is full|too long|out of bounds/i.test(text)) return apiError(400, `Too long for this model's chat length (${text}). Send less, or raise Chat length in Chronicle › On-device models › ⚙.`, 'context_length_exceeded');
  if (/image is being made|picture is being made/i.test(text)) return busyError('a picture is being made on this phone');
  if (/not downloaded|not on this phone/i.test(text)) return apiError(404, `${text}. Download it in Chronicle › On-device models.`, 'model_not_found');
  if (/out of memory|memory|alloc|not enough/i.test(text)) return apiError(500, `Not enough memory for this model now: ${text}. Close other apps, pick a smaller model or a shorter chat length.`, 'out_of_memory');
  return apiError(500, `The model stopped with an error: ${text}`, 'model_error');
}

/**
 * Cuts the answer at a stop text. A piece's end that could begin one is held back until it is known.
 * push(piece) → { text, hit }; rest() → what was held
 */
export function stopAt(stops) {
  let held = '';
  let hit = false;
  return {
    push(piece) {
      if (hit) return { text: '', hit };
      if (!stops.length) return { text: piece, hit };
      held += piece;
      const at = stops.map((s) => held.indexOf(s)).filter((i) => i >= 0);
      if (at.length) {
        hit = true;
        const text = held.slice(0, Math.min(...at));
        held = '';
        return { text, hit };
      }
      let keep = 0;
      for (const s of stops) for (let k = Math.min(s.length - 1, held.length); k > keep; k--) if (held.endsWith(s.slice(0, k))) keep = k;
      const text = held.slice(0, held.length - keep);
      held = held.slice(held.length - keep);
      return { text, hit };
    },
    rest: () => (hit ? '' : held),
  };
}

const FINISH = { stop: 'stop', length: 'length', tool_calls: 'tool_calls' };
const usageOf = (x) => {
  const prompt = Math.max(0, Math.round(Number(x?.prompt) || 0));
  const out = Math.max(0, Math.round(Number(x?.tokens) || 0));
  return { prompt_tokens: prompt, completion_tokens: out, total_tokens: prompt + out };
};
const toolCalls = (calls, index) => calls.map((c, i) => ({ ...(index ? { index: i } : {}), id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } }));

/**
 * One answer, streamed or whole. send({ status, type, text, end, retryAfter }) writes to the program; run(args, handlers) is
 * streamLocal. → { cancel(gaveWay), done: Promise<{ ok, tokens, why }> }
 */
export function answerChat(req, { run, send, id = `chatcmpl-${Date.now().toString(36)}`, now = Date.now() }) {
  const created = Math.floor(now / 1000);
  const base = { id, created, model: req.model.id };
  const cutter = stopAt(req.stops);
  let begun = false;
  let over = false;
  let text = '';
  let thought = '';
  let calls = null;
  let handle = null;
  let gaveWay = false;
  let pieces = 0;
  let result = null;
  let finish;
  // when the engine is free again, which after a stop text is a moment later than the answer
  const done = new Promise((r) => (finish = r));
  const event = (o) => {
    if (!begun) send({ status: 200, type: 'text/event-stream', text: `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })}\n\n` });
    begun = true;
    if (o) send({ text: `data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n` });
  };
  const delta = (d, reason = null) => event({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: d, finish_reason: reason }] });
  const add = (t) => {
    if (!t) return;
    text += t;
    if (req.stream) delta({ content: t });
  };
  const fail = (a) => {
    if (over) return;
    over = true;
    // words were sent already: the error is an event in the stream, as OpenAI's clients read it
    if (begun) send({ text: `data: ${JSON.stringify(a.body)}\n\n`, end: true });
    else send({ status: a.status, type: 'application/json', text: JSON.stringify(a.body), retryAfter: a.retryAfter, end: true });
    result = { ok: false, why: a.body.error.message, code: a.body.error.code };
  };
  const end = (reason, extra) => {
    if (over) return;
    add(cutter.rest());
    over = true;
    // cut at a stop text, the engine's own counts do not come: the pieces it sent, and about four characters to a token
    const usage = usageOf(extra || { tokens: pieces, prompt: Math.ceil(req.args.messages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0) / 4) });
    const why = calls ? 'tool_calls' : FINISH[reason] || 'stop';
    if (req.stream) {
      if (calls) delta({ tool_calls: toolCalls(calls, true) });
      delta({}, why);
      if (req.usage) event({ ...base, object: 'chat.completion.chunk', choices: [], usage });
      event('[DONE]');
      send({ text: '', end: true });
    } else {
      const message = { role: 'assistant', content: calls && !text ? null : text, ...(thought ? { reasoning_content: thought } : {}), ...(calls ? { tool_calls: toolCalls(calls) } : {}) };
      send({ status: 200, type: 'application/json', text: JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: why }], usage }), end: true });
    }
    result = { ok: true, tokens: usage.completion_tokens, why };
  };
  handle = run(req.args, {
    onContent: (t) => {
      if (over) return;
      pieces++;
      const r = cutter.push(t);
      add(r.text);
      if (!r.hit) return;
      // the stop text came: the answer is whole, the engine need not go on
      end('stop', null);
      handle?.cancel();
    },
    onReasoning: (t) => {
      if (over || !t) return;
      thought += t;
      if (req.stream) delta({ reasoning_content: t });
    },
    onToolCalls: (c) => (calls = c),
    onDone: (reason, extra) => {
      if (reason === 'cancelled') fail(gaveWay ? runError({ gaveWay }) : apiError(499, 'Stopped in Chronicle.', 'stopped'));
      else end(reason, extra || {});
      finish(result);
    },
    onError: (e) => {
      fail(runError(gaveWay ? { gaveWay } : e));
      finish(result);
    },
  });
  return {
    done,
    words: () => text.length + thought.length,
    cancel(forApp = false) {
      gaveWay ||= forApp;
      handle?.cancel();
    },
  };
}

/**
 * The requests, one at a time. models() → localllm.js's list of downloaded models; loaded() → the id in memory;
 * engine(id) → the model as it runs (tuned); appBusy() → the app's own use of a phone model now; run → streamLocal;
 * reply(rid, part) writes to the program; changed() after every start and end.
 */
export function createLocalApi({ models, loaded = () => '', engine, appBusy = () => false, run, reply, changed = () => {}, now = () => Date.now() }) {
  let current = null; // { rid, model, at, job }
  const stats = { asked: 0, last: null };
  const say = (rid, a) => reply(rid, { status: a.status, type: 'application/json', text: JSON.stringify(a.body), retryAfter: a.retryAfter, end: true });
  const list = () => apiModels(models(), loaded());
  function chat(rid, body) {
    let b;
    try {
      b = JSON.parse(body || '');
    } catch {
      return say(rid, apiError(400, 'The request is not JSON', 'not_json'));
    }
    let req;
    try {
      req = readChatRequest(b, list().data);
    } catch (e) {
      return say(rid, e.answer || apiError(400, `The request could not be read: ${e?.message || e}`, 'invalid_request'));
    }
    if (current) return say(rid, busyError('it is answering another program (one at a time)'));
    if (appBusy()) return say(rid, busyError('a chat in Chronicle is using it, and goes first'));
    const m = engine(req.args.model);
    const long = m && tooLongFor(m, req.args);
    if (long) return say(rid, apiError(400, long, 'context_length_exceeded'));
    stats.asked++;
    const mine = (current = { rid, model: req.model.name || req.model.id, at: now(), job: null });
    mine.job = answerChat(req, { run, send: (part) => reply(rid, part), now: now() });
    mine.job.done.then((r) => {
      if (current === mine) current = null;
      stats.last = { ...r, model: mine.model, at: now() };
      changed();
    });
    changed();
  }
  return {
    handle({ rid, method, path, body }) {
      reply(rid, {}); // the app has it
      const p = String(path || '').replace(/\/+$/, '');
      if (p === '/v1/models' || p.startsWith('/v1/models/')) {
        if (method !== 'GET') return say(rid, apiError(405, 'Use GET for /v1/models', 'wrong_method'));
        const all = list();
        const id = p.slice('/v1/models/'.length);
        if (p === '/v1/models') return say(rid, { status: 200, body: all });
        const one = all.data.find((m) => m.id === decode(id));
        return say(rid, one ? { status: 200, body: one } : apiError(404, 'There is no such model on this phone', 'model_not_found'));
      }
      if (p === '/v1/chat/completions') return method === 'POST' ? chat(rid, body) : say(rid, apiError(405, 'Use POST for /v1/chat/completions', 'wrong_method'));
      say(rid, apiError(404, `Only GET /v1/models and POST /v1/chat/completions are here${/responses|embeddings|completions/.test(p) ? ` (not ${p.slice(0, 60)})` : ''}`, 'not_found'));
    },
    /** The program hung up: nobody reads the answer. */
    gone(rid) {
      if (current?.rid === rid) current.job?.cancel();
    },
    /** Stops what runs – for the app itself (a chat goes first) or by your Stop. → a promise once the engine is free, or null */
    stop(forApp = false) {
      if (!current?.job) return null;
      current.job.cancel(forApp);
      return Promise.race([current.job.done, new Promise((r) => setTimeout(r, 8000))]);
    },
    now: () => (current ? { model: current.model, at: current.at, words: current.job?.words() || 0 } : null),
    stats,
  };
}
const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** The variables for Linux (agentkeys.js setOwnVars): given while the switch and its tick are on; the key hidden in text always. */
export function apiVars(cfg, key, port) {
  if (!key) return [];
  const given = !!(cfg?.on && cfg.env && port);
  return [
    { name: ENV_URL, value: apiBase(port || API_PORT), given },
    { name: ENV_KEY, value: key, given, secret: true },
  ];
}
/** For the assistant's shell, while they are given. */
export const API_NOTE = ` The phone's own models answer programs here, offline and free: an OpenAI-compatible API at $${ENV_URL} (GET /models, POST /chat/completions) with the key $${ENV_KEY}. One request at a time, small and slow models: for scripts the user wants to run that way, not for your own thinking.`;
/** Something to copy and try in the terminal. */
export const tryIt = (key, port, model) => `curl -s ${apiBase(port)}/chat/completions -H 'Authorization: Bearer ${key}' -H 'Content-Type: application/json' -d '${JSON.stringify({ model, messages: [{ role: 'user', content: 'Say hello in five words.' }] })}'`;
