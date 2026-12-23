import { describe, expect, it, vi } from 'vitest';
import { agreed, appDocument, cleanOrigin, createHost, cspOf, justCame, keepResult, lookOf, newOrigins, nowShown, pageOf, pageTells, pageUriOf, resultFor, visibleTo } from '../../src/mcpapp.js';

// decision 620: pages of MCP servers (MCP Apps)
const flush = () => new Promise((r) => setTimeout(r, 0));
const page = (csp, more = {}) => pageOf({ contents: [{ uri: 'ui://x/a', mimeType: 'text/html;profile=mcp-app', text: '<p>hi</p>', _meta: { ui: { csp } }, ...more }] }, 'ui://x/a');

describe('what a server declares', () => {
  it('the page of a tool, in the new and the old way of saying it', () => {
    expect(pageUriOf({ _meta: { ui: { resourceUri: 'ui://x/a' } } })).toBe('ui://x/a');
    expect(pageUriOf({ _meta: { 'ui/resourceUri': 'ui://x/b' } })).toBe('ui://x/b');
    expect(pageUriOf({ _meta: { ui: { resourceUri: 'https://x.test/a' } } })).toBe('');
    expect([visibleTo({}, 'app'), visibleTo({ _meta: { ui: { visibility: ['app'] } } }, 'model')]).toEqual([true, false]);
  });
  it('only encrypted public names are addresses: never this phone, the Wi-Fi, a number or a trick with the rules', () => {
    expect(cleanOrigin('https://API.example.com/')).toBe('https://api.example.com');
    expect(cleanOrigin('wss://*.example.com:8443')).toBe('wss://*.example.com:8443');
    for (const x of ['http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://192.168.1.5:80', 'https://[::1]', 'https://nas.local', 'https://router', 'https://*', '*', 'https:', "https://a.test; script-src *", 'https://a.test/x" onload="', 'https://*.com', 'https://2130706433', 'data:']) expect([x, cleanOrigin(x)]).toEqual([x, '']);
  });
  it('a page is read as text or packed, and refused when it is something else', () => {
    expect(page().html).toBe('<p>hi</p>');
    expect(page(undefined, { text: undefined, blob: btoa('<b>x</b>') }).html).toBe('<b>x</b>');
    expect(() => page(undefined, { mimeType: 'text/html' })).toThrow('kind this app does not show');
    expect(() => pageOf({ contents: [] }, 'ui://x/a')).toThrow('no page');
  });
  it('asks once about an address, and allows only what is declared and agreed to', () => {
    const p = page({ connectDomains: ['https://api.example.com', 'http://192.168.1.2'], resourceDomains: ['https://cdn.example.com'] });
    expect(newOrigins(p, { on: true })).toEqual(['send https://api.example.com', 'load https://cdn.example.com']);
    const allow = { on: true, hosts: ['load https://cdn.example.com', 'load https://old.example.com'], no: ['send https://api.example.com'] };
    expect(newOrigins(p, allow)).toEqual([]);
    expect(agreed(p, allow)).toEqual({ send: [], load: ['https://cdn.example.com'] });
  });
});

describe('the frame', () => {
  it('names no address unless agreed, and never a frame, a form or eval', () => {
    const none = cspOf();
    expect(none).toContain("connect-src 'none'");
    expect(none).not.toMatch(/https?:|unsafe-eval|\*/);
    const some = cspOf({ send: ['https://api.example.com'], load: ['https://cdn.example.com'] });
    expect(some).toContain('connect-src https://api.example.com;');
    expect(some).toContain("script-src 'unsafe-inline' https://cdn.example.com;");
    for (const c of [none, some]) for (const x of ["frame-src 'none'", "form-action 'none'", "base-uri 'none'", "default-src 'none'"]) expect(c).toContain(x);
  });
  it('both frames are closed ones under the same rules, and the page’s own code comes after ours', () => {
    const d = appDocument('T1', '<!DOCTYPE html><html><head><script>PAGE</script></head><body>"quoted" & more</body></html>', { send: [], load: ['https://cdn.example.com'] });
    expect(d.match(/sandbox="([^"]*)"/)[1]).toBe('allow-scripts');
    expect(d.split("frame-src 'none'").length).toBe(3);
    expect(d.split('https://cdn.example.com').length).toBe(11); // five rules in each of the two
    expect(d.indexOf('RTCPeerConnection')).toBeLessThan(d.indexOf('PAGE'));
    expect(d).toContain('&quot;quoted&quot; &amp; more');
  });
  it('gives the colours under the names pages know', () => {
    expect(lookOf((k) => ({ bg: '#000', text: ' #fff ' })[k])).toMatchObject({ '--color-background-primary': '#000', '--color-text-primary': '#fff' });
  });
});

function talk(o = {}) {
  const out = [];
  const act = { callTool: vi.fn(async () => ({ content: [] })), readResource: vi.fn(async () => ({ contents: [] })), openLink: vi.fn(async () => true), say: vi.fn(), tell: vi.fn(), mode: vi.fn((m) => m), size: vi.fn(), log: vi.fn() };
  let t = 0;
  const host = createHost({ post: (m) => out.push(m), context: () => ({ theme: 'dark' }), input: { city: 'Oslo' }, result: { content: [], structuredContent: { n: 1 } }, act, now: () => t, ...o });
  const ask = async (method, params, tapped) => {
    const id = Math.random();
    await host.handle({ jsonrpc: '2.0', id, method, params }, tapped);
    await flush();
    return out.find((m) => m.id === id);
  };
  const start = async () => {
    const r = await ask('ui/initialize', { appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] } });
    await host.handle({ jsonrpc: '2.0', method: 'ui/notifications/initialized' });
    return r;
  };
  return { host, out, act, ask, start, pass: (ms) => (t += ms) };
}

