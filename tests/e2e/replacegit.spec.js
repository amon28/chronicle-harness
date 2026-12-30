import { test, expect, send } from './helpers.js';

// Restore › Replace on the same phone: the question names the git projects that go, a chat that is in the backup keeps
// the .git and the big files of its Linux folder, one that is not goes with its folder.
/** One chat in a backup and one made after it, each with a git project in Linux; the backup is picked. → { kept, chats, asked } */
async function ready(app, own = false) {
  await app.addInitScript(() => {
    if (window !== top) return; // the app's sandboxed frames have no sessionStorage
    // the chats' Linux folders, in memory – kept over the reload after the restore
    const files = (globalThis.__files = new Map(JSON.parse(sessionStorage.getItem('files') || '[]')));
    const save = () => sessionStorage.setItem('files', JSON.stringify([...files]));
    globalThis.__put = (path, size = 1) => (files.set(path, { size, mtime: 5 }), save());
    const miss = () => Promise.reject(new Error('File does not exist'));
    globalThis.__ocmFiles = {
      mkdir: async () => ({}),
      getUri: async ({ path }) => ({ uri: 'file:///data/' + path }),
      readdir: async ({ path }) => {
        if (globalThis.__hang) await new Promise(() => (globalThis.__asked = path)); // (closed while the chats are written)
        const out = new Map();
        for (const [k, v] of files) if (k.startsWith(path + '/')) {
          const [name, ...more] = k.slice(path.length + 1).split('/');
          out.set(name, more.length ? { name, type: 'directory', size: 0, mtime: 1 } : { name, type: 'file', ...v });
        }
        return out.size ? { files: [...out.values()] } : miss();
      },
      stat: async ({ path }) => (files.has(path) ? { type: 'file', ...files.get(path) } : [...files.keys()].some((k) => k.startsWith(path + '/')) ? { type: 'directory' } : miss()),
      // (__stuck: the app is closed in the middle of it)
      deleteFile: ({ path }) => (globalThis.__stuck ? new Promise(() => (globalThis.__asked = path)) : Promise.resolve((files.delete(path), save()))),
      rmdir: async ({ path }) => {
        for (const k of [...files.keys()]) if (k.startsWith(path + '/')) files.delete(k);
        save();
      },
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await send(app, 'hello kept');
  const chats = () => app.evaluate(() => new Promise((res) => { const q = globalThis.__ocmChatsReq(); q.onsuccess = () => res(q.result.map((c) => c.id)); }));
  const [kept] = await chats();
  const asked = [];
  app.on('dialog', (d) => (asked.push(d.message()), d.accept()));
  const data = async () => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="data"]');
  };
  // own: a history of the app's own git too (Files › Git), which goes on after the backup
  const history = (id, c) => own && app.evaluate(([id, c]) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('kv', 'readwrite');
      t.objectStore('kv').put({ git: { 'refs/heads/main': new TextEncoder().encode(c) } }, 'git:' + id);
      t.oncomplete = () => (q.result.close(), res());
    };
  }), [id, c]);
  await history(kept, 'one');
  await app.evaluate(() => localStorage.setItem('ocm.zz', 'backup'));
  await data();
  const [download] = await Promise.all([app.waitForEvent('download'), app.click('#move-export')]);
  const { readFileSync } = await import('node:fs');
  const buffer = readFileSync(await download.path());
  // the settings go on after the backup too
  await app.evaluate(() => new Promise((res) => {
    localStorage.setItem('ocm.zz', 'later');
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('kv', 'readwrite');
      const g = t.objectStore('kv').get('settings');
      g.onsuccess = () => t.objectStore('kv').put({ ...g.result, zz: 'later' }, 'settings');
      t.oncomplete = () => (q.result.close(), res());
    };
  }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await send(app, 'hello newer');
  const newer = (await chats()).find((id) => id !== kept);
  await app.evaluate(([a, b]) => {
    for (const p of [`${a}/.git/HEAD`, `${a}/src/late.js`, `${b}/.git/HEAD`, `${b}/b.txt`]) globalThis.__put('shell/work/' + p);
    globalThis.__put(`shell/work/${a}/video.mp4`, 40 * 1024 * 1024);
  }, [kept, newer]);
  await history(kept, 'two');
  await history(newer, 'three');
  asked.length = 0;
  await app.setInputFiles('#backup-file', { name: 'b.zip', mimeType: 'application/zip', buffer });
  await expect(app.locator('#restore-info')).toContainText('1 chats');
  return { kept, chats, asked, buffer };
}
/** An entry of the settings and one of the app's small storage: '' and 'backup' as in the backup, or 'later'. */
const now = (app) => app.evaluate(() => new Promise((res) => {
  const q = indexedDB.open('chronicle');
  q.onsuccess = () => {
    const g = q.result.transaction('kv').objectStore('kv').get('settings');
    g.onsuccess = () => (q.result.close(), res([g.result?.zz || '', localStorage.getItem('ocm.zz')]));
  };
}));
const inLinux = (app) => app.evaluate(() => [...globalThis.__files.keys()].sort());

