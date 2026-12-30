// The app's real Java (OldPieces.java, ZipCheck.java) in the place of helpers/backupnative.js: REAL_JAVA=1 with a JDK on the PATH.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
let classes;
export function javaParts(dir) {
  if (!classes) {
    classes = mkdtempSync(join(dir, 'classes-'));
    const app = join(root, 'android/app/src/main/java/dev/chronicle/app');
    execFileSync('javac', ['-d', classes, ...['OldPieces', 'ZipCheck', 'FileSender'].map((n) => join(app, `${n}.java`)), join(root, 'tests/unit/helpers/Parts.java')], { stdio: 'pipe' });
  }
  let p;
  let waits = [];
  const start = () => {
    p = spawn('java', ['-Xmx64m', '-cp', classes, 'dev.chronicle.app.Parts'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const mine = waits;
    createInterface({ input: p.stdout }).on('line', (l) => mine.shift()?.ok(l));
    p.on('exit', () => mine.splice(0).forEach((w) => w.no(Object.assign(new Error('cut'), { cut: true }))));
    p.stdin.on('error', () => {});
  };
  start();
  const ask = async (text) => {
    const l = await new Promise((ok, no) => (waits.push({ ok, no }), p.stdin.write(text + '\n')));
    if (l.startsWith('ok')) return l.slice(3);
    throw Object.assign(new Error(l), l.startsWith('old') ? { code: 'OLD' } : {});
  };
  const at = (n) => join(dir, n);
  return {
    writeParts: ({ path, from, parts, append }) => ask([`write ${at(path)} ${at(from)} ${!!append} ${parts.length}`, ...parts.map((x) => (x.b64 !== undefined ? `b ${x.b64}` : `p ${x.at} ${x.len} ${x.plain} ${!!x.entry} ${x.method} ${x.crc ?? -1} ${x.sha}`))].join('\n')),
    readAt: async ({ path, offset, length }) => ({ data: await ask(`read ${at(path)} ${offset} ${length}`) }),
    checkZip: async ({ path }) => {
      const [whole, entries, badCount, ...why] = (await ask(`check ${at(path)}`)).split(' ');
      return { whole: whole === 'true', entries: Number(entries), badCount: Number(badCount), why: why.join(' ') };
    },
    /** The app is ended this moment, and started again. */
    kill: async () => {
      const gone = new Promise((ok) => p.once('exit', ok));
      p.kill('SIGKILL');
      await gone;
      waits = [];
      start();
    },
    end: () => p.kill('SIGKILL'),
  };
}
