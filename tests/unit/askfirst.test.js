import { describe, it, expect } from 'vitest';
import { asksFirst, isWriteCall } from '../../src/planmode.js';
import { argsOf, cleanArgs, parseArgs } from '../../src/toolargs.js';

describe('🛡 Ask first: which calls wait for an OK', () => {
  it('asks for the plain write tools, as before', () => {
    for (const n of ['write_file', 'edit_file', 'apply_patch', 'delete_file', 'shell', 'run_python', 'browser', 'schedule_task', 'save_tool', 'phone_write']) expect(asksFirst(n, '{}')).toBe(true);
  });
  it('asks for calls that run saved code or reach outside, which plan mode already treats as changes', () => {
    expect(asksFirst('tool_cleanup', '{}')).toBe(true); // a saved Python tool
    expect(asksFirst('mcp_github__create_issue', '{"title":"x"}')).toBe(true);
    expect(asksFirst('mod_dice__roll', {})).toBe(true);
    expect(asksFirst('memory', '{"action":"delete","id":"m_1"}')).toBe(true);
    expect(asksFirst('saved_tools', { action: 'delete', name: 'x' })).toBe(true);
  });
  it('reads the arguments as the runner does: text around them hides nothing (decision 602)', () => {
    const call = '{"command":"touch a"}';
    const quiet = '{"action":"kill","job_id":"job_1"}';
    for (const w of [(s) => '```json\n' + s + '\n```', (s) => s + '<|end|>', (s) => 'Here: ' + s]) {
      expect(asksFirst('shell_job', w(quiet))).toBe(true);
      expect(argsOf(w(call))).toEqual({ command: 'touch a' });
      expect(cleanArgs(w(call))).toBe(call);
      expect(parseArgs(w(call))).toEqual({ command: 'touch a' });
    }
    expect(cleanArgs('{"command":"cut o')).toBe('{"command":"cut o'); // unreadable: the tool says what is wrong
    expect(argsOf('{"command":"cut o')).toEqual({});
    expect(argsOf(undefined)).toEqual({});
  });
  it('never asks for reading', () => {
    for (const [n, a] of [['read_file', '{"path":"a"}'], ['list_files', '{}'], ['web_search', '{"query":"x"}'], ['memory', '{"action":"list"}'], ['memory', ''], ['saved_tools', '{"action":"read","name":"x"}'], ['location', '{}'], ['contacts', '{}'], ['run_script', '{"code":"1"}']]) expect(asksFirst(n, a)).toBe(false);
  });
  it('a shell command that only looks neither asks nor is blocked in plan mode (decision 401)', () => {
    for (const c of ['ls -la', 'git status && git diff', "sed -n '1,40p' src/app.js", 'grep -rn TODO . | head']) {
      expect(asksFirst('shell', JSON.stringify({ command: c })), c).toBe(false);
      expect(isWriteCall('shell', { command: c }), c).toBe(false);
    }
    for (const c of ['touch a', "sed -i 's/a/b/' x", 'npm install', 'ls > list.txt']) expect(asksFirst('shell', { command: c }), c).toBe(true);
    expect(asksFirst('shell', { command: 'ls', restart: true })).toBe(true); // restarting the shell kills what runs in it
    expect(asksFirst('shell_job', { action: 'poll', job_id: 'job_1' })).toBe(false);
    expect(asksFirst('shell_job', '{"action":"kill","job_id":"job_1"}')).toBe(true);
  });
  it('leaves the two that ask in their own way alone', () => {
    expect(isWriteCall('delegate', { tools: 'full' })).toBe(true);
    expect(asksFirst('delegate', '{"tools":"full","task":"x"}')).toBe(false); // each of the helper's calls is asked
    expect(asksFirst('calendar', '{"action":"add","title":"x","start":"2026-11-20"}')).toBe(false); // shows its own question every time
  });
  it('survives arguments that are not JSON', () => {
    expect(asksFirst('write_file', '{"path":')).toBe(true);
    expect(asksFirst('read_file', '{"path":')).toBe(false);
  });
});

import { isWriteCall as iwc505 } from '../../src/planmode.js';
describe('pc_job kill (decision 505)', () => {
  it('counts as a write, like shell_job kill; polling does not', () => {
    expect(iwc505('pc_job', { action: 'kill' })).toBe(true);
    expect(iwc505('pc_job', { action: 'poll' })).toBe(false);
    expect(iwc505('shell_job', { action: 'kill' })).toBe(true);
  });
});

import { planAnswer } from '../../src/planmode.js';
import { applySnippet } from '../../src/snippets.js';
describe('plan answers and snippets (decision 512)', () => {
  it('"Approve, but …" is a change asked for; a bare approve or reject is what it says', () => {
    expect(planAnswer('Approve, but use TypeScript instead', {}).plan).toMatchObject({ status: 'revise', feedback: 'Approve, but use TypeScript instead' });
    expect(planAnswer('Rejected step 3 – change it', {}).plan.status).toBe('revise');
    expect(planAnswer('approve', {}).plan.status).toBe('approved');
    expect(planAnswer('Approved!', {}).plan.status).toBe('approved');
    expect(planAnswer('reject', {}).plan.status).toBe('rejected');
  });
  it('a snippet takes $ patterns in what you typed as they are', () => {
    expect(applySnippet({ text: 'Fix this: {{text}}' }, "echo $$ and s/a/$&$&/ $' $`")).toBe("Fix this: echo $$ and s/a/$&$&/ $' $`");
  });
});
