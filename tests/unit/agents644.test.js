import { describe, expect, it } from 'vitest';
import { canCallModel, hasUsableModel } from '../../src/models.js';
import { crossTools, listModelsText } from '../../src/cctools.js';
import { latestVersion } from '../../src/ccupdate.js';
import { phoneAgent } from '../../src/phoneagents.js';
import { CODEX_ID } from '../../src/codex.js';
import { rpTestReport } from '../../src/creatortools.js';
import { KINDS } from '../../src/errorlog.js';

// Decision 644: what worked for Claude Code and not for Codex or Antigravity
describe('the other agents, as Claude Code', () => {
  it('a job set to one of their models can run without an OpenCode Go key', () => {
    expect(canCallModel({}, [], 'codex:gpt-neo')).toBe(true);
    expect(canCallModel({}, [], 'agy:default')).toBe(true);
    expect(canCallModel({}, [], 'claude-code:opus')).toBe(true);
    expect(canCallModel({}, [], 'glm-5.3')).toBe(false);
    expect(hasUsableModel({}, [], [['Codex', []]])).toBe(true);
  });
  it('ask_model’s list tells the agent who it is and whose limits it uses', () => {
    const agent = phoneAgent(CODEX_ID);
    const said = crossTools({ delegate: true, agent }).find((t) => t.name === 'list_models').description;
    expect(said).toContain('never your ChatGPT account, which you run on');
    expect(said).not.toContain('Claude subscription');
    expect(crossTools({ delegate: true }).find((t) => t.name === 'list_models').description).toContain('never your own Claude subscription');
    const models = [{ id: 'm1', name: 'M1' }];
    expect(listModelsText(models, 'm1', { agent })).toContain('None of these uses your ChatGPT account: you, Codex, run on that.');
    expect(listModelsText(models, 'm1', { agent })).not.toContain('Claude Code');
    expect(listModelsText(models, 'm1')).toContain('you, Claude Code, run on that');
  });
  it('asks the npm registry for the newest Codex', async () => {
    const asked = [];
    const r = await latestVersion({ http: async (u) => (asked.push(u), { status: 200, body: '{"version":"0.200.0"}' }), now: 5, pkg: '@openai/codex' });
    expect(asked).toEqual(['https://registry.npmjs.org/@openai/codex/latest']);
    expect(r).toEqual({ version: '0.200.0', at: 5 });
  });
  it('a test reply says who made it, and the error log has a kind for each', () => {
    const text = rpTestReport({ character: 'Mira', preset: 'P', model: 'codex:gpt-neo', by: 'Codex', account: "your ChatGPT account's limits", maxFrom: 'x', runs: [], samplers: {}, card: {}, fields: {}, lengthSays: [], trims: {}, prompt: { chars: 0, messages: 1, parts: [] } });
    expect(text).toContain("Made by Codex on your ChatGPT account's limits");
    expect(text).not.toContain('Claude');
    expect(KINDS).toMatchObject({ claudecode: 'Claude Code', antigravity: 'Antigravity', codex: 'Codex' });
  });
});
