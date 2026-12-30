// The ids of the tool calls in a request, in the form a provider takes (decision 715). A chat keeps the ids its models gave:
// Kimi's "functions.read_file:0" (counted from 0 again in the next reply on some servers) is refused by Claude, which
// takes letters, digits, _ and - and each id once; Mistral takes nine letters and digits and nothing else. So a chat that
// went on with another model was refused from then on. Pure; the same chat always gives the same ids, for the cache.
import { textHash } from './hash.js';

const fit = (messages, valid, make) => {
  if (!messages?.some((m) => m?.tool_calls?.length)) return messages;
  const used = new Set();
  let here = new Map(); // the ids of the newest step → what they became, in order (two calls can have the same)
  return messages.map((m) => {
    if (m?.role === 'assistant' && m.tool_calls?.length) {
      here = new Map();
      const tool_calls = m.tool_calls.map((c) => {
        const was = String(c.id ?? '');
        let id = was;
        for (let n = 0; !valid.test(id) || used.has(id); n++) id = make(was, n);
        used.add(id);
        here.set(was, [...(here.get(was) || []), id]);
        return id === c.id ? c : { ...c, id };
      });
      return tool_calls.every((c, i) => c === m.tool_calls[i]) ? m : { ...m, tool_calls };
    }
    const ids = m?.role === 'tool' ? here.get(String(m.tool_call_id ?? '')) : null;
    if (!ids) return m;
    const id = ids.length > 1 ? ids.shift() : ids[0];
    return id === m.tool_call_id ? m : { ...m, tool_call_id: id };
  });
};

export const claudeToolIds = (messages) => fit(messages, /^[a-zA-Z0-9_-]+$/, (id, n) => `${id.replace(/[^a-zA-Z0-9_-]/g, '_') || 'call'}${n ? `_${n}` : ''}`);
export const mistralToolIds = (messages) => fit(messages, /^[a-zA-Z0-9]{9}$/, (id, n) => `${textHash(`${id} ${n}`)}000000000`.slice(0, 9));
export const isMistral = (host) => /(^|\.)mistral\.ai$/i.test(host || '');

/**
 * Gemini 3 and later refuse a step of the turn being answered whose first call has no signature – as one another model
 * made has none, when Gemini takes a reply over half way. Google's own word for such a call says so. Google's API only.
 */
export const wantsSignatures = (host, model) => /(^|\.)googleapis\.com$/i.test(host || '') && /gemini-(?:[3-9]|\d\d)/i.test(model || '');
export function signedCalls(messages) {
  const from = (messages || []).findLastIndex((m) => m?.role === 'user');
  return messages?.map((m, i) => {
    const [first, ...rest] = (i > from && m?.role === 'assistant' && m.tool_calls) || [];
    if (!first || first.extra_content?.google?.thought_signature) return m;
    return { ...m, tool_calls: [{ ...first, extra_content: { ...first.extra_content, google: { ...first.extra_content?.google, thought_signature: 'skip_thought_signature_validator' } } }, ...rest] };
  });
}
