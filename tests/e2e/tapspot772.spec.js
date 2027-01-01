/* global phoneDoes, L, n, m, b */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

// Decision 772: the assistant's real touch lands where it is meant to when the part of the page that shows is moved or
// zoomed, and when it lands elsewhere all the same, nothing is pressed there and the tool says what it was. The app's own tool
// (scripts/kbtest/tool.js) with a phone made of a second page and real touches. Android's part: scripts/kbtest/kb.mjs.
let dir = '';
test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tap772-'));
  execFileSync('npx', ['vite', 'build', '-c', 'scripts/kbtest/vite.config.mjs', '--outDir', dir, '--logLevel', 'silent'], { stdio: 'ignore' });
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FIELDS = `<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;height:1600px}input,button,#card,#far,iframe{position:absolute;left:60px;width:200px;height:40px;box-sizing:border-box;border:0}#h:hover{color:red}</style>
<input id=d type=date style="top:380px"><button id=h style="top:640px">Hover</button><input id=pw type=password style="top:692px"><button id=low style="top:796px">Low</button>
<script>window.L=[];for(const n of ['pointerdown','touchstart','mousedown','click','focusin'])addEventListener(n,e=>L.push(n+' '+(e.target.id||e.target.tagName)))</script>`;

const FRAME = '<body style="margin:0"><button style="position:absolute;inset:0" onclick="top.n++">Delete</button>';
const HEAD = '<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;height:844px}button{position:absolute;left:60px;width:200px;height:40px}</style><script>window.n=0;window.L=[]</script>';
/** miss: px added to the height of the tap with this number (0 = the first). No spot (the tool before 772): as if nothing was moved. */
async function phone(browser, html, { miss = () => 0, before = async () => {} } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await ctx.newPage(), app = await ctx.newPage(), taps = [];
  await page.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: r.request().url().endsWith('/frame') ? FRAME : r.request().url().startsWith('https://other.') ? '<body style="margin:0;background:#eee"><script>onclick=()=>top.postMessage("pressed","*")</script>' : html }));
  await page.goto('https://points.example.com/');
  await page.bringToFront();
  const cdp = await ctx.newCDPSession(page);
  const me = {};
  const does = {
    open: async () => ({}), close: async () => ({}), status: async () => ({ url: page.url(), progress: 100 }),
    eval: async ({ js }) => ({ value: JSON.stringify((await page.evaluate(js)) ?? null) }),
    tap: async ({ x, y, spot, rest, kind, count = 1 }) => {
      if (me.finger) {
        // (as Android does when your finger is on the page: asked, not held back, asked again)
        me.finger = false;
        await page.evaluate(spot);
        await page.evaluate(rest);
        await page.touchscreen.tap(160, 120);
        await page.waitForTimeout(400);
      }
      const at0 = spot ? await page.evaluate(spot) : [0, 0];
      if (!at0) return 'Another page is there now: nothing on it was tapped. Read it again'; // (as Android says)
      const [l, t] = at0;
      const k = await page.evaluate(() => window.visualViewport?.scale || 1);
      if (x - l < 0 || y - t < 0 || (x - l) * k > 390 || (y - t) * k > 844) return 'That point is outside the page view'; // (as Android says)
      const at = { x: x - l, y: y - t + miss(taps.length) }; // (Chromium's own command counts the zoom in)
      if (kind === 'hover') return void (await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at }));
      await before(page);
      taps.push(at);
      for (let i = 0; i < count; i++) { const thick = Array.isArray(me.thick) ? me.thick[i] : me.thick; await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [me.round ? { ...at, radiusX: me.round, radiusY: me.round } : at] }); if (thick) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y + thick, button: 'left', clickCount: i + 1 }); continue; } await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
    },
  };
  await app.goto('about:blank');
  await app.exposeFunction('phoneDoes', (m, o) => does[m](o));
  await app.evaluate(() => (globalThis.__ocmBrowser = Object.fromEntries(['open', 'close', 'status', 'eval', 'tap'].map((m) => [m, async (o) => { const r = await phoneDoes(m, o); if (typeof r === 'string') throw new Error(r); return r; }]))));
  await app.addScriptTag({ path: join(dir, 'tool.js') });
  await page.bringToFront();
  const tool = (args) => app.evaluate((a) => globalThis.tool(a), args);
  await tool({ action: 'open', url: 'https://points.example.com/' });
  return Object.assign(me, { page, taps, tool, cdp, L: () => page.evaluate(() => L.splice(0)), zoom: (k) => cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: k }), view: () => page.evaluate(() => ({ k: visualViewport.scale, x: visualViewport.offsetLeft, y: visualViewport.offsetTop })), done: () => ctx.close() });
}
const pressed = (l) => l.filter((x) => /^(click|focusin|mousedown)/.test(x));

