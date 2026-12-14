import { beforeEach, describe, expect, it } from 'vitest';
import { _resetBg, allLive, anyBgLive, bgFromText, bgOf, endConvTasks, noteTask, onBgChange } from '../../src/ccbg.js';
import { readUpdate } from '../../src/acp.js';

describe("Claude Code's background tasks (decision 284)", () => {
  beforeEach(() => _resetBg());

  it("reads a backgrounded command from its result", () => {
    expect(bgFromText('Command running in background with ID: bx7. Output is being written to: /tmp/t/bx7.output')).toEqual({ id: 'bx7', out: '/tmp/t/bx7.output' });
    expect(bgFromText('Command did not complete within its 120s timeout and was moved to the background (ID: baogah2gb). Output is being written to: /tmp/x/baogah2gb.output. You will be notified')).toEqual({ id: 'baogah2gb', out: '/tmp/x/baogah2gb.output' });
    expect(bgFromText('total 4\ndrwx------ 2 root root')).toBe(null);
  });

  it('reads the adapter\'s task updates', () => {
    expect(readUpdate({ sessionUpdate: 'async_task_spawned', asyncTaskId: 'bx7', name: 'Background task', taskType: 'shell', description: 'python3 a.py', canStop: true, toolCallId: 't1', outputFilePath: '/o' }).task).toEqual({ id: 'bx7', state: 'running', name: 'Background task', type: 'shell', desc: 'python3 a.py', canStop: true, toolCallId: 't1', out: '/o' });
    expect(readUpdate({ sessionUpdate: 'async_task_state_update', asyncTaskId: 'bx7', state: 'completed', summary: 'exit 0' }).task).toEqual({ id: 'bx7', state: 'completed', summary: 'exit 0' });
    expect(readUpdate({ sessionUpdate: 'async_task_progress', asyncTaskId: 'bx7', lastToolName: 'Bash' }).task).toEqual({ id: 'bx7', lastTool: 'Bash' });
    expect(readUpdate({ sessionUpdate: 'async_task_spawned' })).toEqual({});
  });

  it('one task whether first seen in its result or reported; ends, and leaves the list after 20 minutes', () => {
    let n = 0;
    onBgChange(() => n++);
    noteTask('c1', 's1', { id: 'bx7', toolCallId: 't1', desc: 'python3 a.py', type: 'shell', fromText: true, reported: false }, 1000);
    expect(bgOf('c1', 1000)[0].reported).toBe(false);
    noteTask('c1', 's1', { id: 'bx7', state: 'running', toolCallId: 't1', canStop: true }, 2000);
    expect(bgOf('c1', 2000)).toHaveLength(1);
    expect(bgOf('c1', 2000)[0].reported).toBe(true);
    expect(anyBgLive(2000)).toBe(true);
    expect(allLive(2000).map((x) => x.convId)).toEqual(['c1']);
    noteTask('c1', 's1', { id: 'bx7', state: 'completed' }, 5000);
    expect(bgOf('c1', 5000)[0].endedAt).toBe(5000);
    expect(anyBgLive(5000)).toBe(false);
    expect(bgOf('c1', 5000 + 21 * 60000)).toEqual([]);
    expect(n).toBe(3);
  });

  it('a task reported under another id than its result said is merged by its tool call', () => {
    noteTask('c1', 's1', { id: 'b1', toolCallId: 't9', fromText: true, reported: false }, 1);
    noteTask('c1', 's1', { id: 'task-77', toolCallId: 't9', state: 'running' }, 2);
    expect(bgOf('c1', 2).map((t) => t.id)).toEqual(['task-77']);
  });

  it('one never said to end is dropped after 3 hours; a closed session ends its tasks', () => {
    noteTask('c1', 's1', { id: 'b1', fromText: true, reported: false }, 0);
    expect(bgOf('c1', 3 * 3600000 + 1)).toEqual([]);
    noteTask('c2', 's2', { id: 'b2', state: 'running' });
    endConvTasks('c2');
    expect(bgOf('c2')[0].state).toBe('stopped');
  });
});

import { endSessionTasks, noteTask as nt508, bgOf as bo508, bgLive as bl508 } from '../../src/ccbg.js';
describe('a session closed or replaced (decision 508)', () => {
  it('ends the reported tasks it ran, in whichever chat, and leaves other sessions’ tasks running', () => {
    nt508('c508', 'sOld', { id: 't1', reported: true });
    nt508('c508', 'sNew', { id: 't2', reported: true });
    endSessionTasks('sOld');
    const ts = bo508('c508');
    expect(bl508(ts.find((t) => t.id === 't1'))).toBe(false);
    expect(bl508(ts.find((t) => t.id === 't2'))).toBe(true);
  });
});
