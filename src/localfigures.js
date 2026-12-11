// Decision 353: the line under an on-device model's reply. No usage comes from a server for it, so the engine's own
// figures (llama.cpp's or LiteRT-LM's, from its "done") are kept with the reply and shown as a server's are.

/**
 * One round's figures added to what the reply has: tokens in and out as a server's usage, and `local` – the writing
 * time (tokens ÷ the engine's own tok/s, so tool rounds add up), the reading speed, the wait for the first token, the
 * guesses taken and where it ran.
 */
export function withLocalFigures(u = {}, info = {}) {
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const out = num(info.tokens);
  const tps = num(info.decodeTps);
  const prev = u.usage || {};
  const lo = u.local || {};
  return {
    ...u,
    usage: {
      ...prev,
      ...(num(info.prompt) || prev.prompt_tokens != null ? { prompt_tokens: (prev.prompt_tokens || 0) + num(info.prompt) } : {}),
      completion_tokens: (prev.completion_tokens || 0) + out,
    },
    local: {
      out: (lo.out || 0) + (tps ? out : 0),
      sec: (lo.sec || 0) + (tps && out ? out / tps : 0),
      read: num(info.prefillTps) || lo.read || 0,
      ttft: lo.ttft ?? (num(info.ttft) || undefined),
      drafted: (lo.drafted || 0) + num(info.drafted),
      accepted: (lo.accepted || 0) + num(info.accepted),
      where: /^gpu/i.test(info.backend || '') ? 'GPU' : /^npu/i.test(info.backend || '') ? 'NPU' : info.backend ? 'CPU' : lo.where,
    },
  };
}

/** The parts of the line: "22.5 tok/s", "read 176 tok/s", "0.4 s to first", "47 of 90 guesses", "GPU". */
export function localParts(lo) {
  const parts = [];
  if (!lo) return parts;
  const tps = lo.sec > 0 ? lo.out / lo.sec : 0;
  const fix = (v) => v.toFixed(v < 10 ? 1 : 0);
  if (tps > 0) parts.push(`${tps.toFixed(tps < 100 ? 1 : 0)} tok/s`); // as the speed test says it (27.9)
  if (lo.read > 0) parts.push(`read ${fix(lo.read)} tok/s`);
  if (lo.ttft >= 0.05) parts.push(`${lo.ttft.toFixed(1)} s to first`);
  if (lo.drafted > 0) parts.push(`${lo.accepted} of ${lo.drafted} guesses`);
  if (lo.where) parts.push(lo.where);
  return parts;
}
