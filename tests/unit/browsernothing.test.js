// Decision 697: a page that never came (on a Wi-Fi whose name lookups hung) is said to be that, with what the phone knows
// about its connection – not "The page moved to an address that is not allowed (not a web page)".
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { closeBrowser } from '../../src/browsercontrol.js';
import { runTool } from '../../src/tools.js';

const ID = 'nothing1';
let at, doc, comes, why, status, asked, closed;
// the phone: open answers after its 25 s without an error, whatever had come by then; the page is still the one before
const page = () => ({ url: at, title: at === 'about:blank' ? '' : 'Old page', text: at === 'about:blank' ? '' : 'the old text', textFrom: 0, textLen: 12, elements: [], scrollY: 0, pageHeight: 800, viewHeight: 800 });
beforeEach(async () => {
  at = 'about:blank';
  doc = 1000;
  comes = false;
  why = { online: true, login: false, valid: true, found: false, ms: 6000 };
  status = {};
  asked = [];
  closed = 0;
  globalThis.__ocmBrowser = {
    open: async ({ url }) => {
      if (comes instanceof Error) throw comes;
      if (comes) (at = url), doc++;
    },
    eval: async ({ js }) => (js === 'document.readyState' ? { value: '"complete"' } : js === 'performance.timeOrigin' ? { value: String(doc) } : { value: JSON.stringify(page()) }),
    status: async () => ({ url: at, title: '', error: null, httpStatus: 0, ...status }),
    netWhy: async (o) => (asked.push(o.host), why),
    close: async () => { closed++; at = 'about:blank'; },
  };
  await closeBrowser(ID);
  closed = 0;
});
afterEach(() => { delete globalThis.__ocmBrowser; });
const call = (args) => runTool({ name: 'browser', arguments: JSON.stringify(args) }, { convId: ID, workspace: { id: ID, files: {} }, settings: {}, vision: true });
const open = (url = 'https://www.wikipedia.org/') => call({ action: 'open', url });

describe('a page that did not come', () => {
  it('is not "an address that is not allowed"', async () => {
    const r = await open();
    expect(r.ok).toBe(false);
    expect(r.result).not.toMatch(/not allowed/);
    expect(r.result).toMatch(/did not load/);
    expect(asked).toEqual(['www.wikipedia.org']);
  });
  it('says that the name was not found', async () => {
    expect((await open()).result).toMatch(/www\.wikipedia\.org.*name servers.*did not answer/s);
    why = { online: true, login: false, valid: true, found: false, ms: 40 };
    expect((await open()).result).toMatch(/did not find the name www\.wikipedia\.org/);
  });
  it('says that there is no connection, or that a login page waits', async () => {
    why = { online: false };
    expect((await open()).result).toMatch(/no internet connection/);
    why = { online: true, login: true, valid: false, found: false, ms: 6000 };
    expect((await open()).result).toMatch(/login page/);
    why = { online: true, login: false, valid: false, found: true, ms: 10 };
    expect((await open()).result).toMatch(/no internet behind/);
  });
  it('the name was found but nothing came; and a phone that cannot say why', async () => {
    why = { online: true, login: false, valid: true, found: true, ms: 10 };
    expect((await open()).result).toMatch(/was found, but nothing came/);
    globalThis.__ocmBrowser.netWhy = async () => { throw new Error('no'); };
    const r = await open();
    expect(r.result).toMatch(/did not load/);
    expect(r.result).not.toMatch(/not allowed|undefined|null/);
  });
  it('the page from before is not shown as the new one', async () => {
    comes = true;
    expect((await open('https://old.example.com/')).ok).toBe(true);
    comes = false;
    const r = await open('https://www.wikipedia.org/');
    expect(r.ok).toBe(false);
    expect(r.result).not.toMatch(/the old text/);
    expect(r.result).toMatch(/did not load/);
  });
  it('a place on the same page is no new page, and that is fine', async () => {
    comes = true;
    await open('https://old.example.com/a');
    globalThis.__ocmBrowser.open = async ({ url }) => { at = url; };
    expect((await open('https://old.example.com/a#part')).ok).toBe(true);
  });
  it('an error from the phone gets the reason too', async () => {
    comes = new Error('Could not open the page: net::ERR_NAME_NOT_RESOLVED');
    why = { online: true, login: true, valid: false, found: false, ms: 30 };
    const r = await open();
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/ERR_NAME_NOT_RESOLVED/);
    expect(r.result).toMatch(/login page/);
  });
  it('an address that is a file to download is not "nothing"', async () => {
    let told = false;
    globalThis.__ocmBrowser.status = async () => (told ? { url: at, title: '', error: null, httpStatus: 0 } : ((told = true), { url: at, title: '', error: null, httpStatus: 0, download: { url: 'https://x.example.com/a.zip', name: 'a.zip', mime: 'application/zip', size: 5 } }));
    const r = await open('https://x.example.com/a.zip');
    expect(r.result).toMatch(/a\.zip/);
    expect(r.result).not.toMatch(/did not load|not allowed/);
  });
  it('a page that later goes to about:blank by itself is still closed', async () => {
    comes = true;
    await open('https://old.example.com/');
    at = 'about:blank';
    expect((await call({ action: 'read' })).result).toMatch(/moved to an address that is not allowed/);
  });
  it('the next action tries the page again', async () => {
    await open();
    comes = true;
    const r = await call({ action: 'read' });
    expect(r.ok).toBe(true);
    expect(at).toBe('https://www.wikipedia.org/');
  });
  it('a 404 without a page is still said as that', async () => {
    status = { httpStatus: 404 };
    expect((await open()).result).toMatch(/HTTP 404/);
  });
});
