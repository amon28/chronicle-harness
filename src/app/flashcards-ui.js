// Flashcards (decision 616): the ```cards block in a reply, drawn as cards to flip; the decks you keep them in; and
// today's practice. When a card comes again is worked out in src/flashcards.js. Decks are in the settings (state.settings.decks),
// so they are in every backup.
import { hydrateRich, richBlocks } from '../markdown.js';
import { addCards, cardReminder, cardsDone, cardsNow, daysText, dayOf, deckWith, decksCsv, dueCards, dueCount, gradeCard, newDeck, nextDays, parseCards } from '../flashcards.js';
import { saveSettings } from '../store.js';
import { openSheet } from './chatlist.js';
import { askText, chooseOne, confirmSheet } from './choose.js';
import { $, el, hooks, pref, renderMarkdown, state, toast } from './core.js';
import { KeepAlive } from './engine.js';
import { saveBytes, setPref, shareBytes } from './extras.js';

const decks = () => (state.settings.decks ||= []);
const save = () => saveSettings(state.settings); // (the reminder follows by itself: engine.js looks at it every half minute)
const plural = (n, w = 'card') => `${n} ${w}${n === 1 ? '' : 's'}`;
const button = (cls, label, on) => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.onclick = on;
  return b;
};
/** A side of a card: Markdown and formulas, as in the chat. */
function side(cls, text) {
  const d = el('div', `md ${cls}`);
  d.innerHTML = renderMarkdown(text);
  hydrateRich(d).catch(() => {});
  return d;
}

/**
 * One card, face up: a tap shows the answer. A quiz card has its choices as buttons: the one you tap is marked right or
 * wrong. shown(right) is called once: true / false for a quiz, undefined for a card you turned over.
 */
function cardNode(card, shown = () => {}) {
  const box = el('div', 'fc-card');
  box.append(side('fc-q', card.q));
  let done = false;
  const answer = (right) => {
    if (done) return;
    done = true;
    if (card.a) box.append(side('fc-a', card.a));
    shown(right);
  };
  if (!card.opts) {
    const turn = button('ghost-btn block fc-turn', 'Show answer', () => {
      turn.remove();
      answer();
    });
    box.append(turn);
    return box;
  }
  const list = el('div', 'fc-opts');
  const right = card.opts.filter((o) => o.right).length;
  if (right > 1) list.append(el('div', 'hint', 'Any of several can be right.'));
  const all = card.opts.map((o) => {
    const b = button('fc-opt', o.t, () => {
      if (done) return;
      all.forEach((x, i) => {
        x.disabled = true;
        if (card.opts[i].right) x.classList.add('right'), x.append(el('span', 'fc-mark', '✓ right'));
      });
      if (!o.right) b.classList.add('wrong'), b.append(el('span', 'fc-mark', '✗ not this one'));
      answer(o.right);
    });
    return b;
  });
  list.append(...all);
  box.append(list);
  return box;
}

// ---------- the block in a reply ----------
richBlocks.own.cards = (wrap, text) => {
  if (wrap.querySelector(':scope > .fc-block')) return void wrap.classList.add('diagram');
  wrap.querySelector(':scope > .map-error')?.remove();
  const r = parseCards(text);
  if (!r.ok) return void wrap.append(el('div', 'map-error', `These cards could not be read: ${r.error}.`));
  const root = el('div', 'fc-block');
  if (r.title) root.append(el('div', 'chart-title', r.title));
  const stage = el('div', 'fc-stage');
  const count = el('span', 'dim');
  let at = 0;
  const nodes = []; // a card you turned over stays turned over when you come back to it
  const show = (k) => {
    at = (k + r.cards.length) % r.cards.length;
    stage.replaceChildren((nodes[at] ||= cardNode(r.cards[at])));
    count.textContent = `${at + 1} of ${r.cards.length}`;
  };
  const nav = el('div', 'fc-nav');
  const back = button('ghost-btn small', '‹', () => show(at - 1));
  const next = button('ghost-btn small', '›', () => show(at + 1));
  back.setAttribute('aria-label', 'Previous card');
  next.setAttribute('aria-label', 'Next card');
  back.hidden = next.hidden = r.cards.length < 2;
  const keep = el('span', 'fc-keep');
  const paintKeep = () => {
    const d = deckWith(state.settings.decks, r.cards);
    keep.replaceChildren(
      d
        ? button('ghost-btn small', `✓ In “${d.name}”`, () => openCards(d.id))
        : button('ghost-btn small', r.cards.length > 1 ? 'Keep these' : 'Keep this', async () => {
            if (await keepCards(r.cards, r.title || state.current?.title)) paintKeep();
          }),
    );
  };
  paintKeep();
  nav.append(back, count, next, keep);
  root.append(stage, nav);
  show(0);
  wrap.insertBefore(root, wrap.querySelector('pre'));
  wrap.classList.add('diagram');
};

