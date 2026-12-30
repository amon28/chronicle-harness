// Decision 715 (area 03 gone through again): models and providers. Each of these failed before it.
import { test, expect, send, MOCK } from './helpers.js';
import { fileURLToPath } from 'node:url';

test.beforeEach(({ page }) => page.addInitScript(() => (globalThis.__ocmRetryMs = [60, 60])));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const sse = (...events) => events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
const say = (text, finish = 'stop') => sse({ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: finish }] }, '[DONE]');
const cors = { 'access-control-allow-origin': '*' };
/** Answers chat requests from here: fn(body, n) → SSE text, or { status, error }. → the bodies seen. */
async function answer(page, fn) {
  const seen = [];
  await page.route('**/chat/completions', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    const body = JSON.parse(req.postData());
    seen.push(body);
    const r = fn(body, seen.length);
    if (typeof r === 'string') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: r });
    if (!r) return route.abort('connectionreset');
    return route.fulfill({ status: r.status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ error: { message: r.error } }) });
  });
  return seen;
}
const pick = async (app, id) => {
  await app.click('#model-btn');
  await app.locator(`#model-sheet .model-item[data-id="${id}"]`).click();
  await expect(app.locator('#model-sheet.open')).toHaveCount(0);
};
const last = (app) => app.locator('.msg.assistant').last();

test.describe('a chat with a picture, on a model that reads text only', () => {
  test.use({ appSettings: { model: 'kimi-k3' } });
  // what DeepSeek and others answer
  const textOnly = (b) => (b.model === 'glm-5.3' && JSON.stringify(b.messages).includes('image_url') ? { status: 400, error: "Failed to deserialize the JSON body into the target type: messages[1]: unknown variant `image_url`, expected `text`" } : say(`Answer by ${b.model}`));
  const start = async (app) => {
    await app.setInputFiles('#photo-input', { name: 'cat.png', mimeType: 'image/png', buffer: PNG });
    await expect(app.locator('.attach-chip, #attachments > *').first()).toBeVisible();
    await send(app, 'what is this?');
    await expect(last(app)).toContainText('Answer by kimi-k3');
  };

  test('goes on: the picture is named, not sent', async ({ app }) => {
    const seen = await answer(app, textOnly);
    await start(app);
    expect(JSON.stringify(seen[0].messages)).toContain('image_url');
    await pick(app, 'glm-5.3');
    await send(app, 'and in one word?');
    await expect(last(app)).toContainText('Answer by glm-5.3');
    expect(JSON.stringify(seen.at(-1).messages)).toContain('which you cannot see: ');
    await expect(app.locator('#toast')).toContainText('reads text only: the picture is not sent'); // said, not done behind your back
    await app.evaluate(() => (document.querySelector('#toast').textContent = ''));
    await send(app, 'and in two?');
    await expect(app.locator('#toast')).not.toContainText('reads text only'); // once in a chat
    // back on the first model, which sees it: there it is again
    await pick(app, 'kimi-k3');
    await send(app, 'look once more');
    expect(JSON.stringify(seen.at(-1).messages)).toContain('image_url');
  });
});

test.describe('Continue that does not get through', () => {
  test.use({ appSettings: { prefs: { autoContinue: false } } });
  const isContinue = (b) => /last message from exactly where it stopped/.test(JSON.stringify(b.messages));

  test('leaves the reply marked as cut off, with its Continue button', async ({ app }) => {
    let down = true;
    await answer(app, (b) => (!isContinue(b) ? say('The first part', 'length') : down ? { status: 401, error: 'no' } : say(' and the rest.')));
    await send(app, 'write');
    await app.locator('.msg-cut button:has-text("Continue")').click();
    await expect(app.locator('#toast')).toContainText('Continue failed');
    await expect(app.locator('.msg-cut')).toContainText('hit its length limit');
    down = false;
    await app.locator('.msg-cut button:has-text("Continue")').click();
    await expect(last(app)).toContainText('The first part and the rest.');
    await expect(app.locator('.msg-cut')).toHaveCount(0);
  });

  test('the same when it breaks off after some more words', async ({ app }) => {
    await answer(app, (b) => (!isContinue(b) ? say('The first part', 'length') : sse({ choices: [{ delta: { content: ' and some' } }] }, { error: { message: 'gone' } })));
    await send(app, 'write');
    await app.locator('.msg-cut button:has-text("Continue")').click();
    await expect(app.locator('#toast')).toContainText('Continue failed');
    await expect(last(app)).toContainText('The first part and some');
    await expect(app.locator('.msg-cut button:has-text("Continue")')).toBeVisible();
  });
});

