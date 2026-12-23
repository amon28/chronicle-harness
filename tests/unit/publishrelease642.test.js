// Decision 642: every build makes the "latest" release new. The script runs with a stand-in for GitHub (gh and curl).
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const has = (c) => spawnSync('sh', ['-c', `command -v ${c}`]).status === 0;
const SHA = 'b'.repeat(40);
const GH = `#!${process.execPath}
const fs = require('fs'), cp = require('child_process');
const db = process.env.FAKE_DB, s = JSON.parse(fs.readFileSync(db, 'utf8')), a = process.argv.slice(3);
let method = '', path = '', jq = '', body = {}, silent = false, fields = false;
for (let i = 0; i < a.length; i++) {
  if (a[i] === '-X') method = a[++i];
  else if (a[i] === '--jq') jq = a[++i];
  else if (a[i] === '--silent') silent = true;
  else if (a[i] === '--input') { i++; body = JSON.parse(fs.readFileSync(0, 'utf8')); fields = true; }
  else if (a[i] === '-f' || a[i] === '-F') { const raw = a[i] === '-f', [k, ...v] = a[++i].split('='); const x = v.join('='); body[k] = !raw && /^(true|false)$/.test(x) ? x === 'true' : x; fields = true; }
  else path = a[i];
}
method ||= fields ? 'POST' : 'GET';
const rest = path.replace('repos/o/r/', '').split('?')[0];
s.log.push(method + ' ' + rest);
const end = (code, out) => { fs.writeFileSync(db, JSON.stringify(s)); if (code) { console.error('gh: HTTP ' + code); process.exit(1); } if (out !== undefined && !silent) process.stdout.write(jq ? cp.execFileSync('jq', ['-r', jq], { input: JSON.stringify(out) }) : JSON.stringify(out)); process.exit(0); };
const f = (s.fail || []).find((x) => x.times > 0 && x.on === method + ' ' + rest.replace(/\\d+/, 'N') && (!x.body || x.body in body));
if (f) { f.times--; end(502); }
const m = /^releases\\/(\\d+)$/.exec(rest), r = m && s.releases.find((x) => x.id === +m[1]);
if (rest === 'releases' && method === 'GET') end(0, s.releases);
if (rest === 'releases' && method === 'POST') { const n = { id: ++s.next, assets: [], published_at: null, ...body }; s.releases.push(n); end(0, n); }
if (rest === 'releases/tags/latest') { const x = s.releases.find((x) => x.tag_name === 'latest' && !x.draft); x ? end(0, x) : end(404); }
if (m && !r) end(404);
if (m && method === 'GET') end(0, r);
if (m && method === 'DELETE') { s.releases = s.releases.filter((x) => x !== r); end(0); }
if (m && method === 'PATCH') { if (body.tag_name && s.releases.some((x) => x !== r && !x.draft && x.tag_name === body.tag_name)) end(422); Object.assign(r, body); if (!r.draft) { r.published_at ||= 'now'; s.tags[r.tag_name] ||= 'default branch'; } end(0, r); }
if (rest === 'git/refs/tags/latest' && method === 'PATCH') { if (!s.tags.latest) end(422); s.tags.latest = body.sha; end(0, {}); }
if (rest === 'git/refs' && method === 'POST') { s.tags[body.ref.replace('refs/tags/', '')] = body.sha; end(0, {}); }
end(400);
`;
const CURL = `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), s = JSON.parse(fs.readFileSync(process.env.FAKE_DB, 'utf8'));
s.log.push('UPLOAD'); const id = +/releases\\/(\\d+)\\/assets\\?name=chronicle\\.apk$/.exec(a.at(-1))[1];
const size = fs.statSync(a[a.indexOf('--data-binary') + 1].slice(1)).size;
if (s.upload !== 'fails') s.releases.find((x) => x.id === id).assets.push({ name: 'chronicle.apk', state: 'uploaded', size: s.upload === 'short' ? 1 : size });
fs.writeFileSync(process.env.FAKE_DB, JSON.stringify(s)); process.exit(s.upload === 'fails' ? 22 : 0);
`;
const dirs = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
function run(more = {}) {
  const d = mkdtempSync(join(tmpdir(), 'rel-'));
  dirs.push(d);
  for (const [n, t] of [['gh', GH], ['curl', CURL]]) {
    writeFileSync(join(d, n), t);
    chmodSync(join(d, n), 0o755);
  }
  const old = { id: 1, tag_name: 'latest', draft: false, published_at: 'Nov 22', body: 'old', assets: [] };
  const encoder = { id: 2, tag_name: 'anima-encoder-v1', draft: false, published_at: 'Dec 13', assets: [] };
  writeFileSync(join(d, 'db'), JSON.stringify({ next: 10, log: [], tags: { latest: 'a'.repeat(40), 'anima-encoder-v1': 'x' }, releases: [old, encoder], ...more }));
  writeFileSync(join(d, 'app.apk'), 'an apk');
  const notes = 'Build #7 from x (run 1).\n\nChanges:\nA "quoted" $(touch nope) `line`\n';
  const r = spawnSync('bash', [resolve('scripts/publish-release.sh'), join(d, 'app.apk')], { cwd: d, encoding: 'utf8', env: { ...process.env, PATH: `${d}:${process.env.PATH}`, FAKE_DB: join(d, 'db'), GH_TOKEN: 't', REPO: 'o/r', SHA, NOTES: notes, WAIT: '0' } });
  return { code: r.status, err: r.stderr, s: JSON.parse(readFileSync(join(d, 'db'), 'utf8')), notes, files: execFileSync('ls', [d], { encoding: 'utf8' }) };
}
const live = (s) => s.releases.filter((x) => x.tag_name === 'latest' && !x.draft);

describe.skipIf(!has('jq') || !has('bash'))('the latest release (decision 642)', () => {
  it('a new one in place of the old: new date, this commit, notes as they are; other releases stay', () => {
    const { code, err, s, notes, files } = run();
    expect([code, err]).toEqual([0, '']);
    expect(live(s)).toHaveLength(1);
    expect(live(s)[0]).toMatchObject({ id: 11, published_at: 'now', make_latest: 'true', body: notes });
    expect(s.tags.latest).toBe(SHA);
    expect(s.releases.map((x) => x.tag_name).sort()).toEqual(['anima-encoder-v1', 'latest']);
    expect(s.log.indexOf('DELETE releases/1')).toBeGreaterThan(s.log.indexOf('UPLOAD'));
    expect(files).not.toContain('nope');
  });
  it('an upload that fails or arrives short: the old release is untouched', () => {
    for (const upload of ['fails', 'short']) {
      const { code, s } = run({ upload });
      expect(code).not.toBe(0);
      expect(live(s)).toMatchObject([{ id: 1, published_at: 'Nov 22' }]);
      expect(s.tags.latest).toBe('a'.repeat(40));
    }
  });
  it('GitHub does not answer a few times: tried again', () => {
    const { code, s } = run({ fail: [{ on: 'DELETE releases/N', times: 2 }, { on: 'PATCH releases/N', times: 4 }] });
    expect(code).toBe(0);
    expect(live(s)).toMatchObject([{ id: 11 }]);
  });
  it('after a run that broke off: its draft goes, a missing tag or release is made', () => {
    const { code, s } = run({ tags: {}, releases: [{ id: 5, tag_name: 'next-build', draft: true, assets: [] }] });
    expect(code).toBe(0);
    expect(s.releases.map((x) => [x.id, x.tag_name, x.draft])).toEqual([[11, 'latest', false]]);
    expect(s.tags.latest).toBe(SHA);
  });
});
