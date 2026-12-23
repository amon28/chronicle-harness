// What one model can do, from what the provider says about THAT model – not one switch for the whole provider, and never
// guessed from the model's name. Fields read (each only when present; otherwise the provider's own switches decide):
//   OpenRouter: architecture.input_modalities, supported_parameters, context_length, top_provider.{context_length,max_completion_tokens}
//   Mistral and others: capabilities.{vision,function_calling,completion_chat}
//   models.dev / OpenCode style: modalities.input, capabilities.tools.supported, capabilities.reasoning.supported, limit.{context,output}
//   generic: context_window, max_context_length, max_model_len, max_output_tokens
//   prices: OpenRouter's pricing.{prompt,completion,input_cache_read} (USD per token, as strings), models.dev's
//   cost.{input,output,cache_read} (USD per million) – into the app's cost.text shape (decision 275)
const num = (v) => (Number(v) > 0 ? Number(v) : 0);

/** A price per million tokens from what the provider says, or undefined. -1 and the like ("varies") are no price. */
const perMillion = (v, scale) => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * scale * 1e6) / 1e6 : undefined;
};

/** → { text: { input: { price, cache? }, output: { price } } } (USD per million tokens) or undefined when no price is listed. */
export function modelCost(m = {}) {
  let input;
  let output;
  let cacheRead;
  let cacheWrite;
  if (m.pricing && typeof m.pricing === 'object') {
    input = perMillion(m.pricing.prompt, 1e6);
    output = perMillion(m.pricing.completion, 1e6);
    cacheRead = perMillion(m.pricing.input_cache_read, 1e6);
    cacheWrite = perMillion(m.pricing.input_cache_write, 1e6);
  } else if (m.cost && typeof m.cost === 'object' && !m.cost.text) {
    input = perMillion(m.cost.input, 1);
    output = perMillion(m.cost.output, 1);
    cacheRead = perMillion(m.cost.cache_read, 1);
    cacheWrite = perMillion(m.cost.cache_write, 1);
  }
  if (input === undefined && output === undefined) return undefined;
  // Claude's: storing for five minutes costs 1.25 times the input, for an hour twice (Anthropic's price page, decision 612)
  const claude = /(^|\/)(anthropic\/|claude-)/i.test(String(m.id || '')) && input > 0;
  if (claude) cacheWrite ??= input * 1.25;
  const cache = { ...(cacheRead !== undefined && { read: cacheRead }), ...(cacheWrite > 0 && { write: cacheWrite }), ...(claude && { write1h: input * 2 }) };
  return { text: { input: { price: input ?? 0, ...(Object.keys(cache).length ? { cache } : {}) }, output: { price: output ?? 0 } } };
}

/** → { tools, vision, reasoning, context, output, cost } for a raw model entry m of provider p ({ tools, vision, context }). */
/**
 * Decision 500: the context the user typed for an endpoint, or 0 when the field was left empty (then the endpoint's own
 * figure counts). Saved before 500 without the flag: any number but the form's old default (32768) was typed.
 */
export function ownContext(p = {}) {
  const n = Number(p.context) || 0;
  if (p.contextSet === true) return n;
  if (p.contextSet === false) return 0;
  return n && n !== 32768 ? n : 0;
}

/**
 * Decision 502: every model of an endpoint with a context typed for it takes that context – also the ones kept from its
 * last good model list (an endpoint that does not answer /models this time keeps its earlier entries, with the
 * figure that list gave) and the ones the app starts with from its cache. → the list, changed entries copied.
 */
export function withOwnContext(models = [], providers = []) {
  const byId = new Map((providers || []).map((p) => [p.id, p]));
  return models.map((m) => {
    const p = m?.source === 'custom' ? byId.get(m.providerId) : null;
    if (!p) return m;
    let out = m;
    const n = ownContext(p);
    if (n && m.limit?.context !== n) out = { ...out, limit: { ...(out.limit || {}), context: n } };
    // decision 507: the endpoint's Tools / Vision switches, where they decided it (the list said nothing), on a model
    // kept from an earlier list too – switched while the endpoint did not answer, they changed nothing
    const tools = p.tools !== false;
    if (m.switches?.tools && out.capabilities?.tools?.supported !== tools) out = { ...out, capabilities: { ...(out.capabilities || {}), tools: { supported: tools } } };
    const vision = !!p.vision;
    if (m.switches?.vision && (out.modalities?.input || []).some((x) => /image/.test(x)) !== vision) out = { ...out, modalities: { ...(out.modalities || {}), input: vision ? ['text', 'image/jpeg', 'image/png'] : ['text'] } };
    return out;
  });
}

export function modelAbilities(m = {}, p = {}) {
  const params = Array.isArray(m.supported_parameters) ? m.supported_parameters.map(String) : null;
  const caps = m.capabilities && typeof m.capabilities === 'object' ? m.capabilities : {};
  const inMods = m.architecture?.input_modalities || m.modalities?.input || (typeof m.architecture?.modality === 'string' ? m.architecture.modality.split('->')[0].split('+') : null);

  let tools = p.tools !== false;
  let toolsListed = true;
  if (params) tools = params.includes('tools');
  else if (typeof caps.function_calling === 'boolean') tools = caps.function_calling;
  else if (typeof caps.tools?.supported === 'boolean') tools = caps.tools.supported;
  else if (typeof caps.tool_call === 'boolean') tools = caps.tool_call;
  else toolsListed = false;

  let vision = !!p.vision;
  let visionListed = true;
  if (Array.isArray(inMods)) vision = inMods.some((x) => /image/i.test(String(x)));
  else if (typeof caps.vision === 'boolean') vision = caps.vision;
  else visionListed = false;

  let reasoning = false;
  if (params) reasoning = params.includes('reasoning') || params.includes('include_reasoning');
  else if (typeof caps.reasoning?.supported === 'boolean') reasoning = caps.reasoning.supported;
  else if (typeof caps.reasoning === 'boolean') reasoning = caps.reasoning;

  // decision 500: a context typed for the endpoint is what it is (the user knows the server they started); else the
  // model list's own figure, else the endpoint's field, else 32K
  const context = ownContext(p) || num(m.top_provider?.context_length) || num(m.context_length) || num(m.limit?.context) || num(m.context_window) || num(m.max_context_length) || num(m.max_model_len) || num(p.context) || 32768;
  const output = num(m.top_provider?.max_completion_tokens) || num(m.limit?.output) || num(m.max_output_tokens) || num(m.max_completion_tokens) || undefined;
  // which came from the endpoint's own switches (decision 507): they follow the switches on models kept from an earlier list
  return { tools, vision, reasoning, context, output, cost: modelCost(m), switches: { tools: !toolsListed, vision: !visionListed } };
}
