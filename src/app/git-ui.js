// The chat files sheet's 🌿 Git section, and the commit after every reply that changed files.
import { $, el, hooks, state, toast } from './core.js';
import { gitData, splitSecrets } from '../store.js';
import { keepOut, secretValues } from '../chatzip.js';
import { bytesRequest } from '../api.js';
import { repo, httpClient } from '../git.js';
import { bytesToText, looksText, sandbox, saveWorkspace, saveWorkspaceNow, sessionChanges } from '../sandbox.js';
import { freshGithub } from '../github.js';
import { repoOf } from '../ciwatch.js';
import { wsKey } from '../shellfs.js';
import { changeList } from '../planmode.js';
import { lineDiff, collapseDiff } from '../diff.js';
import { changesCard } from './render.js';
import { chatDeleted, chatsIn, openSheet, persist } from './chatlist.js';
import { loadWs } from './extras.js';
import { askText, chooseOne, confirmSheet } from './choose.js';
import { canUseShell, chatGitLog } from '../shell.js';

const stores = new Map(); // conv id → { git: {…} }
// decision 546: the history belongs to the workspace, so chats sharing one share it
async function storeFor(chatId) {
  const id = wsKey(chatId);
  if (!stores.has(id)) stores.set(id, (await gitData.get(id)) || { git: {} });
  return stores.get(id);
}
// the files first (decision 745): killed in between, the history had the new files and the chat the old ones, and the next
// commit took back what was pulled, restored or written
const saveStore = async (chatId) => {
  const id = wsKey(chatId);
  if (!(await saveWorkspaceNow(id))) return toast('The files could not be saved, so the git history was not saved either. Is the phone full?', 6000);
  if (chatDeleted(id) && !chatsIn(id).length) return; // deleted while the commit was made: the history, with all its files, stayed for good
  await gitData.put(id, stores.get(id)).catch((e) => toast(`Couldn’t save the git history: ${e.message}`));
};
const http = httpClient(bytesRequest);
// the GitHub sign-in (Settings › Connections › GitHub); the older update-check token still works on its own
const token = () => (state.settings.githubToken || state.settings.ghToken || '').trim();
// decision 505: a GitHub App sign-in lasts 8 hours and was renewed only before a Linux command – Push / Pull / Clone
// here sent the expired one
// only for GitHub (decision 650): it went to any server whose address was typed here, once that asked for a sign-in
const onGithub = (url) => /^https:\/\/([^@/]*@)?(www\.)?github\.com\//i.test(String(url || ''));
async function liveToken(url) {
  if (!onGithub(url)) return '';
  const why = await freshGithub();
  if (why) throw new Error(why.replace(/: ask the user to sign in again/, ' – sign in again'));
  return token();
}
// decision 505: the files changed under the chat's running Python (Restore, Pull, Clone) – it reloads them on its
// next run instead of working on the old copies
const filesReplaced = (conv) => sandbox.convId === wsKey(conv.id) && sandbox.kill();
const who = () => state.settings.prefs?.userName || 'Chronicle';

async function repoFor(conv) {
  const w = await loadWs(conv.id);
  const st = await storeFor(conv.id);
  return { r: repo(w, st), w, st };
}
const status = (t) => ($('#git-status').textContent = t);

