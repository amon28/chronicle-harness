// The app's file plugins on a real folder of this computer, so that a test can use real git in a chat's Linux folder. The
// same shapes as on the phone: Capacitor's Filesystem, FileModePlugin.modes and ModelStorePlugin.removeUsage – with the
// same traps: Filesystem.rmdir goes into symbolic links (Kotlin's deleteRecursively does), and a listing stops at a limit.
import fs from 'node:fs';
import path from 'node:path';

const SHELL_ONLY = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.cache', 'target']);

/** root: an empty folder. max: how many entries a listing sees before it stops (20,000 on the phone). */
export function diskFs(root, { max = 20000 } = {}) {
  const calls = {};
  const abs = (p) => path.join(root, String(p));
  const count = (n) => (calls[n] = (calls[n] || 0) + 1);
  const followingDelete = (p) => {
    if (fs.existsSync(p) && fs.statSync(p).isDirectory()) for (const k of fs.readdirSync(p)) followingDelete(path.join(p, k));
    if (fs.lstatSync(p).isDirectory()) fs.rmdirSync(p);
    else fs.unlinkSync(p);
  };
  const files = {
    async mkdir({ path: p }) {
      count('mkdir');
      fs.mkdirSync(abs(p), { recursive: true });
    },
    getUri: async ({ path: p }) => ({ uri: 'file://' + abs(p) }),
    async readdir({ path: p }) {
      count('readdir');
      return {
        files: fs.readdirSync(abs(p)).map((name) => {
          const st = fs.statSync(path.join(abs(p), name), { throwIfNoEntry: false });
          return { name, type: st?.isDirectory() ? 'directory' : 'file', size: st?.size || 0, mtime: Math.round(st?.mtimeMs || 0) };
        }),
      };
    },
    readFile: async ({ path: p }) => ({ data: fs.readFileSync(abs(p)).toString('base64') }),
    async writeFile({ path: p, data }) {
      count('writeFile');
      fs.mkdirSync(path.dirname(abs(p)), { recursive: true });
      fs.writeFileSync(abs(p), Buffer.from(data, 'base64'));
    },
    appendFile: async ({ path: p, data }) => fs.appendFileSync(abs(p), Buffer.from(data, 'base64')),
    rename: async ({ from, to }) => fs.renameSync(abs(from), abs(to)),
    async stat({ path: p }) {
      const st = fs.statSync(abs(p));
      return { type: st.isDirectory() ? 'directory' : 'file', size: st.size, mtime: Math.round(st.mtimeMs) };
    },
    async deleteFile({ path: p }) {
      count('deleteFile');
      if (fs.statSync(abs(p)).isDirectory() && fs.readdirSync(abs(p)).length) throw new Error('Cannot delete directory with children');
      fs.rmSync(abs(p));
    },
    async rmdir({ path: p, recursive }) {
      count('rmdir');
      if (!recursive && fs.readdirSync(abs(p)).length) throw new Error('Cannot delete directory with children');
      followingDelete(abs(p));
    },
  };
  const mode = {
    async modes({ path: p, stat }) {
      count('modes');
      const r = { files: {}, links: [], info: {}, excluded: [], incomplete: '' };
      let seen = 0;
      const walk = (dir, prefix) => {
        let kids;
        try {
          kids = fs.readdirSync(dir);
        } catch {
          if (prefix) r.incomplete ||= 'could not read ' + prefix;
          return;
        }
        for (const k of kids) {
          if (++seen > max) return void (r.incomplete ||= `more than ${max} files`);
          const at = prefix ? prefix + '/' + k : k;
          const st = fs.lstatSync(path.join(dir, k));
          if (st.isSymbolicLink()) r.links.push(at);
          else if (st.isDirectory()) SHELL_ONLY.has(k) ? r.excluded.push(at) : walk(path.join(dir, k), at);
          else (r.files[at] = st.mode & 0o7777), (r.info[at] = [st.size, Math.round(st.mtimeMs)]);
        }
      };
      walk(abs(p), '');
      return stat ? r : { files: r.files, links: r.links };
    },
    async stat({ path: p }) {
      const st = fs.statSync(abs(p));
      return { exists: true, mode: st.mode & 0o7777, executable: !!(st.mode & 0o111) };
    },
    chmod: async ({ path: p, mode: m }) => fs.chmodSync(abs(p), m),
    touch: async ({ path: p, mtime }) => fs.utimesSync(abs(p), mtime / 1000, mtime / 1000),
  };
  const store = {
    async removeUsage({ area, names }) {
      count('removeUsage');
      const dir = { chatWork: 'shell/work', chatPhone: 'shell/phone' }[area];
      for (const n of names) fs.rmSync(path.join(abs(dir), n), { recursive: true, force: true }); // links are taken away, never followed
      return { freed: 0, kept: [] };
    },
  };
  return { files, mode, store, calls, abs, install: () => Object.assign(globalThis, { __ocmFiles: files, __ocmMode: mode, __ocmModelStore: store }) };
}
