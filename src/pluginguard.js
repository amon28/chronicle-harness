// A call into the phone's Java that fails with an error there got no answer (decision 610): Capacitor would have closed
// the app, decision 411 kept it running, and whatever waited for that call waited for good – a button that stays "busy".
// Java now says which call failed (CrashLog.tell), and here that call is turned down like any other error.
//
// Java knows the plugin and the method, not which of several open calls it was. The plugin calls are taken one after
// the other, so it is one sent just before: those are turned down, one that has been working for long is not.
import { Capacitor } from '@capacitor/core';

const JUST_SENT_MS = 3000;

/** The calls that have no answer yet. */
export function openCalls(now = () => Date.now()) {
  const open = new Set();
  return {
    add(plugin, method, reject) {
      const c = { plugin, method, reject, at: now() };
      open.add(c);
      return () => open.delete(c);
    },
    /** Which of them Java can have failed on. */
    failed(plugin, method, at = now()) {
      const same = [...open].filter((c) => c.plugin === plugin && c.method === method && c.at <= at);
      if (same.length < 2) return same;
      const last = same.at(-1).at;
      return same.filter((c) => c.at >= Math.min(last, at - JUST_SENT_MS));
    },
    size: () => open.size,
  };
}

export const failText = ({ plugin, method, why } = {}) => `The phone could not do this: ${plugin}.${method} failed${why ? ` (${String(why).slice(0, 200)})` : ''}`;

export function guardPluginCalls(cap, target, calls = openCalls()) {
  const send = cap?.nativePromise;
  if (typeof send !== 'function') return null; // a browser
  cap.nativePromise = (plugin, method, options) =>
    new Promise((resolve, reject) => {
      const done = calls.add(plugin, method, reject);
      send(plugin, method, options).then(
        (r) => (done(), resolve(r)),
        (e) => (done(), reject(e)),
      );
    });
  target.addEventListener('ocmPluginFailed', (e) => {
    for (const c of calls.failed(e.plugin, e.method, e.at || undefined)) c.reject(Object.assign(new Error(failText(e)), { code: 'PLUGIN_FAILED' }));
  });
  return calls;
}
if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) guardPluginCalls(Capacitor, window);
