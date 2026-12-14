import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 499: the context meter counts the tools as the request sends them – a persona's single tools, and the
// ones waiting in load_tools – not every tool of every group that is on.
const CREATOR = ['test_roleplay_reply', 'edit_persona', 'edit_lorebook', 'picture_settings', 'list_personas', 'read_persona', 'save_character', 'save_lorebook', 'save_persona', 'shortcuts', 'manage_mcp'];
const toolsPart = async (app) => {
  await app.click('#ctx-btn');
  const row = app.locator('#ctx-rows .ctx-row', { hasText: 'Tool instructions' });
  const t = (await row.locator('.ctx-num').innerText()).replace(/[~,]/g, '').trim();
  await app.evaluate(() => document.querySelector('#ctx-sheet [data-close]')?.click());
  return /K$/i.test(t) ? Math.round(parseFloat(t) * 1000) : Number(t);
};
const persona = (picks) => ({ id: 'p_ila', name: 'Ila (light)', prompt: 'You are Ila.', tools: true, ...(picks ? { toolPicks: { off: CREATOR } } : {}) });
// the four measurements and their comparison in one worker, in this order
test.describe.configure({ mode: 'serial' });
const sizes = {};
for (const lazy of [false, true])
  for (const picks of [false, true])
    test.describe(`load_tools ${lazy ? 'on' : 'off'}, ${picks ? 'one creator tool' : 'all of them'}`, () => {
      test.use({ appSettings: { prefs: { tools: true, lazyTools: lazy }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), persona(picks)], defaultPersonaId: 'p_ila' } });
      test('the meter counts what is sent', async ({ app }) => {
        await app.fill('#input', 'hi');
        sizes[`${lazy}/${picks}`] = await toolsPart(app);
        expect(sizes[`${lazy}/${picks}`]).toBeGreaterThan(0);
      });
    });
test.describe('compared', () => {
  test('one creator tool counts less than all twelve, and less still with load_tools', () => {
    expect(Object.keys(sizes)).toHaveLength(4);
    // all twelve sent in full: about 8–9K tokens more than one
    expect(sizes['false/false'] - sizes['false/true']).toBeGreaterThan(6000);
    // with load_tools the twelve wait there: nearly the same either way, and far less than sent in full
    expect(Math.abs(sizes['true/false'] - sizes['true/true'])).toBeLessThan(1500);
    expect(sizes['true/false']).toBeLessThan(sizes['false/false'] - 6000);
  });
});