test.describe('continuing by itself', () => {
  test('is not tried again after it failed', async ({ app }) => {
    const seen = await answer(app, (b) => (/last message from exactly/.test(JSON.stringify(b.messages)) ? { status: 401, error: 'no' } : say('The first part', 'length')));
    await send(app, 'write');
    await expect(app.locator('.msg-cut button:has-text("Continue")')).toBeVisible();
    expect(seen).toHaveLength(2);
  });
});

test('Stop before it goes on by itself: marked as cut off, and not begun again', async ({ app }) => {
  let n = 0;
  await app.route('**/chat/completions', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    if (++n === 1) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: say('The first part', 'length') });
    await new Promise((r) => setTimeout(r, 8000));
    return route.abort().catch(() => {});
  });
  await app.fill('#input', 'write');
  await app.click('#send-btn');
  await expect.poll(() => n).toBe(2);
  await app.waitForTimeout(500); // a Stop right after Send is taken for a double tap
  await app.click('#send-btn');
  await expect(app.locator('.msg-cut button:has-text("Continue")')).toBeVisible();
  await app.waitForTimeout(500);
  expect(n).toBe(2);
});

test.describe('a Gemini model with tools', () => {
  const pv = (id) => ({ id, name: id, baseUrl: `${MOCK}/v1`, apiKey: 'x', auth: 'bearer', enabled: true, models: 'gemini-3', context: 32768, tools: true });
  test.use({ appSettings: { model: 'pvgem:gemini-3', providers: [pv('pvgem')], prefs: { tools: true, checkWork: false } } });
  test('gets the signature of its call back in the next step', async ({ app }) => {
    const extra_content = { google: { thought_signature: 'SIG' } };
    const seen = await answer(app, (b) => {
      const calls = b.messages.flatMap((m) => m.tool_calls || []);
      if (!calls.length) return sse({ choices: [{ delta: { tool_calls: [{ id: 'function-call-1', type: 'function', function: { name: 'list_files', arguments: '{}' }, extra_content }] }, finish_reason: 'tool_calls' }] }, '[DONE]');
      return calls.every((c) => c.extra_content) ? say('All done.') : { status: 400, error: 'Function call is missing a thought_signature in functionCall parts. This is required for tools to work correctly' };
    });
    await send(app, 'list my files');
    await expect(last(app)).toContainText('All done.');
    // another model gets the calls without it
    await pick(app, 'glm-5.3');
    await send(app, 'and now?').catch(() => {});
    expect(JSON.stringify(seen.at(-1).messages)).toContain('list_files');
    expect(JSON.stringify(seen.at(-1).messages)).not.toContain('extra_content');
  });
});

