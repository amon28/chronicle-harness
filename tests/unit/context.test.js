import { describe, it, expect } from 'vitest';
import { errorLines } from '../../src/errorlines.js';
import { ccSpillHint } from '../../src/cctools.js';
import { savedNote, spillText, oldSpills, trimResult, roundsToTrim, trimsItself, pruneBoundary, searchChats, chatTranscript, SPILL_AT, SPILL_FILES, toolTurnsRefused, flatToolsFor, FLAT_TOOLS_MS, flattenToolTurns, textToolCalls, reasoningEchoRefused, reasoningBackRefused, withoutReasoning } from '../../src/context.js';

describe('spilling a huge tool result', () => {
  it('keeps the start and the end and says where the rest is', () => {
    const full = Array.from({ length: 4000 }, (_, i) => `line ${i}`).join('\n');
    const { text, spilled } = spillText(full, '.out/shell-1.txt');
    expect(spilled).toBe(true);
    expect(text.length).toBeLessThan(SPILL_AT);
    expect(text.startsWith('line 0\nline 1\n')).toBe(true);
    expect(text.endsWith('line 3999')).toBe(true);
    expect(text).toMatch(/saved in \.out\/shell-1\.txt/);
    expect(spillText('short', 'x').text).toBe('short');
  });
  it('keeps only the newest spill files', () => {
    const paths = ['a.txt', ...Array.from({ length: SPILL_FILES + 3 }, (_, i) => `.out/shell-1111-${String(i).padStart(6, '0')}-x.txt`)];
    const old = oldSpills(paths);
    expect(old).toHaveLength(3);
    expect(old).toContain('.out/shell-1111-000000-x.txt');
    expect(old).not.toContain('a.txt');
  });
});

