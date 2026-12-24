// Decision 650 (the audit of every feature): roleplay. Each of these failed before it.
import { describe, it, expect } from 'vitest';
import { activePreset, importPreset } from '../../src/rppresets.js';
import { cleanTracker, fieldList } from '../../src/tracker.js';
import { activeLore, splitKeys } from '../../src/lore.js';
import { runsAway } from '../../src/saferegex.js';
import { applyRegexScripts } from '../../src/regexscripts.js';
import { expandMacros } from '../../src/rp.js';

describe('decision 650', () => {
  it('a chat whose own preset was deleted uses the default preset (decision 261, the delete question)', () => {
    const d = { id: 'd', name: 'My default' };
    expect(activePreset({ rpPresets: [d], rpPresetId: 'd' }, { rpPreset: 'deleted' })).toBe(d);
  });

  it('a refusal with a colon does not become the scene sheet', () => {
    expect(cleanTracker('I cannot do this: the scene is not allowed.', fieldList('Time, Location'))).toBe('');
  });

  it('a preset file with a wrong type does not break building the prompt', () => {
    let p;
    try {
      p = importPreset(JSON.stringify({ chronicleRpPreset: 1, name: 'x', rpPhi: 5 }));
    } catch {
      return; // refusing the file is right too
    }
    expect(() => expandMacros(p.rpPhi || '', {})).not.toThrow();
  });

  it('a slow /regex/ key from an imported lorebook does not freeze the app', () => {
    const books = [{ id: 'b', entries: [{ id: 'e', keys: ['/(a+)+$/'], content: 'x' }] }];
    const t = performance.now();
    activeLore(books, 'a'.repeat(27) + '!');
    expect(performance.now() - t).toBeLessThan(1000);
  });

  it('only patterns that run away are refused', () => {
    for (const bad of ['(a+)+$', '(\\w+\\s*)+\\.$', '(?:x+x+)+y', '(a|a)*b', '([a-z]+)*\\d']) expect(runsAway(bad), bad).toBe(true);
    for (const ok of ['(?:\\w+ )+', 'to{1,3}wer', '(?:.*\\n)+', '\\*([^*]+)\\*', '<think>[\\s\\S]*?</think>', '(?:^|\\n)\\(OOC:[^)]*\\)', '(foo|bar)+', '(ha){2,}']) expect(runsAway(ok), ok).toBe(false);
    const t = performance.now();
    expect(applyRegexScripts('a'.repeat(40) + '!', [{ find: '/(a+)+$/', replace: 'x' }], { who: 'ai', stage: 'save' })).toBe('a'.repeat(40) + '!');
    expect(performance.now() - t).toBeLessThan(1000);
  });

  it('keys in one line: a comma inside a /regex/ belongs to it', () => {
    expect(splitKeys('/to{1,3}wer/i, mill,  a/b , , /x\\/y,z/')).toEqual(['/to{1,3}wer/i', 'mill', 'a/b', '/x\\/y,z/']);
    expect(splitKeys('/ooc, note')).toEqual(['/ooc', 'note']);
    expect(splitKeys('')).toEqual([]);
  });

  it('a preset file keeps what is right in it, its stop words too', () => {
    const p = importPreset(JSON.stringify({ chronicleRpPreset: 1, name: 'x', rpPhi: 5, rpMain: 'Be brief.', rpNoteDepth: 4, samplers: { temperature: 0.8, stop: ['END'] } }));
    expect(p).toMatchObject({ rpMain: 'Be brief.', rpNoteDepth: 4, samplers: { temperature: 0.8, stop: ['END'] } });
    expect(p.rpPhi).toBeUndefined();
  });

  it('a cooldown set by a reply that was retried does not count; one from before does', () => {
    const books = [{ id: 'b', entries: [{ id: 'e', keys: ['mill'], content: 'x', cooldown: 5 }] }];
    const first = activeLore(books, 'the mill', { turn: 3 });
    expect(first.hits).toHaveLength(1);
    expect(activeLore(books, 'the mill', { turn: 3, timers: first.timers }).hits).toHaveLength(1);
    expect(activeLore(books, 'the mill', { turn: 5, timers: first.timers }).hits).toHaveLength(0);
  });
});
