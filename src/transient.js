// Which request errors are worth trying again (provider hiccups, network and TLS read errors) and which are not.
export const OVERLOADED_RX = /overloaded|upstream request failed|retry shortly|temporarily unavailable/i;
/**
 * The provider is busy. Not when it refused the request itself (HTTP 4xx other than 429): "Upstream request failed:
 * [unsupported_parameter] … min_p" is a bad request that fails the same way every time (decision 286).
 */
export const isOverloaded = (t) => OVERLOADED_RX.test(String(t || '')) && !/HTTP 4(?!29)\d\d\b/.test(String(t || ''));
/** Errors worth retrying: the provider's 5xx / Cloudflare errors and network hiccups (not auth, limits or bad requests). */
export function isTransientError(e) {
  const t = String(e?.message || e);
  if (isOverloaded(t)) return true; // 429 "overloaded": the provider is busy, not your limit
  if (/usage limit|FreeUsageLimit|AuthError|Invalid (credential|API)|not available in your country|\b(400|401|402|403|404|413|422|429)\b/i.test(t)) return false;
  return /HTTP 5\d\d\b|Failed to fetch|Network error|network|timed? ?out|ECONN|ETIMEDOUT|socket|stream (ended|closed)|load failed|SSL|TLS|BAD_DECRYPT|BAD_RECORD_MAC|Connection (reset|closed|abort)|unexpected end of stream|handshake|EOFException|Read error/i.test(t);
}

/**
 * A network error said plainly (decision 488), or '' when it is not one of these. The phone's TLS library's own words
 * (SSLProtocolException … DECRYPTION_FAILED_OR_BAD_RECORD_MAC, BAD_DECRYPT) were shown as they came: a screenful of
 * OpenSSL that says nothing of what to do. It means the encrypted data arrived altered – the network, not the provider
 * or the app. Still read as a network error (isTransientError): it is tried again.
 */
export function plainNetworkError(t, who = 'the provider') {
  const s = String(t || '');
  if (/BAD_RECORD_MAC|DECRYPTION_FAILED|BAD_DECRYPT/i.test(s))
    return `Network error: the connection to ${who} was damaged on the way – the encrypted data arrived altered (BAD_RECORD_MAC). That is the network, not ${who} or the app: usually unsteady Wi-Fi, or a switch between Wi-Fi and mobile data while the reply came. Tap Retry; if it keeps happening on this Wi-Fi, try mobile data.`;
  if (/SSLHandshakeException|CertPathValidator|Trust anchor/i.test(s)) return `Network error: a secure connection to ${who} could not be set up (${s.match(/SSLHandshakeException|CertPathValidator\w*|Trust anchor[^.)]*/i)[0]}). A network that intercepts secure connections (some public Wi-Fi, a work network) does this – try another network.`;
  return '';
}

/**
 * What a "429 / rate limit" error means for this model (decision 503). Every one was read as an OpenCode Go usage
 * limit, a custom endpoint's per-minute limit too ("Rate limit exceeded (minute window). Retry after 26s." → "You hit
 * an OpenCode Go usage limit"). `go` is true only for an OpenCode Go model: only then is Go's usage asked and a
 * resume planned at its reset.
 */
export function rateLimitNote(m, t) {
  const s = String(t || '');
  const wait = s.match(/(?:retry|try again)\s+(?:after|in)\s+(\d+(?:\.\d+)?)\s*(s|sec|seconds?|ms|m|min|minutes?)\b/i);
  let when = 'in a moment';
  if (wait) {
    const n = Number(wait[1]), u = wait[2].toLowerCase();
    const sec = u === 'ms' ? n / 1000 : u.startsWith('m') ? n * 60 : n;
    when = sec < 90 ? `in ${Math.max(1, Math.ceil(sec))} s` : `in about ${Math.ceil(sec / 60)} min`;
  }
  if (m && !m.source) return { go: true, text: 'You hit an OpenCode Go usage limit — open the menu to see when it resets.' };
  const who = m?.source === 'custom' ? m.providerName || 'This endpoint' : m?.source === 'zen' ? 'OpenCode Zen' : 'The provider';
  return { go: false, text: `${who} is limiting how often it can be asked – its own limit, not OpenCode Go. Tap Retry ${when}, or switch model.` };
}