test('Replace says which git projects go, and keeps the git of a chat the backup has', async ({ app }) => {
  const { kept, chats, asked } = await ready(app);
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-replace')]);
  await app.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
  expect(await now(app)).toEqual(['', 'backup']);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('2 chats have a git project in the Linux folder. 1 is in the backup: commits and files over 32 MB stay');
  expect(asked[0]).toMatch(/1 is not in the backup and will be deleted with all commits: “[^”]+”\./);
  expect(await chats()).toEqual([kept]);
  expect(await inLinux(app)).toEqual([`shell/work/${kept}/.git/HEAD`, `shell/work/${kept}/video.mp4`]);
});

test('the app closed before the Linux folders were done: the next start does the rest', async ({ app }) => {
  const { kept, chats } = await ready(app);
  expect(await now(app)).toEqual(['later', 'later']);
  await app.evaluate(() => (globalThis.__stuck = true));
  await app.click('#restore-replace');
  await expect.poll(() => app.evaluate(() => globalThis.__asked)).toBe(`shell/work/${kept}/src/late.js`);
  expect(await inLinux(app)).toHaveLength(5); // nothing gone yet
  expect(await now(app)).toEqual(['', 'backup']); // the settings and the rest are there already
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  expect(await chats()).toEqual([kept]);
  await expect(app.getByText('The restore the app was closed in is finished now.')).toBeVisible({ timeout: 15000 });
  await expect.poll(() => inLinux(app), { timeout: 15000 }).toEqual([`shell/work/${kept}/.git/HEAD`, `shell/work/${kept}/video.mp4`]);
});

test('the app closed while the chats were written: the next start says so, once it was seen no more', async ({ app }) => {
  const { asked, buffer } = await ready(app);
  await app.evaluate(() => (globalThis.__hang = true));
  await app.click('#restore-replace');
  await expect.poll(() => app.evaluate(() => globalThis.__asked)).toBeTruthy();
  asked.length = 0;
  await app.reload();
  await expect.poll(() => asked.join(), { timeout: 15000 }).toContain('did not get to its end. Some chats may be the backup\'s and others this phone\'s');
  expect(await inLinux(app)).toHaveLength(5);
  expect(await now(app)).toEqual(['later', 'later']);
  await app.waitForTimeout(500); // its mark goes after the message
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(2500); // the look is 1.5 s after the start
  expect(asked).toHaveLength(1);
  // no automatic backup of the mixed state, which would push out a good one, until a restore got to its end
  const half = () => app.evaluate(() => JSON.parse(localStorage.getItem('ocm.backupMarks') || '{}').half);
  expect(await half()).toBe(true);
  await app.setInputFiles('#backup-file', { name: 'b.zip', mimeType: 'application/zip', buffer });
  await expect(app.locator('#restore-info')).toContainText('1 chats');
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-merge')]);
  expect(await half()).toBe(false);
});

test('Replace says whose history of Files › Git becomes the older one, and whose goes', async ({ app }) => {
  const { kept, asked } = await ready(app, true);
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-replace')]);
  await app.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
  expect(asked[0]).toMatch(/Files › Git: the history of “[^”]*” becomes the backup's\. Commits made there since the backup, if any, are lost\./);
  expect(asked[0]).toMatch(/Files › Git: the history of “[^”]*” is deleted: not in the backup\./);
  const left = await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const s = q.result.transaction('kv').objectStore('kv'), k = s.getAllKeys(), v = s.getAll();
      v.onsuccess = () => (q.result.close(), res(k.result.map((x, i) => [x, v.result[i]]).filter(([x]) => String(x).startsWith('git:')).map(([x, h]) => [x, new TextDecoder().decode(h.git['refs/heads/main'])])));
    };
  }));
  expect(left).toEqual([['git:' + kept, 'one']]);
});
