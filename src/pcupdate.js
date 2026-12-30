// Updating pc-files.py on a paired computer (decision 742): the app carries its own scripts/pc-files.py and brings it there
// after the user's tap in Settings › Connections › Files on my PC. Nothing else may start this: no tool, mod, link or other
// app. A computer with version 14 takes it at /update, which looks at everything again itself; 11 to 13 have no such
// request, there the same file is saved beside the old one and does its own installing (--install-over).
// Below version 11 a request is not signed: there it is done by hand.
import { pcCall, pcHealth } from './pcfiles.js';
import { canSign, randomHex } from './pccable.js';
import { sha256Hex } from './hash.js';
import { b64FromBytes, bytesFromB64 } from './bytes64.js';

/** SHA-256 of every pc-files.py that Chronicle had, by version. Only one of these is replaced: any other was changed by somebody.
 * When VERSION in scripts/pc-files.py goes up, the hash of the last file of the version before goes in here (a test asks for it). */
export const KNOWN = {
  11: ['6a18ea6adcb01a3a9b584782845340ed621f0a97c04ebada72eeba7d08bdb363', 'a3fe72ad70f68ed618d6ec4c5c8edff7e4808a87b6aca6223fed8fca3c7046c4', '14708fbe1dc6a10de0a569a890021f83d60c038baed06e2e243ccba1b5cfc82f', '63559ae143574938388101b6005d736c34d60e347079dc3371bb9462fbe0212b', '5389ffb20ea7cdcb6a704afa535408b145d702d71e7a616b441f8cd02d1e43e7', 'c5c08a87c6f33170e6ba659d928c39e03988a3da3a7066944af0a46f87802f11', '2c6be363567ed72c85c01d5298e4ce27571020434f8b1a522a4e06cdfe6060dd'],
  12: ['cb60ca3ccb70e0c0677e857d774ab420f4663f10c5acd503413868399097ec9a'],
  13: ['aa0a8de5b14915f5b89d4551c1f06753c470c30fe6b6f2fc32397af4ecf1e845', 'e0b5a8eea3fbcefebe41e7eff498bbd68f8a3a56f52037ca5cda855ef7ed8fa9', '0df1751e6d0e506f173e009cd8f2b8fd85ec068537456e69f294f84e1b683bd2', 'f0ad2441b5b24543cdf4ebf729988d37ef9984597f9b2d0d2266826b3cac8e71', '6fc388538cc954829b62af878a65493b085507d7a0c714e82bb331d303ad9c75'],
  14: ['956f780d26a99a41296867c6c29e67ab51ec8d9256a4c835593acace84f77466'],
};
export const FIRST_SIGNED = 11;
export const HAS_UPDATE = 14;

let own = null;
/** The app's own pc-files.py: { version, text, sha }. Read once, when a computer is looked at. */
export const ownScript = () =>
  (own ||= import('../scripts/pc-files.py?raw').then(async ({ default: text }) => ({ version: Number(/^VERSION = (\d+)/m.exec(text)?.[1]) || 0, text, sha: await sha256Hex(text) })).catch((e) => ((own = null), Promise.reject(e))));

const byHand = (pc, mine) => `Copy the new scripts/pc-files.py (version ${mine}) to ${pc.name} and start it again; if it starts by itself at log-in, run it once with --autostart.`;
/** What to say about a computer that was reached: null (nothing to do), or { from, to, can, why }. */
export function updateOf(pc, h, mine) {
  if (!mine || !h?.version || h.version >= mine) return null;
  const no = (why) => ({ from: h.version, to: mine, can: false, why: `${why} ${byHand(pc, mine)}` });
  if (h.version < FIRST_SIGNED) return no('That version is too old to be updated from here.');
  if (!canSign(pc)) return no('Its secret is shorter than 16 characters, so it cannot be updated from here.');
  if (!pc.signed) return no('It did not prove that it is your computer, so it is not updated from here.');
  if (!h.full) return no('Only a computer with full control (--full) can be updated from here.');
  return { from: h.version, to: mine, can: true, why: '' };
}

// The user's yes: given by the screen for one computer, used once, within a minute. A tap only: a click made by a script is not trusted.
let yes = null;
export function userSaidYes(event, pc) {
  yes = event?.isTrusted === true && pc?.id ? { id: pc.id, secret: pc.secret, until: Date.now() + 60000 } : null;
  return !!yes;
}

const short = (why) => String(why || '').slice(0, 400); // the computer's own words: not longer than fits there
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const going = new Set();
const t = (ms) => ms * (globalThis.__ocmPcUpdatePace ?? 1);

/**
 * Brings the app's own pc-files.py to a computer. → { ok, words }. onStatus(words) says how far it is.
 * What the computer does with it goes on when the app is closed in the middle.
 */
