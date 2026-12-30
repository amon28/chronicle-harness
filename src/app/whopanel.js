// Who's who in a roleplay (decision 523): names in a reply are tappable, and tapping one slides a panel in from the
// right – their newest picture in the chat (or their art), their expressions, appearance, what the card or lorebook
// says, their picture settings, when they last came up, and buttons to draw them or edit their look. The › tab on its
// edge, ✕, a swipe right, the dimmed chat or Back hides it.
import { art } from '../store.js';
import { setPicImg } from '../picstore.js';
import { expandMacros } from '../rp.js';
import { loraLabel } from '../loras.js';
import { personaLine, readable } from '../readable.js';
import { portraitKey, moodsOf } from '../rpmoods.js';
import { lastMention, mentionMatcher, nameForms } from '../storypeople.js';
import { $, chatPersona, convIsRp, el, groupMembers, hooks, iconOnly, pref, state, toast, userPersona } from './core.js';
import { openImageViewer } from './extras.js';
import { drawWho } from './rppics-ui.js';
import { wearKey } from '../rppics.js';
import { wearPick, whoWears } from './wear-ui.js';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** Everyone a reply of this chat can name: { key, kind, names, name, persona?, row?, entry? } – in the order that wins a shared name. */
export function storyPeople(conv) {
  if (!conv) return [];
  const out = [];
  const chars = [chatPersona(conv), ...groupMembers(conv)].filter(Boolean).filter((p, i, a) => a.findIndex((q) => q.id === p.id) === i);
  // decision 557: a cast row with the card's own character's name is that character's pictures (a single-character card
  // has no other place for them) – it goes with the character, not as a person of its own the card's name hides
  const ownRow = (p) => {
    const own = new Set([p.name, p.card?.nickname].map((n) => clean(n).toLowerCase()).filter(Boolean));
    return (p.look?.cast || []).findIndex((r) => own.has(clean(r.name).toLowerCase()));
  };
  for (const p of chars) {
    const i = ownRow(p);
    const row = i >= 0 ? p.look.cast[i] : null;
    out.push({ key: `p:${p.id}`, kind: 'char', persona: p, row, name: p.card?.nickname || p.name, names: [...nameForms(p.card?.nickname), ...nameForms(p.name), ...(row?.aliases || [])] });
  }
  const me = userPersona(conv);
  if (me?.name) out.push({ key: `me:${me.id}`, kind: 'me', persona: me, name: me.name, names: nameForms(me.name) });
  for (const p of chars) {
    const own = ownRow(p);
    (p.look?.cast || []).forEach((row, i) => i !== own && out.push({ key: `c:${p.id}:${i}`, kind: 'cast', persona: p, row, name: row.name, names: [...nameForms(row.name), ...(row.aliases || [])] }));
  }
  // the lorebook's things with a look of their own (picture words): a place, an item, a creature
  (hooks.chatLore?.(conv) || []).forEach((e, i) => {
    const keys = (e.keys || []).map(clean).filter((k) => k.length >= 3 && !/^\/.*\/[a-z]*$/.test(k));
    if (keys.length) out.push({ key: `l:${i}`, kind: 'lore', entry: e, name: e.comment || keys[0], names: keys });
  });
  return out;
}

// ---------- marking the names in a reply ----------
const SKIP = 'a,code,pre,button,.nm,.rp-pic,script,style,svg,.katex';
let matcher = null;
let matcherFor = '';
const matcherOf = (conv) => {
  const ppl = storyPeople(conv);
  const sig = conv.id + '|' + ppl.map((p) => p.key + '=' + p.names.join('/')).join(';');
  if (sig !== matcherFor) {
    matcher = mentionMatcher(ppl);
    matcherFor = sig;
  }
  return matcher;
};
/** The names in a rendered reply, as buttons (roleplay chats, when the setting is on). */
export function markNames(body, conv = state.current) {
  if (!body || !conv || !convIsRp(conv) || pref('rpNameLinks') === false) return;
  const m = matcherOf(conv);
  const walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  const nodes = [];
  for (let n; (n = walk.nextNode()); ) nodes.push(n);
  for (const n of nodes) {
    const hits = m.find(n.nodeValue);
    if (!hits.length) continue;
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const h of hits) {
      if (h.start > at) frag.append(n.nodeValue.slice(at, h.start));
      const b = el('button', 'nm', h.text);
      b.type = 'button';
      b.dataset.who = h.key;
      frag.append(b);
      at = h.end;
    }
    if (at < n.nodeValue.length) frag.append(n.nodeValue.slice(at));
    n.replaceWith(frag);
  }
}
hooks.markNames = markNames;
hooks.storyPeople = storyPeople;

