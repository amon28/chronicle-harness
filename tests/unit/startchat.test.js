import { describe, expect, it } from 'vitest';
import { pickFiles, reportText, runStartChat, startChatDefs } from '../../src/startchat.js';
import { CC_TOOLS } from '../../src/cctools.js';
import { SCRIPT_BLOCKED } from '../../src/runscript.js';
import { WRITE_TOOLS } from '../../src/planmode.js';
import { ON_DEMAND } from '../../src/deferred.js';

describe('start_chat (decision 520)', () => {
  it('copies the files and folders it names', () => {
    const files = { 'src/a.js': {}, 'src/lib/b.js': {}, 'notes.md': {}, 'srcx/c.js': {} };
    const r = pickFiles(files, ['/workspace/src', 'notes.md', 'gone.txt']);
    expect(r.paths.sort()).toEqual(['notes.md', 'src/a.js', 'src/lib/b.js']);
    expect(r.missing).toEqual(['gone.txt']);
  });
  it('the note back says what the new chat answered, or why it stopped', () => {
    expect(reportText({ title: 'Tests' }, 'All done.')).toMatch(/^\[Message from the Chronicle app, not from the user\] The chat “Tests” you started with start_chat finished its first reply:\n\nAll done\.$/);
    expect(reportText({ title: 'Tests' }, '', { error: 'rate limited' })).toContain('stopped: rate limited');
    expect(reportText({ title: 'T' }, 'x'.repeat(7000))).toContain('…(cut – the whole answer is in that chat)');
  });
  it('needs a title and a brief, and a chat to start it from', async () => {
    expect((await runStartChat({ title: 'x', task: 'y' }, {})).result).toMatch(/not possible here/);
    expect((await runStartChat({ title: '', task: 'y' }, { startChat: async () => ({}) })).result).toMatch(/needs a title and a task/);
    expect(startChatDefs()[0].function.parameters.required).toEqual(['title', 'task']);
  });
  it('Claude Code gets it; scripts do not; plan mode holds it; it is loaded when needed', () => {
    expect(CC_TOOLS.has('start_chat')).toBe(true);
    expect(SCRIPT_BLOCKED.has('start_chat')).toBe(true);
    expect(WRITE_TOOLS.has('start_chat')).toBe(true);
    expect(ON_DEMAND.has('start_chat')).toBe(true);
  });
});