test('zoomed in and moved: click, mouse, hover and a gesture land on what they are meant for', async ({ browser }) => {
  const p = await phone(browser, FIELDS);
  await p.zoom(2);
  for (const id of ['low', 'd', 'pw']) {
    const r = await p.tool({ action: 'click', selector: `#${id}` });
    expect(pressed(await p.L()).filter((x) => /^click/.test(x))).toEqual([`click ${id}`]);
    expect(r.text).toContain('Tapped with a real touch (activation:true');
  }
  expect((await p.view()).k).toBe(2);
  expect((await p.view()).y).toBeGreaterThan(100);
  expect((await p.tool({ action: 'mouse', x: 160, y: 30 })).text).toContain('it hit ');
  await p.page.evaluate(() => scrollTo(0, 0));
  await p.tool({ action: 'scroll_into_view', selector: '#low' });
  await p.L();
  const at = await p.page.evaluate(() => { const r = document.querySelector('#h').getBoundingClientRect(); return { x: r.x + 20, y: r.y + 20 }; });
  expect((await p.tool({ action: 'mouse', ...at })).text).toContain('Tapped with a real touch: it hit button#h "Hover".');
  expect(pressed(await p.L())).toContain('click h');
  await p.page.evaluate(() => document.activeElement.blur());
  expect((await p.tool({ action: 'hover', selector: '#h' })).text).toContain('Hovered with a real mouse pointer');
  expect(await p.page.evaluate(() => document.querySelector('#h').matches(':hover'))).toBe(true);
  await p.L();
  const was = await p.view();
  expect((await p.tool({ action: 'eval', gesture: true, script: 'return navigator.userActivation.isActive' })).text).toContain('activation:true)');
  expect(pressed(await p.L())).toEqual(['mousedown __ocmG']); // (the tool's own see-through spot, nothing of the page)
  expect(await p.view()).toEqual(was);
  await p.done();
});

test('a page wider than its window: a click far to the right and down', async ({ browser }) => {
  const p = await phone(browser, FIELDS.replace('height:1600px', 'width:1000px;height:2400px').replace('<script>', '<button id=far style="left:850px;top:2300px;width:100px">Far</button><script>'));
  const r = await p.tool({ action: 'click', selector: '#far' });
  expect(pressed(await p.L())).toContain('click far');
  expect(r.text).toContain('Tapped with a real touch (activation:true');
  await p.done();
});

test('a touch that lands elsewhere presses nothing there, is named, and the second one is right', async ({ browser }) => {
  const p = await phone(browser, FIELDS, { miss: (n) => (n ? 0 : 312 - 624) });
  await p.page.evaluate(() => (document.body.style.height = '844px')); // (nothing scrolls: #pw is at 712, the date field at 400)
  const r = await p.tool({ action: 'click', selector: '#pw' });
  const l = await p.L();
  expect(l.filter((x) => / d$/.test(x))).toEqual([]);
  expect(pressed(l)).toContain('click pw');
  expect(p.taps).toHaveLength(2);
  expect(r.text).toContain('the first tap missed: the touch hit input#d instead (it came to 160,400 instead of 160,712, and was stopped there: that was not pressed)');
  await p.done();
});