// ---------- the panel ----------
let shade = null;
let panel = null;
let shownKey = '';
function build() {
  if (panel) return;
  shade = el('div', 'who-shade');
  panel = el('aside', 'who-panel');
  panel.setAttribute('aria-hidden', 'true');
  panel.setAttribute('aria-label', 'Who is this');
  const tab = el('button', 'who-tab', '›');
  tab.type = 'button';
  tab.setAttribute('aria-label', 'Hide');
  tab.title = 'Hide';
  const top = el('div', 'who-top');
  const tag = el('span', 'who-tag');
  const x = iconOnly('✕', 'Close', 'icon-btn');
  top.append(tag, x);
  const body = el('div', 'who-body');
  panel.append(tab, top, body);
  document.body.append(shade, panel);
  tab.onclick = closeWho;
  x.onclick = closeWho;
  shade.onclick = closeWho;
  // a swipe right hides it
  let x0 = null;
  let y0 = 0;
  panel.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button,input,select,.who-moods')) return;
    x0 = e.clientX;
    y0 = e.clientY;
  });
  panel.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    const dx = e.clientX - x0;
    if (Math.abs(e.clientY - y0) > Math.abs(dx) && dx < 12) return; // scrolling the panel
    if (dx > 0) {
      panel.classList.add('drag');
      panel.style.transform = `translateX(${dx}px)`;
    }
  });
  const end = (e) => {
    if (x0 == null) return;
    const dx = e.clientX - x0;
    x0 = null;
    panel.classList.remove('drag');
    panel.style.transform = '';
    if (dx > 80) closeWho();
  };
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('on')) closeWho();
  });
}
export function closeWho() {
  if (!panel?.classList.contains('on')) return false;
  panel.classList.remove('on');
  shade.classList.remove('on');
  panel.setAttribute('aria-hidden', 'true');
  shownKey = '';
  return true;
}
hooks.closeWho = closeWho;

/** The newest picture in the chat that shows them (a reply's picture that named them). */
function newestPicture(conv, name) {
  const msgs = conv.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--)
    for (const p of Object.values(msgs[i].pics || {}).reverse()) if (p?.url && !p.scene && (p.who || []).some((w) => w.toLowerCase() === name.toLowerCase())) return p;
  return null;
}
const macro = (t, conv, who) => expandMacros(String(t || ''), { char: who, user: userPersona(conv)?.name || 'User' });
const cut = (t, n) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t);

