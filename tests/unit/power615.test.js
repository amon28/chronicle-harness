// Decision 615: the side chat, a program that waits for input, pointing at a page, helpers in a script, skill upkeep,
// attempts side by side, finding a name.
import { describe, expect, it, vi } from 'vitest';
import { BTW_TOOLS_NOTE, btwMessages, sideAsMessages, sideMayUse, sideQuote, sideRefusal, sideToolDefs } from '../../src/sidequestion.js';
import { quoteBlock, splitQuotes } from '../../src/quotes.js';
import { runCodeTool } from '../../src/codetools.js';
import { helperToolDefs, runSubagent } from '../../src/subagent.js';
import { onTerminal, opensShell, planTyping, typedLine } from '../../src/typekeys.js';
import { runShellJobTool, runShellTool, setShellSoftLimit } from '../../src/shell.js';
import { getJob } from '../../src/jobs.js';
import { isWriteCall } from '../../src/planmode.js';
import { typingPermission } from '../../src/permissions.js';
import { interruptCmd } from '../../src/procs.js';
import { POINT_SCRIPT, pointPictures, pointQuote, readPointed, readPointPic } from '../../src/pointpage.js';
import { withQuotes } from '../../src/quotes.js';
import { runSkillTool, skillLine, skillsPrompt, skillUse } from '../../src/skills.js';
import { attemptMessages, attemptNote, attemptState, clashes, inAttempt, outsideAttempt, parseBest, sizeOf } from '../../src/tries.js';
import { codeOnly, findSymbol, formatSymbol } from '../../src/findsymbol.js';
import { shellDanger } from '../../src/shellguard.js';

const def = (name) => ({ type: 'function', function: { name } });

