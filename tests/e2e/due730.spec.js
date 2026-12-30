// Decision 730: scheduled tasks, triggers and automation links that meet something else at a bad moment.
import { test, expect } from './helpers.js';

const poll = expect.configure({ timeout: 25000 }).poll; // the first look is 8 s after the start; the machine may be busy
const put = (app, store, ...rows) =>
  app.evaluate(([store, rows]) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction(store, 'readwrite');
      for (const c of rows) tx.objectStore(store).put(c);
      tx.oncomplete = res;
    };
  }), [store, rows]);
const saved = (app, id) => app.evaluate((id) => new Promise((res) => (globalThis.__ocmChatReq(id).onsuccess = (e) => res(e.target.result))), id);
const T = Date.now();
const chat = (id, title, schedules) => ({ id, title, createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: T }, { role: 'assistant', content: 'hello', at: T }], schedules });
const start = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
/** The model's answers wait until the test lets them go. → what was asked, in order */
async function held(app) {
  const asked = [];
  await app.route('**/chat/completions', async (route) => {
    const last = JSON.stringify(route.request().postDataJSON().messages.filter((m) => m.role === 'user').at(-1));
    await new Promise((go) => asked.push({ last, go }));
    await route.continue();
  });
  return asked;
}
const row = (app, text) => app.locator('#sched-list .sched-row', { hasText: text });

test('two checks due at once: the one cancelled, and the one paused, while the first runs do not run', async ({ app }) => {
  const asked = await held(app);
  const check = (n) => ({ id: `st_${n}`, prompt: `look at ${n}`, next: T - 1000, every: 60, quiet: true, created: T });
  await put(app, 'conversations', chat('d1', 'Three checks', [check('one'), check('two'), check('three'), check('four')]));
  await start(app);
  await poll(() => asked.length).toBe(1);
  await app.evaluate(() => document.getElementById('open-sched').click());
  await row(app, 'look at two').locator('button:has-text("Cancel")').click();
  await row(app, 'look at three').locator('.sched-pause').click();
  asked[0].go();
  await poll(() => asked.length).toBe(2);
  expect(asked[1].last).toContain('look at four');
  asked[1].go();
  await poll(async () => (await saved(app, 'd1')).schedules.map((t) => `${t.id} ${t.history?.length || 0}`)).toEqual(['st_one 1', 'st_three 0', 'st_four 1']);
  expect(JSON.stringify((await saved(app, 'd1')).schedDone || [])).not.toContain('look at two');
});

test.describe('recipes', () => {
  test.use({ appSettings: { recipes: ['one', 'two'].map((n) => ({ id: `rc_${n}`, name: `rec-${n}`, text: `---\nname: rec-${n}\ndescription: x\n---\n## Step\nDo step ${n}.` })) } });
  test('two recipes due at once: the one cancelled while the first runs does not run, and does not come back', async ({ app }) => {
    const asked = await held(app);
    const rec = (n) => ({ id: `st_${n}`, prompt: `Recipe rec-${n}`, next: T - 1000, every: 60, recipe: { name: `rec-${n}`, args: {} }, created: T });
    await put(app, 'conversations', chat('d2', 'Two recipes', [rec('one'), rec('two')]));
    await start(app);
    await poll(() => asked.length).toBe(1);
    await app.evaluate(() => document.getElementById('open-sched').click());
    await row(app, 'Recipe rec-two').locator('button:has-text("Cancel")').click();
    asked[0].go();
    await poll(async () => (await saved(app, 'd2')).schedules.map((t) => `${t.id} ${t.history?.[0]?.result}`)).toEqual(['st_one ran its steps']);
    await app.waitForTimeout(1500);
    expect(asked.length).toBe(1);
  });
});

test('a scheduled recipe of the project itself runs in a chat that is not open', async ({ app }) => {
  await put(app, 'conversations', chat('d3', 'Project', [{ id: 'st_p', prompt: 'Recipe morning', next: T - 1000, every: 1440, recipe: { name: 'morning', args: {} }, created: T }]));
  await app.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('workspaces', 'readwrite');
      tx.objectStore('workspaces').put({ id: 'd3', files: { '.chronicle/recipes/morning.md': { data: new TextEncoder().encode('---\nname: morning\ndescription: x\n---\n## Step\nSay good morning.'), mtime: 1 } } });
      tx.oncomplete = res;
    };
  }));
  await start(app);
  await poll(async () => (await saved(app, 'd3')).schedules[0].history?.[0]?.result).toBe('ran its steps');
  expect((await saved(app, 'd3')).messages.some((m) => /Say good morning/.test(m.content))).toBe(true);
});

