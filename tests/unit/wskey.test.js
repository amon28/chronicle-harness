import { describe, it, expect, afterEach, vi } from 'vitest';
import { getWorkspace, getWorkspaceById, sweepShots } from '../../src/sandbox.js';
import { workspaces } from '../../src/store.js';
import { setWorkspaceOf, workDir, phoneDir, wsKey } from '../../src/shellfs.js';

// decision 546: a chat that works in another chat's workspace gets that chat's folders
describe('which workspace a chat works in', () => {
  afterEach(() => setWorkspaceOf((id) => id));
  it('is its own until it points at another, and the folders follow', () => {
    expect(workDir('chat-b')).toBe('work/chat-b');
    setWorkspaceOf((id) => (id === 'chat-b' ? 'chat-a' : id));
    expect(wsKey('chat-b')).toBe('chat-a');
    expect(workDir('chat-b')).toBe('work/chat-a');
    expect(phoneDir('chat-b')).toBe('phone/chat-a');
    expect(workDir('chat-c')).toBe('work/chat-c');
  });
  it('falls back to the chat itself when nothing is known', () => {
    setWorkspaceOf(() => '');
    expect(wsKey('x')).toBe('x');
  });
  // decision 559: whoever goes over every workspace (Storage, the Files page, the screenshots' clean-up) means each by its own id
  it('a workspace asked for by its own id is that one, wherever the chat works now', async () => {
    const recs = { 'own-1': { id: 'own-1', files: { 'mine.txt': { data: new Uint8Array(1), mtime: 1 }, 'output/screenshots/old.png': { data: new Uint8Array(1), mtime: 1 } } }, 'other-1': { id: 'other-1', files: { 'theirs.txt': { data: new Uint8Array(1), mtime: 1 } } } };
    vi.spyOn(workspaces, 'get').mockImplementation(async (id) => recs[id] || null);
    vi.spyOn(workspaces, 'ids').mockImplementation(async () => Object.keys(recs));
    setWorkspaceOf((id) => (id === 'own-1' ? 'other-1' : id));
    expect(Object.keys((await getWorkspace('own-1')).files)).toEqual(['theirs.txt']);
    expect(Object.keys((await getWorkspaceById('own-1')).files)).toContain('mine.txt');
    expect(await sweepShots(1000, 1e9)).toBe(1);
    expect(Object.keys((await getWorkspaceById('own-1')).files)).toEqual(['mine.txt']);
    vi.restoreAllMocks();
  });
});
