// 🗓 A character's day (decision 619), in the character editor: rows of days, times, place and what they do; ✨ drafts them
// from the card. What is made of it, and when it is sent, is in routine.js and engine.js.
import { el, toast } from './core.js';
import { cleanRoutine, clockOf, MAX_ENTRIES, minutesOf, momentFor, routineNow } from '../routine.js';

const ORDER = [1, 2, 3, 4, 5, 6, 0]; // the week as it is lived; 0 = Sunday, as Date has it
// the short names in the phone's language: "Mon", "lun." … (4 January 2026 is a Sunday)
const dayName = (d, weekday) => new Date(2026, 0, 4 + d).toLocaleDateString([], { weekday });

/**
 * Fills the <details> and gives back read() → the routine, or undefined. draft: () → entries written by a model.
 */
export function routineEditor(box, routine, { draft } = {}) {
  const r = cleanRoutine(routine);
  box.querySelector('.routine-body')?.remove();
  const body = el('div', 'routine-body');
  const sum = box.querySelector('summary .routine-sum');
  body.append(el('p', 'hint', 'Where they are and what they do at that hour goes along with your message in a roleplay, as one short line. So they answer from work, or half asleep at 3 am – and while they sleep they never write first. Between two entries nothing is planned.'));

  const on = el('input');
  on.type = 'checkbox';
  on.className = 'routine-on';
  on.checked = r?.on !== false;
  const onRow = el('label', 'toggle small');
  onRow.append(on, el('span', null, 'Use it'));
  const follow = el('select', 'field routine-follow');
  follow.append(new Option("The phone's clock", 'phone'), new Option("The story's own time (from its scene sheet)", 'story'));
  follow.value = r?.follow || 'phone';
  follow.setAttribute('aria-label', 'Which time it goes by');
  const storyHint = el('p', 'hint', 'Needs the scene tracker in the chat (⋮ › Chat settings › Scene tracker) with a field for the time. While it names no time, nothing is sent. Words like “morning” are understood in English only; clock times in any language.');

  const list = el('div', 'routine-list');
  const rows = [];
  const add = (e) => {
    const row = el('div', 'routine-row');
    const days = el('div', 'routine-days');
    const boxes = ORDER.map((d) => {
      const c = el('input');
      c.type = 'checkbox';
      c.checked = !e.days?.length || e.days.includes(d);
      c.setAttribute('aria-label', dayName(d, 'long'));
      const l = el('label', 'routine-day');
      l.title = dayName(d, 'long');
      l.append(c, el('span', null, dayName(d, 'short')));
      days.append(l);
      return [d, c];
    });
    const time = (v, label) => {
      const t = el('input', 'field');
      t.type = 'time';
      t.value = v || '';
      t.setAttribute('aria-label', label);
      return t;
    };
    const from = time(e.from, 'From');
    const to = time(e.to, 'Until');
    const place = el('input', 'field routine-place');
    place.maxLength = 80;
    place.placeholder = 'Where, e.g. the bakery';
    place.setAttribute('aria-label', 'Where');
    place.value = e.place || '';
    const doing = el('input', 'field routine-doing');
    doing.maxLength = 160;
    doing.placeholder = 'What they do, e.g. serving customers';
    doing.setAttribute('aria-label', 'What they do');
    doing.value = e.doing || '';
    const sleep = el('input');
    sleep.type = 'checkbox';
    sleep.checked = !!e.asleep;
    const sleepRow = el('label', 'toggle small routine-sleep');
    sleepRow.append(sleep, el('span', null, 'Asleep'));
    const del = el('button', 'icon-btn small', '✕');
    del.type = 'button';
    del.setAttribute('aria-label', 'Take this entry out');
    const item = {
      row,
      read: () => {
        const picked = boxes.filter(([, c]) => c.checked).map(([d]) => d);
        // no day ticked is no day: such an entry is not kept (an empty list means every day)
        return picked.length ? { days: picked, from: from.value, to: to.value, place: place.value, doing: doing.value, asleep: sleep.checked } : null;
      },
    };
    del.onclick = () => {
      row.remove();
      rows.splice(rows.indexOf(item), 1);
      paint();
    };
    const times = el('div', 'routine-times');
    times.append(from, el('span', 'dim', '–'), to, sleepRow, del);
    row.append(times, days, place, doing);
    rows.push(item);
    list.append(row);
  };
  const fill = (entries) => {
    rows.length = 0;
    list.textContent = '';
    entries.forEach(add);
  };
  fill(r?.entries || []);
  const read = () => cleanRoutine({ on: on.checked, follow: follow.value, entries: rows.map((x) => x.read()).filter(Boolean) });

  const nowLine = el('p', 'hint routine-now');
  function paint() {
    const now = read();
    storyHint.hidden = follow.value !== 'story';
    more.disabled = rows.length >= MAX_ENTRIES;
    if (sum) sum.textContent = !now ? '' : `(${now.on ? '' : 'off · '}${now.entries.length} entr${now.entries.length === 1 ? 'y' : 'ies'})`;
    const said = now?.follow === 'phone' ? routineNow({ ...now, on: true }, momentFor(now)) : null;
    const left = rows.length - (now?.entries.length || 0);
    nowLine.textContent = [said && `Now, ${said.when}: ${said.now}.`, left && `${left} entr${left === 1 ? 'y is' : 'ies are'} not complete (a day, both times, and a place or what they do) and will not be kept.`].filter(Boolean).join(' ');
    nowLine.hidden = !nowLine.textContent;
  }

  const acts = el('div', 'row gap-sm wrap');
  const button = (cls, label, fn) => {
    const b = el('button', `ghost-btn small ${cls}`, label);
    b.type = 'button';
    b.onclick = fn;
    acts.append(b);
    return b;
  };
  const more = button('routine-add', '+ Entry', () => {
    // it goes on where the last one ended, which is how a day is usually written down
    const last = rows.at(-1)?.read();
    const from = minutesOf(last?.to) ?? 540;
    add({ days: last?.days || [], from: clockOf(from), to: clockOf((from + 120) % 1440) });
    paint();
    rows.at(-1).row.querySelector('.routine-place').focus();
  });
  const status = el('p', 'hint routine-status');
  status.hidden = true;
  const say = (t) => {
    status.textContent = t;
    status.hidden = !t;
  };
  if (draft) {
    let before = null;
    const go = button('routine-draft', '✨ Draft a week', async () => {
      go.disabled = true;
      say('Reading the card…');
      try {
        const got = await draft();
        if (!body.isConnected) return;
        if (!got.length) return say('The model wrote nothing that could be used as a day. Try again, or add entries yourself.');
        before = rows.map((x) => x.read()).filter(Boolean);
        fill(got);
        undo.hidden = false;
        say('A draft – change what does not fit, then Save.');
        paint();
        body.dispatchEvent(new Event('input', { bubbles: true })); // so that leaving asks first
      } catch (e) {
        say(`Could not write it: ${e.message || e}`);
      } finally {
        go.disabled = false;
      }
    });
    go.title = 'One small request to the model for background jobs';
    const undo = button('routine-undo', '↩ Undo', () => {
      fill(before || []);
      undo.hidden = true;
      say('');
      paint();
    });
    undo.hidden = true;
  }
  body.append(onRow, el('label', 'label', 'It goes by'), follow, storyHint, list, acts, status, nowLine);
  body.addEventListener('input', paint);
  body.addEventListener('change', paint);
  box.append(body);
  paint();
  return {
    read,
    /** Rows that would be lost by saving: said, not dropped without a word. */
    warn: () => rows.length > (read()?.entries.length || 0) && toast('An entry of their day was not complete and was left out', 3500),
  };
}
