// The jobs behind the chat whose answer must be whole – story memory, scene sheet, rewrites, translations, a stage, a
// summary (decision 715). Half an answer is none, so they get room for all of it: an endpoint's or a phone model's own
// longest reply is meant for the chat.
import { streamChat } from './api.js';
import { parseContextError } from './contexterror.js';
import { textModelById, tuned } from './ondevice.js';

const ROOM = 4000;
const ROOM_PHONE = 2048; // (slow: a longer one is a model going round in circles)
const MARGIN = 100;
const limits = new Map(); // model id → the context a refusal named: its list said more, or nothing

const charsOf = (c) => (typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((n, p) => n + (p?.text?.length || 0), 0) : 0);

/** The max_tokens such a job asks for; 0: nothing of its own, what the endpoint or the phone model has is as good. */
export function jobRoom(settings, models, { model, messages, samplers }) {
  if (samplers?.max_tokens) return 0;
  const phone = tuned(textModelById(model));
  const m = phone ? null : models?.find((x) => x.id === model);
  const own = phone ? phone.maxOut || (phone.engine === 'llama' ? Math.min(1024, phone.ctx / 4) : 0) : Number(settings?.providers?.find((p) => p.id === m?.providerId)?.maxTokens) || 0;
  if (!own) return 0;
  const most = phone ? Math.min(ROOM_PHONE, phone.ctx / 2) : Math.min(ROOM, m.limit?.output || ROOM);
  const ctx = phone ? phone.ctx : Math.min(m.limit?.context || Infinity, settings.learnedLimits?.[model] || Infinity, limits.get(model) || Infinity);
  const asked = (messages || []).reduce((n, x) => n + charsOf(x?.content), 0) / 3;
  const room = Math.floor(Math.min(most, ctx - asked - MARGIN));
  return room > own ? room : 0;
}

const tooMuch = (e) => {
  const t = String(e?.message || e);
  return e?.tooLong || parseContextError(t) || (/\bHTTP 4(?!29)\d\d\b/.test(t) && /max_?(?:new_|completion_|output_)?tokens/i.test(t));
};

/**
 * streamChat for such a job, with that room; refused for its size, once more with the endpoint's own. An endpoint that
 * never says how an answer ended (no finish reason, no [DONE]) and closed the connection in order is taken at its word.
 */
export function streamJob(settings, models, opts, handlers) {
  const room = jobRoom(settings, models, opts);
  let cancelled = false;
  let came = false;
  let inner = null;
  const go = (more) => {
    const samplers = more ? { ...opts.samplers, max_tokens: more } : opts.samplers;
    inner = streamChat(settings, samplers ? { ...opts, samplers } : opts, {
      ...handlers,
      onContent: (t) => {
        came = true;
        handlers.onContent?.(t);
      },
      onDone: (why, info) => handlers.onDone?.(why === 'incomplete' && info?.neverSaysEnd && came && !cancelled ? 'stop' : why, info),
      onError: (e) => {
        if (!more || cancelled || came || !tooMuch(e)) return handlers.onError?.(e);
        const limit = parseContextError(e?.message || e)?.limit;
        if (limit) limits.set(opts.model, limit);
        go(0);
      },
    });
  };
  go(room);
  return {
    cancel() {
      cancelled = true;
      inner?.cancel();
    },
  };
}
