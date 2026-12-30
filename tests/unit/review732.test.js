import { expect, it } from 'vitest';
import { devicePoll, freshGithub, setGithubAuth } from '../../src/github.js';
import { howToGoOn, CLOSED_ERROR } from '../../src/cutreply.js';
// Decision 732, from its review: signing in to GitHub, and a council the app was closed in.
it('429 while polling: asked again, slower', async () => {
  globalThis.__ocmGithubBase = { web: 'http://gh.test', api: 'http://api.gh.test' };
  const answers = [new Response('Too many', { status: 429 }), new Response(JSON.stringify({ error: 'slow_down' })), new Response(JSON.stringify({ access_token: 'tok' }))];
  const real = globalThis.fetch;
  globalThis.fetch = async () => answers.shift();
  const waits = [];
  try {
    expect((await devicePoll('c', { device_code: 'd', interval: 5 }, { sleep: async (ms) => waits.push(ms) })).token).toBe('tok');
    expect(waits).toEqual([5000, 10000, 15000]);
  } finally {
    globalThis.fetch = real;
  }
});
it('a council closed while asking', () => {
  const m = { role: 'assistant', content: '', error: CLOSED_ERROR, council: { answers: [{ text: 'Te', busy: true }, { text: 'Co', busy: true }] } };
  expect(howToGoOn({ messages: [m] }, m)).toBe('retry');
});
for (const [what, set] of [['a pasted token', { githubToken: 'github_pat_mine', githubRefresh: '', githubExpiresAt: 0 }], ['signed out', {}]])
  it(`a renewal on its way does not write over: ${what}`, async () => {
    globalThis.__ocmGithubBase = { web: 'http://gh.test', api: 'http://api.gh.test' };
    let go;
    const real = globalThis.fetch;
    globalThis.fetch = () => new Promise((r) => (go = r));
    const s = { githubToken: 'ghu_old', githubRefresh: 'ghr_old', githubClientId: 'Iv1.app', githubExpiresAt: Date.now() + 60e3 };
    setGithubAuth(s, () => {});
    try {
      const p = freshGithub();
      for (const k of ['githubToken', 'githubRefresh', 'githubExpiresAt']) delete s[k];
      Object.assign(s, set);
      setGithubAuth(s);
      go(new Response(JSON.stringify({ access_token: 'ghu_new', refresh_token: 'ghr_new', expires_in: 28800 })));
      expect(await p).toBe('');
      expect(s.githubToken).toBe(set.githubToken);
    } finally {
      globalThis.fetch = real;
      setGithubAuth(null, null);
    }
  });
