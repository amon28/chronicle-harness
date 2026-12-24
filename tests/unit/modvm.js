// Mods for unit tests: the real shim in a vm, with a page that is only the messages between app and frame.
import { afterEach, beforeEach } from 'vitest';
import vm from 'node:vm';
import { ModHost } from '../../src/mods.js';

/** The mod's own page, in the frame inside the app's (runscript.js framed, decision 650). */
export const pageIn = (doc) => (/ srcdoc="([^"]*)"/.exec(doc)?.[1] ?? doc).replace(/&quot;/g, '"').replace(/&amp;/g, '&');

export const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const saved = {};
beforeEach(() => {
  saved.window = globalThis.window;
  saved.document = globalThis.document;
  const winL = new Set();
  globalThis.window = { addEventListener: (t, f) => t === 'message' && winL.add(f), removeEventListener: (t, f) => winL.delete(f) };
  globalThis.document = {
    body: { append: (f) => f.load() },
    createElement: () => {
      const inL = new Set();
      const frame = { style: {}, setAttribute() {}, remove() { inL.clear(); } };
      frame.contentWindow = { postMessage: (data, _o, ports = []) => setTimeout(() => [...inL].forEach((f) => f({ data, ports, source: sb.parent }))) };
      const sb = { setTimeout, clearTimeout, setInterval, clearInterval, Promise, console: {}, Intl, addEventListener: (t, f) => t === 'message' && inL.add(f), removeEventListener: (t, f) => inL.delete(f) };
      sb.parent = { postMessage: (data) => setTimeout(() => [...winL].forEach((f) => f({ data, source: frame.contentWindow }))) };
      sb.window = sb;
      frame.load = () => vm.runInContext(/<script>([\s\S]*)<\/script>/.exec(pageIn(frame.srcdoc))[1], vm.createContext(sb));
      return frame;
    },
  };
});
const hosts = [];
afterEach(() => {
  hosts.splice(0).forEach((h) => [...h.running.values()].forEach((i) => i.stop()));
  globalThis.window = saved.window;
  globalThis.document = saved.document;
});
export const host = (mods, more = {}) => {
  const settings = { mods };
  const h = new ModHost({ getSettings: () => settings, save() {}, toast() {}, onChange() {}, ...more });
  h.settings = settings;
  hosts.push(h);
  return h;
};
export const rec = (id, code, permissions = [], more = {}) => ({ id, name: id, version: '1', permissions, code, ...more });