async function openWho(key) {
  const conv = state.current;
  if (!conv) return;
  const who = storyPeople(conv).find((p) => p.key === key);
  if (!who) return;
  build();
  shownKey = key;
  const body = panel.querySelector('.who-body');
  body.innerHTML = '';
  body.scrollTop = 0;
  panel.querySelector('.who-tag').textContent = who.kind === 'char' ? 'In this story' : who.kind === 'me' ? 'You' : who.kind === 'cast' ? `In ${who.persona.name}'s cast` : 'From the lorebook';
  const look = who.kind === 'cast' ? { words: who.row.words, loras: who.row.loras || who.persona.look?.loras, seed: who.row.seed ?? who.persona.look?.seed, model: who.persona.look?.model } : who.kind === 'lore' ? { words: who.entry.pic } : who.persona?.look || {};
  // the picture: the newest one of them in this chat, else their art or avatar
  const hero = el('div', 'who-hero');
  const img = el('img');
  img.alt = who.name;
  const pic = newestPicture(conv, who.name);
  const setHero = (url) => {
    hero.classList.toggle('empty', !url);
    if (url) {
      setPicImg(img, url);
      img.onclick = () => openImageViewer(img.src, who.name);
    }
  };
  hero.append(img, el('div', 'who-initial', (who.name || '?').slice(0, 1).toUpperCase()));
  const cap = el('div', 'who-cap');
  cap.append(el('h2', null, who.name));
  const sub = who.kind === 'char' ? personaLine(who.persona, { max: 80, user: userPersona(conv)?.name || 'User' }) : who.kind === 'cast' ? (who.row.aliases?.length ? `Also called ${who.row.aliases.join(', ')}` : who.persona.name) : '';
  if (sub) cap.append(el('div', 'who-sub', sub));
  hero.append(cap);
  body.append(hero);
  // decision 527: a cast member's own pictures – the main one first, the others in a row under it
  // (decision 557: the card's character too, from a cast row with its name – those first, the card's art beside them)
  const castPics = who.kind === 'cast' || who.kind === 'char' ? who.row?.pics || [] : [];
  const cardArt = who.kind === 'char' && castPics.length ? (who.persona.hasArt ? { k: who.persona.id, label: 'card' } : who.persona.avatar?.image ? { src: who.persona.avatar.image, label: 'card' } : null) : null;
  if (castPics.length) setHero(await art.get(castPics[0]).catch(() => null));
  else if (pic) setHero(pic.url);
  else if ((who.kind === 'char' || who.kind === 'me') && who.persona.hasArt) setHero(await art.get(who.persona.id).catch(() => null));
  else if (who.persona?.avatar?.image && who.kind !== 'cast') setHero(who.persona.avatar.image);
  else setHero(null);
  if (shownKey !== key) return;
  if (castPics.length > 1 || (castPics.length && (pic || cardArt))) {
    const row = el('div', 'who-moods who-pics');
    const items = [...castPics.map((k, i) => ({ k, label: i === 0 ? 'main' : String(i + 1) })), ...(pic ? [{ url: pic.url, label: 'in chat' }] : []), ...(cardArt ? [cardArt] : [])];
    items.forEach((x, i) => {
      const b = el('button', 'who-mood' + (i === 0 ? ' on' : ''));
      b.type = 'button';
      const t = el('img');
      t.alt = x.label;
      if (x.k) art.get(x.k).then((u) => u && (t.src = u)).catch(() => {});
      else if (x.src) t.src = x.src;
      else setPicImg(t, x.url);
      b.append(t, el('span', null, x.label));
      b.onclick = () => {
        row.querySelectorAll('.who-mood').forEach((y) => y.classList.toggle('on', y === b));
        if (t.src) setHero(t.src);
      };
      row.append(b);
    });
    body.append(row);
  }
  // expressions (decision 414): a character's drawn portraits, tap one to show it
  const moods = who.kind === 'char' ? moodsOf(who.persona.look || {}).map((m) => m[0]).filter((m) => (who.persona.look?.portraits || []).includes(m)) : [];
  if (moods.length) {
    const row = el('div', 'who-moods');
    for (const m of moods) {
      const b = el('button', 'who-mood');
      b.type = 'button';
      const t = el('img');
      t.alt = m;
      art.get(portraitKey(who.persona.id, m)).then((u) => u && (t.src = u)).catch(() => {});
      b.append(t, el('span', null, m));
      b.onclick = () => {
        row.querySelectorAll('.who-mood').forEach((x) => x.classList.toggle('on', x === b));
        if (t.src) setHero(t.src);
      };
      row.append(b);
    }
    body.append(row);
  }
  const head = (t) => body.append(el('h3', 'who-h', t));
  // appearance, as their look's words
  const tags = String(look.words || '').split(',').map(clean).filter(Boolean);
  if (tags.length) {
    head('Appearance');
    const chips = el('div', 'who-chips');
    tags.slice(0, 24).forEach((t) => chips.append(el('span', 'who-chip', t)));
    body.append(chips);
  }
  // what they wear in pictures now (decision 753)
  const wears = who.kind !== 'lore' && whoWears(conv).find((p) => wearKey(p) === wearKey({ id: who.persona.id, cast: who.kind === 'cast' ? who.row.name : '' }));
  if (wears) {
    head('👗 Wears');
    body.append(wearPick(conv, wears));
  }
  // what the card, your persona or the lorebook says of them
  const about = who.kind === 'char' ? who.persona.card?.description || who.persona.description || who.persona.prompt : who.kind === 'me' ? who.persona.description : who.kind === 'lore' ? who.entry.content : '';
  if (clean(about)) {
    head('About');
    const full = readable(macro(about, conv, who.name), { max: 20000, lines: true }); // decision 747
    const p = el('p', 'who-about', cut(full, 420));
    body.append(p);
    if (full.length > 420) {
      const more = el('button', 'link-btn who-more', 'More');
      more.type = 'button';
      more.onclick = () => {
        p.textContent = full;
        more.remove();
      };
      body.append(more);
    }
  }
  // the lorebook entry that names them (a character, a cast member, you)
  if (who.kind !== 'lore') {
    const want = new Set(who.names.map((n) => clean(n).toLowerCase()));
    const entry = (hooks.chatLoreAll?.(conv) || []).find((e) => (e.keys || []).some((k) => want.has(clean(k).toLowerCase())));
    if (entry?.content) {
      head('From the lorebook');
      const box = el('div', 'who-lore');
      box.append(el('b', null, (entry.keys || [])[0] || ''), ` – ${cut(macro(entry.content, conv, who.name).trim(), 300)}`);
      body.append(box);
    }
  }
  // what pictures of them are drawn with
  const facts = [];
  if (look.model) facts.push(['Model', look.model]);
  if (look.loras?.length) facts.push(['LoRAs', look.loras.map((x) => `${loraLabel(x.file)} · ${x.strength}`).join(', ')]);
  if (look.seed != null) facts.push(['Seed', String(look.seed)]);
  const ago = lastMention(conv.messages, who.names);
  facts.push(['Last in story', ago < 0 ? 'not yet' : ago === 0 ? 'the last message' : `${ago} message${ago === 1 ? '' : 's'} ago`]);
  head('For pictures');
  const dl = el('dl', 'who-facts');
  for (const [k, v] of facts) dl.append(el('dt', null, k), el('dd', null, v));
  body.append(dl);
  // draw them now; edit their look
  const acts = el('div', 'who-acts');
  if (hooks.canMakeImage?.() && (tags.length || wears)) {
    const d = el('button', 'primary-btn who-draw', '🎨 Draw them');
    d.type = 'button';
    d.onclick = async () => {
      d.disabled = true;
      d.textContent = 'Drawing…';
      try {
        const r = await drawWho(conv, who.name, (p) => p?.step && (d.textContent = `Drawing… step ${p.step} of ${p.total}`));
        if (shownKey === key) setHero(r.url);
        d.textContent = '🎨 Draw again';
      } catch (e) {
        toast(`Could not draw them: ${e.message}`);
        d.textContent = '🎨 Draw them';
      } finally {
        d.disabled = false;
      }
    };
    acts.append(d);
  }
  if (who.kind === 'char' || who.kind === 'cast') {
    const e = el('button', 'ghost-btn who-edit', '✏ Edit look');
    e.type = 'button';
    e.onclick = () => {
      closeWho();
      hooks.openPersonaEditor?.(who.persona.id);
    };
    acts.append(e);
  }
  if (acts.children.length) body.append(acts);
  panel.classList.add('on');
  shade.classList.add('on');
  panel.setAttribute('aria-hidden', 'false');
}
hooks.openWho = openWho;

// a tap on a name anywhere in the chat
$('#messages')?.addEventListener('click', (e) => {
  const b = e.target.closest?.('.nm[data-who]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  openWho(b.dataset.who);
});
