import { describe, it, expect, beforeEach } from 'vitest';
import { closeBrowser, saveToPath, dataUrlFile, pageFileName } from '../../src/browsercontrol.js';
import { PAGE_SCRIPT } from '../../src/pagescript.js';
import { runTool } from '../../src/tools.js';

// Harness report (decision 379): a file a page script made could not be kept. A blob download started from eval was
// not caught, download refused blob: addresses, and eval's result was cut at 20000 characters with no way to get the
// rest. Now eval reports the downloads its script started, download reads the open page's blob: (and data:) files,
// and eval's save_to writes the whole value to a workspace file.
const ID = 'pagefiles1';
let status, page;
const J = (x) => ({ value: JSON.stringify(JSON.stringify(x)) });
beforeEach(async () => {
  status = { url: '', title: '', error: null, httpStatus: 200 };
  ws = { id: ID, files: {} };
  // the fake page: what a script did (its value, the downloads it started, a blob it holds)
  page = { script: null, E: {}, EF: null, downloads: [], blobs: {}, FF: null };
  globalThis.__ocmBrowser = {
    open: async (a) => { status.url = a.url; },
    eval: async ({ js }) => {
      const b = js.startsWith(PAGE_SCRIPT) ? js.slice(PAGE_SCRIPT.length) : js;
      if (js === 'document.readyState') return { value: '"complete"' };
      if (b.includes('window.__ocmE={done:false}')) {
        const r = page.script(b);
        const t = JSON.stringify(r.v ?? null);
        if (b.includes('window.__ocmEF=typeof v')) page.EF = typeof r.v === 'string' ? r.v : JSON.stringify(r.v ?? null, null, 2);
        page.E = { done: true, v: t.slice(0, 20000), cut: t.length > 20000, n: page.EF ? page.EF.length : 0 };
        if (r.err) page.E = { done: true, err: r.err };
        page.downloads.push(...(r.downloads || []));
        return { value: '"started"' };
      }
      if (b.includes('JSON.stringify(window.__ocmE||{})')) return J(page.E);
      if (b.includes('(window.__ocmDownloads||[]).map(')) return J(page.downloads.map(({ b64, ...d }) => d));
      let m = /window\.__ocmDownloads\[(\d+)\]\.b64/.exec(b);
      if (m) return J(page.downloads[+m[1]].b64 || '');
      if (b.includes('window.__ocmDownloads=[]')) { page.downloads = []; return J('ok'); }
      m = /String\(window\.__ocmEF\|\|''\)\.slice\((\d+),(\d+)\)/.exec(b);
      if (m) return J({ s: String(page.EF || '').slice(+m[1], +m[2]) });
      if (b.includes('window.__ocmEF=null')) { page.EF = null; return J('ok'); }
      m = /window\.__ocmFF=\{state:'fetching'\};fetch\(("[^"]*")\)/.exec(b);
      if (m) {
        const u = JSON.parse(m[1]);
        page.FF = page.blobs[u] ? { state: 'done', status: 200, mime: page.blobs[u].mime, url: u, base64: btoa(page.blobs[u].text) } : { state: 'failed', error: 'Failed to fetch' };
        return { value: '"ok"' };
      }
      if (b.includes('JSON.stringify(window.__ocmFF||{})')) return J(page.FF || {});
      if (b.includes('window.__ocmFF=null')) return J('ok');
      return { value: JSON.stringify({ url: status.url, title: 'T', text: 'hello', textFrom: 0, textLen: 5, elements: [], scrollY: 0, pageHeight: 800, viewHeight: 800 }) };
    },
    status: async () => ({ ...status }),
    close: async () => { status.url = ''; },
  };
  await closeBrowser(ID);
});
// runTool saves through the chat's workspace (its own saveDownload / putFile): read the files back from there
let ws;
const text = (p) => (ws.files[p] ? new TextDecoder().decode(ws.files[p].data) : undefined);
const files = (dir) => Object.keys(ws.files).filter((p) => p.startsWith(dir)).map((p) => [p.slice(dir.length), text(p)]);
const ctx = () => ({ convId: ID, workspace: ws, settings: {}, vision: true });
const call = (args) => runTool({ name: 'browser', arguments: JSON.stringify(args) }, ctx());

describe('a download a script starts is saved and said', () => {
  it('eval clicking an <a download> with a blob address: the file is in downloads/ and the result names it', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    page.script = () => ({ v: 'clicked', downloads: [{ name: 'song.json', state: 'done', size: 9, b64: btoa('{"a":"C"}'), href: 'blob:https://chords.example.com/1' }] });
    const r = await call({ action: 'eval', script: 'a.click(); return "clicked"' });
    expect(r.ok).toBe(true);
    expect(files('downloads/')).toEqual([['song.json', '{"a":"C"}']]);
    expect(r.result).toMatch(/The page downloaded "song\.json" \(9 bytes\) – saved as \/workspace\/downloads\/song\.json/);
    expect(page.downloads).toEqual([]); // said once, not again on the next read
  });
  it('a download that failed in the page is said too', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    page.script = () => ({ v: null, downloads: [{ name: 'x.bin', state: 'failed', error: 'over 15 MB' }] });
    const r = await call({ action: 'eval', script: 'return null' });
    expect(r.result).toMatch(/tried to download "x\.bin" but it failed \(over 15 MB\)/);
  });
  it('a script that set location to a blob: address: the browser reports it and the page reads it', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    page.blobs['blob:https://chords.example.com/9'] = { mime: 'text/csv', text: 'a,b' };
    page.script = () => {
      status.download = { url: 'blob:https://chords.example.com/9', mime: 'text/csv' };
      return { v: 1 };
    };
    const r = await call({ action: 'eval', script: 'return 1' });
    delete status.download;
    expect(r.result).toMatch(/The script started a download\. Saved the file the page made \(a blob: address\): 3 bytes, text\/csv – saved as \/workspace\/downloads\/download\.csv/);
    expect(files('downloads/')).toEqual([['download.csv', 'a,b']]);
  });
});