describe('pruning old tool results', () => {
  it('trims a long old result to its head and keeps the evidence line', () => {
    const r = 'x'.repeat(5000) + '\n\n[surface=linux-shell ok=1 bytes=5000 ms=3 proof=sha256:ab]';
    const t = trimResult(r);
    expect(t.length).toBeLessThan(800);
    expect(t).toMatch(/older tool result trimmed: \d+ chars/);
    expect(t).toMatch(/\[surface=linux-shell ok=1/);
    expect(trimResult('small')).toBe('small');
  });
  const filler = (n, more = {}) => Array.from({ length: n }, (_, i) => more[i] ?? `[${i}] compiling module number ${i} of the project`).join('\n');
  it('says where the full output was saved, once the result is old', () => {
    const { text } = spillText(filler(900), '.out/shell-1225-101010-abc.txt');
    expect(trimResult(text)).toContain('the full output is in .out/shell-1225-101010-abc.txt, if it is still there');
    expect(trimResult(ccSpillHint(text, true))).toContain('is in .out/shell-1225-101010-abc.txt,');
    // the same words at the end of a finished job's output (shell.js)
    expect(trimResult(`job_a DONE exit=0 after 40 s\n${filler(100)}\n\n[${savedNote(150000, '.out/shell_job-1.txt')}]`)).toContain('is in .out/shell_job-1.txt,');
    // nothing was saved, or a path only stands in the output: the old advice
    for (const s of [filler(100), filler(100, { 50: '.out/shell-1.txt' }), filler(100, { 50: 'grep: The full output (5 chars) is saved in .out/x.txt – read' }), spillText(filler(900), null).text]) {
      expect(trimResult(s)).toContain('call the tool again (or read the file) if you need the details');
      expect(trimResult(s)).not.toContain('the full output is in');
    }
  });
  it('finds the line that says what failed, whatever the program calls it', () => {
    const lines = ['TypeError: qzx is undefined', 'E   AssertionError: assert 1 == 2', 'ModuleNotFoundError: No module named x', 'Exception in thread "main" java.lang.NullPointerException', ' FAIL  tests/a.test.js', 'npm ERR! code ELIFECYCLE', 'npm error code E404', 'fatal: not a git repository', "thread 'main' panicked at src/main.rs:4", 'Segmentation fault (core dumped)', 'a.o: undefined reference to `foo`', 'cat: x: No such file or directory', 'src/a.c:42:3: error: undeclared x', 'error[E0425]: cannot find value', 'src/a.ts(3,1): error TS2304: Cannot find name', 'BUILD FAILED in 3s', 'worker 0 failed', 'sh: foo: command not found', 'error: 0 is not a port'];
    for (const l of lines) expect(trimResult(filler(100, { 50: l })), l).toContain(`\n${l.trim()}\n`);
  });
  it('"0 failed" is no failure, and a file named after an error does not push the real one out', () => {
    for (const l of ['Tests: 0 failed, 12 passed', 'ok. 12 passed; 0 failed; 0 ignored', 'Failed: 0, Passed: 3', '0 failed', 'done with 0 failed']) expect(errorLines(l), l).toEqual([]);
    expect(errorLines('1 failed, 0 errors')).toEqual(['1 failed, 0 errors']);
    expect(errorLines('10 failed, 3 passed')).toHaveLength(1);
    const noisy = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [i + 20, `src/error/not-found-${i}.js built`]));
    expect(trimResult(filler(100, { ...noisy, 70: 'RangeError: too deep' }))).toContain('RangeError: too deep');
  });
  it('of many failures the first two and the last stay, each once, in their order', () => {
    expect(errorLines('error: a\nerror: a\nerror: b\nerror: c\nerror: d\nfine')).toEqual(['error: a', 'error: b', 'error: d']);
    expect(errorLines('x failed\nerror: a\ny failed\nz failed')).toEqual(['x failed', 'error: a', 'z failed']);
    expect(errorLines('')).toEqual([]);
    expect(errorLines(null)).toEqual([]);
  });
  it('tests that passed and names in harmless lines do not push the real failure out', () => {
    const passes = ['  ✓ parse throws SyntaxError (1 ms)', '  ✓ parse throws RangeError', '  ✓ login rejects with AuthError', '  ✓ get rejects with NotFoundError'];
    expect(errorLines([...passes, '  ✕ login failed after a retry'].join('\n'))).toEqual(['✕ login failed after a retry']);
    for (const l of ['ok 3 - throws TypeError', 'tests/a.py::test_raises[ValueError] PASSED [ 10%]', 'test a::error ... ok', '[       OK ] Parse.error (0 ms)', '--- PASS: TestX/fatal (0.00s)', ' PASS  src/error.test.js', '# Subtest: parse throws SyntaxError', '=== RUN   TestX/fatal']) expect(errorLines(l), l).toEqual([]);
    for (const l of ['✕ adds numbers', 'not ok 4 - adds', '× adds numbers 5ms', '✓ 12 passed, 1 failed', '--- FAIL: TestX (0.00s)', 'PASSED 3, FAILED 1 failed']) expect(errorLines(l), l).toEqual([l]);
    const checks = ['gmp.h', 'mpfr.h', 'mpc.h', 'isl.h'].map((h) => `checking for ${h}... no such file or directory, using the bundled one`);
    expect(errorLines([...checks, "  42:7  error  'qzx' is not defined  no-undef"].join('\n')).at(-1)).toMatch(/^42:7 {2}error/);
    // no name at all: one place is kept for it, and a file name does not take it
    expect(errorLines([...checks, 'src/error/a.js built', 'error.js built', 'the login failed'].join('\n'))).toEqual([checks[0], checks[3], 'the login failed']);
  });
  it('trims the current reply ten rounds at a time, after the newest eight', () => {
    expect([5, 8, 17, 18, 27, 28, 40].map(roundsToTrim)).toEqual([0, 0, 0, 10, 10, 20, 30]);
  });
  it('a finished reply keeps its old results short, unless that is switched off', () => {
    const rounds = [{ calls: [] }];
    expect(trimsItself({ rounds, streaming: true }, false)).toBe(true);
    expect(trimsItself({ rounds, streaming: false }, true)).toBe(true);
    expect(trimsItself({ rounds, streaming: false }, false)).toBe(false); // the old way
    expect(trimsItself({ content: 'hi' }, true)).toBe(false);
  });
  it('keeps full results from at least the last two user turns; the line moves three turns at a time', () => {
    const turns = (n) => Array.from({ length: n }, () => [{ role: 'user' }, { role: 'assistant' }]).flat();
    expect(pruneBoundary(turns(1), 2)).toBe(0);
    expect(pruneBoundary(turns(3), 2)).toBe(0); // 1 turn past the two: not moved yet
    expect(pruneBoundary(turns(4), 2)).toBe(0);
    expect(pruneBoundary(turns(5), 2)).toBe(6); // 3 past: moves to the 4th user message
    expect(pruneBoundary(turns(6), 2)).toBe(6); // …and stays there (the same prompt start, the cache hits)
    expect(pruneBoundary(turns(7), 2)).toBe(6);
    expect(pruneBoundary(turns(8), 2)).toBe(12);
    for (let n = 2; n < 20; n++) expect(pruneBoundary(turns(n), 2)).toBeLessThanOrEqual(2 * (n - 2)); // never trims the last two
  });
});