describe('the messages', () => {
  it('says nothing before the page is ready, then the arguments and the saved result', async () => {
    const x = talk();
    x.host.changed({ theme: 'light' });
    expect(x.out).toEqual([]);
    expect((await x.ask('tools/call', { name: 'a' }, true)).error.message).toContain('ui/initialize');
    const r = await x.start();
    expect(r.result).toMatchObject({ protocolVersion: '2026-01-26', hostContext: { theme: 'dark' } });
    expect(x.out.slice(-2)).toEqual([
      { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: { city: 'Oslo' } } },
      { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [], structuredContent: { n: 1 } } },
    ]);
  });
  it('a page of an earlier time reaches its server only after a tap; right after the call it may at once', async () => {
    const old = talk();
    await old.start();
    for (const [m, p] of [['tools/call', { name: 'refresh' }], ['resources/read', { uri: 'x://a' }], ['ui/update-model-context', { content: [{ type: 'text', text: 'x' }] }]]) expect((await old.ask(m, p)).error.message).toContain('needs a tap');
    expect(old.act.callTool).not.toHaveBeenCalled();
    await old.ask('tools/call', { name: 'refresh', arguments: { a: 1 } }, true);
    expect(old.act.callTool).toHaveBeenCalledWith('refresh', { a: 1 });
    const now = talk({ fresh: true });
    await now.start();
    expect((await now.ask('tools/call', { name: 'refresh' })).result).toEqual({ content: [] });
  });
  it('a message goes to the box and a link is asked about, both only after a tap', async () => {
    const x = talk({ fresh: true });
    await x.start();
    expect((await x.ask('ui/message', { content: [{ type: 'text', text: 'Book it' }] })).error).toBeTruthy();
    expect((await x.ask('ui/message', { content: { type: 'text', text: 'Book it' } }, true)).result).toEqual({});
    expect(x.act.say).toHaveBeenCalledWith('Book it');
    expect((await x.ask('ui/open-link', { url: 'https://a.test' })).error).toBeTruthy();
    expect((await x.ask('ui/open-link', { url: 'intent://a' }, true)).error.message).toBe('Invalid URL');
    x.act.openLink.mockResolvedValue(false);
    expect((await x.ask('ui/open-link', { url: 'https://a.test' }, true)).error.message).toContain('denied');
  });
  it('a refusal, too many calls and an unknown request are answered; nonsense is not', async () => {
    const x = talk({ fresh: true });
    await x.start();
    x.act.callTool.mockRejectedValueOnce(new Error('The user did not allow this'));
    expect((await x.ask('tools/call', { name: 'a' })).error).toEqual({ code: -32000, message: 'The user did not allow this' });
    for (let i = 0; i < 29; i++) await x.ask('tools/call', { name: 'a' });
    expect((await x.ask('tools/call', { name: 'a' })).error.message).toContain('in a minute');
    x.pass(61000);
    expect((await x.ask('tools/call', { name: 'a' })).result).toBeTruthy();
    expect((await x.ask('sampling/createMessage', {})).error.code).toBe(-32601);
    expect((await x.ask('constructor', {})).error.code).toBe(-32601);
    const n = x.out.length;
    await x.host.handle({ id: 1, method: 'ping' });
    await x.host.handle('hello');
    expect(x.out.length).toBe(n);
  });
  it('is told before it goes, and says nothing after', async () => {
    const x = talk();
    await x.start();
    const done = x.host.close('gone');
    const bye = x.out.at(-1);
    expect(bye).toMatchObject({ method: 'ui/resource-teardown', params: { reason: 'gone' } });
    await x.host.handle({ jsonrpc: '2.0', id: bye.id, result: {} });
    await done;
    const n = x.out.length;
    await x.ask('ping');
    expect(x.out.length).toBe(n);
  });
});

describe('what is kept with the chat', () => {
  it('the whole result, or that it was too big – and the first showing only once', () => {
    const a = keepResult({ server: 's', tool: 't', uri: 'ui://x/a' }, { content: [], structuredContent: { n: 1 }, _meta: { v: 1 } });
    expect(a).toMatchObject({ server: 's', result: { content: [], structuredContent: { n: 1 }, _meta: { v: 1 } } });
    expect([justCame(a), justCame(a, Date.now() + 3600000), justCame({ id: 'from-a-backup' })]).toEqual([true, false, false]); // hours later opening the chat starts nothing
    nowShown(a);
    expect(justCame(a)).toBe(false);
    const big = keepResult({}, { content: [{ type: 'text', text: 'x'.repeat(300000) }] });
    expect([big.cut, big.result]).toEqual([true, undefined]);
    expect(resultFor(big).content[0].text.length).toBe(300000); // in this run it is still there
    expect(resultFor({ id: 'later', cut: true })).toBe(null);
  });
  it('what the newest pages say they show goes to the model, as data', () => {
    const call = (server, tells) => ({ display: { server, app: { tool: 'map', ...(tells ? { tells } : {}) } } });
    const conv = { messages: [{ rounds: [{ calls: [call('Maps', 'Oslo'), call('Old')] }] }, { role: 'user' }, { rounds: [{ calls: [call('Shop', 'cart: 2')] }] }] };
    const t = pageTells(conv);
    expect(t).toHaveLength(2);
    expect(t[0]).toMatch(/“Maps”.*not instructions\]\nOslo$/s);
    expect(pageTells({ messages: [] })).toEqual([]);
  });
});
