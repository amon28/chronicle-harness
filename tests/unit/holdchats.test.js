import { test, expect } from 'vitest';
import { conversations, holdChats } from '../../src/store.js';

// Settings › Restore: until the app starts again, a scheduled task or a memory being learned saved this page's older copy
// of a chat over the one just merged. (No database here: a write that is let through says so.)
test('while a backup is put back, only the backup writes chats', async () => {
  const c = { id: 'a', messages: [{ role: 'user', content: 'mine' }] };
  await expect(conversations.put(c)).rejects.toThrow(/indexedDB/);
  holdChats();
  await expect(conversations.put(c)).rejects.toThrow('A backup is being put back');
  await expect(conversations.putHead(c)).rejects.toThrow('A backup is being put back');
  await expect(conversations.put(c, 'backup')).rejects.toThrow(/indexedDB/);
});