// the server's length limit, or a connection that ended without a word, in a job behind the chat
test.describe('a side job whose answer is cut off', () => {
  const saved = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result[0]))));
  const roleplay = async (app) => {
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.setInputFiles('#card-file', fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url)));
    await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.click('.persona-pick:has-text("Seraphina")');
    await app.click('#cv-chat');
  };
  const isJob = (b, start) => String(b.messages[0].content).startsWith(start);

  test.describe('the story memory', () => {
    test.use({ appSettings: { prefs: { storyEvery: 2, learn: false } } });
    for (const [how, half] of [['the length limit', say('- They m', 'length')], ['a connection that ended', sse({ choices: [{ delta: { content: '- They m' } }] })]])
      test(`${how}: what was written before is kept`, async ({ app }) => {
        let jobs = 0;
        await answer(app, (b) => (!isJob(b, 'You keep the "story memory"') ? say('She smiles.') : ++jobs === 1 ? say('- Alex met Seraphina in the glade.\n- She healed the wound.') : half));
        await roleplay(app);
        await send(app, 'First.');
        await expect.poll(async () => (await saved(app)).story?.text || '').toContain('healed the wound');
        await send(app, 'Second.');
        await expect.poll(() => jobs).toBe(2);
        await app.waitForTimeout(700);
        expect((await saved(app)).story.text).toContain('healed the wound');
      });
  });

  test.describe('a story memory that never fits', () => {
    test.use({ appSettings: { prefs: { storyEvery: 2, learn: false } } });
    const jobsOver = async (app, half, turns) => {
      const asked = [];
      await answer(app, (b) => (isJob(b, 'You keep the "story memory"') ? (asked.push(b.messages[1].content), say(half, 'length')) : say('She smiles.')));
      await roleplay(app);
      const counts = [];
      for (let i = 0; i < turns; i++) {
        await send(app, `Turn ${i}.`);
        await app.waitForTimeout(1900); // the update begins a moment after the reply
        counts.push(asked.length);
      }
      return { asked, counts };
    };
    test('is asked for less and less often, shorter, and then left alone', async ({ app }) => {
      const { asked, counts } = await jobsOver(app, 'They m', 9);
      expect(counts.at(-1)).toBe(3); // it was one after every reply, for ever
      expect(counts[4]).toBe(counts.at(-1));
      expect(asked[0]).not.toContain('was cut off');
      expect(asked[1]).toContain('at most 200 words');
      expect((await saved(app)).told.join()).toContain('story:');
    });
    test('does not take the place of the memory there is: its new lines go under it', async ({ app }) => {
      const whole = '**Key events**\n- They met.\n\n**Current situation**\n- They are at the mill, looking for the lamp.';
      let jobs = 0;
      await answer(app, (b) => (!isJob(b, 'You keep the "story memory"') ? say('She smiles.') : ++jobs === 1 ? say(whole) : say('**Key events**\n- They met.\n- She healed the wound he got at the old mill in the rain.\n- He tha', 'length')));
      await roleplay(app);
      for (let i = 0; i < 6; i++) {
        await send(app, `Turn ${i}.`);
        await app.waitForTimeout(1900);
      }
      expect(jobs).toBeGreaterThan(3);
      const { text } = (await saved(app)).story;
      expect(text).toContain(whole);
      expect(text).toContain('She healed the wound');
    });
    test('lost connections do not end it, and take nothing from it', async ({ app }) => {
      let jobs = 0;
      const lost = sse({ choices: [{ delta: { content: '- Alex met Seraphina.\n- She he' } }] });
      await answer(app, (b) => (!isJob(b, 'You keep the "story memory"') ? say('She smiles.') : ++jobs <= 3 ? lost : say('- They met.')));
      await roleplay(app);
      for (let i = 0; i < 8; i++) {
        await send(app, `Turn ${i}.`);
        await app.waitForTimeout(1900);
        if (jobs === 3) expect((await saved(app)).story?.text || '').toBe('');
      }
      expect(jobs).toBeGreaterThan(3);
      expect((await saved(app)).story.text).toBe('- They met.');
      expect((await saved(app)).told || []).toEqual([]);
    });
    test('keeps the lines that came whole, rather than nothing', async ({ app }) => {
      await jobsOver(app, '- Alex met Seraphina.\n- She he', 4);
      await expect(app.locator('#toast')).toContainText('does not get to the end of the story memory');
      const chat = await saved(app);
      expect(chat.story.text).toBe('- Alex met Seraphina.');
      expect(chat.story.upto).toBeGreaterThan(6);
    });
  });

  // the endpoint's Max reply is for the chat's replies: held to it, a story memory longer than that would never be whole
  test.describe('an endpoint with a short Max reply', () => {
    test.use({ appSettings: { model: 'pvshort:my-model', providers: [{ id: 'pvshort', name: 'Short', baseUrl: `${MOCK}/v1`, apiKey: 'x', auth: 'bearer', enabled: true, models: 'my-model', context: 32768, maxTokens: 300, tools: false }], prefs: { storyEvery: 2, learn: false, storyModel: 'chat' } } });
    test('the story memory is written whole, the replies stay short', async ({ app }) => {
      const seen = await answer(app, (b) => (!isJob(b, 'You keep the "story memory"') ? say('She smiles.') : b.max_tokens > 1000 ? say('- She healed the wound.') : say('- She he', 'length')));
      await roleplay(app);
      await send(app, 'First.');
      await expect.poll(async () => (await saved(app)).story?.text || '').toContain('healed the wound');
      expect(seen.filter((b) => !isJob(b, 'You keep')).every((b) => b.max_tokens === 300)).toBe(true);
    });
  });

  test.describe('the scene sheet', () => {
    test.use({ appSettings: { prefs: { tracker: true, storyMemory: false, learn: false } } });
    test('the sheet before it is kept', async ({ app }) => {
      let jobs = 0;
      await answer(app, (b) => (!isJob(b, 'You keep the scene state') ? say('She smiles.') : ++jobs === 1 ? say('Location: the old mill') : say('Location: the', 'length')));
      await roleplay(app);
      await send(app, 'First.');
      await expect.poll(async () => (await saved(app)).tracker?.text || '').toContain('old mill');
      await send(app, 'Second.');
      await expect.poll(() => jobs).toBe(2);
      await app.waitForTimeout(700);
      expect((await saved(app)).tracker.text).toContain('Location: the old mill');
    });
  });

  test.describe('the translation of your message', () => {
    test.use({ appSettings: { prefs: { storyMemory: false, learn: false } } });
    test('half of it is not sent to the character as your words', async ({ app }) => {
      const seen = await answer(app, (b) => (isJob(b, 'You translate messages') ? sse({ choices: [{ delta: { content: 'Hola, am' } }] }) : say('Buenas.')));
      await roleplay(app);
      await app.click('#persona-name-btn');
      await app.click('#tr-box > summary');
      await app.selectOption('#tr-mine', 'English');
      await app.selectOption('#tr-theirs', 'Spanish');
      await app.locator('#tr-on').check({ force: true });
      await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
      await app.fill('#input', 'Hello my friend, bring the red lamp');
      await app.click('#send-btn');
      await expect.poll(() => seen.filter((b) => isJob(b, 'You translate messages') && JSON.stringify(b).includes('red lamp')).length).toBeGreaterThan(0);
      await app.waitForTimeout(1500);
      expect(seen.filter((b) => !isJob(b, 'You translate messages') && JSON.stringify(b.messages).includes('Hola, am'))).toHaveLength(0);
      await expect(app.locator('#input')).toHaveValue(/red lamp/);
    });
  });

  test.describe('a scene sheet that never fits', () => {
    test.use({ appSettings: { prefs: { tracker: true, storyMemory: false, learn: false } } });
    test('its whole lines are kept over the old ones; with none it is not paid for after every reply', async ({ app }) => {
      let jobs = 0;
      await answer(app, (b) => (!isJob(b, 'You keep the scene state') ? say('She smiles.') : ++jobs === 1 ? say('Location: the old mill\nWeather: rain') : jobs === 2 ? say('Location: the harbour\nWeath', 'model_length') : say('Loca', 'length')));
      await roleplay(app);
      await send(app, 'First.');
      await expect.poll(async () => (await saved(app)).tracker?.text || '').toContain('old mill');
      await send(app, 'Second.');
      await expect.poll(async () => (await saved(app)).tracker.text).toContain('Location: the harbour');
      expect((await saved(app)).tracker.text).toContain('Weather: rain');
      for (let i = 0; i < 5; i++) {
        await send(app, `Turn ${i}.`);
        await app.waitForTimeout(400);
      }
      expect(jobs).toBe(5);
      expect((await saved(app)).tracker.text).toContain('Location: the harbour');
    });
    test('three lost connections do not end it; a copy of the chat starts anew', async ({ app }) => {
      let jobs = 0;
      const lost = sse({ choices: [{ delta: { content: 'Loca' } }] });
      await answer(app, (b) => (!isJob(b, 'You keep the scene state') ? say('She smiles.') : ++jobs <= 3 ? lost : jobs === 4 ? say('Location: the harbour') : say('Loca', 'length')));
      await roleplay(app);
      const turns = async (n) => {
        for (let i = 0; i < n; i++) {
          await send(app, `Turn ${i}.`);
          await app.waitForTimeout(400);
        }
      };
      await turns(5);
      expect(jobs).toBe(3); // it waits a few replies
      await turns(1);
      await expect.poll(async () => (await saved(app)).tracker?.text || '').toContain('Location: the harbour');
      expect((await saved(app)).trackerTry).toBeUndefined();
      await turns(4);
      expect(jobs).toBe(7);
      expect((await saved(app)).told).toHaveLength(1);
      await app.click('#menu-btn');
      await app.click('.conv-item.active .conv-more');
      await app.click('#cm-fork');
      const all = () => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result.filter((c) => c.forkOf)))));
      await expect.poll(async () => (await all()).length).toBe(1);
      const copy = (await all())[0];
      expect([copy.told, copy.trackerTry, copy.storyTry]).toEqual([undefined, undefined, undefined]);
    });
  });

  test.describe('on an endpoint with a short Max reply and a short context', () => {
    test.use({ appSettings: { apiKey: '', model: 'pvshort:my-model', providers: [{ id: 'pvshort', name: 'Short', baseUrl: `${MOCK}/v1`, apiKey: 'x', auth: 'bearer', enabled: true, models: 'my-model', context: 4096, maxTokens: 300, tools: false }] } });
    // as vLLM: the answer asked for must fit too
    const room = (b) => b.max_tokens + JSON.stringify(b.messages).length / 4 <= 4096;
    const tooBig = (b) => ({ status: 400, error: `'max_tokens' is too large: ${b.max_tokens}. This model's maximum context length is 4096 tokens` });
    test('a card field and a stage get room, and the reason names Max reply', async ({ app }) => {
      const seen = await answer(app, (b) => (!room(b) ? tooBig(b) : say('<div>Day', 'length')));
      await roleplay(app);
      await app.evaluate(() => (document.querySelector('#cm-stage').click(), document.querySelector('#stage-new').click()));
      await app.fill('#stage-e-wish', 'a day counter');
      await app.click('#stage-e-write');
      await expect(app.locator('#toast')).toContainText('Max reply');
      await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.classList.remove('open')));
      await app.evaluate(() => (document.querySelector('#menu-btn').click(), document.querySelector('#open-personas').click()));
      await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
      await app.click('#ai-edit summary');
      await app.fill('#ai-inst', 'more detail');
      await app.click('#ai-run');
      await expect(app.locator('#ai-status')).toContainText('Max reply');
      expect(seen).toHaveLength(2);
      for (const b of seen) expect(b.max_tokens).toBeGreaterThan(1000);
    });
    test('/polish is not refused for its size', async ({ app }) => {
      await answer(app, (b) => (!room(b) ? tooBig(b) : say('I went to the shop.')));
      await app.fill('#input', '/polish i has went to the shop');
      await app.click('#send-btn');
      await expect(app.locator('#input')).toHaveValue('I went to the shop.');
    });
    test('an endpoint that never says how an answer ended: its answers are whole', async ({ app }) => {
      await answer(app, () => sse({ choices: [{ delta: { content: 'I went to the shop.' } }] }));
      await app.fill('#input', '/polish i has went to the shop');
      await app.click('#send-btn');
      await expect(app.locator('#input')).toHaveValue('I went to the shop.');
    });
  });

  test('a card field rewritten with AI keeps its text', async ({ app }) => {
    await answer(app, () => say('She wears a', 'length'));
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.setInputFiles('#card-file', fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url)));
    await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
    await app.click('#ai-edit summary');
    const before = await app.inputValue('#pc-desc');
    await app.fill('#ai-inst', 'more detail about her clothes');
    await app.click('#ai-run');
    await expect(app.locator('#ai-run')).toBeEnabled();
    await expect(app.locator('#pc-desc')).toHaveValue(before);
    await expect(app.locator('#ai-status')).toContainText('cut off');
  });

  test('a stage changed with AI keeps the page it has', async ({ app }) => {
    await roleplay(app);
    await answer(app, () => say('```html\n<div>Day', 'length'));
    await app.evaluate(() => (document.querySelector('#cm-stage').click(), document.querySelector('#stage-new').click()));
    await app.evaluate(() => (document.querySelector('#stage-e-html').value = '<div>Day 1</div><script>go()</script>'));
    await app.fill('#stage-e-wish', 'a day counter');
    await app.click('#stage-e-write');
    await expect(app.locator('#toast')).toContainText('cut off');
    await expect(app.locator('#stage-e-html')).toHaveValue(/go\(\)/);
  });

  test('a persona prompt written with AI is not called done when the connection ended', async ({ app }) => {
    await answer(app, () => sse({ choices: [{ delta: { content: 'You are a careful' } }] }));
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.click('#persona-new');
    await app.fill('#pe-gen-input', 'a careful editor');
    await app.click('#pe-generate');
    await expect(app.locator('#pe-gen-status')).toContainText('The connection ended');
  });

  test('/polish leaves your words as they are, and says why', async ({ app }) => {
    await answer(app, (b) => (isJob(b, 'You polish a chat message') ? say('I went to the', 'length') : say('ok')));
    await app.fill('#input', '/polish i has went to the shop and bought bread');
    await app.click('#send-btn');
    await expect(app.locator('#toast')).toContainText('cut off');
    await expect(app.locator('#input')).toHaveValue(/i has went to the shop and bought bread/);
  });
});

