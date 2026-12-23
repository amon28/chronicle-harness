// "Pictures from the web: loaded when tapped" (decisions 413, 605). Pure: which addresses of a picture, a video or a
// sound lead to another site.

/** An address that would be asked from another site → it, in full; anything on this phone (data:, blob:, the app itself) → ''. */
export function webAddress(src, base = 'https://localhost/') {
  try {
    // read by URL, as the browser does: "//site/x.png", "\\site\x.png" and "ht<line break>tps:" lead out too
    const u = new URL(String(src || ''), base);
    return /^https?:$/.test(u.protocol) && u.host !== new URL(base).host ? u.href : '';
  } catch {
    return '';
  }
}

/** Every address on the web in these src, srcset and poster values, each once. */
export const webAddresses = (values, base) => [...new Set(values.flatMap((v) => [webAddress(v, base), ...String(v || '').split(/[\s,]+/).map((x) => x && webAddress(x, base))]).filter(Boolean))];
