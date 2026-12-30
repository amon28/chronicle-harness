// Decision 730: a slow answer of the MCP registry does not take the place of a newer search's.
import { test, expect } from './helpers.js';

test('the list shows what was searched last, also when an earlier search answers after it', async ({ app }) => {
  await app.route('https://registry.modelcontextprotocol.io/**', async (route) => {
    const q = new URL(route.request().url()).searchParams.get('search');
    if (q === 'slow') await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ json: { servers: [{ server: { name: `io.example/${q}`, title: `Server for ${q}`, version: '1.0.0', remotes: [{ type: 'streamable-http', url: `https://${q}.example/mcp` }] } }] } }).catch(() => {});
  });
  const search = (q) => app.evaluate((q) => ((document.querySelector('#mcp-reg-q').value = q), document.querySelector('#mcp-reg-go').click()), q);
  const shown = () => app.evaluate(() => document.querySelector('#mcp-reg-list').textContent);
  await search('slow');
  await search('quick');
  await expect.poll(shown).toContain('Server for quick');
  await app.waitForTimeout(3200);
  expect(await shown()).toContain('Server for quick');
  expect(await shown()).not.toContain('Server for slow');
});
