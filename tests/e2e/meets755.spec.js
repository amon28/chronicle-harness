import { readFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
import { test, expect, send, closeSheets } from './helpers.js';
import { writePngText } from '../../src/cards.js';

// Decision 755: where the parts of round 7 meet: a full phone, the open chat of each side, a start, an import, a merge. The free number is made up.
const says = (page) => page.addInitScript(() => {
  if (globalThis.origin !== 'null' && sessionStorage.__free) globalThis.__ocmModelStore = { free: async () => ({ freeBytes: sessionStorage.__free * 1048576 }) };
});
/** So much is free from now on, also after the next start, and the app has asked. */
const free = async (app, mb) => {
  await app.evaluate((mb) => { sessionStorage.__free = mb; globalThis.__ocmModelStore = { free: async () => ({ freeBytes: sessionStorage.__free * 1048576 }) }; document.dispatchEvent(new Event('visibilitychange')); }, mb);
  await app.waitForTimeout(300);
};
const again = async (app) => { await app.reload(); await app.waitForSelector('body[data-ready="1"]'); await app.waitForTimeout(1200); };
const words = (app) => app.inputValue('#input');
const chats = (app) => app.evaluate(() => new Promise((res) => { globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result.map((c) => c.messages.map((m) => m.content).join('|'))); }));
const kv = (app, key) => app.evaluate((key) => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').get(key); r.onsuccess = () => (q.result.close(), res(r.result ?? null)); }; }), key);
const type = async (app, text) => { await app.fill('#input', text); await app.waitForTimeout(900); };
const paste = async (app, name) => { await app.setInputFiles('#file-input', { name, mimeType: 'text/plain', buffer: Buffer.from('what is in ' + name) }); await expect(app.locator('#attachments')).toContainText(name); await app.waitForTimeout(900); };
const openFirst = async (app) => { await app.click('#menu-btn'); await app.locator('#conv-list .conv-item').first().click(); await app.waitForTimeout(500); };

test('a message sent on a full phone: your words are in its box again after a start, and only while they are not in the chat', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 20);
  await send(app, 'my long and careful words');
  await again(app);
  await openFirst(app);
  expect(await words(app)).toContain('my long and careful words');
  await free(app, 900);
  await send(app, 'sent now');
  await again(app);
  await openFirst(app);
  expect(await words(app)).toBe('');
});
test('…and saved by itself once there is room: nothing in the box', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 20);
  await send(app, 'my long and careful words');
  await free(app, 900);
  await expect.poll(async () => (await chats(app)).join()).toContain('my long and careful words');
  await app.waitForTimeout(500);
  await again(app);
  await openFirst(app);
  expect(await words(app)).toBe('');
  expect((await chats(app)).length).toBe(1);
});
test('…with a file that was attached before the phone was full', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await paste(app, 'list.txt');
  await free(app, 20);
  await send(app, 'read my list');
  await app.waitForTimeout(900);
  await again(app);
  await openFirst(app);
  expect(await words(app)).toContain('read my list');
  await expect(app.locator('#attachments')).toContainText('list.txt');
});
test('a chat begun on a full phone: what you sent, what was in its box and what was attached wait for the next new chat', async ({ app }) => {
  await says(app);
  await paste(app, 'list.txt');
  await free(app, 20);
  await send(app, 'my long and careful words');
  await type(app, 'and what I wanted to add');
  await again(app);
  expect(await words(app)).toBe('my long and careful words\n\nand what I wanted to add');
  await expect(app.locator('#attachments')).toContainText('list.txt');
  await again(app); // (still there, once)
  expect(await words(app)).toBe('my long and careful words\n\nand what I wanted to add');
});
test('…also what was attached, when you had begun another new chat before the app was closed', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await app.evaluate(() => document.querySelector('#drawer-new').click());
  await paste(app, 'list.txt');
  await free(app, 40);
  await send(app, 'read my list');
  await app.evaluate(() => document.querySelector('#drawer-new').click());
  await app.waitForTimeout(1500);
  await again(app);
  expect(await words(app)).toBe('read my list');
  await expect(app.locator('#attachments')).toContainText('list.txt');
  await again(app);
  await expect(app.locator('#attachments')).toContainText('list.txt');
  await app.locator('#attachments button').last().click(); // taken out: it does not come back
  await app.waitForTimeout(900);
  await again(app);
  await expect(app.locator('#attachments')).not.toContainText('list.txt');
});
test('a file that is not sent goes along to another new chat on a full phone, and is there after a start', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await app.evaluate(() => document.querySelector('#drawer-new').click());
  await paste(app, 'list.txt');
  await free(app, 40);
  await app.evaluate(() => document.querySelector('#drawer-new').click());
  await app.waitForTimeout(1500);
  await expect(app.locator('#attachments')).toContainText('list.txt');
  await again(app);
  await expect(app.locator('#attachments')).toContainText('list.txt');
  await free(app, 900); // stored in its new place: once, and the old record is gone
  await app.waitForTimeout(3500);
  await again(app);
  await expect(app.locator('#attachments')).toContainText('list.txt');
  expect(await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').getAllKeys(); r.onsuccess = () => (q.result.close(), res(r.result.filter((k) => String(k).startsWith('box:')).length)); }; }))).toBe(1);
});
test('…also when you went to the other side before the app was closed', async ({ app }) => {
  await says(app);
  await free(app, 20);
  await send(app, 'my long and careful words');
  await type(app, 'and what I wanted to add');
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.waitForTimeout(700);
  await again(app);
  const all = JSON.stringify([await words(app), await kv(app, 'unsent')]);
  for (const w of ['my long and careful words', 'and what I wanted to add']) expect(all).toContain(w);
});
test('…but not those of a chat you deleted', async ({ app }) => {
  await says(app);
  await free(app, 20);
  await send(app, 'to be forgotten');
  app.on('dialog', (d) => d.accept());
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item .conv-more').first().click();
  await app.click('#cm-delete');
  await app.waitForTimeout(800);
  await app.click('#confirm-ok, #cs-yes', { timeout: 1000 }).catch(() => {});
  await app.waitForTimeout(8000); // (its Undo is over)
  await again(app);
  expect(JSON.stringify([await words(app), await kv(app, 'unsent')])).not.toContain('to be forgotten');
});