test('every touch lands elsewhere: nothing wrong is pressed twice either, and the tool says what was hit', async ({ browser }) => {
  const p = await phone(browser, FIELDS, { miss: () => -312 });
  await p.page.evaluate(() => (document.body.style.height = '844px'));
  const r = await p.tool({ action: 'click', selector: '#pw' });
  expect((await p.L()).filter((x) => / d$/.test(x))).toEqual([]);
  expect(r.text).toMatch(/The real tap did not reach this element: the touch hit input#d instead .*It was tapped twice.*clicked from script instead/);
  const m = await p.tool({ action: 'mouse', x: 160, y: 712 });
  const l = await p.L();
  expect(l.filter((x) => / d$/.test(x))).toEqual([]);
  expect(l).toContain('click pw');
  expect(m.text).toMatch(/The real tap did not reach 160,712: the touch hit input#d instead .*clicked from script instead/);
  await p.done();
});

test('the card around a button is something else too', async ({ browser }) => {
  const p = await phone(browser, FIELDS.replace('<input id=d type=date', '<div id=card style="top:500px;height:300px"><button id=in style="left:20px;top:200px;width:100px">In</button></div><input id=d type=date').replace(/<button id=h.*?<\/button>|<input id=pw.*?>/g, ''), { miss: (n) => (n ? 0 : -100) });
  await p.page.evaluate(() => (document.body.style.height = '844px'));
  const r = await p.tool({ action: 'click', selector: '#in' });
  expect(pressed(await p.L())).not.toContain('click card');
  expect(r.text).toContain('the touch hit div#card');
  await p.done();
});

test('a page that takes the touch for itself is tapped once; so is one that is late with the click', async ({ browser }) => {
  const p = await phone(browser, FIELDS.replace('<script>', '<button id=own style="top:500px">Own</button><button id=slow style="top:560px">Slow</button><script>window.n=0;own.addEventListener("touchstart",e=>{e.preventDefault();n++},{passive:false});slow.addEventListener("touchend",()=>{const t=Date.now()+250;while(Date.now()<t);});slow.onclick=()=>n+=10;'));
  const r = await p.tool({ action: 'click', selector: '#own' });
  expect(p.taps).toHaveLength(1);
  expect(await p.page.evaluate(() => n)).toBe(1);
  expect(r.text).toContain('the page took the touch for itself');
  const s = await p.tool({ action: 'click', selector: '#slow' });
  expect(p.taps).toHaveLength(2);
  expect(await p.page.evaluate(() => n)).toBe(11);
  expect(s.text).toContain('Tapped with a real touch (activation:true');
  await p.done();
});

test('a touch that went into another site’s frame is not sent a second time', async ({ browser }) => {
  const p = await phone(browser, FIELDS.replace('<input id=d type=date style="top:380px">', '<iframe id=d src="https://other.example.net/" style="top:380px"></iframe>'), { miss: () => -312 });
  await p.page.evaluate(() => ((document.body.style.height = '844px'), (window.m = 0), addEventListener('message', () => m++)));
  const r = await p.tool({ action: 'click', selector: '#pw' });
  expect(p.taps).toHaveLength(1);
  expect(r.text).toContain('it may have gone into a frame from another site');
  await p.done();
});

test('after an action nothing of it is left: your own finger works as always', async ({ browser }) => {
  const p = await phone(browser, FIELDS);
  await p.tool({ action: 'hover', selector: '#h' });
  await p.tool({ action: 'click', selector: '#low' });
  await p.tool({ action: 'mouse', x: 160, y: 30 });
  await p.L();
  await p.page.evaluate(() => scrollTo(0, 0));
  await p.page.touchscreen.tap(160, 660);
  await expect.poll(async () => pressed(await p.L())).toContain('click h');
  await p.done();
});

test('a mouse point outside the window leaves nothing behind: your own finger still works', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<button id=a style="top:100px">A</button><button id=b style="top:300px" onclick="n++">B</button>`);
  await p.tool({ action: 'hover', selector: '#a' });
  const r = await p.tool({ action: 'mouse', x: 160, y: 900 });
  expect(r.text).toContain('outside the page view');
  for (let i = 0; i < 3; i++) await p.page.touchscreen.tap(160, 320);
  await expect.poll(() => p.page.evaluate(() => n)).toBe(3);
  await p.done();
});

const AT = (id, top, more = '') => `<button id=${id} style="top:${top}px" ${more}>${id}</button>`;
const SHADOW = (html) => `<div id=host></div><script>host.attachShadow({mode:'open'}).innerHTML=${JSON.stringify(html)}</script>`;
for (const [what, html, n, says] of [
  ['a frame of the same site', `<iframe src="/frame" style="position:absolute;left:60px;top:380px;width:200px;height:60px;border:0"></iframe>${AT('pw', 692)}`, 0, 'the touch hit button "Delete" instead'],
  ['the same web component', SHADOW(`<style>button{position:absolute;left:60px;width:200px;height:40px}</style>${AT('del', 380, 'onclick="top.n++"')}${AT('pw', 692)}`), 0, 'the touch hit button#del "del" instead'],
  ['another site’s frame in a web component', `${SHADOW('<iframe src="https://other.example.net/" style="position:absolute;left:60px;top:380px;width:200px;height:60px;border:0"></iframe>')}${AT('pw', 692)}<script>addEventListener('message',()=>n++)</script>`, 1, 'it may have gone into a frame from another site'],
  ['something inside the element itself', `<div id=pw style="position:absolute;inset:200px 20px 0 20px"><button style="top:180px;left:40px" onclick="event.stopPropagation();top.n++">In it</button></div>`, 0, 'the touch hit button "In it" instead'],
])
  test(`a miss into ${what} is pressed at most once, and said`, async ({ browser }) => {
    // (the last one: its middle is at 522, its button at 400)
    const p = await phone(browser, HEAD + html, { miss: () => (what.startsWith('something') ? -122 : -312) });
    await p.page.waitForTimeout(200);
    const r = await p.tool({ action: 'click', selector: '#pw' });
    expect(await p.page.evaluate(() => n)).toBe(n);
    expect(r.text).toContain(says);
    await p.done();
  });

test('a mouse click that lands on something else of the page’s is stopped too', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}${AT('del', 380, 'onclick="n++"')}`, { miss: () => -312 });
  const r = await p.tool({ action: 'mouse', x: 160, y: 712 });
  expect(await p.page.evaluate(() => n)).toBe(0);
  expect(r.text).toContain('the touch hit button#del "del" instead (it came to 160,400 instead of 160,712');
  await p.done();
});