/** "Keep these": into a new deck, or one you have. → the deck, or null when you closed the question. */
async function keepCards(cards, title) {
  let deck = null;
  const have = decks();
  if (have.length) {
    const pick = await chooseOne(`Keep ${plural(cards.length)}`, [{ label: 'A new deck…', value: 'new' }, ...have.map((d) => ({ label: d.name, sub: plural(d.cards.length), value: d.id }))]);
    if (!pick) return null;
    deck = pick === 'new' ? null : decks().find((d) => d.id === pick);
  }
  if (!deck) {
    const name = await askText('Name of the deck', String(title || '').slice(0, 60), { ok: 'Keep' });
    if (name == null) return null;
    deck = newDeck(name);
    decks().push(deck);
  }
  const n = addCards(deck, cards);
  save();
  toast(n ? `${plural(n)} kept in “${deck.name}”. /cards opens your decks` : `They were in “${deck.name}” already`, 4000);
  return deck;
}

// ---------- the sheet: decks, one deck, a card, practice ----------
const body = () => $('#cards-body');
let view = null; // what is shown: { back } – where the Back button goes
function paint(title, back, ...nodes) {
  view = { back };
  $('#cards-title').textContent = title;
  $('#cards-back').hidden = !back;
  body().replaceChildren(...nodes.filter(Boolean));
  body().scrollTop = 0;
}

function showDecks() {
  const list = decks();
  const due = dueCount(list);
  const rows = list.map((d) => {
    const n = dueCards(d).length;
    const row = button('persona-item fc-deck', null, () => showDeck(d.id));
    const t = el('span', 'fc-deck-txt');
    t.append(el('b', null, d.name), el('small', 'dim', plural(d.cards.length)));
    row.append(t, el('span', n ? 'fc-due' : 'dim', n ? `${n} due` : 'nothing due'));
    return row;
  });
  paint(
    '🎓 Flashcards',
    null,
    list.length ? button('primary-btn block fc-go', due ? `Practise today's ${plural(due)}` : 'Nothing is due today', () => practise(list.flatMap((d) => dueCards(d).map((card) => ({ d, card }))), showDecks)) : el('p', 'hint', 'No cards yet. Ask for some in any chat – “make flashcards from this” – or type /flashcards and what they should be about. Then tap “Keep these” under them.'),
    ...rows,
    reminderRow(),
  );
  if (list.length) body().querySelector('.fc-go').disabled = !due;
}

/** "Remind me every day at …": off until you switch it on; Android shows the notification, also when the app is closed. */
function reminderRow() {
  if (!KeepAlive || !decks().length) return null;
  const row = el('div', 'row fc-remind');
  const l = el('label', 'toggle small');
  const on = el('input');
  on.type = 'checkbox';
  on.checked = !!pref('cardsRemind');
  const time = el('input', 'field small');
  time.type = 'time';
  time.value = pref('cardsRemind') || '18:30';
  time.setAttribute('aria-label', 'Time of the reminder');
  time.hidden = !on.checked;
  const set = () => {
    setPref('cardsRemind', on.checked ? time.value || '18:30' : '');
    time.hidden = !on.checked;
    hooks.syncWakePlan?.();
  };
  on.onchange = () => {
    set();
    if (on.checked) KeepAlive.requestPermission({ openSettings: true })?.catch?.(() => {});
  };
  time.onchange = set;
  l.append(on, el('span', null, 'Remind me when cards are due'));
  row.append(l, time);
  return row;
}

