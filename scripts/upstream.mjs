#!/usr/bin/env node
// What the app is built from and downloads, and whether any of it has a newer version (decision 327).
//
//   node scripts/upstream.mjs           prints the list, with what is newer
//   node scripts/upstream.mjs --write   also writes it to docs/UPSTREAM.md
//
// Every pin is read from the file that sets it (the fetch scripts, the Gradle files, package-lock.json, the model
// catalogue in src/ondevice.js), so the list cannot drift from what is really used. Nothing is changed: an update is
// taken by hand, with its checks (a new hash, the gate, a phone test). GitHub is asked with `git ls-remote` (no API
// key, no rate limit); Hugging Face, npm, Google Maven, Maven Central, Node and Termux with their public indexes.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

// ---------- pure helpers (tests/unit/upstream.test.js) ----------

/** "v1.2.3-alpha.8", "b12942", "1.8.0-alpha01", "2.51.0.260929" → numbers and a pre-release part. */
export function parseVersion(v) {
  const m = String(v).trim().replace(/\+.*$/, '').replace(/^[vb]/i, '').match(/^(\d+(?:\.\d+)*)(?:[-+.]?([0-9A-Za-z][0-9A-Za-z.-]*))?$/);
  if (!m) return null;
  return { nums: m[1].split('.').map(Number), pre: m[2] || '' };
}
export const isPre = (v) => !!parseVersion(v)?.pre;

/** <0, 0, >0 like a sort comparator; a release is newer than its own pre-releases; unparseable sorts first. */
export function cmpVersion(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  const p = x.pre.split('.');
  const q = y.pre.split('.');
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === undefined) return -1;
    if (q[i] === undefined) return 1;
    const n = /^\d+$/.test(p[i]) && /^\d+$/.test(q[i]) ? Number(p[i]) - Number(q[i]) : p[i].localeCompare(q[i], 'en', { numeric: true });
    if (n) return n;
  }
  return 0;
}

/** The newest of the versions; pre-releases count only when the pinned one is one (a pinned alpha wants the next alpha). */
export function newest(versions, pinned = '') {
  const pre = isPre(pinned);
  const ok = versions.filter((v) => parseVersion(v) && (pre || !isPre(v)));
  return ok.sort(cmpVersion).at(-1) || '';
}

/** How many of the versions are newer than the pinned one (same pre-release rule as newest). */
export const newerCount = (versions, pinned) => versions.filter((v) => parseVersion(v) && (isPre(pinned) || !isPre(v)) && cmpVersion(v, pinned) > 0).length;

/** One release-style row: up to date, or the newest and how far behind. */
export function versionStatus(pinned, versions) {
  if (!parseVersion(pinned)) return { status: 'error', latest: '', note: `the pin could not be read (${pinned || 'empty'})` };
  const top = newest(versions, pinned);
  if (!top) return { status: 'error', latest: '', note: 'no versions found' };
  if (cmpVersion(top, pinned) <= 0) return { status: 'current', latest: top, note: '' };
  const n = newerCount(versions, pinned);
  return { status: 'newer', latest: top, note: n > 1 ? `${n} newer` : '' };
}

