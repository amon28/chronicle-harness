// What each one wears now, in the chat (decision 753): shown and changed in who's who and in the chat's settings sheet.
import { everyoneOf, wearKey } from '../rppics.js';
import { OUTFIT_WORDS } from '../outfits.js';
import { inScene, setWear, wornNow } from '../worn.js';
import { $, convIsRp, el, hooks, state } from './core.js';
import { persist } from './chatlist.js';
import { people } from './rppics-ui.js';

const BY = { hand: 'Set by you, until the story changes it.', story: 'From the story’s last picture.', default: 'The default outfit.' };
/** Everyone in this chat who has outfits: whoever is in the scene first. → [person] */
export function whoWears(conv) {
  if (!conv || !convIsRp(conv)) return [];
  const all = people(conv, null);
  const seen = new Set();
  const once = (list) => list.filter((p) => p?.look?.outfits?.length && !seen.has(wearKey(p)) && seen.add(wearKey(p)));
  return [...once(inScene(conv, all)), ...once(everyoneOf(all))];
}

const worn = (c) => wornNow(c, people(c, null));
const byStory = (c) => worn({ ...c, wear: undefined });
/** The choice for one person (of whoWears): the outfits, as the story says, own words. onChange: after a change. first: what all wear and what the story says, for a long list (each walk goes through the whole chat). */
export function wearPick(conv, person, onChange = () => {}, first = { now: worn(conv), story: byStory(conv) }) {
  const box = el('div', 'wear-pick');
  const sel = el('select', 'field wear-sel');
  sel.setAttribute('aria-label', `What ${person.name} wears`);
  const own = el('div', 'row gap-sm wear-own');
  const said = el('input', 'field wear-words');
  said.maxLength = OUTFIT_WORDS;
  said.placeholder = 'e.g. torn white shirt, barefoot';
  said.setAttribute('aria-label', 'The clothes in your own words');
  const ok = el('button', 'ghost-btn small wear-ok', 'OK');
  ok.type = 'button';
  own.append(said, ok);
  const note = el('p', 'hint wear-note');
  const paint = (all = { now: worn(conv), story: byStory(conv) }) => {
    const now = all.now.get(wearKey(person));
    const story = all.story.get(wearKey(person));
    const byHand = now?.by === 'hand';
    sel.innerHTML = '';
    const outfits = person.look.outfits;
    const short = (t) => (t.length > 60 ? t.slice(0, 60) + '…' : t);
    sel.append(new Option(`As the story says: ${short(story?.say || '')}`, 'story'));
    outfits.forEach((o, i) => sel.append(new Option(`${o.name}${o.when ? ` (${o.when})` : ''}`, `o${i}`)));
    sel.append(new Option('Own words…', 'own'));
    sel.value = !byHand ? 'story' : now.name ? `o${outfits.findIndex((o) => o.name === now.name)}` : 'own';
    said.value = byHand && !now.name ? now.words : '';
    own.hidden = sel.value !== 'own';
    note.textContent = BY[now?.by] || '';
  };
  const set = (choice) => {
    const wear = setWear(conv, person, choice);
    if (wear) conv.wear = wear;
    else delete conv.wear;
    if (conv.messages.length) persist(conv);
    paint();
    onChange();
  };
  sel.onchange = () => {
    own.hidden = sel.value !== 'own';
    if (sel.value === 'own') return void said.focus();
    set(sel.value === 'story' ? { story: true } : { outfit: person.look.outfits[Number(sel.value.slice(1))].name });
  };
  ok.onclick = () => (said.value.trim() ? set({ words: said.value }) : said.focus());
  said.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    ok.click();
  });
  box.append(sel, own, note);
  paint(first);
  return box;
}

// ---------- in the chat's settings sheet ----------
function sayAll(conv, who) {
  const now = who.length ? worn(conv) : new Map();
  const t = who.map((p) => `${p.name}: ${now.get(wearKey(p))?.say || ''}`).join(' · ');
  $('#wear-sum').textContent = t.length > 90 ? t.slice(0, 90) + '…' : t;
}
function fillList() {
  const conv = state.current;
  const list = $('#wear-list');
  list.innerHTML = '';
  if (!$('#wear-box').open) return; // a card can have a hundred: made when you open it
  const who = whoWears(conv);
  const first = who.length ? { now: worn(conv), story: byStory(conv) } : null;
  for (const p of who) {
    const row = el('div', 'wear-row');
    row.append(el('b', null, p.name), wearPick(conv, p, () => sayAll(conv, who), first));
    list.append(row);
  }
}
hooks.renderWearBox = () => {
  const who = whoWears(state.current);
  $('#wear-box').hidden = !who.length;
  if (!who.length) $('#wear-box').open = false;
  sayAll(state.current, who);
  fillList();
};
$('#wear-box').addEventListener('toggle', fillList);