for (const [what, html, target, says] of [
  ['words in a button that take no touch', `<button style="top:300px" onclick="n++"><span style="pointer-events:none">Add to cart</span></button>`, 'text=Add to cart', 'the click went to button "Add to cart"'],
  ['a button that is made anew as it is touched', `<div id=w onclick="n++" style="position:absolute;inset:0"></div><script>const mk=()=>{w.innerHTML='<button id=b style="top:300px">Buy</button>';b.onpointerdown=mk};mk()</script>`, '#b', 'Tapped with a real touch'],
  ['a link broken over two lines in a row that can be clicked', `<div onclick="n+=event.target.id==='lnk'?1:100" style="position:absolute;top:300px;width:260px;font:16px/30px monospace">xxxxxxxxxxxxxxxx <a id=lnk href="#x">abcdefgh ij</a> yyyyyyyyyyyy</div>`, '#lnk', 'activation:true'],
])
  test(`pressed once: ${what}`, async ({ browser }) => {
    const p = await phone(browser, HEAD + html);
    const r = await p.tool({ action: 'click', selector: target });
    expect(p.taps).toHaveLength(1);
    expect(await p.page.evaluate(() => n)).toBe(1);
    expect(r.text).toContain(says);
    await p.done();
  });

for (const ms of [50, 200])
  test(`a page that is drawn anew every ${ms} ms: each click is one real press of the right button`, async ({ browser }) => {
    const p = await phone(browser, `${HEAD}<div id=w></div><script>let i=0;const d=()=>w.innerHTML='<button id=b style="top:300px" onclick="n++">Buy '+(i++)+'</button>';d();setInterval(d,${ms})</script>`);
    for (let i = 1; i <= 5; i++) {
      const r = await p.tool({ action: 'click', selector: '#b' });
      expect(r.text).toContain('Tapped with a real touch');
      expect(p.taps).toHaveLength(i);
    }
    expect(await p.page.evaluate(() => n)).toBeLessThanOrEqual(5);
    const m = await p.tool({ action: 'mouse', x: 160, y: 320 });
    expect(m.text).toContain('Tapped with a real touch: it hit button#b');
    await p.done();
  });

test('a greyed out button says that it is, and is not tapped', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}${AT('b', 300, 'disabled')}`);
  const r = await p.tool({ action: 'click', selector: '#b' });
  expect(p.taps).toHaveLength(0);
  expect(r.text).toContain('disabled (greyed out)');
  await p.done();
});

test('a browser without visualViewport: a mouse click says what it hit', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<script>Object.defineProperty(window,'visualViewport',{value:undefined})</script>${AT('b', 300, 'onclick="n++"')}`);
  expect((await p.tool({ action: 'mouse', x: 160, y: 320 })).text).toContain('it hit button#b "b"');
  expect(await p.page.evaluate(() => n)).toBe(1);
  await p.done();
});

test('a gesture with a dialog open does not close it', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<dialog id=g>Hello</dialog><dialog id=g2>Under it</dialog><script>addEventListener('pointerdown',e=>L.push([e.target.id,e.isTrusted]),true);g2.showModal();g.onclick=(e)=>{if(e.target===g)g.close()};g.showModal()</script>`);
  const r = await p.tool({ action: 'eval', gesture: true, script: 'return 1' });
  expect(await p.page.evaluate(() => document.querySelector('#g').open)).toBe(true);
  expect(r.text).toContain('Ran after a real tap');
  expect(await p.page.evaluate(() => L)).toEqual([['__ocmG', true]]); // (page.evaluate gives activation by itself: the touch is the proof)
  await p.done();
});

test('a few px beside the middle, but on the button: that is a hit; the same on its neighbour is not', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}${AT('b', 300, 'onclick="n++"')}${AT('del', 340, 'onclick="n+=100"')}`, { miss: () => 7 });
  expect((await p.tool({ action: 'click', selector: '#b' })).text).toContain('activation:true');
  expect((await p.tool({ action: 'mouse', x: 160, y: 320 })).text).toContain('it hit button#b "b".');
  expect(p.taps).toHaveLength(2);
  const r = await p.tool({ action: 'mouse', x: 160, y: 336 });
  expect(r.text).toContain('the touch hit button#del "del" instead');
  expect(await p.page.evaluate(() => n)).toBe(3);
  await p.done();
});