export async function updatePc(pc, { onStatus = () => {} } = {}) {
  const may = yes;
  yes = null;
  if (!may || may.id !== pc.id || may.secret !== pc.secret || Date.now() > may.until) throw new Error('An update is started only by a tap in Settings › Connections › Files on my PC.');
  if (going.has(pc.id)) throw new Error(`${pc.name} is being updated already.`);
  going.add(pc.id);
  try {
    const mine = await ownScript();
    onStatus(`Asking ${pc.name}…`);
    const h = await pcHealth(pc);
    const u = updateOf(pc, h, mine.version);
    if (!u) return { ok: true, version: h.version, words: `${pc.name} has version ${h.version} already.` };
    if (!u.can) return { ok: false, version: h.version, words: u.why };
    onStatus(`Sending version ${mine.version} to ${pc.name}…`);
    const id = randomHex();
    const data = b64FromBytes(new TextEncoder().encode(mine.text));
    const job = u.from >= HAS_UPDATE ? await ask(pc, { id, to: mine.version, sha256: mine.sha, was: KNOWN[u.from] || [], data }) : await firstTime(pc, h, { id, to: mine.version, sha256: mine.sha, was: KNOWN[u.from] || [] }, data);
    if (job.no) return { ok: false, version: u.from, words: `${pc.name} was not updated. ${short(job.no)}` };
    onStatus(`${pc.name} tries version ${mine.version}. This takes about half a minute; it goes on if you close the app.`);
    return await became(pc, id, u.from, mine.version, job.said);
  } finally {
    going.delete(pc.id);
  }
}

/** Version 14 and up. → {} it is under way, or { no: why } */
async function ask(pc, b) {
  try {
    await pcCall(pc, '/update', b, { timeoutMs: 100000 });
  } catch (e) {
    // updating: it is at it already. The request came there twice, when the answer to the first was lost on the way
    if (e?.status && !e.answer?.updating) return { no: e.answer?.error || e.message };
    // no answer: it may be under way all the same, the next minutes show it
  }
  return {};
}

const later = Symbol('not said yet');
/** Looks until the new version stays, or the old one is back. */
async function became(pc, id, from, to, said) {
  const end = Date.now() + t(150000);
  let old = 0;
  while (Date.now() < end) {
    await wait(t(2000));
    const h = await pcHealth(pc).catch(() => null);
    if (!h) continue;
    const mine = h.update?.id === id ? h.update : null;
    if (h.version >= to && h.update?.state !== 'trying') return { ok: true, version: h.version, words: `✓ ${pc.name} has version ${h.version} now.` };
    if (h.version > from) continue; // it is being tried
    if (mine?.state === 'trying') continue;
    const back = (why) => ({ ok: false, version: h.version, words: `Version ${h.version} is running on ${pc.name} again, nothing was changed. ${short(why)}` });
    if (mine?.state === 'back') return back(mine.why);
    const why = said ? await said().catch(() => later) : later;
    if (why !== later) return back(why);
    // the old one without a word about this update: it has not begun yet, or the computer was started again in the middle of it
    if (++old >= (said ? 12 : 4)) return back('The update did not begin, or pc-files.py was ended in the middle of it. You can try again.');
  }
  return { ok: false, version: 0, words: `${pc.name} did not answer in time. The old or the new pc-files.py is there, whole. If it stays away, start pc-files.py on the computer again (or sign out and in), then tap 🩺 here.` };
}

// ---- the first time: versions 11 to 13

const u16 = (s) => b64FromBytes(Uint8Array.from([...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])));
// Which Python runs pc-files.py there, and which file: the command line of the program that runs this command. Only of the copy that
// --autostart made: one started by hand can have its secret in there (--secret …), and the answer crosses the Wi-Fi for all to read
const LOOK_WIN = `$ProgressPreference='SilentlyContinue'
$c=(Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId
$s=(Get-CimInstance Win32_Process -Filter "ProcessId=$c").ParentProcessId
$l=[string](Get-CimInstance Win32_Process -Filter "ProcessId=$s").CommandLine
if($l -match '--from-config' -and $l -notmatch '--secret'){[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($l))}`;
const LOOK = `grep -aq -e --from-config /proc/$PPID/cmdline && ! grep -aq -e --secret /proc/$PPID/cmdline && tr '\\0' '\\n' < /proc/$PPID/cmdline | base64 | tr -d '\\n'`;

