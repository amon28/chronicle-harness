// Pull requests (decision 618): Files › Git › Pull requests. A list, one page per pull request, a new one, and following
// one now and then. What it reads and sends: src/pulls.js. Nothing here goes to a model by itself: what you tick waits as
// quotes in the message box. Nothing changes on GitHub without your tap.
import { $, el, hooks, state, toast } from './core.js';
import { renderMarkdown as mdRender, tappedPics } from '../markdown.js';
import { githubAuth } from '../github.js';
import { REPO, repoOf } from '../ciwatch.js';
import { askLine, BRANCH, branchesOf, checksState, checksWord, commentOn, compareBranches, DRAFT_SYSTEM, draftRequest, FOLLOW_EVERY, listPulls, lookPull, openPull, parseDraft, pullNews, pullOver, pullQuotes, pullSig, readPull, replyTo, REVIEW_WORD, setResolved, whyFailed } from '../pulls.js';
import { withoutThoughts } from '../localllm.js';
import { learnCandidates } from '../memory.js';
import { canCallModel } from '../models.js';
import { bytesToText } from '../sandbox.js';
import { askGit, canUseShell } from '../shell.js';
import { openSheet, persist } from './chatlist.js';
import { askText } from './choose.js';
import { renderAttachments } from './composer.js';
import { autoGrow, rewriteText } from './engine.js';
import { loadWs } from './extras.js';
import { chatShut } from './lock-ui.js';
import { modelName } from './render.js';