const watched = (id) => chat(id, 'Watching', [{ id: 'st_w', prompt: 'tell me what is new', next: T - 1000, every: 60, created: T, quiet: true, watch: { kind: 'page', url: 'https://watched.example.com/1' }, seen: { at: T, sig: 'x', text: 'old words' } }]);
for (const how of ['paused', 'deleted'])
  test.describe('watch', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test(`a watch looks while ${how === 'paused' ? 'it is paused' : 'its chat is deleted'}: no model runs`, async ({ app }) => {
    const asked = await held(app);
    let answer;
    await app.route('https://watched.example.com/**', (route) => (answer = () => route.fulfill({ contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: 'new words' })));
    await put(app, 'conversations', watched('d4'));
    await start(app);
    await poll(() => !!answer).toBe(true);
    if (how === 'paused') {
      await app.evaluate(() => document.getElementById('open-sched').click());
      await row(app, 'tell me what is new').locator('.sched-pause').click();
    } else {
      await app.click('#menu-btn');
      app.once('dialog', (d) => d.accept());
      await app.locator('.conv-item', { hasText: 'Watching' }).locator('.conv-more').click();
      await app.click('#cm-delete');
      await expect(app.locator('.conv-title:has-text("Watching")')).toHaveCount(0);
    }
    answer();
    await app.waitForTimeout(2500);
    expect(asked.length).toBe(0);
    if (how === 'paused') expect((await saved(app, 'd4')).schedules[0].seen.text).toBe('old words'); // the change is found when it goes on
  });
  });

test.describe('triggers', () => {
  test.use({ appSettings: { privacy: { notifications: true, apps: ['com.dhl.app'], labels: { 'com.dhl.app': 'DHL' } } } });
  test('a notification that wakes the app while it is starting is not lost', async ({ app }) => {
    await put(app, 'conversations', chat('d5', 'Parcels', [{ id: 'st_n', prompt: 'say when the parcel is here', quiet: true, created: T, when: { notification: { app: 'com.dhl.app', label: 'DHL' } } }]));
    await app.addInitScript(() => {
      if (window !== window.top) return;
      const events = [{ taskId: 'st_n', kind: 'notification', app: 'com.dhl.app', title: 'Parcel', text: 'It is at your door', at: Date.now() }];
      globalThis.__ocmNotify = { status: async () => ({ enabled: true, connected: true, sdk: 34 }), apps: async () => ({ apps: [] }), setConfig: async () => {}, takeEvents: async () => ({ events: events.splice(0) }) };
      // Android keeps the wake-up until the page listens, and hands it over at once
      globalThis.__ocmScheduler = { plan: async () => ({ exact: true }), status: async () => ({ exact: true }), ack: async () => {}, addListener: async (ev, fn) => (setTimeout(() => fn({ due: [] })), { remove() {} }) };
    });
    await start(app);
    await poll(async () => (await saved(app, 'd5')).messages.some((m) => /It is at your door/.test(m.content))).toBe(true);
  });
});

test.describe('several watches', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('the one cancelled, and the one paused, while the first looks are not looked at', async ({ app }) => {
    const seen = [];
    let go;
    await app.route('https://watched.example.com/**', async (route) => {
      const u = route.request().url();
      seen.push(u.at(-1));
      if (u.endsWith('/1')) await new Promise((r) => (go = r));
      await route.fulfill({ contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: 'words' });
    });
    const w = (n) => ({ id: `w${n}`, prompt: `watch ${n}`, next: T - 1000, every: 60, created: T, quiet: true, watch: { kind: 'page', url: `https://watched.example.com/${n}` } });
    await put(app, 'conversations', chat('d6', 'Watches', [w(1), w(2), w(3), w(4)]));
    await start(app);
    await poll(() => !!go).toBe(true);
    await app.evaluate(() => document.getElementById('open-sched').click());
    await row(app, 'watch 2').locator('button:has-text("Cancel")').click();
    await row(app, 'watch 3').locator('.sched-pause').click();
    go();
    await poll(() => seen.includes('4')).toBe(true);
    expect(seen.filter((x) => x === '2' || x === '3')).toEqual([]);
  });
});

test('▶ Run now on a quiet task and on a plain one: both run, once', async ({ app }) => {
  test.setTimeout(120000);
  const asked = [];
  await app.route('**/chat/completions', async (route) => {
    asked.push(JSON.stringify(route.request().postDataJSON().messages.filter((m) => m.role === 'user').at(-1)));
    await route.continue();
  });
  const b = { created: T, next: T + 3600000, every: 1440, runNow: true };
  await put(app, 'conversations', chat('d7', 'Run now', [{ id: 'st_q', prompt: 'QUIET', quiet: true, ...b }, { id: 'st_l', prompt: 'LOUD', ...b }]));
  await start(app);
  const n = (w) => asked.filter((a) => a.includes(w)).length;
  await expect.poll(() => n('LOUD'), { timeout: 70000 }).toBe(1); // at the next look, half a minute later
  expect(n('QUIET')).toBe(1);
});