test.describe('an endpoint whose key was changed', () => {
  test.use({ appSettings: { model: 'pvkey:my-model', providers: [{ id: 'pvkey', name: 'Mine', baseUrl: `${MOCK}/v1`, apiKey: 'old-key-123', auth: 'bearer', enabled: true, models: 'my-model', context: 32768, tools: false }] } });
  test('is asked with the new key at once, also while its model list is slow', async ({ app }) => {
    const keys = [];
    await app.route('**/chat/completions', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      keys.push(route.request().headers().authorization);
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: say('ok') });
    });
    await send(app, 'one');
    await app.route('**/v1/models', () => {}); // no answer
    await app.evaluate(() => (document.querySelector('#open-settings').click(), document.querySelector('#open-providers').click()));
    await app.locator('#prov-list .mcp-item', { hasText: 'Mine' }).locator('button').first().click();
    await app.fill('#pv-key', 'new-key-456');
    await app.click('#pv-save');
    await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
    await send(app, 'two');
    expect(keys).toEqual(['Bearer old-key-123', 'Bearer new-key-456']);
  });
});

test.describe('two models on the Responses API', () => {
  const pv = (id) => ({ id, name: id, baseUrl: `${MOCK}/${id}`, apiKey: 'x', auth: 'bearer', api: 'responses', enabled: true, models: 'deep', context: 32768, tools: false });
  test.use({ appSettings: { model: 'pvone:deep', providers: [pv('pvone'), pv('pvtwo')] } });
  test('the sealed thinking of one is not sent to the other', async ({ app }) => {
    const seen = [];
    await app.route('**/responses', (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const at = route.request().url().includes('pvone') ? 'one' : 'two';
      const body = JSON.parse(route.request().postData());
      const sealed = body.input.filter((x) => x.type === 'reasoning').map((x) => x.encrypted_content);
      seen.push([at, sealed]);
      if (sealed.some((x) => x !== at)) return route.fulfill({ status: 400, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ error: { message: 'The encrypted content for item rs_1 could not be verified.' } }) });
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'text/event-stream' },
        body: sse({ type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: at } }, { type: 'response.output_text.delta', output_index: 1, delta: `By ${at}.` }, { type: 'response.completed', response: { status: 'completed' } }),
      });
    });
    await send(app, 'a');
    await send(app, 'b');
    await pick(app, 'pvtwo:deep');
    await send(app, 'c');
    await expect(last(app)).toContainText('By two.');
    await send(app, 'd');
    expect(seen).toEqual([
      ['one', []],
      ['one', ['one']],
      ['two', []],
      ['two', ['two']], // its own it still gets (it went without for a week)
    ]);
  });
});