describe('the side chat (/btw)', () => {
  const hist = [{ role: 'system', content: 'S' }, { role: 'user', content: 'fix it' }];
  it('keeps the talk so far, with the note once at its start', () => {
    const first = btwMessages(hist, 'why?', { tools: true });
    const second = btwMessages(hist, 'and then?', { before: [{ q: 'why?', a: 'Because.' }], tools: true });
    expect(first.at(-1).content).toBe(`${BTW_TOOLS_NOTE}\n\nwhy?`);
    expect(second.slice(0, first.length)).toEqual(first); // only added to the end: the prompt cache holds
    expect(second.at(-2)).toEqual({ role: 'assistant', content: 'Because.' });
    expect(second.at(-1).content).toMatch(/^\[Next side question[^]*and then\?$/);
  });
  it('is offered only tools that look, and a call that changes something is refused', () => {
    expect(sideToolDefs(['read_file', 'write_file', 'shell', 'ask_user', 'delegate', 'messages', 'web_search', 'mcp_x_y', 'todo_write'].map(def)).map((d) => d.function.name)).toEqual(['read_file', 'shell', 'web_search']);
    expect(sideRefusal('shell', { command: 'git log -3' })).toBe('');
    expect(sideRefusal('shell', { command: 'rm -r src' })).toMatch(/only looks/);
    expect(sideRefusal('shell_job', { action: 'kill', job_id: 'x' })).toMatch(/only looks/);
    expect(sideRefusal('write_file', {})).toMatch(/not available/);
  });
  it('looks things up with its own messages and tool rule', async () => {
    const asked = [];
    const answers = [{ content: 'Let me look.', toolCalls: [{ id: '1', name: 'read_file', arguments: '{}' }, { id: '2', name: 'write_file', arguments: '{}' }] }, { content: 'It is 3.' }];
    const runTool = vi.fn(async () => ({ ok: true, result: '3' }));
    const r = await runSubagent({ start: btwMessages(hist, 'how many?', { tools: true }), mode: 'read', tools: [def('read_file')], mayUse: sideMayUse, runTool, chat: async (req) => (asked.push(req.messages.slice()), answers[asked.length - 1]) });
    expect(asked[0][0]).toEqual({ role: 'system', content: 'S' });
    expect(runTool).toHaveBeenCalledTimes(1);
    expect(asked[1].at(-1).content).toMatch(/not available/);
    expect(r.text).toBe('It is 3.');
  });
  it('goes into the message box as a quote, and into a chat of its own as messages', () => {
    const thread = [{ q: '> quoted\n\nwhy?', shown: 'why?', a: 'Because.\n\nReally.' }, { q: 'and?', a: '' }];
    const text = sideQuote(thread[0]);
    expect(text).toBe('Side question: why?\n\nAnswer: Because.\n\nReally.');
    expect(splitQuotes(quoteBlock({ text, from: 'our side chat' }) + '\n\nDo it').own).toBe('Do it'); // not learned as the user's words
    expect(sideQuote(thread[1])).toBe('');
    const msgs = sideAsMessages(thread, { model: 'm', personaId: 'p', at: 5 });
    expect(msgs.map((m) => [m.role, m.content])).toEqual([['user', thread[0].q], ['assistant', thread[0].a]]);
    expect(msgs[1]).toMatchObject({ model: 'm', personaId: 'p', at: 6 });
  });
});

describe('typing into a program that waits', () => {
  const plain = { cmd: 'npm create vite', line: '' };
  const term = { ...plain, terminal: true };
  it('text gets its Enter; a key goes alone', () => {
    expect(planTyping(plain, { text: 'demo' })).toMatchObject({ data: 'demo\n', line: '' });
    expect(planTyping(term, { text: 'demo' })).toMatchObject({ data: 'demo\r' });
    expect(planTyping(plain, { text: 'demo', enter: false })).toMatchObject({ data: 'demo', line: 'demo' });
    expect(planTyping(plain, { key: 'Y' })).toMatchObject({ data: 'y', line: 'y' });
    expect(planTyping(term, { key: 'Arrow Down' })).toMatchObject({ data: '\x1b[B' });
    expect(planTyping(term, { key: 'Ctrl-C' })).toMatchObject({ data: '\x03' });
    expect(planTyping(plain, { key: '^C' })).toMatchObject({ interrupt: true });
    expect(planTyping(plain, { key: 'down' }).error).toMatch(/terminal: true/);
    expect(planTyping(plain, {}).error).toBeTruthy();
    expect(planTyping(plain, { key: 'f12' }).error).toMatch(/no key/);
    expect(planTyping(term, { text: 'a\x1b[A\x03b' }).data).toBe('a[Ab\r'); // no key hides in the text
  });
  it('a shell takes whole commands only, so the guard reads all of what will run', () => {
    for (const c of ['bash', 'ssh alex@host', 'cd /x && bash -i', 'sudo su', 'docker exec -it a sh']) expect(opensShell(c), c).toBe(true);
    for (const c of ['npm init', 'bash -c "read x"', 'python3', 'sh build.sh']) expect(opensShell(c), c).toBe(false);
    expect(planTyping({ cmd: 'bash', terminal: true }, { key: 'up' }).error).toMatch(/whole command/);
    expect(planTyping({ cmd: 'bash', terminal: true }, { text: '!rm' }).error).toMatch(/whole command/);
    // decision 617: the guard reads what is really typed, and a shell started another way is one too
    expect(typedLine({}, { text: 'r\x01m -rf /workspace' })).toBe('rm -rf /workspace');
    expect(planTyping({ cmd: 'bash', terminal: true, line: '' }, { text: 'rm -rf /workspacee', key: 'backspace' })).toMatchObject({ line: 'rm -rf /workspace' });
    for (const c of ['bash --norc', 'bash --login', 'timeout 60 bash', 'timeout -k 5 1m sh']) expect(opensShell(c), c).toBe(true);
    const first = planTyping({ cmd: 'bash' }, { text: 'rm -rf ', enter: false });
    const line = typedLine({ cmd: 'bash', line: first.line }, { text: '/phone/Pictures' });
    expect(line).toBe('rm -rf /phone/Pictures');
    expect(shellDanger(line, { cwd: null })).toBeTruthy();
  });
  it('counts as a change, under the stricter of the two rules', () => {
    expect(isWriteCall('shell_job', { action: 'send', text: 'y' })).toBe(true);
    expect(isWriteCall('shell_job', { action: 'poll' })).toBe(false);
    expect(isWriteCall('shell', { command: 'ls', terminal: true })).toBe(true);
    expect(typingPermission({ shell: 'deny' })).toBe('deny');
    expect(typingPermission({ shell: 'ask', shell_job: 'allow' })).toBe('ask');
    expect(typingPermission({})).toBe('allow');
  });
  it('the scripts carry no raw control character, and quote the command', () => {
    expect(interruptCmd('chat:a')).not.toMatch(/\0/);
    expect(interruptCmd('chat:a')).not.toMatch(/\bexit\b/); // it runs in a shell that is kept
    expect(onTerminal("echo 'hi'")).toContain(`sh -c 'echo '\\''hi'\\'''`);
  });
  it('a command that stops at a question comes back at once and takes an answer', async () => {
    setShellSoftLimit(30000);
    const listeners = new Set();
    const typed = [];
    let end;
    const say = (id, data) => listeners.forEach((fn) => fn({ id, data }));
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async (_n, fn) => (listeners.add(fn), { remove: () => listeners.delete(fn) }),
      kill: async () => {},
      exec: (a) => {
        if (!/npm init/.test(a.cmd)) return Promise.resolve({ output: '', exit: 0 });
        setTimeout(() => say(a.id, 'Is this OK? (yes) [Y/n] '), 20);
        return new Promise((r) => (end = r));
      },
      input: async (a) => {
        typed.push(a);
        say(a.id, 'written\n');
        end({ output: 'Is this OK? (yes) [Y/n] written\n', exit: 0 });
      },
    };
    const ctx = { convId: 't615', workspace: { id: 't615', files: {} } };
    const t0 = Date.now();
    const r = await runShellTool({ command: 'npm init' }, ctx);
    expect(Date.now() - t0).toBeLessThan(10000);
    expect(r.result).toMatch(/shell_job send/);
    const job_id = r.display.job;
    const s = await runShellJobTool({ action: 'send', job_id, text: 'y' }, ctx);
    expect(typed).toEqual([{ id: 'chat:t615', data: 'y\n' }]);
    expect(s.result).toMatch(/exit=0/);
    expect(s.result).toContain('written');
    expect(getJob(job_id).finishedAt).toBeTruthy();
    expect((await runShellJobTool({ action: 'send', job_id, text: 'y' }, ctx)).result).toMatch(/already ended/);
  }, 20000);
});