function showDeck(id) {
  const d = decks().find((x) => x.id === id);
  if (!d) return showDecks();
  const due = dueCards(d);
  const acts = el('div', 'row gap-sm wrap');
  const go = button('primary-btn', due.length ? `Practise ${due.length}` : 'Nothing is due', () => practise(due.map((card) => ({ d, card })), () => showDeck(id)));
  go.disabled = !due.length;
  acts.append(
    go,
    button('ghost-btn', 'Go through all', () => practise(d.cards.map((card) => ({ d, card })), () => showDeck(id), { count: false })),
    button('ghost-btn', '⋯', async () => {
      const what = await chooseOne(d.name, [
        { label: 'Rename', value: 'name' },
        { label: 'Share as CSV', sub: 'For Anki, Quizlet or a spreadsheet', value: 'share' },
        { label: 'Save as CSV', sub: 'Into Download/Chronicle on this phone', value: 'csv' },
        { label: 'Delete the deck', value: 'del', danger: true },
      ]);
      if (what === 'name') {
        const name = (await askText('Name of the deck', d.name))?.trim();
        if (name) (d.name = name.slice(0, 80)), save(), showDeck(id);
      } else if (what === 'del') {
        if (!(await confirmSheet(`Delete “${d.name}”?`, `Its ${plural(d.cards.length)} and what you learned of them go. This cannot be undone.`))) return;
        state.settings.decks = decks().filter((x) => x !== d);
        save();
        showDecks();
      } else if (what) {
        const file = `${d.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50) || 'cards'}.csv`;
        const bytes = new TextEncoder().encode(decksCsv(d));
        try {
          await (what === 'csv' ? saveBytes : shareBytes)(file, bytes);
        } catch (e) {
          if (!/cancel/i.test(e?.message || '')) toast(`Could not export it: ${String(e?.message || e).slice(0, 120)}`, 4000);
        }
      }
    }),
  );
  acts.lastChild.setAttribute('aria-label', 'More for this deck');
  const today = dayOf();
  const rows = d.cards.map((c) => {
    const row = button('persona-item fc-deck', null, () => editCard(d, c));
    const t = el('span', 'fc-deck-txt');
    t.append(el('b', null, c.q.replace(/\s+/g, ' ').slice(0, 120)), el('small', 'dim', (c.opts ? c.opts.filter((o) => o.right).map((o) => o.t).join(', ') : c.a).replace(/\s+/g, ' ').slice(0, 120)));
    row.append(t, el('span', 'dim', !c.due ? 'new' : c.due <= today ? 'due' : new Date(`${c.due}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })));
    return row;
  });
  paint(d.name, showDecks, acts, ...rows, button('ghost-btn block', '➕ Add a card', () => editCard(d, null)));
}

function editCard(d, c) {
  const q = el('textarea', 'field');
  const a = el('textarea', 'field');
  q.rows = 3;
  a.rows = 4;
  q.value = c?.q || '';
  a.value = c?.a || '';
  q.setAttribute('aria-label', 'Question');
  a.setAttribute('aria-label', 'Answer');
  const back = () => showDeck(d.id);
  const acts = el('div', 'row gap');
  acts.append(
    button('primary-btn', 'Save', () => {
      if (!q.value.trim() || (!a.value.trim() && !c?.opts)) return toast('A card needs a question and an answer');
      if (c) {
        // a new question is a new card to learn; a better answer is not
        if (c.q.trim() !== q.value.trim()) delete c.due, delete c.ivl, delete c.ease;
        c.q = q.value.trim();
        c.a = a.value.trim();
        d.updatedAt = Date.now();
      } else if (!addCards(d, [{ q: q.value.trim(), a: a.value.trim() }])) return toast('A card with this question is in the deck already');
      save();
      back();
    }),
  );
  if (c)
    acts.append(
      button('ghost-btn danger', 'Delete', async () => {
        if (!(await confirmSheet('Delete this card?', `“${c.q.replace(/\s+/g, ' ').slice(0, 160)}” and what you learned of it go. This cannot be undone.`))) return;
        d.cards = d.cards.filter((x) => x !== c);
        d.updatedAt = Date.now();
        save();
        back();
      }),
    );
  paint(c ? 'Card' : 'New card', back, el('div', 'label', 'Question'), q, el('div', 'label', c?.opts ? 'Explanation (its choices stay as they are)' : 'Answer'), a, acts);
}

/** Practice: the cards one after another. count: false = only looking through them, nothing is noted. */
function practise(queue, back, { count = true } = {}) {
  if (!queue.length) return;
  queue = [...queue];
  const total = queue.length;
  let known = 0;
  const step = () => {
    const x = queue.shift();
    if (!x) {
      const next = cardReminder(decks(), '23:59');
      return paint(
        count ? 'Done for today' : 'That was all',
        back,
        el('p', 'fc-end', count ? `🎉 ${plural(total)} practised.` : `You knew ${known} of ${total}.`),
        count && next && dayOf(next.at) !== dayOf() ? el('p', 'hint', `The next ones are due ${dayOf(next.at) === dayOf(Date.now(), 1) ? 'tomorrow' : `on ${new Date(next.at).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}`}.`) : null,
        button('primary-btn', 'Back to the decks', showDecks),
      );
    }
    const foot = el('div', 'fc-grades');
    const grade = (how) => {
      if (count) {
        gradeCard(x.d, x.card, how);
        save();
        if (how === 'again') queue.splice(Math.min(3, queue.length), 0, x); // it comes back after a few others
      } else if (how !== 'again') known++;
      step();
    };
    const node = cardNode(x.card, (right) => {
      const days = nextDays(x.card);
      const g = (how, label) => {
        const b = button('ghost-btn fc-grade', null, () => grade(how));
        b.append(el('b', null, label), ...(count ? [el('small', 'dim', daysText(days[how]))] : []));
        return b;
      };
      // a wrong choice is a wrong answer: it comes again, there is nothing to weigh
      if (right === false) foot.append(g('again', 'Next'));
      else if (!count) foot.append(g('again', "Didn't know"), g('good', 'Knew it'));
      else foot.append(...(right ? [] : [g('again', 'Again')]), g('hard', 'Hard'), g('good', 'Good'), g('easy', 'Easy'));
      foot.scrollIntoView({ block: 'nearest' });
    });
    paint(`${queue.length + 1} to go`, back, el('div', 'hint fc-from', x.d.name), node, foot);
  };
  step();
}

/** Open the decks: one of them, or straight to today's practice (the reminder). */
export function openCards(deckId = '', { today = false } = {}) {
  openSheet('#cards-sheet', true);
  const due = today ? decks().flatMap((d) => dueCards(d).map((card) => ({ d, card }))) : [];
  if (due.length) practise(due, showDecks);
  else if (deckId) showDeck(deckId);
  else showDecks();
}
hooks.openCards = openCards;
$('#cards-back').onclick = () => view?.back?.();
$('#open-cards').onclick = () => openCards();

// ---------- the reminder while the app is running (Android shows it by itself when the app is closed) ----------
const cardsShown = (at, now) => cardsDone(state.settings.cardsPlanned, at, now, state.settings.cardsReminded) || null;
/** For the wake plan: the next reminder, or null. */
hooks.cardReminder = () => {
  const at = pref('cardsRemind');
  return KeepAlive ? cardReminder(state.settings.decks, at, Date.now(), cardsShown(at, Date.now())) : null;
};
let cardsLook = null; // the last look: when, and the time zone then
/** Every half minute, and when Android wakes the app: is it time? Once a day, and only when something is due. */
hooks.remindCards = () => {
  const at = pref('cardsRemind');
  if (!at || !KeepAlive || !state.settings.decks?.length) return;
  const now = Date.now();
  const zone = new Date(now).getTimezoneOffset();
  // (after a longer sleep Android's own copy went along with the journey, and has shown it)
  const moved = !!cardsLook && cardsLook.zone !== zone && now - cardsLook.at < 120000;
  cardsLook = { at: now, zone };
  let done = cardsShown(at, now);
  const r = cardsNow(state.settings.decks, at, now, done, moved);
  if (r) done = { day: dayOf(r.at), at }; // (at: another time given by you that day counts)
  const next = cardReminder(state.settings.decks, at, now, done);
  const planned = next && { at: next.at, day: dayOf(next.at), time: at };
  if (JSON.stringify([done, planned]) !== JSON.stringify([state.settings.cardsReminded || null, state.settings.cardsPlanned || null])) {
    Object.assign(state.settings, { cardsReminded: done, cardsPlanned: planned });
    delete state.settings.cardsRemindedAt;
    saveSettings(state.settings);
  }
  if (!r) return;
  if (!document.hidden) return void toast(`🎓 ${r.body.replace(' – tap to practise', ' – /cards to practise')}`, 5000);
  KeepAlive.notify({ id: 'cards', kind: 'cards', title: r.title, body: r.body, uri: 'chronicle://open?wake=cards' }).catch(() => {});
};
