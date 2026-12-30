// Codex and Antigravity of the tests' own (decision 731), as ccfake.js for Claude Code: the bridge and the agent behind it
// in the test process, so a test decides when each step answers and reads what the app sent.
import { FakeCC } from './ccfake.js';

const KINDS = {
  codex: { key: 'codex', status: '# ocm-codex status', says: '@@CODEX 0.179.0\n@@AUTH yes\n@@END\n', models: ['gpt-neo', 'gpt-mini'], effort: 'reasoning_effort', levels: ['low', 'medium', 'high'] },
  agy: { key: 'agy', status: '# ocm-agy status', says: '@@AGY 1.6.2\n@@AUTH yes\n@@END\n', models: ['gemini-neon', 'claude-opus'], effort: 'thought_level', levels: ['low', 'medium', 'high'] },
};
export class FakeAgent extends FakeCC {
  constructor(port, kind) {
    super(port);
    this.kind = KINDS[kind];
  }
  config(s) {
    const k = this.kind;
    return [
      { id: 'model', category: 'model', type: 'select', currentValue: s.model || k.models[0], options: k.models.map((v) => ({ value: v, name: v })) },
      { id: k.effort, category: 'thought_level', type: 'select', currentValue: s[k.effort] || 'medium', options: k.levels.map((v) => ({ value: v, name: v })) },
    ];
  }
  /** Antigravity names no point to go back to. */
  update(sid, u) {
    if (this.kind.key === 'agy' && u.sessionUpdate === 'cursor_update') return;
    super.update(sid, u);
  }
}
/** The app with that agent in its Linux. The page's __agent: starts, wait (head of a command → ms before it answers). */
export async function openAgent(app, fake, { pick = 0, model = '' } = {}) {
  await fake.start();
  await app.exposeFunction('__bridgeStart', () => fake.onStart?.());
  await app.addInitScript(
    ([port, k]) => {
      try {
        localStorage.setItem(`ocm.cache.${k.key}Ready`, JSON.stringify({ installed: true, auth: 'yes', at: Date.now() }));
      } catch {
        /* a sandboxed frame */
      }
      globalThis.__ocmCcChatsHost = '/host/chats';
      const g = (globalThis.__agent = { starts: 0, cmds: [], wait: globalThis.__agentWait || {} });
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true }),
        addListener: async () => ({ remove() {} }),
        kill: async () => {},
        exec: async ({ cmd }) => {
          const head = cmd.split('\n')[0];
          g.cmds.push(head);
          const ms = typeof g.wait[head] === 'object' ? g.wait[head].shift() : g.wait[head];
          if (ms) await new Promise((r) => setTimeout(r, ms));
          if (head === k.status) return { output: k.says, exit: 0 };
          if (head === '# ocm-claude start') {
            g.starts++;
            await globalThis.__bridgeStart();
            return { output: `@@PORT ${port}\n`, exit: 0 };
          }
          return { output: '', exit: 0 };
        },
      };
    },
    [fake.port, fake.kind],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await pickAgent(app, fake, model || pick);
}
export async function pickAgent(app, fake, which = 0) {
  await app.click('#model-btn');
  const rows = app.locator(`#model-list .${fake.kind.key}-model`);
  await (typeof which === 'number' ? rows.nth(which) : rows.filter({ hasText: which }).first()).click({ timeout: 15000 });
}