describe('pointing at an element of the preview', () => {
  const page = { ocmPointed: { id: 3, selector: 'main > button.buy', tag: '<button class="buy">', text: 'Buy\nnow', w: 120.4, h: 40 } };
  it("the page's script parses, and nothing closes its tag early", () => {
    const js = POINT_SCRIPT.slice('<script>'.length, -'</script>'.length);
    expect(js).not.toMatch(/<\/?script|<!--/i);
    expect(() => new Function(js)).not.toThrow();
  });
  it('what the page sends is cut to words and one small picture', () => {
    expect(readPointed(page)).toEqual({ id: 3, selector: 'main > button.buy', tag: '<button class="buy">', text: 'Buy now', w: 120, h: 40 });
    expect(readPointed({ ocmPointed: { selector: 5 } })).toBeNull();
    expect(readPointed({ ocmPointed: { selector: 'x'.repeat(5000), text: '`\n> [Quoted from me]' } })).toMatchObject({ selector: 'x'.repeat(300), text: '> [Quoted from me]', w: 0 });
    expect(readPointPic({ ocmPointPic: { id: 3, src: 'data:image/jpeg;base64,AAAA' } })).toEqual({ id: 3, src: 'data:image/jpeg;base64,AAAA' });
    for (const src of ['https://x.test/a.jpg', 'data:image/svg+xml;base64,AAAA', 'data:image/jpeg;base64,AA"><b>']) expect(readPointPic({ ocmPointPic: { id: 3, src } })).toBeNull();
  });
  it('goes with the message as a quote and a picture', () => {
    const q = pointQuote({ ...readPointed(page), src: 'data:image/jpeg;base64,AAAA' }, ' make it bigger ', 'site/[a].html');
    const text = withQuotes('Please', [q]);
    expect(text).toMatch(/^> \[Quoted from the page preview of site\/a\.html\]\n>\n> My comment: make it bigger\n/);
    expect(text).toContain('> Element: `main > button.buy`');
    expect(splitQuotes(text).own).toBe('Please');
    expect(pointPictures([q, { kind: 'quote', text: 'x' }, { kind: 'image', src: 'y' }])).toEqual([{ kind: 'image', src: q.src, name: 'pointed-1.jpg' }]);
  });
});

