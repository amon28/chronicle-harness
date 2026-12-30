import { test, expect, send, lastRequest, offeredTools, closeSheets } from './helpers.js';

// Files on my PC (decision 223): Settings › Connections › Files on my PC checks the computer before keeping it, and the
// assistant gets the pc_* tools while it is connected and not paused. The computer is a stand-in (pc-files.py itself
// is tested in tests/unit/pcfiles.test.js).
test.use({ appSettings: { prefs: { tools: true, lazyTools: false } } });

const fakePc = () => {
  globalThis.__pcCalls = [];
  globalThis.__ocmPcHttp = async (url, o) => {
    globalThis.__pcCalls.push({ url, auth: o.headers.Authorization });
    if (o.headers.Authorization !== 'Bearer s3cret') return { status: 401, body: '{"error":"wrong secret"}' };
    if (url.endsWith('/health')) return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 1, write: false, host: 'laptop', folders: [{ name: 'game' }, { name: 'Documents' }] }) };
    return { status: 404, body: '{"error":"not found"}' };
  };
};

const openCard = async (app) => {
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.click('.set-item[data-page="connect"]');
  if (!(await app.locator('#pcf-box').evaluate((d) => d.open))) await app.click('#pcf-box > summary');
};

test('connect a PC: checked first, then the assistant has its files; paused, it does not', async ({ app, request }) => {
  await app.addInitScript(fakePc);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await expect(app.locator('#pcf-list')).toContainText('No computer connected yet.');

  // a wrong secret is said at once, and nothing is kept
  await app.fill('#pcf-name', 'My laptop');
  await app.fill('#pcf-url', 'http://192.168.1.20:8766');
  await app.fill('#pcf-secret', 'wrong');
  await app.click('#pcf-add');
  await expect(app.locator('#pcf-status')).toContainText('refused the secret');
  await expect(app.locator('#pcf-list')).toContainText('No computer connected yet.');

  await app.fill('#pcf-secret', 's3cret');
  await app.click('#pcf-add');
  await expect(app.locator('#pcf-status')).toContainText('✓ My laptop (laptop) shares game, Documents – read-only');
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('http://192.168.1.20:8766 · shares game, Documents · read-only');
  expect(await app.evaluate(() => globalThis.__pcCalls.map((c) => c.url))).toEqual(['http://192.168.1.20:8766/health', 'http://192.168.1.20:8766/health']);

  await closeSheets(app);
  await send(app, 'what is on my laptop?');
  let req = await lastRequest(request);
  expect(offeredTools(req)).toEqual(expect.arrayContaining(['pc_list', 'pc_search', 'pc_read', 'pc_import', 'pc_write']));
  expect(JSON.stringify(req.messages[0])).toContain('Files on the user\'s computer: \\"My laptop\\" (shares game, Documents; read-only)');

  // paused: kept, but the assistant does not get it
  await openCard(app);
  await app.locator('#pcf-list .pcf-item button[aria-label="Pause"]').click();
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('⏸ My laptop');
  await closeSheets(app);
  await send(app, 'and now?');
  req = await lastRequest(request);
  expect(offeredTools(req)).not.toContain('pc_list');
});

test('a pasted pairing link connects the PC; one with full control says so and the assistant can run commands there', async ({ app, request }) => {
  await app.addInitScript(() => {
    globalThis.__ocmPcHttp = async (url, o) => {
      if (o.headers.Authorization !== 'Bearer k3y') return { status: 401, body: '{"error":"wrong secret"}' };
      if (url.endsWith('/health')) return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 2, write: true, full: true, os: 'Windows 11', host: 'desk', folders: [{ name: 'home' }] }) };
      return { status: 404, body: '{}' };
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await app.fill('#pcf-url', 'chronicle://pc?u=http%3A%2F%2F100.64.1.2%3A8766&s=k3y&n=DESK');
  await app.click('#pcf-add');
  await expect(app.locator('#pcf-status')).toContainText('gives FULL CONTROL');
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('DESK');
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('http://100.64.1.2:8766 · ⚠ FULL CONTROL (any file, runs commands) · Windows 11');
  await closeSheets(app);
  await send(app, 'list my desktop');
  const req = await lastRequest(request);
  expect(offeredTools(req)).toEqual(expect.arrayContaining(['pc_list', 'pc_shell']));
  const shell = req.tools.find((t) => t.function.name === 'pc_shell');
  expect(shell.function.description).toContain('Windows cmd');
  expect(JSON.stringify(req.messages[0])).toContain('FULL CONTROL, Windows 11');
});

