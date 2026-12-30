// Decision 694: the app's own notes in an agent's reply are notices, not the character's words.
import { describe, it, expect } from 'vitest';
import { acpRounds, agentReplyText, agentTurnForModel } from '../../src/acp.js';
import { appMessageNotice, keepRoundNotes, layoutOf, noticeOf, piecesFor, roundWords, setWords, wordsOf } from '../../src/notices.js';
import { withEarlierTurns } from '../../src/ccmodels.js';
import { keepTr, trOf } from '../../src/translate.js';
import { isReadable } from '../../src/readaloud.js';
import { lastLine } from '../../src/widgetdata.js';
import { needsList } from '../../src/needs.js';
import { chunkText } from '../../src/chatindex.js';
import { learnTranscript } from '../../src/learn.js';
import { chatPart } from '../../src/recap.js';
import { buildSuggest } from '../../src/suggest.js';
import { toReadable, toStChat } from '../../src/stchat.js';
import { chatHtml } from '../../src/chathtml.js';
import { timelineOf } from '../../src/timeline.js';
import { alternates } from '../../src/storymap.js';

const RESTART = "_(A new Claude Code session: Claude Code had been restarted (Android stops the app's Linux after a while in the background) and could not reopen this chat's session (no such session). It was given the chat so far as context.)_\n\n";
const note = (s, more = {}) => ({ t: 'text', app: true, s, ...more });
const say = (s) => ({ t: 'text', s });
const tool = (title) => ({ t: 'tool', title, kind: 'execute', status: 'completed', input: {}, output: 'ok' });
/** A finished reply as acp-ui.js keeps it – also what an old chat holds. */
const reply = (...acpParts) => {
  const { rounds, content } = acpRounds(acpParts);
  return { role: 'assistant', acpParts, rounds, content, at: 1000 };
};
const lines = (list) => list.map((n) => noticeOf(n).line);

