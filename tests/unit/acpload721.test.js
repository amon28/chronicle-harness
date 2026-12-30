import { expect, it } from 'vitest';
import { AcpClient } from '../../src/acp.js';

// Decision 721: only what comes before the answer to session/load is history.
it('what comes right behind the answer to session/load is not history', async () => {
  const events = [];
  let wake = () => {};
  const got = [];
  const c = new AcpClient({
    url: 'http://x',
    secret: 's',
    http: async (u, o) => {
      if (u.endsWith('/health')) return { status: 200, body: '{"next":0}' };
      if (u.endsWith('/send')) {
        const m = JSON.parse(o.body);
        const up = (t) => ({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } } } });
        if (m.method === 'initialize') events.push({ id: m.id, result: { agentCapabilities: { loadSession: true } } });
        if (m.method === 'session/load') events.push(up('old'), { id: m.id, result: {} }, up('new'));
        wake();
        return { status: 200, body: '{}' };
      }
      const since = +/since=(\d+)/.exec(u)[1];
      while (events.length <= since) await new Promise((r) => (wake = r));
      return { status: 200, body: JSON.stringify({ next: events.length, events: events.slice(since) }) };
    },
  });
  c.onUpdate = (u, sid, replay) => got.push([u.content.text, replay]);
  await c.start();
  await c.loadSession('s1');
  await new Promise((r) => setTimeout(r, 50));
  c.close();
  expect(got).toEqual([
    ['old', true],
    ['new', false],
  ]);
});
