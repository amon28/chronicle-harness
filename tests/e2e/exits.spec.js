import { test, expect } from './helpers.js';

// Decision 406: why the app stopped last time (Android's record, and its screen's WebView ending) goes into the
// error log once, at start.
test('the reasons Chronicle stopped are put in the error log once', async ({ app }) => {
  await app.addInitScript((now) => {
    globalThis.__ocmPhone = {
      lastExits: async () => ({ exits: [{ at: now - 60000, reason: 3, status: 0, importance: 100, rssKb: 1572864, process: 'dev.chronicle.app', desc: '' }], screen: `${now - 120000} memory` }),
    };
  }, Date.now());
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const log = () => app.evaluate(() => (JSON.parse(localStorage.getItem('ocm.errlog') || '[]') || []).map((e) => e.text || e.message || JSON.stringify(e)).join('\n'));
  await expect.poll(log, { timeout: 10000 }).toContain('Android closed it to free memory. It was in front and held 1.5 GB.');
  expect(await log()).toContain("Chronicle's screen (its WebView) was ended by Android to free memory");
  // started again: nothing new, nothing said twice
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(5000);
  expect((await log()).match(/to free memory\. It was in front/g)).toHaveLength(1);
});

// Decision 411: the Java stack trace the app noted goes with Android's "it crashed"; a call that failed without closing
// the app is logged when you come back to the app.
test('a crash carries its Java cause, and a caught failure is logged on coming back', async ({ app }) => {
  await app.addInitScript((now) => {
    const trace = 'java.lang.RuntimeException: java.lang.NullPointerException: x\n\tat com.getcapacitor.Bridge.lambda$callPluginMethod$0(Bridge.java:769)\nCaused by: java.lang.NullPointerException: x\n\tat dev.chronicle.app.ModelStorePlugin.wipe(ModelStorePlugin.java:188)';
    globalThis.__ocmJava = [{ at: now - 60500, thread: 'CapacitorPlugins', process: 'dev.chronicle.app', caught: false, trace }];
    globalThis.__ocmPhone = {
      lastExits: async () => ({ exits: [{ at: now - 60000, reason: 4, status: 0, importance: 100, rssKb: 112640, process: 'dev.chronicle.app', desc: 'crash' }], screen: '', java: globalThis.__ocmJava }),
    };
  }, Date.now());
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const log = () => app.evaluate(() => (JSON.parse(localStorage.getItem('ocm.errlog') || '[]') || []).map((e) => e.text || e.message || JSON.stringify(e)).join('\n'));
  await expect.poll(log, { timeout: 10000 }).toContain('it crashed. It was in front and held 110 MB. Android: crash. Cause: java.lang.RuntimeException');
  expect(await log()).toContain('(thread CapacitorPlugins) at ModelStorePlugin.wipe(ModelStorePlugin.java:188)');
  // a failure caught on the plugin thread while the app ran on: said when the app is shown again
  await app.evaluate(() => {
    globalThis.__ocmJava.unshift({ at: Date.now(), thread: 'CapacitorPlugins', caught: true, trace: 'java.lang.IllegalStateException: boom\n\tat dev.chronicle.app.LocalDreamPlugin.stop(LocalDreamPlugin.java:5)' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(log, { timeout: 5000 }).toContain('stopped before it could close the app: java.lang.IllegalStateException: boom');
  expect((await log()).match(/Cause: java\.lang\.RuntimeException/g)).toHaveLength(1);
});
