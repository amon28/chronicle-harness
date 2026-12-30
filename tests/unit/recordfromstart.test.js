import { describe, it, expect } from 'vitest';
import { nextRecord, shortOf, structuredRecord, RECORD_MAX } from '../../src/foldcontext.js';

// record-from-start: a chat compacted again and again keeps its task and all the files it changed
const call = (name, args, result = 'ok') => ({ name, arguments: JSON.stringify(args), result, status: 'done' });
const user = (content, extra = {}) => ({ role: 'user', content, ...extra });
const reply = (calls = [], extra = {}) => ({ role: 'assistant', content: 'Done.', rounds: [{ content: '', calls }], ...extra });
const TASK = 'TASK-ALPHA: build the shop for Alex. Never touch billing/.';
const FILES = Array.from({ length: 96 }, (_, i) => `src/part${Math.floor(i / 12)}/file${i}.js`);
/** 12 questions of the chat, each with one changed file and five commands. */
const part = (c) => FILES.slice(c * 12, c * 12 + 12).flatMap((path, t) => [
  user(c + t === 0 ? TASK : `Go on with part ${c}.${t}. ${'Some more words. '.repeat(20)}`),
  reply([call('edit_file', { path }, 'Edited'), ...Array.from({ length: 5 }, (_, k) => call('shell', { command: `npm test -- ${path} ${k}` }, 'exit code 0'))]),
]);
/** As engine.js stores it. */
const store = ({ text, carry, lead }, end, said = '') => ({ text: (said ? `In short: ${said}\n\n` : lead) + text, upto: end, style: 'both', ...(carry ? { carry } : {}) });
/** As the app did it before (and with the switch off): the last record in front of the new part. */
const before = (chat, sum, end) => ({ text: structuredRecord(chat, { from: sum?.upto || 0, to: end, prev: sum?.text || '' }), upto: end, style: 'both' });
const next = (chat, sum, end = chat.length, opts = {}) => nextRecord(chat, sum, sum?.upto || 0, end, opts);
const missing = (text) => FILES.filter((f) => !text.includes(f));
const MODEL = 'MODEL SUMMARY\n## Goal\nA shop.\n## Key decisions\nSQLite, not JSON.';

describe('a chat compacted many times', () => {
  it('keeps the task and all 96 files after 8 compactions', () => {
    const chat = [];
    let sum = null;
    for (let c = 0; c < 8; c++) {
      chat.push(...part(c));
      sum = store(next(chat, sum), chat.length, `state ${c}`);
      expect(sum.text).toContain(`#0: ${TASK}`);
      expect(missing(sum.text)).toEqual(FILES.slice(chat.length / 2));
    }
    expect(sum.text).toContain('[Structured record of messages #0–#191');
    expect(sum.text).not.toContain('## Earlier record');
    expect(sum.text.length).toBeLessThan(RECORD_MAX);
  });

  it('a record stored by an older version, worn down already, is whole again', () => {
    const chat = [];
    let sum = null;
    for (let c = 0; c < 7; c++) sum = before(chat, sum, chat.push(...part(c)));
    expect(sum.text).not.toContain('TASK-ALPHA'); // what the older version left
    expect(missing(sum.text).length).toBeGreaterThan(12);
    chat.push(...part(7));
    const r = next(chat, sum);
    expect(r.text).toContain(TASK);
    expect(missing(r.text)).toEqual([]);
    expect(r.carry).toBe('');
  });

  it('a message hidden later is no longer in the record', () => {
    const chat = part(0);
    const sum = store(next(chat, null), chat.length);
    chat[2].hidden = true;
    chat[0].hidden = true;
    chat.push(...part(1));
    const { text } = next(chat, sum);
    expect(text).not.toContain('part 0.1.');
    expect(text).not.toContain('TASK-ALPHA');
    expect(text).toContain('What the user said (verbatim)\n#4: Go on with part 0.2.');
  });
});