/** The command line of a copy that --autostart made → { py, script }, or null: another one. */
export function installedCopy(line, win) {
  const w = win ? [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]) : line.split('\n').filter(Boolean);
  const i = w.indexOf('--from-config');
  if (i !== 2 || !/[\\/]chronicle-pc[\\/]pc-files\.py$/.test(w[1]) || !/^([A-Za-z]:[\\/]|\/)/.test(w[0]) || !/^([A-Za-z]:[\\/]|\/)/.test(w[1])) return null;
  // the copy of the task that serves before anybody signs in: that task would start the old one again at once
  if (w.some((x) => /pc-files-boot\.log$/.test(x))) return { boot: true };
  if (win && /["%!\r\n]/.test(w[0] + w[1])) return null;
  return { py: w[0], script: w[1] };
}

const HAND = 'This once, put the new pc-files.py there by hand and run it with --autostart; after that the app can update it.';
async function firstTime(pc, h, spec, data) {
  const win = /^windows/i.test(h.os);
  if (/^darwin/i.test(h.os)) return { no: `On a Mac version ${h.version} cannot be replaced while it runs. ${HAND}` };
  const run = async (command, job, waitS) => pcCall(pc, '/exec', { command, job, wait: waitS, timeout: 600 }, { timeoutMs: (waitS + 15) * 1000, running: true, job });
  const running = (await pcCall(pc, '/jobs', {})).jobs?.filter((j) => j.running) || [];
  if (running.length) return { no: `A command is still running there (${String(running[0].command).slice(0, 60)}). Update when it has ended.` };
  const asked = 'j' + randomHex(6);
  let looked = await run(win ? `powershell -NoProfile -NonInteractive -EncodedCommand ${u16(LOOK_WIN)}` : LOOK, asked, 20);
  // the first PowerShell after a start of Windows can take longer than that: no answer yet is not "started by hand" (decision 765)
  for (let i = 0; i < 3 && looked.running; i++) looked = await pcCall(pc, '/job', { job: asked, wait: 20 }, { timeoutMs: 35000 });
  if (looked.running) {
    await pcCall(pc, '/job', { job: asked, kill: true }).catch(() => {}); // else the next try is told that a command is running
    return { no: 'The computer took too long to say how pc-files.py runs there. Nothing was changed. Try again in a moment.' };
  }
  let line = '';
  try {
    line = new TextDecoder().decode(bytesFromB64(String(looked.stdout || '').trim()));
  } catch {
    /* it says nothing useful */
  }
  const at = installedCopy(line, win);
  if (at?.boot) return { no: 'Nobody is signed in there. Sign in on the computer and try again.' };
  if (!at) return { no: `Version ${h.version} can be updated from here only when it starts by itself at log-in (--autostart), not when it was started by hand. This once, on the computer: stop it (Ctrl+C), put the new one (“Get pc-files.py” below) in the place of the old one and start it as before. If the secret is refused then, scan its QR code again. After that the app can update it.` };
  const tmp = `${at.script}.update-0-${randomHex(8)}.py`;
  await pcCall(pc, '/write', { path: tmp, data }, { timeoutMs: 60000 });
  const job = 'j' + randomHex(6);
  const q = win ? (s) => `"${s}"` : (s) => `'${s.replace(/'/g, "'\\''")}'`;
  await run(`${q(at.py)} ${q(tmp)} --from-config --install-over ${b64FromBytes(new TextEncoder().encode(JSON.stringify({ ...spec, job })))}`, job, 0);
  const words = (out) => out.split('\n').flatMap((l) => (l.startsWith('{') ? [JSON.parse(l)] : []));
  for (let i = 0, over = 0; i < 40; i++) {
    const r = await pcCall(pc, '/job', { job, wait: 1 }).catch(() => null);
    if (!r) break; // it is being stopped already
    const w = words(r.stdout || '');
    const no = w.find((x) => x.refused);
    if (no) return { no: no.refused };
    if (w.some((x) => x.started)) break;
    // ended without a word: on Windows the command is over at once, while the program without a window that it started goes on
    if (!r.running && !(await wait(1000)) && ++over > 15) {
      const says = String(r.stderr || r.stdout || '').trim().split('\n').pop();
      if (says) return { no: `The new pc-files.py does not run there: ${says.slice(0, 200)}` };
      break; // not a word: it may only be slow to start, and go through after “not updated” was said (decision 765). The next half minute shows it
    }
  }
  // the version before knows nothing of the update when it is back: why is in what the new one wrote
  const file = at.script.replace(/pc-files\.py$/, '') + `jobs/${job}.out`;
  const said = async () => {
    const r = await pcCall(pc, '/read', { path: file, offset: 0, length: 20000 });
    const w = words(new TextDecoder().decode(bytesFromB64(r.data))).find((x) => x.back || x.refused);
    return w ? w.back || w.refused : later;
  };
  return { said };
}
