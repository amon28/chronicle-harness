// /best 2 <task> (decision 615): two or three attempts, one after the other, each in a copy of this chat; a strip above
// the message box says how they stand, and a sheet puts what each changed next to the others: "Take this one".
import { changeList } from '../planmode.js';
import { collapseDiff, lineDiff } from '../diff.js';
import { getWorkspace, recordCheckpoint, sessionChanges, snapshotFiles, wsDelete, wsPut } from '../sandbox.js';
import { attemptMessages, attemptNote, attemptState, clashes, parseBest, sizeOf } from '../tries.js';
import { chooseOne, confirmSheet } from './choose.js';
import { chatDeleted, deleteChat, loadConvs, messagesLoaded, openSheet, persist, selectConv } from './chatlist.js';
import { $, convIsRp, el, fmtTokens, hooks, isGroup, renderMarkdown, state, toast, toolsOn } from './core.js';
import { updateFilesChip } from './extras.js';
import { chatTitle } from './lock-ui.js';
import { changesCard, contextNow, renderMessages } from './render.js';
import { wordsOf } from '../notices.js';

const chat = (id) => state.convs.find((c) => c.id === id) || null;
const diff = (a, b) => collapseDiff(lineDiff(a, b), 2);
const stopped = new Set(); // chats whose attempts you stopped: the next one does not start
const going = new Set(); // chats whose attempts are being made now
const stateOf = (id, conv) => {
  const c = chat(id);
  return c ? attemptState(c, { running: state.runs.has(id), asking: state.asking.has(id), stopped: state.stopped.has(id), loaded: messagesLoaded(c), was: conv.tries?.ended?.[id] }) : 'failed';
};

/** /best from the message box. → true when it was one (taken or refused), and the box may be emptied: 'took'. */
hooks.bestOf = async (conv, text) => {
  const b = parseBest(text);
  if (!b) return false;
  const no = (t) => (toast(t, 5000), true);
  if (!b.task) return no('Write the task after it, e.g. /best 2 make the start page load faster');
  if (convIsRp(conv) || isGroup(conv)) return no('/best is for tasks, not for roleplay or group chats');
  if (conv.acp || hooks.ccShown?.()) return no('/best works with the app’s own assistant, not in a Claude Code, Antigravity or Codex chat');
  if (conv.temp) return no('/best keeps copies of the chat, so not in a temporary chat');
  if (!toolsOn(conv)) return no('Switch 🛠 Tools on first: /best compares what each attempt does to the files');
  if (state.pending.length) return no('/best cannot carry attachments – send them first, then /best');
  if (state.runs.has(conv.id)) return no('Wait for the reply to finish');
  if (conv.tries) return no('There are attempts here already – take one or close them first');
  const { tokens } = conv.messages.length ? contextNow(conv) : { tokens: 0 };
  const cost = `Each attempt is a whole reply with all its steps${tokens ? `, and reads this chat (about ${fmtTokens(tokens)} tokens) at each step` : ''}. They run one after the other, each in a copy of this chat and its files; this chat stays as it is until you take one.\n\nOnly the files are separate. Programs installed in the app’s Linux are shared, and pushing, your PC and the phone folder are off for attempts.`;
  const opts = (b.n ? [b.n] : [2, 3]).map((n) => ({ label: `${n} attempts`, value: n, sub: `about ${n} times the cost of one reply` }));
  const n = await chooseOne('Try it more than once?', [...opts, { label: 'Not now', value: 0 }], cost);
  if (!n) return true;
  start(conv, b.task, n).catch((e) => toast(`The attempts could not start: ${e?.message || e}`, 6000));
  return 'took';
};

async function start(conv, task, n) {
  const list = [];
  for (let i = 1; i <= n; i++) {
    const copy = await hooks.forkChat(conv, null, {
      stay: true,
      change: (c) => {
        c.title = `Try ${i} of ${n}: ${task.replace(/\s+/g, ' ').slice(0, 50)}`;
        c.agentMode = 'readonly'; // the phone folder has no copy
        delete c.goal; // a goal would go on by itself after the attempt
        c.messages.push({ role: 'user', content: `${task}\n\n${attemptNote(i, n)}`, at: Date.now(), attempt: { task, of: conv.id } });
      },
    });
    list.push(copy.id);
  }
  if (!conv.title && !conv.messages.some((m) => m.role === 'user')) conv.title = task.replace(/\s+/g, ' ').slice(0, 60); // a new chat: its first words are here
  conv.tries = { task, at: Date.now(), list };
  await persist(conv);
  goOn(conv);
}

