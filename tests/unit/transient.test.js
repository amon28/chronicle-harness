import { describe, it, expect } from 'vitest';
import { isTransientError, rateLimitNote } from '../../src/transient.js';

describe('which errors are retried', () => {
  it('retries provider hiccups, network and TLS read errors', () => {
    for (const m of ['HTTP 520', 'Failed to fetch', 'Network error', 'timed out', 'SSLProtocolException: Read error: ssl=0xb40: Failure in SSL library, usually a protocol error error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT', 'javax.net.ssl.SSLException: Connection reset', 'unexpected end of stream', '429 overloaded, retry shortly']) expect(isTransientError(new Error(m))).toBe(true);
  });
  it('does not retry auth, limits or bad requests', () => {
    for (const m of ['HTTP 401 Invalid credential', 'You hit a usage limit', '400 bad request', '403 forbidden']) expect(isTransientError(new Error(m))).toBe(false);
  });
});

import { parseHeaders } from '../../src/mcp.js';
describe('MCP extra headers', () => {
  it('reads "Name: value" lines or a JSON object, and ignores junk', () => {
    expect(parseHeaders('X-Api-Key: abc123\nnot a header\nAuthorization: Bearer x:y')).toEqual({ 'X-Api-Key': 'abc123', Authorization: 'Bearer x:y' });
    expect(parseHeaders('{"X-Key": "v", "bad name": "z"}')).toEqual({ 'X-Key': 'v' });
    expect(parseHeaders('')).toEqual({});
  });
});

// decision 488: the phone's TLS library's own words said plainly – and still tried again
describe('a damaged secure connection said plainly', async () => {
  const { plainNetworkError, isTransientError } = await import('../../src/transient.js');
  const raw = 'SSLProtocolException: Read error: ssl=0xb400007a4faf9a58: Failure in SSL library, usually a protocol error error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT (external/boringssl/src/crypto/fipsmodule/cipher/e_aes.cc.inc:862 0x788d6fff9a:0x00000000) error:1000008b:SSL routines:OPENSSL_internal:DECRYPTION_FAILED_OR_BAD_RECORD_MAC (external/boringssl/src/ssl/tls_record.cc:190 0x788d6fff9a:0x00000000)';
  it('BAD_RECORD_MAC: the network, what to do', () => {
    const t = plainNetworkError(raw, 'Anthropic');
    expect(t).toMatch(/^Network error: the connection to Anthropic was damaged on the way/);
    expect(t).toMatch(/Tap Retry; if it keeps happening on this Wi-Fi, try mobile data\.$/);
    expect(t).not.toContain('boringssl');
    expect(isTransientError(new Error(t))).toBe(true); // still tried again
  });
  it('a handshake a network intercepts; anything else is left as it is', () => {
    expect(plainNetworkError('SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found.')).toMatch(/could not be set up \(SSLHandshakeException\)\. A network that intercepts/);
    expect(plainNetworkError('SocketTimeoutException: timeout')).toBe('');
  });
});

describe('what a rate limit means (decision 503)', () => {
  const t = 'HTTP 429 – rate_limit_error: Rate limit exceeded (minute window). Retry after 26s.';
  it('is Go\'s only for a Go model', () => {
    expect(rateLimitNote({ id: 'glm-5' }, t)).toEqual({ go: true, text: expect.stringContaining('OpenCode Go usage limit') });
  });
  it('names a custom endpoint, Zen, or the provider, with the wait', () => {
    const c = rateLimitNote({ id: 'x', source: 'custom', providerName: 'My PC' }, t);
    expect(c.go).toBe(false);
    expect(c.text).toMatch(/^My PC is limiting .* not OpenCode Go\. Tap Retry in 26 s/);
    expect(rateLimitNote({ id: 'z', source: 'zen' }, 'HTTP 429').text).toMatch(/^OpenCode Zen .* Tap Retry in a moment/);
    expect(rateLimitNote(undefined, 'rate limit, try again in 2 minutes').text).toMatch(/^The provider .* in about 2 min/);
    expect(rateLimitNote({ id: 'y', source: 'custom' }, 'retry after 1500ms').text).toMatch(/^This endpoint .* in 2 s/);
  });
});