describe('download takes a file the page made', () => {
  it('a blob: address of the open page is read inside the page and saved under name', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    page.blobs['blob:https://chords.example.com/6da7'] = { mime: 'application/json', text: '{"chords":["G","D"]}' };
    const r = await call({ action: 'download', url: 'blob:https://chords.example.com/6da7', name: 'song.json' });
    expect(r.ok).toBe(true);
    expect(files('downloads/')).toEqual([['song.json', '{"chords":["G","D"]}']]);
    expect(r.result).toMatch(/Saved the page's blob: file: 20 bytes, application\/json – saved as \/workspace\/downloads\/song\.json/);
    expect(r.result).not.toMatch(/sign-in/);
  });
  it('without a name, the name comes from the type', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    page.blobs['blob:https://chords.example.com/7'] = { mime: 'application/json', text: '[]' };
    await call({ action: 'download', url: 'blob:https://chords.example.com/7' });
    expect(files('downloads/')[0][0]).toBe('download.json');
  });
  it('a blob: address of another page is refused and says why', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    const r = await call({ action: 'download', url: 'blob:https://other.example.com/1' });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/only works in the page that made it/);
    expect(files('downloads/')).toEqual([]);
  });
  it('a blob the page no longer has: the error is said', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    const r = await call({ action: 'download', url: 'blob:https://chords.example.com/gone', name: 'x.json' });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/Failed to fetch/);
  });
  it('a data: address is decoded here', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    const r = await call({ action: 'download', url: 'data:text/plain,G%20D%20Em', name: 'chords.txt' });
    expect(r.ok).toBe(true);
    expect(files('downloads/')).toEqual([['chords.txt', 'G D Em']]);
  });
});

describe('eval save_to', () => {
  it('writes the whole value, past 20000 characters, and shows only its start', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    const lyrics = 'la '.repeat(15000);
    page.script = () => ({ v: { chords: ['G', 'D'], lyrics } });
    const r = await call({ action: 'eval', script: 'return data', save_to: '/workspace/data/song.json' });
    expect(r.ok).toBe(true);
    expect(JSON.parse(text('data/song.json'))).toEqual({ chords: ['G', 'D'], lyrics }); // whole, pretty JSON
    expect(text('data/song.json')).toMatch(/^\{\n {2}"chords"/);
    expect(r.result).toMatch(/Saved the script's result \(\d+ characters, JSON\) to \/workspace\/data\/song\.json – the whole of it, nothing cut/);
    expect(r.result.length).toBeLessThan(1200);
    expect(page.EF).toBe(null); // the page lets go of it
  });
  it('a string is written as it is; values over a million characters are read in parts', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    const big = 'x'.repeat(2500001);
    page.script = () => ({ v: big });
    const r = await call({ action: 'eval', script: 'return s', save_to: 'out/big.txt' });
    expect(r.ok).toBe(true);
    expect(text('out/big.txt').length).toBe(2500001);
    expect(r.result).toMatch(/2500001 characters, text/);
  });
  it('a path outside the workspace, with .., or into .out/ is refused before the script runs', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    page.script = () => {
      throw new Error('must not run');
    };
    for (const p of ['/etc/x', '../x', 'a/../../x', '.out/x', 'dir/']) {
      const r = await call({ action: 'eval', script: 'return 1', save_to: p });
      expect(r.ok).toBe(false);
    }
    expect(Object.keys(ws.files)).toEqual([]);
  });
  it('without save_to, a cut result says the rest is nowhere and how to get it', async () => {
    await call({ action: 'open', url: 'https://chords.example.com/song' });
    page.script = () => ({ v: 'y'.repeat(30000) });
    const r = await call({ action: 'eval', script: 'return s' });
    expect(r.result).toMatch(/cut at 20000 characters: the rest is not here, nor in any copy of this result the app keeps\. To get all of it, run the script again with save_to/);
  });
});

describe('helpers', () => {
  it('saveToPath keeps workspace paths only', () => {
    expect(saveToPath('/workspace/data/a.json')).toBe('data/a.json');
    expect(saveToPath('./data//a.json')).toBe('data/a.json');
    expect(() => saveToPath('/root/a')).toThrow(/in the workspace/);
    expect(() => saveToPath('.git/config')).toThrow(/cannot write into \.git/);
  });
  it('dataUrlFile reads base64 and percent-encoded addresses', () => {
    expect(atob(dataUrlFile('data:application/json;base64,eyJhIjoxfQ==').base64)).toBe('{"a":1}');
    expect(dataUrlFile('data:,hi').mime).toBe('text/plain');
    expect(new TextDecoder().decode(Uint8Array.from(atob(dataUrlFile('data:text/plain,%C3%A9').base64), (c) => c.charCodeAt(0)))).toBe('é');
  });
  it('pageFileName names by type', () => {
    expect(pageFileName('application/json; charset=utf-8')).toBe('download.json');
    expect(pageFileName('text/x-weird')).toBe('download.txt');
    expect(pageFileName('')).toBe('download.bin');
  });
});
