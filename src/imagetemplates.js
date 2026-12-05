// Saved prompts in the Image Studio (decision 366): what is kept, checked, and how the list changes. The sheet is
// src/app/templates-ui.js.
import { cleanParams } from "./imageparams.js";

export const MAX_TEMPLATES = 100;
export const THUMB = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]{1,40000}$/;

/** A saved prompt as kept: only these fields, each checked (a backup from elsewhere is not trusted). */
export function cleanTemplate(t = {}) {
  if (!t || typeof t !== "object") return null;
  const name =
    typeof t.name === "string"
      ? t.name.replace(/\s+/g, " ").trim().slice(0, 60)
      : "";
  if (!name) return null;
  const out = {
    id:
      typeof t.id === "string" && /^[0-9a-z]{4,20}$/.test(t.id)
        ? t.id
        : newId(),
    name,
    at: Number.isFinite(t.at) ? t.at : Date.now(),
    params: cleanParams(t.params || {}),
  };
  if (typeof t.thumb === "string" && THUMB.test(t.thumb)) out.thumb = t.thumb;
  return out;
}
const newId = () =>
  Date.now().toString(36) +
  Math.floor(Math.random() * 1296)
    .toString(36)
    .padStart(2, "0");

/**
 * The list with this one saved, newest first: a name already there (in any case) is replaced, keeping its id. More
 * than MAX_TEMPLATES: the oldest go.
 */
export function withTemplate(list, t) {
  const c = cleanTemplate(t);
  if (!c) return list;
  const same = list.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
  return [same ? { ...c, id: same.id } : c, ...list.filter((x) => x !== same)].sort((a, b) => b.at - a.at).slice(0, MAX_TEMPLATES);
}

/** A saved prompt's settings in one line: "NovaAnime · 768 × 768 · 16 steps · CFG 2 · ER-SDE · seed 42". */
export function templateLine(p, samplerName = (s) => s) {
  const bits = [];
  if (p.model) bits.push(p.model);
  if (p.width && p.height) bits.push(`${p.width} × ${p.height}`);
  if (p.steps) bits.push(`${p.steps} steps`);
  if (p.cfg != null) bits.push(`CFG ${p.cfg}`);
  if (p.sampler) bits.push(samplerName(p.sampler));
  bits.push(p.seed != null ? `seed ${p.seed}` : "a new seed each time");
  return bits.join(" · ");
}