/** The version a Gradle dependency line asks for, with $vars from variables.gradle. */
export function gradleDeps(text, vars = {}) {
  const out = [];
  for (const m of text.matchAll(/(?:implementation|classpath)\s*\(?\s*["']([\w.-]+):([\w.-]+):([^"']+)["']/g)) {
    const k = m[3].match(/^\$\{?(\w+)\}?$/)?.[1];
    const v = k ? vars[k] || '' : m[3];
    if (v) out.push({ group: m[1], artifact: m[2], version: v, ...(k ? { var: k } : {}) });
  }
  return out;
}
export const gradleVars = (text) => Object.fromEntries([...text.matchAll(/(\w+)\s*=\s*'([^']+)'/g)].map((m) => [m[1], m[2]]));

/** A shell variable set in a script: VAR=value. */
export const shellVar = (text, name) => text.match(new RegExp(`^${name}=["']?([^"'\\s]+)`, 'm'))?.[1] || '';

/** Every file the catalogue pins (anything with repo, a 40-hex commit and a path), grouped by repo and commit. */
export function hfPins(lists) {
  const groups = new Map();
  const up = new Set(); // the objects above this one: a shared file is counted for every model that uses it
  const walk = (o, owner) => {
    if (!o || typeof o !== 'object' || up.has(o)) return;
    if (Array.isArray(o)) return o.forEach((x) => walk(x, owner));
    up.add(o);
    const name = o.name || owner;
    if (typeof o.repo === 'string' && /^[0-9a-f]{40}$/.test(o.commit || '') && typeof o.path === 'string') {
      const k = `${o.repo}@${o.commit}`;
      if (!groups.has(k)) groups.set(k, { repo: o.repo, commit: o.commit, files: new Map(), users: new Set() });
      const g = groups.get(k);
      g.files.set(o.path, o.sha256 || '');
      if (name) g.users.add(String(name).replace(/ \(NPU\)$/, ''));
    }
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v, name);
    up.delete(o);
  };
  walk(lists);
  return [...groups.values()].map((g) => ({ ...g, files: [...g.files].map(([path, sha256]) => ({ path, sha256 })), users: [...g.users] }));
}

/** Files that are models or parts of one (a new README, picture or config is not news). */
const MODEL_FILE = /\.(gguf|zip|bin|litertlm|task|tflite|safetensors|mnn|onnx|onnx_data|raw|pte)$/i;

/**
 * A Hugging Face repo against its pin. head: the main branch's commit; pinned/now: path → git oid at the pin and on
 * main (null on main: the file is gone there); before/after: every file path at the pin and on main.
 */
export function hfStatus({ commit, head, files, pinned, now, before, after }) {
  if (head === commit) return { status: 'current', changed: [], gone: [], added: [], unread: [] };
  const unread = files.filter((f) => !pinned[f.path]).map((f) => f.path); // not even at the pin: the catalogue or the answer is wrong
  const changed = files.filter((f) => now[f.path] && pinned[f.path] && now[f.path] !== pinned[f.path]).map((f) => f.path);
  const gone = files.filter((f) => !now[f.path]).map((f) => f.path);
  const had = new Set(before);
  const added = before && after ? after.filter((p) => !had.has(p) && MODEL_FILE.test(p)) : [];
  const status = unread.length ? 'error' : changed.length || gone.length ? 'changed' : added.length ? 'added' : 'current';
  return { status, changed, gone, added, unread };
}

const LABEL = { current: 'up to date', newer: 'newer version', changed: 'files changed', added: 'new files', unpinned: 'takes the newest', manual: 'check by hand', error: 'could not check' };
const ORDER = ['changed', 'newer', 'added', 'error', 'manual', 'unpinned', 'current'];
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The Markdown list: a summary, then one table a section. */
export function render(rows, when) {
  const count = (s) => rows.filter((r) => r.status === s).length;
  const lines = [
    '# What Chronicle is built from, and what is newer',
    '',
    `Checked ${when} by \`node scripts/upstream.mjs --write\` (decision 327). Each pin is read from the file in the last`,
    'column. A newer version is not taken by itself: it needs its own hash, the gate and a phone test.',
    '',
    ORDER.filter(count).map((s) => `**${count(s)}** ${LABEL[s]}`).join(' · '),
    '',
  ];
  const sections = [...new Set(rows.map((r) => r.section))];
  for (const sec of sections) {
    lines.push(`## ${sec}`, '', '| What | Used for | Pinned | Newest | Status | Pinned in |', '|---|---|---|---|---|---|');
    const list = rows.filter((r) => r.section === sec).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
    for (const r of list) {
      const name = r.url ? `[${cell(r.name)}](${r.url})` : cell(r.name);
      const st = `${LABEL[r.status] || r.status}${r.note ? ` – ${cell(r.note)}` : ''}`;
      lines.push(`| ${name} | ${cell(r.what)} | ${cell(r.pinned)} | ${cell(r.latest)} | ${st} | ${cell(r.where)} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ---------- the network ----------

const UA = 'chronicle-upstream-check';
async function get(url, opts = {}) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { ...opts, headers: { 'user-agent': UA, ...(opts.headers || {}) }, signal: AbortSignal.timeout(45000) });
      if ((r.status >= 500 || r.status === 429) && i < 2) {
        await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
        continue;
      }
      if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
      return r;
    } catch (e) {
      if (i >= 2 || /^\d{3} /.test(e.message)) throw e;
    }
  }
}
const json = async (url, opts) => (await get(url, opts)).json();

/** Runs fn over items, n at a time. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

const gitTags = (repo) => {
  const out = execFileSync('git', ['ls-remote', '--tags', '--refs', `https://github.com/${repo}.git`], { encoding: 'utf8', timeout: 120000 });
  return out.split('\n').map((l) => l.split('refs/tags/')[1]).filter(Boolean);
};

async function hfRow(g) {
  const base = `https://huggingface.co/api/models/${g.repo}`;
  const row = { section: 'Models (Hugging Face)', name: g.repo, url: `https://huggingface.co/${g.repo}`, what: g.users.slice(0, 4).join(', ') + (g.users.length > 4 ? ` +${g.users.length - 4}` : ''), pinned: g.commit.slice(0, 7), where: 'src/ondevice.js' };
  try {
    const info = await json(base);
    const head = info.sha;
    const date = info.lastModified ? ` (${info.lastModified.slice(0, 10)})` : '';
    // gated or private without a new commit: the API still answers, but the phone's downloads (no sign-in) fail
    if (info.gated || info.private || info.disabled) return { ...row, status: 'error', latest: head.slice(0, 7) + date, note: `now ${info.disabled ? 'disabled' : info.private ? 'private' : 'gated'}: the downloads need a sign-in and will fail` };
    if (head === g.commit) return { ...row, status: 'current', latest: head.slice(0, 7) + date, note: '' };
    const paths = g.files.map((f) => f.path);
    const oids = async (rev) => {
      const list = await json(`${base}/paths-info/${rev}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths }) });
      return Object.fromEntries(list.map((x) => [x.path, x.oid]));
    };
    const tree = async (rev) => {
      const all = [];
      let url = `${base}/tree/${rev}?recursive=true`;
      for (let i = 0; url && i < 50; i++) {
        const r = await get(url);
        all.push(...(await r.json()).filter((x) => x.type === 'file').map((x) => x.path));
        url = r.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1];
      }
      return url ? null : all; // cut short: new files are not compared rather than guessed
    };
    const [pinned, now, before, after] = await Promise.all([oids(g.commit), oids(head), tree(g.commit), tree(head)]);
    const s = hfStatus({ commit: g.commit, head, files: g.files, pinned, now, before, after });
    const few = (l) => l.slice(0, 6).join(', ') + (l.length > 6 ? ` +${l.length - 6}` : '');
    const note = [s.unread.length && `not found at the pin: ${few(s.unread)}`, !before || !after ? 'too many files to look for new ones' : '', s.changed.length && `changed: ${few(s.changed)}`, s.gone.length && `gone from main: ${few(s.gone)}`, s.added.length && `new: ${few(s.added)}`].filter(Boolean).join('; ') || (s.status === 'current' ? 'only other files changed' : '');
    return { ...row, status: s.status, latest: head.slice(0, 7) + date, note };
  } catch (e) {
    return { ...row, status: 'error', latest: '', note: /^(401|404) /.test(e.message) ? 'the repo is gone or private: its downloads will fail' : e.message };
  }
}

/** npm: the versions up to the one tagged latest (what npm install takes), deprecated ones left out; and that one. */
export function npmVersions(doc) {
  const latest = doc['dist-tags']?.latest || '';
  const ok = Object.entries(doc.versions || {}).filter(([v, d]) => !d?.deprecated && (!latest || cmpVersion(v, latest) <= 0)).map(([v]) => v);
  return { latest, versions: ok };
}
const npmDoc = async (name) => npmVersions(await json(`https://registry.npmjs.org/${name.replace('/', '%2f')}`));

async function mavenVersions(group, artifact) {
  const path = `${group.replace(/\./g, '/')}/${artifact}/maven-metadata.xml`;
  const google = /^(androidx|com\.android|com\.google\.(android|ai|gms|firebase|mlkit))(\.|$)/.test(group);
  const url = google ? `https://dl.google.com/android/maven2/${path}` : `https://repo1.maven.org/maven2/${path}`;
  const xml = await (await get(url)).text();
  return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
}

async function safe(row, fn) {
  try {
    return { ...row, ...(await fn()) };
  } catch (e) {
    return { ...row, status: 'error', latest: '', note: e.message.split('\n')[0] };
  }
}

async function check() {
  const jobs = [];
  const release = (row, versionsOf) => jobs.push(() => safe(row, async () => versionStatus(row.pinned, await versionsOf())));

  // engines and native code
  const sd = read('scripts/fetch-sd.sh');
  release({ section: 'Engines and native code', name: 'local-dream', url: 'https://github.com/xororz/local-dream/releases', what: 'image engine, DiT engine, QNN runtime, upscalers', pinned: shellVar(sd, 'TAG'), where: 'scripts/fetch-sd.sh' }, () => gitTags('xororz/local-dream'));
  const neu = shellVar(read('scripts/fetch-neutts.sh'), 'COMMIT').slice(0, 10); // pinned by commit, so compared as one
  jobs.push(() =>
    safe({ section: 'Engines and native code', name: 'NeuTTS runtime', url: 'https://github.com/neuphonic/neutts/commits/main', what: 'the on-device voice', pinned: neu, where: 'scripts/fetch-neutts.sh' }, async () => {
      const latest = execFileSync('git', ['ls-remote', 'https://github.com/neuphonic/neutts.git', 'HEAD'], { encoding: 'utf8', timeout: 120000 }).slice(0, 10);
      return { status: latest === neu ? 'current' : 'newer', latest, note: '' };
    }),
  );
  const ll = read('scripts/fetch-llama.sh');
  release({ section: 'Engines and native code', name: 'llama.cpp', url: 'https://github.com/ggml-org/llama.cpp/releases', what: 'GGUF text engine (CPU, Adreno OpenCL)', pinned: shellVar(ll, 'TAG'), where: 'scripts/fetch-llama.sh' }, async () => gitTags('ggml-org/llama.cpp').filter((t) => /^b\d+$/.test(t)));
  for (const m of ll.matchAll(/^fetch_cl (\S+) (\S+) /gm)) {
    release({ section: 'Engines and native code', name: `Khronos ${m[1]}`, url: `https://github.com/KhronosGroup/${m[1]}/tags`, what: 'OpenCL for llama.cpp on the Adreno GPU', pinned: m[2], where: 'scripts/fetch-llama.sh' }, async () => gitTags(`KhronosGroup/${m[1]}`).filter((t) => /^v\d{4}\.\d\d\.\d\d$/.test(t)));
  }
  const qnn = read('scripts/fetch-qnn.sh');
  jobs.push(async () => ({ section: 'Engines and native code', name: 'Qualcomm AI Runtime (QNN headers)', url: 'https://softwarecenter.qualcomm.com/catalog/item/Qualcomm_AI_Runtime_Community', what: 'building the Anima Turbo engine', pinned: shellVar(qnn, 'VER'), latest: '', status: 'manual', note: 'Qualcomm has no public version list; it must match the runtime local-dream ships', where: 'scripts/fetch-qnn.sh' }));
  const prootTag = read('scripts/fetch-proot.sh').match(/^TAG=v(.+)$/m)?.[1] || '?';
  jobs.push(() => safe({ section: 'Engines and native code', name: 'proot, libtalloc, libandroid-shmem (Termux)', url: 'https://github.com/termux/termux-packages', what: 'the Linux shell (Claude Code, Python)', pinned: `${prootTag} / 2.6.0 / 0.7`, where: 'scripts/fetch-proot.sh' }, async () => {
    const idx = await (await get('https://packages.termux.dev/apt/termux-main/dists/stable/main/binary-aarch64/Packages')).text();
    const ver = (p) => idx.match(new RegExp(`^Package: ${p}\\n(?:.+\\n)*?Version: (.+)$`, 'm'))?.[1] || '?';
    const latest = ['proot', 'libtalloc', 'libandroid-shmem'].map(ver).join(' / ');
    return { status: latest === `${prootTag} / 2.6.0 / 0.7` ? 'current' : 'newer', latest, note: 'with a patch (scripts/proot): if the newer one has upstream f19f447, take that part out' };
  }));

  // Android libraries
  const vars = gradleVars(read('android/variables.gradle'));
  const opt = (p) => {
    try {
      return read(p);
    } catch {
      return ''; // node_modules not installed: Capacitor's own module is left out
    }
  };
  // the app, the root build, and Capacitor's own modules (their androidx versions come from variables.gradle too)
  const files = ['android/app/build.gradle', 'android/build.gradle', 'node_modules/@capacitor/android/capacitor/build.gradle'];
  const byName = new Map();
  for (const f of files) for (const d of gradleDeps(opt(f), vars)) if ((f.startsWith('android/app') || f === 'android/build.gradle' || d.var) && !byName.has(`${d.group}:${d.artifact}`)) byName.set(`${d.group}:${d.artifact}`, { ...d, where: d.var ? 'android/variables.gradle' : f });
  const deps = [...byName.values()];
  for (const d of deps) {
    const lite = d.artifact === 'litertlm-android';
    release({ section: lite ? 'Engines and native code' : 'Android libraries', name: `${d.group}:${d.artifact}`, url: lite ? 'https://github.com/google-ai-edge/LiteRT-LM/releases' : '', what: lite ? 'LiteRT-LM text engine' : 'Android build / app library', pinned: d.version, where: d.where }, () => mavenVersions(d.group, d.artifact));
  }

  const app = read('android/app/build.gradle');
  const ndk = app.match(/ndkVersion\s*=?\s*["']([^"']+)["']/)?.[1] || '';
  const cmake = app.match(/cmake\s*\{[^}]*?version\s*=?\s*["']([^"']+)["']/)?.[1] || '';
  let sdk = null;
  const sdkPackages = async (kind) => {
    sdk ||= get('https://dl.google.com/android/repository/repository2-3.xml').then((r) => r.text());
    const xml = await sdk; // stable channel only (channel-0)
    return [...xml.matchAll(/<remotePackage path="(\w+);([^"]+)"[^>]*>([\s\S]*?)<\/remotePackage>/g)].filter((m) => m[1] === kind && /channel-0/.test(m[3])).map((m) => m[2]);
  };
  release({ section: 'Android libraries', name: 'Android NDK', url: 'https://developer.android.com/ndk/downloads', what: 'builds llama.cpp and the Anima Turbo engine', pinned: ndk, where: 'android/app/build.gradle' }, () => sdkPackages('ndk'));
  release({ section: 'Android libraries', name: 'CMake (Android SDK)', url: 'https://developer.android.com/studio/projects/install-ndk', what: 'the native build', pinned: cmake, where: 'android/app/build.gradle' }, () => sdkPackages('cmake'));
  const wrapper = read('android/gradle/wrapper/gradle-wrapper.properties').match(/gradle-([\d.]+)-(?:all|bin)\.zip/)?.[1] || '';
  release({ section: 'Android libraries', name: 'Gradle', url: 'https://gradle.org/releases/', what: 'the Android build', pinned: wrapper, where: 'android/gradle/wrapper/gradle-wrapper.properties' }, async () => [(await json('https://services.gradle.org/versions/current')).version]);

  // npm: the app's own packages (as the lockfile has them), and what the phone installs at run time
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
    const dev = !pkg.dependencies?.[name];
    const pinned = lock.packages?.[`node_modules/${name}`]?.version || range.replace(/^[\^~]/, '');
    release({ section: dev ? 'npm (build and tests)' : 'npm (in the app)', name, url: `https://www.npmjs.com/package/${name}`, what: `package.json: ${range}`, pinned, where: 'package-lock.json' }, async () => (await npmDoc(name)).versions);
  }
  const embed = read('src/embed.worker.js');
  const tjs = embed.match(/@huggingface\/transformers@([\d.]+)/)?.[1];
  if (tjs) release({ section: 'npm (in the app)', name: '@huggingface/transformers (CDN)', url: 'https://www.npmjs.com/package/@huggingface/transformers', what: 'semantic search embeddings', pinned: tjs, where: 'src/embed.worker.js' }, async () => (await npmDoc('@huggingface/transformers')).versions);
  const pyo = read('src/sandbox.js').match(/pyodide\/v([\d.]+)\//)?.[1];
  if (pyo) release({ section: 'npm (in the app)', name: 'Pyodide (CDN)', url: 'https://github.com/pyodide/pyodide/releases', what: 'the Python sandbox', pinned: pyo, where: 'src/sandbox.js' }, async () => (await npmDoc('pyodide')).versions);
  const debTag = read('src/shell.js').match(/const TAG = '([^']+)'/)?.[1] || '';
  jobs.push(() => safe({ section: 'Installed on the phone at run time', name: 'Debian (Linux shell)', url: 'https://hub.docker.com/_/debian', what: 'the Linux the shell runs', pinned: `${debTag} (newest image)`, where: 'src/shell.js' }, async () => {
    const rel = await (await get('https://deb.debian.org/debian/dists/stable/Release')).text();
    const code = rel.match(/^Codename: (\S+)/m)?.[1] || '?';
    const ver = rel.match(/^Version: (\S+)/m)?.[1] || '?';
    const later = !debTag.startsWith(code);
    return { status: later ? 'newer' : 'unpinned', latest: `Debian ${ver} (${code})`, note: later ? `a newer stable release: change the image tag` : 'the shell downloads the newest image' };
  }));
  const cc = read('src/claudecode.js');
  for (const [k, what] of [['CLI_PKG', 'Claude Code on the phone'], ['ACP_PKG', 'its ACP adapter']]) {
    const name = cc.match(new RegExp(`export const ${k} = '([^']+)'`))?.[1];
    if (name) jobs.push(() => safe({ section: 'Installed on the phone at run time', name, url: `https://www.npmjs.com/package/${name}`, what, pinned: 'not pinned', where: 'src/claudecode.js' }, async () => ({ status: 'unpinned', latest: (await npmDoc(name)).latest, note: 'installed or updated from the app' })));
  }
  const nodeLine = cc.match(/latest-v(\d+)\.x/)?.[1];
  if (nodeLine) jobs.push(() => safe({ section: 'Installed on the phone at run time', name: 'Node.js', url: 'https://nodejs.org/en/about/previous-releases', what: 'runs Claude Code in the Linux shell', pinned: `${nodeLine}.x (newest)`, where: 'src/claudecode.js' }, async () => {
    const idx = await json('https://nodejs.org/dist/index.json');
    const lts = idx.filter((r) => r.lts);
    const mine = lts.find((r) => r.version.startsWith(`v${nodeLine}.`));
    const top = lts[0];
    const later = Number(top.version.slice(1).split('.')[0]) > Number(nodeLine);
    return { status: later ? 'newer' : 'unpinned', latest: `${mine?.version || '?'} (newest LTS ${top.version})`, note: later ? `a newer LTS line (${top.lts}): change latest-v${nodeLine}.x` : '' };
  }));
  const em = embed.match(/const MODEL = '([^']+)'/)?.[1];
  if (em) jobs.push(() => safe({ section: 'Models (Hugging Face)', name: em, url: `https://huggingface.co/${em}`, what: 'semantic search embeddings', pinned: 'not pinned', where: 'src/embed.worker.js' }, async () => {
    const info = await json(`https://huggingface.co/api/models/${em}`);
    return { status: 'unpinned', latest: `${info.sha.slice(0, 7)} (${(info.lastModified || '').slice(0, 10)})`, note: 'downloaded on first use' };
  }));

  // the model catalogue
  const od = await import(pathToFileURL(join(ROOT, 'src/ondevice.js')).href);
  const phone = { soc: 'SM8750', abi: 'arm64-v8a' }; // the builds the 8 Elite takes (the only NPU runtime the app ships)
  const lists = [od.TEXT_MODELS, od.GGUF_MODELS, od.IMAGE_MODELS, od.IMAGE_MODELS.map((m) => od.npuBuild(m, phone)), od.UPSCALERS.map((u) => od.upscalerBuild(u, phone))];
  for (const g of hfPins(lists)) jobs.push(() => hfRow(g));

  return pool(jobs, 6, (j) => j());
}

async function main() {
  // Node's fetch takes a proxy only when asked at start (HTTPS_PROXY behind a proxy, as in CI or a sandbox)
  if ((process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY) {
    const r = spawnSync(process.execPath, ['--no-warnings', ...process.argv.slice(1)], { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } });
    process.exit(r.status ?? 1);
  }
  const rows = await check();
  const md = render(rows, new Date().toISOString().slice(0, 10));
  console.log(md);
  if (process.argv.includes('--write')) {
    const bad = rows.filter((r) => r.status === 'error').length;
    if (bad > rows.length / 4) {
      console.error(`not written: ${bad} of ${rows.length} could not be checked (offline?)`);
      process.exit(1);
    }
    writeFileSync(join(ROOT, 'docs/UPSTREAM.md'), md);
    console.error('written: docs/UPSTREAM.md');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
