// Decision 614: the Image Studio's history goes into a backup only when asked, under names of its own, apart from the
// chats' pictures – and comes back from there.
import { describe, it, expect, vi } from 'vitest';

const db = vi.hoisted(() => {
  const table = () => ({ all: async () => [], get: async () => null, put: async () => {}, remove: async () => {}, clear: async () => {}, ids: async () => [], keys: async () => [] });
  // a chat's picture and one of the history's: both under "pic:", as in the app
  const pics = new Map([['ocmpicaaaa', 1]]);
  return { conversations: table(), workspaces: table(), art: { ...table(), read: async () => null }, kvMove: { keys: async () => [], get: async () => null }, pics: { keys: async () => [...pics.keys()], get: async () => null, put: async () => {} } };
});
vi.mock('../../src/store.js', () => db);

import { unzipSync, strFromU8 } from 'fflate';
import { buildBackup, readBackupFile } from '../../src/backup.js';

const rec = { id: '0lq2k3abc01', at: 1700000000000, type: 'image/png', params: { prompt: 'a lighthouse' }, file: 'pictures/0lq2k3abc01-7.png' };
async function* history() {
  yield [rec.file, new Uint8Array([137, 80, 78, 71]), 'Saving the picture history… 1 of 2'];
  yield ['pictures/gone.png', null, 'Saving the picture history… 2 of 2'];
  yield ['history.json', new TextEncoder().encode(JSON.stringify({ pictures: [rec, { file: '../../evil' }, { file: 'pictures/missing.png' }] })), ''];
}

describe('the picture history in a backup', () => {
  it('is not in one unless asked', async () => {
    const { zip, stats } = await buildBackup({});
    expect(Object.keys(unzipSync(zip)).some((n) => n.startsWith('pictures/') || n === 'history.json')).toBe(false);
    expect(stats.history).toBeUndefined();
  });
  it('is in it when asked, counted, and a picture that cannot be read is said', async () => {
    const said = [];
    const { zip, stats } = await buildBackup({}, { history, onProgress: (t) => said.push(t) });
    expect(stats).toMatchObject({ history: 1, picturesUnread: 1 });
    expect(said).toContain('Saving the picture history… 1 of 2');
    const all = unzipSync(zip);
    expect(strFromU8(all['backup.json'])).toContain('"conversations":[]');
    expect(Object.keys(all).filter((n) => n.startsWith('pics/'))).toEqual([]); // never among the chats' pictures
    const back = await readBackupFile(new Blob([zip]));
    expect(back.history.pictures.map((r) => r.file)).toEqual([rec.file]); // only what is really there
    expect([...(await back.history.get(rec.file))]).toEqual([137, 80, 78, 71]);
  });
});
