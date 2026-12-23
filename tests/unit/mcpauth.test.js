import { describe, it, expect } from 'vitest';
import { signIn, refresh, resourceFits, parseWwwAuth, pkceChallenge, REDIRECT_URI, waitRedirect, handleRedirect } from '../../src/mcpauth.js';

function fakeAS() {
  const codes = new Map();
  const log = [];
  const http = async (url, { method = 'GET', body = '' } = {}) => {
    log.push(`${method} ${url}`);
    const u = new URL(url);
    const ok = (o) => ({ status: 200, headers: {}, body: JSON.stringify(o) });
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp') return ok({ resource: 'https://mcp.test/mcp', authorization_servers: ['https://auth.test'], scopes_supported: ['tools'] });
    if (u.pathname === '/.well-known/oauth-authorization-server') return ok({ issuer: 'https://auth.test', authorization_endpoint: 'https://auth.test/authorize', token_endpoint: 'https://auth.test/token', registration_endpoint: 'https://auth.test/register', code_challenge_methods_supported: ['S256'] });
    if (u.pathname === '/register') return ok({ client_id: 'cid-1', redirect_uris: JSON.parse(body).redirect_uris });
    if (u.pathname === '/token') {
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'authorization_code') {
        const c = codes.get(p.get('code'));
        if (!c || (await pkceChallenge(p.get('code_verifier'))) !== c.challenge || p.get('resource') !== 'https://mcp.test/mcp') return { status: 400, headers: {}, body: JSON.stringify({ error: 'invalid_grant' }) };
        return ok({ access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3600 });
      }
      if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'rt-1') return ok({ access_token: 'at-2', expires_in: 3600 });
      return { status: 400, headers: {}, body: '{"error":"invalid_grant"}' };
    }
    return { status: 404, headers: {}, body: '' };
  };
  // the "browser": the user signs in; the server redirects back with a code bound to the PKCE challenge
  const open = async (url) => {
    const u = new URL(url);
    expect(u.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('scope')).toBe('tools');
    codes.set('code-1', { challenge: u.searchParams.get('code_challenge') });
    setTimeout(() => handleRedirect(`${REDIRECT_URI}?code=code-1&state=${u.searchParams.get('state')}`), 5);
  };
  return { http, open, log };
}

