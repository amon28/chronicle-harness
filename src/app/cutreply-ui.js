// "A reply was cut off when the app was closed" (decision 611): offered once on the next start, above the message box,
// with one tap to go on – or done by itself when that is switched on. How it goes on: src/cutreply.js and engine.js.
import { $, el, hooks, pref, state, toast } from './core.js';
import { persist, selectConv } from './chatlist.js';
import { chatTitle } from './lock-ui.js';
import { answers, howToGoOn, mayGoOnAlone } from '../cutreply.js';

const how = (x) => howToGoOn(x.conv, x.msg, { resumable: !!hooks.canResume?.(x.conv, x.msg) });
const name = (c) => chatTitle(c, 'a chat').replace(/\s+/g, ' ').slice(0, 60);
let settled = false; // the app has started: models known, the first chat on screen
let node = null;
let drawnFor = null;

/** The replies still worth offering, the newest first. */
function left() {
  hooks.cutReplies = (hooks.cutReplies || []).filter((x) => how(x) && !state.runs.has(x.conv.id) && state.convs.includes(x.conv));
  return hooks.cutReplies.sort((a, b) => b.at - a.at);
}
const drop = (x) => (hooks.cutReplies = hooks.cutReplies.filter((y) => y !== x));

function draw() {
  if (!settled) return;
  // the chat you are in says it under the reply itself, with its own button
  const list = left().filter((x) => x.conv !== state.current);
  const x = list[0];
  if (node && x && drawnFor === x && node.dataset.n === String(list.length)) return;
  node?.remove();
  node = null;
  drawnFor = x || null;
  if (!x) return;
  node = el('div', 'cut-offer');
  node.id = 'cut-offer';
  node.dataset.n = String(list.length);
  node.setAttribute('role', 'status');
  node.append(el('div', 'cut-offer-text', `The app was closed before a reply in “${name(x.conv)}” was finished.${list.length > 1 ? ` (${list.length - 1} more)` : ''}`));
  const row = el('div', 'row gap-sm wrap');
  const go = el('button', 'primary-btn small', how(x) === 'retry' ? '↻ Try again' : '▶ Continue');
  go.title = how(x) === 'resume' ? 'Goes on from the steps it finished – they are not run again' : '';
  go.onclick = async () => {
    const h = how(x);
    hooks.goesOn?.(x.conv, true); // decision 714: the review of its phone changes waits for the reply
    await selectConv(x.conv.id);
    if (state.current !== x.conv || !h) return hooks.goesOn?.(x.conv, false), draw();
    drop(x);
    draw();
    hooks.goOnAfterClose?.(x.conv, h);
    setTimeout(() => hooks.goesOn?.(x.conv, false), 3000); // (it did not start after all)
  };
  const open = el('button', 'ghost-btn small', 'Open the chat');
  open.onclick = () => selectConv(x.conv.id);
  const no = el('button', 'ghost-btn small', 'Not now');
  no.onclick = () => {
    drop(x);
    draw();
  };
  row.append(go, open, no);
  node.append(row);
  $('.composer-wrap').prepend(node);
}

/** The switch in Settings: each goes on once, by itself, where you are not looking too. */
function alone() {
  if (!pref('continueCut') || !state.models.length) return;
  for (const x of left()) {
    const h = how(x);
    if (!mayGoOnAlone(x.conv, x.msg, x.at)) continue;
    // its older versions are swiped on screen: started over off screen, they would be lost
    if (h === 'retry' && state.current !== x.conv && x.msg.alts?.length) continue;
    x.conv.wentOn = answers(x.conv); // saved before it starts: if this very reply closes the app again, it is only offered
    drop(x);
    persist(x.conv);
    toast(`Going on with the reply in “${name(x.conv)}”`);
    hooks.goOnAfterClose?.(x.conv, h);
  }
}

hooks.repliesCut = () => {
  if (!settled || !hooks.cutReplies?.length) return;
  alone();
  draw();
};
// after the start's own work: the last chat opened, the models read
setTimeout(() => {
  settled = true;
  hooks.repliesCut();
}, globalThis.__ocmCutMs ?? 4000);
// another chat opened, a reply begun: the offer may be about this one, or no longer needed
const prev = hooks.toolsChanged;
hooks.toolsChanged = () => {
  prev?.();
  if (hooks.cutReplies?.length || node) draw();
};