/** The attempts not made yet, one after the other. */
async function goOn(conv) {
  if (going.has(conv.id)) return;
  going.add(conv.id);
  stopped.delete(conv.id);
  try {
    for (const id of conv.tries?.list || []) {
      if (stopped.has(conv.id) || !conv.tries || chatDeleted(conv.id)) break; // (deleted: nobody waits for the rest)
      if (stateOf(id, conv) !== 'waiting') continue;
      const c = chat(id);
      if (!messagesLoaded(c)) await hooks.loadMessages?.(c);
      if (!messagesLoaded(c) || stateOf(id, conv) !== 'waiting') continue; // it was made before the app was closed
      setTimeout(paint, 300);
      await hooks.runAttempt(c);
      const last = c.messages.at(-1);
      if (state.stopped.has(id) && last?.role === 'assistant') {
        last.halted = sizeOf(last); // half made: it must not pass for a finished one, after a restart either
        await persist(c);
      }
      const s = stateOf(id, conv);
      if (conv.tries && s !== 'waiting') (conv.tries.ended ||= {})[id] = s;
      await persist(conv);
    }
  } finally {
    going.delete(conv.id);
    paint();
  }
  const ready = (conv.tries?.list || []).filter((id) => stateOf(id, conv) === 'done').length;
  if (ready) toast(`${ready} attempt${ready === 1 ? ' is' : 's are'} ready to compare${state.current?.id === conv.id ? '' : ` in “${chatTitle(conv, 'the chat')}”`}`, 5000);
}

const WORDS = { waiting: 'not started', working: 'working…', asks: '❓ waits for you', done: '✓ done', failed: '✗ stopped' };
let node = null;
let sig = '';
function paint() {
  const conv = state.current;
  const tries = conv?.tries;
  const states = (tries?.list || []).map((id) => stateOf(id, conv));
  const now = tries ? [conv.id, going.has(conv.id), ...states].join('|') : '';
  if (now === sig) return;
  sig = now;
  node?.remove();
  node = null;
  if (!tries) return;
  node = el('div', 'tries-bar');
  node.id = 'tries-bar';
  const button = (label, run, cls = 'chip') => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.onclick = run;
    return b;
  };
  tries.list.forEach((id, i) => {
    const b = button(`Try ${i + 1}: ${chat(id) ? WORDS[states[i]] : 'deleted'}`, () => chat(id) && selectConv(id));
    b.setAttribute('aria-label', `Open the chat of attempt ${i + 1}`);
    node.append(b);
  });
  const busy = going.has(conv.id) || states.some((s) => s === 'working' || s === 'asks');
  if (busy) node.append(button('⏹ Stop', () => stopAll(conv)));
  else if (states.includes('waiting')) node.append(button('▶ Go on', () => goOn(conv)));
  if (states.includes('done')) node.append(button('Compare', () => compare(conv), 'chip primary-chip'));
  if (!busy) {
    const x = button('×', () => finish(conv), 'icon-btn small');
    x.setAttribute('aria-label', 'Take none of them');
    node.append(x);
  }
  $('.composer-wrap').prepend(node);
}
const syncBefore = hooks.syncRuns;
hooks.syncRuns = () => {
  syncBefore?.();
  paint();
};
setInterval(paint, 1500); // a question waiting for you, a chat deleted

function stopAll(conv) {
  stopped.add(conv.id);
  for (const id of conv.tries?.list || []) {
    if (!state.runs.has(id)) continue;
    state.stopped.add(id); // as its own Stop button does: half made, it passed for "✓ done" and could be taken (decision 732)
    state.runs.get(id).cancel?.();
  }
  paint();
}

