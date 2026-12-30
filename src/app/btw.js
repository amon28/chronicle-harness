// /btw <question>: a small side chat about the chat, in a panel above the message box (decisions 146, 615). Its
// questions and answers are never added to the conversation by themselves, so later replies do not see them, and a
// reply that is running goes on undisturbed (its own requests, its own session id, its own shell). It may look things
// up with the tools that only look. "Put into the chat" quotes it in the message box; "Make it a chat" goes on in a copy.
import { streamChat } from '../api.js';
import { onlyLooking } from '../rp.js';
import { btwMessages, sideAsMessages, sideMayUse, sideQuote } from '../sidequestion.js';
import { QUOTE_MAX } from '../quotes.js';
import { runSubagent } from '../subagent.js';
import { renderAttachments } from './composer.js';
import { $, convIsRp, el, hooks, isGroup, picturesUnsure, renderMarkdown, state, toast, toolsOn } from './core.js';
import { apiMessages } from './engine.js';

const MAX_STEPS = 8; // rounds of look-ups for one question
const open = new Map(); // chat id → its side chat: { conv, thread, node, busy }. It lasts until × or the app closes

const stop = (s) => s.busy?.abort();
function close(s) {
  stop(s);
  s.node.remove();
  open.delete(s.conv.id);
}

/** The panel belongs to the chat it was opened in: another chat on screen hides it, coming back shows it again. */
const syncBefore = hooks.syncRuns;
hooks.syncRuns = () => {
  syncBefore?.();
  for (const s of open.values()) {
    if (state.current?.id === s.conv.id) s.node.hidden = false;
    else if (state.convs.some((c) => c.id === s.conv.id)) s.node.hidden = true;
    else close(s); // the chat was deleted (a temporary one, when you leave it)
  }
};

const button = (cls, label, run) => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = run;
  return b;
};

function build(conv) {
  const s = { conv, thread: [], node: el('div', 'btw-panel'), busy: null };
  s.node.id = 'btw-panel';
  const head = el('div', 'btw-head');
  s.title = el('span', 'btw-q', '💬 By the way');
  const x = button('icon-btn small btw-close', '×', () => close(s));
  x.setAttribute('aria-label', 'Close the side chat');
  head.append(s.title, x);
  s.list = el('div', 'btw-list');
  const row = el('form', 'btw-row');
  s.input = el('input', 'field btw-input');
  s.input.placeholder = 'Ask something on the side…';
  s.input.setAttribute('aria-label', 'Side question');
  s.input.enterKeyHint = 'send';
  s.send = button('ghost-btn small btw-send', 'Ask', () => {});
  s.send.type = 'submit';
  row.append(s.input, s.send);
  row.addEventListener('submit', (e) => {
    e.preventDefault();
    if (s.busy) return stop(s);
    const q = s.input.value.trim();
    if (!q) return s.input.focus();
    s.input.value = '';
    ask(s, q);
  });
  s.acts = el('div', 'btw-acts');
  s.put = button('chip', '💬 Put into the chat', () => putIn(s));
  s.acts.append(s.put);
  // a roleplay's copy would hold these questions as part of its story
  if (!convIsRp(conv) && !isGroup(conv)) s.acts.append(button('chip', '↗ Make it a chat', () => asChat(s)));
  s.node.append(head, s.list, row, s.acts, el('div', 'btw-foot', 'Not added to the chat · the assistant will not see this'));
  paintState(s);
  $('.composer-wrap').prepend(s.node);
  open.set(conv.id, s);
  return s;
}
function paintState(s) {
  s.send.textContent = s.busy ? '⏹ Stop' : 'Ask';
  s.acts.hidden = !!s.busy || !s.thread.some((t) => t.a);
}

/** Every answer not put in yet, as quotes in the message box: they go with your next message, each can be taken out. */
function putIn(s) {
  const fresh = s.thread.filter((t) => t.a && !t.put);
  if (!fresh.length) return toast('Already in the message box');
  for (const t of fresh) {
    const text = sideQuote(t);
    state.pending.push({ kind: 'quote', text: text.slice(0, QUOTE_MAX), from: 'our side chat' });
    if (text.length > QUOTE_MAX) toast(`Only the first ${QUOTE_MAX.toLocaleString()} characters are quoted`);
    t.put = true;
  }
  renderAttachments();
  $('#input').focus();
}

async function asChat(s) {
  const { conv, thread } = s;
  const model = hooks.chatModelForJobs?.(conv) || conv.model;
  const copy = await hooks.forkChat?.(conv, null, {
    quiet: true,
    change: (c) => {
      c.title = String(thread[0].shown || thread[0].q).replace(/\s+/g, ' ').slice(0, 60);
      c.messages.push(...sideAsMessages(thread, { model, personaId: conv.personaId }));
      c.forkOf.at = c.messages.length - 1;
    },
  }).catch((e) => toast(`Not forked: ${e.message}`, 6000));
  if (!copy) return;
  close(s);
  toast('The side chat is a chat of its own now, with a copy of this one before it', 4500);
}