describe('a summary a model wrote alone', () => {
  it('is carried on, through every later compaction', () => {
    const chat = part(0);
    const model = { text: MODEL, upto: chat.length };
    chat.push(...part(1));
    const first = next(chat, model);
    expect(first.text).toBe(before(chat, model, chat.length).text); // the first one: exactly as before
    let sum = store(first, chat.length);
    for (let c = 2; c < 8; c++) {
      chat.push(...part(c));
      sum = store(next(chat, sum), chat.length);
      expect(sum.text.split(MODEL).length).toBe(2); // there, once
      expect(sum.text).toContain(TASK);
      expect(missing(sum.text)).toEqual(FILES.slice(chat.length / 2));
    }
  });
  it('is found in a record of an older version, which did not keep it apart', () => {
    const chat = [...part(0), ...part(1)];
    const old = before(chat, { text: MODEL, upto: 24 }, chat.length);
    chat.push(...part(2));
    expect(next(chat, old).carry).toBe(MODEL);
    expect(next(chat, { ...old, text: `In short: x\n\n${old.text}` }).carry).toBe(MODEL);
    // … also below a second record, and a record alone is not taken for one
    const older = before(chat, before(chat, { text: MODEL, upto: 2 }, 6), 12);
    expect(next(chat, older).carry).toBe(MODEL);
    expect(next(chat, before(chat, before(chat, null, 6), 12)).carry).toBe('');
  });
});

describe('the last short summary (style "both")', () => {
  it('stands in front when no new one is written, and says up to where it goes', () => {
    const chat = part(0);
    let sum = store(next(chat, null), chat.length, 'the shop\n\nis half done');
    expect(shortOf(sum)).toBe('the shop\n\nis half done');
    for (let c = 1; c < 4; c++) {
      chat.push(...part(c));
      sum = store(next(chat, sum), chat.length);
      expect(sum.text.startsWith('In short (up to #23): the shop\n\nis half done\n\n[Structured record of messages #0–')).toBe(true);
      expect(shortOf(sum)).toBe('the shop\n\nis half done');
    }
    const { text, lead } = next(chat, sum, chat.length, { maxChars: 6000 });
    expect((lead + text).length).toBeLessThanOrEqual(6000);
  });
});

describe('a chat whose first messages are gone (a file cut by hand)', () => {
  it('carries the old record on: only it still knows them', () => {
    const chat = [...part(0), ...part(1)];
    const sum = store(next(chat, null, 24), 24);
    chat.splice(0, 12);
    let s = store(next(chat, sum), chat.length);
    expect(s.text).toContain(TASK);
    expect(missing(s.text)).toEqual(FILES.slice(24));
    chat.push(...part(2), ...part(3));
    s = store(next(chat, s), chat.length);
    expect(s.text).toContain(TASK);
    expect(missing(s.text)).toEqual(FILES.slice(48));
    expect(s.text.split(TASK).length).toBe(2);
  });
});

