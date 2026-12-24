/**
 * Git for a chat's workspace, without Linux (isomorphic-git): a commit after every reply that changed files, the
 * history with "restore this version", and clone / pull / push to GitHub (or any https git host) with a token.
 * The repository's data lives next to the workspace (IndexedDB "git:<chat>"), not inside it.
 */
import { makeFs } from './gitfs.js';
import { hasMarks, merge3 } from './merge3.js';

let lib = null;
async function git() {
  if (!lib) {
    const { Buffer } = await import('buffer');
    globalThis.Buffer ||= Buffer; // isomorphic-git expects it
    lib = await import('isomorphic-git');
  }
  return lib;
}
const DIR = '/work';
const GITDIR = '/git';

/** An isomorphic-git HTTP client from a function http({ url, method, headers, body: Uint8Array }) → { status, headers, body: Uint8Array }. */
export function httpClient(send) {
  return {
    async request({ url, method = 'GET', headers = {}, body }) {
      let bytes = null;
      if (body) {
        const parts = [];
        for await (const c of body) parts.push(c);
        const n = parts.reduce((k, c) => k + c.byteLength, 0);
        bytes = new Uint8Array(n);
        let o = 0;
        for (const c of parts) (bytes.set(c, o), (o += c.byteLength));
      }
      const r = await send({ url, method, headers, body: bytes });
      return { url, method, statusCode: r.status, statusMessage: String(r.status), headers: r.headers || {}, body: [r.body || new Uint8Array()] };
    },
  };
}

const AUTHOR = (name) => ({ name: name || 'Chronicle', email: 'chronicle@localhost' });
const IGNORE = (p) => p.startsWith('.out/') || p.startsWith('node_modules/') || p.startsWith('.cache/');
/**
 * Names git itself refuses in a tree, as isomorphic-git does since 1.4x: `.git` in any case, its 8.3 name `git~1`,
 * and a part that is only dots or spaces. Such a file stays out of the commit, so one odd name does not stop every
 * auto-commit after it.
 */
export const UNSAFE_PATH = (p) => String(p).split('/').some((s) => /^\.git$/i.test(s) || /^git~1$/i.test(s) || /^[. ]+$/.test(s));

const isText = (b) => !b.subarray(0, 8000).includes(0);
const text = (b) => new TextDecoder().decode(b);

/**
 * A repo handle for one workspace. store: { git: {path: bytes}, merge? } (persisted by the caller). merge (decision 611): a
 * pull that met new commits on both sides – { undo: the commit before it, theirs, files: [{ path, why }] still to settle,
 * done: the merge commit once it is made }.
 */
