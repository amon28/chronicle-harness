import { describe, it, expect } from 'vitest';
import { parseVersion, cmpVersion, newest, versionStatus, npmVersions, gradleDeps, gradleVars, shellVar, hfPins, hfStatus, render } from '../../scripts/upstream.mjs';
import * as od from '../../src/ondevice.js';

// decision 327: the list of what the app is built from, and what is newer upstream
describe('versions', () => {
  it('reads the version styles in use', () => {
    expect(parseVersion('v3.0.0-alpha.8')).toEqual({ nums: [3, 0, 0], pre: 'alpha.8' });
    expect(parseVersion('b12942')).toEqual({ nums: [12942], pre: '' });
    expect(parseVersion('1.8.0-alpha01').pre).toBe('alpha01');
    expect(parseVersion('2.51.0.260929').nums).toEqual([2, 51, 0, 260929]);
    expect(parseVersion('v2026.05.29').nums).toEqual([2026, 5, 29]);
    expect(parseVersion('latest')).toBeNull();
  });
  it('orders like semver: a release after its pre-releases, numbers as numbers', () => {
    const list = ['1.10.0', '1.2.0', '1.10.0-rc.1', '1.10.0-alpha.2', '1.10.0-alpha.10', '1.9.9'];
    expect([...list].sort(cmpVersion)).toEqual(['1.2.0', '1.9.9', '1.10.0-alpha.2', '1.10.0-alpha.10', '1.10.0-rc.1', '1.10.0']);
    expect(cmpVersion('b12973', 'b12942')).toBeGreaterThan(0);
    expect(cmpVersion('1.0', '1.0.0')).toBe(0);
  });
  it('skips pre-releases unless the pin is one', () => {
    expect(newest(['1.7.1', '1.8.0-alpha01', '1.7.2'], '1.7.1')).toBe('1.7.2');
    expect(newest(['v3.0.0-alpha.7', 'v3.0.0-alpha.8', 'v3.0.0-alpha.9'], 'v3.0.0-alpha.8')).toBe('v3.0.0-alpha.9');
    expect(newest(['junk', 'nightly'], '1.0.0')).toBe('');
  });
  it('says up to date, or how far behind', () => {
    expect(versionStatus('0.19.1', ['0.19.0', '0.19.1'])).toMatchObject({ status: 'current', latest: '0.19.1' });
    expect(versionStatus('0.19.1', ['0.19.1', '0.20.0', '0.20.1'])).toMatchObject({ status: 'newer', latest: '0.20.1', note: '2 newer' });
    expect(versionStatus('1.0.0', ['1.0.0', '1.1.0'])).toMatchObject({ status: 'newer', note: '' });
    expect(versionStatus('1.0.0', [])).toMatchObject({ status: 'error' });
    // a pin the parser missed is an error, never "newer"
    expect(versionStatus('', ['1.0.0'])).toMatchObject({ status: 'error', note: 'the pin could not be read (empty)' });
    expect(versionStatus('v3.0.0-alpha.8+build5', ['v3.0.0-alpha.8'])).toMatchObject({ status: 'current' });
  });
  it('npm: up to the version tagged latest, deprecated ones left out', () => {
    const doc = { 'dist-tags': { latest: '2.0.0' }, versions: { '1.0.0': {}, '1.5.0': { deprecated: 'broken' }, '2.0.0': {}, '9.9.9': {} } };
    expect(npmVersions(doc)).toEqual({ latest: '2.0.0', versions: ['1.0.0', '2.0.0'] });
  });
});

describe('pins read from the files that set them', () => {
  it('Gradle lines, with variables', () => {
    const vars = gradleVars("ext {\n    androidxWebkitVersion = '1.14.0'\n}");
    const deps = gradleDeps(
      `implementation "androidx.webkit:webkit:$androidxWebkitVersion"\n    implementation "com.google.ai.edge.litertlm:litertlm-android:0.19.1"\n    implementation project(':capacitor-android')\n    classpath 'com.android.tools.build:gradle:8.13.0'\n    implementation "x:y:$unknown"`,
      vars,
    );
    expect(deps).toEqual([
      { group: 'androidx.webkit', artifact: 'webkit', version: '1.14.0', var: 'androidxWebkitVersion' },
      { group: 'com.google.ai.edge.litertlm', artifact: 'litertlm-android', version: '0.19.1' },
      { group: 'com.android.tools.build', artifact: 'gradle', version: '8.13.0' },
    ]);
  });
  it('shell variables', () => {
    expect(shellVar('set -e\nTAG=v3.0.0-alpha.8\nVER="2.51"\n', 'TAG')).toBe('v3.0.0-alpha.8');
    expect(shellVar('VER="2.51"\n', 'VER')).toBe('2.51');
    expect(shellVar('X_TAG=1\n', 'TAG')).toBe('');
  });
  it('the real files still have the pins the check reads', async () => {
    const { readFileSync } = await import('node:fs');
    expect(shellVar(readFileSync('scripts/fetch-sd.sh', 'utf8'), 'TAG')).toMatch(/^v\d/);
    expect(shellVar(readFileSync('scripts/fetch-llama.sh', 'utf8'), 'TAG')).toMatch(/^b\d+$/);
    expect(shellVar(readFileSync('scripts/fetch-qnn.sh', 'utf8'), 'VER')).toMatch(/^\d+\.\d+/);
    const deps = gradleDeps(readFileSync('android/app/build.gradle', 'utf8'), gradleVars(readFileSync('android/variables.gradle', 'utf8')));
    expect(deps.find((d) => d.artifact === 'litertlm-android')?.version).toMatch(/^\d/);
    expect(deps.every((d) => d.version && !d.version.includes('$'))).toBe(true);
  });
});

