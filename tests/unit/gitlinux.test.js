import { describe, expect, it } from 'vitest';
import { parseGitLog } from '../../src/shell.js';

describe("the chat's Linux git, as the panel reads it (decision 288)", () => {
  it('no repository', () => {
    expect(parseGitLog('')).toEqual({ repo: false });
  });
  it('branch, uncommitted files and commits (a tab in a message is kept)', () => {
    expect(parseGitLog('@@GIT\n@@BRANCH dev\n@@DIRTY 0\n@@C\tab12cd3\t1764600000\tFix\tthe tab\n')).toEqual({ repo: true, branch: 'dev', dirty: 0, commits: [{ oid: 'ab12cd3', at: 1764600000000, message: 'Fix\tthe tab' }] });
  });
});
