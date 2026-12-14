import { test, expect } from './helpers.js';

// decision 506: a preset field left to Standard showed blank on the preset page, and the next save wrote the blank into
// the preset – Standard's author's note, prefill… stopped applying to every chat using it
test.use({ appSettings: { prefs: { rpNote: 'STANDARD NOTE', rpNoteDepth: 2 }, rpPresets: [{ id: 'rpp_x', name: 'Imported', rpPhi: 'IMPORTED PHI' }] } });

test('a preset field left to Standard shows Standard’s value and keeps following it', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="rppreset"]');
  await app.selectOption('#rp-preset-sel', 'rpp_x');
  await expect(app.locator('#pref-phi')).toHaveValue('IMPORTED PHI');
  await expect(app.locator('#pref-rp-note')).toHaveValue('STANDARD NOTE');
  await expect(app.locator('#pref-rp-note-depth')).toHaveValue('2');
  await app.fill('#pref-phi', 'IMPORTED PHI 2');
  // to Standard (the preset is saved on the way), change Standard's note, and back
  await app.selectOption('#rp-preset-sel', '');
  await expect(app.locator('#pref-phi')).not.toHaveValue('IMPORTED PHI 2');
  await app.fill('#pref-rp-note', 'STANDARD NOTE CHANGED');
  await app.selectOption('#rp-preset-sel', 'rpp_x');
  await expect(app.locator('#pref-phi')).toHaveValue('IMPORTED PHI 2');
  await expect(app.locator('#pref-rp-note')).toHaveValue('STANDARD NOTE CHANGED'); // still Standard's, not a frozen copy
  // a field changed on the preset's page is its own from then on
  await app.fill('#pref-rp-note', 'PRESET NOTE');
  await app.selectOption('#rp-preset-sel', '');
  await expect(app.locator('#pref-rp-note')).toHaveValue('STANDARD NOTE CHANGED');
  await app.selectOption('#rp-preset-sel', 'rpp_x');
  await expect(app.locator('#pref-rp-note')).toHaveValue('PRESET NOTE');
});