describe('Hugging Face', () => {
  it('collects every pinned file of the catalogue, a shared file for each model using it', () => {
    const tok = { repo: 'Qwen/Qwen3-4B', commit: 'a'.repeat(40), path: 'tokenizer.json', sha256: 's1' };
    const groups = hfPins([
      [{ name: 'Klein', files: [tok, { repo: 'r/x', commit: 'b'.repeat(40), path: 'dit.bin' }] }, { name: 'Other', files: [tok] }],
      [null, { name: 'Text', repo: 'r/x', commit: 'b'.repeat(40), path: 'm.litertlm', sha256: 's2' }, { repo: 'r/y', commit: 'main', path: 'p' }],
    ]);
    expect(groups.map((g) => [g.repo, g.files.length, g.users])).toEqual([
      ['Qwen/Qwen3-4B', 1, ['Klein', 'Other']],
      ['r/x', 2, ['Klein', 'Text']],
    ]);
  });
  it('finds the whole real catalogue, the 8 Elite NPU builds and upscalers included', () => {
    const phone = { soc: 'SM8750', abi: 'arm64-v8a' };
    const groups = hfPins([od.TEXT_MODELS, od.GGUF_MODELS, od.IMAGE_MODELS, od.IMAGE_MODELS.map((m) => od.npuBuild(m, phone)), od.UPSCALERS.map((u) => od.upscalerBuild(u, phone))]);
    const repos = groups.map((g) => g.repo);
    for (const r of ['xororz/sd-mnn', 'xororz/sd-qnn', 'xororz/sdxl-qnn', 'xororz/anima-qnn', 'xororz/upscaler', 'sebekblessing/anima-qnn-8elite']) expect(repos).toContain(r);
    expect(groups.every((g) => g.files.length && g.users.length)).toBe(true);
    const files = groups.reduce((n, g) => n + g.files.length, 0);
    expect(files).toBeGreaterThan(40);
  });
  const files = [{ path: 'a.zip' }, { path: 'b.zip' }];
  const base = { commit: 'c1', files, pinned: { 'a.zip': 'o1', 'b.zip': 'o2' }, before: ['a.zip', 'b.zip', 'README.md'] };
  it('up to date when main is still the pin', () => {
    expect(hfStatus({ ...base, head: 'c1', now: {}, after: [] }).status).toBe('current');
  });
  it('a file the pin does not have is an error, not "up to date"', () => {
    const s = hfStatus({ ...base, head: 'c2', pinned: { 'a.zip': 'o1' }, now: { 'a.zip': 'o1', 'b.zip': 'o2' }, after: base.before });
    expect(s).toMatchObject({ status: 'error', unread: ['b.zip'] });
  });
  it('a file list cut short: new files are not guessed', () => {
    const s = hfStatus({ ...base, head: 'c2', now: { 'a.zip': 'o1', 'b.zip': 'o2' }, before: null, after: ['a.zip', 'b.zip', 'c.zip'] });
    expect(s).toMatchObject({ status: 'current', added: [] });
  });
  it('a pinned file changed or gone on main', () => {
    const s = hfStatus({ ...base, head: 'c2', now: { 'a.zip': 'o1x' }, after: ['a.zip'] });
    expect(s).toMatchObject({ status: 'changed', changed: ['a.zip'], gone: ['b.zip'] });
  });
  it('new model files, not new READMEs or pictures', () => {
    const s = hfStatus({ ...base, head: 'c2', now: { 'a.zip': 'o1', 'b.zip': 'o2' }, after: ['a.zip', 'b.zip', 'new_qnn2.28_8gen3.zip', 'q/NVFP4.gguf', 'FAQ.md', 'img/x.svg', 'leap/Q4.json'] });
    expect(s).toMatchObject({ status: 'added', added: ['new_qnn2.28_8gen3.zip', 'q/NVFP4.gguf'] });
    expect(hfStatus({ ...base, head: 'c2', now: { 'a.zip': 'o1', 'b.zip': 'o2' }, after: ['a.zip', 'b.zip', 'README.md'] }).status).toBe('current');
  });
});

describe('the list', () => {
  it('a summary, sections, what needs a look first, and | escaped', () => {
    const md = render(
      [
        { section: 'Engines', name: 'llama.cpp', url: 'https://x', what: 'GGUF', pinned: 'b1', latest: 'b2', status: 'newer', note: '', where: 'scripts/fetch-llama.sh' },
        { section: 'Engines', name: 'local-dream', what: 'a|b', pinned: 'v3', latest: 'v3', status: 'current', note: '', where: 'scripts/fetch-sd.sh' },
        { section: 'Models', name: 'r/x', what: 'X', pinned: 'c1', latest: '', status: 'error', note: '404 from huggingface.co', where: 'src/ondevice.js' },
      ],
      '2026-12-04',
    );
    expect(md).toContain('Checked 2026-12-04');
    expect(md).toContain('**1** newer version · **1** could not check · **1** up to date');
    expect(md.indexOf('llama.cpp')).toBeLessThan(md.indexOf('local-dream'));
    expect(md).toContain('[llama.cpp](https://x)');
    expect(md).toContain('a\\|b');
    expect(md).toContain('## Models');
    expect(md).toContain('could not check – 404 from huggingface.co');
  });
});