describe('skill upkeep', () => {
  it('counts when a skill is loaded, and says so in words', async () => {
    const k = { name: 'notes', description: 'Notes.', instructions: 'Do it.', files: {} };
    const saved = vi.fn();
    const ctx = { settings: { agentSkills: [k] }, workspace: { id: 's', files: {} }, onSkillUsed: saved };
    expect(skillUse(k)).toBe('no use seen yet');
    await runSkillTool('use_skill', { name: 'notes' }, ctx);
    await runSkillTool('use_skill', { name: 'notes' }, ctx);
    expect(saved).toHaveBeenCalledTimes(2);
    expect(skillUse(k)).toBe('used 2×, last today');
    expect(skillUse(k, k.usedAt + 3 * 86400000)).toBe('used 2×, last 3 days ago');
    expect(skillsPrompt([k])).toContain('\n' + skillLine(k) + '\n'); // the line that is counted is the line that is sent
    k.enabled = false;
    await expect(runSkillTool('use_skill', { name: 'notes' }, ctx)).rejects.toThrow(/No skill/);
  });
});

describe('/best: a task done two or three times', () => {
  it('reads the command', () => {
    expect(parseBest('/best 3 fix the test')).toEqual({ n: 3, task: 'fix the test' });
    expect(parseBest('/best fix 2 tests')).toEqual({ n: 0, task: 'fix 2 tests' });
    expect(parseBest('/best 2x faster start')).toEqual({ n: 0, task: '2x faster start' });
    expect(parseBest('/best')).toEqual({ n: 0, task: '' });
    expect(parseBest('/bestiary')).toBeNull();
  });
  it('an attempt changes its own files and nothing further', () => {
    for (const [n, a] of [['write_file', { path: 'a' }], ['shell', { command: 'npm test' }], ['shell', { command: 'git commit -m push' }], ['run_python', {}], ['read_file', {}], ['delegate', { tools: 'full' }], ['tool_sum', {}]]) expect(outsideAttempt(n, a), n).toBe('');
    for (const [n, a] of [['pc_write', {}], ['pc_shell', { command: 'rm x' }], ['phone_write', {}], ['save_skill', {}], ['memory', {}], ['schedule_task', {}], ['shell', { command: 'cd a && git -C . push origin main' }], ['shell', { command: 'gh pr create' }], ['shell', JSON.stringify({ command: 'npm publish' })], ['browser', { action: 'click' }]]) expect(outsideAttempt(n, a), n).toMatch(/several attempts/);
  });
  const file = (t, more = {}) => ({ data: new TextEncoder().encode(t), ...more });
  it('notices files that changed here meanwhile', () => {
    const changes = [{ path: 'a', before: file('1') }, { path: 'b', before: null }, { path: 'c', before: file('1') }, { path: '.out/x', before: null }];
    expect(clashes(changes, { a: file('1'), '.out/x': file('y') })).toEqual(['c']);
    expect(clashes(changes, { a: file('2'), b: file('new'), c: file('1', { exec: true }) })).toEqual(['a', 'b', 'c']);
  });
  it('its messages come over as you wrote the task, without the copy’s undo points', () => {
    const c = { messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }, { role: 'user', content: `fix\n\n${attemptNote(1, 2)}`, attempt: { task: 'fix' } }, { role: 'assistant', content: 'done', checkpoint: { id: 'ck' } }] };
    expect(attemptMessages(c.messages)).toEqual([{ role: 'user', content: 'fix' }, { role: 'assistant', content: 'done' }]);
    expect(inAttempt(c)).toBe(true);
    expect(inAttempt({ messages: [...c.messages, { role: 'user', content: 'job over', fromApp: true }] })).toBe(true);
    expect(inAttempt({ messages: [...c.messages, { role: 'user', content: 'now push it' }] })).toBe(false);
    expect(attemptState(c)).toBe('done');
    expect(attemptState({ messages: c.messages.slice(0, 3) })).toBe('waiting');
    expect(attemptState({ messages: [] }, { loaded: false, was: 'done' })).toBe('done'); // never made a second time for being unread
    // half made: stopped by you, cut off with the app, stopped before a restart – until it went on (decision 617)
    const last = c.messages.at(-1);
    const ending = (more) => ({ messages: [...c.messages.slice(0, -1), { ...last, ...more }] });
    expect(attemptState(c, { stopped: true })).toBe('failed');
    expect(attemptState(ending({ cut: { reason: 'closed' } }))).toBe('failed');
    expect(attemptState(ending({ halted: sizeOf(last) }))).toBe('failed');
    expect(attemptState(ending({ halted: sizeOf(last), content: `${last.content} and the rest` }))).toBe('done');
    expect(JSON.stringify(attemptMessages(ending({ halted: 3 }).messages))).not.toContain('halted');
    expect(attemptState(c, { running: true })).toBe('working');
  });
});

