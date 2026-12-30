import { describe, it, expect } from 'vitest';
import { AcpClient, readUpdate } from '../../src/acp.js';
import { ccModelEntries, ccModelFor, ccModelId, ccNameOf, ccValueOf, effortStep, isCcModelId, keptModels, mapEffort, mergeModelCache, modelStep, parseResetText, parseUsageMarkdown, quietIn, quietText, readConfig, routeToClaudeCode, runsModel, usageSummary, withEarlierTurns } from '../../src/ccmodels.js';

// Claude Code as models in the picker (decision 165). Fixtures have the shapes @agentclientprotocol/claude-agent-acp
// 0.107.0 builds (session-config-options.js buildConfigOptions, session-model.js buildModelConfigOption,
// session-effort.js buildEffortConfigOption, usage-markdown.js formatUsageResponse – the markdown below is that
// function's real output for the given numbers, made with TZ=UTC / TZ=Europe/Berlin / TZ=America/Los_Angeles).
const mode = { id: 'mode', name: 'Mode', description: 'Session permission mode', category: 'mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Default' }, { value: 'plan', name: 'Plan' }] };
const model = (current = 'default') => ({ id: 'model', name: 'Model', description: 'AI model to use', category: 'model', type: 'select', currentValue: current, options: [{ value: 'default', name: 'Default (recommended)', description: 'Opus 4.8 · Most capable' }, { value: 'sonnet', name: 'Sonnet', description: 'Sonnet 4.6 · Everyday tasks' }, { value: 'haiku', name: 'Haiku', description: 'Haiku 4.5 · Fastest' }] });
const effort = (current = 'default', levels = ['low', 'medium', 'high', 'xhigh', 'max']) => ({ id: 'effort', name: 'Effort', description: 'Available effort levels for this model', category: 'thought_level', type: 'select', currentValue: current, options: [{ value: 'default', name: 'Default' }, ...levels.map((l) => ({ value: l, name: l[0].toUpperCase() + l.slice(1) }))] });
const opusConfig = [mode, model('default'), effort()];
const haikuConfig = [mode, model('haiku')]; // Haiku has no effort option at all

const USAGE_UTC =
  '## Usage\n\n> Claude max subscription usage\n\n### Limits\n\n**5-hour limit** — **32%** · Resets Nov 14, 3:00 PM UTC\n\n`██████░░░░░░░░░░░░░░`\n\n**Weekly · all models** — **61.5%** · Resets Nov 18, 9:00 AM UTC\n\n`████████████░░░░░░░░`\n\n**Weekly · Opus** — **12%** · Resets Nov 18, 9:00 AM UTC\n\n`██░░░░░░░░░░░░░░░░░░`\n\n**Weekly · Sonnet** — **0%**\n\n`░░░░░░░░░░░░░░░░░░░░`\n\n---\n\n### This session\n\n| Cost | API time | Active |\n|:--|:--|:--|\n| $0.00 | 0s | 1s |\n\n| Breakdown | Tokens |\n|:--|--:|\n| Input | 0 |\n| Output | 0 |\n| Cache read | 0 |\n| Cache write | 0 |';
const USAGE_SCOPED =
  '## Usage\n\n> Claude max subscription usage\n\n### Limits\n\n**5-hour limit** — **32%** · Resets Nov 14, 4:00 PM GMT+1\n\n`██████░░░░░░░░░░░░░░`\n\n**Weekly · all models** — **61.5%** · Resets Nov 18, 10:00 AM GMT+1\n\n`████████████░░░░░░░░`\n\n**Weekly · Opus\\_4 \\[1m\\]** — **40%** · Resets Nov 18, 10:00 AM GMT+1\n\n`████████░░░░░░░░░░░░`\n\n---\n\n### This session\n\n| Cost | API time | Active |\n|:--|:--|:--|\n| $0.00 | 0s | 1s |';
const NOW = Date.UTC(2026, 10, 14, 12, 0);