/**
 * Ask it. The chat's own model answers: it already holds this context (the prompt cache of the running reply is
 * warm for it, and its window fits the chat), where the helper model might be smaller or slower to read it all.
 * `quote`: words selected in the chat that the question is about (decision 609).
 */
/** → false: not asked (the words stay in the box) */
export function sideQuestion(conv, question, { quote = '' } = {}) {
  const q = String(question || '').trim();
  if (!conv?.messages?.length) return toast('Nothing to ask about yet – /btw asks about this chat'), false;
  const s = open.get(conv.id) || build(conv);
  if (!q) return s.input.focus(); // /btw alone: the panel, ready to type in
  if (s.busy) return toast('Wait for the side answer, or stop it'), false;
  ask(s, q, quote);
}
hooks.sideQuestion = sideQuestion;

async function ask(s, q, quote = '') {
  const { conv } = s;
  const busy = (s.busy = new AbortController());
  const item = { q: quote ? `${quote}\n\n${q}` : q, shown: q, a: '' };
  const before = s.thread.filter((t) => t.a);
  if (s.thread.length) s.list.append(el('div', 'btw-ask', q));
  else s.title.textContent = `💬 By the way: ${q.slice(0, 200)}`;
  s.thread.push(item);
  const steps = el('div', 'btw-steps');
  steps.hidden = true;
  const body = el('div', 'md btw-body');
  body.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';
  s.list.append(steps, body);
  s.list.scrollTop = s.list.scrollHeight;
  paintState(s);
  let tools = null;
  try {
    // a Claude Code chat asks Claude Code (one answer, no tools), not an unrelated model with the whole chat
    const cc = hooks.ccJobModel?.(conv) || '';
    const model = cc || hooks.modelHere?.(conv)?.model || conv.model || state.settings.model;
    const agent = !cc && toolsOn(conv) && state.models.find((x) => x.id === model)?.capabilities?.tools?.supported !== false;
    tools = cc ? null : await hooks.sideTools?.(conv, model).catch(() => null); // no tools is still an answer
    // building the prompt must not move anything the real reply keeps (a card's variables, the lore timers, the window)
    const history = onlyLooking(conv, state.settings, () => apiMessages(conv, { agent, modelId: model, aside: true }));
    let text = '';
    const r = await runSubagent({
      start: btwMessages(history, item.q, { before, tools: !!tools }),
      mode: tools ? 'read' : 'none',
      tools: tools?.defs,
      mayUse: sideMayUse,
      maxSteps: MAX_STEPS,
      signal: busy.signal,
      reasoningField: state.models.find((x) => x.id === model)?.api?.['chat-completions']?.compatibility?.reasoning_field,
      runTool: (c) => tools.run(c, busy.signal),
      onStep: (list) => {
        text = ''; // what it said before looking something up is not the answer
        steps.hidden = false;
        const at = list.findLast((x) => x.status !== 'waiting') || list[0];
        steps.textContent = `🔎 ${list.length} look-up${list.length === 1 ? '' : 's'} · ${at.name}${at.label ? ` ${at.label.slice(0, 80)}` : ''}`;
      },
      chat: (req) =>
        new Promise((resolve, reject) => {
          let content = '';
          let reasoning = '';
          let toolCalls = null;
          const h = streamChat(state.settings, { model, messages: req.messages, tools: req.tools, sessionId: conv.id + '-btw', temperature: 0.3, kind: 'helper', notePictures: picturesUnsure }, {
            onContent: (t) => {
              content += t;
              text += t;
              body.innerHTML = renderMarkdown(text);
            },
            onReasoning: (t) => (reasoning += t),
            onToolCalls: (list) => (toolCalls = list),
            onDone: () => resolve({ content, reasoning, toolCalls }),
            onError: reject,
          });
          busy.signal.addEventListener('abort', () => {
            h?.cancel?.();
            if (content.trim()) item.a = content; // stopped half way: what is there can still be used
            reject(new Error('Stopped'));
          }, { once: true });
        }),
    });
    item.a = r.text === '(the helper sent no answer)' ? '' : r.text;
    if (item.a) body.innerHTML = renderMarkdown(item.a);
    else body.textContent = '(no answer)';
  } catch (e) {
    if (!busy.signal.aborted) body.textContent = `Could not answer: ${String(e?.message || e).slice(0, 200)}`;
    else if (!item.a) body.textContent = 'Stopped';
  } finally {
    tools?.end();
    if (s.busy === busy) s.busy = null;
    paintState(s);
    s.input.placeholder = 'Ask more…';
  }
}
