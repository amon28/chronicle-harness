// The home-screen widget's content (decision 616): only what is shown, never a private chat.
import { expect, it } from 'vitest';
import { chatOf, lastLine, widgetData } from '../../src/widgetdata.js';

const now = 1000;
const say = (content, x = {}) => ({ role: 'assistant', content, ...x });
const convs = [
  { id: 'a', title: 'News', updatedAt: 1, schedules: [{ next: 5000, prompt: 'Look for\nnews' }, { next: 900, prompt: 'past' }] },
  { id: 'b', title: 'Secret', temp: true, updatedAt: 9, personaId: 'p', schedules: [{ next: 2000, prompt: 'hush' }], messages: [say('temp words')] },
  { id: 'c', title: 'Locked', locked: true, updatedAt: 8, personaId: 'p', schedules: [{ next: 3000, prompt: 'hush' }], messages: [say('locked words')] },
  { id: 'd', title: 'Story', updatedAt: 5, personaId: 'p', messages: [say('Old'), say('*She smiles.* **Hello**, you 🙂'), { role: 'user', content: 'hi' }, say('', { error: 'x' }), say('half', { streaming: true })] },
  { id: 'e', title: 'Older', updatedAt: 2, personaId: 'p', messages: [say('no')] },
  { id: 'g', title: 'Group', updatedAt: 7, personaId: 'p', group: { ids: ['p'] }, messages: [say('group')] },
];
const o = { convs, unseen: new Set(['a', 'b', 'c', 'd']), current: 'd', personas: [{ id: 'p', name: 'Mira' }], now };

it('tasks to come, in order, without the private chats', () => {
  expect(widgetData([{ kind: 'task' }], o)).toEqual({ tasks: [{ at: 5000, title: 'News', what: 'Look for news', conv: 'a' }] });
});
it('new replies, not of the chat on screen', () => {
  expect(widgetData([{ kind: 'unread' }], o)).toEqual({ unread: [{ title: 'News', conv: 'a' }] });
});
it('a character’s last line, plain, from their latest chat that is not private', () => {
  expect(chatOf(convs, 'p').id).toBe('d');
  const d = widgetData([{ kind: 'char', id: 'p' }, { kind: 'char', id: 'gone' }], o);
  expect(d).toEqual({ chars: { p: { name: 'Mira', line: 'She smiles. Hello, you', conv: 'd' }, gone: { line: 'This character was deleted', conv: '' } } });
  expect(lastLine({ messages: [say('x'.repeat(500))] })).toHaveLength(220);
  expect(lastLine(null)).toBe('');
});
it('nothing of a private chat, whatever is on the home screen; nothing at all without a widget', () => {
  const all = JSON.stringify(widgetData([{ kind: 'task' }, { kind: 'unread' }, { kind: 'char', id: 'p' }], o));
  for (const w of ['hush', 'Secret', 'Locked', 'temp words', 'locked words']) expect(all).not.toContain(w);
  expect(widgetData([], o)).toEqual({});
});
