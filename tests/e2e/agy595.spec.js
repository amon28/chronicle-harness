import { test, expect } from './helpers.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 595 (the owner's first day with Antigravity on the phone): its models, thinking level and usage like Claude
// Code's; ⚡ Bypass; a reply asked again without the whole chat sent again; the pictures it makes in the chat's files.
// The stand-in answers like the real `agy acp` 1.6.2: it copies sessions, but names no point to go back to.
const USAGE = JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.68, reset_time: new Date(Date.now() + 2 * 36e5).toISOString() }, { window: 'weekly', remaining_fraction: 0.15 }] }] } } });
test.use({ appSettings: { prefs: { tools: true } } });
const open = async (app, port) => {
  const home = mkdtempSync(join(tmpdir(), 'agy595-'));
  await app.addInitScript(
    ([p, h, usage]) => {
      try {
        localStorage.setItem('ocm.cache.agyReady', JSON.stringify({ installed: true, auth: 'yes', at: Date.now() }));
      } catch {
        /* a sandboxed frame */
      }
      globalThis.__ocmCcChatsHost = '/tmp/ocm-agy595-chats';
      const g = (globalThis.__agy = { sent: [], cmds: [], pics: '' });
      // the chat's folder on the phone, in memory
      const files = (globalThis.__files = new Map());
      const miss = () => Promise.reject(new Error('File does not exist'));
      globalThis.__ocmFiles = {
        mkdir: async () => ({}),
        getUri: async ({ path }) => ({ uri: 'file:///data/' + path }),
        readdir: async ({ path }) => {
          const out = new Map();
          for (const [k, v] of files) if (k.startsWith(path + '/')) {
            const rest = k.slice(path.length + 1).split('/');
            out.set(rest[0], rest.length > 1 ? { name: rest[0], type: 'directory', size: 0, mtime: 1 } : { name: rest[0], type: 'file', size: atob(v.data).length, mtime: v.mtime });
          }
          return { files: [...out.values()] };
        },
        stat: async ({ path }) => (files.has(path) ? { type: 'file', size: atob(files.get(path).data).length, mtime: files.get(path).mtime } : miss()),
        readFile: async ({ path }) => (files.has(path) ? { data: files.get(path).data } : miss()),
        writeFile: async ({ path, data }) => (files.set(path, { data, mtime: Date.now() }), { uri: path }),
        appendFile: async ({ path, data }) => void files.set(path, { data: btoa(atob(files.get(path)?.data || '') + atob(data)), mtime: Date.now() }),
        deleteFile: async ({ path }) => void files.delete(path),
        rename: async ({ from, to }) => (files.set(to, files.get(from)), void files.delete(from)),
        rmdir: async () => {},
      };
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true }),
        addListener: async () => ({ remove() {} }),
        kill: async () => {},
        exec: async ({ id, cmd }) => {
          const head = cmd.split('\n')[0];
          if (id !== 'antigravity') return { output: '', exit: 0 };
          g.cmds.push(head);
          if (head === '# ocm-agy status') return { output: '@@AGY 1.6.2\n@@AUTH yes\n@@END\n', exit: 0 };
          if (head === '# ocm-agy usage') return { output: `@@USAGE\n${usage}\n\n@@END\n`, exit: 0 };
          if (head === '# ocm-agy pictures') {
            const from = /^P='([^']+)'/m.exec(cmd)[1];
            const to = /^D='\/chats\/([^']+)'/m.exec(cmd)[1];
            g.pics = from;
            await globalThis.__ocmFiles.writeFile({ path: `shell/work/${to}/images/${from.split('/').pop()}`, data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC' });
            return { output: `@@PIC ${from}\n@@END\n`, exit: 0 };
          }
          if (head === '# ocm-claude start') {
            const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
            await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${p}&home=${encodeURIComponent(h)}&secret=${encodeURIComponent(secret)}`);
            return { output: `@@PORT ${p}\n`, exit: 0 };
          }
          return { output: '', exit: 0 };
        },
      };
      const real = globalThis.fetch;
      globalThis.fetch = (url, o) => {
        if (o?.method === 'POST' && /^http:\/\/127\.0\.0\.1:\d+\/send$/.test(String(url))) g.sent.push(JSON.parse(o.body));
        return real(url, o);
      };
    },
    [port, home, USAGE],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const say = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const last = (app) => app.locator('.msg.assistant').last();
const sent = (app, method) => app.evaluate((m) => globalThis.__agy.sent.filter((x) => x.method === m).map((x) => x.params), method);
const pick = async (app, name) => {
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip:has-text("Antigravity")');
  await app.click(`#model-list .agy-model:has(.model-title:text-is("${name}"))`, { timeout: 30000 });
};

test('its models are listed before the first message; the thinking level is set, and Default puts its own back', async ({ app }) => {
  await open(app, 21893);
  await app.click('#model-btn');
  await expect(app.locator('#model-list .agy-model')).toHaveCount(4, { timeout: 30000 }); // its own pick, and three
  await app.click('#model-filters .filter-chip:has-text("Antigravity 4")');
  await expect(app.locator('.cc-models-head')).toContainText('Antigravity (your Google account)');
  await expect(app.locator('#model-list .model-item:not(.agy-model)')).toHaveCount(0);
  await expect(app.locator('.agy-model').first()).toContainText('last: Gemini Neon');
  await app.click('.agy-model >> nth=0');
  // the chip is there for its own pick too, with the levels of the model it runs
  await expect(app.locator('#effort-btn')).toContainText('default');
  await app.click('#effort-btn');
  await expect(app.locator('.sheet.open')).toContainText('Xhigh');
  await app.click('.sheet.open .menu-item:has-text("High") >> nth=0');
  await say(app, 'hello');
  await expect(last(app)).toContainText('(gemini-4-neon, high)', { timeout: 30000 });
  await app.click('#effort-btn');
  await app.click('.sheet.open .menu-item:has-text("Default")');
  await say(app, 'again');
  await expect(last(app)).toContainText('(gemini-4-neon, medium)', { timeout: 30000 });
  // a model without levels shows none once it was used
  await pick(app, 'Antigravity · Orchestrator');
  await say(app, 'plan');
  await expect(last(app)).toContainText('(orchestrator', { timeout: 30000 });
  await expect(app.locator('#effort-btn')).toBeHidden();
});

test('its own slash commands, skills among them, are in the "/" menu and sent as typed (decision 643)', async ({ app }) => {
  await open(app, 22055);
  await pick(app, 'Antigravity · Gemini Neon');
  await say(app, 'hello');
  await expect(last(app)).toContainText('turn 1', { timeout: 30000 });
  await app.fill('#input', '/meeting');
  await app.locator('#slash-menu .slash-item', { hasText: '/meeting-notes' }).click();
  await expect(app.locator('#input')).toHaveValue('/meeting-notes ');
  await say(app, '/meeting-notes today');
  await expect(last(app)).toContainText('turn 2', { timeout: 30000 });
  const prompt = (await sent(app, 'session/prompt')).at(-1).prompt;
  expect(prompt.map((b) => b.text || '').join('')).toBe('/meeting-notes today');
});

test('its usage is in the side menu, and can be switched off', async ({ app }) => {
  await open(app, 21894);
  await pick(app, 'Antigravity · Gemini Neon');
  await say(app, 'hello');
  await expect(last(app)).toContainText('turn 1', { timeout: 30000 });
  await app.click('#menu-btn');
  const box = app.locator('#agy-usage-line');
  await expect(box).toContainText('Gemini · 5-hour');
  await expect(box).toContainText('32% · resets');
  await expect(box).toContainText('Gemini · weekly');
  await expect(box.locator('.meter.high')).toHaveCount(1); // 85% of the week
  await app.click('#open-settings');
  await app.evaluate(() => {
    const c = document.querySelector('#pref-agy-usage');
    c.checked = false;
    c.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await app.evaluate(() => document.querySelector('#settings-sheet .sheet-card [data-close], #settings-sheet [data-close]').click());
  await expect(box).toBeHidden();
});

test('⚡ Bypass answers what it asks; your keys are still asked about; without Bypass it asks', async ({ app }) => {
  await open(app, 21895);
  await pick(app, 'Antigravity · Gemini Neon');
  await say(app, 'ask {"title":"Edit main.py","kind":"edit"}');
  await expect(app.locator('#ask-sheet')).toContainText('Antigravity wants to: Edit main.py', { timeout: 30000 });
  await app.click('#ask-options .menu-item:has-text("Allow")');
  await expect(last(app)).toContainText('answer: y');
  await app.click('#mode-btn');
  await app.click('#perm-options .menu-item[data-perm="bypass"]');
  await app.locator('#choose-list .menu-item', { hasText: 'Turn on Bypass' }).click();
  await say(app, 'ask {"title":"chronicle/memory","rawInput":{"text":"tea"}}');
  await expect(app.locator('.msg.assistant')).toHaveCount(2);
  await expect(last(app)).toContainText('answer: y', { timeout: 30000 });
  await expect(app.locator('#ask-sheet')).not.toHaveClass(/open/);
  await say(app, 'ask {"title":"Run a command","kind":"execute","rawInput":{"command":"cat /root/.ssh/id_ed25519"}}');
  await expect(app.locator('#ask-sheet')).toContainText('Run a command', { timeout: 30000 });
  await app.click('#ask-options .menu-item:has-text("Deny")');
  await expect(last(app)).toContainText('answer: n');
});

test('a reply asked again goes on in the same session, without the chat sent again', async ({ app }) => {
  await open(app, 21896);
  await pick(app, 'Antigravity · Gemini Neon');
  await say(app, 'my dog is called Biscuit');
  await expect(last(app)).toContainText('turn 1', { timeout: 30000 });
  // stuck, and stopped
  await say(app, 'stuck');
  await expect.poll(async () => (await sent(app, 'session/prompt')).length).toBe(2);
  await app.waitForTimeout(400); // a tap in the same moment as Send is not Stop (decision 709)
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });
  const before = (await sent(app, 'session/new')).length;
  await app.evaluate(() => (globalThis.__was = document.querySelectorAll('.msg.assistant').length));
  await say(app, 'good night');
  await expect(last(app)).toContainText('turn 3', { timeout: 30000 });
  await last(app).locator('[aria-label*="egenerate"], [title*="egenerate"], [aria-label*="etry"], [title*="etry"]').first().click();
  await expect(last(app)).toContainText('turn 4', { timeout: 30000 });
  await expect(last(app)).toContainText('another answer to this same message');
  await expect(last(app)).not.toContainText('A new Antigravity session');
  expect((await sent(app, 'session/new')).length).toBe(before);
  const p = (await sent(app, 'session/prompt')).at(-1).prompt[0].text;
  expect(p).toContain('good night');
  expect(p).not.toContain('Biscuit');
  // the next message needs nothing said about it
  await say(app, 'thanks');
  await expect(last(app)).toContainText('turn 5', { timeout: 30000 });
  await expect(last(app)).not.toContainText('Chronicle app, not the user: the user asked');
});

test('a picture it makes is in the chat’s files and under the reply', async ({ app }) => {
  await open(app, 21897);
  await pick(app, 'Antigravity · Gemini Neon');
  await say(app, 'picture');
  await expect(last(app).locator('.shown-images img')).toHaveCount(1, { timeout: 30000 });
  await expect(last(app)).not.toContainText('.gemini');
  expect(await app.evaluate(() => globalThis.__agy.pics)).toContain('/.gemini/antigravity-cli/brain/');
  await app.click('#files-btn');
  await expect(app.locator('.sheet.open')).toContainText('red_square_1794076659445.png');
});

test('its picture comes in after you swiped to another version: it is under the reply that made it', async ({ app }) => {
  await open(app, 21990);
  await pick(app, 'Antigravity · Gemini Neon');
  await say(app, 'picture');
  const pics = last(app).locator('.shown-images img');
  await expect(pics).toHaveCount(1, { timeout: 30000 });
  // the chat's files are held after the second reply, as on a slow sync
  await app.evaluate(() => {
    const f = globalThis.__ocmFiles;
    const { readdir } = f;
    const go = new Promise((res) => (globalThis.__go = res));
    f.readdir = async (o) => (globalThis.__agy.made ? go.then(() => readdir(o)) : readdir(o));
    const { exec } = globalThis.__ocmShell;
    globalThis.__ocmShell.exec = async (o) => {
      const r = await exec(o);
      if (o.cmd.startsWith('# ocm-agy pictures')) globalThis.__agy.made = true;
      return r;
    };
  });
  await last(app).locator('[aria-label="Retry"]').click();
  await expect(last(app).locator('.pager-num')).toHaveText('2/2', { timeout: 30000 });
  await app.waitForFunction(() => globalThis.__agy.made && !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await expect(pics).toHaveCount(0);
  await last(app).locator('.pager-btn').first().click();
  await expect(last(app).locator('.pager-num')).toHaveText('1/2');
  await app.evaluate(() => globalThis.__go());
  await app.waitForTimeout(1500);
  const first = await pics.count();
  await last(app).locator('.pager-btn').nth(1).click();
  await expect(last(app).locator('.pager-num')).toHaveText('2/2');
  const second = await pics.count();
  console.log(`COUNT agent picture, swiped: ${first} under 1/2, ${second} under 2/2`);
  expect.soft([first, second]).toEqual([1, 1]);
});

// ---------- decision 596 ----------
test('back on "Antigravity", its own model runs again, and another chat’s pick is not called its own', async ({ app }) => {
  await open(app, 21898);
  await pick(app, 'Antigravity · Claude Opus (Thinking)');
  await say(app, 'one');
  await expect(last(app)).toContainText('(claude-opus, high)', { timeout: 30000 });
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip:has-text("Antigravity")');
  await expect(app.locator('.agy-model').first()).toContainText('last: Gemini Neon');
  await app.click('.agy-model >> nth=0');
  await say(app, 'two');
  await expect(last(app)).toContainText('turn 2 (gemini-4-neon', { timeout: 30000 });
  expect((await sent(app, 'session/new')).length).toBeLessThanOrEqual(2); // the list's own, and the chat's
});

test('a picture made before you stopped the reply is kept', async ({ app }) => {
  await open(app, 21899);
  await pick(app, 'Antigravity · Gemini Neon');
  await say(app, 'picture then stuck');
  await expect(app.locator('.msg.assistant').last()).toContainText('Here it is', { timeout: 30000 });
  await app.waitForTimeout(400); // a tap in the same moment as Send is not Stop (decision 709)
  await app.click('#send-btn');
  await expect(last(app).locator('.shown-images img')).toHaveCount(1, { timeout: 30000 });
  await expect(last(app)).not.toContainText('.gemini');
});

// ---------- decision 598: the persona in Antigravity's own system prompt, by a switch ----------
test.describe('the persona in its system prompt', () => {
  const LIA = { id: 'p_lia', name: 'Lia', avatar: { emoji: '⭐', bg: '#eab308' }, prompt: 'Lia speaks in riddles.' };
  test.use({ appSettings: { prefs: { tools: true }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), LIA], defaultPersonaId: 'p_lia' } });
  const append = (p) => p?._meta?.antigravity?.systemPrompt?.append || '';
  const flip = async (app, on) => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="account"]');
    if (!(await app.evaluate(() => document.querySelector('#agy-box').open))) await app.click('#agy-box > summary');
    await expect(app.locator('#pref-agy-persona')).toBeChecked({ checked: !on });
    await app.locator('label:has(#pref-agy-persona)').scrollIntoViewIfNeeded();
    await app.locator('#pref-agy-persona').setChecked(on);
    await app.waitForTimeout(700);
    await app.evaluate(() => document.querySelector('#settings-sheet [data-close]').click());
    await expect(app.locator('#settings-sheet')).not.toHaveClass(/open/);
    await app.evaluate(() => document.querySelector('#drawer-backdrop, #backdrop')?.click());
    await app.waitForTimeout(400);
  };
  const again = async (app) => {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.click('#conv-list .conv-item >> nth=0');
  };
  const text = async (app, n = -1) => (await sent(app, 'session/prompt')).at(n).prompt[0].text;

  test('off: at the top of the first message, and nothing in the system prompt', async ({ app }) => {
    await open(app, 21900);
    await pick(app, 'Antigravity · Gemini Neon');
    await say(app, 'hello');
    await expect(last(app)).toContainText('turn 1', { timeout: 30000 });
    expect(await text(app)).toContain('riddles');
    for (const p of await sent(app, 'session/new')) expect(append(p)).toBe('');
    // switched on now: this chat's session goes on as it began
    await flip(app, true);
    await say(app, 'more');
    await expect(last(app)).toContainText('turn 2', { timeout: 30000 });
    await app.waitForTimeout(500);
    await again(app);
    await say(app, 'back');
    await expect(last(app)).toContainText('turn 3', { timeout: 30000 });
    expect((await sent(app, 'session/resume')).map(append)).toEqual(['']);
  });

  test('on: only the persona goes there, the same again when the session is picked up; the messages are without it', async ({ app }) => {
    await open(app, 21901);
    await flip(app, true);
    await pick(app, 'Antigravity · Gemini Neon');
    await say(app, 'my dog is called Biscuit');
    await expect(last(app)).toContainText('turn 1', { timeout: 30000 });
    const first = append((await sent(app, 'session/new')).at(-1));
    expect(first).toContain('Lia speaks in riddles.');
    expect(await text(app)).not.toContain('riddles');
    await app.waitForTimeout(500);
    await again(app);
    // switched off now: the session still has it, so it is still handed the same
    await flip(app, false);
    await say(app, 'and my cat?');
    await expect(last(app)).toContainText('turn 2', { timeout: 30000 });
    const back = (await sent(app, 'session/resume')).map(append);
    expect(back).toEqual([first]);
    expect(back[0]).not.toContain('Biscuit');
  });
});