const wait = () => globalThis.__ocmPullMs ?? 2500;
let here = null; // { conv, repo }: what the sheets show
let asked = 0; // the newest request for a page: an older answer that comes late is thrown away
let listed = 0; // the same for the list: a page opened meanwhile must not throw away the list behind it (decision 732)
const said = (e) => String(e?.message || e);
const ago = (at) => (at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const button = (cls, text, fn) => {
  const b = el('button', cls, text);
  b.onclick = async () => {
    b.disabled = true;
    try {
      await fn(b);
    } catch (e) {
      toast(said(e), 5000);
    }
    b.disabled = false;
  };
  return b;
};

/** Other people's Markdown: drawn like a reply, but every picture from the web waits for a tap, and links leave the app. */
function theirText(text) {
  const d = el('div', 'md pull-md');
  d.innerHTML = mdRender(text, { highlight: true, collapseLines: 20, webPics: 'tap', tapped: tappedPics() });
  // nothing of theirs is placed over the page or hidden in it, and a picture's words, which go with a quote, are to be read
  d.querySelectorAll('[style], [hidden]').forEach((x) => (x.removeAttribute('style'), x.removeAttribute('hidden')));
  d.querySelectorAll('.web-pic-load').forEach((b) => b.title && !/^https?:/.test(b.title) && b.append(` – “${b.title}”`));
  d.querySelectorAll('[data-preview], [data-diagram-toggle]').forEach((b) => b.remove()); // a page somebody wrote is not run from here
  return d;
}
$('#pull-body').addEventListener('click', (e) => {
  const a = e.target.closest('.pull-md a[href]');
  if (!a) return;
  e.preventDefault();
  // a link inside the repository ("docs/a.md") would open the app's own address: the pull request on GitHub instead
  const to = a.origin !== location.origin && /^https?:$/.test(a.protocol) ? a.href : here?.pull?.url;
  if (to) window.open(to, '_blank');
});

/** Which repository this chat is about: the address in Files › Git, else what was last pushed, else the agent's own git. */
async function repoHere(conv) {
  const typed = $('#git-remote').value.trim();
  const named = repoOf(typed) || (/^[\w.-]+\/[\w.-]+$/.test(typed) && REPO.test(typed) ? typed : '');
  if (named) return named;
  if (typed) throw new Error('Pull requests are read from GitHub only: this address is somewhere else');
  if (conv.ci?.[0]?.repo) return conv.ci[0].repo;
  if (conv.acp && canUseShell()) {
    toast('Asking git in this chat’s Linux folder…');
    const out = await askGit(conv.id, 'cd /workspace 2>/dev/null && git remote get-url origin 2>/dev/null; true').catch(() => '');
    const r = out.split('\n').map((l) => repoOf(l)).find(Boolean);
    if (r) return r;
  }
  const t = await askText('Which GitHub repository?', '', { placeholder: 'owner/name', ok: 'Show its pull requests' });
  if (t == null) return '';
  const r = repoOf(t) || t.trim();
  if (!REPO.test(r)) throw new Error('Name the repository as owner/name');
  return r;
}

// ---------- the list ----------
$('#git-pulls').onclick = async () => {
  const conv = state.current;
  if (!githubAuth()?.token) return toast('Sign in to GitHub first (Settings › Connections › GitHub)');
  try {
    const repo = await repoHere(conv);
    if (!repo || state.current !== conv) return;
    here = { conv, repo };
    openSheet('#pulls-sheet', true);
    await drawList();
  } catch (e) {
    toast(said(e), 5000);
  }
};
$('#pulls-again').onclick = () => drawList();
async function drawList() {
  const { conv, repo } = here;
  const box = $('#pulls-list');
  const mine = ++listed;
  $('#pulls-repo').textContent = repo;
  box.replaceChildren(el('p', 'hint', 'Asking GitHub…'));
  let list;
  try {
    list = await listPulls(repo);
  } catch (e) {
    if (mine === listed) box.replaceChildren(el('p', 'hint', said(e)));
    return;
  }
  if (mine !== listed) return;
  box.replaceChildren(
    ...list.map((p) => {
      const b = el('button', 'menu-item pull-row');
      b.append(el('span', null, `#${p.n} ${p.title}`), el('span', 'dim', [p.draft ? 'draft' : '', `@${p.by}`, `${p.head} → ${p.base}`, ago(p.at), followed(conv, repo, p.n) ? '🔔 followed' : ''].filter(Boolean).join(' · ')));
      b.onclick = () => showPull(conv, repo, p.n);
      return b;
    }),
  );
  if (!list.length) box.append(el('p', 'hint', 'No open pull request in this repository.'));
}

// ---------- one of them ----------
let picked = null; // what is ticked: { body, checks: Set, threads: Set, reviews: Set, talk: Set }
const pickedCount = () => (picked ? (picked.body ? 1 : 0) + picked.checks.size + picked.threads.size + picked.reviews.size + picked.talk.size : 0);
function drawFoot() {
  const n = pickedCount();
  $('#pull-foot').hidden = !n;
  $('#pull-ask').textContent = n === 1 ? '✨ Ask the assistant about this' : `✨ Ask the assistant about these ${n}`;
}
/** A tick in front of something that can go to the assistant. */
function tick(what, item, label) {
  const c = el('input', 'pull-tick');
  c.type = 'checkbox';
  c.setAttribute('aria-label', `Ask the assistant about ${label}`);
  c.checked = what === 'body' ? !!picked.body : picked[what].has(item);
  c.onchange = () => {
    if (what === 'body') picked.body = c.checked;
    else picked[what][c.checked ? 'add' : 'delete'](item);
    drawFoot();
  };
  return c;
}
async function showPull(conv, repo, n) {
  here = { conv, repo, n };
  picked = { body: false, checks: new Set(), threads: new Set(), reviews: new Set(), talk: new Set() };
  drawFoot();
  $('#pull-title').textContent = `#${n}`;
  $('#pull-body').replaceChildren(el('p', 'hint', 'Asking GitHub…'));
  openSheet('#pull-sheet', true);
  await loadPull();
}
async function loadPull() {
  const mine = ++asked;
  const { repo, n } = here;
  let p;
  try {
    p = await readPull(repo, n, { again: wait() });
  } catch (e) {
    if (mine === asked) $('#pull-body').replaceChildren(el('p', 'hint', said(e)));
    return;
  }
  if (mine !== asked) return;
  here.pull = p;
  // the same things stay ticked after an answer was sent (they are new objects now)
  const again = (k, key) => new Set((k === 'checks' ? p.checks : k === 'threads' ? p.threads : k === 'reviews' ? p.reviews.said : p.talk).filter((x) => [...picked[k]].some((o) => o[key] === x[key])));
  picked = { body: picked.body, checks: again('checks', 'name'), threads: again('threads', 'id'), reviews: again('reviews', 'id'), talk: again('talk', 'id') };
  drawPull();
}
const section = (title, ...nodes) => {
  const s = el('section', 'pull-part');
  s.append(el('h3', 'section', title), ...nodes);
  return s;
};
const STATE = { open: 'Open', draft: 'Draft – not ready to be put in yet', merged: 'Merged', closed: 'Closed without merging' };
const CHECK = { failed: '❌', running: '⏳', passed: '✅', skipped: '⚪' };
const typed = new Map(); // what you began to write, by place: a redrawn or closed page does not lose it
const posting = new Set(); // answers on their way: the page opened again shows the words and the button once more (decision 732)
/** A field that opens under a thread (or the page) for your answer; it goes out on its button only. */
function answerBox(key, words, send) {
  const box = el('div', 'pull-answer');
  const t = el('textarea', 'field');
  t.value = typed.get(key) || '';
  t.oninput = () => typed.set(key, t.value);
  t.rows = 3;
  t.placeholder = 'Your words – everyone who can see the pull request can read them';
  t.setAttribute('aria-label', words);
  t.dataset.at = key;
  box.append(
    t,
    button('primary-btn small', words, async () => {
      if (!t.value.trim()) return t.focus();
      if (posting.has(key)) return toast('It is still on its way to GitHub');
      posting.add(key);
      const text = t.value;
      try {
        await send(text.trim());
      } catch (e) {
        // GitHub said no, or was not asked: that is known. Else it may have it already
        throw e?.status || /sign in|name the repo/i.test(said(e)) ? e : new Error('No answer from GitHub: this may be posted or not. Tap 🔄 Refresh and look before you post it again');
      } finally {
        posting.delete(key);
      }
      if (typed.get(key) === text) {
        typed.delete(key); // what you wrote on meanwhile stays
        // the page opened again shows it in a box of its own until GitHub was read anew: one more tap posted it twice
        for (const x of $('#pull-body').querySelectorAll('.pull-answer textarea')) if (x.dataset.at === key) x.value = '';
      }
      toast('Posted on GitHub');
      await loadPull();
    }),
  );
  return box;
}
/** The button for it, and the field – open already when you had begun. key: which thread, or 'talk'. */
const withAnswer = (row, key, open, words, send) => {
  const at = `${here.repo}#${here.n}:${key}`;
  const out = el('div');
  row.append(
    button('ghost-btn small', open, async () => {
      if (out.firstChild) return out.replaceChildren();
      out.append(answerBox(at, words, send));
      out.querySelector('textarea').focus();
    }),
  );
  if (typed.get(at)?.trim()) out.append(answerBox(at, words, send));
  return out;
};
function remark(c) {
  const d = el('div', 'pull-remark');
  d.append(el('div', 'dim', `@${c.by}${c.state ? ` ${REVIEW_WORD[c.state] || ''}` : ''} · ${ago(c.at)}`));
  if (c.text) d.append(theirText(c.text));
  return d;
}
function drawPull() {
  const { conv, repo, pull: p } = here;
  $('#pull-title').textContent = `#${p.n} ${p.title}`;
  const box = el('div');
  const top = section('State');
  const lines = [
    `${STATE[p.state]} · @${p.by} · ${p.head} → ${p.base}${p.from && p.from !== repo ? ` · from ${p.from}` : ''} · ${p.files} file${p.files === 1 ? '' : 's'}, +${p.plus} −${p.minus}`,
    ...(p.state === 'open' || p.state === 'draft' ? [p.conflict ? `⚠ Conflicts: it changes the same lines as ${p.base}. Bring ${p.base} into the branch first.` : p.conflict == null ? 'Conflicts: GitHub is still working it out' : '✓ No conflicts'] : []),
    p.checks.length ? `${CHECK[checksState(p.checks)]} Checks: ${checksWord(p.checks)}` : 'No checks ran for it',
    ...(p.reviews.approved.length ? [`✓ Approved by ${p.reviews.approved.map((x) => `@${x}`).join(', ')}`] : []),
    ...(p.reviews.changes.length ? [`⚠ Changes asked for by ${p.reviews.changes.map((x) => `@${x}`).join(', ')}`] : []),
  ];
  for (const l of lines) top.append(el('div', 'pull-line', l));
  const acts = el('div', 'row gap-sm wrap');
  acts.append(button('ghost-btn small', '🔄 Refresh', loadPull));
  if (p.url) acts.append(button('ghost-btn small', 'Open on GitHub', async () => void window.open(p.url, '_blank')));
  top.append(acts);
  if (p.state === 'open' || p.state === 'draft' || followed(conv, repo, p.n)) top.append(followSwitch(conv, repo, p));
  for (const m of p.missing) top.append(el('p', 'hint', m));
  box.append(top);

  const body = el('div', 'pull-item');
  body.append(tick('body', null, 'the description'), p.body ? theirText(p.body) : el('p', 'hint', 'No description.'));
  box.append(section('Description', body));

  const bad = p.checks.filter((c) => c.state === 'failed');
  if (p.checks.length) {
    const s = section('Checks');
    const line = (c) => {
      const d = el('div', 'pull-item');
      const w = el('div', 'pull-check');
      w.append(el('span', null, `${CHECK[c.state]} ${c.name}`));
      if (/^https:\/\//.test(c.url)) {
        const o = el('button', 'link-btn', 'Open');
        o.onclick = () => window.open(c.url, '_blank');
        w.append(o);
      }
      if (c.state === 'failed') {
        w.append(
          button('link-btn', 'Why', async (b) => {
            c.why ??= (await whyFailed(repo, c)) || 'Its output could not be read with this sign-in – open it on GitHub.';
            b.replaceWith(el('span', 'dim', 'What it printed:'));
            d.after(el('pre', 'tool-out', c.why));
          }),
        );
        d.append(tick('checks', c, `the failed check ${c.name}`));
      }
      d.append(w);
      return d;
    };
    s.append(...bad.map(line));
    const fine = p.checks.filter((c) => c.state !== 'failed');
    if (fine.length) {
      const f = el('details', 'sub-details');
      f.append(el('summary', null, checksWord(fine)), ...fine.map(line));
      s.append(f);
    }
    box.append(s);
  }

  const open = p.threads.filter((t) => !t.resolved);
  const done = p.threads.filter((t) => t.resolved);
  if (p.threads.length) {
    const s = section(`Comments on lines${open.length ? ` (${open.length} open)` : ''}`, ...open.map((t) => threadBox(t)));
    if (done.length) {
      const f = el('details', 'sub-details');
      f.append(el('summary', null, `${done.length} resolved`), ...done.map((t) => threadBox(t)));
      s.append(f);
    }
    box.append(s);
  }

  const talk = section('Reviews and conversation');
  for (const [k, list] of [['reviews', p.reviews.said], ['talk', p.talk]])
    for (const c of list) {
      const d = el('div', 'pull-item');
      d.append(tick(k, c, `what @${c.by} wrote`), remark(c));
      talk.append(d);
    }
  if (p.older) talk.append(el('p', 'hint', `${p.older} older comments are on GitHub.`));
  const say = el('div', 'row gap-sm wrap');
  talk.append(say, withAnswer(say, 'talk', '💬 Write a comment…', 'Post this comment', (t) => commentOn(repo, p.n, t)));
  box.append(talk);
  $('#pull-body').replaceChildren(...box.childNodes);
  drawFoot();
}
function threadBox(t) {
  const { repo, pull: p } = here;
  const d = el('div', 'pull-item');
  const w = el('div', 'pull-thread');
  w.append(el('div', 'pull-at', `${t.path}${t.line ? `:${t.line}` : ''}${t.outdated ? ' – the code has changed since' : ''}`));
  if (t.code) w.append(el('pre', 'pull-code', t.code));
  w.append(...t.comments.map(remark));
  const acts = el('div', 'row gap-sm wrap');
  const answer = withAnswer(acts, t.id, '💬 Reply…', 'Post this reply', (text) => replyTo(repo, p.n, t.id, text));
  if (t.node)
    acts.append(
      button('ghost-btn small pull-resolve', t.resolved ? 'Open it again' : '✓ Mark resolved', async () => {
        await setResolved(t.node, !t.resolved);
        toast(t.resolved ? 'Open again on GitHub' : 'Marked resolved on GitHub');
        await loadPull();
      }),
    );
  w.append(acts, answer);
  d.append(tick('threads', t, `the comment on ${t.path}`), w);
  return d;
}

/** Into the message box as chips; you read them there, change the words, and send – or not. */
$('#pull-ask').onclick = async () => {
  const at = here;
  const { conv, repo, pull: p } = at;
  const b = $('#pull-ask');
  if (state.current !== conv) return toast('Another chat is open now – open the pull request from that one');
  b.disabled = true;
  try {
    const checks = [];
    for (const c of picked.checks) {
      if (c.why == null) b.textContent = 'Reading what failed…';
      c.why ??= await whyFailed(repo, c);
      checks.push(c);
    }
    if (state.current !== conv || here !== at) return; // another page is open now, with ticks of its own (decision 732)
    const quotes = pullQuotes(repo, p, { body: picked.body, checks, threads: [...picked.threads], reviews: [...picked.reviews], talk: [...picked.talk] });
    state.pending.push(...quotes);
    renderAttachments();
    const input = $('#input');
    if (!input.value.trim()) {
      input.value = askLine(repo, p.n);
      autoGrow();
      hooks.updateSend?.();
    }
    for (const id of ['#pull-sheet', '#pulls-sheet', '#files-sheet']) openSheet(id, false);
    toast('They wait in the message box – read it over, then send', 3500);
  } finally {
    b.disabled = false;
    drawFoot();
  }
};

// ---------- a new one ----------
$('#pulls-new').onclick = () => newPull().catch((e) => toast(said(e), 5000));
let form = null; // { conv, repo, main, change, words: you wrote a title or a description }
async function newPull() {
  const { conv, repo } = here;
  if ($('#pn-go').disabled && form?.conv === conv && form.repo === repo) return openSheet('#pullnew-sheet', true); // it is being created: the same one, or a tap made it twice
  const goOn = form?.words && form.conv === conv && form.repo === repo; // half written, then a tap outside: it is still there (decision 732)
  form = { conv, repo, main: '', change: null, words: goOn };
  $('#pn-repo').textContent = `${repo}. It is made on GitHub when you tap Create, and everyone who can see the repository can see it.`;
  if (!goOn) for (const id of ['#pn-title', '#pn-text']) $(id).value = '';
  $('#pn-draft').checked = false;
  $('#pn-status').textContent = 'Asking GitHub for the branches…';
  $('#pn-what').textContent = '';
  $('#pn-head').replaceChildren();
  $('#pn-base').replaceChildren();
  const mineHere = await hooks.gitBranch?.(conv).catch(() => '');
  $('#pn-push').hidden = !mineHere;
  openSheet('#pullnew-sheet', true);
  await fillBranches(mineHere || conv.ci?.find((w) => w.repo === repo)?.branch || '');
}
async function fillBranches(want) {
  const f = form;
  try {
    const b = await branchesOf(f.repo);
    if (f !== form) return;
    f.main = b.main;
    const all = [...new Set([b.main, ...b.all, ...(want && b.all.length >= 100 ? [want] : [])])];
    $('#pn-base').replaceChildren(...all.map((n) => new Option(n, n)));
    $('#pn-base').value = b.main;
    const heads = all.filter((n) => n !== b.main);
    $('#pn-head').replaceChildren(new Option('Pick a branch', ''), ...heads.map((n) => new Option(n, n)));
    $('#pn-head').value = heads.includes(want) ? want : '';
    $('#pn-status').textContent = heads.length ? '' : `There is only ${b.main} on GitHub. A pull request needs a second branch with your changes.`;
    await compare();
  } catch (e) {
    if (f === form) $('#pn-status').textContent = said(e);
  }
}
/** What the branch would bring: said before you write anything. */
async function compare() {
  const f = form;
  const [head, base] = [$('#pn-head').value, $('#pn-base').value];
  f.change = null;
  $('#pn-what').textContent = '';
  $('#pn-write-hint').textContent = writer() ? `${modelName(writer())} reads the changes, about as many tokens as a short reply` : '';
  if (!head || !base || head === base) return;
  try {
    const c = await compareBranches(f.repo, base, head);
    if (f !== form || head !== $('#pn-head').value || base !== $('#pn-base').value) return;
    f.change = { ...c, head, base };
    $('#pn-what').textContent = c.ahead ? `${c.ahead} commit${c.ahead === 1 ? '' : 's'}, ${c.files.length} file${c.files.length === 1 ? '' : 's'} changed.` : `Nothing in ${head} that ${base} does not have.`;
    // one commit: its own words are the obvious start, as on GitHub
    if (c.commits.length === 1 && !$('#pn-title').value && !$('#pn-text').value) {
      const [t, ...rest] = c.commits[0].split('\n');
      $('#pn-title').value = t.slice(0, 256);
      $('#pn-text').value = rest.join('\n').trim();
    }
  } catch (e) {
    if (f === form) $('#pn-what').textContent = said(e);
  }
}
for (const id of ['#pn-title', '#pn-text']) $(id).addEventListener('input', () => form && (form.words = !!($('#pn-title').value + $('#pn-text').value).trim()));
$('#pn-head').addEventListener('change', compare);
$('#pn-base').addEventListener('change', compare);
$('#pn-push').onclick = async () => {
  const f = form;
  const b = $('#pn-push');
  const name = await askText('Name of the new branch', '', { hint: `This chat’s files are committed and sent to ${f.repo} as this branch. ${f.main || 'The main branch'} there stays as it is.`, placeholder: 'fix/login', ok: 'Push', max: 120 });
  if (name == null || f !== form) return;
  const n = name.trim().replace(/\s+/g, '-');
  if (!BRANCH.test(n)) return toast('A branch name has letters, digits, - _ . and /', 4000);
  b.disabled = true;
  $('#pn-status').textContent = 'Pushing…';
  try {
    await hooks.gitPushNew(f.conv, f.repo, n);
    if (f === form) await fillBranches(n);
  } catch (e) {
    if (f === form) $('#pn-status').textContent = `✗ ${said(e)}`;
  } finally {
    b.disabled = false;
  }
};
/** Who drafts: the agent's small-jobs model in its chat, else the helper model, else the chat's own. '' when nobody can. */
function writer() {
  const conv = form.conv;
  // the agent in an agent's chat; Antigravity and Codex only with their background jobs on – else the helper model (decision 644)
  const job = conv.acp || hooks.ccShown?.() ? hooks.ccJobModel?.(conv) : '';
  if (job) return job;
  const own = hooks.modelHere?.(conv)?.model || state.settings.model;
  const id = learnCandidates(state.models, state.settings.prefs?.helperModel || 'auto', own)[0] || own;
  return canCallModel(state.settings, state.models, id) ? id : '';
}
const FORMS = ['.github/pull_request_template.md', '.github/PULL_REQUEST_TEMPLATE.md', 'pull_request_template.md', 'PULL_REQUEST_TEMPLATE.md', 'docs/pull_request_template.md'];
$('#pn-write').onclick = async () => {
  const f = form;
  const b = $('#pn-write');
  if (!f.change?.ahead) return toast('Pick a branch that has something new first');
  const model = writer();
  if (!model) return toast('No model here can write it – pick a helper model in Settings › Tools & agent', 4500);
  if (($('#pn-title').value.trim() && $('#pn-text').value.trim()) && !(await hooks.chooseOne('Write both again?', [{ label: 'Replace what is there', value: true }, { label: 'Keep it', value: false }]))) return;
  b.disabled = true;
  $('#pn-status').textContent = `${modelName(model)} is writing…`;
  try {
    const files = (await loadWs(f.conv.id).catch(() => null))?.files || {};
    const t = FORMS.find((p) => files[p]);
    const out = parseDraft(withoutThoughts(await rewriteText(f.conv, { system: DRAFT_SYSTEM, user: draftRequest({ ...f.change, template: t ? bytesToText(files[t].data) : '' }), model, tag: 'pull' })));
    if (f !== form) return;
    if (!out) throw new Error('The model sent nothing back');
    $('#pn-title').value = out.title;
    $('#pn-text').value = out.body;
    f.words = true;
    $('#pn-status').textContent = 'A draft: read it over before you create it.';
  } catch (e) {
    if (f === form) $('#pn-status').textContent = `✗ ${said(e).slice(0, 200)}`;
  } finally {
    b.disabled = false;
  }
};
$('#pn-go').onclick = async () => {
  const f = form;
  const b = $('#pn-go');
  b.disabled = true;
  $('#pn-status').textContent = 'Creating…';
  try {
    const head = $('#pn-head').value;
    const r = await openPull(f.repo, { title: $('#pn-title').value, body: $('#pn-text').value, head, base: $('#pn-base').value, draft: $('#pn-draft').checked });
    if (r.sha) hooks.ciFollow?.(f.conv, [{ repo: f.repo, branch: head, sha: r.sha }]); // its checks, as after a push (decision 591)
    if (f !== form) return;
    form = null;
    openSheet('#pullnew-sheet', false);
    toast(`#${r.n} is open on GitHub`);
    drawList();
    if (/^\d+$/.test(String(r.n))) await showPull(f.conv, f.repo, r.n);
  } catch (e) {
    if (f === form) $('#pn-status').textContent = `✗ ${said(e)}`;
  } finally {
    b.disabled = false;
  }
};

// ---------- following one: a watch of ⏰ Scheduled (watches.js) that tells you and runs no model ----------
function followed(conv, repo, n) {
  return (conv?.schedules || []).find((t) => t.watch?.kind === 'pull' && t.watch.repo === repo && t.watch.n === n);
}
function followSwitch(conv, repo, p) {
  const l = el('label', 'toggle small');
  const c = el('input');
  c.type = 'checkbox';
  c.id = 'pull-follow';
  c.checked = !!followed(conv, repo, p.n);
  const words = el('span', null, 'Tell me when something happens');
  words.append(el('small', 't-hint', `New comments, a verdict, checks that ended. The app looks once an hour, without a model, until it is merged or closed. Change how often in ⏰ Scheduled.`));
  l.append(c, words);
  c.onchange = async () => {
    const was = followed(conv, repo, p.n);
    try {
      if (!c.checked) conv.schedules = (conv.schedules || []).filter((t) => t !== was);
      else if (!was) {
        if (!conv.messages.some((m) => !m.greeting)) throw new Error('Write something in this chat first: what is followed is kept with the chat');
        c.disabled = true;
        const seen = await hooks.pullLook({ kind: 'pull', repo, n: p.n });
        if (followed(conv, repo, p.n)) return;
        conv.schedules = [...(conv.schedules || []), { id: 'st_' + Math.random().toString(36).slice(2, 8), created: Date.now(), prompt: `Follow pull request #${p.n} of ${repo}`, next: Date.now() + FOLLOW_EVERY * 60000, every: FOLLOW_EVERY, quiet: true, watch: { kind: 'pull', repo, n: p.n }, seen }];
      }
      await persist(conv);
      hooks.syncWakePlan?.();
      hooks.scheduleChanged?.();
    } catch (e) {
      c.checked = !c.checked;
      toast(said(e), 5000);
    } finally {
      c.disabled = false;
    }
  };
  return l;
}
/** A due look (engine.js runWatch) → what is kept to compare with. */
hooks.pullLook = async (w, was = null) => {
  const pull = await lookPull(w.repo, w.n, was?.pull || null);
  return { at: Date.now(), sig: pullSig(pull), text: '', pull };
};
/** Something is different. → { news: what to say ('' = not worth a word), over: nothing more to look for } */
hooks.pullChanged = (conv, t, seen) => {
  const news = pullNews(t.seen?.pull, seen.pull, githubAuth()?.login || '');
  if (news) {
    const w = t.watch;
    conv.pullNews = { repo: w.repo, n: w.n, text: news, at: Date.now() };
    const shut = chatShut(conv);
    if (!document.hidden) toast(shut ? '🔔 News in a pull request you follow' : `🔔 #${w.n} of ${w.repo}: ${news}`, 6000);
    else hooks.ciNotify?.({ id: `pull:${t.id}`, conv: conv.id, kind: 'reply', title: `🔔 #${w.n} ${seen.pull.title}`.slice(0, 80), body: `${w.repo}: ${news}`, uri: `chronicle://open?conv=${encodeURIComponent(conv.id)}`, ...(t.buzz === false ? { quiet: true } : {}) });
    if (state.current === conv) renderChip();
  }
  return { news, over: pullOver(seen.pull) };
};
/** The chip above the message box: there only while a pull request you follow has news you have not opened. */
function renderChip() {
  const w = state.current?.pullNews;
  const b = $('#pull-btn');
  b.hidden = !w;
  if (w) {
    b.textContent = `🔔 #${w.n}`;
    b.title = w.text;
  }
}
$('#pull-btn').onclick = () => {
  const conv = state.current;
  const w = conv?.pullNews;
  if (!w) return;
  delete conv.pullNews;
  persist(conv);
  renderChip();
  toast(w.text, 4000);
  if (githubAuth()?.token) showPull(conv, w.repo, w.n);
};
const prev = hooks.toolsChanged;
hooks.toolsChanged = () => {
  prev?.();
  renderChip();
};
