import { describe, expect, it } from 'vitest';
import { sumProgress, todoCount, workProgress, workWords } from '../../src/worknotice.js';

describe('the Live Update of running work (decision 610)', () => {
  it('shows a share for bytes and steps for a picture, and only when they are known', () => {
    expect(workProgress('download', { done: 450, total: 1000 })).toEqual({ short: '45%', progress: 450, max: 1000 });
    expect(workProgress('download', { done: 9999, total: 10000 }).short).toBe('99%');
    expect(workProgress('download', { done: 12, total: 10 })).toEqual({ short: '100%', progress: 10, max: 10 });
    expect(workProgress('image', { done: 4, total: 20 })).toEqual({ short: '4/20', progress: 4, max: 20 });
    expect(workProgress('image', { done: 1000, total: 1000 }).short).toBe('100%');
    expect(workProgress('download', { done: 5, total: 0 })).toEqual({ short: 'Loading' });
    expect(workProgress('image', null)).toEqual({ short: 'Image' });
  });
  it('adds downloads up only when every size is known', () => {
    expect(sumProgress([{ done: 1, total: 4 }, { done: 0, total: 6 }])).toEqual({ done: 1, total: 10 });
    expect(sumProgress([{ done: 1, total: 4 }, { done: 3 }])).toBe(null);
    expect(sumProgress([])).toBe(null);
  });
  it('a reply has words and no progress; its own list is a count', () => {
    expect(workWords()).toEqual({ short: 'Writing', more: '' });
    expect(workWords({ agent: true }).short).toBe('Working');
    expect(workWords({ chats: 3 }).short).toBe('3 chats');
    const todo = todoCount([{ status: 'done' }, { status: 'in_progress' }, { status: 'pending' }]);
    expect(workWords({ agent: true, todo })).toEqual({ short: '1/3', more: '1 of 3 on its list done' });
    expect(todoCount([{ status: 'done' }, { status: 'done' }])).toBe(null);
    expect(todoCount([{ status: 'pending' }])).toBe(null);
    expect(todoCount(undefined)).toBe(null);
  });
  it('every short text fits the status bar whole', () => {
    const all = [workWords(), workWords({ agent: true }), workWords({ chats: 9 }), workWords({ chats: 12 }), workWords({ todo: { done: 100, total: 1000 } }), workProgress('transcribe'), workProgress('image', { done: 100, total: 1000 }), workProgress('x')];
    for (const x of all) expect(x.short.length).toBeLessThanOrEqual(7);
  });
});
