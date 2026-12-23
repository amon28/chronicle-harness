import { describe, expect, it, vi } from 'vitest';
import { cleanTr, holdParts, isPlainText, keepTr, langName, putBack, translateText, trMessages, trOf, trOn, trParts } from '../../src/translate.js';
import { ALT_FIELDS } from '../../src/versions.js';
import { stripStage } from '../../src/stages.js';
import { splitQuotes, withQuotes } from '../../src/quotes.js';

// decision 613: translation both ways, kept beside the message
const loud = async (msgs) => msgs.at(-1).content.toUpperCase();

describe('a message and its other side', () => {
  it('fits only the wording it was made of', () => {
    const m = { role: 'assistant', content: 'Hello' };
    expect(trOf(m)).toBe(null);
    keepTr(m, 'Hola', 'Spanish');
    expect(trOf(m).text).toBe('Hola');
    m.content = 'Hello there';
    expect(trOf(m)).toBe(null);
    expect(ALT_FIELDS).toContain('tr'); // each version of a reply has its own
  });
  it('is on with two different languages', () => {
    expect(trOn({ translate: { on: true, mine: 'Filipino', theirs: 'English' } })).toBe(true);
    expect([trOn({}), trOn(null), trOn({ translate: { on: true, mine: 'English', theirs: 'English' } }), trOn({ translate: { mine: 'a', theirs: 'b' } })]).toEqual([false, false, false, false]);
  });
  it('commands are not a message', () => expect(['/compact', '!ls', '# note', '...', 'Hi!', '*waves* /me'].map(isPlainText)).toEqual([false, false, false, false, true, true]));
  it('the language of the phone', () => expect([langName('pt-BR', ['English', 'Portuguese']), langName('zh-CN', ['Chinese (Simplified)']), langName('xx', ['English'])]).toEqual(['Portuguese', 'Chinese (Simplified)', '']));
});

describe('the text', () => {
  const md = '*She smiles.* "Hi {{user}}" ![a red door, rain](imagine: a door)\n\n```js\nlet a = 1;\n```\nSee https://x.org/a <b>bold</b> @src/a.js';
  it('code, pictures, links and tags come back letter for letter', async () => {
    const { text, kept } = holdParts(md);
    expect(text).toBe('*She smiles.* "Hi ⟦1⟧" ⟦2⟧\n\n⟦3⟧\nSee ⟦4⟧ ⟦5⟧bold⟦6⟧ ⟦7⟧');
    expect(putBack(text, kept)).toBe(md);
    expect(await translateText(md, 'X', loud)).toBe(md.replace('She smiles', 'SHE SMILES').replace('Hi', 'HI').replace('See', 'SEE').replace('bold<', 'BOLD<'));
  });
  it('a picture the model dropped is not lost; a mark it made up goes', () => expect(putBack('Hola ⟦9⟧', ['![a](imagine: x)', '<b>'])).toBe('Hola\n\n![a](imagine: x)'));
  it('nothing to translate asks no one', async () => {
    const ask = vi.fn();
    expect(await translateText('```\ncode\n```', 'X', ask)).toBe('```\ncode\n```');
    expect(ask).not.toHaveBeenCalled();
  });
  it('a long one goes in parts, none longer than asked, nothing lost', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `Sentence ${i} is here. `.repeat(6).trim()).join('\n\n');
    const parts = trParts(long, 400);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(400);
    expect(parts.join('').replace(/\s/g, '')).toBe(long.replace(/\s/g, ''));
    const one = 'word '.repeat(300).trim();
    expect(trParts(one, 200).join('').replace(/\s/g, '')).toBe(one.replace(/\s/g, ''));
    expect((await translateText(long, 'X', loud, { max: 400 })).replace(/\s/g, '')).toBe(long.toUpperCase().replace(/\s/g, ''));
  });
  it('a stage’s own block is not sent, the choices are', async () => {
    const t = 'Hi.\n<choices>\n- Go\n- Stay\n</choices><stage>{"a":1}</stage>';
    expect(await translateText(t, 'X', async (m) => m.at(-1).content.replace('Go', 'Ve').replace('Stay', 'Queda'))).toBe(stripStage(t).replace('Go', 'Ve').replace('Stay', 'Queda'));
  });
  it('whose words a quote is stays as it is, so it is still known as a quote (decision 617)', async () => {
    const said = withQuotes('and this?', [{ kind: 'quote', who: 'reply', text: 'the red door' }]);
    const out = await translateText(said, 'X', loud);
    expect(out).toContain('THE RED DOOR');
    expect(splitQuotes(out)).toMatchObject({ own: 'AND THIS?' });
    expect(splitQuotes(out).quoted).toHaveLength(1);
  });
  it('an empty or failed answer is an error, never an empty message', async () => {
    await expect(translateText('Hi', 'X', async () => ' ')).rejects.toThrow('no translation');
    await expect(translateText('Hi', 'X', async () => Promise.reject(new Error('cut')))).rejects.toThrow('cut');
  });
  it('the answer without a model’s wrapping', () => {
    expect(cleanTr('<think>hm</think>\n“Hola”', 'Hi')).toBe('Hola');
    expect(cleanTr('"Hola"', '"Hi"')).toBe('"Hola"');
    const sys = trMessages('Hi', 'Spanish', { from: 'English', before: 'Who?', names: ['Mira'] })[0].content;
    expect(sys).toMatch(/from English into Spanish[\s\S]*Mira[\s\S]*Who\?/);
  });
});
