// OpenAI Responses API for OpenCode Go models that are only offered that way (decision 550: Muse Ember 1.1, whose
// catalog entry has `api.responses` and no `api['chat-completions']`). Through chat completions such a model's
// thinking never comes back, so each tool step starts without it; here it comes back as sealed reasoning items
// (`include: ['reasoning.encrypted_content']`, `store: false`) that are kept on the step (`oaiReasoning`) and sent
// back in front of that step's message and calls. An endpoint of your own uses it too when it is set to, or when Auto
// found that it must (decision 612, api.js).

import { streamErrorText } from './transient.js';

/** A catalog entry that has the Responses API and not chat completions (decision 551: every such model, found from the list). */
export const responsesOnly = (m) => !!m?.api?.responses && !m?.api?.['chat-completions'];

const part = (p) => {
  if (typeof p === 'string') return { type: 'input_text', text: p };
  if (p?.type === 'text') return { type: 'input_text', text: p.text ?? '' };
  if (p?.type === 'image_url') return { type: 'input_image', image_url: typeof p.image_url === 'string' ? p.image_url : p.image_url?.url };
  return { type: 'input_text', text: typeof p?.text === 'string' ? p.text : JSON.stringify(p) };
};
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('') : String(c ?? ''));

/** Chat-completions messages as Responses input items, in the same order. */
export function toResponsesInput(messages = []) {
  const input = [];
  for (const m of messages) {
    if (!m) continue;
    if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: textOf(m.content) });
      continue;
    }
    if (m.role === 'assistant') {
      for (const it of m.oaiReasoning || []) input.push(it);
      const text = textOf(m.content);
      if (text) input.push({ role: 'assistant', content: text });
      for (const c of m.tool_calls || []) input.push({ type: 'function_call', call_id: c.id, name: c.function?.name, arguments: c.function?.arguments || '{}' });
      continue;
    }
    const role = m.role === 'system' || m.role === 'developer' ? m.role : 'user';
    input.push({ role, content: typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map(part) : textOf(m.content) });
  }
  return input;
}

/**
 * The request body. Samplers the Responses API has no field for (penalties, top_k, stop…) are left out.
 * own: an endpoint of your own (decision 612) – its thinking's summary is asked for, and tools say they are not strict:
 * OpenAI takes a tool without the word as strict, where every optional argument becomes a required one. skip: what
 * this model refused before.
 */
export function responsesBody({ model, messages, tools, reasoningEffort, temperature, samplers, efforts, own = false, skip = null }) {
  const body = { model, input: toResponsesInput(messages), stream: true, store: false };
  if (!skip?.has('include')) body.include = ['reasoning.encrypted_content'];
  if (tools?.length) {
    body.tools = tools.map((t) => ({ type: 'function', name: t.function?.name ?? t.name, description: t.function?.description ?? t.description, parameters: t.function?.parameters ?? t.parameters, ...(own ? { strict: false } : {}) }));
    body.tool_choice = 'auto';
  }
  // 🧠 "off": the least thinking the model offers (it has no off switch here)
  const effort = reasoningEffort === 'off' ? (efforts?.includes('minimal') ? 'minimal' : efforts?.includes('none') ? 'none' : '') : reasoningEffort;
  if (effort && !skip?.has('reasoning_effort')) body.reasoning = { effort, ...(own && !skip?.has('reasoning_summary') ? { summary: 'auto' } : {}) };
  if (typeof temperature === 'number') body.temperature = temperature;
  if (typeof samplers?.top_p === 'number' && Number.isFinite(samplers.top_p)) body.top_p = samplers.top_p;
  if (typeof samplers?.max_tokens === 'number' && samplers.max_tokens > 0) body.max_output_tokens = samplers.max_tokens;
  return body;
}

