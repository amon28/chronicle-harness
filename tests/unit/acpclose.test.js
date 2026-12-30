import { describe, it, expect } from 'vitest';
import { AcpClient } from '../../src/acp.js';

describe('ACP client closed by the app', () => {
  it('a request still waiting fails when the connection is closed (Claude Code restarted or stopped in Settings)', async () => {
    const http = async (url, { method }) => {
      if (method === 'POST') return { status: 202, body: '{}' };
      await new Promise((r) => setTimeout(r, 20));
      return { status: 200, body: JSON.stringify({ next: 0, events: [] }) };
    };
    const c = new AcpClient({ url: 'http://127.0.0.1:39703', secret: 's', http });
    c.loop();
    const p = c.prompt('s1', 'a long job').then(() => 'answered', (e) => e.message);
    await new Promise((r) => setTimeout(r, 30));
    c.close();
    const r = await Promise.race([p, new Promise((res) => setTimeout(() => res('still waiting'), 500))]);
    expect(r).toMatch(/closed|stopped|restarted/);
  });
  it('and one asked after that fails at once: nobody reads its answer', async () => {
    const c = new AcpClient({ url: 'http://127.0.0.1:39703', secret: 's', http: async () => ({ status: 202, body: '{}' }) });
    c.fail(new Error('the bridge had moved past what this chat had read'));
    const p = c.request('session/resume', { sessionId: 's1' }).then(() => 'answered', (e) => e.message);
    expect(await Promise.race([p, new Promise((res) => setTimeout(() => res('still waiting'), 300))])).toMatch(/closed/);
  });
  it('and one let go of while Linux is asked about it says nothing more: its end was the end of the one after it (decision 721)', async () => {
    let told = 0;
    const http = async (url) => {
      if (url.endsWith('/send')) return { status: 200, body: '{}' };
      throw new Error('down');
    };
    const c = new AcpClient({ url: 'http://127.0.0.1:39703', secret: 's', http, deadAfterMs: 30, retryMs: 5 });
    c.probe = () => new Promise((r) => setTimeout(() => r({ alive: false }), 150));
    c.onClose = () => told++;
    c.start().catch(() => {});
    await new Promise((r) => setTimeout(r, 90));
    c.close();
    await new Promise((r) => setTimeout(r, 200));
    expect(told).toBe(0);
  });
});