describe('Claude Code models from configOptions', () => {
  it('reads the model select and the effort select of the current model', () => {
    const c = readConfig(opusConfig);
    expect(c.models.map((m) => m.value)).toEqual(['default', 'sonnet', 'haiku']);
    expect(c.models[1]).toEqual({ value: 'sonnet', name: 'Sonnet', description: 'Sonnet 4.6 · Everyday tasks' });
    expect(c.model).toBe('default');
    expect(c.effort).toEqual({ current: 'default', levels: ['low', 'medium', 'high', 'xhigh', 'max'], hasDefault: true });
    expect(readConfig(haikuConfig).effort).toBeNull();
    expect(readConfig(undefined)).toEqual({ models: [], model: null, effort: null });
  });
  it('reads grouped select options too', () => {
    const grouped = [{ ...model('sonnet'), options: [{ group: 'g', name: 'Main', options: model().options.slice(0, 2) }, model().options[2]] }];
    expect(readConfig(grouped).models.map((m) => m.value)).toEqual(['default', 'sonnet', 'haiku']);
  });
  it('keeps the list and each model’s effort levels between sessions; the picker shows them as cc: models', () => {
    let cache = mergeModelCache(null, opusConfig);
    cache = mergeModelCache(cache, haikuConfig);
    expect(cache.effort).toEqual({ default: ['low', 'medium', 'high', 'xhigh', 'max'], haiku: [] });
    const list = ccModelEntries(cache);
    expect(list.map((m) => m.id)).toEqual(['cc:default', 'cc:sonnet', 'cc:haiku']);
    expect(list[0].capabilities.reasoning).toEqual({ supported: true, effort: ['low', 'medium', 'high', 'xhigh', 'max'] });
    expect(list[2].capabilities.reasoning.supported).toBe(false);
    expect(list.every((m) => m.source === 'claudecode')).toBe(true);
  });
  it('shows one "default model" entry before any session told it the list', () => {
    const list = ccModelEntries(null);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: 'cc:default', name: 'Claude Code – default model', placeholder: true });
  });
  it('model ids', () => {
    expect(ccModelId('opus')).toBe('cc:opus');
    expect(isCcModelId('cc:opus')).toBe(true);
    expect(isCcModelId('glm-5.3')).toBe(false);
    expect(ccValueOf('cc:sonnet[1m]')).toBe('sonnet[1m]');
  });
});

describe('effort', () => {
  const e = readConfig(opusConfig).effort;
  it('maps the 🧠 chip to the adapter’s levels', () => {
    expect(mapEffort('high', e)).toBe('high');
    expect(mapEffort(undefined, e)).toBe('default');
    expect(mapEffort('default', e)).toBe('default');
    expect(mapEffort('minimal', e)).toBe('low');
    expect(mapEffort('max', { current: 'default', levels: ['low', 'medium', 'high'], hasDefault: true })).toBe('high');
    expect(mapEffort('weird', e)).toBe('default');
    expect(mapEffort('high', null)).toBeNull();
  });
  it('steps: the model first, then the effort as the new model offers it', () => {
    expect(modelStep(opusConfig, 'sonnet')).toEqual(['model', 'sonnet']);
    expect(modelStep(opusConfig, 'default')).toBeNull();
    expect(modelStep(opusConfig, 'gone-model')).toBeNull();
    expect(effortStep(opusConfig, 'high')).toEqual(['effort', 'high']);
    expect(effortStep([mode, model(), effort('high')], 'high')).toBeNull();
    expect(effortStep([mode, model(), effort('high')], undefined)).toEqual(['effort', 'default']);
    expect(effortStep(haikuConfig, 'high')).toBeNull();
  });
});

