import { test, expect } from './helpers.js';

// decision 606: what another app shared but the phone could not hand over is named, not dropped without a word
test('a shared file that was left out is named with the reason', async ({ app }) => {
  await app.evaluate(() => globalThis.__ocmOnShare({ text: 'A look at this', files: [], skipped: [{ name: 'film.zip', why: 'more than 40 MB shared at once' }] }));
  await expect(app.locator('#share-sheet')).toHaveClass(/open/);
  await expect(app.locator('#share-preview')).toContainText('Not taken over: film.zip (more than 40 MB shared at once)');
});

test('when nothing of a share could be read, the reason is said', async ({ app }) => {
  await app.evaluate(() => globalThis.__ocmOnShare({ files: [], skipped: [{ name: 'film.zip', why: 'more than 40 MB shared at once' }] }));
  await expect(app.locator('#toast')).toContainText('film.zip (more than 40 MB shared at once)');
  await expect(app.locator('#share-sheet')).not.toHaveClass(/open/);
});

test('Remove Linux says so when it could not be removed whole', async ({ app }) => {
  app.on('dialog', (d) => d.accept());
  await app.evaluate(() => {
    globalThis.__ocmShell = {
      status: async () => ({ installed: true }),
      uninstall: async () => {
        throw new Error('Part of Linux could not be removed');
      },
      addListener: async () => ({ remove() {} }),
    };
    return document.querySelector('#term-remove').onclick();
  });
  await expect(app.locator('#toast')).toContainText('Part of Linux could not be removed');
});