let shownFor = ''; // the workspace the part shows
async function render() {
  const conv = state.current;
  if (!conv) return;
  const { r } = await repoFor(conv);
  if (state.current !== conv) return;
  $('#git-auto').checked = !!conv.git?.auto;
  $('#git-linux').hidden = !canUseShell(); // the chat's Linux folder: shown on request (decision 288)
  const log = await r.log(15);
  const remote = await r.remote().catch(() => '');
  if (state.current !== conv) return;
  if (remote && !$('#git-remote').value) $('#git-remote').value = remote;
  $('#git-sum').textContent = r.has() ? `· ${log.length}${log.length === 15 ? '+' : ''} commit${log.length === 1 ? '' : 's'}${remote ? ' · ' + remote.replace(/^https:\/\/(www\.)?/, '').replace(/\.git$/, '') : ''}` : '· off';
  await renderMerge(conv, r);
  const box = $('#git-log');
  box.innerHTML = '';
  for (const [i, c] of log.entries()) {
    const row = el('div', 'git-row');
    row.append(el('code', null, c.oid.slice(0, 7)), el('span', 'git-msg', c.message.split('\n')[0].slice(0, 80)), el('span', 'dim', new Date(c.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })));
    if (i > 0) {
      const back = el('button', 'act', 'Restore');
      back.title = 'Put the files back as they were then (recorded as a new commit)';
      back.onclick = async () => {
        if (!confirm(`Put this chat's files back as they were at “${c.message.split('\n')[0].slice(0, 60)}”? It is recorded as a new commit, so nothing is lost.`)) return;
        try {
          const { r: rr, w } = await repoFor(conv);
          await rr.restore(c.oid, c.message.split('\n')[0].slice(0, 40));
          saveWorkspace(w);
          filesReplaced(conv);
          await saveStore(conv.id);
          hooks.filesChanged?.();
          toast(`Restored ${c.oid.slice(0, 7)}`);
          render();
        } catch (e) {
          toast(e.message, 4000);
        }
      };
      row.append(back);
    }
    box.append(row);
  }
}
/** 📁 opened (or a reply changed files): another chat's history, address and changes do not stay there (decision 650). */
hooks.renderGit = () => {
  const key = state.current ? wsKey(state.current.id) : '';
  if (key !== shownFor) {
    shownFor = key;
    $('#git-remote').value = '';
    status('');
    for (const id of ['#git-log', '#git-sum', '#ws-changes-box']) $(id).replaceChildren();
    $('#git-auto').checked = false;
  }
  if ($('#git-box').open) render().catch(() => {});
};

// ---------- a pull that met new commits on both sides (decision 611) ----------
const NOTE = { both: (f) => `both changed the same lines (${f.n || 1} place${f.n > 1 ? 's' : ''})`, 'we-deleted': () => 'deleted here, changed there – it is back for now', 'they-deleted': () => 'changed here, deleted there – it is kept for now', binary: () => 'not a text: this chat’s version is kept' };
/** The address without a name or token someone put in it: it goes in a commit and in the chat. */
const hostOf = (url) => String(url || '').replace(/^https:\/\/([^@/]*@)?(www\.)?/, '').replace(/\.git$/, '');
/** What the assistant is asked to do with the files both sides changed. */
const resolveMessage = (m) => `I pulled new commits${m.from ? ` from ${m.from}` : ''} into this project, and both sides had changed the same files. Please settle these, in the workspace:\n${m.files
  .map((f) => `- ${f.path}: ${{ both: 'it holds both versions between <<<<<<< (this chat) and >>>>>>> (the other side)', 'we-deleted': 'deleted here but changed on the other side; the changed file is back', 'they-deleted': 'changed here but deleted on the other side; it is still there', binary: 'not a text; this chat’s version was kept' }[f.why]}`)
  .join('\n')}\n\nFor a file with both versions: work out what each side wanted, write one text that keeps both where they can go together, and take all the <<<<<<<, ======= and >>>>>>> lines out. For the others decide whether the file should stay. Check that the project still works if you can, do not commit or push, and tell me in a few lines what you chose and anything I should decide myself.`;