describe('routing a chat by its model', () => {
  const ready = { ready: true, agentId: 'acp_claude_phone' };
  it('a chat that picked Claude Code goes to it; a normal chat does not', () => {
    expect(ccModelFor({ messages: [], acp: { agentId: 'acp_claude_phone', cc: true, model: 'sonnet' } }, {}, ready)).toBe('sonnet');
    expect(ccModelFor({ messages: [{ role: 'user', content: 'x' }] }, { ccPick: 'sonnet' }, ready)).toBeNull();
    expect(ccModelFor({ messages: [], acp: { agentId: 'acp_pc1' } }, { ccPick: 'sonnet' }, ready)).toBeNull();
    // the card's "Claude Code (phone)" chat: its own default model
    expect(ccModelFor({ messages: [], acp: { agentId: 'acp_claude_phone' } }, {}, ready)).toBe('default');
  });
  it('a new roleplay whose preset names a Claude Code model starts on it (decision 388)', () => {
    const conv = { messages: [{ role: 'assistant', content: 'Hi', greeting: true }] };
    const rp = { ...ready, follow: false, preset: 'opus' };
    expect(ccModelFor(conv, {}, rp)).toBe('opus');
    expect(ccModelFor(conv, { ccPick: 'haiku' }, rp)).toBe('opus'); // the preset's, not the last pick of other chats
    // a model picked by hand in the chat beats the preset's, as it does for normal models (decision 303)
    expect(ccModelFor({ ...conv, modelPin: 'glm-5.3' }, {}, rp)).toBeNull();
    // a chat that already went on with a normal model stays with it; a group never goes; not before Claude Code is set up
    expect(ccModelFor({ messages: [...conv.messages, { role: 'user', content: 'x' }] }, {}, rp)).toBeNull();
    expect(ccModelFor(conv, {}, { ...rp, rp: true })).toBeNull();
    expect(ccModelFor(conv, {}, { ...rp, ready: false })).toBeNull();
    // one picked in the chat (its acp) wins over the preset
    expect(ccModelFor({ ...conv, acp: { agentId: 'acp_claude_phone', cc: true, model: 'sonnet' } }, {}, rp)).toBe('sonnet');
    expect(routeToClaudeCode(conv, {}, rp)).toBe(true);
    expect(conv.acp).toEqual({ agentId: 'acp_claude_phone', cc: true, model: 'opus' });
  });
  it('a new chat follows the last pick, only while Claude Code is set up and not in roleplay', () => {
    const conv = { messages: [{ role: 'assistant', content: 'Hi', greeting: true }] };
    expect(ccModelFor(conv, { ccPick: 'haiku' }, ready)).toBe('haiku');
    expect(ccModelFor(conv, { ccPick: 'haiku' }, { ...ready, ready: false })).toBeNull();
    expect(ccModelFor(conv, { ccPick: 'haiku' }, { ...ready, rp: true })).toBeNull();
    // decision 238: a roleplay does not follow other chats' pick – but one picked in it (its acp) stays on Claude Code
    expect(ccModelFor(conv, { ccPick: 'haiku' }, { ...ready, follow: false })).toBeNull();
    expect(ccModelFor({ ...conv, acp: { agentId: 'acp_claude_phone', cc: true, model: 'sonnet' } }, {}, { ...ready, follow: false })).toBe('sonnet');
    expect(ccModelFor(conv, { ccPick: null }, ready)).toBeNull();
    expect(routeToClaudeCode(conv, { ccPick: 'haiku' }, ready)).toBe(true);
    expect(conv.acp).toEqual({ agentId: 'acp_claude_phone', cc: true, model: 'haiku' });
    const normal = { messages: [] };
    expect(routeToClaudeCode(normal, {}, ready)).toBe(false);
    expect(normal.acp).toBeUndefined();
  });
  it('a chat switched to Claude Code gives the new session the chat so far', () => {
    const t = withEarlierTurns([{ role: 'assistant', content: 'Hello', greeting: true }, { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], 'now');
    // the greeting is the story's opening and goes first (decision 281: without it Claude Code wrote an opening of its own)
    expect(t).toBe("Earlier in this chat (before you joined it, for context):\n\nAssistant (the story's opening – already written, continue from it): Hello\n\nUser: a\n\nAssistant: b\n\n---\n\nnow");
    const first = withEarlierTurns([{ role: 'assistant', content: 'Astra glances up and grins.', greeting: true }], 'A-Astra?! I brought a poster.', undefined, { userName: 'Alex', charName: 'Astra' });
    expect(first).toMatch(/^Earlier in this chat \(before you joined it, for context\):\n\nAstra \(the story's opening – already written, continue from it\): Astra glances up and grins\.\n\n---\n\nA-Astra\?! I brought a poster\.$/);
    expect(withEarlierTurns([], 'now')).toBe('now');
    expect(withEarlierTurns([{ role: 'user', content: 'x'.repeat(50) }], 'q', 10)).toContain('…xxxxxxxxxx\n\n---\n\nq');
  });
});

describe('subscription usage from /usage', () => {
  it('reads every window with its reset time (UTC)', () => {
    const u = parseUsageMarkdown(USAGE_UTC, NOW);
    expect(u.windows).toEqual([
      { key: '5h', label: '5-hour limit', pct: 32, resetsAt: Date.UTC(2026, 10, 14, 15, 0) },
      { key: 'week', label: 'Weekly · all models', pct: 61.5, resetsAt: Date.UTC(2026, 10, 18, 9, 0) },
      { key: 'opus', label: 'Weekly · Opus', pct: 12, resetsAt: Date.UTC(2026, 10, 18, 9, 0) },
      { key: 'sonnet', label: 'Weekly · Sonnet', pct: 0, resetsAt: null },
    ]);
    expect(usageSummary(u, ': ', NOW)).toBe('5 h: 32% · week: 62%');
    expect(usageSummary(u, ' ', NOW)).toBe('5 h 32% · week 62%');
  });
  it('model-scoped windows, escaped names, a GMT+1 Linux', () => {
    const u = parseUsageMarkdown(USAGE_SCOPED, NOW);
    expect(u.windows.map((w) => [w.key, w.label, w.pct])).toEqual([['5h', '5-hour limit', 32], ['week', 'Weekly · all models', 61.5], ['model', 'Weekly · Opus_4 [1m]', 40]]);
    expect(u.windows[0].resetsAt).toBe(Date.UTC(2026, 10, 14, 15, 0));
  });
  it('reset times in other zones and across the new year', () => {
    expect(parseResetText('Nov 14, 7:00 AM PST', NOW)).toBe(Date.UTC(2026, 10, 14, 15, 0));
    expect(parseResetText('Nov 14, 8:30 PM GMT+5:30', NOW)).toBe(Date.UTC(2026, 10, 14, 15, 0));
    expect(parseResetText('Nov 14, 3:00 PM UTC', NOW)).toBe(Date.UTC(2026, 10, 14, 15, 0));
    expect(parseResetText('Jan 2, 12:00 AM UTC', Date.UTC(2026, 11, 30))).toBe(Date.UTC(2027, 0, 2, 0, 0));
    expect(parseResetText('Nov 14, 3:00 PM Mars/Base', NOW)).toBeNull();
    expect(parseResetText('soon', NOW)).toBeNull();
  });
  it('nothing for an answer without limits (API key sign-in, an error, another shape)', () => {
    expect(parseUsageMarkdown('## Usage\n\n### This session\n\n| Cost |', NOW)).toBeNull();
    expect(parseUsageMarkdown('', NOW)).toBeNull();
    expect(usageSummary(null)).toBe('');
  });
  it('never carries account details', () => {
    const u = parseUsageMarkdown(USAGE_UTC + '\n\nuser@example.com · Org Name', NOW);
    expect(JSON.stringify(u)).not.toMatch(/example\.com|Org Name|max subscription/);
  });
});

describe('ACP client: config options', () => {
  function bridge() {
    const events = [];
    const sent = [];
    let wake = null;
    const push = (m) => (events.push(m), wake?.());
    const agent = (m) => {
      sent.push(m);
      if (m.method === 'initialize') push({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { close: {} } } } });
      else if (m.method === 'session/new') push({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1', configOptions: opusConfig } });
      else if (m.method === 'session/set_config_option') {
        push({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'config_option_update', configOptions: haikuConfig } } });
        push({ jsonrpc: '2.0', id: m.id, result: { configOptions: haikuConfig } });
      } else if (m.method === 'session/close') push({ jsonrpc: '2.0', id: m.id, result: {} });
    };
    const http = async (url, { method, body }) => {
      if (method === 'POST') return agent(JSON.parse(body)), { status: 202, body: '{}' };
      const since = Number(/since=(\d+)/.exec(url)[1]);
      if (events.length <= since) await new Promise((r) => ((wake = r), setTimeout(r, 50)));
      return { status: 200, body: JSON.stringify({ next: events.length, events: events.slice(since) }) };
    };
    return { http, sent };
  }
  it('keeps each session’s configOptions; sets the model with session/set_config_option; closes a session', async () => {
    const { http, sent } = bridge();
    const c = new AcpClient({ url: 'http://127.0.0.1:1', secret: 's', http });
    const ups = [];
    c.onUpdate = (u) => ups.push(readUpdate(u));
    await c.start();
    const sid = await c.newSession('/root');
    expect(readConfig(c.configs.get(sid)).model).toBe('default');
    const after = await c.setConfigOption(sid, 'model', 'haiku');
    expect(readConfig(after).model).toBe('haiku');
    expect(sent.find((m) => m.method === 'session/set_config_option').params).toEqual({ sessionId: 's1', configId: 'model', value: 'haiku' });
    expect(ups.some((u) => u.config)).toBe(true);
    expect(await c.closeSession(sid)).toBe(true);
    expect(c.configs.has(sid)).toBe(false);
    expect(sent.some((m) => m.method === 'session/close')).toBe(true);
    c.close();
  });
});

describe('the chat so far, for a new Claude Code session (decision 252)', () => {
  it('keeps much more than before, names roleplay speakers, leaves out replies that never reached it', async () => {
    const { withEarlierTurns } = await import('../../src/ccmodels.js');
    const long = Array.from({ length: 300 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i} ` + 'x'.repeat(400) }));
    const t = withEarlierTurns(long, 'now');
    expect(t).toContain('turn 0 '); // ~120,000 characters fit whole (the old cap was 12,000)
    const rp = withEarlierTurns([{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello', acpUnsent: true }, { role: 'user', content: 'Again', acpUnsent: true }, { role: 'assistant', content: '*smiles*' }], 'now', undefined, { userName: 'Alex', charName: 'Mira' });
    expect(rp).toContain('Alex: Hi');
    expect(rp).toContain('Alex: Again'); // a message of the user that did not reach it is still part of the chat
    expect(rp).toContain('Mira: *smiles*');
    expect(rp).not.toContain('Hello'); // the reply that never reached it is not
  });
});

describe('usage after a reset (decision 479)', async () => {
  const { usageNow, resetSinceAsked, nextReset, usageSummary: summary } = await import('../../src/ccmodels.js');
  const H = 36e5;
  const at = Date.UTC(2026, 11, 11, 20, 0);
  const u = { at, windows: [{ key: '5h', label: '5-hour limit', pct: 63, resetsAt: at + 2 * H }, { key: 'week', label: 'Weekly', pct: 52, resetsAt: at + 30 * H }] };
  it('before a reset the figures stand', () => {
    expect(usageNow(u, at + H).windows.map((w) => w.pct)).toEqual([63, 52]);
    expect(resetSinceAsked(u, at + H)).toBe(false);
    expect(nextReset(u, at + H)).toBe(at + 2 * H);
  });
  it('a window whose reset passed since it was asked is back at 0, and the answer is out of date', () => {
    const now = at + 3 * H;
    expect(usageNow(u, now).windows.map((w) => [w.pct, !!w.wasReset])).toEqual([[0, true], [52, false]]);
    expect(resetSinceAsked(u, now)).toBe(true);
    expect(nextReset(u, now)).toBe(at + 30 * H);
    expect(nextReset(u, at + 40 * H)).toBe(0);
  });
  it('an answer given after the reset time is taken as it is', () => {
    const late = { ...u, at: at + 3 * H };
    expect(usageNow(late, at + 4 * H).windows[0].pct).toBe(63);
    expect(resetSinceAsked(late, at + 4 * H)).toBe(false);
  });
  it('the picker summary uses the figures as they stand now', () => {
    expect(summary({ ...u, at: Date.now() - 10 * H, windows: u.windows.map((w) => ({ ...w, resetsAt: Date.now() - H })) })).toBe('5 h: 0% · week: 0%');
  });
});

describe("Claude Code's own /usage text (decision 481)", async () => {
  const { parseUsagePlain, parseResetLoose, parseUsageAnswer } = await import('../../src/ccmodels.js');
  const NOW2 = Date.UTC(2026, 11, 12, 5, 0); // Dec 12, 1:00 PM in Manila (UTC+8)
  it('the blocks of the terminal /usage: label, bar with "% used", reset line', () => {
    const text = [
      '\x1b[1mCurrent session\x1b[22m',
      '███████▌                                           15% used',
      'Resets 2pm (Asia/Manila)',
      '',
      'Current week (all models)',
      '█████████████████████████▌                         51% used',
      'Resets Dec 18, 5am (Asia/Manila)',
      '',
      'Current week (Fable)',
      '██▌                                                5% used',
      'Resets Dec 18, 5am (Asia/Manila)',
    ].join('\n');
    const u = parseUsagePlain(text, NOW2);
    expect(u.windows.map((w) => [w.key, w.label, w.pct])).toEqual([
      ['5h', '5-hour limit', 15],
      ['week', 'Weekly · all models', 51],
      ['model', 'Weekly · Fable', 5],
    ]);
    expect(u.windows[0].resetsAt).toBe(Date.UTC(2026, 11, 12, 6, 0)); // 2 PM Manila today
    expect(u.windows[1].resetsAt).toBe(Date.UTC(2026, 11, 17, 21, 0)); // Dec 18, 5 AM Manila
  });
  it('one line per window, and a time already past today is tomorrow', () => {
    const u = parseUsagePlain('Current session: 63% used · Resets 11am (Asia/Manila)\nCurrent week (all models): 52% used · Resets Dec 18 at 5:00 AM (Asia/Manila)', NOW2);
    expect(u.windows.map((w) => w.pct)).toEqual([63, 52]);
    expect(u.windows[0].resetsAt).toBe(Date.UTC(2026, 11, 13, 3, 0)); // 11 AM Manila tomorrow
    expect(u.windows[1].resetsAt).toBe(Date.UTC(2026, 11, 17, 21, 0));
  });
  it('reset times in the other forms', () => {
    expect(parseResetLoose('Dec 18, 5:00 AM GMT+8', NOW2)).toBe(Date.UTC(2026, 11, 17, 21, 0));
    expect(parseResetLoose('5pm (UTC)', NOW2)).toBe(Date.UTC(2026, 11, 12, 17, 0));
    expect(parseResetLoose('3:30 PM (America/Los_Angeles)', NOW2)).toBe(Date.UTC(2026, 11, 12, 23, 30));
    expect(parseResetLoose('whenever', NOW2)).toBeNull();
    expect(parseResetLoose('2pm (Not/AZone)', NOW2)).toBeNull();
  });
  it('the adapter markdown is still read first, and text with no figures is nothing', () => {
    expect(parseUsageAnswer('**5-hour limit** — **32%** · Resets Nov 14, 3:00 PM UTC', NOW2).windows[0].pct).toBe(32);
    expect(parseUsageAnswer('Usage is not available for API-key sign-ins.', NOW2)).toBeNull();
    expect(parseUsagePlain('', NOW2)).toBeNull();
  });
});

// decision 736: with DISABLE_TELEMETRY Claude Code fetches no feature flags and lists only the models built into it. The
// rows are what 2.1.358 with claude-agent-acp 0.120.1 answered (no sign-in, an API server of our own); the longer list is
// that one with two rows of a plan's.
describe('a list that became shorter', () => {
  const rows = [['default', 'Default (recommended)', 'Opus 5.6'], ['opus', 'Opus 5.6', 'Opus 5.6 · For complex work'], ['fable', 'Fable 5.2', 'Fable 5.2 · For your toughest challenges'], ['haiku', 'Haiku 5.5', 'Haiku 5.5 · Fastest']];
  const more = [...rows, ['mythos', 'Mythos 5.2', 'Mythos 5.2'], ['claude-opus-5-5', 'Opus 5.5', 'Opus 5.5 · Previous']];
  const list = (l, current = 'default') => [{ id: 'model', category: 'model', type: 'select', currentValue: current, options: l.map(([value, name, description]) => ({ value, name, description })) }];
  const keep = { keep: true };
  it('what it left out is remembered, and comes back into the list by itself', () => {
    const full = mergeModelCache(null, list(more), keep);
    expect(full.lost).toBeUndefined();
    const short = mergeModelCache(full, list(rows), keep);
    expect(short.models.map((m) => m.value)).toEqual(['default', 'opus', 'fable', 'haiku']);
    expect(keptModels(short).map((m) => m.name)).toEqual(['Mythos 5.2', 'Opus 5.5']);
    expect(keptModels(mergeModelCache(short, list(rows), keep)).length).toBe(2); // again shorter: still known
    expect(mergeModelCache(short, list(more), keep).lost).toBeUndefined();
    expect(mergeModelCache(full, list(rows)).lost).toBeUndefined(); // the other agents: as it was
  });
  it('one that runs by name is listed under its bare id by the adapter: it keeps its name', () => {
    const short = mergeModelCache(mergeModelCache(null, list(more), keep), list(rows), keep);
    const now = mergeModelCache(short, list([...rows, ['claude-opus-5-5', 'claude-opus-5-5'], ['claude-haiku-4-5-20251001', 'claude-haiku-4-5-20251001']], 'claude-opus-5-5'), keep);
    expect(now.models.at(-2)).toMatchObject({ value: 'claude-opus-5-5', name: 'Opus 5.5' });
    expect(now.models.at(-1).name).toBe('Haiku 4.5');
    expect(keptModels(now).map((m) => m.value)).toEqual(['mythos']);
  });
  it('a phone whose kept list was already overwritten: models that were used or are favourites are still known', () => {
    const cache = { models: mergeModelCache(null, list(rows)).models, effort: { default: [], 'claude-opus-5-5': ['low'], opus: ['low'] } };
    expect(keptModels(cache, ['mythos', 'fable']).map((m) => m.name)).toEqual(['Opus 5.5', 'Mythos']);
    expect(keptModels({ ...cache, refused: ['claude-opus-5-5'] })).toEqual([]);
    expect(keptModels({ ...cache, effort: { 'claude-fable-5-2': [] } })).toEqual([]); // listed as "fable"
    expect(keptModels(null, ['mythos'])).toEqual([]);
  });
  it('asks by name only where that is wanted, and knows a model under its other name', () => {
    expect(modelStep(list(rows), 'mythos')).toBeNull();
    expect(modelStep(list(rows), 'mythos', { byName: true })).toEqual(['model', 'mythos']);
    expect(modelStep(list(rows, 'opus'), 'opus', { byName: true })).toBeNull();
    expect(modelStep(list([['x', 'X']]), 'default', { byName: true })).toBeNull(); // no name of a model
    expect(runsModel(list(rows, 'fable'), 'claude-fable-5-2')).toBe(true);
    expect(runsModel(list(rows, 'fable'), 'claude-fable-5-1')).toBe(false);
    expect(runsModel(list(rows), 'claude-opus-5-5')).toBe(false);
  });
  it('which settings do it: the first two with any value, the others when they say yes', () => {
    expect(quietIn({ DISABLE_TELEMETRY: '0' })).toBe('DISABLE_TELEMETRY');
    expect(quietIn({ DISABLE_TELEMETRY: 1 })).toBe('DISABLE_TELEMETRY');
    expect(quietIn({ DISABLE_TELEMETRY: '', DO_NOT_TRACK: '0' })).toBe('');
    expect(quietIn({ DO_NOT_TRACK: 'true' })).toBe('DO_NOT_TRACK');
    expect(quietIn(undefined)).toBe('');
    expect(quietText({ name: 'DISABLE_TELEMETRY', where: 'settings' }, 2)).toBe('DISABLE_TELEMETRY is set in Claude Code’s settings.json, so Claude Code lists only the models built into it. The ones it leaves out are still here and are asked for by name.');
    expect(quietText({ name: 'DO_NOT_TRACK', where: 'app' })).toMatch(/in your saved variables.*Others of your plan may be missing\.$/);
  });
  it('names', () => expect(['claude-opus-5-5', 'mythos', 'opus[1m]', 'claude-haiku-4-5-20251001', 'my/model'].map(ccNameOf)).toEqual(['Opus 5.5', 'Mythos', 'Opus (1M)', 'Haiku 4.5', 'my/model']));
});
