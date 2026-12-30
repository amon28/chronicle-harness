import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';
import { FakeCC, open, saved, send } from './ccfake.js';

// Decision 699: an agent is told which of Chronicle's tool groups are switched off and where the user turns them on; the line
// alone never makes its session a new one, so the update that brought it does not cost a copy of every chat.
let cc;
test.beforeEach(() => (cc = new FakeCC(22699)));
test.afterEach(() => cc.stop());

const lia = { id: 'lia', name: 'Lia', prompt: 'You are Lia.', avatar: { emoji: '🌿' }, toolset: { autonomy: false } };
test.use({ appSettings: { prefs: { tools: true }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), lia], defaultPersonaId: 'lia' } });

const sig = (t) => {
  let h = 2166136261;
  let g = 5381;
  for (let i = 0; i < t.length; i++) {
    h = Math.imul(h ^ t.charCodeAt(i), 16777619);
    g = (Math.imul(g, 33) + t.charCodeAt(i)) | 0;
  }
  return `${t.length}:${(h >>> 0).toString(36)}${(g >>> 0).toString(36)}`;
};

test('Claude Code is told that 🎯 is off for the persona, and where; the session is known without the line', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'hello');
  const { sp } = [...cc.sessions.values()].at(-1);
  expect(sp).toContain('You are Lia');
  const line = sp.split('\n').at(-1);
  expect(line).toMatch(/^- Tool groups that are off: goals, schedules, scripts, old chats, start_chat \(Personas › Lia › 🛠 Tools\)/);
  expect(line).toContain('Only the user can turn these on');
  // what the version before saved for this chat: the same prompt without the line
  const chat = (await saved(app)).find((c) => c.acp);
  expect(chat.acp.promptSig.split('#')[0]).toBe(sig(sp.slice(0, -line.length - 2)));
});
