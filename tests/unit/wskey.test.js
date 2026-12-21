import { describe, it, expect, afterEach } from 'vitest';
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
});