/** Responses usage in the chat-completions shape the rest of the app reads. */
export const chatUsage = (u) =>
  u && {
    prompt_tokens: u.input_tokens ?? 0,
    completion_tokens: u.output_tokens ?? 0,
    ...(u.input_tokens_details?.cached_tokens != null ? { prompt_tokens_details: { cached_tokens: u.input_tokens_details.cached_tokens } } : {}),
    ...(u.output_tokens_details?.reasoning_tokens != null ? { completion_tokens_details: { reasoning_tokens: u.output_tokens_details.reasoning_tokens } } : {}),
  };

/**
 * A handler for the stream's events (each SSE data line, parsed). It fills `out`: toolCalls (as chat-completions
 * fragments: id, name, arguments), reasoning (the sealed items, in order), finishReason, usage and error.
 */
export function responsesEvents(out, handlers) {
  out.toolCalls ||= [];
  out.reasoning ||= [];
  const byIndex = new Map(); // output_index -> tool call
  const summarized = new Set(); // reasoning items whose words came as deltas
  const spoken = new Set(); // output_index of the messages whose words came as deltas
  out.came ||= {}; // how many of each event: what an empty reply was made of, for the error log (decision 599)
  const say = (index, text) => {
    if (!text) return;
    spoken.add(index);
    handlers.onContent?.(text);
  };
  // a message whose words came only with the finished item, a refusal's too
  const whole = (it, index) => it?.type === 'message' && !spoken.has(index) && say(index, (it.content || []).map((p) => p?.text || p?.refusal || '').join(''));
  return (j) => {
    if (j?.type) out.came[j.type] = (out.came[j.type] || 0) + 1;
    switch (j.type) {
      case 'response.output_text.delta':
      case 'response.refusal.delta': // the model says no: its words are the reply
        say(j.output_index, j.delta);
        break;
      case 'response.reasoning_summary_text.delta':
      case 'response.reasoning_text.delta':
        if (j.delta) {
          summarized.add(j.item_id);
          handlers.onReasoning?.(j.delta, '');
        }
        break;
      case 'response.reasoning_summary_part.done':
        handlers.onReasoning?.('\n\n', '');
        break;
      case 'response.output_item.added':
        if (j.item?.type === 'function_call') {
          const c = { id: j.item.call_id || '', name: j.item.name || '', arguments: j.item.arguments || '' };
          byIndex.set(j.output_index, c);
          out.toolCalls.push(c);
          handlers.onToolCallDelta?.(out.toolCalls);
        }
        break;
      case 'response.function_call_arguments.delta': {
        const c = byIndex.get(j.output_index);
        if (c && j.delta) {
          c.arguments += j.delta;
          handlers.onToolCallDelta?.(out.toolCalls);
        }
        break;
      }
      case 'response.output_item.done': {
        const it = j.item;
        if (it?.type === 'function_call') {
          let c = byIndex.get(j.output_index);
          if (!c) out.toolCalls.push((c = { id: '', name: '', arguments: '' }));
          c.id = it.call_id || c.id;
          c.name = it.name || c.name;
          if (typeof it.arguments === 'string') c.arguments = it.arguments;
        } else if (it?.type === 'reasoning') {
          // kept as it came, to be sent back; its summary shown if no words of it streamed
          const { status: _s, ...keep } = it;
          out.reasoning.push(keep);
          if (!summarized.has(it.id)) {
            const words = (it.summary || []).map((s) => s.text || '').filter(Boolean).join('\n\n');
            if (words) handlers.onReasoning?.(words, '');
          }
        } else whole(it, j.output_index);
        break;
      }
      case 'response.completed':
      case 'response.incomplete': {
        const r = j.response || {};
        if (!spoken.size && !out.toolCalls.length) (r.output || []).forEach(whole);
        if (r.usage) out.usage = chatUsage(r.usage);
        out.finishReason = r.status === 'incomplete' ? (r.incomplete_details?.reason === 'max_output_tokens' ? 'length' : r.incomplete_details?.reason || 'incomplete') : out.toolCalls.length ? 'tool_calls' : 'stop';
        break;
      }
      case 'response.failed':
        out.error = streamErrorText(j.response?.error || 'The request failed');
        break;
      case 'error':
        out.error = streamErrorText(j.message ? j : j.error || j);
        break;
    }
  };
}