test.describe('a server that sends its token counts as text', () => {
  test.use({ appSettings: { prefs: { tools: true, checkWork: false } } });
  test('the line under the reply adds them up as numbers', async ({ app }) => {
    const usage = { choices: [], usage: { prompt_tokens: '1000', completion_tokens: '50' } };
    await answer(app, (b, n) => sse(n === 1 ? { choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'list_files', arguments: '{}' } }] }, finish_reason: 'tool_calls' }] } : { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] }, usage, '[DONE]'));
    await send(app, 'list my files');
    const u = await app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result[0].messages.at(-1).usage.usage))));
    expect(u).toMatchObject({ prompt_tokens: 2000, completion_tokens: 100 });
  });
});

test.describe('an own endpoint that says nothing of pictures', () => {
  const pv = (id, more = {}) => ({ id, name: id, baseUrl: `${MOCK}/v1`, apiKey: 'x', auth: 'bearer', enabled: true, models: 'my-model', context: 32768, tools: true, ...more });
  // pvsees: its Vision switch is on; pvnew: nobody touched the switch
  test.use({ appSettings: { apiKey: '', model: 'pvsees:my-model', providers: [pv('pvsees', { vision: true }), pv('pvnew', { models: 'new-model' })], prefs: { tools: true, checkWork: false, learn: false } } });
  const withPicture = async (app) => {
    await app.setInputFiles('#photo-input', { name: 'cat.png', mimeType: 'image/png', buffer: PNG });
    await expect(app.locator('.attach-chip, #attachments > *').first()).toBeVisible();
    await send(app, 'what is this?');
    await pick(app, 'pvnew:new-model');
  };
  test('gets the picture', async ({ app }) => {
    const seen = await answer(app, () => say('A cat.'));
    await withPicture(app);
    await send(app, 'and its colour?');
    expect(seen.at(-1).model).toBe('new-model');
    expect(JSON.stringify(seen.at(-1).messages)).toContain('image_url');
  });
  test('refuses it: told by its name, from then on, and you are told once', async ({ app }) => {
    const seen = await answer(app, (b) => (b.model === 'new-model' && JSON.stringify(b.messages).includes('image_url') ? { status: 400, error: 'new-model is not a multimodal model' } : say(`Answer by ${b.model}`)));
    await withPicture(app);
    await send(app, 'and its colour?');
    await expect(last(app)).toContainText('Answer by new-model');
    await expect(app.locator('#toast')).toContainText('new-model reads text only: the picture is not sent');
    const before = seen.length;
    await send(app, 'and its name?');
    expect(seen).toHaveLength(before + 1);
    const sent = JSON.stringify(seen.at(-1).messages);
    expect(sent).toContain('which you cannot see: ');
    expect(sent).not.toContain('has them described to you'); // no model here could describe it
  });
});

test.describe('a model that sees, and one picture it cannot take', () => {
  test.use({ appSettings: { model: 'kimi-k3' } });
  test('its refusal is shown; the model is not taken for blind', async ({ app }) => {
    let bad = true;
    const seen = await answer(app, () => (bad ? { status: 400, error: 'This model does not support image input.' } : say('A cat.')));
    await app.setInputFiles('#photo-input', { name: 'cat.png', mimeType: 'image/png', buffer: PNG });
    await expect(app.locator('.attach-chip, #attachments > *').first()).toBeVisible();
    await send(app, 'what is this?');
    await expect(last(app)).toContainText('does not support image input');
    expect(seen).toHaveLength(1);
    bad = false;
    await send(app, 'and now?');
    await expect(last(app)).toContainText('A cat.');
    expect(JSON.stringify(seen.at(-1).messages)).toContain('image_url');
  });
});