test('a page that is busy for over 3 s just then: pressed once', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}${AT('b', 300, 'onclick="n++"')}`, { before: (page) => void page.evaluate(() => { setTimeout(() => { const t = Date.now() + 3500; while (Date.now() < t); }, 0); }) });
  const r = await p.tool({ action: 'click', selector: '#b' });
  expect(p.taps).toHaveLength(1);
  expect(await p.page.evaluate(() => n)).toBe(1);
  expect(r.text).toContain('Tapped with a real touch');
  await p.done();
});

for (const css of ['padding:20px', 'transform:scale(.6)', 'border:8px solid', 'padding:10px;transform:scale(1.2)'])
  for (const off of [0, 6])
    test(`a button in a frame with ${css}, ${off} px beside it: one real press, by name and by point`, async ({ browser }) => {
      const p = await phone(browser, `${HEAD}<iframe src="/frame" style="position:absolute;left:60px;top:380px;width:200px;height:120px;border:0;${css}"></iframe>`, { miss: () => off });
      await p.page.waitForTimeout(200);
      expect((await p.tool({ action: 'click', selector: 'role=button[name="Delete"]' })).text).toContain('Tapped with a real touch (activation:true');
      expect(await p.page.evaluate(() => n)).toBe(1);
      const at = await p.page.evaluate(() => { const r = document.querySelector('iframe').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      expect((await p.tool({ action: 'mouse', ...at })).text).toContain('it hit button "Delete".');
      expect(p.taps).toHaveLength(2);
      expect(await p.page.evaluate(() => n)).toBe(2);
      await p.done();
    });

test('the script’s click at a point goes into a frame too', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<iframe src="/frame" style="position:absolute;left:60px;top:380px;width:200px;height:120px;border:0;padding:10px"></iframe>`, { miss: () => 200 });
  await p.page.waitForTimeout(200);
  expect((await p.tool({ action: 'mouse', x: 160, y: 440 })).text).toContain('clicked from script instead');
  expect(await p.page.evaluate(() => n)).toBe(1);
  await p.done();
});

test('another page loads just before the touch: nothing on it is pressed', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}${AT('go', 300)}<script>if(location.hash==='#2'||sessionStorage.x){document.querySelector('#go').remove();document.write('<button id=pay style="top:300px" onclick="n++">Pay</button>')}</script>`);
  await p.page.evaluate(() => { sessionStorage.x = 1; });
  for (const args of [{ action: 'click', selector: '#go' }, { action: 'mouse', x: 160, y: 320 }]) {
    await p.page.evaluate(() => { const t = document.querySelector('#go') || document.querySelector('#pay'); t.id = 'go'; window.__swap = 1; });
    const tool = p.tool(args);
    // the page script's last answer before the touch is the moment to leave
    await p.page.waitForFunction(() => window.__ocmAim?.live);
    await p.page.reload();
    const r = await tool;
    expect(await p.page.evaluate(() => n)).toBe(0);
    expect(r.text).not.toContain('Tapped with a real touch');
  }
  await p.done();
});

test('a frame that loaded again in the meantime cannot be watched: no second tap', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<iframe src="/frame" style="position:absolute;left:60px;top:380px;width:200px;height:60px;border:0"></iframe>${AT('pw', 692)}`, { miss: () => -312, before: async (page) => { await page.evaluate(() => new Promise((res) => { const f = document.querySelector('iframe'); f.onload = res; f.contentWindow.location.reload(); })); } });
  await p.page.waitForTimeout(200);
  await p.tool({ action: 'click', selector: '#pw' });
  expect(p.taps).toHaveLength(1);
  expect(await p.page.evaluate(() => n)).toBe(1);
  await p.done();
});

test('the page around the button hears that the pointer came in', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<div id=w style="position:absolute;inset:200px 0 0 0">${AT('b', 100)}</div><script>w.addEventListener('pointerenter',()=>n++)</script>`);
  await p.tool({ action: 'click', selector: '#b' });
  expect(await p.page.evaluate(() => n)).toBe(1);
  await p.done();
});

test('the words of a greyed out button; hover on words that take no mouse', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<button id=s style="top:300px" disabled><span>Save</span></button><button id=h style="top:400px"><span style="pointer-events:none">Menu</span></button>`);
  expect((await p.tool({ action: 'click', selector: 'text=Save' })).text).toContain('disabled (greyed out)');
  expect(p.taps).toHaveLength(0);
  expect((await p.tool({ action: 'hover', selector: 'text=Menu' })).text).toContain('Hovered with a real mouse pointer');
  await p.done();
});

