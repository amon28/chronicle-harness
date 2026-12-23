// One helper's own copy of the chat's files, while several write at the same time (decision 618; what is merged and how:
// helpercopies.js). The copy has an id like a chat's, so its shell, its folder in Linux, its Python and its browser are
// its own as well, and all of them go with it.
import { closeBrowser } from '../browsercontrol.js';
import { mergeCopy, WRITERS_AT_ONCE } from '../helpercopies.js';
import { getJob, isRunning, killJob, listJobs } from '../jobs.js';
import { deleteWorkspace, passingCopy, snapshotFiles, wsDelete, wsPut } from '../sandbox.js';
import { canUseShell, killShell, releaseShell, usedShells } from '../shell.js';
import { moveFile, removeCopies, workDir } from '../shellfs.js';
import { uid } from './core.js';

const COPY = 'copy-';
// what a copy left in Linux when Android closed the app in the middle of it: gone with the next start
const live = new Set();
if (canUseShell()) setTimeout(() => removeCopies(COPY, live).catch(() => {}), 20000);

let going = 0;
const waiting = [];
const next = () => (going--, waiting.shift()?.());
async function turn(signal, onStatus) {
  if (going >= WRITERS_AT_ONCE) onStatus?.('waits for another helper to finish…');
  while (going >= WRITERS_AT_ONCE) await new Promise((r) => waiting.push(r));
  going++;
  if (signal?.aborted) {
    next();
    throw new Error('Stopped');
  }
}

/**
 * A copy of the chat's files to work in. ctx: the tool context the helper would have had. Waits for its turn when enough
 * are at work already – then with what the ones before it have put into the chat's files.
 * → { ctx, finish(ok) → what became of its changes, end() }
 */
export async function openCopy(ctx, signal) {
  await turn(signal, ctx.onStatus);
  const ws = ctx.workspace;
  const id = COPY + uid().replace(/[^\w]/g, '').slice(0, 12);
  live.add(id);
  const base = snapshotFiles(ws);
  const copy = passingCopy(ws, id);
  const mine = () => listJobs().map((j) => getJob(j.id)).filter((j) => j && isRunning(j) && String(j.shellId).startsWith(`chat:${id}`));
  const stopJobs = async () => {
    const left = mine();
    await Promise.all(left.map((j) => killJob(j).catch(() => {})));
    return left.length;
  };
  return {
    id,
    // no phone folder: there is only one of it
    ctx: { ...ctx, convId: id, workspace: copy, phone: ctx.phone && { ...ctx.phone, folder: () => null, mode: () => 'readonly' }, onJobDone: undefined },
    async finish(ok) {
      const stopped = await stopJobs(); // first: what they wrote until then is in the copy after it
      if (signal?.aborted) throw new Error('Stopped'); // nothing comes into the chat after Stop
      const m = mergeCopy(base, ws.files, copy.files);
      const dir = `.out/helper-${id.slice(COPY.length, COPY.length + 5)}`;
      // what is too big for the chat's files is only in Linux, and would go with the copy (decision 621)
      const big = [];
      const lost = [];
      for (const [p, s] of Object.entries(copy.shellState || {})) {
        if (!s?.skipped) continue;
        const as = ok ? p : `${dir.slice('.out/'.length)}/${p}`;
        await moveFile(workDir(id), p, workDir(ctx.convId), as).then((at) => big.push(at), () => lost.push(p));
      }
      const aside = (path, f) => wsPut(ws, `${dir}/${path}`, f.data, { exact: true, by: 'a helper' });
      if (!ok) {
        const put = [...m.put, ...m.conflicts.filter((c) => c.theirs).map((c) => [c.path, c.theirs])];
        return { failed: true, dir, files: [], conflicts: [], aside: put.map(([p, f]) => (aside(p, f), p)), stopped, big, lost };
      }
      for (const [p, f] of m.put) wsPut(ws, p, f.data, { exact: true, exec: !!f.exec, ...(typeof f.mode === 'number' ? { mode: f.mode } : {}), by: 'a helper' });
      for (const p of m.del) wsDelete(ws, p, { exact: true });
      return {
        dir,
        files: [...m.put.map(([p]) => p), ...m.del.map((p) => `${p} (deleted)`)],
        changed: m.put.map(([p]) => p),
        conflicts: m.conflicts.map(({ theirs, ...c }) => ({ ...c, ...(theirs ? { at: aside(c.path, theirs) } : {}) })),
        stopped,
        big,
        lost,
      };
    },
    async end() {
      try {
        await stopJobs();
        for (const sh of [`chat:${id}`, `chat:${id}:aux`]) {
          if (!usedShells.has(sh)) continue;
          await killShell(sh).catch(() => {}); // also a server it left running: its folder goes
          await releaseShell(sh);
        }
        await closeBrowser(id).catch(() => {});
        await deleteWorkspace(id);
      } finally {
        live.delete(id);
        next();
      }
    },
  };
}