let mergeAsk = null; // { conv, s }: both sides have commits, and you have not said Merge yet
/** Merge?, what is left to settle, or the merge that was just made – with the way back. */
async function renderMerge(conv, r) {
  const box = el('div'); // put in its place when all is known: two redraws at once would each add theirs
  const btn = (cls, text, fn) => {
    const b = el('button', cls + ' small', text);
    b.onclick = async () => {
      b.disabled = true;
      try {
        await fn();
      } catch (e) {
        status('✗ ' + e.message);
      }
      b.disabled = false;
    };
    return b;
  };
  const row = el('div', 'row gap-sm wrap');
  const undo = () =>
    btn('ghost-btn git-merge-undo', '↩ Undo the merge', async () => {
      if (!(await confirmSheet('Undo the merge?', 'The files go back to how they were before it. What was changed in them since is lost.', 'Undo the merge', 'Cancel'))) return;
      const { r: rr, w } = await repoFor(conv);
      await rr.undoMerge();
      saveWorkspace(w);
      filesReplaced(conv);
      await saveStore(conv.id);
      hooks.filesChanged?.();
      status('The merge is undone: the files are as they were before it.');
      render();
    });
  const m = r.merge();
  const n = (k) => `${k} new commit${k === 1 ? '' : 's'}`;
  if (mergeAsk?.conv === conv && !(m && !m.done)) {
    const { s, from } = mergeAsk;
    box.append(el('p', null, `Both sides have new commits: ${n(s.ahead)} here, ${n(s.behind)} there. Merge puts them together. The files as they are now are committed, so you can undo it.`));
    row.append(
      btn('primary-btn git-merge-go', 'Merge', async () => {
        status('Merging…');
        const { r: rr, w } = await repoFor(conv);
        const got = await rr.mergeTheirs({ author: who(), from });
        mergeAsk = null;
        saveWorkspace(w);
        filesReplaced(conv);
        await saveStore(conv.id);
        hooks.filesChanged?.();
        status(got.files.length ? 'Merged, except for the files below.' : `✓ Merged: ${got.merged} file${got.merged === 1 ? '' : 's'} changed. Push sends it.`);
        render();
      }),
      btn('ghost-btn', 'Not now', async () => {
        mergeAsk = null;
        status('');
        render();
      }),
    );
  } else if (m && !m.done) {
    const left = r.unsettled();
    box.append(el('p', null, left.length ? `${left.length} file${left.length === 1 ? '' : 's'} still hold${left.length === 1 ? 's' : ''} both versions, between <<<<<<< and >>>>>>>:` : 'Every file is settled. Finish the merge to commit it.'));
    const ul = el('ul', 'git-conflicts');
    for (const f of m.files) {
      const li = el('li');
      const open = el('button', 'link-btn', f.path);
      open.onclick = () => hooks.openWsFile?.(f.path);
      li.append(open, el('span', 'dim', ` – ${f.why === 'both' && !left.includes(f.path) ? '✓ settled' : NOTE[f.why]?.(f) || ''}`));
      ul.append(li);
    }
    box.append(ul);
    row.append(
      btn((left.length ? 'primary-btn' : 'ghost-btn') + ' git-merge-ask', '✨ Let the assistant resolve them', async () => {
        openSheet('#files-sheet', false);
        hooks.sendToChat?.(conv.id, resolveMessage({ ...m, files: left.length ? m.files.filter((f) => f.why !== 'both' || left.includes(f.path)) : m.files }));
      }),
    );
    if (!left.length)
      row.prepend(
        btn('primary-btn git-merge-end', '✓ Finish the merge', async () => {
          const { r: rr } = await repoFor(conv);
          await rr.commitAll('', { author: who() });
          await saveStore(conv.id);
          status('✓ Merged. Push sends it.');
          render();
        }),
      );
    row.append(undo());
  } else if (m && (await r.canUndoMerge())) row.append(undo());
  if (row.children.length) box.append(row);
  if (state.current !== conv) return;
  $('#git-merge').replaceChildren(...box.childNodes);
  $('#git-merge').hidden = !$('#git-merge').children.length;
}

/** The git Claude Code keeps in the chat's Linux folder (decision 288): read on request – it starts Linux. */
const when = (at) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
async function showLinuxGit() {
  const conv = state.current;
  const box = $('#git-linux-log');
  box.innerHTML = '';
  box.append(el('p', 'hint', 'Reading it in Linux…'));
  let g;
  try {
    g = await chatGitLog(conv.id);
  } catch (e) {
    box.innerHTML = '';
    return void box.append(el('p', 'hint', `Could not read it: ${String(e?.message || e).slice(0, 160)}`));
  }
  if (state.current !== conv) return;
  box.innerHTML = '';
  if (!g.repo) return void box.append(el('p', 'hint', g.unavailable ? 'Linux is not available here.' : 'No git repository in this chat\'s Linux folder yet. Ask the assistant to “start a git repo here and commit” and it shows up here.'));
  box.append(el('p', 'dim', `Branch ${g.branch || '?'} · ${g.commits.length}${g.commits.length === 15 ? '+' : ''} commit${g.commits.length === 1 ? '' : 's'}${g.dirty ? ` · ${g.dirty} file${g.dirty === 1 ? '' : 's'} changed since the last commit` : ''}`));
  for (const c of g.commits) {
    const row = el('div', 'git-row');
    row.append(el('code', null, c.oid.slice(0, 7)), el('span', 'git-msg', c.message.slice(0, 80)), el('span', 'dim', when(c.at)));
    box.append(row);
  }
}
$('#git-linux-btn').onclick = () => showLinuxGit();


