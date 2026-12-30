// What runs inside a mod's frame before the mod's own code (see mods.js, docs/MODS.md): the `mod` object, and the way
// back to the app. Every part a mod registers can be taken back again (decision 583): what registers returns a function
// that does it, and mod.inject gives a scope of its own whose parts all go when a service it needs goes away.
export const shim = (token, manifest, services = {}, lines = 0) => `
(() => {
  const TOKEN = ${JSON.stringify(token)};
  const PERMS = ${JSON.stringify(manifest.permissions)};
  // only the MessagePort the app hands over before the mod's code starts reaches the app (decision 273): a page the
  // frame is navigated to never gets it. Loading another page is cancelled where the Navigation API exists; a page
  // that goes anyway says so on its way out ("left"), and the app stops the mod.
  let send = null;
  const out = (m) => send && send({ __mod: TOKEN, ...m });
  // taken before the page's own code could change it (decision 650)
  const stopIt = typeof Event === 'undefined' ? null : Event.prototype.preventDefault, apply = Reflect.apply;
  const halt = (e) => (stopIt ? apply(stopIt, e, []) : e.preventDefault());
  try {
    if (typeof navigation !== 'undefined') navigation.addEventListener('navigate', (e) => { if (e.cancelable) halt(e); out({ type: 'log', text: 'blocked: the mod tried to load another page (' + String(e.destination && e.destination.url).slice(0, 120) + ')' }); });
  } catch (e) { /* no Navigation API: pagehide tells the app */ }
  addEventListener('pagehide', () => out({ type: 'left' }));
  const gotPort = new Promise((resolve) => {
    const take = (e) => {
      const m = e.data;
      if (e.source !== parent || !m || m.__host !== TOKEN || m.type !== 'port' || !e.ports || !e.ports[0]) return;
      removeEventListener('message', take);
      resolve(e.ports[0]);
    };
    addEventListener('message', take);
  });
  parent.postMessage({ __mod: TOKEN, type: 'hello' }, '*');
  const pending = new Map();
  let seq = 0;
  // which of the app's calls the code running now belongs to ({ kind, name, tap }; null: none): by it the app tells a
  // panel's own change of mod.state from others. Each message starts a call's code or lets it go on; a timer goes on
  // with the call that set it.
  let by = null;
  const calls = new WeakMap(); // what a running handler was given as \`about\` → its call: surer, where the mod passes it on
  for (const k of ['setTimeout', 'setInterval']) {
    const own = window[k];
    if (typeof own === 'function') window[k] = (fn, ...a) => { const mine = by; return own(typeof fn === 'function' ? (...x) => { by = mine; return fn(...x); } : fn, ...a); };
  }
  const call = (type, payload) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject, by }); out({ type, id, ...payload }); });
  const has = (p) => PERMS.includes(p);
  // where in the mod's own code something went wrong: its first line in this page is noted as the code starts
  let FIRST = 0;
  const rowsOf = (stack) => [...String(stack || '').matchAll(/:(\\d+):\\d+\\)?$/gm)].map((m) => Number(m[1]));
  const inCode = (n) => (FIRST && n >= FIRST && n < FIRST + ${Number(lines) || 1e9} ? n - FIRST + 1 : 0);
  const lineOf = (e) => rowsOf(e && e.stack).map(inCode).find(Boolean) || 0;
  const need = (p) => { if (!has(p)) throw new Error('This mod did not ask for the "' + p + '" permission'); };
  const SERVICES = ${JSON.stringify(services).replace(/</g, '\\u003c')};
  const reg = { tool: {}, command: {}, source: {}, panel: {}, button: {}, block: {} }, hooks = {}, provided = {}, watchers = [], guards = [];
  const str = (v, n) => String(v ?? '').slice(0, n);
  // an icon is cut between signs, never inside one (a flag, a family, a skin colour are several characters)
  const icon = (v) => { const t = String(v ?? '').trim(); try { return [...new Intl.Segmenter().segment(t)].slice(0, 2).map((x) => x.segment).join('').slice(0, 40); } catch (e) { return [...t].slice(0, 4).join(''); } };
  const parts = () => ({
    buttons: Object.entries(reg.button).map(([n, b]) => ({ name: n, label: str(b.label || n, 30), icon: icon(b.icon), place: ['message', 'menu'].includes(b.place) ? b.place : 'box', on: ['user', 'assistant'].includes(b.on) ? b.on : '' })),
    tools: Object.entries(reg.tool).map(([n, t]) => ({ name: n, description: String(t.description || ''), parameters: t.parameters || { type: 'object', properties: {} } })),
    commands: Object.entries(reg.command).map(([n, c]) => ({ name: n, description: String(c.description || '') })),
    hooks: Object.keys(hooks).filter((k) => hooks[k].length),
    guard: guards.length > 0,
    sources: Object.entries(reg.source).map(([n, s]) => ({ name: n, description: String(s.description || '') })),
    panels: Object.entries(reg.panel).map(([n, p]) => ({ name: n, description: String(p.description || ''), icon: icon(p.icon), pin: !!p.pin })),
    blocks: Object.entries(reg.block).map(([n, b]) => ({ name: n, hint: str(b.hint, 300) })),
    services: Object.entries(provided).map(([n, api]) => ({ name: n, fns: Object.keys(api) })),
  });
  let live = false, queued = false, themes = 0;
  const changed = () => {
    if (!live || queued) return;
    queued = true;
    Promise.resolve().then(() => { queued = false; out({ type: 'parts', ...parts() }); });
  };
  const newScope = () => {
    const own = [];
    return {
      own(undo) { const f = () => { const i = own.indexOf(f); if (i < 0) return; own.splice(i, 1); try { undo(); } catch (e) { oops('cleanup', e); } }; own.push(f); return f; },
      close() { for (const f of own.slice().reverse()) f(); },
    };
  };
  const client = (name) => {
    const s = SERVICES[name];
    return s ? Object.freeze(Object.fromEntries(s.fns.map((f) => [f, (...args) => call('service', { name, fn: f, args })]))) : null;
  };
  const NAME = /^[A-Za-z][A-Za-z0-9 ._-]{0,30}$/, SERVICE = /^[a-z][a-z0-9-]{1,30}$/;
  const EVENTS = { beforeRequest: 'request', afterReply: 'chat', userMessage: 'chat', chatOpen: 'chat', settingsChanged: '', editReply: 'edit', beforeTool: 'toolhook', afterTool: 'toolhook', sceneChange: 'roleplay', stateChanged: 'storage' };
  /** What a handler got as its second argument (or a chat's id) → only what says where in which chat. */
  const spot = (at) => (at == null ? null : typeof at === 'string' ? { chat: at } : { chat: String((at.chat && at.chat.id) || at.chat || ''), ...(at.reply && at.reply.id ? { reply: String(at.reply.id) } : {}) });
  const api = (scope) => {
    const put = (kind, name, def) => { reg[kind][name] = def; changed(); return scope.own(() => { if (reg[kind][name] === def) { delete reg[kind][name]; changed(); } }); };
    return {
      id: ${JSON.stringify(manifest.id)}, name: ${JSON.stringify(manifest.name)}, version: ${JSON.stringify(manifest.version)},
      tool(def) { need('tools'); if (!def || !/^[a-z][a-z0-9_]{1,40}$/.test(def.name || '') || typeof def.run !== 'function') throw new Error('a tool needs a run(args, ctx) function and a name: lowercase_with_underscores, 2 to 41 characters');  return put('tool', def.name, def); },
      command(def) { need('commands'); if (!def || !/^[a-z][a-z0-9-]{1,30}$/.test(def.name || '') || typeof def.run !== 'function') throw new Error('a command needs a run(text, ctx) function and a name: lowercase-with-hyphens, 2 to 31 characters');  return put('command', def.name, def); },
      searchSource(def) { need('search'); if (!def || !NAME.test(def.name || '') || typeof def.run !== 'function') throw new Error('a search source needs a name and a run(query, opts) function'); return put('source', def.name, def); },
      panel(def) { need('panel'); if (!def || !NAME.test(def.name || '') || typeof def.render !== 'function') throw new Error('a panel needs a name and a render() function that returns text'); return put('panel', def.name, def); },
      button(def) { need('buttons'); if (!def || !NAME.test(def.name || '') || typeof def.run !== 'function') throw new Error('a button needs a name and a run(ctx) function'); if (def.place === 'message') need('chat'); return put('button', def.name, def); },
      block(def) { need('blocks'); if (!def || !/^[a-z][a-z0-9-]{1,30}$/.test(def.name || '') || typeof def.render !== 'function') throw new Error('a block needs a name (lowercase-with-hyphens) and a render(text) function'); return put('block', def.name, def); },
      on(event, fn) {
        if (typeof fn !== 'function') throw new Error('mod.on needs a function');
        if (/^mod:[\\w.-]{1,40}$/.test(event)) need('share');
        else if (!Object.hasOwn(EVENTS, event)) throw new Error('Unknown event ' + event + ' – there are: ' + Object.keys(EVENTS).join(', '));
        else if (EVENTS[event]) need(EVENTS[event]);
        (hooks[event] ||= []).push(fn);
        changed();
        return scope.own(() => { hooks[event] = hooks[event].filter((f) => f !== fn); changed(); });
      },
      // decision 633: asked before every tool call; may only refuse it or have you asked – a guard that fails refuses
      guard(fn) {
        need('toolhook');
        if (typeof fn !== 'function') throw new Error('mod.guard needs a function');
        guards.push(fn);
        changed();
        return scope.own(() => { guards.splice(guards.indexOf(fn), 1); changed(); });
      },
      // other mods (decision 583): offer functions, use theirs, tell and hear
      provide(name, fns) {
        need('share');
        if (!SERVICE.test(name || '')) throw new Error('service names are lowercase-with-hyphens');
        const mine = Object.fromEntries(Object.entries(fns || {}).filter(([k, f]) => /^[a-zA-Z]\\w{0,30}$/.test(k) && k !== 'then' && typeof f === 'function'));
        if (!Object.keys(mine).length) throw new Error('mod.provide needs an object of functions');
        provided[name] = mine;
        changed();
        return scope.own(() => { if (provided[name] === mine) { delete provided[name]; changed(); } });
      },
      use(name) { need('share'); return client(String(name)); },
      inject(names, fn) {
        need('share');
        const w = { names: [].concat(names).map(String), fn, scope: null, by: '' };
        watchers.push(w);
        check(w);
        return scope.own(() => { watchers.splice(watchers.indexOf(w), 1); if (w.scope) w.scope.close(); });
      },
      emit(event, data) { need('share'); out({ type: 'emit', event: str(event, 40), data: data === undefined ? null : data }); },
      effect(fn) { const undo = fn(); return scope.own(typeof undo === 'function' ? undo : () => {}); },
      every(seconds, fn) { const t = setInterval(async () => { try { await fn(); } catch (e) { oops('every', e); } }, Math.max(1, Number(seconds) || 60) * 1000); return scope.own(() => clearInterval(t)); },
      theme(def) { need('theme'); const n = ++themes; out({ type: 'theme', theme: def || null }); return scope.own(() => { if (n === themes) out({ type: 'theme', theme: null }); }); },
      settings(list) { out({ type: 'settings', list: JSON.parse(JSON.stringify(list || [])) }); },
      setting: (k) => call('setting', { k: String(k) }),
      refresh(name) { out({ type: 'refresh', name: str(name, 40) }); },
      ask(prompt, o) { need('model'); return call('ask', { prompt: String(prompt ?? ''), system: String((o && o.system) || '') }); },
      status(text) { out({ type: 'status', text: str(text, 40) }); },
      toast(text) { out({ type: 'toast', text: str(text, 200) }); },
      log(...a) { out({ type: 'log', text: a.map((x) => { try { return typeof x === 'string' ? x : x instanceof Error ? x.message : JSON.stringify(x); } catch (e) { return String(x); } }).join(' ').slice(0, 500) }); },
      storage: Object.freeze({
        get: (k) => (need('storage'), call('storage.get', { k: String(k) })),
        set: (k, v) => (need('storage'), call('storage.set', { k: String(k), v })),
        remove: (k) => (need('storage'), call('storage.remove', { k: String(k) })),
      }),
      // decision 634: a value that belongs to a point in a chat: Retry, a swipe, a fork or a deleted reply find the right one
      state: Object.freeze({
        get: (at) => (need('storage'), call('state.get', { at: spot(at) })),
        set: (v, at) => (need('storage'), call('state.set', { v: v === undefined ? null : v, at: spot(at), by: calls.get(at) || by })),
      }),
      // decision 635: a question of the app's own, only while something you tapped or typed is running
      confirm: (text, o) => call('dialog', { text: str(text, 600), yes: str(o && o.yes, 40), no: str(o && o.no, 40) }),
      choose: (text, options) => call('dialog', { text: str(text, 600), options: (Array.isArray(options) ? options : []).slice(0, 30).map((x) => (x && typeof x === 'object' ? { label: str(x.label, 100), value: x.value === undefined ? str(x.label, 100) : x.value } : { label: str(x, 100), value: x })) }),
      fetch: (url, opts) => call('fetch', { url: String(url), opts: opts || {} }).then((r) => ({ ...r, text: r.body })),
      chat: Object.freeze({
        info: () => (need('chat'), call('app', { what: 'chat.info' })),
        messages: (n) => (need('chat'), call('app', { what: 'chat.messages', args: n })),
        insert: (text) => (need('send'), call('app', { what: 'chat.insert', args: String(text ?? '') })),
        send: (text) => (need('send'), call('app', { what: 'chat.send', args: String(text ?? '') })),
      }),
      roleplay: Object.freeze({
        get: (at) => (need('roleplay'), call('app', { what: 'rp.get', at: spot(at) })),
        setScene: (o, at) => (need('roleplay'), call('app', { what: 'rp.scene', args: o, at: spot(at) })),
        note: (text, at) => (need('roleplay'), call('app', { what: 'rp.note', args: String(text ?? ''), at: spot(at) })),
      }),
    };
  };
  const rootScope = newScope();
  const root = api(rootScope);
  const oops = (where, e) => { const n = lineOf(e); out({ type: 'log', text: where + ': ' + str((e && e.message) || e, 400), at: n }); };
  const mod = root;
  /** A mod.inject whose services are all there runs; one that lost a service (or got another mod's) is taken down first. */
  const check = async (w) => {
    const by = w.names.every((n) => SERVICES[n]) ? w.names.map((n) => SERVICES[n].by).join(' ') : '';
    if (by === w.by) return;
    w.by = by;
    if (w.scope) { w.scope.close(); w.scope = null; }
    if (!by) return;
    const scope = (w.scope = newScope());
    try {
      const undo = await w.fn(Object.fromEntries(w.names.map((n) => [n, client(n)])), Object.freeze(api(scope)));
      if (typeof undo === 'function') { scope.own(undo); if (w.scope !== scope) scope.close(); }
    } catch (e) { oops('inject ' + w.names.join(', '), e); }
  };
  /** Every handler of an event, one after the other; each gets what the one before made of it. */
  const runHooks = async (event, payload, about) => {
    let cur = payload, res = null;
    for (const fn of (hooks[event] || []).slice()) {
      const r = await fn(cur, about);
      if (r == null) continue;
      if (event === 'userMessage') { if (typeof r === 'string' && r) cur = res = r; }
      else if (event === 'editReply') { if (typeof r === 'string' && r.trim()) { res = r; cur = { ...cur, content: r }; } }
      else if (event === 'afterTool') { if (typeof r.result === 'string') { res = { result: r.result }; cur = { ...cur, result: r.result }; } }
      else if (event === 'beforeTool') { if (r.block) return r; if (r.args) { res = { args: r.args }; cur = { ...cur, args: r.args }; } }
      else if (event === 'beforeRequest') {
        res ||= {};
        if (typeof r.system === 'string') { res.system = r.system; cur = { ...cur, system: r.system }; }
        for (const k of ['prepend', 'append']) if (Array.isArray(r[k])) res[k] = (res[k] || []).concat(r[k]);
      } else res = r;
    }
    return res;
  };
  /** Every guard is asked; one that refuses ends it, one that wants you asked is kept until the others have spoken. */
  const runGuards = async (call, about) => {
    const asks = [];
    for (const fn of guards.slice()) {
      const r = await fn(JSON.parse(JSON.stringify(call)), about);
      if (r == null || r === false || r === true) continue;
      if (typeof r === 'string') return { block: r };
      if (r.block) return { block: String(r.block === true ? 'not allowed' : r.block) };
      if (r.ask) asks.push({ ask: String(r.ask === true ? 'It wants your OK for this call.' : r.ask), key: r.key == null ? '' : str(r.key, 80) });
    }
    return asks.length ? { ask: asks.map((a) => a.ask).join('\\n'), key: asks.every((a) => a.key) ? asks.map((a) => a.key).join('+') : '' } : null;
  };
  const onHost = async (e) => {
    const m = e.data;
    if (!m || m.__host !== TOKEN) return;
    if (m.type === 'reply') {
      const p = pending.get(m.id);
      if (p) { pending.delete(m.id); by = p.by; m.ok ? p.resolve(m.value) : p.reject(new Error(m.error || 'failed')); }
    } else if (m.type === 'services') {
      by = null;
      for (const k of Object.keys(SERVICES)) delete SERVICES[k];
      Object.assign(SERVICES, m.services);
      for (const w of watchers.slice()) check(w);
    } else if (m.type === 'invoke') {
      by = { kind: m.kind, name: m.name, tap: !!m.tap };
      if (m.ctx) calls.set(m.ctx, by);
      try {
        const part = (kind) => { if (!Object.hasOwn(reg[kind], m.name)) throw new Error('the mod took this away'); return reg[kind][m.name]; };
        let value;
        if (m.kind === 'tool') value = await part('tool').run(m.args || {}, m.ctx || {});
        else if (m.kind === 'command') value = await part('command').run(m.args || '', m.ctx || {});
        else if (m.kind === 'panel') value = await part('panel').render(m.ctx || {}, m.ctx || {});
        else if (m.kind === 'block') value = await part('block').render(String(m.args || ''));
        else if (m.kind === 'panelMessage') { const p = part('panel'); if (!p.onMessage) throw new Error('this panel has no onMessage'); value = await p.onMessage(m.args, m.ctx || {}); }
        else if (m.kind === 'button') value = await part('button').run({ ...m.ctx, ...m.args }, m.ctx || {});
        else if (m.kind === 'source') value = await part('source').run(String(m.args.query || ''), m.args.opts || {});
        else if (m.kind === 'service') { const s = Object.hasOwn(provided, m.name) && provided[m.name]; if (!s || !Object.hasOwn(s, m.args.fn)) throw new Error('no such service'); value = await s[m.args.fn](...m.args.args); }
        else if (m.kind === 'guard') value = await runGuards(m.payload, m.ctx || {});
        else value = await runHooks(m.name, m.payload, m.ctx || {});
        out({ type: 'result', id: m.id, ok: true, value: value === undefined ? null : value });
      } catch (err) {
        out({ type: 'result', id: m.id, ok: false, error: String((err && err.message) || err), at: lineOf(err) });
      }
      if (m.ctx) calls.delete(m.ctx); // (one that is kept for later says nothing any more)
    }
  };
  // what goes wrong outside a call, and console.log, is in the mod's log (nobody sees a console on a phone)
  addEventListener('error', (e) => out({ type: 'log', text: 'error: ' + str(e.message || e, 400), at: lineOf(e.error) || inCode(e.lineno) }));
  addEventListener('unhandledrejection', (e) => oops('error', e.reason));
  if (typeof console !== 'undefined') for (const k of ['log', 'info', 'warn', 'error']) try { console[k] = (...a) => root.log(...a); } catch (e) { /* fine */ }
  // take away what could be used to reach outside (the CSP already blocks the network; this removes the obvious doors)
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'Worker', 'SharedWorker', 'indexedDB', 'caches', 'localStorage', 'sessionStorage', 'open', 'navigator']) {
    try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch (e) { try { window[k] = undefined; } catch (e2) { /* ignore */ } }
  }
  Object.defineProperty(window, 'mod', { value: Object.freeze(mod), configurable: false, writable: false });
  window.__ocmBoot = gotPort.then((port) => {
    send = port.postMessage.bind(port);
    port.onmessage = onHost;
    return (async () => { FIRST = rowsOf(new Error().stack)[0] || 0; /*MODCODE*/
 })();
  });
  window.__ocmBoot.then(
    () => { live = true; out({ type: 'ready', ...parts() }); },
    (err) => out({ type: 'error', error: String(err && err.message ? (err.name && err.name !== 'Error' ? err.name + ': ' : '') + err.message : err).slice(0, 800), at: lineOf(err) }),
  );
})();`;
