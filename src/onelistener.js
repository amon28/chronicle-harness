// One native listener per event name, for a plugin whose every request listens for itself (GoStream).
// Capacitor sends an event once per listener (Plugin.java, notifyListeners): with four replies at once each streamed
// piece crossed from Android to the page four times, and three of the copies were thrown away by their id. Here the
// page keeps one lasting listener per event and hands the event on itself. addListener keeps its shape, a promise of
// a handle with remove(), so the callers know nothing of it.
import { speedSwitch } from './speedswitch.js';

export function oneListener(plugin) {
  const events = new Map(); // event name → { subs, native: the promise of Android's handle }

  /** Nobody listens and the new way is off: Android's listener goes, or the old way would pay for one copy more. */
  const letGo = () => {
    for (const [name, ev] of events) {
      if (ev.subs.length) continue;
      events.delete(name);
      ev.native.then((h) => h?.remove?.()).catch(() => {});
    }
  };
  const single = speedSwitch({ id: 'one-listener', group: 'chats', name: 'Send each piece of a reply to the page once', change: (on) => on || letGo() });

  const open = (name) => {
    const ev = { subs: [], native: null };
    ev.native = Promise.resolve(
      plugin.addListener(name, (data) => {
        // the list is replaced, never changed: who comes or goes meanwhile does not disturb this round
        for (const sub of ev.subs) {
          if (sub.gone) continue;
          try {
            sub.fn(data);
          } catch (e) {
            console.error(e); // one request's fault is not the others'
          }
        }
      }),
    );
    events.set(name, ev);
    ev.native.catch(() => events.get(name) === ev && events.delete(name)); // refused: the next one asks again
    return ev;
  };

  const addListener = async (name, fn) => {
    if (!single()) return plugin.addListener(name, fn);
    const ev = events.get(name) || open(name);
    const sub = { fn, gone: false };
    // on the list before Android has answered: nothing that comes in between is missed
    ev.subs = [...ev.subs, sub];
    await ev.native;
    return {
      remove: async () => {
        sub.gone = true;
        ev.subs = ev.subs.filter((s) => s !== sub);
        if (!single()) letGo();
      },
    };
  };

  // Capacitor's plugin object makes its methods when they are asked for, so they cannot be copied over
  return new Proxy(plugin, { get: (t, p) => (p === 'addListener' ? addListener : t[p]) });
}