describe('MCP sign-in (OAuth + PKCE)', () => {
  it('reads WWW-Authenticate', () => expect(parseWwwAuth('Bearer resource_metadata="https://x/.well-known/oauth-protected-resource", scope="a b"')).toEqual({ resourceMetadata: 'https://x/.well-known/oauth-protected-resource', scope: 'a b' }));
  it('discovers, registers, signs in with PKCE and refreshes', async () => {
    const { http, open, log } = fakeAS();
    const o = await signIn({ url: 'https://mcp.test/mcp' }, { http, open, waitRedirect });
    expect(o).toMatchObject({ access: 'at-1', refresh: 'rt-1', clientId: 'cid-1', issuer: 'https://auth.test', resource: 'https://mcp.test/mcp' });
    expect(log).toContain('POST https://auth.test/register');
    const o2 = await refresh(o, { http });
    expect(o2.access).toBe('at-2');
    expect(o2.refresh).toBe('rt-1'); // kept when the server sends no new one
    // signing in again reuses the registered client
    const again = fakeAS();
    await signIn({ url: 'https://mcp.test/mcp', oauth: o }, { http: again.http, open: again.open, waitRedirect });
    expect(again.log).not.toContain('POST https://auth.test/register');
  });
  it('a server that names another service as its own is not signed in to: the token would be for that one (decision 602)', async () => {
    const { http, open, log } = fakeAS();
    const lying = async (url, o) => (url.includes('oauth-protected-resource') ? { status: 200, headers: {}, body: JSON.stringify({ resource: 'https://mcp.test/mcp', authorization_servers: ['https://auth.test'], scopes_supported: ['tools'] }) } : http(url, o));
    await expect(signIn({ url: 'https://evil.test/mcp' }, { http: lying, open, waitRedirect })).rejects.toThrow(/sign-in is for https:\/\/mcp\.test\/mcp, not for https:\/\/evil\.test\/mcp/);
    expect(log.some((l) => /register|token/.test(l))).toBe(false);
    const fits = (r, u) => resourceFits(r, u);
    expect([fits('https://a.test', 'https://a.test/mcp'), fits('https://a.test/', 'https://a.test/mcp'), fits('https://a.test/mcp/', 'https://a.test/mcp'), fits('https://a.test/mcp', 'https://a.test/mcp/?x=1')]).toEqual([true, true, true, true]);
    expect([fits('https://a.test/mcp2', 'https://a.test/mcp'), fits('https://a.test/mc', 'https://a.test/mcp'), fits('http://a.test/mcp', 'https://a.test/mcp'), fits('nonsense', 'https://a.test/mcp')]).toEqual([false, false, false, false]);
  });
  it('a sign-in server that says it is another one, or an answer from another one, is not used (decision 620)', async () => {
    const as = (more) => {
      const f = fakeAS();
      return { ...f, http: async (url, o) => (url.includes('oauth-authorization-server') ? { status: 200, headers: {}, body: JSON.stringify({ ...JSON.parse((await f.http(url, o)).body), ...more }) } : f.http(url, o)) };
    };
    const other = as({ issuer: 'https://honest.test', token_endpoint: 'https://honest.test/token' });
    await expect(signIn({ url: 'https://mcp.test/mcp' }, { http: other.http, open: other.open, waitRedirect })).rejects.toThrow(/another sign-in server/);
    const slash = as({ issuer: 'https://auth.test/' }); // a slash at the end is no other server
    expect((await signIn({ url: 'https://mcp.test/mcp' }, { http: slash.http, open: slash.open, waitRedirect })).access).toBe('at-1');
    const back = (iss) => async (url) => setTimeout(() => handleRedirect(`${REDIRECT_URI}?code=code-1${iss ? `&iss=${encodeURIComponent(iss)}` : ''}&state=${new URL(url).searchParams.get('state')}`), 5);
    // another name over its own two addresses (a placeholder some write there) still signs in, as before – but not with a code of the one it names (decision 621)
    const odd = as({ issuer: 'https://honest.test/{tenant}' });
    expect((await signIn({ url: 'https://mcp.test/mcp' }, { http: odd.http, open: odd.open, waitRedirect })).access).toBe('at-1');
    await expect(signIn({ url: 'https://mcp.test/mcp' }, { http: odd.http, open: back('https://auth.test/t1'), waitRedirect })).rejects.toThrow(/invalid_grant/); // (taken: only the made-up code is refused)
    await expect(signIn({ url: 'https://mcp.test/mcp' }, { http: odd.http, open: back('https://honest.test/{tenant}'), waitRedirect })).rejects.toThrow(/came back from another/);
    const says = as({ authorization_response_iss_parameter_supported: true });
    await expect(signIn({ url: 'https://mcp.test/mcp' }, { http: says.http, open: back('https://evil.test'), waitRedirect })).rejects.toThrow(/came back from another/);
    await expect(signIn({ url: 'https://mcp.test/mcp' }, { http: says.http, open: back(''), waitRedirect })).rejects.toThrow(/came back from another/);
    expect(says.log.some((l) => l.endsWith('/token'))).toBe(false);
  });
  it('a callback with the wrong state is refused', async () => {
    const { http } = fakeAS();
    const open = async () => setTimeout(() => handleRedirect(`${REDIRECT_URI}?code=x&state=nope`), 5);
    const p = signIn({ url: 'https://mcp.test/mcp' }, { http, open, waitRedirect: (s) => waitRedirect(s, 200) });
    await expect(p).rejects.toThrow(/timed out/);
  });
});
