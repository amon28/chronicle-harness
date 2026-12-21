// Decision 533: the assistant's browser and the ad blocker – brought up to date before a page opens, adblock:false
// opens one without it, and what it kept out is said once
import { describe, it, expect, beforeEach } from 'vitest';
import { runBrowser, setAdblockSync, closeBrowser, browserDefs } from '../../src/browsercontrol.js';

let opened, blockedNow, order;
beforeEach(() => {
  opened = [];
  order = [];
  blockedNow = 0;
  globalThis.__ocmBrowser = {
    open: async (o) => (order.push('open'), opened.push(o)),
    status: async () => ({ url: 'https://news.alex.dev/', title: 'News', httpStatus: 200, adBlocked: blockedNow }),
    eval: async ({ js }) => (js === 'document.readyState' ? { value: '"complete"' } : { value: JSON.stringify({ url: 'https://news.alex.dev/', title: 'News', text: 'Today', textFrom: 0, textLen: 5, elements: [], scrollY: 0, pageHeight: 800, viewHeight: 800 }) }),
    close: async () => {},
    screenshot: async () => ({ base64: '' }),
  };
});

describe('the ad blocker in the browser tool', () => {
  it('is brought up to date before the page opens, and the result says how much it kept out', async () => {
    setAdblockSync(async () => order.push('sync'));
    blockedNow = 14;
    const r = await runBrowser({ action: 'open', url: 'https://news.alex.dev/' }, { convId: 'ab1' });
    expect(order).toEqual(['sync', 'open']);
    expect(opened[0].adblock).toBeUndefined(); // on, as always
    expect(r.result).toContain('[Ad blocker: 14 ad and tracker requests were not loaded on this page. If something the page needs is missing');
    expect(r.result).toContain('adblock: false');
    await closeBrowser('ab1');
  });
  it('adblock:false opens the page without it; nothing kept out, nothing said', async () => {
    setAdblockSync(null);
    const r = await runBrowser({ action: 'open', url: 'https://news.alex.dev/', adblock: false }, { convId: 'ab2' });
    expect(opened[0].adblock).toBe(false);
    expect(r.result).not.toContain('Ad blocker');
    await closeBrowser('ab2');
  });
  it('the tool says what adblock does', () => {
    const p = browserDefs()[0].function.parameters.properties;
    expect(p.adblock.type).toBe('boolean');
    expect(p.adblock.description).toMatch(/without the ad blocker/);
  });
});
