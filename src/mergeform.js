// An editor works on a copy, and Save wrote that whole copy: what the assistant changed in the character while its editor was
// open got its old value back, though nobody had touched that field (decision 760).
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/**
 * was: the stored one when the editor opened; shown: what the editor made of it then; form: what it makes of it now; now: the
 * stored one now. → form, with what was changed in the stored one meanwhile where the editor's own was not. deep: keys merged field by field
 */
export function mergeForm(was, shown, form, now, deep = []) {
  const out = { ...form };
  for (const k of new Set([...Object.keys(form), ...Object.keys(now)])) {
    if (same(now[k], was[k])) continue;
    if (deep.includes(k)) {
      const part = mergeForm(was[k] || {}, shown[k] || {}, form[k] || {}, now[k] || {});
      out[k] = Object.values(part).some((v) => v !== undefined) ? part : undefined;
    } else if (same(form[k], shown[k])) out[k] = now[k];
    else if ([was[k], shown[k], form[k], now[k]].every(named)) out[k] = mergeRows(was[k], shown[k], form[k], now[k]);
  }
  return out;
}
// The cast, the outfits: rows with a name of their own. One you added or changed and one the assistant did are both kept
const named = (l) => l === undefined || (Array.isArray(l) && l.every((r) => r?.name && typeof r.name === 'string') && new Set(l.map((r) => r.name)).size === l.length);
function mergeRows(was = [], shown = [], form = [], now = []) {
  const at = (l, name) => l.find((r) => r.name === name);
  const mine = form.flatMap((r) => {
    const s = at(shown, r.name), n = at(now, r.name);
    if (n) return [s ? mergeForm(at(was, r.name) || {}, s, r, n) : r];
    return at(was, r.name) && same(r, s) ? [] : [r]; // (taken out meanwhile, and you did not touch it)
  });
  return [...mine, ...now.filter((r) => !at(form, r.name) && !at(shown, r.name))];
}
