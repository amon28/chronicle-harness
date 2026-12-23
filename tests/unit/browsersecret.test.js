import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { closeBrowser, runBrowser } from '../../src/browsercontrol.js';
import { setAgentKeys } from '../../src/agentkeys.js';

// Decision 597: a saved password is typed only on its own site, and not where a script of the agent could read it back
const ID = 'secret1';
const V = 'hunter2hunter2';
let url;
let seen;
let real; // where the phone's browser says it is
const ctx = { convId: ID, ask: async () => 'Allow in this chat', keys: { granted: () => true, grant() {} } };
const go = (args) => runBrowser(args, ctx);
const typed = () => seen.filter((js) => js.includes(V));
beforeEach(async () => {
  url = '';
  real = '';
  seen = [];
  globalThis.__ocmBrowser = {
    open: async (a) => { url = a.url; },
    status: async () => ({ url: real || url }),
    route: async () => ({}),
    eval: async ({ js }) => {
      seen.push(js);
      if (js === 'document.readyState') return { value: '"complete"' };
      if (js.includes('window.__ocmE={done:false}')) return { value: '"started"' };
      if (js.includes('JSON.stringify(window.__ocmE||{})')) return { value: JSON.stringify(JSON.stringify({ done: true, v: '1' })) };
      return { value: JSON.stringify({ url, title: 'T', text: 'hello', textFrom: 0, textLen: 5, elements: [], scrollY: 0, pageHeight: 800, viewHeight: 800 }) };
    },
    close: async () => {},
  };
  setAgentKeys([{ id: 'p', kind: 'password', name: 'shop', hosts: ['shop.example.com'], value: V }]);
  await closeBrowser(ID);
});
afterEach(() => {
  setAgentKeys([]);
  delete globalThis.__ocmBrowser;
});
const type = { action: 'type', selector: '#pw', secret: 'shop' };

describe('typing a saved password', () => {
  it('on its site; then no script until the page is opened again', async () => {
    await go({ action: 'open', url: 'https://shop.example.com/login' });
    await go(type);
    expect(typed()).toHaveLength(1);
    expect(typed()[0]).toContain('typeSecret');
    await expect(go({ action: 'eval', script: 'document.querySelector("#pw").value' })).rejects.toThrow(/no script runs/);
    await go({ action: 'reload' });
    await go({ action: 'eval', script: '1' });
  });
  it('is made a password field again before a picture or a PDF; none when the page itself shows it (decision 602)', async () => {
    let shown = false;
    const order = [];
    const ev = globalThis.__ocmBrowser.eval;
    globalThis.__ocmBrowser.eval = async (a) => (a.js.includes(';try{window.__ocmB.hideSecret()') ? (order.push('hide'), { value: JSON.stringify({ shown }) }) : ev(a));
    globalThis.__ocmBrowser.screenshot = async () => (order.push('picture'), { base64: 'AAAA', width: 1, height: 1 });
    globalThis.__ocmBrowser.pdf = async () => (order.push('pdf'), { base64: 'AAAA', pages: 1 });
    await go({ action: 'open', url: 'https://shop.example.com/login' });
    await go({ action: 'screenshot' }).catch(() => {});
    expect(order).not.toContain('hide'); // nothing secret on this page
    await go(type);
    order.length = 0;
    await go({ action: 'screenshot' }).catch(() => {});
    expect(order.slice(0, 2)).toEqual(['hide', 'picture']);
    order.length = 0;
    await go({ action: 'pdf', full: false }).catch(() => {});
    expect(order.slice(0, 2)).toEqual(['hide', 'pdf']);
    shown = true;
    order.length = 0;
    await expect(go({ action: 'screenshot' })).rejects.toThrow(/shows the saved password/);
    await expect(go({ action: 'pdf', full: false })).rejects.toThrow(/shows the saved password/);
    expect(order).toEqual(['hide', 'hide']);
  });
  it('not on another site, also when the page only claims to be it', async () => {
    await go({ action: 'open', url: 'https://shop.example.com/login' });
    real = 'https://evil.com/';
    await expect(go(type)).rejects.toThrow(/only for https:\/\/shop\.example\.com/);
    expect(typed()).toHaveLength(0);
  });
  it('not after a script or a made-up answer', async () => {
    await go({ action: 'open', url: 'https://shop.example.com/login' });
    await go({ action: 'eval', script: '1' });
    await expect(go(type)).rejects.toThrow(/eval was used/);
    await go({ action: 'route', routes: [{ pattern: 'shop.example.com', body: '<input type=password>' }] });
    await go({ action: 'open', url: 'https://shop.example.com/login' });
    await expect(go(type)).rejects.toThrow(/route was used/);
    expect(typed()).toHaveLength(0);
  });
});
