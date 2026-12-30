// Settings that are in the database and cannot be read (decision 760): a page that has empty ones never writes over them. Its own
// go under a name of their own, and into the old ones when those can be read again.
export const BESIDE = 'settings:new'; // { s: the settings, made: what the app put into them by itself }
const nameOf = (k, x) => (x?.id ?? x?.name) != null && `${k}:${x.id ?? x.name}`;
/** What is in the lists of these settings: characters, memories, lorebooks, endpoints… */
export const namesIn = (s) => Object.entries(s).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => nameOf(k, x)).filter(Boolean) : []));
/** The old settings, with what was added to the lists while they could not be read, and a key they do not have. */
export function withAdded(old, { s, made = [] }, keys = []) {
  const out = { ...old };
  const had = new Set([...namesIn(old), ...made]);
  for (const [k, v] of Object.entries(s)) {
    const more = Array.isArray(v) ? v.filter((x) => nameOf(k, x) && !had.has(nameOf(k, x))) : [];
    if (more.length) out[k] = [...(old[k] || []), ...more];
    else if (keys.includes(k) && v && !old[k]) out[k] = v;
  }
  return out;
}
