// What runs inside a mod's frame before the mod's own code (see mods.js, docs/MODS.md): the `mod` object, and the way
// back to the app. Every part a mod registers can be taken back again (decision 583): what registers returns a function
// that does it, and mod.inject gives a scope of its own whose parts all go when a service it needs goes away.
export const shim = (token, manifest, services = {}) => `
(() => {
  const TOKEN = ${JSON.stringify(token)};
  const PERMS = ${JSON.stringify(manifest.permissions)};
  // only the MessagePort the app hands over before the mod's code starts reaches the app (decision 273): a page the
  // frame is navigated to never gets it. Loading another page is cancelled where the Navigation API exists; a page
  // that goes anyway says so on its way out ("left"), and the app stops the mod.
  let send = null;
  const out = (m) => send && send({ __mod: TOKEN, ...m });
  try {
    if (typeof navigation !== 'undefined') navigation.addEventListener('navigate', (e) => { if (e.cancelable) e.preventDefault(); out({ type: 'log', text: 'blocked: the mod tried to load another page (' + String(e.destination && e.destination.url).slice(0, 120) + ')' }); });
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
  const call = (type, payload) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); out({ type, id, ...payload }); });
  const has = (p) => PERMS.includes(p);
  const need = (p) => { if (!has(p)) throw new Error('This mod did not ask for the "' + p + '" permission'); };
  const SERVICES = ${JSON.stringify(services).replace(/</g, '\\u003c')};
  const reg = { tool: {}, command: {}, source: {}, panel: {}, button: {}, block: {} }, hooks = {}, provided = {}, watchers = [];
  const str = (v, n) => String(v ?? '').slice(0, n);
  const parts = () => ({
    buttons: Object.entries(reg.button).map(([n, b]) => ({ name: n, label: str(b.label || n, 30), icon: str(b.icon, 8), place: ['message', 'menu'].includes(b.place) ? b.place : 'box', on: ['user', 'assistant'].includes(b.on) ? b.on : '' })),
    tools: Object.entries(reg.tool).map(([n, t]) => ({ name: n, description: String(t.description || ''), parameters: t.parameters || { type: 'object', properties: {} } })),
    commands: Object.entries(reg.command).map(([n, c]) => ({ name: n, description: String(c.description || '') })),
    hooks: Object.keys(hooks).filter((k) => hooks[k].length),
    sources: Object.entries(reg.source).map(([n, s]) => ({ name: n, description: String(s.description || '') })),
    panels: Object.entries(reg.panel).map(([n, p]) => ({ name: n, description: String(p.description || ''), icon: str(p.icon, 4), pin: !!p.pin })),
    blocks: Object.entries(reg.block).map(([n, b]) => ({ name: n, hint: str(b.hint, 300) })),
    services: Object.entries(provided).map(([n, api]) => ({ name: n, fns: Object.keys(api) })),
  });
  let live = false, queued = false;
  const changed = () => {
    if (!live || queued) return;
    queued = true;
    Promise.resolve().then(() => { queued = false; out({ type: 'parts', ...parts() }); });
  };
  const newScope = () => {
    const own = [];
    return {
      own(undo) { const f = () => { const i = own.indexOf(f); if (i < 0) return; own.splice(i, 1); try { undo(); } catch (e) { root.log('cleanup: ' + (e && e.message || e)); } }; own.push(f); return f; },
      close() { for (const f of own.slice().reverse()) f(); },
    };
  };
  const client = (name) => {
    const s = SERVICES[name];
    return s ? Object.freeze(Object.fromEntries(s.fns.map((f) => [f, (...args) => call('service', { name, fn: f, args })]))) : null;
  };
  const NAME = /^[A-Za-z][A-Za-z0-9 ._-]{0,30}$/, SERVICE = /^[a-z][a-z0-9-]{1,30}$/;
  const EVENTS = { beforeRequest: 'request', afterReply: 'chat', userMessage: 'chat', chatOpen: 'chat', settingsChanged: '', editReply: 'edit', beforeTool: 'toolhook', afterTool: 'toolhook', sceneChange: 'roleplay' };
  const api = (scope) => {
    const put = (kind, name, def) => { reg[kind][name] = def; changed(); return scope.own(() => { if (reg[kind][name] === def) { delete reg[kind][name]; changed(); } }); };
    return {
      id: ${JSON.stringify(manifest.id)}, name: ${JSON.stringify(manifest.name)}, version: ${JSON.stringify(manifest.version)},
      tool(def) { need('tools'); if (!def || !/^[a-z][a-z0-9_]{1,40}$/.test(def.name || '')) throw new Error('tool names are lowercase_with_underscores'); return put('tool', def.name, def); },
      command(def) { need('commands'); if (!def || !/^[a-z][a-z0-9-]{1,30}$/.test(def.name || '')) throw new Error('command names are lowercase-with-hyphens'); return put('command', def.name, def); },
      searchSource(def) { need('search'); if (!def || !NAME.test(def.name || '') || typeof def.run !== 'function') throw new Error('a search source needs a name and a run(query, opts) function'); return put('source', def.name, def); },
      panel(def) { need('panel'); if (!def || !NAME.test(def.name || '') || typeof def.render !== 'function') throw new Error('a panel needs a name and a render() function that returns text'); return put('panel', def.name, def); },
      button(def) { need('buttons'); if (!def || !NAME.test(def.name || '') || typeof def.run !== 'function') throw new Error('a button needs a name and a run(ctx) function'); if (def.place === 'message') need('chat'); return put('button', def.name, def); },
      block(def) { need('blocks'); if (!def || !/^[a-z][a-z0-9-]{1,30}$/.test(def.name || '') || typeof def.render !== 'function') throw new Error('a block needs a name (lowercase-with-hyphens) and a render(text) function'); return put('block', def.name, def); },
      on(event, fn) {
        if (typeof fn !== 'function') throw new Error('mod.on needs a function');
        if (/^mod:[\\w.-]{1,40}$/.test(event)) need('share');
        else if (!Object.hasOwn(EVENTS, event)) throw new Error('Unknown event ' + event);
        else if (EVENTS[event]) need(EVENTS[event]);
        (hooks[event] ||= []).push(fn);
        changed();
        return scope.own(() => { hooks[event] = hooks[event].filter((f) => f !== fn); changed(); });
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
      every(seconds, fn) { const t = setInterval(async () => { try { await fn(); } catch (e) { root.log('every: ' + (e && e.message || e)); } }, Math.max(1, Number(seconds) || 60) * 1000); return scope.own(() => clearInterval(t)); },
      theme(def) { need('theme'); out({ type: 'theme', theme: def || null }); return scope.own(() => out({ type: 'theme', theme: null })); },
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
      fetch: (url, opts) => call('fetch', { url: String(url), opts: opts || {} }).then((r) => ({ ...r, text: r.body })),
      chat: Object.freeze({
        info: () => (need('chat'), call('app', { what: 'chat.info' })),
        messages: (n) => (need('chat'), call('app', { what: 'chat.messages', args: n })),
        insert: (text) => (need('send'), call('app', { what: 'chat.insert', args: String(text ?? '') })),
        send: (text) => (need('send'), call('app', { what: 'chat.send', args: String(text ?? '') })),
      }),
      roleplay: Object.freeze({
        get: () => (need('roleplay'), call('app', { what: 'rp.get' })),
        setScene: (o) => (need('roleplay'), call('app', { what: 'rp.scene', args: o })),
        note: (text) => (need('roleplay'), call('app', { what: 'rp.note', args: String(text ?? '') })),
      }),
    };
  };
  const rootScope = newScope();
  const root = api(rootScope);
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
    } catch (e) { root.log('inject ' + w.names.join(', ') + ': ' + (e && e.message || e)); }
  };
  /** Every handler of an event, one after the other; each gets what the one before made of it. */
  const runHooks = async (event, payload) => {
    let cur = payload, res = null;
    for (const fn of (hooks[event] || []).slice()) {
      const r = await fn(cur);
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
  const onHost = async (e) => {
    const m = e.data;
    if (!m || m.__host !== TOKEN) return;
    if (m.type === 'reply') {
      const p = pending.get(m.id);
      if (p) { pending.delete(m.id); m.ok ? p.resolve(m.value) : p.reject(new Error(m.error || 'failed')); }
    } else if (m.type === 'services') {
      for (const k of Object.keys(SERVICES)) delete SERVICES[k];
      Object.assign(SERVICES, m.services);
      for (const w of watchers.slice()) check(w);
    } else if (m.type === 'invoke') {
      try {
        const part = (kind) => { if (!Object.hasOwn(reg[kind], m.name)) throw new Error('the mod took this away'); return reg[kind][m.name]; };
        let value;
        if (m.kind === 'tool') value = await part('tool').run(m.args || {}, m.ctx || {});
        else if (m.kind === 'command') value = await part('command').run(m.args || '', m.ctx || {});
        else if (m.kind === 'panel') value = await part('panel').render(m.args || {});
        else if (m.kind === 'block') value = await part('block').render(String(m.args || ''));
        else if (m.kind === 'panelMessage') { const p = part('panel'); if (!p.onMessage) throw new Error('this panel has no onMessage'); value = await p.onMessage(m.args); }
        else if (m.kind === 'button') value = await part('button').run(m.args || {});
        else if (m.kind === 'source') value = await part('source').run(String(m.args.query || ''), m.args.opts || {});
        else if (m.kind === 'service') { const s = Object.hasOwn(provided, m.name) && provided[m.name]; if (!s || !Object.hasOwn(s, m.args.fn)) throw new Error('no such service'); value = await s[m.args.fn](...m.args.args); }
        else value = await runHooks(m.name, m.payload);
        out({ type: 'result', id: m.id, ok: true, value: value === undefined ? null : value });
      } catch (err) {
        out({ type: 'result', id: m.id, ok: false, error: String((err && err.message) || err) });
      }
    }
  };
  // what goes wrong outside a call, and console.log, is in the mod's log (nobody sees a console on a phone)
  addEventListener('error', (e) => root.log('error: ' + (e.message || e)));
  addEventListener('unhandledrejection', (e) => root.log('error: ' + (e.reason && e.reason.message || e.reason)));
  if (typeof console !== 'undefined') for (const k of ['log', 'info', 'warn', 'error']) try { console[k] = (...a) => root.log(...a); } catch (e) { /* fine */ }
  // take away what could be used to reach outside (the CSP already blocks the network; this removes the obvious doors)
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'Worker', 'SharedWorker', 'indexedDB', 'caches', 'localStorage', 'sessionStorage', 'open', 'navigator']) {
    try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch (e) { try { window[k] = undefined; } catch (e2) { /* ignore */ } }
  }
  Object.defineProperty(window, 'mod', { value: Object.freeze(mod), configurable: false, writable: false });
  window.__ocmBoot = gotPort.then((port) => {
    send = port.postMessage.bind(port);
    port.onmessage = onHost;
    return (async () => { /*MODCODE*/
 })();
  });
  window.__ocmBoot.then(
    () => { live = true; out({ type: 'ready', ...parts() }); },
    (err) => out({ type: 'error', error: String((err && err.stack) || err).slice(0, 800) }),
  );
})();`;
