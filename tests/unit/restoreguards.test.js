// While a restore or a merge runs, nothing else reads or replaces a backup; and no restore begins during an export. The
// buttons' own source is run, with what it needs handed in.
import { it, expect } from 'vitest';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../../src/app/' + p, import.meta.url), 'utf8');
const src = read('settings.js');
const cut = (from, to) => {
  const at = src.indexOf(from);
  expect(at).toBeGreaterThan(-1);
  return src.slice(at, src.indexOf(to, at));
};
function page(hooks = {}) {
  const els = {};
  const did = [];
  const env = { state: { convs: [] }, fitsHere: async () => true, hooks, did, $: (q) => (els[q] ||= { disabled: false, click: () => did.push('pick ' + q) }), toast: (t) => did.push(t), readSettingsForm: () => did.push('export'), exportSaid: 0, paintBackupLine: () => {}, confirm: () => (did.push('asked'), false), canPickToCache: () => true, pickFileToCache: async () => void did.push('pick'), fmtBytes: String, tickedHistory: async () => { throw new Error('cancel'); }, moveBusy: () => {}, moveSay: () => {} };
  const code = [cut('/** A restore or a merge is running', 'async function doRestore'), cut('hooks.moveRuns =', 'const moveBusy'), cut("$('#backup-export').onclick", "\n};") + '\n};', cut("$('#move-export').onclick", "\n};") + '\n};', cut("$('#backup-import').onclick", "\n};") + '\n};'].join('\n');
  new Function(...Object.keys(env), `${code}\nrestoring = !!hooks.on;`)(...Object.values(env));
  return { els, did, hooks };
}
for (const [name, hooks] of [['a restore', { on: true }], ['a merge from the folder', { mergeRuns: () => true }]])
  for (const button of ['#backup-export', '#move-export', '#backup-import'])
    it(`${button} does nothing but say so while ${name} runs`, async () => {
      const { els, did } = page(hooks);
      await els[button].onclick();
      expect(did).toEqual(['A restore is running: wait until it is done.']);
    });
it('they work when none runs, and a backup being exported holds a restore back', async () => {
  const { els, did, hooks } = page();
  expect(hooks.moveRuns()).toBe(false);
  els['#backup-export'].disabled = true;
  expect(hooks.moveRuns()).toBe(true);
  els['#backup-export'].disabled = false;
  await els['#backup-import'].onclick();
  await els['#move-export'].onclick();
  await els['#backup-export'].onclick();
  expect(did).toEqual(['pick', 'asked', 'export']);
});
