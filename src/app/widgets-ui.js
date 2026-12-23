// The home-screen widget with content (decision 616): Settings › Notifications & background › Home-screen widgets adds one;
// what it shows is handed to Android (WidgetsPlugin.java) when it changed.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { chatOf, widgetData } from '../widgetdata.js';
import { loadMessages } from './chatlist.js';
import { chooseOne } from './choose.js';
import { $, hooks, personas, rpPersonaFlag, state, toast } from './core.js';

const Widgets = globalThis.__ocmWidgets || (Capacitor.isNativePlatform() ? registerPlugin('Widgets') : null);
let shown = null; // what the widgets on the home screen show: [{ kind, id }]
let sent = '';
let busy = false;

/** The characters the chooser offers: roleplay ones first, the most used ones at the top. */
function names() {
  const used = (p) => chatOf(state.convs, p.id)?.updatedAt || 0;
  return personas()
    .map((p) => ({ id: p.id, name: p.name, rp: rpPersonaFlag(p), at: used(p) }))
    .sort((a, b) => b.rp - a.rp || b.at - a.at || a.name.localeCompare(b.name))
    .slice(0, 60)
    .map(({ id, name }) => ({ id, name }));
}

/** Cheap when nothing changed: run every half minute, after a reply and when the app is left. */
async function sync({ again = false } = {}) {
  if (!Widgets || busy || !state.convs) return;
  busy = true;
  try {
    if (!shown || again) shown = (await Widgets.state()).shown || [];
    // the characters' chats are read from storage when they were not opened yet
    for (const s of shown) if (s.kind === 'char') await loadMessages(chatOf(state.convs, s.id));
    const what = { data: widgetData(shown, { convs: state.convs, unseen: state.unseen, current: document.hidden ? null : state.current?.id, personas: personas() }), names: names() };
    const key = JSON.stringify(what);
    if (key === sent) return;
    await Widgets.put(what);
    sent = key;
  } catch {
    /* an old app without the plugin, or storage that cannot be read now: the next round tries again */
  } finally {
    busy = false;
  }
}
hooks.syncWidgets = sync;
Widgets?.addListener('changed', () => sync({ again: true }));
document.addEventListener('visibilitychange', () => sync({ again: !document.hidden }));

$('#open-widgets').hidden = !Widgets;
$('#open-widgets').onclick = async () => {
  const kind = await chooseOne(
    'Add to the home screen',
    [
      { label: 'The next scheduled task', value: 'task' },
      { label: 'Chats with a new reply', value: 'unread' },
      { label: 'A character and their last line…', value: 'char' },
      { label: 'New chat and 🎤', sub: 'Two buttons', value: 'quick' },
    ],
    'To change one later, hold it on the home screen. Temporary and locked chats are never shown.',
  );
  if (!kind) return;
  let who = null;
  if (kind === 'char') {
    who = await chooseOne('Which character?', names().map((p) => ({ label: p.name, value: p })));
    if (!who) return;
  }
  await sync(); // the chooser and the widget have something to show at once
  const r = await Widgets.pin({ kind, id: who?.id || '', name: who?.name || '' }).catch(() => null);
  toast(r?.asked ? 'Confirm on your home screen' : 'Your home screen does not take widgets from an app: hold an empty spot there, choose Widgets, then Chronicle', 5000);
};
