// The outfits of a look, in the character editor, each cast row and your personas (decision 753): the list, and ✂, which
// moves the clothes out of the appearance words – only after you have seen both parts and said Yes.
import { cleanOutfits, lookParts, MAX_OUTFITS, OUTFIT_NAME, OUTFIT_WHEN, OUTFIT_WORDS } from '../outfits.js';
import { el, iconOnly, toast } from './core.js';

const field = (tag, cls, max, placeholder, value = '') => {
  const f = el(tag, `field ${cls}`);
  f.maxLength = max;
  f.placeholder = placeholder;
  f.value = value;
  return f;
};
const button = (cls, text, onclick) => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = onclick;
  return b;
};

/**
 * list: the outfits; words: the appearance's text field; split(parts) → { body, clothes } or null: a model says which of the
 * parts are clothes. → { box, read() → the outfits }
 */
export function outfitEditor(list, { words, split } = {}) {
  const box = el('div', 'look-outfits');
  const fold = el('details', 'outfit-fold');
  const sum = el('summary');
  const rows = el('div', 'outfit-rows');
  const live = [];
  const cut = button('ghost-btn small outfit-split', '✂ Move the clothes into an outfit…', () => ask());
  const at = el('div', 'outfit-preview');
  at.hidden = true;
  const paint = () => {
    sum.textContent = `👗 Outfits${live.length ? ` (${live.length})` : ''}`;
    live.forEach((r, i) => {
      rows.append(r.row); // in their order
      r.row.classList.toggle('main', i === 0);
      r.star.hidden = i === 0; // the word "default" stands there
      r.tag.hidden = i > 0;
    });
    more.disabled = live.length >= MAX_OUTFITS;
    cut.hidden = !split || !!live.length || lookParts(words.value).length < 2;
  };
  const add = (o = {}) => {
    if (live.length >= MAX_OUTFITS) return void toast(`At most ${MAX_OUTFITS} outfits`);
    const row = el('div', 'outfit-row');
    const name = field('input', 'outfit-name', OUTFIT_NAME, 'Name, e.g. School uniform', o.name);
    name.setAttribute('aria-label', 'Name of the outfit');
    const w = field('textarea', 'outfit-words', OUTFIT_WORDS, 'The clothes, e.g. white blouse, navy pleated skirt, loafers', o.words);
    w.rows = 2;
    w.setAttribute('aria-label', 'The clothes');
    const when = field('input', 'outfit-when', OUTFIT_WHEN, 'When it is worn (optional), e.g. at school', o.when);
    when.setAttribute('aria-label', 'When it is worn');
    const star = iconOnly('⭐', 'Make it the default', 'act act-icon outfit-star');
    const rm = iconOnly('🗑', 'Delete this outfit', 'act act-icon outfit-del');
    const tag = el('span', 'outfit-default dim', 'default');
    const it = { row, name, w, when, star, tag };
    star.type = rm.type = 'button';
    star.onclick = () => (live.unshift(...live.splice(live.indexOf(it), 1)), paint());
    rm.onclick = () => {
      live.splice(live.indexOf(it), 1);
      row.remove();
      paint();
    };
    const head = el('div', 'row gap-sm outfit-head');
    head.append(name, tag, star, rm);
    row.append(head, w, when);
    live.push(it);
    paint();
    return it;
  };
  const more = button('ghost-btn small outfit-add', '+ Outfit', () => add()?.name.focus());

  /** ✂: which parts are clothes is the model's answer; what stands in them is only moved, and only with your Yes. */
  async function ask() {
    const before = words.value;
    cut.disabled = true;
    cut.textContent = 'Looking for the clothes…';
    try {
      const got = await split(lookParts(before));
      if (words.value !== before) return void toast('The appearance changed meanwhile – tap ✂ again');
      if (!got) return void toast('No clothes found in the appearance');
      preview(before, got);
    } catch (e) {
      toast(`Could not look for them: ${e.message || e}`, 5000);
    } finally {
      cut.disabled = false;
      cut.textContent = '✂ Move the clothes into an outfit…';
    }
  }
  function preview(before, { body, clothes }) {
    const stays = field('textarea', 'split-body', 600, '', body);
    const worn = field('textarea', 'split-clothes', OUTFIT_WORDS, '', clothes);
    stays.rows = worn.rows = 3;
    stays.setAttribute('aria-label', 'Stays in the appearance');
    worn.setAttribute('aria-label', 'The clothes');
    const name = field('input', 'split-name', OUTFIT_NAME, 'Name of the outfit', 'Usual clothes');
    name.setAttribute('aria-label', 'Name of the outfit');
    const close = () => {
      at.hidden = true;
      at.innerHTML = '';
      paint();
    };
    const yes = button('primary-btn small split-yes', 'Yes, move them', () => {
      if (words.value !== before) return void (close(), toast('The appearance changed meanwhile – nothing was moved'));
      if (!worn.value.trim()) return void toast('The outfit has no clothes');
      close();
      words.value = stays.value.trim();
      add({ name: name.value, words: worn.value });
      fold.open = true;
      words.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const acts = el('div', 'row gap-sm');
    acts.append(yes, button('ghost-btn small split-no', 'Cancel', close));
    at.innerHTML = '';
    at.append(el('p', 'hint', 'Nothing is changed yet. You can still edit both parts.'), el('label', 'label', 'Stays in the appearance'), stays, el('label', 'label', 'Goes into an outfit'), name, worn, acts);
    at.hidden = false;
    cut.hidden = true;
  }

  fold.append(sum, el('p', 'hint', 'The clothes, apart from the appearance: a picture shows what they wear at that moment of the story. The first one is the default. Keep body, hair and face in the appearance above, and no clothes.'), rows, more);
  box.append(fold, cut, at);
  for (const o of cleanOutfits(list)) add(o);
  fold.open = live.length > 0;
  paint();
  words.addEventListener('input', () => at.hidden && paint());
  return { box, read: () => cleanOutfits(live.map((r) => ({ name: r.name.value, words: r.w.value, when: r.when.value }))) };
}
