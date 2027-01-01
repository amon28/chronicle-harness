// The hidden browser page and the keyboard, on a real Android with its own keyboard (decision 769).
// node kb.mjs <label> [ways]: drives the app's real BrowserPlugin from a small page in the chat's place (www/); letters come from
// Android's own input, as from a keyboard. run.sh runs it with the code before the change and with the code now.
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const ADB = 'adb', OUT = process.env.OUT || '/tmp/kbtest', PKG = 'dev.chronicle.app', T0 = Date.now(), only = process.argv[3]?.split(',');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (c) => execFileSync(ADB, ['shell', c], { encoding: 'utf8', timeout: 90000, maxBuffer: 64e6 }).replace(/\r/g, '');
const say = (...x) => console.log(((Date.now() - T0) / 1000).toFixed(0).padStart(4) + 's', ...x);
let bad = 0; const ok = (c, t) => (c || bad++, say(c ? 'ok  ' : 'FAIL', t));
/** The app's page over WebView's debugging socket (a debug build has one). */
async function connect(is = (u) => u.startsWith('https://localhost')) {
  for (const end = Date.now() + 120000; ; await sleep(1000)) {
    if (Date.now() > end) throw new Error('no page');
    const pid = spawnSync(ADB, ['shell', `pidof ${PKG}`], { encoding: 'utf8' }).stdout?.trim();
    if (!pid) continue;
    try {
      execFileSync(ADB, ['forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`]);
      const t = (await (await fetch('http://127.0.0.1:9333/json', { signal: AbortSignal.timeout(5000) })).json()).find((x) => x.type === 'page' && is(x.url));
      if (!t) continue;
      const ws = new WebSocket(t.webSocketDebuggerUrl), waiting = new Map(); let n = 0;
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('socket')); });
      ws.onmessage = (e) => { const m = JSON.parse(e.data), w = waiting.get(m.id); waiting.delete(m.id); if (w) m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); };
      ws.onclose = () => { for (const w of waiting.values()) w.rej(new Error('the app is gone')); };
      const send = (method, params) => new Promise((res, rej) => { waiting.set(++n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })); });
      return { close: () => ws.close(), send, async evaluate(fn, arg) { const r = await send('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg) ?? ''})`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; } };
    } catch { /* not yet */ }
  }
}
/** What Android says: keyboard on screen, which window has the focus, which view of the app is being typed into. */
function android() {
  const d = sh('dumpsys input_method; echo; echo =====focus; dumpsys window | grep -E "mCurrentFocus"');
  const imm = d.match(/mServedView=([^\n]*)/)?.[1] || d.match(/mNextServedView=([^\n]*)/)?.[1] || '';
  return { shown: /mInputShown=true/.test(d), focus: d.split('=====focus').pop().trim().split('\n').pop().replace(/.*mCurrentFocus=/, ''), served: imm.trim() };
}
const page = await connect(); await sleep(2000); say('app up', process.argv[2]);
const B = (m, o = {}) => page.evaluate(([m, o]) => { return Capacitor.nativePromise('Browser', m, o).then((r) => r ?? {}, (e) => ({ error: String(e?.message || e) })); }, [m, { id: 'kb', ...o }]);
const js = async (code, id = 'kb') => { const r = await B('eval', { id, js: `JSON.stringify((function(){${code}})())` }); try { return JSON.parse(JSON.parse(r.value)); } catch { return r; } };
const HTML = `<!doctype html><meta name=viewport content="width=device-width"><style>input,textarea,select,button,p{display:block;height:44px;width:300px;margin:6px;font-size:16px}</style>
<input id=t><textarea id=a></textarea><select id=s><option>one<option>two<option>three</select><input id=d type=date><input id=c type=color><button id=b>press</button><a id=n href="https://tab.example.com/" target=_blank style="display:block;height:44px">new</a><input id=pw type=password>
<script>window.L=[];for(const n of ['focus','blur','click','contextmenu','keydown','input','change'])addEventListener(n,e=>L.push([n,e.target.id||'',e.isTrusted,e.key||'']),true);
b.onclick=()=>{L.push(['copy?']);navigator.clipboard.writeText('hello').then(()=>L.push(['copied']),e=>L.push(['copy no',String(e)]))}</script>`;
const where = (sel, id) => js(`var r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:r.x+20,y:r.y+r.height/2,vw:innerWidth}`, id);
const tap = async (sel, id = 'kb', more = {}) => B('tap', { id, ...(await where(sel, id)), ...more });
/** The composer: a text field of the app itself. Tapped for real, so that Android opens the keyboard as for a finger. */
const box = () => page.evaluate(() => { let e = document.querySelector('#__kb'); if (!e) { e = document.createElement('textarea'); e.id = '__kb'; e.style.cssText = 'position:fixed;left:10px;top:90px;width:300px;height:220px;z-index:2147483647;font-size:16px'; e.autocomplete = 'off'; e.setAttribute('autocapitalize', 'off'); document.body.append(e); globalThis.__ev = []; for (const n of ['focus', 'blur']) e.addEventListener(n, () => __ev.push(n)); } const r = e.getBoundingClientRect(), k = devicePixelRatio; return { x: Math.round((r.x + 40) * k), y: Math.round((r.y + 150) * k), value: e.value, active: document.activeElement === e, ev: __ev.splice(0) }; });
async function typing(on) { // the user is typing in the app (keyboard open), or not (keyboard closed, nothing focused)
  await page.evaluate(() => { const e = document.querySelector('#__kb'); if (e) { e.value = ''; e.blur(); } document.activeElement?.blur?.(); }); const b = await box();
  if (on) { sh(`input tap ${b.x} ${b.y}`); for (let i = 0; i < 40 && !android().shown; i++) await sleep(700); }
  else { for (let i = 0; i < 12 && android().shown; i++) { sh('input keyevent 4'); await sleep(900); } }
  await box(); return android();
}
const shot = (n) => { try { writeFileSync(`${OUT}/${process.argv[2]}-${n}.png`, execFileSync(ADB, ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26, timeout: 60000 })); } catch { /* only a picture */ } };
const SITE = 'https://kb.workspace.localhost/';
const TAB = '<!doctype html><meta name=viewport content="width=device-width"><input id=q autofocus style="width:300px;height:60px"><script>window.L=[];for(const n of ["focus","click"])addEventListener(n,e=>L.push([n,e.target.id||"",e.isTrusted]),true)</script>';
/** A page of its own for each try. Only `open` makes one; its answers come from the app's own route list, so nothing goes to the internet. */
const fresh = async (id = 'kb') => {
  await B('close', { id }); await B('open', { id, url: SITE });
  const a = await B('route', { id, routes: [{ pattern: 'kb.workspace.localhost', type: 'text/html', body: HTML }, { pattern: 'tab.example.com', type: 'text/html', body: TAB }] }), r = await B('open', { id, url: SITE });
  if ((await js('L.length=0;return document.querySelectorAll("input").length', id)) !== 4) throw new Error('the page did not open: ' + JSON.stringify([a, r]));
};
/** One way in which the agent uses the hidden page: with the keyboard closed, and while the user types. */
async function way(name, act, check) {
  if (only && !only.some((o) => name.startsWith(o))) return;
  for (const on of [false, true]) {
    await fresh(); const before = await typing(on), what = `${name}, ${on ? 'while you type' : 'keyboard closed'}`;
    if (before.shown !== on) { ok(false, `${what}: could not be set up (keyboard ${before.shown})`); continue; }
    if (on) sh('input text ab');
    const run = act(); if (on) { await sleep(150); sh('input text cd'); }
    const res = await run; await sleep(1500);
    if (on) sh('input text ef'); await sleep(1200);
    const after = android(), b = await box();
    ok(after.shown === on, `${what}: keyboard ${on ? 'stays open' : 'stays closed'}`);
    ok(after.focus === before.focus && !!after.focus, `${what}: no other window on top${after.focus === before.focus ? '' : ': ' + after.focus}`);
    if (on) { ok(b.value === 'abcdef' && b.active, `${what}: all letters are in your field (${JSON.stringify(b.value)}${b.active ? '' : ', focus gone'})`); ok(!b.ev.length, `${what}: your field never lost the focus${b.ev.length ? ' ' + b.ev : ''}`); }
    if (after.shown !== on || after.focus !== before.focus) shot(name.replace(/\W+/g, '-') + on);
    await check?.(res, what);
    if (after.focus !== before.focus) { sh('input keyevent 4'); await sleep(1500); }
  }
}
const L = () => js('return L'), MAJOR = Number(/Chrome\/(\d+)/.exec(await page.evaluate(() => navigator.userAgent))[1]);
const has = (l, ...x) => Array.isArray(l) && l.some((e) => x.every((v, i) => v === undefined || e[i] === v));
if (!only) { say('Android', sh('getprop ro.build.version.release').trim(), 'WebView', (await page.evaluate(() => navigator.userAgent)).match(/Chrome\/\S+/)[0], 'keyboard', sh('settings get secure default_input_method').trim()); }
await way('tap on a text field', () => tap('#t'), async (r, w) => { const l = await L(); ok(has(l, 'click', 't', true), w + ': trusted click' + (has(l, 'click', 't', true) ? '' : ' ' + JSON.stringify(l))); ok(has(l, 'focus', 't') && (await js('return document.activeElement.id')) === 't' && (await js('return document.hasFocus()')), w + ': the page has the focus and says so'); });
await way('tap on a password field', () => tap('#pw'));
await way('mouse click at a point', () => tap('#a'));
await way('eval with gesture', async () => { await B('tap', { x: 10, y: 5, vw: await js('return innerWidth') }); return js("document.querySelector('#t').focus();return navigator.userActivation.isActive"); }, async (r, w) => ok(r === true, w + ': the script had user activation'));
await way('a button that copies', () => tap('#b'), async (r, w) => MAJOR < 91 ? say('     ', w + ': WebView', MAJOR, 'lets no page here write its clipboard, before the change neither') : ok(has(await L(), 'copied'), w + ': the page may write its clipboard ' + JSON.stringify((await L()).slice(-1))));
await way('press', async () => { await tap('#t'); for (const key of ['h', 'i', 'Backspace', 'Tab', 'ArrowDown', 'ArrowUp', 'Enter']) await B('key', { key }); }, async (r, w) => { const l = await L(); ok(['h', 'i', 'Backspace', 'Tab'].every((k) => has(l, 'keydown', undefined, true, k)), w + ': the page got real keys'); ok((await js('return t.value')) === 'h', w + ': and wrote them (' + JSON.stringify(await js('return t.value')) + ')'); });
await way('keys the page has no use for', async () => { await js('document.activeElement.blur();return 1'); for (const key of ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Tab']) await B('key', { key }); });
await way('page focuses by itself', async () => { await js("setTimeout(()=>{t.blur();a.focus();a.select()},300);return 1"); await sleep(900); }, async (r, w) => ok(has(await L(), 'focus', 'a'), w + ': its own focus works'));
await way('a list', () => tap('#s'));
await way('a date field', () => tap('#d'));
await way('a date picker opened by script', async () => { await B('tap', { x: 10, y: 5, vw: await js('return innerWidth') }); return js("try{document.querySelector('#d').showPicker();return 'shown'}catch(e){return String(e)}"); });
if (MAJOR >= 92) await way('a colour field', () => tap('#c'));
else if (!only) { await fresh(); await typing(false); await tap('#c'); await sleep(2000); const f = android().focus; say('     ', 'a colour field on WebView', MAJOR, 'opens its window as before:', f); sh('input keyevent 4'); await sleep(1500); ok((await js('return 1')) === 1, 'a colour field on an old WebView: the app goes on'); }
await way('a new tab', async () => { await tap('#n'); await sleep(2000); await tap('#q'); }, async (r, w) => { const t = await B('tabs'); ok(has(await L(), 'click', 'q', true) && (await js('return document.hasFocus()')), w + ': it has the focus and the tap ' + JSON.stringify([await L(), await js('return [document.hasFocus(),location.href]')])); ok(t.tabs?.length === 2, w + ': it is a tab (' + t.tabs?.length + ')'); });
await way('another page', async () => { await tap('#t'); await B('open', { url: SITE + '2' }); await sleep(800); await tap('#t'); }, async (r, w) => { ok(await js('return document.hasFocus()'), w + ': it has the focus too'); ok(has(await L(), 'focus', 't'), w + ': and says so'); });
await way('page closed', async () => { await tap('#t'); await B('close'); });
if (!only) { // decision 770: the page preview's second way draws a page without opening one first
  await B('close'); await B('renderHtml', { html: HTML, width: 390, height: 844, mobile: true }); await sleep(800);
  const n = await js('return document.querySelectorAll("input").length'), pic = await B('screenshot'); ok(n === 4 && pic.base64?.length > 1000, 'a page drawn from HTML can be read and photographed: ' + JSON.stringify([n, pic.error || pic.base64?.length]));
  await B('close'); ok((await js('return 1')).error === 'No page is open', 'and closed');
}
if (!only || only.includes('screen')) {
  // on your screen the keyboard works as usual, and after that the first rules hold again
  await fresh(); await typing(false); const shown = B('show', { message: 'Sign in, please' }); await sleep(3500);
  const at = await js("var r=t.getBoundingClientRect();return {x:r.x+40,y:r.y+20,k:devicePixelRatio}");
  const o = await js('return {h:innerHeight,k:devicePixelRatio}'), H = Number(/Physical size: \d+x(\d+)/.exec(sh('wm size'))[1]), nav = 48;
  shot('screen'); say('page on screen', JSON.stringify({ at, o, H }));
  let up = false; for (const n of [nav, 24, 0]) { sh(`input tap ${Math.round(at.x * at.k)} ${Math.round(H - n - o.h * o.k + at.y * at.k)}`); for (let i = 0; i < 10 && !(up = android().shown); i++) await sleep(700); if (up) break; }
  ok(up, 'on screen: a tap of yours on a field opens the keyboard'); sh('input text alex'); await sleep(1500); const got = await js('return [document.activeElement.id,document.activeElement.value]'); ok(got[1] === 'alex', 'on screen: what you type goes into the field you tapped ' + JSON.stringify(got)); shot('screen-typed');
  await tap('#d'); let dlg = ''; for (let i = 0; i < 12 && (!dlg || /^null|MainActivity/.test(dlg)); i++) { await sleep(700); dlg = android().focus; } ok(dlg !== '' && !/keyboard/i.test(dlg), 'on screen: date field, window on top: ' + dlg); shot('screen-date'); sh('input keyevent 4'); await sleep(1500);
  await tap('#t'); for (let i = 0; i < 12 && !android().shown; i++) await sleep(700); say('keyboard before Done:', android().shown);
  await B('hideView'); await shown; await sleep(2500); ok(!android().shown, 'hidden again: the page\'s keyboard is closed'); 
  await js('L.length=0;return 1'); await tap('#a'); await sleep(2000); ok(!android().shown, 'hidden again: a tap on a field opens nothing'); ok(has(await L(), 'focus', 'a') || (await js('return document.activeElement.id')) === 'a', 'hidden again: the page still gets it');
  const b = await typing(true); ok(b.shown, 'hidden again: your own field opens the keyboard'); sh('input text xyz'); await tap('#t'); sh('input text uvw'); await sleep(1500); const v = await box(); ok(v.value === 'xyzuvw', 'hidden again: your letters stay yours (' + v.value + ')');
}
if (!only || only.includes('points')) await points();
/**
 * Decision 772: where the assistant's taps, mouse and pictures land while your keyboard is open. With the app's own tool (tool.js).
 * WebView takes the keyboard and what of a page is below the window off the part of the page that shows (since 140), and then moves it.
 */
async function points() {
  say('      WebView', MAJOR);
  const PAGE = 'https://points.example.com/'; // (its answer comes from the app's own route list)
  const tool = (args, at) => page.evaluate(([a, p]) => globalThis.tool(a, p), [args, at]), near = (a, b, by = 2) => Math.abs(a - b) <= by;
  // a coloured band every 100 px, so that a picture says where it was taken; the fields are low on the page
  const LOW = (tall, wide = 0) => `<!doctype html><meta name=viewport content="width=device-width"><style>body{margin:0;height:${tall}px;${wide ? `width:${wide}px;` : ''}position:relative}i,button,input,b{position:absolute;box-sizing:border-box;font:16px sans-serif;padding:0}i{left:0;width:30px;height:100px}button,input,b{left:60px;width:200px;height:40px;background:#ddd}#h:hover{background:#0f0}</style>
${Array.from({ length: Math.ceil(tall / 100) }, (_, i) => `<i style="top:${i * 100}px;background:rgb(${(i % 5) * 60},${Math.floor(i / 5) * 60},128)"></i>`).join('')}
<input id=d type=date style="top:380px"><button id=mid style="top:440px">Mid</button><b id=w style="top:482px;height:12px;font-size:10px">words</b><b id=from draggable=true style="top:540px">from</b><b id=to style="top:600px">to</b><button id=h style="top:640px">Hover</button><input id=pw type=password style="top:692px"><input id=t style="top:740px"><button id=low style="top:796px">Low</button>${wide ? `<button id=far style="left:${wide - 160}px;width:100px;top:${tall - 120}px">Far</button>` : ''}<u id=s style="position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)"></u>
<script>window.L=[];window.M=[];for(const e of document.querySelectorAll('button,input,b'))for(const n of ['mousedown','click'])e.addEventListener(n,()=>{if(n==='click'||e.id!=='w')M.push(e.id)});window.R=0;for(const n of ['pointerdown','click','mouseover','mousemove','focus','dragstart','drop'])addEventListener(n,e=>L.push([n,e.target.id||e.target.tagName||'',e.isTrusted,Math.round(e.clientX),Math.round(e.clientY)]),true);visualViewport.onresize=visualViewport.onscroll=()=>R++;
window.P=[];(function f(e){const v=[visualViewport.offsetTop,innerHeight,scrollY].map((x)=>Math.round(x*10)/10),l=P[P.length-1];if(e&&e.type||!l||v.join()!==l.slice(1,4).join())P.push([Math.round(performance.now()),...v,...(e&&e.type?[e.type,Math.round(e.clientY)]:[])]);if(!(e&&e.type))requestAnimationFrame(f);if(!window.Pd)window.Pd=addEventListener('pointerdown',f,true)||1})()</script>`;
  const colour = (y) => { const i = Math.floor(y / 100); return [(i % 5) * 60, Math.floor(i / 5) * 60, 128]; };
  const open = async (html) => { await B('close'); await page.evaluate(() => globalThis.tool({ action: 'close' })); await B('open', { url: PAGE }); await B('route', { routes: [{ pattern: 'points.example.com', type: 'text/html', body: html }] }); const r = await tool({ action: 'open', url: PAGE }); if (!(await js('return !!window.L'))) throw new Error('the page did not open: ' + r.text.slice(0, 300)); };
  const view = () => js('var v=visualViewport,c=getComputedStyle(document.querySelector("#s"));return {w:Math.round(v.width),h:Math.round(v.height),x:Math.round(v.offsetLeft),y:Math.round(v.offsetTop),k:+v.scale.toFixed(2),ih:innerHeight,iw:innerWidth,sx:Math.round(scrollX),sy:Math.round(scrollY),R,bars:[c.paddingTop,c.paddingRight,c.paddingBottom,c.paddingLeft].join(" ")}');
  const clear = () => js('L.length=0;return 1');
  /** The touch came to that point. Its click did too, or Android gave it to a button a few px away (as for any finger) and the tool says so. */
  const arrives = async (what, x, y, r) => { const l = await L(), d = l.find?.((e) => e[0] === 'pointerdown'), c = l.find?.((e) => e[0] === 'click'), at = (e, by) => !!e && near(e[3], x, by) && near(e[4], y, by); ok(at(d, 2) && d[2] && (at(c, 2) || (at(c, 12) && (c[1] === d[1] || r.text.includes('the click went to') && r.text.includes('#' + c[1])))), `${what} arrives there: ${JSON.stringify([d, c].map((e) => e?.slice(1)))}${at(c, 2) ? '' : ' ' + r.text.slice(0, 200)}`); };
  /** Every way in which the tool uses a point of the page. */
  async function ways(w, { low = true } = {}) {
    for (const [x, y] of low ? [[100, 40], [200, 200], [200, 400], [300, 780]] : [[100, 40], [200, 200]]) { await clear(); const v0 = /wide/.test(w) && (await view()), r = await tool({ action: 'mouse', x, y }); if (v0) say('      before, after:', JSON.stringify([v0, await view()]), r.text.split('\n')[0], 'top, height, scroll over time:', JSON.stringify(await js('return P.splice(0)'))); await arrives(`${w}: mouse at ${x},${y}`, x, y, r); }
    for (const id of ['pw', 't', 'low', 'mid']) { await clear(); const r = await tool({ action: 'click', selector: '#' + id }), l = await L(), c = l.filter?.((e) => e[0] === 'click') || []; ok(c.length === 1 && c[0][1] === id && c[0][2], `${w}: click #${id} is a real one, on it and nothing else: ${JSON.stringify(c.map((e) => e.slice(1)))}`); ok(!/did not reach|missed/.test(r.text), `${w}: click #${id}: no miss is told${/did not reach|missed/.test(r.text) ? ': ' + r.text.slice(0, 300) : ''}`); ok(l.every?.((e) => e[0] !== 'pointerdown' || e[1] === id), `${w}: click #${id}: nothing else was touched: ${JSON.stringify(l.filter((e) => e[0] === 'pointerdown').map((e) => e[1]))}`); }
    // plain words right below a button: Android gives a finger's click to the button, and that is not what was meant
    { await js('M.length=0;return 1'); const r = await tool({ action: 'click', selector: '#w' }), l = await js('return M.splice(0)'); ok(l.join() === 'w', `${w}: a click on plain words beside a button presses them alone: ${JSON.stringify(l)}`); say('     ', r.text.split('\n')[0].slice(0, 200)); }
    await clear(); await tool({ action: 'hover', selector: '#h' }); ok((await js('return document.querySelector("#h").matches(":hover")')) === true, `${w}: the mouse is over the button it was moved to`);
    await clear(); await tool({ action: 'drag', selector: '#from', to_selector: '#to' }); ok(has(await L(), 'dragstart', 'from') && has(await L(), 'drop', 'to'), `${w}: drag`);
    await clear(); const g = await tool({ action: 'eval', gesture: true, script: 'return navigator.userActivation.isActive' }); ok(/activation:true/.test(g.text) && !(await L()).some?.((e) => e[0] === 'click' && e[1] !== '__ocmG'), `${w}: a script with a gesture has it, and nothing of the page was tapped: ${g.text.slice(0, 60)}`);
  }
  async function pictures(w, { across = 390, ys = [50, 150, 350, 550, 750, 830] } = {}) {
    await js('scrollTo(0,0);return 1'); await sleep(300);
    for (const top of [0, 300]) {
      await js(`scrollTo(0,${top});return 1`); await sleep(500); const at = await view(), from = at.sy;
      if (top && !from && !at.y) continue; // (a page that does not scroll)
      const p = await tool({ action: 'screenshot', across }, ys.map((y) => [10, y])), want = ys.map((y) => colour(y + from));
      ok(p.pic && want.every((c, i) => !p.pic.at[i] || c.every((v, k) => near(v, p.pic.at[i][k], 12))), `${w}: the picture shows the window, scrolled ${from}: ${JSON.stringify({ got: p.pic?.at ?? p.text.slice(0, 200), want })}`);
      if (!p.pic) break;
    }
    await js('scrollTo(0,0);return 1');
  }
  for (const on of [false, true]) {
    const w = on ? 'while you type' : 'keyboard closed';
    await open(LOW(844)); const b = await typing(on); ok(b.shown === on, `${w}: set up`);
    await js('window.R=0;return 1'); if (on) sh('input text ab'); await tool({ action: 'scroll_into_view', selector: '#low' }); await sleep(800);
    const v = await view(); say('     ', w, JSON.stringify(v)); if (on) shot('points');
    ok(v.h === v.ih && v.y === 0 && v.ih === 844, `${w}: all of the page's window shows, and it is not moved`); ok(v.R === 0, `${w}: the page heard of no change (${v.R})`); ok(v.bars === '0px 0px 0px 0px', `${w}: no bars of the phone (${v.bars})`);
    await ways(w); await pictures(w);
    if (on) { const c = await box(); ok(android().shown && c.value === 'ab' && c.active && !c.ev.length, `${w}: your field and keyboard are as they were (${c.value})`); }
    await open(LOW(2400)); await typing(on); await ways(`${w}, a long page`); await pictures(`${w}, a long page`);
    const full = await tool({ action: 'screenshot', full_page: true }, [[10, 50], [10, 850], [10, 1550], [10, 2350]]); ok(full.pic && [50, 850, 1550, 2350].every((y, i) => full.pic.at[i] && colour(y).every((c, k) => near(c, full.pic.at[i][k], 12))), `${w}: the whole page in one picture: ${JSON.stringify(full.pic ?? full.text.slice(0, 200))}`);
    const after = await view(); ok(after.h === 844 && after.y === 0, `${w}: and after it the window is as before: ${JSON.stringify(after)}`);
  }
  // the part that shows is moved or zoomed for another reason
  await typing(false);
  await open(LOW(2400, 1000)); say('      a wide page', JSON.stringify(await view())); await clear(); await tool({ action: 'click', selector: '#far' }); await sleep(300); { const l = await L(), v = await view(); ok(has(l, 'click', 'far', true), `a page wider than its window: a click far to the right and down lands: ${JSON.stringify([l.filter?.((e) => /click|down/.test(e[0])), v])}`); const r = await js('var r=document.querySelector("#far").getBoundingClientRect();return [r.left+50,r.top+20]'); await clear(); await tool({ action: 'mouse', x: r[0], y: r[1] }); ok(has(await L(), 'click', 'far', true), `a page wider than its window: and the mouse at its point ${JSON.stringify([r, await L()])}`); }
  await ways('a wide page');
  await open(LOW(844)); const hid = await connect((u) => u.startsWith(PAGE)).catch((e) => say('      no second socket', String(e)));
  if (hid) {
    await hid.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }).catch((e) => say('      cannot zoom:', e.message)); await sleep(1200);
    const z = await view(); say('      zoomed', JSON.stringify(z)); if (z.k > 1.5) { await ways('zoomed in'); await tool({ action: 'scroll_into_view', selector: '#low' }); await sleep(300); say('      zoomed and moved', JSON.stringify(await view())); await ways('zoomed in and moved'); await pictures('zoomed in'); } else ok(MAJOR < 100, 'zoomed: it could not be zoomed');
    hid.close();
  }
  // a page on your screen makes room for your keyboard, and the assistant's taps are right there too
  await open(LOW(2400)); await typing(false); const shown = B('show', { message: 'Sign in, please' }); await sleep(3500);
  await js('scrollTo(0,document.querySelector("#t").offsetTop+60-innerHeight);return 1'); await sleep(600); const calm = await view(); say('      on screen', JSON.stringify(calm)); // (the field is at the lower edge, where the keyboard will be)
  const at = await js('var r=document.querySelector("#t").getBoundingClientRect();return {x:r.x+40,y:r.y+20,k:devicePixelRatio,h:innerHeight}'), H = Number(/Physical size: \d+x(\d+)/.exec(sh('wm size'))[1]);
  // (how high the page stands on the screen is not known exactly: from above down to the field, with the other fields out of the way)
  const others = (v) => js(`document.querySelectorAll('input:not(#t),button,b').forEach((e)=>{e.style.visibility='${v}'});return 1`); await others('hidden');
  for (let n = 420; n >= 0; n -= 60) { sh(`input tap ${Math.round(at.x * at.k)} ${Math.round(H - n - at.h * at.k + at.y * at.k)}`); await sleep(900); if ((await js('return document.activeElement.id')) === 't') { for (let i = 0; i < 15 && !android().shown; i++) await sleep(700); say('      the field was', n, 'px higher than the lower edge says'); break; } }
  await others(''); await sleep(1500);
  const typed = await view(), f = await js('var r=document.querySelector("#t").getBoundingClientRect();return [Math.round(r.top-visualViewport.offsetTop),Math.round(r.bottom-visualViewport.offsetTop)]'); shot('points-screen'); say('      on screen, keyboard', android().shown, JSON.stringify([typed, f]));
  ok(android().shown, 'on your screen: the keyboard opens for the page'); if (MAJOR >= 140) ok(typed.h < calm.h - 150, `on your screen: the page makes room for the keyboard (${calm.h} → ${typed.h})`); if (MAJOR >= 140) ok(f[0] >= -2 && f[1] <= typed.h + 2, `on your screen: the field you type in shows above it (${f} of ${typed.h})`);
  for (const [x, y] of [[150, 30 + typed.y], [150, 200 + typed.y]]) { await clear(); await arrives(`on your screen, keyboard open: mouse at ${x},${y}`, x, y, await tool({ action: 'mouse', x, y })); }
  await B('hideView'); await shown; await sleep(1500); const hidden = await view(); ok(hidden.h === 844 && hidden.y === 0, `hidden again: the page's window is whole (${JSON.stringify(hidden)})`);
  await typing(true); await ways('hidden again, while you type');
}
say(bad ? `${bad} FAILED` : 'all right'); page.close(); process.exit(bad ? 1 : 0);
