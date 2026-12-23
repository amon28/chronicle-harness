import { test, expect, send } from './helpers.js';

// Decision 621: what two reviews of 618–620 found, in the app itself.
test.describe('an audio overview in an agent chat', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  test('the session goes on and never hears of it, and it is not “continued”', async ({ app }) => {
    await app.addInitScript((port) => {
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true }),
        addListener: async () => ({ remove() {} }),
        kill: async () => {},
        exec: async ({ cmd }) => {
          const head = cmd.split('\n')[0];
          if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
          if (head === '# ocm-claude start') {
            const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
            await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
            return { output: `@@PORT ${port}\n`, exit: 0 };
          }
          if (head === '# ocm-claude skills') return { output: '@@PLANNED\n', exit: 0 };
          return { output: '', exit: 0 };
        },
      };
    }, 22040);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#model-btn');
    await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
    await send(app, 'first words show-prompt');
    await expect(app.locator('.msg.assistant').last()).toContainText('MESSAGE<<', { timeout: 30000 });
    await app.locator('.msg.assistant [aria-label="More"]').last().click();
    await app.click('#mm-overview');
    await app.click('#ov-go');
    await expect(app.locator('.msg.assistant').last()).toContainText('How long do they boil?', { timeout: 20000 });
    await expect(app.locator('.msg.assistant').last().locator('[aria-label="Continue"]')).toHaveCount(0);
    await send(app, 'thanks show-prompt');
    const last = app.locator('.msg.assistant').last();
    await expect(last).toContainText('MESSAGE<<', { timeout: 30000 });
    await expect(last).not.toContainText('first words'); // the chat was not sent over again
    await expect(last).not.toContainText('do they boil');
  });
});

const ears = (heard) => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  globalThis.__spoken = [];
  globalThis.__heard = heard;
  globalThis.__ocmVoiceHold = 600;
  globalThis.__ocmVoiceProgress = 0;
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
    speak: async ({ text, id }) => (globalThis.__spoken.push(text), void setTimeout(() => emit('speechDone', { id, how: 'done' }), 30)),
    stop: async () => {},
    micPermission: async () => ({ granted: true }),
    startLive: async () => {
      const t = globalThis.__heard.shift() ?? '';
      setTimeout(() => (t ? emit('liveResult', { text: t }) : emit('liveEnd', { error: 'silence' })), 150);
    },
    stopLive: async () => {},
    listen: async () => ({ text: '' }),
    voices: async () => ({ voices: [], engines: [] }),
  };
};
const lockable = () => {
  let on = null;
  globalThis.__ocmLock = { state: async () => ({ possible: true, on: true, after: 0, locked: false }), set: async (o) => o, ask: async () => ({ ok: true }), chat: async () => {}, addListener: async (n, f) => ((on = f), { remove() {} }) };
  globalThis.__lockApp = (locked) => on({ locked });
};
test.describe('conversation mode', () => {
  test.use({ appSettings: { prefs: { tools: true, voiceWork: true } } });
  const talk = async (app) => {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.fill('#input', '/voice');
    await app.click('#send-btn');
  };
  test('ends when the app lock comes: nobody in front of it is heard as you', async ({ app }) => {
    await app.addInitScript(lockable);
    await app.addInitScript(ears, ['SLOWTOOL write a file', 'delete everything']);
    await app.addInitScript(() => setTimeout(() => (globalThis.__ocmVoiceHold = 4000)));
    await talk(app);
    await expect(app.locator('#vm-held')).toBeVisible({ timeout: 15000 });
    await app.evaluate(() => globalThis.__lockApp(true));
    await expect(app.locator('#voice-mode')).toBeHidden();
    await expect(app.locator('.msg.assistant').last()).toContainText('Reply', { timeout: 30000 });
    await app.waitForTimeout(4500);
    await expect(app.locator('.msg.user')).toHaveCount(1);
    await app.fill('#input', '/voice');
    await app.click('#send-btn');
    await expect(app.locator('#voice-mode')).toBeHidden(); // nor does it begin behind the lock
  });
  test('without the microphone permission a tap stops its voice first, and it says nothing until you have spoken', async ({ app }) => {
    await app.addInitScript(ears, []);
    await app.addInitScript(() => {
      globalThis.__ocmVoiceProgress = 300;
      globalThis.__ocmVoiceHold = 60000;
      let first = true;
      Object.assign(globalThis.__ocmSpeech, {
        micPermission: async () => ({ granted: false }),
        stop: async () => void (globalThis.__stopped = true),
        listen: () => {
          if (first) return ((first = false), new Promise((r) => setTimeout(() => r({ text: 'STEPSTHENSLOW' }), 200)));
          globalThis.__at = globalThis.__spoken.length;
          return new Promise((r) => (globalThis.__hear = (text) => r({ text })));
        },
      });
    });
    await talk(app);
    await expect.poll(() => app.evaluate(() => globalThis.__spoken.length), { timeout: 15000, intervals: [30] }).toBeGreaterThan(0);
    await app.click('#vm-orb');
    await expect.poll(() => app.evaluate(() => !!globalThis.__hear)).toBe(true);
    await app.waitForTimeout(2500);
    expect(await app.evaluate(() => globalThis.__spoken.length - globalThis.__at)).toBe(0);
    await app.evaluate(() => globalThis.__hear('and a test'));
    await expect(app.locator('#vm-text')).toHaveText('and a test');
  });
});

test('a page of a server that hung the app is not opened by itself', async ({ app }) => {
  await app.evaluate(() => localStorage.setItem('ocm-app-opening', '["x"]'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  expect(await app.evaluate(() => localStorage.getItem('ocm-app-opening'))).toBeNull(); // asked about once
});