/** After a reply that changed files: one commit, named after what you asked. */
hooks.gitAutoCommit = async (conv, msg) => {
  if (!conv.git?.auto) return;
  try {
    const ask = [...conv.messages].reverse().find((m) => m.role === 'user' && m.content)?.content || 'Changes';
    const { r } = await repoFor(conv);
    const oid = await r.commitAll(`${String(ask).split('\n')[0].slice(0, 72)}\n\nMade by ${msg.model || 'the assistant'} in Chronicle.`, { author: who() });
    if (oid) {
      msg.commit = oid;
      await saveStore(conv.id);
      persist(conv);
    }
  } catch (e) {
    console.warn('git auto-commit', e);
  }
};

$('#git-auto').onchange = async (e) => {
  const conv = state.current;
  conv.git = { ...(conv.git || {}), auto: e.target.checked };
  persist(conv);
  if (e.target.checked) {
    const { r } = await repoFor(conv);
    const oid = await r.commitAll('Start of the history', { author: who() }).catch((x) => (toast(x.message), null));
    await saveStore(conv.id);
    status(oid ? 'History on – the files as they are now are the first commit.' : 'History on.');
  }
  render();
};
$('#git-commit').onclick = async () => {
  const conv = state.current;
  const m = await askText('Commit message', 'Changes', { ok: 'Commit' });
  if (m == null) return;
  const { r } = await repoFor(conv);
  let oid;
  try {
    oid = await r.commitAll(m, { author: who() });
  } catch (e) {
    return status('✗ ' + e.message); // a merge that still holds both versions of a file (decision 611)
  }
  await saveStore(conv.id);
  status(oid ? `Committed ${oid.slice(0, 7)}` : 'Nothing changed since the last commit.');
  render();
};
const remoteUrl = () => {
  const u = $('#git-remote').value.trim().replace(/\/$/, '');
  if (!/^https:\/\/[^\s]+$/.test(u)) throw new Error('Enter an https:// repository address');
  return /\.git$/.test(u) ? u : u + '.git';
};
$('#git-clone').onclick = async () => {
  const conv = state.current;
  try {
    const url = remoteUrl();
    const { r, w } = await repoFor(conv);
    if (Object.keys(w.files).length || r.has()) throw new Error('Clone into a chat whose workspace is empty (start a new chat for it)');
    status('Cloning…');
    await r.clone(url, { http, token: await liveToken(url), onProgress: (p) => status(`Cloning… ${p.phase}${p.total ? ` ${Math.round((p.loaded / p.total) * 100)}%` : ''}`) });
    saveWorkspace(w);
    filesReplaced(conv);
    await saveStore(conv.id);
    conv.git = { ...(conv.git || {}), auto: true };
    persist(conv);
    hooks.filesChanged?.();
    status(`Cloned ${Object.keys(w.files).length} files. History is on.`);
    render();
  } catch (e) {
    status('✗ ' + e.message);
  }
};
$('#git-push').onclick = async () => {
  const conv = state.current;
  try {
    const url = remoteUrl();
    if (onGithub(url) && !token()) throw new Error('Pushing needs a GitHub token – Settings › Connections › GitHub (a token with repo access)');
    const { r } = await repoFor(conv);
    if (!r.has()) throw new Error('Turn on the history first (nothing has been committed)');
    await r.commitAll('Changes', { author: who() });
    if ((await r.remote()) !== url) await r.addRemote(url);
    status('Pushing…');
    const ref = await r.push({ http, token: await liveToken(url) });
    await saveStore(conv.id);
    status(`✓ Pushed ${ref} to ${url.replace(/^https:\/\//, '')}`);
    const repoName = repoOf(url);
    if (repoName) hooks.ciFollow?.(conv, [{ repo: repoName, branch: String(ref).replace(/^refs\/heads\//, ''), sha: (await r.log(1))[0]?.oid || '' }]); // decision 591
    render();
  } catch (e) {
    status('✗ ' + (/not a simple fast-forward|fast-forward|PushRejected/i.test(`${e.code} ${e.message}`) ? 'The other side has new commits – tap Pull first, then Push' : e.message));
  }
};
// ---------- for a pull request (decision 618, pulls-ui.js) ----------
/** The branch of the chat's own history; '' without one. */
hooks.gitBranch = async (conv) => {
  const { r } = await repoFor(conv);
  return r.has() ? r.branch() : '';
};
/** Your tap: the files as they are now, committed on a new branch and sent there. The branch it came from is not touched. */
hooks.gitPushNew = async (conv, name, branch) => {
  const { r } = await repoFor(conv);
  if (!r.has()) throw new Error('Turn on the history first (nothing has been committed)');
  const t = await liveToken('https://github.com/');
  if (!t) throw new Error('Pushing needs a GitHub token – Settings › Connections › GitHub (a token with repo access)');
  if (repoOf(await r.remote()).toLowerCase() !== name.toLowerCase()) await r.addRemote(`https://github.com/${name}.git`);
  if ((await r.branch()) !== branch) await r.newBranch(branch); // (it is on it already: the push before this one failed)
  await r.commitAll('Changes', { author: who() });
  await saveStore(conv.id);
  await r.push({ http, token: t });
  await saveStore(conv.id);
  hooks.ciFollow?.(conv, [{ repo: name, branch, sha: (await r.log(1))[0]?.oid || '' }]);
  if (state.current === conv) render();
};
$('#git-pull').onclick = async () => {
  const conv = state.current;
  try {
    const url = remoteUrl();
    const { r, w } = await repoFor(conv);
    if (!r.has()) throw new Error('Clone first, or turn on the history');
    if ((await r.remote()) !== url) await r.addRemote(url);
    await r.commitAll('Changes before pulling', { author: who() });
    status('Pulling…');
    try {
      await r.pull({ http, token: await liveToken(url), author: who() });
    } catch (e) {
      // decision 611: both sides have commits (git's fast-forward cannot do that) – put together when you say so
      if (!/fast-forward|FastForward/i.test(`${e.code} ${e.message}`)) throw e;
      await saveStore(conv.id);
      mergeAsk = { conv, from: hostOf(url), s: await r.sides() };
      status('');
      return void render();
    }
    mergeAsk = null;
    saveWorkspace(w);
    filesReplaced(conv);
    await saveStore(conv.id);
    hooks.filesChanged?.();
    status('✓ Up to date');
    render();
  } catch (e) {
    status('✗ ' + e.message);
  }
};

// ---------- what /review looks at (decision 611) ----------
/** Keys and passwords are named in a review, never shown to the model that reads it. */
const SECRET_FILE = (p) => /(^|\/)(\.env(\.(?!example|sample|template)[\w-]+)?|\.netrc|\.npmrc|id_(rsa|ed25519|ecdsa)|credentials\.json|[^/]+\.(pem|key|p12|pfx|jks|keystore))$/i.test(p);
const asText = (b) => (!b ? '' : looksText(b) ? bytesToText(b) : null);
/**
 * ask: reviewAsk()'s answer → { where, files: [{ path, kind, before, after, binary? }], workspace } – workspace: the files as
 * they are in what is reviewed, so the helper reads those and not newer ones. Throws with the reason in plain words.
 */
hooks.reviewSource = async (conv, ask) => {
  if (conv.acp) await hooks.ccSyncWorkspace?.(conv, 'b').catch(() => {}); // what the agent wrote, into the chat's files
  const { r, w } = await repoFor(conv);
  const has = r.has();
  let where = '';
  let list = [];
  let at = ''; // the commit whose files are read ('' = the files as they are)
  const commit = async (why = '') => {
    const [c] = await r.log(1);
    if (!c) throw new Error('There is no commit yet');
    at = c.oid;
    where = `the last commit (${c.oid.slice(0, 7)} “${c.message.split('\n')[0].slice(0, 60)}”)${why}`;
    list = await r.compare(await r.parentOf(c.oid), c.oid);
  };
  if (ask.kind === 'changes') {
    if (has && (await r.find('HEAD'))) {
      where = 'the changes not committed yet';
      list = await r.compare('HEAD');
      if (!list.length) await commit(' – nothing has changed since');
    } else {
      where = 'what this chat changed in its files';
      list = sessionChanges(w).filter((c) => !c.path.startsWith('.out/')).map((c) => ({ path: c.path, kind: c.kind, before: c.before?.data || null, after: w.files[c.path]?.data || null }));
      if (!list.length) throw new Error('Nothing to review: no file of this chat has changed');
    }
  } else if (!has) throw new Error('This chat has no history yet – turn it on in 📁 › Git, or clone a repository there');
  else if (ask.kind === 'commit') await commit();
  else {
    let oid = await r.find(ask.ref);
    if ((await r.remote().catch(() => '')) && (await r.branch()) !== ask.ref)
      // the newest of it, when the other side can be asked; offline: as it was last fetched
      oid = await r.remote().then(liveToken).then((t) => r.fetchBranch(ask.ref, { http, token: t })).then(async (o) => (await saveStore(conv.id), o)).catch(() => oid);
    if (!oid) throw Object.assign(new Error(`There is no branch or commit called “${ask.ref}”`), { noRef: true });
    const head = await r.find('HEAD');
    const base = await r.baseOf(head, oid);
    if (!base) throw new Error(`“${ask.ref}” and this chat’s branch have no commit in common here (a clone holds the last 50 commits)`);
    if (base === oid) {
      where = `the changes here since “${ask.ref}”`; // it is behind: what this side has more, with what is not committed yet
      list = await r.compare(oid);
      if (!list.length) throw new Error(`Nothing differs from “${ask.ref}”`);
    } else {
      where = `the branch “${ask.ref}”`;
      list = await r.compare(base, oid);
      at = oid;
    }
  }
  const files = { ...w.files };
  if (at)
    for (const f of await r.compare(at)) {
      if (f.before) files[f.path] = { data: f.before, mtime: 0 };
      else delete files[f.path];
    }
  const keys = secretValues(splitSecrets(state.settings).secrets);
  const secret = (p, ...bytes) => SECRET_FILE(p) || bytes.some((b) => keepOut(p, b, keys)); // as in Export chats… (decision 617)
  for (const p of Object.keys(files)) if (secret(p, files[p].data)) delete files[p];
  return {
    where,
    workspace: { files },
    files: list.map((f) => {
      if (secret(f.path, f.before, f.after)) return { path: f.path, kind: f.kind, secret: true };
      const [before, after] = [asText(f.before), asText(f.after)];
      return before == null || after == null ? { path: f.path, kind: f.kind, binary: true } : { path: f.path, kind: f.kind, before, after };
    }),
  };
};
$('#git-review').onclick = async () => {
  const conv = state.current;
  const { r } = await repoFor(conv);
  const pick = await chooseOne(
    '🔎 Review',
    [
      { label: r.has() ? 'The changes not committed yet' : 'What this chat changed', value: 'changes' },
      ...(r.has() ? [{ label: 'The last commit', value: 'commit' }, { label: 'A branch…', sub: 'One from here or from the repository on the web', value: 'branch' }] : []),
    ],
    'A second model reads the changes and lists what looks wrong. It changes nothing. A REVIEW.md in the project says what to look for.',
  );
  if (!pick) return;
  let rest = pick;
  if (pick === 'branch') {
    const b = await askText('Which branch?', '', { placeholder: 'feature/login', ok: 'Review' });
    if (!b?.trim()) return;
    rest = `branch ${b.trim()}`;
  }
  if (state.current !== conv) return;
  openSheet('#files-sheet', false);
  hooks.startReview?.(conv, rest).catch((e) => toast(e.message, 5000));
};
$('#git-box').addEventListener('toggle', () => $('#git-box').open && hooks.renderGit());

// ---------- 📝 What this chat changed: every file as it was before the chat's first (remembered) change, against now ----------
$('#ws-changes').onclick = async () => {
  const box = $('#ws-changes-box');
  box.innerHTML = '';
  const w = await loadWs(state.current.id);
  const files = changeList(sessionChanges(w), w.files, (a, b) => collapseDiff(lineDiff(a, b), 2), { maxFiles: 60, maxOps: 200 });
  if (!files.length) return box.append(el('p', 'hint', 'Nothing has changed in this chat’s files (or the changes are too old to compare – the app remembers the last replies’ changes).'));
  const card = changesCard(files);
  card.open = true;
  box.append(card);
};
