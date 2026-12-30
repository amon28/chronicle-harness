// What is remembered of Claude Code (cc-fast-start): a status that got no answer changes nothing, and one asked for
// before an install began does not say that the install is done. The two real UI files, on a page that is not there and
// a stand-in Linux.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ hooks: {}, state: {}, nodes: new Map(), exec: null }));
vi.mock('../../src/app/core.js', () => ({
  $: (id) => {
    if (!h.nodes.has(id)) h.nodes.set(id, { id, textContent: '', classList: { contains: () => false }, addEventListener() {}, append() {} });
    return h.nodes.get(id);
  },
  hooks: h.hooks,
  state: h.state,
  pref: (k) => (k === 'showClaudeUsage' ? false : undefined), // the picker asks for no usage
  toast: () => {},
  chatById: () => null,
  chatPersona: () => null,
  convIsRp: () => false,
  isGroup: () => false,
  el: () => ({}),
}));
vi.mock('../../src/app/extras.js', () => ({ setPref: () => {} }));
vi.mock('../../src/app/chatlist.js', () => ({ openSheet: () => {}, persist: () => {} }));
vi.mock('../../src/shell.js', async (orig) => ({
  ...(await orig()),
  canUseShell: () => true,
  shellStatus: async () => ({ available: true, installed: true }),
  runShell: (cmd) => h.exec(/^# ocm-claude (\S+)/.exec(cmd)?.[1] || '', cmd),
}));

const THERE = '@@NODE v22.11.0\n@@CLAUDE 2.1.330 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n';
const SEEN = { installed: true, auth: 'yes', claude: '2.1.330', at: 1 };
const saved = () => JSON.parse(store.get('ocm.cache.ccReady') || 'null');
const card = () => h.nodes.get('#cc-status').textContent;
let store;
let asked;
/** The commands' answers by name: a text, or a function (also async). */
async function open(answers, ready = SEEN) {
  store = new Map([['ocm.cache.ccReady', JSON.stringify(ready)], ['ocm.cache.ccModels', JSON.stringify({ at: Date.now(), models: [{ value: 'default', name: 'Default' }] })]]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.document = { hidden: false, addEventListener() {} };
  globalThis.__ocmNpmHttp = async () => { throw new Error('no network here'); };
  asked = [];
  h.exec = async (what) => {
    asked.push(what);
    const a = answers[what];
    return { output: (typeof a === 'function' ? await a() : a) ?? '', exit: 0 };
  };
  for (const k of Object.keys(h.hooks)) delete h.hooks[k];
  Object.assign(h.state, { settings: {}, runs: new Map(), current: null });
  h.nodes.clear();
  vi.resetModules();
  await import('../../src/app/ccmodels-ui.js');
  await import('../../src/app/claudecode-ui.js');
}
const press = (id) => h.nodes.get(id).onclick();

beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const k of ['localStorage', 'document', '__ocmNpmHttp', '__ocmCcLateMs']) delete globalThis[k];
});

describe('a status that got no answer', () => {
  for (const [what, status] of [['empty', ''], ['cut off before its end', '@@NODE v22.11.0\n']])
    it(`after a failed start changes nothing (${what})`, async () => {
      await open({ start: '@@FAIL start\nno port', status });
      await expect(h.hooks.claudeCodeEnsure()).rejects.toThrow('did not answer the Claude Code check');
      expect(asked).toEqual(['start', 'status']);
      expect(saved()).toEqual(SEEN);
      await expect(h.hooks.claudeCodeEnsure()).rejects.toThrow('did not answer the Claude Code check');
      expect(asked).toEqual(['start', 'status', 'start', 'status']); // still known as installed: started at once again
    });

  it('an unfinished update stays marked', async () => {
    await open({ status: '' }, { ...SEEN, unsure: true });
    await expect(h.hooks.claudeCodeEnsure()).rejects.toThrow('did not answer the Claude Code check');
    expect(saved()).toEqual({ ...SEEN, unsure: true });
  });

  it('on the card changes nothing, and the card says so', async () => {
    await open({ status: '' });
    await press('#cc-recheck');
    expect(saved()).toEqual(SEEN);
    expect(card()).toContain('Linux did not answer');
    expect(card()).not.toContain('Not installed');
  });

  it('in the model picker changes nothing', async () => {
    await open({ status: '@@CLAUDE 2.1.330 (Claude Code)\n@@ACP yes\n' }, { ...SEEN, auth: 'no' }); // cut off before the sign-in
    h.hooks.ccPickerOpened();
    await vi.waitFor(() => expect(asked).toEqual(['status']));
    await new Promise((r) => setTimeout(r, 20));
    expect(saved()).toEqual({ ...SEEN, auth: 'no' });
  });

  it('does not take the place of the later look', async () => {
    globalThis.__ocmCcLateMs = 20;
    vi.stubGlobal('fetch', async () => new Response('{"running":true}'));
    const answers = { start: '@@PORT 21999', status: '' };
    await open(answers, { ...SEEN, claude: '2.1.325' });
    h.state.runs.set('chat', {}); // a reply is being written
    await h.hooks.claudeCodeEnsure();
    await press('#cc-recheck');
    expect(asked).toEqual(['start', 'status']);
    answers.status = THERE;
    h.state.runs.clear();
    await vi.waitFor(() => expect(saved().claude).toBe('2.1.330'));
  });

  it('a check that failed itself is not "not installed" either: the error of the start is shown', async () => {
    await open({ start: '@@FAIL start\nno port', status: () => Promise.reject(new Error('timed out')) });
    await expect(h.hooks.claudeCodeEnsure()).rejects.toThrow('the bridge did not start');
    expect(saved()).toEqual(SEEN);
  });

  it('while one that did answer is remembered: gone is gone', async () => {
    await open({ start: '@@FAIL not-installed', status: '@@NODE v22.11.0\n@@END\n' });
    await expect(h.hooks.claudeCodeEnsure()).rejects.toThrow('not installed in Linux yet');
    expect(saved().installed).toBe(false);
  });
});

describe('the mark of an unfinished update', () => {
  for (const [what, ask] of [['the card', () => press('#cc-recheck')], ['the model picker', () => h.hooks.ccPickerOpened()]])
    it(`stays when ${what} was still reading the status as Install was tapped`, async () => {
      let answer;
      await open({ status: () => new Promise((r) => (answer = r)), install: '@@STARTED', poll: () => new Promise(() => {}) });
      ask();
      await vi.waitFor(() => expect(answer).toBeTruthy());
      await press('#cc-install');
      expect(saved()).toEqual({ ...SEEN, unsure: true });
      answer(THERE);
      await vi.waitFor(() => expect(saved().at).toBeGreaterThan(1)); // the answer was taken in
      expect(saved()).toMatchObject({ installed: true, unsure: true });
    });

  it('goes with the first status asked for after the install', async () => {
    await open({ status: THERE, install: '@@STARTED', poll: '@@LOG\n@@DONE\n\n@@STATE\nexit 0' });
    await press('#cc-install');
    expect(saved().unsure).toBe(true);
    await vi.waitFor(() => expect(saved().unsure).toBeUndefined());
    expect(saved()).toMatchObject({ installed: true, auth: 'yes' });
  });
});