describe('each note as one short line, with all of it after a tap', () => {
  it.each([
    [RESTART, 'Claude Code restarted · chat restored', /had been restarted .*no such session.*may be lost/s],
    ["_(A new Claude Code session: This chat's session had been closed to save memory while you were away, and Claude Code could not reopen it. It was given the chat so far as context.)_", 'New Claude Code session · chat restored', /closed to save memory.*may be lost/s],
    ["_(A new Codex session: the chat changed since Codex last saw it (an edit, a retry, a swipe or a deleted message). It was given the chat so far as context.)_", 'New Codex session · chat restored', /The chat changed since Codex last saw it.*may be lost/s],
    ["_(A new agent session: this chat's persona or its prompt changed. It was given the chat so far as context.)_", 'New agent session · chat restored', /persona or its prompt changed/],
    ['_(A new session on the PC – it does not remember the earlier turns.)_', 'New session on the PC · earlier turns not remembered', /does not remember the earlier turns/],
    ["_(This chat's tools and MCP servers changed: the session was copied with the new setup – it keeps the conversation.)_", 'New setup · conversation kept', /tools and MCP servers changed/],
    ['_(Opus is not offered by Claude Code now – Sonnet answers. Pick another one in the model list.)_', 'Opus not available · Sonnet answers', /Pick another one in the model list/],
    ['_(Claude Code went on by itself – npm test ended)_', 'Claude Code went on by itself', /Nobody asked for this reply\. What started it: npm test ended\./],
    ['_(Claude Code went on by itself – a task it left running in the background ended)_', 'Claude Code went on by itself', /a task it left running/],
    ['\n\n_(stopped: cancelled)_', 'Stopped', /before it was finished.*cancelled/s],
    ['\n\n_(stopped: max_tokens)_', 'Stopped · length limit reached', /max_tokens/],
    ['\n\n_(stopped: max_turn_requests)_', 'Stopped · step limit reached', /max_turn_requests/],
    ['\n\n_(stopped: refusal)_', 'Stopped · the model declined', /refusal/],
    ['\n\n_(stopped: something_new)_', 'Stopped', /something_new/],
    ['_(stopped before it was sent)_', 'Stopped before it was sent', /goes along with your next one/],
    ['_Paused: this reply used 200k tokens; the goal stays open._', 'Paused · limit for one reply reached', /200k tokens; the goal stays open/],
    ['_Stopped after 50 tool steps. Say “continue” to keep going (or set a /goal to let it work longer)._', 'Paused after 50 steps', /Say “continue”/],
    ['The review was stopped.', 'Review stopped', /review/],
    ['_(Some note a later version writes. With more words.)_', 'Some note a later version writes', /With more words/],
  ])('%s', (s, line, more) => {
    const n = noticeOf({ s });
    expect(n.line).toBe(line);
    expect(n.line.length).toBeLessThan(66);
    expect(n.more).toMatch(more);
    expect(n.icon).toBeTruthy();
    expect(n.line + n.more).not.toMatch(/_\(|\)_/);
  });
  it('a chat too long to be given whole: the line says so', () => {
    const n = noticeOf({ s: RESTART, cut: true });
    expect(n.line).toBe('Claude Code restarted · only the newest part of the chat restored');
    expect(n.more).toMatch(/oldest part is missing/);
  });
  it('messages of the app to the model', () => {
    const T = '[Message from the Chronicle app, not from the user] ';
    const line = (t) => appMessageNotice(T + t, 'Claude Code').line;
    expect(line('Your ask_model job j1 is done. Call ask_model_status with job_id "j1" for its answer.')).toBe('Ask model job done');
    expect(line('Your shell job s1 finished with exit code 0 after 12 s: npm test\n(it printed nothing)')).toBe('Shell job finished with exit code 0');
    expect(line('Your shell job s1 hit its time limit and was stopped after 60 s: npm test')).toBe('Shell job hit its time limit and was stopped');
    expect(line('The chat “Test writer” you started with start_chat finished its first reply:\n\nDONE')).toBe('“Test writer” finished');
    expect(line('The chat “Test writer” you started with start_chat stopped: no key. The user can open it from the chat list.')).toBe('“Test writer” stopped');
    expect(line('2 things you started in the background ended while you were working:\n\n- a')).toBe('2 background tasks ended');
    expect(appMessageNotice(T + 'The chat “X” you started with start_chat finished its first reply:\n\nDONE', 'Claude Code').more).toBe('Chronicle → Claude Code:\nThe chat “X” you started with start_chat finished its first reply:\n\nDONE');
  });
});

