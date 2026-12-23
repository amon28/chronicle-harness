// Reading aloud like an audiobook (decision 616): the pieces, skipping, the sleep timer.
import { describe, expect, it } from 'vitest';
import { asleep, isReadable, otherMessage, PIECE_ONLINE, PIECE_PHONE, piecesOf, timeLeft } from '../../src/readaloud.js';
import { isPrivateChat } from '../../src/privatechat.js';

const long = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i}.`).join(' ');

it('short pieces that end at a sentence, longer ones for an online voice, nothing lost', () => {
  const a = piecesOf([{ text: long, voice: 'v', engine: null }], 'm');
  expect(a.every((p) => p.text.length <= PIECE_PHONE && p.text.endsWith('.') && p.key === 'm' && p.voice === 'v')).toBe(true);
  expect(a.map((p) => p.text).join(' ')).toBe(long);
  const b = piecesOf([{ text: long, engine: 'elevenlabs' }], 'm', (p) => p.engine === 'elevenlabs');
  expect(b.length).toBeLessThan(a.length);
  expect(b[0].text.length).toBeGreaterThan(PIECE_PHONE);
  expect(b[0].text.length).toBeLessThanOrEqual(PIECE_ONLINE);
  expect(piecesOf([{ text: '  ' }], 'm')).toEqual([]);
});

it('two voices in one message stay in order', () => {
  expect(piecesOf([{ text: 'Hi.', voice: 'a' }, { text: 'Hello.', voice: 'b' }], 1).map((p) => p.voice)).toEqual(['a', 'b']);
});

it('what the whole chat reads leaves out what nobody wants to hear', () => {
  const ok = { role: 'user', content: 'x' };
  expect(isReadable(ok)).toBe(true);
  for (const no of [{ streaming: true }, { error: 'e' }, { fromApp: true }, { scheduled: true }, { shellCmd: true }, { shellOut: true }, { content: ' ' }]) expect(isReadable({ ...ok, ...no })).toBe(false);
  expect(isReadable(undefined)).toBe(false);
});

describe('moving by message', () => {
  const p = ['a', 'a', 'b', 'b', 'c'].map((key) => ({ key }));
  it('the start of the next and of the one before', () => {
    expect(otherMessage(p, 0, 1)).toBe(2);
    expect(otherMessage(p, 3, 1)).toBe(4);
    expect(otherMessage(p, 4, 1)).toBe(-1);
    expect(otherMessage(p, 4, -1)).toBe(2);
    expect(otherMessage(p, 3, -1)).toBe(0);
    expect(otherMessage(p, 1, -1)).toBe(-1);
  });
});

it('the sleep timer ends it between two pieces', () => {
  expect(asleep(null, { key: 'a' })).toBe(false);
  expect(asleep({ at: 100 }, { key: 'a' }, 99)).toBe(false);
  expect(asleep({ at: 100 }, { key: 'a' }, 100)).toBe(true);
  expect(asleep({ key: 'a' }, { key: 'a' })).toBe(false);
  expect(asleep({ key: 'a' }, { key: 'b' })).toBe(true);
  expect(asleep({ key: 'a' }, undefined)).toBe(true);
});

it('how long it takes', () => {
  const p = [{ text: 'x'.repeat(9000) }, { text: 'x'.repeat(9000) }];
  expect(timeLeft(p)).toBe('about 20 min');
  expect(timeLeft(p, 1, 2)).toBe('about 5 min');
  expect(timeLeft([{ text: 'hi' }])).toBe('under a minute');
  expect(timeLeft(Array(20).fill(p[0]))).toBe('about 3.3 h');
});

it('temporary and locked chats are private', () => {
  expect(isPrivateChat({ id: 'a' })).toBe(false);
  expect(isPrivateChat({ temp: true })).toBe(true);
  expect(isPrivateChat({ locked: true })).toBe(true);
  expect(isPrivateChat(null)).toBe(true);
});
