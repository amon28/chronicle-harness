// Decision 603: a retried reply keeps its older versions while it is written, and what follows when a chat is cut back.
import { describe, expect, it } from 'vitest';
import { altSnapshot, cutMarks, keepShown, olderVersions, settledCount, stillAsRead } from '../../src/versions.js';
import { chatModelId } from '../../src/chatmodel.js';

const user = (content) => ({ role: 'user', content });
const reply = (content, more = {}) => ({ role: 'assistant', content, ...more });

describe('a retried reply', () => {
  it('has its older versions, and the messages kept with them, before a word of it is written', () => {
    const old = { ...altSnapshot(reply('first')), tail: [user('next'), reply('and on')] };
    const msg = { role: 'assistant', content: '', streaming: true, ...olderVersions([old]) };
    // what is saved when Android closes the app now
    const saved = JSON.parse(JSON.stringify(msg));
    expect(saved.alts).toHaveLength(2);
    expect(saved.altIndex).toBe(1);
    expect(saved.alts[0]).toMatchObject({ content: 'first', tail: [{ content: 'next' }, { content: 'and on' }] });
    // finished (or closed at the next start): its own place is filled, the older one untouched
    keepShown(Object.assign(msg, { content: 'second' }));
    expect(msg.alts.map((a) => a.content)).toEqual(['first', 'second']);
    expect(msg.alts[0].tail).toHaveLength(2);
  });
  it('a first reply has no versions', () => {
    expect(olderVersions(null)).toEqual({});
    expect(keepShown(reply('x'))).toEqual(reply('x'));
  });
});

describe('a chat cut back to an earlier message', () => {
  it('its story memory and notes read on from there; a summary of more than is left goes', () => {
    const conv = { summary: { upto: 20 }, story: { upto: 30, text: 's' }, episodes: { upto: 40 } };
    cutMarks(conv, 10);
    expect(conv).toEqual({ story: { upto: 10, text: 's' }, episodes: { upto: 10 } });
  });
  it('what ends before the cut stays as it is', () => {
    const conv = { summary: { upto: 6 }, episodes: { upto: 8 } };
    cutMarks(conv, 8);
    expect(conv).toEqual({ summary: { upto: 6 }, episodes: { upto: 8 } });
  });
});

describe('what a helper read is still there when it answers', () => {
  const chat = () => [user('hi'), reply('She smiles.'), user('and?'), reply('She leaves.')];
  it('new messages, and a reply that went on, change nothing', () => {
    const m = chat();
    const ok = stillAsRead(m, 0, 4);
    m.push(user('wait'));
    m[3].content += ' The door closes.';
    expect(ok(m)).toBe(true);
  });
  it('a retry, an edit and a delete do', () => {
    for (const change of [(m) => m.splice(3, 1, reply('She stays.')), (m) => (m[1].content = 'She frowns.'), (m) => m.splice(1, 1), (m) => m.splice(2)]) {
      const m = chat();
      const ok = stillAsRead(m, 0, 4);
      change(m);
      expect(ok(m)).toBe(false);
    }
  });
  it('only the messages read count', () => {
    const m = chat();
    const ok = stillAsRead(m, 2, 4);
    m[0].content = 'hello';
    expect(ok(m)).toBe(true);
  });
  it('a reply still being written is not read', () => {
    expect(settledCount([user('a'), reply('b'), user('c'), reply('half', { streaming: true })])).toBe(3);
    expect(settledCount([user('a')])).toBe(1);
  });
});

describe('the model a chat uses', () => {
  const set = { last: 'its-own', app: 'other-chats' };
  it('off screen: the chat\'s own, not the one of the chat on screen', () => {
    expect(chatModelId({ ...set, onScreen: false })).toBe('its-own');
    expect(chatModelId({ ...set, last: '', onScreen: false })).toBe('other-chats'); // its model is gone from the list
  });
  it('on screen: the one selected', () => expect(chatModelId({ ...set, onScreen: true })).toBe('other-chats'));
  it('a choice for the reply, the speaker, the chat, the preset or the character still wins, in that order', () => {
    const all = { ...set, onScreen: false, override: 'o', speaker: 's', pin: 'p', preset: 'r', own: 'c' };
    const order = [];
    for (const k of ['override', 'speaker', 'pin', 'preset', 'own', 'last']) {
      order.push(chatModelId(all));
      all[k] = '';
    }
    expect(order).toEqual(['o', 's', 'p', 'r', 'c', 'its-own']);
  });
});