const card = (name) => ({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(writePngText(new Uint8Array(readFileSync(new URL('./fixtures/seraphina.png', import.meta.url))), { ccv3: null, chara: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', data: { name, description: `${name} keeps the lighthouse.`, first_mes: 'The door opens.' } })).toString('base64') })) });
test('a card imported on a full phone: its picture is saved with the character once there is room', async ({ app }) => {
  await says(app);
  await free(app, 12);
  await app.setInputFiles('#card-file', card('Avery'));
  await app.waitForTimeout(1500);
  await free(app, 900);
  const it = async () => (await kv(app, 'settings'))?.personas?.find((p) => p.name === 'Avery');
  await expect.poll(async () => !!(await it())).toBe(true);
  await expect.poll(async () => !!(await kv(app, 'art:' + (await it()).id))).toBe(true);
});
test('…also when there is room for characters only: 40 MB, after a fall from 900', async ({ app }) => {
  await says(app);
  await free(app, 900);
  await app.waitForTimeout(1200);
  await free(app, 40);
  await app.setInputFiles('#card-file', card('Avery'));
  const it = async () => (await kv(app, 'settings'))?.personas?.find((p) => p.name === 'Avery');
  await expect.poll(async () => !!(await it()), { timeout: 15000 }).toBe(true);
  await expect.poll(async () => !!(await kv(app, 'art:' + (await it()).id)), { timeout: 10000 }).toBe(true);
});
test('a character whose picture was lost: importing its card again brings the picture back, and nothing else changes', async ({ app }) => {
  await app.setInputFiles('#card-file', card('Avery'));
  const it = async () => (await kv(app, 'settings'))?.personas?.find((p) => p.name === 'Avery');
  await expect.poll(async () => !!(await it())).toBe(true);
  const id = (await it()).id;
  await app.evaluate((k) => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = () => (q.result.close(), res()); }; }), 'art:' + id);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.setInputFiles('#card-file', card('Avery'));
  await expect(app.locator('#choose-title')).toHaveText('You already have Avery');
  await expect.poll(async () => !!(await kv(app, 'art:' + id))).toBe(true);
  expect((await kv(app, 'settings')).personas.filter((p) => p.name === 'Avery')).toHaveLength(1);
});
test('your characters are still saved with 35 MB free, when chats are not', async ({ app }) => {
  await says(app);
  await free(app, 35);
  await app.setInputFiles('#card-file', card('Avery'));
  await expect.poll(async () => (await kv(app, 'settings'))?.personas?.some((p) => p.name === 'Avery')).toBe(true);
  await closeSheets(app);
  await send(app, 'not in the database');
  expect((await chats(app)).join()).not.toContain('not in the database');
});
test('a chat file imported on a full phone: said not to be there, and not there later by itself', async ({ app }) => {
  await says(app);
  const file = { name: 'c.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'chronicle-chat', version: 1, chat: { id: 'x', title: 'theirs', personaId: 'general', messages: [{ role: 'user', content: 'imported words' }] } })) };
  await free(app, 20);
  await app.setInputFiles('#st-file', file);
  await expect(app.locator('#toast')).toContainText('c.json: ');
  await free(app, 900);
  await app.waitForTimeout(3000);
  expect((await chats(app)).filter((t) => t.includes('imported words')).length).toBe(0);
  await app.setInputFiles('#st-file', file);
  await expect.poll(async () => (await chats(app)).filter((t) => t.includes('imported words')).length).toBe(1);
});

const backup = { name: 'b.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', version: 1, exportedAt: '2026-01-01T00:00:00Z', settings: { personas: [], memories: [] }, conversations: [{ id: 'b1', title: 'theirs', createdAt: 1, updatedAt: 5, personaId: 'general', messages: [{ role: 'user', content: 'from the backup' }] }] })) })) };
const merge = async (app) => { await app.setInputFiles('#backup-file', backup); await expect(app.locator('#restore-merge')).toBeVisible(); };
test('a chat that is only on the screen is saved before a merge starts the app again', async ({ app }) => {
  await says(app);
  await free(app, 20);
  await send(app, 'my long and careful words');
  await free(app, 50); // (less than it waits for by itself)
  await merge(app);
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-merge')]);
  await app.waitForSelector('body[data-ready="1"]');
  const all = (await chats(app)).join();
  expect(all).toContain('my long and careful words');
  expect(all).toContain('from the backup');
});
test('…and when it cannot be saved, nothing is merged and it stays on the screen', async ({ app }) => {
  await says(app);
  const said = [];
  app.on('dialog', (d) => (said.push(d.message()), d.accept()));
  await free(app, 20);
  await send(app, 'my long and careful words ' + 'and more '.repeat(90000));
  await merge(app);
  await free(app, 48.5); // (enough for the backup, and not for this chat)
  await app.evaluate(() => void (globalThis.__same = true));
  await app.click('#restore-merge');
  await expect(app.locator('#toast')).toContainText('could not be saved yet');
  expect(said).toEqual([]);
  await app.waitForTimeout(1500);
  expect(await app.evaluate(() => globalThis.__same)).toBe(true);
  await expect(app.locator('.msg.user')).toContainText('my long and careful words');
  expect((await chats(app)).join()).not.toContain('from the backup');
  await free(app, 900);
  await expect.poll(async () => (await chats(app)).join()).toContain('my long and careful words');
});
