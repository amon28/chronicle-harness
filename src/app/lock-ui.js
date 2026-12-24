// The app lock (Settings › Data) and locked chats (a chat's ⋮ menu), decision 610. Android does the asking
// and lays the lock over the app (AppLock.java); this file switches it on and keeps locked chats shut in the page.
// It imports only core.js: chatlist, engine and the sheets all call into it while they load.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isShut, lockNameOf } from '../chatlock.js';
import { setLockedChats } from '../memory.js';
import { $, hooks, state, toast } from './core.js';

const Lock = globalThis.__ocmLock || (Capacitor.isNativePlatform() ? registerPlugin('Lock') : null);
setLockedChats((id) => !!(state.convs || []).find((c) => c.id === id)?.locked);
const JUST_MS = 15000; // passed a moment ago (the app's own lock, the chat's menu): not asked twice in a row
const OPEN_MS = 60000; // a locked chat's menu was opened without the chat: how long that counts
const open = new Set(); // locked chats opened through their menu
const waiting = []; // what waits for the app lock to be opened

/** Can chats be locked here? In a browser nothing could ask for a fingerprint. */
export function canLock() {
  return !!Lock;
}
/** Shut: neither its name nor anything in it is shown. */
export function chatShut(c) {
  return isShut(c, { can: !!Lock, current: state.current?.id, open });
}
/** The name to show for a chat, wherever the app lists or mentions it. */
export function chatTitle(c, none = 'New chat') {
  return chatShut(c) ? lockNameOf(c) : c?.title || none;
}
/** The name of a chat that is mentioned in another one, from what was noted there (it may be locked, or gone by now). */
export function titleById(id, noted) {
  const c = (state.convs || []).find((x) => x.id === id);
  return c && chatShut(c) ? lockNameOf(c) : noted;
}
/** For what is kept or leaves the page (a log, a trace): a locked chat's name never, also while it is open. */
export function logTitle(c, none = 'a chat') {
  return c?.locked ? lockNameOf(c) : c?.title || none;
}

/** Once the app lock is open (at once when it is): a link or a share can arrive while the lock still lies over the app. */
export async function appUnlocked() {
  if (!Lock) return;
  let done;
  const opened = new Promise((r) => waiting.push((done = r))); // before asking: the event may overtake the answer
  const s = await Lock.state().catch(() => null);
  if (s?.locked) return opened;
  const i = waiting.indexOf(done);
  if (i >= 0) waiting.splice(i, 1);
}
hooks.appUnlocked = appUnlocked;
let lying = false; // the lock lies over the app now
hooks.isLocked = () => lying;
Lock?.addListener?.('lock', (e) => {
  lying = !!e?.locked;
  if (lying) {
    hooks.locked?.();
    hooks.interpLocked?.(); // the talk translator hears nobody behind the lock either (decision 650)
  }
  if (!e?.locked) waiting.splice(0).forEach((r) => r());
})?.catch?.(() => {});

/** Ask for the fingerprint, face or screen lock. → passed? */
async function prompt(title, within = JUST_MS) {
  await appUnlocked();
  const r = await Lock.ask({ title, within }).catch((e) => ({ ok: false, why: e?.message || '' }));
  if (r.ok && r.why === 'none') toast('This phone has no screen lock any more, so nothing was asked', 5000);
  if (!r.ok && r.why && !['cancelled', 'busy'].includes(r.why)) toast(r.why, 5000);
  return !!r.ok;
}
/** Open a shut chat. menu: only its menu – it is shut again a minute later. → passed? */
export async function openShut(c, { menu = false } = {}) {
  if (!chatShut(c)) return true;
  if (!(await prompt(`Open “${lockNameOf(c)}”`))) return false;
  open.add(c.id);
  if (menu)
    setTimeout(() => {
      if (!open.delete(c.id)) return;
      hooks.lockChanged?.();
    }, OPEN_MS);
  return true;
}
/** Another chat is on the screen, or the app went away: every other locked chat is shut again. */
export function shutOthers() {
  open.clear();
  // nothing of an open locked chat in the recent apps or a screenshot, and the app locks with it when it is away
  Lock?.chat?.({ open: !!state.current?.locked })?.catch?.(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || !open.size) return;
  open.clear();
  hooks.lockChanged?.();
});

const HONEST =
  'It opens with your fingerprint, your face or the phone’s screen lock. Until then it is not shown, search and other chats’ assistants do not find it, and its notifications say only “A locked chat”. It is not encrypted: it is stored like your other chats, so it is also in your backups, and the assistant’s Linux tools could read its files. What the assistant had already learned from it as facts about you stays in Memory, and pictures it made before stay in the Image Studio’s history.';
/** The chat menu's "Lock this chat" / "Remove the lock". → changed? */
export async function toggleChatLock(c) {
  if (c.locked) {
    if (!(await prompt('Remove this chat’s lock'))) return false;
    delete c.locked;
    delete c.lockName;
    return true;
  }
  const s = await Lock.state().catch(() => null);
  if (!s?.possible) {
    toast('This phone has no screen lock, so nothing could open the chat again. Set a PIN, a pattern or a password in Android’s settings first.', 7000);
    return false;
  }
  const name = await hooks.askText('Lock this chat', lockNameOf(c), { hint: `${HONEST} The name below is what your chat list calls it.`, ok: 'Lock it', max: 40 });
  if (name == null) return false;
  c.locked = true;
  c.lockName = name.replace(/\s+/g, ' ').trim() || lockNameOf({});
  return true;
}

// ---------- Settings › Data › App lock ----------
async function paint(s) {
  s ||= await Lock.state().catch(() => null);
  if (!s) return;
  $('#lock-on').checked = !!s.on;
  $('#lock-after').value = String(s.after);
  $('#lock-secret').checked = !!s.secret;
  $('#lock-more').hidden = !s.on;
  $('#lock-note').hidden = s.possible;
  $('#lock-note').textContent = s.on
    ? 'This phone has no screen lock any more, so Chronicle opens without asking.'
    : 'This phone has no screen lock. Set a PIN, a pattern or a password in Android’s settings (Security) first – a fingerprint alone is not possible either.';
}
async function change(what) {
  try {
    await paint(await Lock.set(what));
    return true;
  } catch (e) {
    if (e?.message && !['cancelled', 'busy'].includes(e.message)) toast(e.message, 6000);
    await paint();
    return false;
  }
}
if (Lock) {
  $('#lock-box').hidden = false;
  $('#lock-on').onchange = async (e) => {
    const on = e.target.checked;
    e.target.checked = !on; // it is on once the prompt was passed
    if ((await change({ on })) && on) toast('The app lock is on');
  };
  $('#lock-after').onchange = (e) => change({ after: Number(e.target.value) });
  $('#lock-secret').onchange = (e) => change({ secret: e.target.checked });
  hooks.paintLock = () => paint();
  paint();
}
