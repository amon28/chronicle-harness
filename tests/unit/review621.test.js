import { describe, expect, it, vi } from 'vitest';
import { markdownHtml } from '../../src/markdown.js';
import { checksOf, checksState, lookPull, readChecks, seenText } from '../../src/pulls.js';
import { outsideAttempt } from '../../src/tries.js';
import { mergeCopy, copyReport } from '../../src/helpercopies.js';
import { setGithubAuth } from '../../src/github.js';
import { chatTranscript, oldSpills, searchChats } from '../../src/context.js';
import { historyShown, madeInChat, seedsIn } from '../../src/picfind.js';
import { withEarlierTurns, earlierIsCut } from '../../src/ccmodels.js';
import { storyMoment } from '../../src/routine.js';
import { talkPage } from '../../src/interpreter.js';
import { pageTells } from '../../src/mcpapp.js';

describe('a pull request’s words: what a model gets is what you see (decision 621)', () => {
  // what of the drawn text is no comment, no tag and no attribute
  const drawn = (t) => markdownHtml(seenText(t)).replace(/<!--[\s\S]*?-->/g, '').replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>/gi, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  it('hidden words are gone, or they stand there to be read', () => {
    for (const t of [
      '<span style="display:none">SECRET</span>',
      '[//]: # (SECRET)',
      '> [x]: # "SECRET"',
      '[a]: http://x.y\n"SECRET"',
      '<div>\n```\n<!-- SECRET -->\n```\n</div>',
      '\\` <!-- SECRET --> \\` ok',
      '<a href="https://x.y" title="SECRET">l</a> [t](http://a.b "SECRET")',
      '<p title="\n\nSECRET">hi</p>',
      'a <!-- SECRET',
      '<x-y z="SECRET">k</x-y>',
      '<template>SECRET</template>',
      '<style>/* SECRET */</style>',
      '<?SECRET?> <!SECRET x>',
    ]) {
      const s = seenText(t);
      if (s.includes('SECRET')) expect([t, drawn(t)]).toEqual([t, expect.stringContaining('SECRET')]);
      expect(s).not.toMatch(/style=|title=/i.test(t) && /<(span|a|p)/.test(t) ? /(?<!\\)<(?:span|a|p)[^>]*(?:style|title)=/ : /\0/);
    }
  });
  it('code keeps its comments, and nothing is cut without a word', () => {
    expect(seenText('Do not use `<!--` here. Also fix a.js')).toBe('Do not use `<!--` here. Also fix a.js');
    expect(seenText('```suggestion\n<!-- keep -->\nx\n```\nok <!-- gone -->')).toBe('```suggestion\n<!-- keep -->\nx\n```\nok');
    expect(seenText('plain **b** `x<y>` a < b, <https://x.y>')).toBe('plain **b** `x<y>` a < b, <https://x.y>');
    expect(drawn('Array<T> and <script>alert(1)</script>')).toContain('Array<T> and ‹script>alert(1)‹/script>');
    expect(seenText('<details open class="x"><summary>More</summary>\n\ntext <img alt="z" src="https://a.b/c.png">\n</details>')).toBe('<details open><summary>More</summary>\n\ntext <img src="https://a.b/c.png">\n</details>');
  });
});

describe('checks (decision 621)', () => {
  const run = (name, conclusion) => ({ name, status: 'completed', conclusion });
  it('a cancelled one did not pass, and skipped ones alone say nothing', () => {
    expect(checksState(checksOf([run('build', 'cancelled'), run('lint', 'success')]))).toBe('failed');
    expect(checksState(checksOf([run('a', 'skipped'), run('b', 'neutral')]))).toBe('none');
  });
const answer = (o) => Promise.resolve(new Response(JSON.stringify(o)));
  it('reads every page, and a look that could not read them keeps what was known', async () => {
    const many = Array.from({ length: 100 }, (_, i) => run(`c${i}`, 'success'));
    let down = false;
    setGithubAuth({ githubToken: 'gho_secret1234567890', githubUser: { login: 'alex' } }, () => {});
    vi.stubGlobal('fetch', (u) => {
      const url = String(u?.url || u);
      if (/check-runs/.test(url)) return down ? Promise.reject(new Error('offline')) : answer({ check_runs: /[?&]page=2/.test(url) ? [run('last', 'failure')] : many });
      if (/\/status/.test(url)) return answer({ statuses: [] });
      if (/\/(comments|reviews)/.test(url)) return answer([]);
      return answer({ number: 1, title: 't', state: 'open', updated_at: down ? 'b' : 'a', head: { sha: 'abcdef1' } });
    });
    try {
      const l = await readChecks('a/b', 'abcdef1');
      expect([l.length, l[0].name]).toEqual([101, 'last']);
      const first = await lookPull('a/b', 1);
      expect(first.checks).toBe('failed');
      down = true;
      expect(await lookPull('a/b', 1, first)).toMatchObject({ checks: 'failed', failed: ['last'], updated: 'b' });
    } finally {
      vi.unstubAllGlobals();
      setGithubAuth({}, () => {});
    }
  });
});

