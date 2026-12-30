// Base64 ⇄ bytes, in one place. The line that stood in 17 files (bytes from atob through a function for each
// character) took a quarter of a second for 4 MB, on the thread that draws the app. The browser's own functions
// (Chrome 140 and up) take a few ms; an older WebView gets a plain loop. Numbers: research/bench/fast-base64/.

// Asked once, while the app starts: pdf.js brings its own, much slower ones for an older WebView the first time a PDF is
// read, and they look the same from then on.
const own = { from: !!Uint8Array.fromBase64, to: !!Uint8Array.prototype.toBase64 };

/** What atob takes, atob's errors too: line breaks and missing = are fine, the url-safe alphabet is not. → Uint8Array */
export function bytesFromB64(s) {
  if (own.from && typeof s === 'string' && Uint8Array.fromBase64) {
    try {
      return Uint8Array.fromBase64(s);
    } catch {
      // broken text: atob below says so, with the error the callers know
    }
  }
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** bytes: a Uint8Array. → base64, one line, with = at the end */
export function b64FromBytes(bytes) {
  // (nothing in it: also bytes handed to a worker, which toBase64 refuses and the loop calls empty)
  if (bytes.length && own.to && bytes.toBase64) return bytes.toBase64();
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
