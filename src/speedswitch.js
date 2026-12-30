// Off switches for the speed changes: each one can be turned off on the phone without a new build,
// under Settings › Data › Speed switches. Kept in localStorage, not with the settings: they belong to this phone, and
// code that knows nothing of the app's state can read them, also while the app starts.
//
// Add one only when a change can really go wrong on the phone in a way the tests here cannot show (Android, memory, a
// provider), not for every change (decision 748): each keeps the old code alive. 20 of 48 went
// with decision 752; an entry one of them left in the storage (speed:<id>) is not read, shown or counted.
//
//   const fast = speedSwitch({ id: 'one-listener', group: 'chats', name: 'Send each piece of a reply to the page once' });
//   if (fast()) … the new way; else … the old way
// `group`: under which subject it stands (SPEED_GROUPS). `hint`: what else has to be known, in small print under the name.

export const SPEED_GROUPS = { chats: '💬 Chats and screen', files: '📁 Files and Linux', models: '🧠 Models', voice: '🔊 Voice', agents: '🤖 Agents and tools' };

const list = new Map(); // id → { id, group, name, hint, on: at first, change }

const stored = (id) => {
  try {
    return globalThis.localStorage?.getItem('speed:' + id) ?? null;
  } catch {
    return null; // no storage (a worker, a test): as at first
  }
};

/** → a function that says whether the new way is on. `on: false`: off until it was tried on a phone. */
export function speedSwitch({ id, group = '', name, hint = '', on = true, change = null }) {
  list.set(id, { id, group, name, hint, on, change });
  return () => speedOn(id);
}

export function speedOn(id) {
  const v = stored(id);
  return v == null ? !!list.get(id)?.on : v === '1';
}

/** What Settings shows. */
export const speedSwitches = () => [...list.values()].map((s) => ({ id: s.id, group: s.group, name: s.name, hint: s.hint, at: s.on, on: speedOn(s.id) }));

/** What a switch does when it changes. A fault there is that switch's own: the others are still told, and Settings still shows what is stored. */
function tell(s, on) {
  try {
    s.change?.(on);
  } catch (e) {
    console.error(e);
  }
}

export function setSpeed(id, on) {
  const s = list.get(id);
  if (!s) return;
  try {
    globalThis.localStorage?.setItem('speed:' + id, on ? '1' : '0');
  } catch {
    // no storage: it stays as at first
  }
  tell(s, on);
}

/** Those that are not as built in, back to that: only their own entries go. → how many */
export function resetSpeeds() {
  const off = speedSwitches().filter((s) => s.on !== s.at);
  for (const s of off) {
    try {
      globalThis.localStorage?.removeItem('speed:' + s.id);
    } catch {
      // no storage: it is as at first anyway
    }
    tell(list.get(s.id), s.at);
  }
  return off.length;
}