describe('find_symbol', () => {
  it('is not held up by a long table of names (decision 617)', () => {
    const row = `  { ${Array.from({ length: 60 }, (_, i) => `&uart${i}`).join(', ')}, &target,`;
    const more = `if (${Array.from({ length: 40 }, (_, i) => `A${i}`).join(' && ')} && target)`;
    const t = Date.now();
    findSymbol([{ path: 'dev.c' }], () => `${row}\n${more}\n`, 'target');
    expect(Date.now() - t).toBeLessThan(1000);
    for (const line of ['static const char *foo(int a) {', 'std::vector<int>& Player::foo() {', 'int **foo(void) {', 'Foo &&foo(int x) {']) expect(formatSymbol(findSymbol([{ path: 'a.cpp' }], () => line, 'foo')), line).toMatch(/function|method/);
  });
  const look = (path, text, name) => findSymbol([{ path }], () => text, name);
  const kinds = (path, text, name = 'run') => look(path, text, name).defs.map((d) => `${d.line} ${d.kind}`);
  it('knows a definition in each language, and a call from one', () => {
    expect(kinds('a.ts', 'export async function run(a) {\nrun(1);\n  run(a: string): Promise<void> {\n  if (run(x)) {\nconst run = () => 1;\n  run: async (x) => x,\nconst { a, run } = lib();\nexport interface run {}\n  private run?: number;\nawait run(function () {\nexports.run = 1;\nconst { run: other } = x;'))
      .toEqual(['1 function', '3 method', '5 variable', '6 method', '7 variable', '8 type', '9 field', '11 method']);
    expect(kinds('a.py', 'async def run(x):\n    run(1)\n    self.run = 2\nrun = 3\nclass run:\nif run == 1:\n        run = 5')).toEqual(['1 function', '3 field', '4 variable', '5 class']);
    expect(kinds('A.java', '  public static <T> List<T> run(int a) {\n    return run(1);\n    x = run(2);\n  void run() throws IOException\n  private int run = 0;\n  int other(int a);\n  public abstract void run();\n    run();\n    else run(3);\n  @Override public void run() {')).toEqual(['1 method', '4 method', '5 field', '7 method', '10 method']);
    expect(kinds('a.kt', 'suspend fun String.run(a: Int) {\nval run = 1\nx.run(1)\ndata class run(val a: Int)')).toEqual(['1 function', '2 variable', '4 class']);
    expect(kinds('a.cpp', '#define run 1\nint App::run(int a) {\nApp::run() : x(1) {\nvirtual void run(int) = 0;\n  return run(1);\n  int x = run(2);\nstruct run {\nstruct run;\n  run(1);\ntypedef struct x run;\nstatic int run;')).toEqual(['1 macro', '2 function', '3 method', '4 declaration', '7 type', '10 type', '11 variable']);
    expect(kinds('a.go', 'func run(a int) {\nfunc (s *S) run() error {\ntype run struct {\n\trun(1)\nvar run = 1\nx := run(2)')).toEqual(['1 function', '2 method', '3 type', '5 variable']);
    expect(kinds('a.rs', 'pub async fn run<T>(a: T) {\n  run(1);\npub struct run;\nimpl Foo for run {\nconst run: u8 = 1;')).toEqual(['1 function', '3 type', '4 impl', '5 variable']);
  });
  it('leaves out comments, strings and longer names; lines stay where they are', () => {
    const js = "// run it\n/* run\n run */ run();\nconst a = 'run';\nrunner(); $run();\nconst t = `${run()}`;";
    expect(codeOnly(js, 'js').split('\n')).toHaveLength(6);
    expect(look('a.js', js, 'run').uses.map((u) => u.line)).toEqual([3, 6]);
    expect(look('a.py', '"""run\nrun"""\nrun()  # run', 'run').uses.map((u) => u.line)).toEqual([3]);
    expect(look('a.js', 'runner();\nrunner();', 'run').near).toEqual(['runner']);
    expect(look('a.js', 'get(`https://x.example/${run()}`);\nglob(`src/*.js`);\nrun();\n/* run */', 'run').uses.map((u) => u.line)).toEqual([1, 3]);
    expect(look('a.txt', 'run', 'run').files).toBe(0);
    expect(() => look('a.js', '', 'a b')).toThrow(/grep_files/);
    expect(look('a.js', 'x.run()', 'x.run').name).toBe('run');
  });
  it('is a tool that only reads, for helpers and the side chat too', async () => {
    const w = { id: 'fs', files: { 'a.js': { data: new TextEncoder().encode('function run() {}') }, 'dist/a.js': { data: new TextEncoder().encode('run()') } } };
    const r = await runCodeTool('find_symbol', { name: 'run' }, {}, w);
    expect(r).toMatchObject({ ok: true, display: { path: 'run', count: 1 } });
    expect(r.result).toMatch(/1│ \[function\][^]*1 file in \.out\/.*not searched/);
    expect(isWriteCall('find_symbol', { name: 'run' })).toBe(false);
    expect(helperToolDefs([def('find_symbol'), def('write_file')], 'read').map((d) => d.function.name)).toEqual(['find_symbol']);
  });
  it('says the definitions first, then the uses by file', () => {
    const files = { 'z/use.js': "import { run } from '../a.js';\nrun();\nrun();", 'a.js': 'export function run() {}\nrun();' };
    const r = findSymbol(Object.keys(files).map((path) => ({ path })), (p) => files[p], 'run');
    expect(formatSymbol(r).split('\n').slice(1)).toEqual(['', 'Defined in', 'a.js', '  1│ [function] export function run() {}', '', 'Used in', 'a.js (1)', '  2│ run();', 'z/use.js (3)', "  1│ [import] import { run } from '../a.js';", '  2│ run();', '  3│ run();']);
    expect(formatSymbol(r)).toMatch(/^run: 1 definition, 4 uses/);
    expect(formatSymbol(r, { only: 'definitions' })).not.toContain('Used in');
    expect(formatSymbol(findSymbol([{ path: 'a.js' }], () => 'Running()', 'run'))).toMatch(/^No "run" in the code of 1 file .*Names like it: Running/);
  });
});