/** What each did, next to the others. */
async function compare(conv) {
  const cards = []; // put in at once: a second tap while the files are read made each card twice (decision 732)
  $('#tries-task').textContent = conv.tries.task;
  for (const [i, id] of conv.tries.list.entries()) {
    const c = chat(id);
    if (c && !messagesLoaded(c)) await hooks.loadMessages?.(c);
    if (!c || stateOf(id, conv) !== 'done') continue;
    const w = await getWorkspace(id);
    const files = changeList(sessionChanges(w), w.files, diff, { maxFiles: 60, maxOps: 200 });
    const card = el('div', 'try-card');
    const says = c.messages.findLast((m) => m.role === 'assistant');
    const steps = (says?.rounds || []).reduce((n, r) => n + (r.calls?.length || 0), 0);
    card.append(el('h3', null, `Try ${i + 1}`), el('div', 'hint', [files.length ? `${files.length} file${files.length === 1 ? '' : 's'} changed` : 'no files changed', steps ? `${steps} tool step${steps === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')));
    const words = el('div', 'md try-says');
    words.innerHTML = renderMarkdown((wordsOf(says) || '(no words)').slice(0, 6000));
    card.append(words);
    if (files.length) card.append(changesCard(files));
    const row = el('div', 'row gap-sm wrap');
    const take = el('button', 'primary-btn small try-take', 'Take this one');
    take.onclick = () => takeOver(conv, c, i + 1).catch((e) => toast(`Not taken: ${e?.message || e}`, 6000));
    const see = el('button', 'ghost-btn small', 'Open its chat');
    see.onclick = () => (openSheet('#tries-sheet', false), selectConv(id));
    row.append(...(conv.tries.taken ? [] : [take]), see);
    card.append(row);
    cards.push(card);
  }
  $('#tries-list').replaceChildren(...cards);
  openSheet('#tries-sheet', true);
}

/** Its files and its messages come into the chat it was made for, as one reply that can be undone like any other. */
async function takeOver(conv, c, i) {
  if (state.runs.has(conv.id) || state.runs.has(c.id)) return toast('Wait for the reply to finish');
  const from = await getWorkspace(c.id);
  const ws = await getWorkspace(conv.id);
  const changes = sessionChanges(from);
  const lost = clashes(changes, ws.files);
  if (lost.length && !(await confirmSheet('Write over newer files?', `Changed in this chat since the attempts began:\n${lost.slice(0, 12).join('\n')}${lost.length > 12 ? `\n… and ${lost.length - 12} more` : ''}\n\nTaking try ${i} puts its versions in their place. ↩ Undo brings them back.`, 'Take it anyway'))) return;
  if (state.runs.has(conv.id) || !conv.tries || conv.tries.taken) return; // a reply began, or it was taken, while the question was open
  const before = snapshotFiles(ws);
  for (const ch of changes) {
    const f = from.files[ch.path];
    if (f) wsPut(ws, ch.path, new Uint8Array(f.data), { exact: true, exec: !!f.exec, ...(f.mode != null ? { mode: f.mode } : {}) });
    else if (ws.files[ch.path]) wsDelete(ws, ch.path, { exact: true });
  }
  const ck = recordCheckpoint(ws, before);
  const msgs = attemptMessages(c.messages);
  const last = msgs.findLast((m) => m.role === 'assistant');
  if (ck && last) {
    const count = (k) => ck.changes.filter((x) => x.kind === k).length;
    last.checkpoint = { id: ck.id, count: ck.changes.length, created: count('created'), changed: count('changed'), deleted: count('deleted'), phone: 0, files: changeList(ck.changes, ws.files, diff) };
  }
  conv.messages.push(...msgs);
  conv.tries.taken = true; // also when the question below is closed: not a second time (decision 650)
  await persist(conv);
  openSheet('#tries-sheet', false);
  if (state.current === conv) renderMessages();
  updateFilesChip();
  hooks.workspaceChanged?.();
  toast(`Try ${i} is in this chat now${ck ? ' – ↩ Undo under the reply takes its files back' : ''}`, 5000);
  await finish(conv);
}

/** Done with them: the copies can go. */
async function finish(conv) {
  const left = (conv.tries?.list || []).map(chat).filter(Boolean);
  const v = left.length ? await chooseOne('And the attempts’ own chats?', [{ label: `Delete the ${left.length} copies`, value: 'delete', danger: true, sub: 'their files go with them' }, { label: 'Keep them in the chat list', value: 'keep' }]) : 'keep';
  if (!v) return; // closed: they stay as they are, with the strip
  conv.tries = null; // not deleted: a chat with nothing else in it would not be saved (chatlist.js persist), and they would be back
  await persist(conv);
  if (v === 'delete') {
    // one the database refuses stays in the list, and the others go all the same (decision 720)
    const kept = [];
    for (const c of left) await deleteChat(c, { reload: false }).catch((e) => kept.push(`“${chatTitle(c)}” could not be deleted: ${e.message}`));
    await loadConvs();
    if (kept.length) toast(kept.join('\n'), 7000);
  }
  paint();
}