test('a button that is enabled at the last moment is pressed once', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}${AT('b', 300, 'onclick="n++" disabled')}`);
  await p.page.evaluate(() => { let i = 0; const real = b.matches.bind(b); b.matches = (q) => (q === ':disabled' ? ++i < 40 && (i < 5 || (b.disabled = false)) || real(q) : real(q)); });
  await p.tool({ action: 'click', selector: '#b' });
  expect(await p.page.evaluate(() => n)).toBeLessThanOrEqual(1);
  await p.done();
});

test('your finger comes between the question and the touch: your tap works, and the button is pressed once', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}${AT('a', 100, 'onclick="n+=100"')}${AT('b', 300, 'onclick="n++"')}`);
  for (const args of [{ action: 'click', selector: '#b' }, { action: 'mouse', x: 160, y: 320 }]) {
    await p.page.evaluate(() => { window.n = 0; });
    p.finger = true;
    await p.tool(args);
    expect(await p.page.evaluate(() => n)).toBe(101);
  }
  await p.done();
});

// A finger is wide: Android gives the click of a touch on plain words to a button that is some px away (seen on the emulator:
// the touch came to 200,200 and the click to 200,206, on the button there). Here the click is sent apart from the touch.
const BESIDE = (what, more = '') => `${HEAD}<div id=w style="position:absolute;top:300px;left:60px;width:200px;height:16px;font-size:12px">Total: 12</div>${what}<script>for(const k of ['mousedown','mouseup','click','focusin'])addEventListener(k,(e)=>L.push(k+' '+(e.target.id||e.target.tagName)));${more}</script>`;
test('a thick finger on plain words: the button beside them is not pressed, and the words get their click', async ({ browser }) => {
  const p = await phone(browser, BESIDE('<button id=b style="top:318px" onclick="n++">Delete</button>'));
  p.thick = 12;
  const r = await p.tool({ action: 'click', selector: '#w' });
  expect(await p.page.evaluate(() => n)).toBe(0);
  expect(await p.L()).toEqual(['click w']);
  expect(r.text).toMatch(/gave the click to button#b "Delete".*held back.*clicked from script/s);
  expect(p.taps.length).toBe(1);
  await p.done();
});
test('a thick finger beside a field or a list: it gets no focus and does not open', async ({ browser }) => {
  for (const what of ['<input id=b style="position:absolute;left:60px;width:200px;top:318px">', '<select id=b style="position:absolute;left:60px;width:200px;top:318px"><option>1</select>']) {
    const p = await phone(browser, BESIDE(what));
    p.thick = 12;
    await p.tool({ action: 'click', selector: '#w' });
    expect(await p.L()).toEqual(['click w']);
    expect(await p.page.evaluate(() => document.activeElement.id)).toBe('');
    await p.done();
  }
});
test('a thick finger at a point: the button beside it gets the click, as for yours, and the tool says so', async ({ browser }) => {
  const p = await phone(browser, BESIDE('<button id=b style="top:318px" onclick="n++">Delete</button>'));
  p.thick = 12;
  const r = await p.tool({ action: 'mouse', x: 160, y: 308 });
  expect(await p.page.evaluate(() => n)).toBe(1);
  expect(r.text).toMatch(/it hit div#w "Total: 12"; the click went to button#b "Delete"/);
  await p.done();
});
test('a thick finger on a label: its own tick box is no stranger, another one is', async ({ browser }) => {
  const box = (id, y) => `<label style="position:absolute;left:60px;top:${y}px;width:200px;height:16px;font-size:11px"><span id=s${id} style="position:absolute;left:0;top:0;width:200px">I agree</span><input id=c${id} type=checkbox style="position:absolute;left:0;top:14px;width:200px;height:20px;margin:0"></label>`;
  const p = await phone(browser, BESIDE(box(1, 400) + '<span id=x style="position:absolute;left:60px;top:484px;width:200px;height:14px;font-size:11px">Other words</span>' + box(2, 486)));
  p.thick = 12;
  const r = await p.tool({ action: 'click', selector: '#s1' });
  expect(await p.page.evaluate(() => [1, 2].map((i) => document.querySelector('#c' + i).checked))).toEqual([true, false]);
  expect(r.text).not.toMatch(/held back|script/);
  await p.tool({ action: 'click', selector: '#x' });
  expect(await p.page.evaluate(() => [1, 2].map((i) => document.querySelector('#c' + i).checked))).toEqual([true, false]);
  await p.done();
});
const wide = async (browser, html, args, by = 12) => {
  const p = await phone(browser, html);
  p.thick = by;
  const r = await p.tool({ action: 'click', ...args });
  const out = { n: await p.page.evaluate(() => n), l: (await p.L()).filter((x) => x !== 'mouseover BODY'), text: r.text, url: p.page.url(), taps: p.taps.length };
  await p.done();
  return out;
};
const EARS = `<script>for(const k of ['mouseover','mousedown','mouseup','click','dblclick'])addEventListener(k,(e)=>L.push(k+' '+(e.target.id||e.target.tagName)))</script>`;
test('a thick finger on a card: the button, link or second field inside it is not pressed', async ({ browser }) => {
  const card = `${HEAD}<div id=w style="position:absolute;top:300px;left:60px;width:200px;height:60px;font-size:12px">Total: 12<button id=b style="left:0;top:44px;height:16px" onclick="n++">Delete</button></div>${EARS}`;
  let r = await wide(browser, card, { selector: '#w' }, 18);
  expect([r.n, r.l]).toEqual([0, ['click w']]);
  expect(r.text).toMatch(/button#b "Delete".*held back/s);
  r = await wide(browser, `${HEAD}<label id=w style="position:absolute;top:300px;left:60px;width:200px;height:60px;font-size:12px"><input type=checkbox id=c style="position:absolute;top:0;left:180px" onchange="n+=10">I agree to the<a id=b href="https://points.example.com/terms" style="position:absolute;left:0;top:38px;width:200px;height:20px">terms</a></label>${EARS}`, { selector: '#w' });
  expect(r.url).not.toContain('terms');
  expect(r.n).toBe(10);
  r = await wide(browser, `${HEAD}<label id=w style="position:absolute;top:300px;left:60px;width:200px;height:60px;font-size:12px"><input type=checkbox id=c style="position:absolute;top:0;left:180px" onchange="n+=10">I agree<input type=checkbox id=b onchange="n++" style="position:absolute;left:0;top:38px;width:200px;height:20px;margin:0"></label>${EARS}`, { selector: '#w' });
  expect(r.n).toBe(10);
});
test('the whole touch goes to a button inside the card (as newer browsers do): a miss, not a press', async ({ browser }) => {
  const p = await phone(browser, `${HEAD}<div id=w style="position:absolute;top:300px;left:60px;width:200px;height:60px;font-size:12px">Total: 12<button id=b style="left:0;top:38px;height:20px">Delete</button></div>${EARS}<script>for(const k of ['pointerdown','touchstart','click'])b.addEventListener(k,()=>n++)</script>`);
  p.round = 12;
  const r = await p.tool({ action: 'click', selector: '#w' });
  expect(await p.page.evaluate(() => n)).toBe(0);
  expect(r.text).toMatch(/button#b "Delete"/);
  await p.done();
});
test('a thick finger and a page that makes the words anew at the touch: the button beside them is not pressed', async ({ browser }) => {
  const r = await wide(browser, `${HEAD}<div><div id=o style="position:absolute;top:300px;left:60px;width:200px;height:16px;font-size:12px"><div id=w>Total</div></div><button id=b style="top:318px" onclick="n++">Delete</button></div>${EARS}<script>o.onpointerdown=()=>{o.innerHTML='<div id=w>Total</div>'}</script>`, { selector: '#w' });
  expect(r.n).toBe(0);
  expect(r.l).toEqual([]);
  expect(r.text).toMatch(/changed .*at the touch/);
  expect(r.taps).toBe(1);
});
test('a thick finger on the words of a card with its own ×: the × is not pressed', async ({ browser }) => {
  const r = await wide(browser, `${HEAD}<div tabindex=0 id=card style="position:absolute;top:300px;left:60px;width:200px;height:60px;font-size:12px"><div id=w style="height:16px">Total: 12</div><div id=x style="height:20px" onclick="n++">×</div></div>${EARS}`, { selector: '#w' });
  expect([r.n, r.l]).toEqual([0, ['click w']]);
});
test('a double click of a thick finger: no half of it goes to the button beside', async ({ browser }) => {
  const html = `${HEAD}<div id=w style="position:absolute;top:300px;left:60px;width:200px;height:16px;font-size:12px">Total: 12</div><button id=b style="top:318px" onclick="n++" ondblclick="n++">Delete</button>${EARS}`;
  for (const [way, want] of [[[0, 12], /only one of the two clicks/], [[12, 0], /only one of the two clicks/], [[12, 12], /held back/]]) {
    const p = await phone(browser, html);
    p.thick = way;
    const r = await p.tool({ action: 'dblclick', selector: '#w' });
    expect(await p.page.evaluate(() => n)).toBe(0);
    expect((await p.L()).filter((x) => / b$/.test(x))).toEqual([]);
    expect(r.text).toMatch(want);
    await p.done();
  }
});
test('a page that went on at the touch is not pressed a second time by script', async ({ browser }) => {
  let r = await wide(browser, `${HEAD}<div id=o style="position:absolute;top:300px;left:60px;width:200px;height:16px;font-size:12px"><span id=w>Continue</span></div><a id=b href="#x" style="position:absolute;left:60px;top:318px;width:200px;height:40px">Help</a><script>w.onpointerdown=()=>{n+=1;o.innerHTML='<span id=w onclick="n+=10">Continue</span>'}</script>`, { selector: 'text=Continue' });
  expect(r.n).toBe(1);
  expect(r.text).toMatch(/changed .*at the touch/);
  r = await wide(browser, `${HEAD}<div id=w style="position:absolute;top:300px;left:60px;width:200px;height:16px;font-size:12px" onpointerdown="n++;this.remove()">Close</div><button id=b style="top:318px" onclick="n+=10">Delete</button>`, { selector: '#w' });
  expect(r.n).toBe(1);
  expect(r.text).toMatch(/changed .*at the touch/);
  expect(r.text).not.toMatch(/failed/);
});
test('a click held back: what lay under the finger gets it, so a button inside, a row or an icon is pressed once', async ({ browser }) => {
  const at = 'position:absolute;top:300px;left:60px;width:200px;height:16px;font-size:12px', beside = '<button id=b style="top:318px" onclick="n+=100">Delete</button>';
  // (in the middle lies the icon of a button inside; the click goes to the words in the same button)
  let r = await wide(browser, `${HEAD}<div id=w style="${at};height:60px"><div id=in role=button style="height:60px"><i style="position:absolute;top:20px;left:0;width:200px;height:20px">*</i><span id=s style="position:absolute;top:42px;left:0;width:200px;height:18px">Menu</span></div></div><script>document.addEventListener('click',(e)=>{if(e.target.closest('#in'))n++});s.onmouseover=()=>1</script>`, { selector: '#w' }, 16);
  expect(r.n).toBe(1);
  // a list whose rows are listened to higher up
  r = await wide(browser, `${HEAD}<div id=w style="${at}"><div class=row>Row</div></div>${beside}<script>document.addEventListener('click',(e)=>{if(e.target.closest('.row'))n++})</script>`, { selector: '#w' });
  expect(r.n).toBe(1);
  // an svg has no click() of its own
  r = await wide(browser, `${HEAD}<div id=d><svg id=w style="${at}"><rect width=200 height=16 /></svg></div>${beside}<script>d.onclick=()=>n++</script>`, { selector: '#w' });
  expect(r.n).toBe(1);
  expect(r.text).toMatch(/clicked from script/);
  // the label of the field under the finger is no stranger
  r = await wide(browser, `${HEAD}<div id=w style="${at};height:60px"><input type=checkbox id=c onchange="n++" style="position:absolute;top:20px;left:0;width:200px;height:20px;margin:0"><label for=c style="position:absolute;top:42px;left:0;width:200px;height:18px">Alarm</label></div>`, { selector: '#w' }, 16);
  expect(r.n).toBe(1);
});
test('the click by script at the end reaches a row that is listened to higher up, and an icon, but no button inside a card', async ({ browser }) => {
  for (const [inside, want] of [['<div class=row style="height:40px">Row</div>', 1], ['<svg class=row style="width:200px;height:40px"><rect width=200 height=40 /></svg>', 1], ['<button style="left:0;top:0" onclick="n+=100">Delete</button>', 0]]) {
    const p = await phone(browser, `${HEAD}<div id=w style="position:absolute;top:300px;left:60px;width:200px;height:40px">${inside}</div><script>document.addEventListener('click',(e)=>{if(e.target.closest('.row'))n++})</script>`, { miss: () => 300 });
    await p.tool({ action: 'click', selector: '#w' });
    expect(await p.page.evaluate(() => n)).toBe(want);
    await p.done();
  }
  const p = await phone(browser, `${HEAD}<div onclick="n++"><svg id=w style="position:absolute;top:300px;left:60px;width:200px;height:40px"><rect width=200 height=40 /></svg></div>`, { miss: () => 300 });
  const r = await p.tool({ action: 'click', selector: '#w' });
  expect(await p.page.evaluate(() => n)).toBe(1);
  expect(r.text).not.toMatch(/failed/);
  await p.done();
});