describe('where the notes stand', () => {
  it('at the start: above the name; the words are the character’s alone', () => {
    const m = reply(note(RESTART), say('*She looks up.* "You’re back."'));
    expect(m.content).toContain('A new Claude Code session'); // kept as it was
    expect(wordsOf(m)).toBe('*She looks up.* "You’re back."');
    const l = layoutOf(m);
    expect(lines(l.start)).toEqual(['Claude Code restarted · chat restored']);
    expect(l.body).toHaveLength(1);
    expect(l.only).toBe(false);
  });
  it('before the first step, in the middle and at the end', () => {
    const m = reply(note('_(Claude Code went on by itself – x)_\n\n'), say('I look.'), tool('ls'), say('Half of'), note('\n\n_(stopped: max_tokens)_'), say(' it goes on.'), note('\n\n_(stopped: cancelled)_'));
    expect(m.rounds).toHaveLength(1);
    expect(roundWords(m, 0)).toBe('I look.');
    expect(wordsOf(m)).toBe('Half of\n\nit goes on.');
    const l = layoutOf(m);
    expect(lines(l.start)).toEqual(['Claude Code went on by itself']);
    expect(l.rounds[0].map((p) => (p.note ? 'note' : p.s.trim()))).toEqual(['I look.']);
    expect(l.body.map((p) => (p.note ? noticeOf(p.note).line : p.s.trim()))).toEqual(['Half of', 'Stopped · length limit reached', 'it goes on.', 'Stopped']);
  });
  it('a note alone: nobody spoke', () => {
    const m = reply(note('_(stopped before it was sent)_'));
    expect(wordsOf(m)).toBe('');
    expect(layoutOf(m).only).toBe(true);
    expect(layoutOf(reply(note(RESTART), note('\n\n_(stopped: cancelled)_'))).start).toHaveLength(2);
  });
  it('while it is written: the rounds may be a moment behind the parts', () => {
    const m = { role: 'assistant', streaming: true, content: '', acpParts: [note(RESTART)] };
    expect(wordsOf(m)).toBe('');
    expect(lines(layoutOf(m).start)).toEqual(['Claude Code restarted · chat restored']); // said while it still waits
    m.content = acpRounds(m.acpParts).content;
    expect(wordsOf(m)).toBe('');
    m.acpParts.push(say('One.'), tool('ls')); // the step came, the text is not composed again yet
    m.content = acpRounds(m.acpParts.slice(0, 2)).content;
    expect(wordsOf(m)).toBe('One.');
    expect(layoutOf(m).start).toHaveLength(1);
    Object.assign(m, acpRounds(m.acpParts));
    expect([wordsOf(m), roundWords(m, 0)]).toEqual(['', 'One.']);
    expect(layoutOf(m).start).toHaveLength(1);
  });
  it('a reply without notes is left alone, whatever it says', () => {
    const quoted = `The app said:\n\n${RESTART.trim()}`;
    const m = reply(say(quoted));
    expect(wordsOf(m)).toBe(quoted);
    expect(layoutOf(m)).toBe(null);
    expect(layoutOf({ role: 'assistant', content: 'Hi _(stopped: cancelled)_' })).toBe(null);
    expect(wordsOf({ role: 'user', content: '_Paused: this reply used it._' })).toBe('_Paused: this reply used it._');
    expect(wordsOf(null)).toBe('');
  });
  it('the pauses of the app’s own models, also after they went on', () => {
    const m = { role: 'assistant', content: 'Half done.\n\n_Stopped after 50 tool steps. Say “continue” to keep going (or set a /goal to let it work longer)._' };
    expect(wordsOf(m)).toBe('Half done.');
    expect(lines(layoutOf(m).body.filter((p) => p.note).map((p) => p.note))).toEqual(['Paused after 50 steps']);
    m.content += ' And the rest.';
    expect(wordsOf(m)).toBe('Half done.\n\nAnd the rest.');
  });
  it('another model took the reply over: its parts went, the note is still one', () => {
    const m = reply(note(RESTART), say('One.'), tool('ls'), say('Two.'));
    keepRoundNotes(m);
    delete m.acpParts;
    m.content = 'Three.';
    expect([roundWords(m, 0), wordsOf(m)]).toEqual(['One.', 'Three.']);
    expect(layoutOf(m).start).toHaveLength(1);
  });
  it('a version of a reply (swipe) is read the same', () => {
    const { acpParts, content, rounds } = reply(note(RESTART), say('Hi.'));
    expect(wordsOf({ acpParts, content, rounds })).toBe('Hi.');
  });
});

