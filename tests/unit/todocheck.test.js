import { describe, it, expect } from 'vitest';
import { todoCheckNote } from '../../src/plantools.js';

// Decision 280: a model finishing with open to-do items is sent back once to bring the list in line
describe('the to-do check', () => {
  it('names the open items, the running one marked, and asks for todo_write without repeating the answer', () => {
    const n = todoCheckNote([{ text: 'Find credits', status: 'done' }, { text: 'Fill missing credits', status: 'in_progress' }, { text: 'Write the report', status: 'pending' }]);
    expect(n).toMatch(/^\[To-do check – from the app, not from the user\] You are finishing, but your to-do list still has 2 open items:\n- ▶ Fill missing credits\n- Write the report/);
    expect(n).toMatch(/Call todo_write now/);
    expect(n).toMatch(/keep an item open only if it really is still going/);
    expect(n).toMatch(/Do not repeat your answer/);
  });
  it('nothing to say for an empty list or one that is all done', () => {
    expect(todoCheckNote([])).toBe('');
    expect(todoCheckNote(null)).toBe('');
    expect(todoCheckNote([{ text: 'a', status: 'done' }])).toBe('');
  });
});
