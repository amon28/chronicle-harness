// decision 607: what the review found in chats with an agent – the parts without a screen
import { describe, it, expect, vi, beforeEach } from 'vitest';
let asked = [];
let answer;
vi.mock('../../src/api.js', () => ({ httpRequest: async (url, o) => (asked.push([url, String(o?.body || '')]), answer(url)) }));
const { pickAnswer } = await import('../../src/cctask.js');
const { wakePlan } = await import('../../src/wakeplan.js');
const { AcpClient } = await import('../../src/acp.js');
const { renewExpiring, setAuthSaver } = await import('../../src/mcp.js');
beforeEach(() => (asked = []));

const OPTS = [
  { optionId: 'always', name: 'Always Allow', kind: 'allow_always' },
  { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
  { optionId: 'no', name: 'Reject', kind: 'reject_once' },
];
describe('your answer to an agent’s question', () => {
  it('is an option by its name, or a plain yes or no', () => {
    expect(pickAnswer(OPTS, 'Always Allow')).toEqual({ optionId: 'always', say: '' });
    expect(pickAnswer(OPTS, 'allow')).toEqual({ optionId: 'yes', say: '' });
    expect(pickAnswer(OPTS, 'Yes.')).toEqual({ optionId: 'yes', say: '' });
    expect(pickAnswer(OPTS, 'no')).toEqual({ optionId: 'no', say: '' });
    expect(pickAnswer(OPTS, '(no preference – decide for yourself and say what you chose)')).toEqual({ optionId: 'no', say: '' });
  });
  it('any other words are a no, and are kept for the agent', () => {
    expect(pickAnswer(OPTS, 'yes, but only in src')).toEqual({ optionId: 'no', say: 'yes, but only in src' });
    expect(pickAnswer(OPTS, 'no, use pnpm')).toEqual({ optionId: 'no', say: 'no, use pnpm' });
  });
  it('no answer (stopped) is none', () => {
    expect(pickAnswer(OPTS, undefined)).toEqual({ optionId: null, say: '' });
    expect(pickAnswer(OPTS.slice(0, 1), 'yes')).toEqual({ optionId: null, say: '' }); // a lasting yes is never guessed
  });
});

describe('the wake plan', () => {
  it('does not wake the phone for a chat that cannot write first', () => {
    const now = Date.now();
    const c = { id: 'a', proactive: { hours: 1 }, messages: [{ role: 'assistant', content: 'x', at: now - 9e6 }] };
    expect(wakePlan([c], { proactiveOn: true, now })).toHaveLength(1);
    expect(wakePlan([c], { proactiveOn: true, now, can: () => false })).toEqual([]);
  });
});

describe('two connections to one agent', () => {
  it('do not number their requests alike: an old turn’s answer is not the new one’s', async () => {
    const sent = [];
    const http = async (u, o) => (sent.push(JSON.parse(o.body)), { status: 200, body: '' });
    const a = new AcpClient({ url: 'http://x', secret: 's', http });
    const b = new AcpClient({ url: 'http://x', secret: 's', http });
    a.request('one', {}).catch(() => {});
    b.request('one', {}).catch(() => {});
    await Promise.resolve();
    expect(sent[0].id).not.toBe(sent[1].id);
    expect(sent.every((m) => Number.isSafeInteger(m.id))).toBe(true);
  });
});

describe('an MCP server’s sign-in', () => {
  const server = (id, left) => ({ id, name: id, url: 'https://m.test/mcp', oauth: { access: 'old', refresh: 'r1', tokenEndpoint: 'https://m.test/token', clientId: 'c', expiresAt: Date.now() + left } });
  it('is renewed before an agent gets it, once, and kept', async () => {
    answer = () => ({ status: 200, headers: {}, body: JSON.stringify({ access_token: 'new', refresh_token: 'r2', expires_in: 3600 }) });
    const saved = [];
    setAuthSaver((s) => saved.push(s.id));
    const s = server('soon', 1000);
    const fine = server('fine', 3e6);
    await Promise.all([renewExpiring([s, fine]), renewExpiring([s])]);
    expect(s.oauth).toMatchObject({ access: 'new', refresh: 'r2' });
    expect(fine.oauth.access).toBe('old');
    expect(asked).toHaveLength(1);
    expect(saved).toEqual(['soon']);
  });
  it('a renewal that fails or hangs holds nothing up', async () => {
    answer = () => new Promise(() => {});
    const s = server('hangs', 1000);
    await renewExpiring([s], { ms: 20 });
    answer = () => ({ status: 400, headers: {}, body: '{}' });
    await renewExpiring([server('fails', 1000)]);
    expect(s.oauth.access).toBe('old');
  });
});
