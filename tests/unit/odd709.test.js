// Decision 709: the rows marked "odd" in the audit (decision 650) that a user would notice. Each failed before.
import { describe, expect, it } from 'vitest';
import { readCard } from '../../src/cards.js';
import { buildIntent } from '../../src/intents.js';
import { appBlocked } from '../../src/private.js';
import { importPreset } from '../../src/rppresets.js';
import { putBack } from '../../src/translate.js';
import { widgetData } from '../../src/widgetdata.js';

const cardFile = (data) => new File([JSON.stringify({ spec: 'chara_card_v2', data })], 'card.json', { type: 'application/json' });

describe('a character card with a list or a number where a text belongs', () => {
  it('is read, as text', async () => {
    const { card } = await readCard(cardFile({ name: 'Mira', description: ['Tall.', 'Quiet.'], personality: 7, first_mes: 'Hi', alternate_greetings: ['Hello', 5] }));
    expect(card.description).toBe('Tall.\nQuiet.');
    expect(card.personality).toBe('7');
    expect(card.first_mes).toBe('Hi');
    expect(card.alternate_greetings).toEqual(['Hello', '5']);
  });
  it('an object there says nothing', async () => {
    const { card } = await readCard(cardFile({ name: 'Mira', scenario: { a: 1 }, description: 'Tall.' }));
    expect(card.scenario).toBe('');
  });
});

it('a timer never reads "1 h 60 min"', () => {
  const says = (seconds) => buildIntent({ kind: 'timer', seconds }).summary;
  expect(says(7170)).toContain('2 h timer');
  expect(says(5400)).toContain('1 h 30 min');
  expect(says(3600)).toContain('1 h timer');
  expect(says(300)).toContain('5 min');
});

it('the big banks’ own apps are not offered for notifications either', () => {
  for (const p of ['com.chase.sig.android', 'com.wf.wellsfargomobile', 'com.infonow.bofa', 'com.citi.citimobile', 'com.citibank.mobile.au', 'com.citibanamex.banamexmobile', 'uk.co.hsbc.hsbcukmobilebanking', 'com.starfinanz.smob.android.sfinanzstatus', 'de.commerzbanking.mobil', 'com.bankofbaroda.mconnect', 'com.venmo', 'com.squareup.cash'])
    expect(appBlocked(p), p).toBe(true);
  for (const p of ['com.whatsapp', 'com.google.android.gm', 'com.spotify.music', 'org.thoughtcrime.securesms', 'sp0n.citizen', 'ru.citilink', 'com.citizenwatch.app', 'com.citymapper.app.release']) expect(appBlocked(p), p).toBe(false);
});

describe('a SillyTavern preset', () => {
  const st = (enabled) =>
    JSON.stringify({
      temperature: 1,
      prompts: [
        { identifier: 'main', content: 'Write well.' },
        { identifier: 'jailbreak', content: 'OFF OR ON' },
      ],
      prompt_order: [
        { character_id: 100000, order: [{ identifier: 'main', enabled: true }, { identifier: 'jailbreak', enabled: true }] },
        { character_id: 100001, order: [{ identifier: 'main', enabled: true }, { identifier: 'jailbreak', enabled }] },
      ],
    });
  it('a prompt that is switched off there does not come along', () => {
    expect(importPreset(st(false)).rpPhi || '').toBe('');
    expect(importPreset(st(false)).rpMain).toBe('Write well.');
  });
  it('one that is on does', () => expect(importPreset(st(true)).rpPhi).toBe('OFF OR ON'));
});

it('a link the translating model dropped is not lost', () => {
  expect(putBack('Schau dir das an', ['https://example.com/a'])).toBe('Schau dir das an\n\nhttps://example.com/a');
  expect(putBack('Sieh ⟦1⟧ an', ['https://example.com/a'])).toBe('Sieh https://example.com/a an');
  expect(putBack('Hola', ['<b>'])).toBe('Hola');
});

it('a link the translating model wrote out itself is not put in twice', () => {
  const a = 'https://example.com/a';
  for (const t of [`Schau dir ${a} an`, `Schau dir das an: ${a}.`, `看${a}。`, `[das](${a})`]) expect(putBack(t, [a])).toBe(t);
  expect(putBack(`Schau dir ${a} an`, [`${a}.`])).toBe(`Schau dir ${a} an`); // the full stop after it was held with it
  // another, longer one is not this link
  for (const t of [`Schau ${a}bc`, `Schau ${a}.html`, `Schau ${a}/b`]) expect(putBack(t, [a])).toBe(`${t}\n\n${a}`);
});

it('the widget of a deleted character says so', () => {
  const d = widgetData([{ kind: 'char', id: 'gone' }, { kind: 'char', id: 'p' }], { convs: [], personas: [{ id: 'p', name: 'Mira' }] });
  expect(d.chars.gone.line).toBe('This character was deleted');
  expect(d.chars.p).toEqual({ name: 'Mira', line: '', conv: '' });
});