describe('helpers that write (decision 621)', () => {
  it('pushing and the phone’s own files are refused in every spelling', () => {
    const no = (command) => !!outsideAttempt('shell', { command });
    for (const c of ['git push', 'git -c user.name="A B" push origin main', 'git -C "/root/my app" push', 'git \\\n push', 'gh -R a/b pr create', 'pnpm -r publish', 'npm --workspace a publish', 'cp a /sdcard/x', 'cat "/storage/emulated/0/a"', 'cd x && git --no-pager push']) expect([c, no(c)]).toEqual([c, true]);
    for (const c of ['git status', 'git commit -m "push it later"', 'git log --oneline | grep push', 'npm run build && echo push', 'docker build -t x .', 'ls /workspace/storage/x', 'ls src/storage/x', 'git diff -- src/push.js', 'npm --version']) expect([c, no(c)]).toEqual([c, false]);
  });
  const f = (...b) => ({ data: new Uint8Array(b) });
  it('a text in another encoding is not joined letter by letter', () => {
    const l = (a, z) => f(...[...a].map((c) => c.charCodeAt(0)), 10, 0xe9, 10, 0x78, 10, 0x79, 10, ...[...z].map((c) => c.charCodeAt(0)), 10);
    const m = mergeCopy({ a: l('1', '9') }, { a: l('2', '9') }, { a: l('1', '8') });
    expect([m.put, m.conflicts.map((c) => c.why)]).toEqual([[], ['whole']]);
  });
  it('big files are named, and versions put aside outlive the long outputs', () => {
    expect(copyReport({ files: [], conflicts: [], big: ['app.apk'], lost: ['b.zip'] })).toMatch(/app\.apk[\s\S]*could NOT be kept: b\.zip/);
    const now = Date.now();
    const p = [...Array.from({ length: 40 }, (_, i) => `.out/helper-ab/${i}`), ...Array.from({ length: 31 }, (_, i) => `.out/shell-${i}.txt`)];
    expect(oldSpills(p, () => now, now)).toHaveLength(1);
    expect(oldSpills(p, () => now - 8 * 864e5, now)).toHaveLength(41);
  });
});

describe('an audio overview is only yours (decision 621)', () => {
  const messages = [{ role: 'user', content: 'boil an egg' }, { role: 'assistant', content: 'SCRIPT of the egg show', hidden: true, overview: {} }, { role: 'assistant', content: 'ok' }];
  it('not for an agent’s new session, nor for a search of the chats', () => {
    expect(withEarlierTurns(messages, 'hi')).not.toContain('SCRIPT');
    expect(earlierIsCut([{ content: 'x'.repeat(300000), hidden: true }])).toBe(false);
    expect(searchChats([{ id: 'a', title: 't', messages }], 'script')).toEqual([]);
    expect(chatTranscript({ messages })).toBe('#0 User: boil an egg\n#2 Assistant: ok');
  });
});

describe('deleting a locked chat (decision 621)', () => {
  const at = 1e12;
  const messages = [{ role: 'assistant', content: '[pic]', at, shownImages: [{ shown: [{ url: 'u', name: 'image-7.png' }] }] }];
  const records = [{ id: 1, at: at + 5000, params: { seed: 7 } }, { id: 2, at: at - 864e5, params: { seed: 7 } }, { id: 3, at, chat: 'x', params: { seed: 7 } }, { id: 4, at, chat: '', params: { seed: 7 } }, { id: 5, at, chat: 'L', params: {} }];
  it('takes its own pictures only, not every picture with a character’s fixed seed', () => {
    expect(madeInChat(records, 'L', messages).map((r) => r.id)).toEqual([1, 5]);
    // the same messages put aside by an edit of an earlier one: they are kept with its old version
    const edited = [{ role: 'user', content: 'new', alts: [{ content: 'old', tail: messages }, { content: 'new' }] }];
    expect(madeInChat(records, 'L', edited).map((r) => r.id)).toEqual([1, 5]);
    expect([...seedsIn(edited)].sort()).toEqual([...seedsIn(messages)].sort());
    expect(historyShown(records, [{ id: 'L', locked: true }], new Set([7])).map((r) => r.id)).toEqual([3, 4]);
  });
});

it('the sun and "sat" are no weekdays in a story’s time', () => {
  const day = (v) => storyMoment([['Time', v]])?.day;
  expect(['late afternoon, the sun low over the hills', 'She sat by the fire at 21:00', 'The Sun is low, 18:00', 'Sat, 21:00', 'Sun 9 pm', 'monday morning', 'Wed night', '21:00, SAT'].map(day)).toEqual([null, null, null, 6, 0, 1, 3, 6]);
});

it('a talk keeps the languages it was held in', () => {
  expect(talkPage([{ side: 'mine', text: 'hi', out: 'hallo', from: 'English', to: 'German' }], 'Spanish', 'French')).toContain('(English): hi\n> German: hallo');
});

it('what a page showed is not told once its server is off', () => {
  const conv = { messages: [{ rounds: [{ calls: [{ display: { server: 's', app: { server: 'm', tool: 't', tells: 'x' } } }] }] }] };
  expect(pageTells(conv)).toHaveLength(1);
  expect(pageTells(conv, () => false)).toEqual([]);
});
