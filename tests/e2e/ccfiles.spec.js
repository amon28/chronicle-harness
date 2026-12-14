import { test, expect } from './helpers.js';

// Decision 497 (owner: "Looks like it didn't see it but the files are in the workspace. I had to say the files are
// here"): files attached to a message in a Claude Code chat go with it, as they do to every other model. The real
// acp-bridge with the fake agent; what the bridge was sent is read back.
const shell = (port) => {
  const cc = (globalThis.__cc = { posts: [] });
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
      return { output: '', exit: 0 };
    },
  };
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => {
    if (o?.method === 'POST' && /^http:\/\/127\.0\.0\.1:\d+\/send$/.test(String(url))) cc.posts.push(JSON.parse(o.body));
    return real(url, o);
  };
};
const prompts = (app) => app.evaluate(() => globalThis.__cc.posts.filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt.map((p) => p.text || '').join('\n')));

test('files attached in a Claude Code chat reach Claude Code with the message', async ({ app }) => {
  await app.addInitScript(shell, 21856);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await app.setInputFiles('#file-input', [
    { name: 'handoff.md', mimeType: 'text/markdown', buffer: Buffer.from('# Release handoff\n\nTag: anima-encoder-v1\n') },
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Remember the licence file.') },
  ]);
  await expect(app.locator('#attachments')).toContainText('notes.txt');
  await app.fill('#input', 'echo read the handoff and do it');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('prompt lines:', { timeout: 30000 });
  const sent = (await prompts(app)).at(-1);
  expect(sent).toContain('<file name="handoff.md"');
  expect(sent).toContain('Tag: anima-encoder-v1');
  expect(sent).toContain('<file name="notes.txt"');
  expect(sent).toContain('Remember the licence file.');
  // the files first, then what was typed (as for every other model)
  expect(sent.indexOf('handoff.md')).toBeLessThan(sent.indexOf('echo read the handoff and do it'));
  expect(sent).not.toContain('/workspace/');
});

// decision 508: a picture sent earlier in the chat (here, before the chat came to Claude Code) is named to the new
// session with the message it came with – only the last message's pictures were
test('pictures of earlier messages are named to a new Claude Code session', async ({ app }) => {
  await app.addInitScript(shell, 21871);
  const t = Date.now();
  await app.evaluate(async (conv) => {
    await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => {
        const tx = r.result.transaction('conversations', 'readwrite');
        tx.objectStore('conversations').put(conv);
        tx.oncomplete = res;
      };
    });
  }, { id: 'picc', title: 'Pictures chat', createdAt: t, updatedAt: t, personaId: 'general', messages: [{ role: 'user', content: '', imagePaths: ['beach.jpg'], at: t }, { role: 'assistant', content: 'A sunny beach.', model: 'glm-5.3', at: t }] });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Pictures chat")');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await app.fill('#input', 'echo what was in my picture');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('prompt lines:', { timeout: 30000 });
  const sent = (await prompts(app)).at(-1);
  expect(sent).toContain('beach.jpg');
});