describe('searching earlier chats', () => {
  const convs = [
    { id: 'c1', title: 'Weather app', messages: [{ role: 'user', content: 'make a weather app with flask', at: 1 }, { role: 'assistant', content: 'done, app.py uses requests', at: 2 }] },
    { id: 'c2', title: 'Taxes', messages: [{ role: 'user', content: 'help with my taxes', at: 3 }] },
    { id: 'c3', title: 'Flask login', messages: [{ role: 'user', content: 'add a login page to the flask site', at: 4 }, { role: 'assistant', content: '', rounds: [{ content: 'writing login.html', calls: [{ name: 'write_file' }] }], at: 5 }] },
  ];
  it('finds chats by title and text, best first, not the current one', () => {
    const hits = searchChats(convs, 'flask login', { exclude: 'c1' });
    expect(hits.map((h) => h.id)).toEqual(['c3']);
    expect(searchChats(convs, 'flask').map((h) => h.id).sort()).toEqual(['c1', 'c3']);
    expect(searchChats(convs, 'weather')[0].snippet).toMatch(/weather app with flask/);
    expect(searchChats(convs, '')).toEqual([]);
  });
  it('a word matches where a word starts, and since / before keep to the messages of those dates (decision 270)', () => {
    const more = [...convs, { id: 'c4', title: 'Moving', messages: [{ role: 'user', content: 'locate the education office', at: 10 }, { role: 'user', content: 'the cat is ill', at: 50 }] }];
    expect(searchChats(more, 'cat').map((h) => h.id)).toEqual(['c4']);
    expect(searchChats(more, 'cat')[0].snippet).toMatch(/the cat is ill/);
    expect(searchChats(more, 'educ').map((h) => h.id)).toEqual(['c4']); // the start of a word still finds it
    expect(searchChats(more, 'cate')).toEqual([]); // not in the middle of one
    expect(searchChats(more, 'flask', { since: 3 }).map((h) => h.id)).toEqual(['c3']);
    expect(searchChats(more, 'flask', { before: 3 }).map((h) => h.id)).toEqual(['c1']);
    expect(searchChats(more, 'cat', { before: 20 })).toEqual([]);
  });
  it('reads a chat as text, with the tools it used and paging', () => {
    const t = chatTranscript(convs[2]);
    expect(t).toMatch(/#0 User: add a login page/);
    expect(t).toMatch(/#1 Assistant \[used write_file\]: writing login\.html/);
    const long = { messages: Array.from({ length: 50 }, (_, i) => ({ role: 'user', content: 'x'.repeat(500) + i })) };
    expect(chatTranscript(long, { maxChars: 2000 })).toMatch(/more messages – read_chat with from=\d+/);
  });
});

describe('spill through runTool', async () => {
  const { runTool } = await import('../../src/tools.js');
  it('a long grep result is saved to .out and the model gets a pointer', async () => {
    const w = { id: 'sp', files: {} };
    const big = Array.from({ length: 3000 }, (_, i) => `needle ${i} ${'pad '.repeat(5)}`).join('\n');
    w.files['big.txt'] = { data: new TextEncoder().encode(big), mtime: 1 };
    const r = await runTool({ name: 'grep_files', arguments: JSON.stringify({ pattern: 'needle', max_results: 500 }) }, { workspace: w, settings: {} });
    const spill = Object.keys(w.files).find((p) => p.startsWith('.out/grep_files-'));
    expect(spill).toBeTruthy();
    expect(r.result).toMatch(new RegExp(`saved in ${spill.replace(/[.]/g, '\\.')}`));
    expect(new TextDecoder().decode(w.files[spill].data)).toMatch(/needle 499/);
  });
});

describe('a provider that refuses the tool turns (decision 408)', () => {
  it("knows SubQ's refusal, and not other 400s", () => {
    expect(toolTurnsRefused(new Error('HTTP 400 – server_error: Upstream request failed: [validation_error] Validation failed: input/4/output: must be string; input/4/output: must be array; input/4/output: must match a schema in anyOf'))).toBe(true);
    expect(toolTurnsRefused('HTTP 400 – messages/3/tool_call_id: required')).toBe(true);
    expect(toolTurnsRefused('HTTP 400 – Upstream request failed: [unsupported_parameter] Unrecognized request argument supplied: min_p.')).toBe(false);
    expect(toolTurnsRefused('HTTP 429 – overloaded')).toBe(false);
  });
  it('a model that refused gets text tool turns for a week', () => {
    const now = 1_000_000_000_000;
    expect(flatToolsFor({ flatToolTurns: { a: now - 1000 } }, 'a', now)).toBe(true);
    expect(flatToolsFor({ flatToolTurns: { a: now - FLAT_TOOLS_MS - 1 } }, 'a', now)).toBe(false);
    expect(flatToolsFor({}, 'a', now)).toBe(false);
  });
  // decision 445: SubQ Savant wrote "→ make_image({…})" as text once a chat held many of them
  it("as text, the model's own turns keep only its words; each call goes with its result", () => {
    const out = flattenToolTurns([
      { role: 'user', content: 'draw it' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'a', type: 'function', function: { name: 'make_image', arguments: '{"prompt":"a cat"}' } }] },
      { role: 'tool', tool_call_id: 'a', content: 'Saved output/cat.png' },
      { role: 'assistant', content: 'Now the dog.', tool_calls: [{ id: 'b', type: 'function', function: { name: 'list_files', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'b', content: 'cat.png' },
    ]);
    expect(out).toEqual([
      { role: 'user', content: 'draw it' },
      { role: 'user', content: '[Result of your make_image call with {"prompt":"a cat"} – from the app, not a message from the user]\nSaved output/cat.png' },
      { role: 'assistant', content: 'Now the dog.' },
      { role: 'user', content: '[Result of your list_files call – from the app, not a message from the user]\ncat.png' },
    ]);
    expect(JSON.stringify(out)).not.toContain('→');
  });
  // decision 535: "Is there something wrong with tool call returns? That is being interpreted as my messages? I am using
  // Muse Ember 1.1" – it greeted the user and restated its plan after every step
  it('as text, results say they are from the app, one step\'s results go together, and the model is told once what they are', async () => {
    const { FLAT_NOTE } = await import('../../src/context.js');
    const call = (id, name) => ({ id, type: 'function', function: { name, arguments: '{}' } });
    const msgs = [
      { role: 'system', content: 'You are Silver Wolf.' },
      { role: 'user', content: 'fix my PC' },
      { role: 'assistant', content: 'On it.', tool_calls: [call('a', 'pc_run'), call('b', 'todo_write')] },
      { role: 'tool', tool_call_id: 'a', content: '97.9%' },
      { role: 'tool', tool_call_id: 'b', content: 'To-do list updated.' },
      { role: 'assistant', content: '', tool_calls: [call('c', 'pc_run')] },
      { role: 'tool', tool_call_id: 'c', content: '100%' },
    ];
    const out = flattenToolTurns(msgs);
    expect(out.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(out[0].content).toBe(`You are Silver Wolf.\n\n${FLAT_NOTE}`);
    expect(out[3].content.match(/– from the app, not a message from the user\]/g)).toHaveLength(3); // both steps' results, one message
    expect(out[3].content).toContain('[Result of your todo_write call – from the app, not a message from the user]\nTo-do list updated.');
    expect(out.some((m) => 'flatResult' in m)).toBe(false);
    expect(msgs[0].content).toBe('You are Silver Wolf.'); // the request's own messages are not changed
    // flattened again (each step of a long run): the note is not added twice; nothing flattened, no note
    expect(flattenToolTurns(out)[0].content.split(FLAT_NOTE)).toHaveLength(2);
    expect(flattenToolTurns(msgs.slice(0, 2))[0].content).toBe('You are Silver Wolf.');
  });
  it('a call written out as text is read back – only for a tool offered, with valid JSON', () => {
    const said = 'Drawing it now.\n→ make_image({"prompt": "a cat (tabby) {fluffy}", "size": 512})\n→ rm_rf({"path":"/"})\n-> list_files({})';
    const r = textToolCalls(said, ['make_image', 'list_files']);
    expect(r.calls).toEqual([
      { name: 'make_image', arguments: '{"prompt":"a cat (tabby) {fluffy}","size":512}' },
      { name: 'list_files', arguments: '{}' },
    ]);
    expect(r.rest).toBe('Drawing it now.\n\n→ rm_rf({"path":"/"})');
    expect(textToolCalls('→ make_image({"prompt": broken})', ['make_image']).calls).toEqual([]);
    expect(textToolCalls('I would call make_image next.', ['make_image']).calls).toEqual([]);
  });
});

// decision 444: a thinking model's reasoning back within a reply
describe('reasoning sent back', () => {
  it("a provider's refusal of it is known; then it is not sent for a week", () => {
    expect(reasoningEchoRefused("HTTP 400 – 'messages.2' : property 'reasoning' is unsupported")).toBe(true);
    expect(reasoningEchoRefused('HTTP 400 – Extra inputs are not permitted: messages.1.reasoning_content')).toBe(true);
    expect(reasoningEchoRefused('HTTP 400 – messages/3/tool_call_id: required')).toBe(false);
    const now = 1_000_000_000_000;
    expect(reasoningBackRefused({ noReasoningBack: { m: now - 5 } }, 'm', now)).toBe(true);
    expect(reasoningBackRefused({}, 'm', now)).toBe(false);
    expect(withoutReasoning([{ role: 'assistant', content: 'x', reasoning_content: 'r', tool_calls: [] }, { role: 'user', content: 'y' }])).toEqual([{ role: 'assistant', content: 'x', tool_calls: [] }, { role: 'user', content: 'y' }]);
  });
});