describe('what is kept and what a model is sent stay as they were', () => {
  const parts = () => [note(RESTART), say('One.'), tool('ls'), say('Two.'), note('\n\n_(stopped: max_tokens)_')];
  it('reading a reply changes nothing in it', () => {
    const m = reply(...parts());
    const was = JSON.stringify(m);
    layoutOf(m);
    wordsOf(m);
    roundWords(m, 0);
    expect(JSON.stringify(m)).toBe(was);
  });
  it('the texts for a new session and for another model hold the notes', () => {
    const m = reply(...parts());
    expect(agentReplyText(m.acpParts)).toContain('A new Claude Code session');
    expect(agentTurnForModel(m.acpParts)).toContain('stopped: max_tokens');
    expect(withEarlierTurns([{ role: 'user', content: 'Hi' }, m], 'next')).toContain('_(stopped: max_tokens)_');
  });
  it('edited: the box has the words, the notes stay notes, and what is sent is the edit with them', () => {
    const m = reply(note(RESTART), say('One.'), note('\n\n_(stopped: max_tokens)_'), say(' Two.'));
    expect(wordsOf(m)).toBe('One.\n\nTwo.');
    setWords(m, 'One.\n\nThree.');
    expect(wordsOf(m)).toBe('One.\n\nThree.');
    expect(layoutOf(m).start).toHaveLength(1);
    expect(layoutOf(m).body.map((p) => (p.note ? 'note' : p.s.trim()))).toEqual(['One.', 'note', 'Three.']);
    expect(agentReplyText(m.acpParts)).toBe(m.content);
    setWords(m, 'New.');
    expect(wordsOf(m)).toBe('New.');
    expect(m.content).toContain('A new Claude Code session');
    // with steps: the note before them stays with its round
    const s = reply(...parts());
    setWords(s, 'Edited.');
    expect([roundWords(s, 0), wordsOf(s)]).toEqual(['One.', 'Edited.']);
    expect(layoutOf(s).start).toHaveLength(1);
    // no notes: as before
    expect(setWords(reply(say('A')), 'B')).toMatchObject({ content: 'B', acpParts: [{ t: 'text', s: 'B' }] });
    expect(setWords({ role: 'assistant', content: 'A' }, ' B')).toEqual({ role: 'assistant', content: ' B' });
  });
});

describe('nothing else takes a note for the character’s words', () => {
  const m = reply(note(RESTART), say('*She smiles.* "Hello, Alex, it is good to see you."'), note('\n\n_(stopped: cancelled)_'));
  const only = reply(note('_(stopped before it was sent)_'));
  const NOTE = /Claude Code session|stopped/;
  const chat = (...ms) => ({ id: 'c', personaId: 'p', title: 'T', updatedAt: 5, messages: [{ role: 'user', content: 'Hello there', at: 900 }, ...ms] });
  it('not read aloud, not a reading when it is a note alone', () => {
    expect([isReadable(m), isReadable(only)]).toEqual([true, false]);
  });
  it('not translated: the translation is of the words, one with the note in it is out of date', () => {
    const t = { ...m };
    keepTr(t, 'Hallo, Alex', 'German');
    expect(trOf(t)?.text).toBe('Hallo, Alex');
    expect(piecesFor('Hallo, Alex', layoutOf(t).body).filter((p) => !p.note)).toEqual([{ s: 'Hallo, Alex' }]);
    expect(piecesFor('A\n\nB', [{ s: 'a' }, { note: { s: 'n' } }, { s: 'b' }]).map((p) => p.s ?? 'note')).toEqual(['A', 'note', 'B']);
    expect(piecesFor('A B', [{ s: 'a' }, { note: { s: 'n' } }, { s: 'b' }]).map((p) => p.s ?? 'note')).toEqual(['A B', 'note']);
  });
  it('not on the home screen, in what needs you, in search by meaning, in what is learned, in a recap, in a suggestion', () => {
    const c = chat(m);
    expect(lastLine(c)).not.toMatch(NOTE);
    expect(lastLine(chat(m, only))).toMatch(/Hello, Alex/);
    expect(needsList([c], { asking: new Set(), unseen: new Set(['c']), current: '' })[0].sub).not.toMatch(NOTE);
    expect(chunkText(m)).not.toMatch(NOTE);
    expect(learnTranscript([c.messages[0], m, only])).not.toMatch(NOTE);
    expect(chatPart(c, 0).lines.join('\n')).not.toMatch(NOTE);
    expect(buildSuggest(c.messages).user).not.toMatch(NOTE);
  });
  it('not as their words in an exported chat, the step list and the story map', () => {
    const c = chat(m, only);
    for (const out of [toReadable(c), toStChat(c), chatHtml(c)]) {
      expect(out).toMatch(/Hello, Alex/);
      expect(out).not.toMatch(NOTE);
    }
    expect(timelineOf(m).map((x) => x.text).join()).not.toMatch(NOTE);
    expect(alternates(chat({ ...m, alts: [{ ...only }, {}], altIndex: 1 }))[0].options.map((o) => o.snippet).join()).not.toMatch(NOTE);
  });
});