test('a link with the Tailscale address: away from home the Tailscale one answers and is kept; both are shown (decision 407)', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__pcCalls = [];
    globalThis.__home = false;
    globalThis.__ocmPcHttp = async (url, o) => {
      globalThis.__pcCalls.push(url);
      if (url.startsWith('http://192.168.') && !globalThis.__home) throw new Error('Network error');
      if (o.headers.Authorization !== 'Bearer k3y') return { status: 401, body: '{"error":"wrong secret"}' };
      if (url.endsWith('/health')) return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 6, write: false, os: 'Windows 11', host: 'desk', folders: [{ name: 'Desktop' }] }) };
      return { status: 404, body: '{}' };
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await app.fill('#pcf-url', 'chronicle://pc?u=http%3A%2F%2F192.168.1.5%3A8766&s=k3y&n=DESK&t=100.101.102.103');
  await app.click('#pcf-add');
  await expect(app.locator('#pcf-status')).toContainText('✓ DESK (desk) shares Desktop');
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('http://100.101.102.103:8766 (in use) · also http://192.168.1.5:8766 · shares Desktop');
  // kept as it is: after a restart the Tailscale address is still the one in use
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('http://100.101.102.103:8766 (in use) · also http://192.168.1.5:8766');
});

const qrShot = async (app, link) => {
  const { execFileSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../../scripts/pc-files.py', import.meta.url));
  const rows = execFileSync('python3', [script, '--qr-matrix', link], { encoding: 'utf8' }).trim().split('\n');
  // like a screenshot of the whole PC screen: 2400×1350, dark, the terminal's QR small in a corner, light on dark
  return app.evaluate((rows) => {
    const c = document.createElement('canvas');
    c.width = 2400;
    c.height = 1350;
    const g = c.getContext('2d');
    g.fillStyle = '#101010';
    g.fillRect(0, 0, c.width, c.height);
    const s = 3;
    const x0 = 160;
    const y0 = 200;
    g.fillStyle = '#e8e8e8';
    rows.forEach((r, y) => [...r].forEach((v, x) => v === '0' && g.fillRect(x0 + x * s, y0 + y * s, s, s)));
    // the quiet zone around it is light too (the terminal draws it with full blocks)
    const n = rows.length;
    g.fillRect(x0 - 4 * s, y0 - 4 * s, (n + 8) * s, 4 * s);
    g.fillRect(x0 - 4 * s, y0 + n * s, (n + 8) * s, 4 * s);
    g.fillRect(x0 - 4 * s, y0, 4 * s, n * s);
    g.fillRect(x0 + n * s, y0, 4 * s, n * s);
    return c.toDataURL('image/png').split(',')[1];
  }, rows);
};

test('a picture of the QR code from the gallery pairs the PC – a whole-screen screenshot of a dark terminal too (decision 409)', async ({ app }) => {
  const link = 'chronicle://pc?u=http%3A%2F%2F192.168.1.5%3A8766&s=k3y&n=DESK&t=100.101.102.103';
  await app.addInitScript(() => {
    globalThis.__ocmPcHttp = async (url, o) => {
      if (o.headers.Authorization !== 'Bearer k3y') return { status: 401, body: '{"error":"wrong secret"}' };
      if (url.endsWith('/health')) return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 6, write: false, host: 'desk', folders: [{ name: 'Desktop' }] }) };
      return { status: 404, body: '{}' };
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await expect(app.locator('#pcf-pick')).toBeVisible();
  const png = await qrShot(app, link);
  await app.setInputFiles('#pcf-pick-input', { name: 'Screenshot.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(app.locator('#pcf-status')).toContainText('✓ DESK (desk) shares Desktop');
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('also');
  // a picture with no QR code in it says so
  const blank = await app.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillRect(0, 0, 300, 200); return c.toDataURL('image/png').split(',')[1]; });
  await app.setInputFiles('#pcf-pick-input', { name: 'cat.png', mimeType: 'image/png', buffer: Buffer.from(blank, 'base64') });
  await expect(app.locator('#pcf-status')).toContainText('No QR code found in that picture');
});

// decision 519: "I don't see the ip and let me rename connections"
test('a connected PC shows its whole address and can be renamed', async ({ app }) => {
  await app.addInitScript(fakePc);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await app.fill('#pcf-name', 'DESKTOP-EXAMPLE');
  await app.fill('#pcf-url', 'http://192.168.1.20:8766');
  await app.fill('#pcf-secret', 's3cret');
  await app.click('#pcf-add');
  const item = app.locator('#pcf-list .pcf-item');
  await expect(item).toContainText('DESKTOP-EXAMPLE');
  // the address is all on screen: not cut off with "…"
  const desc = item.locator('.persona-desc');
  expect(await desc.evaluate((d) => getComputedStyle(d).whiteSpace)).toBe('normal');
  await expect(desc).toBeVisible();
  // rename
  await item.locator('button[aria-label="Rename"]').click();
  await app.fill('#text-input', 'Gaming PC');
  await app.click('#text-ok');
  await expect(item.locator('.persona-title')).toHaveText('Gaming PC');
  // its buttons are icons with names, on a line under the address
  for (const name of ['Test the connection', 'Pause', 'Rename', 'Remove']) await expect(item.locator(`button[aria-label="${name}"]`)).toHaveCount(1);
  const [d, b] = await Promise.all([desc.boundingBox(), item.locator('.conn-acts').boundingBox()]);
  expect(b.y).toBeGreaterThanOrEqual(d.y + d.height - 1);
  // kept
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await expect(app.locator('#pcf-list .pcf-item .persona-title')).toHaveText('Gaming PC');
});

// decision 712: the check takes seconds on a slow network
for (const [how, url, secret] of [['a pasted link', 'chronicle://pc?u=http%3A%2F%2F192.168.1.20%3A8766&s=s3cret&n=DESK', ''], ['address and secret', 'http://192.168.1.20:8766', 's3cret']])
  test(`Connect tapped twice while the computer is slow to answer: one computer, not two (${how})`, async ({ app }) => {
    await app.addInitScript(fakePc);
    await app.addInitScript(() => {
      const now = globalThis.__ocmPcHttp;
      globalThis.__ocmPcHttp = async (...a) => (await new Promise((ok) => setTimeout(ok, 800)), now(...a));
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await openCard(app);
    await app.fill('#pcf-url', url);
    await app.fill('#pcf-secret', secret);
    await app.click('#pcf-add');
    for (const id of ['#pcf-add', '#pcf-pick', '#pcf-scan']) expect(await app.locator(id).isDisabled()).toBe(true); // it is checking
    await app.locator('#pcf-add').evaluate((b) => b.click());
    await expect(app.locator('#pcf-status')).toContainText('✓');
    await app.waitForTimeout(1500);
    await expect(app.locator('#pcf-list .pcf-item')).toHaveCount(1);
    await expect(app.locator('#pcf-add')).toBeEnabled();
  });

test('a picture of the QR code picked twice while the computer is slow to answer: one computer (decision 712)', async ({ app }) => {
  await app.addInitScript(fakePc);
  await app.addInitScript(() => {
    const now = globalThis.__ocmPcHttp;
    globalThis.__ocmPcHttp = async (...a) => (await new Promise((ok) => setTimeout(ok, 3000)), now(...a));
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  const shot = { name: 'Screenshot.png', mimeType: 'image/png', buffer: Buffer.from(await qrShot(app, 'chronicle://pc?u=http%3A%2F%2F192.168.1.20%3A8766&s=s3cret&n=DESK'), 'base64') };
  await app.setInputFiles('#pcf-pick-input', shot);
  await app.setInputFiles('#pcf-pick-input', shot);
  await expect(app.locator('#pcf-status')).toContainText('✓', { timeout: 15000 });
  await app.waitForTimeout(4000);
  await expect(app.locator('#pcf-list .pcf-item')).toHaveCount(1);
  await expect(app.locator('#pcf-pick')).toBeEnabled();
});

test('a pasted link whose computer does not answer stays in its field, with the name, for the next try (decision 712)', async ({ app }) => {
  await app.addInitScript(fakePc);
  await app.addInitScript(() => {
    const now = globalThis.__ocmPcHttp;
    globalThis.__ocmPcHttp = async (...a) => { if (!globalThis.__pcOn) throw new Error('Network error'); return now(...a); };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  const link = 'chronicle://pc?u=http%3A%2F%2F192.168.1.20%3A8766&s=s3cret&n=DESK';
  await app.fill('#pcf-name', 'My laptop');
  await app.fill('#pcf-url', link);
  await app.click('#pcf-add');
  await expect(app.locator('#pcf-status')).toContainText('did not answer');
  await expect(app.locator('#pcf-url')).toHaveValue(link);
  await expect(app.locator('#pcf-name')).toHaveValue('My laptop');
  await app.evaluate(() => (globalThis.__pcOn = true));
  await app.click('#pcf-add');
  await expect(app.locator('#pcf-list .pcf-item')).toContainText('My laptop');
  await expect(app.locator('#pcf-url')).toHaveValue('');
});