export function repo(workspace, store) {
  const fs = makeFs({ work: workspace, git: (store.git ||= {}) });
  const base = { fs, dir: DIR, gitdir: GITDIR };
  const has = () => !!store.git.HEAD;
  return {
    has,
    async init(branch = 'main') {
      const g = await git();
      if (!has()) await g.init({ ...base, defaultBranch: branch });
    },
    /** Stage every change (new, changed, deleted) and commit. → oid, or null when nothing changed. */
    async commitAll(message, { author } = {}) {
      const g = await git();
      if (!has()) await g.init({ ...base, defaultBranch: 'main' });
      const rows = await g.statusMatrix({ ...base, filter: (p) => !IGNORE(p) && !UNSAFE_PATH(p) });
      let changed = 0;
      for (const [p, head, wd, stage] of rows) {
        if (head === 1 && wd === 1 && stage === 1) continue;
        changed++;
        if (wd === 0) await g.remove({ ...base, filepath: p });
        else await g.add({ ...base, filepath: p });
      }
      // a merge being settled (decision 611): the next commit ends it, with both sides as its parents – not while a file
      // still holds both versions
      const m = store.merge && !store.merge.done ? store.merge : null;
      if (m) {
        const left = this.unsettled();
        if (left.length) throw new Error(`Still both versions in ${left.slice(0, 5).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''} – settle them first, or undo the merge`);
        const oid = await g.commit({ ...base, message: `Merge the changes from ${m.from || 'the other side'}`, author: AUTHOR(author), parent: [m.undo, m.theirs] });
        store.merge = { ...m, files: [], done: oid };
        return oid;
      }
      if (!changed) return null;
      return g.commit({ ...base, message: String(message || 'Changes').slice(0, 500), author: AUTHOR(author) });
    },
    /** The files of a merge that still hold both versions. */
    unsettled: () => (store.merge && !store.merge.done ? store.merge.files.filter((f) => f.why === 'both' && workspace.files[f.path] && hasMarks(text(workspace.files[f.path].data))).map((f) => f.path) : []),
    /** Every file of a commit: path → { oid, mode }. */
    async filesAt(ref) {
      const g = await git();
      const out = new Map();
      await g.walk({
        ...base,
        trees: [g.TREE({ ref })],
        map: async (path, [e]) => {
          if (path === '.' || (await e.type()) !== 'blob') return;
          out.set(path, { oid: await e.oid(), mode: await e.mode() });
        },
      });
      return out;
    },
    async blob(oid) {
      const g = await git();
      return (await g.readBlob({ ...base, oid })).blob;
    },
    /** What changed from commit a to commit b, or (b left out) to the files as they are now: [{ path, kind, before, after }] with bytes or null. */
    async compare(a, b = '') {
      const g = await git();
      const from = a ? await this.filesAt(a) : new Map();
      const out = [];
      if (b) {
        const to = await this.filesAt(b);
        for (const p of new Set([...from.keys(), ...to.keys()])) {
          if (from.get(p)?.oid === to.get(p)?.oid) continue;
          out.push({ path: p, before: from.has(p) ? await this.blob(from.get(p).oid) : null, after: to.has(p) ? await this.blob(to.get(p).oid) : null });
        }
      } else {
        const now = Object.keys(workspace.files).filter((p) => !IGNORE(p) && !UNSAFE_PATH(p));
        for (const p of new Set([...from.keys(), ...now])) {
          const after = workspace.files[p]?.data || null;
          // same content, same name in git: the old one is not unpacked to find out
          if (after && from.has(p) && (await g.hashBlob({ object: after })).oid === from.get(p).oid) continue;
          const before = from.has(p) ? await this.blob(from.get(p).oid) : null;
          out.push({ path: p, before, after });
        }
      }
      return out.map((f) => ({ ...f, kind: !f.before ? 'created' : !f.after ? 'deleted' : 'changed' })).sort((x, y) => x.path.localeCompare(y.path));
    },
    /** A branch or commit by name, here or as last fetched from the remote → its oid, or ''. */
    async find(ref) {
      const g = await git();
      for (const r of [ref, `refs/remotes/origin/${ref}`]) {
        const oid = await g.resolveRef({ ...base, ref: r }).catch(() => '');
        if (oid) return oid;
      }
      return '';
    },
    /** The newest commit both have, or ''. */
    async baseOf(a, b) {
      const g = await git();
      return (await g.findMergeBase({ ...base, oids: [a, b] }).catch(() => []))[0] || '';
    },
    async parentOf(oid) {
      const g = await git();
      return (await g.readCommit({ ...base, oid })).commit.parent[0] || '';
    },
    async fetchBranch(ref, { http, token }) {
      const g = await git();
      await g.fetch({ ...base, http, remote: 'origin', ref, singleBranch: true, tags: false, onAuth: () => (token ? { username: 'x-access-token', password: token } : undefined) });
      return g.resolveRef({ ...base, ref: `refs/remotes/origin/${ref}` });
    },
    /** Both sides since they split: { ours, theirs, from, ahead, behind } (commits only here / only there). */
    async sides() {
      const g = await git();
      const branch = await this.branch();
      const ours = await g.resolveRef({ ...base, ref: `refs/heads/${branch}` });
      const theirs = await g.resolveRef({ ...base, ref: `refs/remotes/origin/${branch}` });
      const at = await this.baseOf(ours, theirs);
      const count = async (oid) => {
        const l = await g.log({ ...base, ref: oid, depth: 200 });
        const i = l.findIndex((c) => c.oid === at);
        return i < 0 ? l.length : i;
      };
      return { ours, theirs, from: at, ahead: await count(ours), behind: await count(theirs) };
    },
    /**
     * The other side's new commits put together with this one's (decision 611). Everything here is committed first (the
     * undo point). Files both changed in different places are merged; where they changed the same lines, both versions
     * stay in the file. → { files: what is left to settle, merged: how many files came in, commit }
     */
    async mergeTheirs({ author, from = '' } = {}) {
      await this.commitAll('Changes before merging', { author });
      const s = await this.sides();
      if (!s.from) throw new Error('No common commit was found: the copy here holds only the last 50 commits, or these are two different projects. Clone it again in a new chat, or merge on the computer');
      const [B, O, T] = await Promise.all([s.from, s.ours, s.theirs].map((x) => this.filesAt(x)));
      const files = [];
      const put = [];
      for (const p of new Set([...B.keys(), ...T.keys()])) {
        const [b, o, t] = [B.get(p), O.get(p), T.get(p)];
        if (t?.oid === b?.oid && t?.mode === b?.mode) continue; // nothing new there
        if (o?.oid === t?.oid) continue; // the same change on both sides
        const take = async () => put.push([p, t ? { data: await this.blob(t.oid), exec: (t.mode & 0o111) !== 0 } : null]);
        if (o?.oid === b?.oid) await take(); // only the other side changed it
        else if (!t) files.push({ path: p, why: 'they-deleted' }); // changed here, deleted there: this chat's stays
        else if (!o) {
          files.push({ path: p, why: 'we-deleted' });
          await take();
        } else {
          const [bd, od, td] = [b ? await this.blob(b.oid) : new Uint8Array(), await this.blob(o.oid), await this.blob(t.oid)];
          if (!isText(od) || !isText(td)) files.push({ path: p, why: 'binary' }); // cannot be put together: this chat's stays
          else {
            const m = merge3(text(bd), text(od), text(td));
            if (m.conflicts) files.push({ path: p, why: 'both', n: m.conflicts });
            put.push([p, { data: new TextEncoder().encode(m.text), exec: (o.mode & 0o111) !== 0 }]);
          }
        }
      }
      // written only when all of it was read: a failure half way changes nothing
      for (const [p, f] of put) {
        if (!f) delete workspace.files[p];
        else workspace.files[p] = { ...(workspace.files[p] || {}), data: f.data, mtime: Date.now(), ...(f.exec ? { exec: true } : {}) };
      }
      store.merge = { undo: s.ours, theirs: s.theirs, from, files, at: Date.now() };
      const commit = files.length ? null : await this.commitAll('', { author });
      return { files, merged: put.length, commit };
    },
    /** Can the last merge still be taken back? Not once something was committed after it. */
    async canUndoMerge() {
      const m = store.merge;
      if (!m || !has()) return false;
      return (await this.find('HEAD')) === (m.done || m.undo);
    },
    /** Back to the commit before the merge: the branch and the files. */
    async undoMerge() {
      const g = await git();
      if (!(await this.canUndoMerge())) throw new Error('Something was committed after the merge – use Restore on the commit before it instead');
      const { undo } = store.merge;
      const want = await this.filesAt(undo);
      const data = new Map();
      for (const [p, f] of want) data.set(p, await this.blob(f.oid));
      for (const p of Object.keys(workspace.files)) if (!IGNORE(p) && !UNSAFE_PATH(p) && !want.has(p)) delete workspace.files[p];
      for (const [p, d] of data) workspace.files[p] = { ...(workspace.files[p] || {}), data: d, mtime: Date.now() };
      await g.writeRef({ ...base, ref: `refs/heads/${await this.branch()}`, value: undo, force: true });
      for (const [p, head, , stage] of await g.statusMatrix({ ...base, filter: (x) => !IGNORE(x) && !UNSAFE_PATH(x) })) if (head !== stage) await g.resetIndex({ ...base, filepath: p, ref: 'HEAD' });
      delete store.merge;
    },
    merge: () => store.merge || null,
    async log(depth = 30) {
      const g = await git();
      if (!has()) return [];
      try {
        return (await g.log({ ...base, depth })).map((c) => ({ oid: c.oid, message: c.commit.message.trim(), at: c.commit.author.timestamp * 1000, author: c.commit.author.name }));
      } catch {
        return [];
      }
    },
    /** Files changed by a commit compared with its parent: [{ path, change: 'added'|'modified'|'deleted' }] */
    async changes(oid) {
      const g = await git();
      const c = await g.readCommit({ ...base, oid });
      const parent = c.commit.parent[0];
      const trees = parent ? [g.TREE({ ref: parent }), g.TREE({ ref: oid })] : [g.TREE({ ref: oid })];
      const out = [];
      await g.walk({
        ...base,
        trees,
        map: async (path, [a, b]) => {
          if (path === '.') return;
          const ta = parent ? await a?.type() : undefined;
          const tb = parent ? await b?.type() : await a?.type();
          if (ta === 'tree' || tb === 'tree') return;
          const oa = parent ? await a?.oid() : undefined;
          const ob = parent ? await b?.oid() : await a?.oid();
          if (oa === ob) return;
          out.push({ path, change: !oa ? 'added' : !ob ? 'deleted' : 'modified' });
        },
      });
      return out;
    },
    /** Put the workspace back as it was at a commit (a new commit records it, so nothing is lost). */
    async restore(oid, label = '') {
      // its commit would end the merge as if everything had been put together (decision 611)
      if (store.merge && !store.merge.done) throw new Error('A merge is not finished – finish it or undo it first');
      await this.commitAll('Changes before restoring'); // what was not committed yet is kept in the history (decision 650)
      const g = await git();
      const want = new Map();
      await g.walk({
        ...base,
        trees: [g.TREE({ ref: oid })],
        map: async (path, [e]) => {
          if (path === '.' || (await e.type()) !== 'blob') return;
          want.set(path, await e.content());
        },
      });
      for (const p of Object.keys(workspace.files)) if (!IGNORE(p) && !UNSAFE_PATH(p) && !want.has(p)) delete workspace.files[p];
      for (const [p, data] of want) workspace.files[p] = { ...(workspace.files[p] || {}), data, mtime: Date.now() };
      return this.commitAll(`Restore ${oid.slice(0, 7)}${label ? ` (${label})` : ''}`);
    },
    async clone(url, { http, token, onProgress } = {}) {
      const g = await git();
      await g.clone({ ...base, http, url, singleBranch: true, depth: 50, onAuth: () => (token ? { username: 'x-access-token', password: token } : undefined), onProgress: (e) => onProgress?.(e) });
    },
    async addRemote(url) {
      const g = await git();
      if (!has()) await g.init({ ...base, defaultBranch: 'main' });
      await g.addRemote({ ...base, remote: 'origin', url, force: true });
    },
    async remote() {
      const g = await git();
      if (!has()) return '';
      return (await g.listRemotes({ ...base })).find((r) => r.remote === 'origin')?.url || '';
    },
    async branch() {
      const g = await git();
      return has() ? (await g.currentBranch({ ...base })) || 'main' : 'main';
    },
    /** A new branch from here, and on it from now on (decision 618). The files stay as they are. */
    async newBranch(name) {
      const g = await git();
      if (store.merge && !store.merge.done) throw new Error('A merge is not finished – finish it or undo it first');
      if ((await g.listBranches({ ...base })).includes(name)) throw new Error(`There is a branch “${name}” here already`);
      await g.branch({ ...base, ref: name, checkout: true });
    },
    async push({ http, token }) {
      const g = await git();
      const ref = await this.branch();
      const r = await g.push({ ...base, http, remote: 'origin', ref, onAuth: () => (token ? { username: 'x-access-token', password: token } : undefined) });
      if (!r.ok) throw new Error(r.error || 'Push refused');
      return ref;
    },
    /** Fetch and fast-forward; refuses when both sides have new commits. */
    async pull({ http, token, author }) {
      const g = await git();
      const ref = await this.branch();
      await g.pull({ ...base, http, remote: 'origin', ref, singleBranch: true, fastForwardOnly: true, author: AUTHOR(author), onAuth: () => (token ? { username: 'x-access-token', password: token } : undefined) });
      return ref;
    },
  };
}