describe('the record stays bounded', () => {
  const big = [user(TASK)];
  for (let i = 0; i < 1500; i++) big.push(reply([call('write_file', { path: `src/some/longer/folder${i % 9}/file-${i}.js`, content: 'x' }, 'Wrote'), call('shell', { command: `run ${i}` }, 'exit code 0')]), user(`Next ${i}. ${'word '.repeat(50)}`));
  it('files that no longer fit are counted, the ones changed last are named', () => {
    const { text } = next(big, null);
    expect(text.length).toBeLessThanOrEqual(RECORD_MAX);
    expect(text).toContain(TASK);
    expect(text).toContain('file-1499.js');
    const named = /created: (.*)/.exec(text)[1].split(', ').length;
    expect(named).toBeGreaterThan(100);
    expect(text).toContain(`[${1500 - named} more files not named, last touched before these: ${1500 - named} created – read_chat`);
    expect(text).toMatch(/earlier messages \(between #2 and #\d+\) not quoted/);
  });
  it('a file changed again counts as new, and each kind is counted', () => {
    const chat = [...big, reply([call('edit_file', { path: 'src/some/longer/folder0/file-0.js' }, 'Edited')])];
    chat.splice(3, 0, reply([call('delete_file', { path: 'gone.js' }, 'Deleted')]));
    const { text } = next(chat, null);
    expect(text).toContain('file-0.js');
    expect(text).toMatch(/more files not named, last touched before these: \d+ created, 1 deleted –/);
  });
  it('for a model with little room every part shrinks, nothing is cut in the middle', () => {
    const { text } = next(big, null, big.length, { maxChars: 6000 });
    expect(text.length).toBeLessThanOrEqual(6000);
    expect(text).toContain(TASK);
    expect(text).toMatch(/more files not named/);
    expect(text).not.toContain('record cut to fit');
  });
});

describe('found in review', () => {
  it('what was asked to be kept with /compact stays through later compactions, and a new wish joins it', () => {
    const chat = part(0);
    let sum = store(next(chat, null, chat.length, { focus: 'the colour codes' }), chat.length, 'x');
    chat.push(...part(1));
    sum = store(next(chat, sum), chat.length, 'y');
    expect(sum.text).toContain('## The user asked to keep in particular\nthe colour codes');
    chat.push(...part(2));
    sum = store(next(chat, sum, chat.length, { focus: 'the prices' }), chat.length);
    chat.push(...part(3));
    expect(next(chat, sum).text).toContain('## The user asked to keep in particular\nthe prices; the colour codes');
    expect(next(chat, sum, chat.length, { focus: 'the prices' }).text).toContain('particular\nthe prices; the colour codes\n');
  });

  it("a model's own summary that an older version had clipped is kept", () => {
    const chat = part(0);
    const said = `${'Some words of the model. '.repeat(500)}DECISION: SQLite.`;
    const sum = { ...before(chat, { text: said, upto: 0 }, 6) };
    const old = { ...sum, text: sum.text.replace('#0–#', '#2–#') };
    expect(old.text).toMatch(/## Earlier record\n… /);
    chat.push(...part(1));
    expect(next(chat, old).text).toContain('DECISION: SQLite.');
  });

  it('the short summary in front does not push a small record over its size', () => {
    const chat = [...part(0), ...part(1)];
    const sum = store(next(chat, null), chat.length, 'word '.repeat(400));
    chat.push(...part(2));
    const { text, lead } = next(chat, sum, chat.length, { maxChars: 2640 });
    expect(lead.length + text.length).toBeLessThanOrEqual(2640);
  });

  it('a model with much room does not get a longer record than the usual', () => {
    const long = 'words '.repeat(400);
    const call = (i) => ({ id: `${i}`, name: 'write_file', arguments: JSON.stringify({ path: `src/${'deep/'.repeat(12)}file${i}.js`, content: 'x' }), result: 'Error: no room', status: 'error' });
    const chat = Array.from({ length: 300 }, (_, i) => [{ role: 'user', content: `${i} ${long}` }, { role: 'assistant', content: long, rounds: [{ calls: [call(i)] }] }]).flat();
    const sum = { text: `MODEL ${long.repeat(6)}`, upto: 0 };
    expect(next(chat, sum, chat.length, { maxChars: 1000000 }).text.length).toBeLessThanOrEqual(RECORD_MAX);
  });

  it('a step nobody saw the end of is not called failed or cancelled', () => {
    const call = (id, args) => ({ id, name: 'shell', arguments: JSON.stringify(args), result: '[Outcome unknown…]', status: 'cancelled', unsure: true });
    const chat = [{ role: 'user', content: 'ship it' }, { role: 'assistant', content: '', rounds: [{ calls: [call('a', { command: 'git push' }), call('b', { path: 'npm publish' })] }] }];
    const { text } = next(chat, null);
    expect(text).toContain('git push → outcome unknown');
    expect(text).toContain('npm publish → outcome unknown'); // an agent's own step
    expect(text).toContain('shell git push (outcome unknown)');
    expect(text).not.toMatch(/→ failed|\(cancelled\)/);
  });
});
