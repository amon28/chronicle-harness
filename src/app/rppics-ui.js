// Pictures in replies (decision 413): each picture tag in a reply becomes a card – the picture once drawn, else a
// Draw button (or "waiting", when they are drawn by themselves) – and the look editor of characters and personas.
// The pictures are drawn on the phone one at a time and kept with the message, under the tag's key.
import { picDataUrl, setPicImg } from '../picstore.js';
import { el, groupMembers, hooks, iconOnly, personaById, pref, state, toast, userPersona } from './core.js';
import { persist } from './chatlist.js';
import { openImageViewer } from './extras.js';
import { castPicsToDrop, cleanCast, cleanLook, MAX_CAST, MAX_CAST_PICS, picRequest, picTags, PIC_NEGATIVE } from '../rppics.js';
import { loraLabel } from '../loras.js';
import { EXPRESSIONS_MAX, cleanExpressions, moodAnchors, moodClue, moodEmoji, moodPrompt, moodText, moodsOf, nearestMood, portraitKey, portraitMood } from '../rpmoods.js';
import { art } from '../store.js';
import { cosine, loadEmbedder } from '../embed.js';
import { sigOf } from '../stages.js';
import { logError } from '../errorlog.js';
import { voicePick } from './readvoices.js';

/** 'off' | 'tap' | 'auto' */
export const picsMode = () => (['off', 'tap', 'auto'].includes(pref('rpPics')) ? pref('rpPics') : 'tap');
/** Whether a reply may be told about picture tags: they are on, and an image model is on this phone. */
export const picsOffered = () => picsMode() !== 'off' && !!hooks.canMakeImage?.();

const queue = [];
const queued = new Set(); // msg-key pairs waiting or being drawn
const progress = new Map(); // key → { step, total }
let running = false;
const msgIds = new WeakMap();
let nextMsgId = 0;
const jobId = (msg, key) => {
  if (!msgIds.has(msg)) msgIds.set(msg, ++nextMsgId);
  return `${msgIds.get(msg)}:${key}`;
};

/** Who a picture may show: the chat's character (and a group's), and your persona – each with its look. */
function people(conv, msg) {
  const list = [personaById(msg?.personaId), personaById(conv?.personaId), ...groupMembers(conv)].filter(Boolean);
  const out = [];
  for (const p of list) if (!out.some((x) => x.id === p.id)) out.push(p);
  const me = userPersona(conv);
  return [...out.map((p) => ({ name: p.card?.nickname || p.name, look: cleanLook(p.look) })), ...out.filter((p) => p.card?.nickname).map((p) => ({ name: p.name, look: cleanLook(p.look) })), ...(me ? [{ name: me.name, look: cleanLook(me.look) }] : [])];
}

/** Decision 523: a picture of one person of the story, with their look (who's who's Draw them). → makeImage's result */
export function drawWho(conv, name, onProgress) {
  const ask = picRequest({ prompt: `${name}, portrait, looking at viewer, simple background` }, people(conv, null), hooks.chatLore?.(conv) || []);
  return hooks.makeImage({ prompt: ask.prompt, negative: ask.negative, convId: conv.id, ...(ask.model ? { model: ask.model } : {}), ...(ask.loras ? { loras: ask.loras } : {}), ...(ask.seed != null ? { seed: ask.seed } : {}), shape: ask.shape || 'portrait', ...(ask.size ? { size: ask.size } : {}), onProgress });
}

/** A big PNG as a JPEG for keeping with the message (a 1024 picture is ~1.5 MB as PNG). */
function smaller(url) {
  if (!/^data:image\/png/.test(url) || url.length < 600000) return Promise.resolve(url);
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => {
      const c = document.createElement('canvas');
      c.width = i.naturalWidth;
      c.height = i.naturalHeight;
      c.getContext('2d').drawImage(i, 0, 0);
      resolve(c.toDataURL('image/jpeg', 0.9));
    };
    i.onerror = () => resolve(url);
    i.src = url;
  });
}

function setStatus(key, text) {
  for (const n of document.querySelectorAll(`.rp-pic-card[data-key="${key}"] .rp-pic-status`)) n.textContent = text;
}

async function run() {
  if (running) return;
  running = true;
  try {
    while (queue.length) {
      const { conv, msg, tag, fresh } = queue[0];
      const ask = picRequest(tag, people(conv, msg), hooks.chatLore?.(conv) || []);
      const prev = msg.pics?.[tag.key];
      try {
        setStatus(tag.key, 'Drawing…');
        const r = await hooks.makeImage({
          prompt: ask.prompt,
          negative: ask.negative,
          convId: conv.id,
          ...(ask.model ? { model: ask.model } : {}),
          ...(ask.loras ? { loras: ask.loras } : {}),
          // the look's seed keeps a character the same; Redraw without one asks for a new picture
          ...(ask.seed != null ? { seed: ask.seed } : fresh || !prev?.seed ? {} : { seed: prev.seed }),
          ...(ask.shape ? { shape: ask.shape } : {}),
          ...(ask.size ? { size: ask.size } : {}),
          onProgress: (p) => {
            if (!p) return;
            progress.set(tag.key, p);
            setStatus(tag.key, p.step ? `Drawing… step ${p.step} of ${p.total}` : p.starting ? 'Starting the image engine…' : 'Getting ready…');
          },
        });
        (msg.pics ||= {})[tag.key] = { url: await smaller(r.url), seed: r.seed, model: r.model, ...(r.saved ? { path: r.saved } : {}), ...(ask.who.length ? { who: ask.who } : {}), ...(tag.scene ? { scene: true } : {}), at: Date.now() };
      } catch (e) {
        (msg.pics ||= {})[tag.key] = { ...(prev?.url ? prev : {}), error: String(e?.message || e).slice(0, 300) };
      }
      progress.delete(tag.key);
      queue.shift();
      queued.delete(jobId(msg, tag.key));
      await persist(conv).catch(() => {});
      hooks.drawMsg?.(conv, msg);
      if (tag.scene && conv === state.current) hooks.applyChatArt?.(); // a new place: the background follows
    }
  } finally {
    running = false;
  }
}

/** A tag's picture drawn (again): queued behind the ones waiting. */
export function drawPic(conv, msg, tag, { fresh = false } = {}) {
  const id = jobId(msg, tag.key);
  if (queued.has(id)) return;
  if (msg.pics?.[tag.key]?.error) delete msg.pics[tag.key].error;
  queued.add(id);
  queue.push({ conv, msg, tag, fresh });
  hooks.drawMsg?.(conv, msg);
  run();
}

/** Whether the story's places are drawn as the chat's background (Settings › Appearance › Roleplay background). */
export const scenesOn = () => pref('rpBg') === 'scene' && picsMode() !== 'off';

/** The newest place drawn in a chat (decision 414) → its picture's data URL, or null. */
export function latestScene(conv) {
  const msgs = conv?.messages || [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.role !== 'assistant' || !m.pics) continue;
    // the last scene tag in the reply that has a picture
    const tags = picTags(m.content).filter((t) => t.scene && m.pics[t.key]?.url);
    if (tags.length) return m.pics[tags[tags.length - 1].key].url;
  }
  return null;
}

/**
 * After a reply (or a group's replies) settled: with "draw by themselves", the tags in the replies since your last
 * message that have no picture (and did not fail) are drawn – and with the scene background, the scene tags always.
 */
export function drawNewPics(conv) {
  if (!conv || picsMode() === 'off' || !hooks.canMakeImage?.()) return;
  const all = picsMode() === 'auto';
  if (!all && !scenesOn()) return;
  const msgs = conv.messages || [];
  let i = msgs.length - 1;
  while (i >= 0 && msgs[i].role !== 'user') i--;
  for (const m of msgs.slice(i + 1)) {
    if (m.role !== 'assistant' || m.streaming) continue;
    for (const t of picTags(m.content)) if (!m.pics?.[t.key] && (all || t.scene)) drawPic(conv, m, t);
  }
}

/** The cards in a rendered reply: each slot the renderer left (data-pic="nonce-i") filled for tags[i]. */
export function fillPics(body, msg, tags, nonce) {
  const conv = state.current;
  for (const slot of body.querySelectorAll('.rp-pic[data-pic]')) {
    const [n, i] = String(slot.dataset.pic).split('-');
    const tag = n === nonce ? tags[Number(i)] : null;
    if (!tag) {
      slot.remove();
      continue;
    }
    slot.replaceWith(picCard(conv, msg, tag));
  }
}

function picCard(conv, msg, tag) {
  const fig = el('figure', 'rp-pic-card' + (tag.scene ? ' scene' : tag.photo ? ' photo' : ''));
  fig.dataset.key = tag.key;
  const got = msg.pics?.[tag.key];
  const waiting = queued.has(jobId(msg, tag.key));
  if (got?.url) {
    const img = el('img');
    setPicImg(img, got.url); // decision 486: a picture kept apart is read when shown
    img.alt = tag.caption || tag.prompt;
    img.loading = 'lazy';
    img.onclick = async () => openImageViewer(await picDataUrl(got.url), tag.caption || 'Picture');
    fig.append(img);
  }
  const cap = el('figcaption', 'rp-pic-cap');
  cap.append(el('span', 'rp-pic-text', `${tag.scene ? '🏞' : tag.photo ? '📷' : '🖼'} ${tag.caption || tag.prompt.slice(0, 120)}`));
  const acts = el('span', 'rp-pic-acts');
  const p = progress.get(tag.key);
  if (waiting) acts.append(el('span', 'rp-pic-status dim', p?.step ? `Drawing… step ${p.step} of ${p.total}` : queue[0]?.tag.key === tag.key ? 'Drawing…' : 'Waiting to draw…'));
  else if (picsMode() !== 'off' && hooks.canMakeImage?.()) {
    const b = el('button', 'link-btn rp-pic-draw', got?.url ? '↻' : '🎨 Draw');
    b.title = got?.url ? 'Draw it again' : 'Draw this picture on the phone';
    b.setAttribute('aria-label', b.title);
    b.onclick = () => drawPic(conv, msg, tag, { fresh: !!got?.url });
    acts.append(b);
  }
  cap.append(acts);
  fig.append(cap);
  if (got?.error) fig.append(el('div', 'rp-pic-error', `Could not draw it: ${got.error}`));
  return fig;
}

// ---------- a cast member's pictures (decision 527) ----------
/** A picture as kept: a big one as a JPEG of at most 1536 px a side. → data URL */
export function shrinkPic(url, max = 1536) {
  if (!/^data:image\//.test(String(url)) || String(url).length < 700000) return Promise.resolve(url);
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => {
      const k = Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(i.naturalWidth * k);
      c.height = Math.round(i.naturalHeight * k);
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.9));
    };
    i.onerror = () => resolve(url);
    i.src = url;
  });
}
/** A picture kept in the picture store for a cast member. → its key */
export async function keepCastPic(url) {
  const key = 'cp_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
  await art.put(key, await shrinkPic(url));
  return key;
}
/** The pictures a look (of the character with this id) no longer keeps – a row taken out, a picture removed – go from the store. */
export function dropCastPics(oldLook, newLook, id) {
  for (const k of castPicsToDrop(oldLook, newLook, (state.settings.personas || []).filter((p) => p.id !== id))) art.remove(k).catch(() => {});
}
hooks.keepCastPic = keepCastPic;
hooks.dropCastPics = dropCastPics;

/** A cast row's strip of pictures: the first is the main one (★ puts one first), ✕ takes one out, + adds from the phone. */
function castPicStrip(it, keep) {
  const strip = el('div', 'cast-pics');
  const paint = () => {
    strip.innerHTML = '';
    it.pics.forEach((k, i) => {
      const cell = el('div', 'cast-pic' + (i === 0 ? ' main' : ''));
      const img = el('img');
      img.alt = i === 0 ? 'Main picture' : `Picture ${i + 1}`;
      art.get(k).then((u) => u && (img.src = u)).catch(() => {});
      img.onclick = () => img.src && openImageViewer(img.src, it.name.value || 'Cast picture');
      const star = iconOnly('⭐', i === 0 ? 'The main picture' : 'Make it the main picture', 'cast-pic-star');
      star.disabled = i === 0;
      star.onclick = () => {
        it.pics.unshift(...it.pics.splice(i, 1));
        paint();
        it.onPics?.();
      };
      const x = iconOnly('✕', 'Take this picture out', 'cast-pic-x');
      x.onclick = () => {
        const [gone] = it.pics.splice(i, 1);
        // one added in this editing was never saved with the card: it leaves the store now (a saved one goes with the save)
        if (it.fresh.delete(gone)) art.remove(gone).catch(() => {});
        paint();
        it.onPics?.();
      };
      cell.append(img, star, x);
      strip.append(cell);
    });
    if (it.pics.length < MAX_CAST_PICS) {
      const addB = el('label', 'cast-pic-add');
      addB.title = 'Add pictures from the phone';
      const input = el('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      input.hidden = true;
      input.className = 'cast-pic-file';
      input.onchange = async () => {
        for (const f of [...input.files].slice(0, MAX_CAST_PICS - it.pics.length)) {
          const url = await new Promise((res) => {
            const fr = new FileReader();
            fr.onload = () => res(fr.result);
            fr.onerror = () => res(null);
            fr.readAsDataURL(f);
          });
          if (url) await keep(url);
        }
        input.value = '';
      };
      addB.append('＋', input);
      strip.append(addB);
    }
  };
  it.repaint = paint;
  paint();
  return strip;
}

// ---------- the cast of a card (decision 522) ----------
/**
 * The other characters in a card, each a row: name, appearance, a LoRA of their own, seed, words to leave out, and a
 * test picture (with the card's style and model). lib: the LoRAs on this phone; look(): the card's look as it is now.
 * → { box, read() → rows }
 */
function castEditor(rows, lib, look) {
  const box = el('details', 'look-cast');
  box.open = rows.length > 0;
  const sum = el('summary', null, `👥 Cast – other characters in this card${rows.length ? ` (${rows.length})` : ''}`);
  box.append(sum, el('p', 'hint', 'For a card with more than one character. A picture that names one of them (full or first name, or one of their other names) gets their words and LoRA instead of the card’s appearance; two named, both. Model, shape and art style stay the card’s. Their voice is used when a reply is read aloud. Nothing here goes into the chat. A row with the card’s own character’s name holds that character’s pictures: tapping their name in the chat shows those first.'));
  const list = el('div', 'cast-rows');
  const live = [];
  const add = (r = {}, open = true) => {
    if (live.length >= MAX_CAST) return toast(`At most ${MAX_CAST} characters`);
    // decision 526: each row folds to its name and the start of its look (a cast of dozens stays a short list)
    const row = el('details', 'cast-row');
    row.open = open;
    const rsum = el('summary', 'cast-sum');
    const rname = el('b', null, r.name || 'New character');
    const rwords = el('span', 'dim', r.words || '');
    rsum.append(rname, rwords);
    const name = el('input', 'field cast-name');
    name.maxLength = 40;
    name.placeholder = 'Name, e.g. Midori';
    name.value = r.name || '';
    // decision 530: other names the story uses for them ("Captain Ashby" for Sasen Ashby)
    const aliases = el('input', 'field cast-aliases');
    aliases.maxLength = 340;
    aliases.placeholder = 'Also called (optional), e.g. Captain Ashby, the captain';
    aliases.value = (r.aliases || []).join(', ');
    const words = el('textarea', 'field cast-words');
    words.rows = 2;
    words.maxLength = 600;
    words.placeholder = 'e.g. 1girl, long green hair, glasses, school uniform';
    words.value = r.words || '';
    const lora = el('select', 'field cast-lora');
    lora.append(new Option("The card's LoRAs", ''));
    for (const x of lib) lora.append(new Option(loraLabel(x.file), x.file));
    const first = r.loras?.[0];
    if (first && !lib.some((x) => x.file === first.file)) lora.append(new Option(`${loraLabel(first.file)} (not on this phone)`, first.file));
    lora.value = first?.file || '';
    const w = el('input', 'field cast-lora-w');
    w.type = 'number';
    w.step = '0.05';
    w.min = '-1';
    w.max = '2';
    w.value = String(first?.strength ?? 1);
    w.setAttribute('aria-label', 'LoRA weight');
    const seed = el('input', 'field cast-seed');
    seed.type = 'number';
    seed.min = '0';
    seed.placeholder = "Seed (the card's)";
    seed.value = r.seed != null ? String(r.seed) : '';
    const neg = el('input', 'field cast-neg');
    neg.maxLength = 300;
    neg.placeholder = 'Leave out (optional)';
    neg.value = r.negative || '';
    // decision 613: how they sound when a reply is read aloud
    const voice = voicePick({ title: 'Voice', value: r.voice, none: 'the character’s own voice', sample: () => `Hi, I'm ${name.value.trim() || 'someone in this story'}. This is how I sound.` });
    const it = { row, name, aliases, words, lora, w, seed, neg, voice, extra: (r.loras || []).slice(1), pics: [...(r.pics || [])], fresh: new Set() };
    // decision 527: their pictures – kept in the store at once, taken out of it when the card is saved without them
    const keep = async (url) => {
      if (it.pics.length >= MAX_CAST_PICS) return toast(`At most ${MAX_CAST_PICS} pictures each`);
      try {
        const k = await keepCastPic(url);
        it.fresh.add(k);
        it.pics.push(k);
        it.repaint();
        it.onPics?.();
      } catch (e) {
        toast(`Could not keep it: ${e.message}`);
      }
    };
    const thumb = el('img', 'cast-thumb');
    thumb.alt = '';
    it.onPics = () => {
      thumb.hidden = !it.pics.length;
      if (it.pics[0]) art.get(it.pics[0]).then((u) => u && (thumb.src = u)).catch(() => {});
    };
    rsum.prepend(thumb);
    it.onPics();
    const rm = iconOnly('🗑', 'Take this character out', 'act act-icon');
    rm.onclick = () => {
      row.remove();
      live.splice(live.indexOf(it), 1);
      for (const k of it.fresh) art.remove(k).catch(() => {});
      sum.textContent = `👥 Cast – other characters in this card${live.length ? ` (${live.length})` : ''}`;
    };
    const test = iconOnly('🎨', 'Draw a test picture of them', 'act act-icon cast-test');
    const out = el('div', 'look-out');
    test.disabled = !hooks.imageChoices?.();
    test.onclick = async () => {
      const c = rowOf(it);
      if (!c?.words) return toast('Write their appearance first');
      const card = look() || {};
      const loras = c.loras || card.loras;
      test.disabled = true;
      out.textContent = 'Drawing…';
      try {
        const r2 = await hooks.makeImage({ prompt: [card.style, c.words, 'portrait, looking at viewer, simple background'].filter(Boolean).join(', '), negative: [PIC_NEGATIVE, c.negative].filter(Boolean).join(', '), ...(card.model ? { model: card.model } : {}), ...(loras?.length ? { loras: loras.map((x) => ({ name: x.file, weight: x.strength })) } : {}), ...((c.seed ?? card.seed) != null ? { seed: c.seed ?? card.seed } : {}), ...(card.shape ? { shape: card.shape } : {}), ...(card.size ? { size: card.size } : {}), onProgress: (p) => p?.step && (out.textContent = `Drawing… step ${p.step} of ${p.total}`) });
        out.textContent = '';
        const img = el('img', 'look-test-img');
        img.src = r2.url;
        img.onclick = () => openImageViewer(r2.url, `${c.name} – test picture`);
        const keepB = el('button', 'ghost-btn small cast-keep', '＋ Keep this picture');
        keepB.type = 'button';
        keepB.onclick = async () => {
          keepB.disabled = true;
          await keep(r2.url);
          keepB.textContent = '✓ Kept';
        };
        out.append(img, el('div', 'hint', `${r2.model} · seed ${r2.seed}${seed.value ? '' : ' – type it in Seed to keep this one'}`), keepB);
      } catch (e) {
        out.textContent = `Could not draw it: ${e.message}`;
      } finally {
        test.disabled = false;
      }
    };
    const head = el('div', 'row gap-sm cast-head');
    head.append(name, test, rm);
    const lr = el('div', 'row gap-sm');
    lr.append(lora, w, seed);
    name.addEventListener('input', () => (rname.textContent = name.value.trim() || 'New character'));
    words.addEventListener('input', () => (rwords.textContent = words.value));
    row.append(rsum, head, aliases, castPicStrip(it, keep), words, lr, neg, voice.box, out);
    live.push(it);
    list.append(row);
    sum.textContent = `👥 Cast – other characters in this card (${live.length})`;
    return it;
  };
  const rowOf = (it) => cleanCast([{ name: it.name.value, aliases: it.aliases.value, words: it.words.value, loras: [...(it.lora.value ? [{ file: it.lora.value, strength: it.w.value }] : []), ...it.extra], seed: it.seed.value, negative: it.neg.value, pics: it.pics, voice: it.voice.read() }])[0];
  for (const r of rows) add(r, rows.length <= 3); // a few: open; many: folded
  const more = el('button', 'ghost-btn small cast-add', '+ Character');
  more.type = 'button';
  more.onclick = () => add().name.focus();
  box.append(list, more);
  return { box, read: () => cleanCast(live.map((it) => rowOf(it)).filter(Boolean)) };
}

// ---------- the look editor (characters and your personas) ----------

/** ✨ under Appearance (decision 613): a model reads the description and writes the words; Undo puts back what was there. */
function appearanceButton(words, describe) {
  const row = el('div', 'row gap-sm wrap look-ai');
  const go = el('button', 'ghost-btn small look-ai-go', '✨ From the description');
  go.type = 'button';
  const undo = el('button', 'ghost-btn small look-ai-undo', '↩ Undo');
  undo.type = 'button';
  undo.hidden = true;
  const status = el('p', 'hint look-ai-status');
  status.hidden = true;
  const say = (t) => {
    status.textContent = t;
    status.hidden = !t;
  };
  const put = (v) => {
    words.value = v;
    words.dispatchEvent(new Event('input', { bubbles: true }));
  };
  let before = null;
  go.onclick = async () => {
    go.disabled = true;
    say('Reading the description…');
    try {
      const got = await describe();
      if (!got) return say('The description says nothing about how they look.');
      before = words.value;
      put(got);
      undo.hidden = false;
      say('Written from the description – check it, then Save.');
    } catch (e) {
      say(`Could not write it: ${e.message || e}`);
    } finally {
      go.disabled = false;
    }
  };
  undo.onclick = () => {
    put(before ?? '');
    undo.hidden = true;
    say('');
  };
  row.append(go, undo);
  return [row, status];
}

/**
 * Fills a <details> with the look's fields and gives back read() → the look (or undefined). The models and LoRAs are
 * the ones on this phone (models-ui's imageChoices).
 */
export function lookEditor(box, look = {}, { portraitsFor, onPortraits, onAvatar, describe } = {}) {
  const l = cleanLook(look) || {};
  box.querySelector('.look-body')?.remove();
  const body = el('div', 'look-body');
  const sum = box.querySelector('summary .look-sum');
  const choices = hooks.imageChoices?.();
  body.append(el('p', 'hint', 'How pictures show them: these words go into every picture of a reply that names them, with the model, LoRAs and seed below (when they are the first one named).'));
  const words = el('textarea', 'field look-words');
  words.rows = 3;
  words.maxLength = 600;
  words.placeholder = 'e.g. 1girl, silver hair, long braid, green eyes, black coat, freckles';
  words.value = l.words || '';
  body.append(el('label', 'label', 'Appearance (comma-separated English words)'), words);
  if (describe) body.append(...appearanceButton(words, describe));
  // decision 431: how every picture of a chat with them is drawn, also scenes and pictures they are not in
  const style = el('textarea', 'field look-style');
  style.rows = 2;
  style.maxLength = 600;
  style.placeholder = 'e.g. anime screencap, cel shading, soft lighting, pastel colors';
  style.value = l.style || '';
  body.append(el('label', 'label', 'Art style (every picture in a chat with them)'), style);
  const model = el('select', 'field look-model');
  model.append(new Option("The Image Studio's model", ''));
  for (const m of choices?.models || []) model.append(new Option(m.name, m.id));
  if (l.model && ![...model.options].some((o) => o.value === l.model)) model.append(new Option(`${l.model} (not on this phone)`, l.model));
  model.value = l.model || '';
  body.append(el('label', 'label', 'Model'), model);
  const loraBox = el('div', 'look-loras');
  const loraRows = [];
  const lib = (choices?.loras || []).filter((x) => !x.why);
  const addLora = (pick = {}) => {
    if (loraRows.length >= 4) return;
    const row = el('div', 'row gap-sm look-lora');
    const sel = el('select', 'field');
    for (const x of lib) sel.append(new Option(loraLabel(x.file), x.file));
    if (pick.file && !lib.some((x) => x.file === pick.file)) sel.append(new Option(`${loraLabel(pick.file)} (not on this phone)`, pick.file));
    if (pick.file) sel.value = pick.file;
    const w = el('input', 'field look-lora-w');
    w.type = 'number';
    w.step = '0.05';
    w.min = '-1';
    w.max = '2';
    w.value = String(pick.strength ?? 1);
    w.setAttribute('aria-label', 'Weight');
    const x = el('button', 'icon-btn small', '✕');
    x.type = 'button';
    x.setAttribute('aria-label', 'Take this LoRA off');
    const r = { row, sel, w };
    x.onclick = () => {
      row.remove();
      loraRows.splice(loraRows.indexOf(r), 1);
    };
    row.append(sel, w, x);
    loraRows.push(r);
    loraBox.append(row);
  };
  for (const p of l.loras || []) addLora(p);
  const addBtn = el('button', 'ghost-btn small', '+ LoRA');
  addBtn.type = 'button';
  addBtn.disabled = !lib.length;
  addBtn.title = lib.length ? 'For an Anima Turbo model with LoRA slots' : 'No LoRA is on this phone – add them in the Image Studio';
  addBtn.onclick = () => addLora({ file: lib[0]?.file, strength: 1 });
  body.append(el('label', 'label', 'LoRAs (Anima Turbo models with LoRA slots)'), loraBox, addBtn);
  const row = el('div', 'row gap-sm wrap');
  const shape = el('select', 'field look-shape');
  [['', "Studio's shape"], ['portrait', 'Portrait'], ['square', 'Square'], ['landscape', 'Landscape']].forEach(([v, t]) => shape.append(new Option(t, v)));
  shape.value = l.shape || '';
  const size = el('select', 'field look-size');
  [['', "Studio's size"], ['512', '512'], ['768', '768'], ['1024', '1024']].forEach(([v, t]) => size.append(new Option(t, v)));
  size.value = l.size ? String(l.size) : '';
  const seed = el('input', 'field look-seed');
  seed.type = 'number';
  seed.min = '0';
  seed.placeholder = 'Seed (empty: new each time)';
  seed.value = l.seed != null ? String(l.seed) : '';
  row.append(shape, size, seed);
  body.append(row);
  const neg = el('input', 'field look-neg');
  neg.maxLength = 300;
  neg.placeholder = 'Leave out (optional), e.g. glasses, hat';
  neg.value = l.negative || '';
  body.append(neg);
  let drawn = [...(l.portraits || [])];
  let exprs = l.expressions || []; // the character's own expressions (decision 443), set in the portraits' box
  // the cast (decision 522): the other characters in this card, each with their own look – characters only
  const cast = portraitsFor !== undefined ? castEditor(l.cast || [], lib, () => read()) : null;
  const read = () => cleanLook({ words: words.value, style: style.value, model: model.value, loras: loraRows.map((r) => ({ file: r.sel.value, strength: r.w.value })), seed: seed.value, shape: shape.value, size: size.value, negative: neg.value, portraits: drawn, expressions: exprs, cast: cast ? cast.read() : l.cast });
  const test = el('button', 'ghost-btn small look-test', '🎨 Draw a test picture');
  test.type = 'button';
  const out = el('div', 'look-out');
  test.disabled = !choices;
  if (!choices) body.append(el('p', 'hint', 'No image model is on this phone yet: download one in On-device models › Image.'));
  test.onclick = async () => {
    const lk = read();
    if (!lk?.words) return toast('Write the appearance first');
    test.disabled = true;
    out.textContent = 'Drawing…';
    try {
      const r = await hooks.makeImage({ prompt: [lk.style, lk.words, 'portrait, looking at viewer, simple background'].filter(Boolean).join(', '), negative: [PIC_NEGATIVE, lk.negative].filter(Boolean).join(', '), ...(lk.model ? { model: lk.model } : {}), ...(lk.loras ? { loras: lk.loras.map((x) => ({ name: x.file, weight: x.strength })) } : {}), ...(lk.seed != null ? { seed: lk.seed } : {}), ...(lk.shape ? { shape: lk.shape } : {}), ...(lk.size ? { size: lk.size } : {}), onProgress: (p) => p?.step && (out.textContent = `Drawing… step ${p.step} of ${p.total}`) });
      out.textContent = '';
      const img = el('img', 'look-test-img');
      img.src = r.url;
      img.onclick = () => openImageViewer(r.url, 'Test picture');
      out.append(img, el('div', 'hint', `${r.model} · seed ${r.seed}${seed.value ? '' : ' – type it in Seed to keep this one'}`));
      // card help (decision 416): the test picture as the character's avatar and full art; draw again for another
      if (onAvatar) {
        const use = el('button', 'ghost-btn small look-use-avatar', '🖼 Use as the avatar');
        use.type = 'button';
        use.onclick = async () => {
          use.disabled = true;
          try {
            await onAvatar(r.url, r.seed);
            use.textContent = '✓ The avatar – Save to keep it';
          } catch (e) {
            use.disabled = false;
            toast(`Could not use it: ${e.message}`);
          }
        };
        out.append(use);
      }
    } catch (e) {
      out.textContent = `Could not draw it: ${e.message}`;
    } finally {
      test.disabled = false;
    }
  };
  body.append(test, out);
  if (cast) body.append(cast.box);
  // expression portraits (decision 414): characters only – a reply shows the one for its mood
  if (portraitsFor !== undefined) {
    body.append(
      portraitBox(portraitsFor, read, () => drawn, (list) => {
        drawn = list;
        // with the expressions they are of: a portrait of the character's own expression needs it (decision 443)
        onPortraits?.(list, read()?.expressions || []);
      }, seed, !!choices, (list) => (exprs = list)),
    );
  }
  box.append(body);
  const showSum = () => sum && (sum.textContent = read()?.words ? '– set' : '');
  showSum();
  body.addEventListener('input', showSum);
  return { read };
}

// ---------- expression portraits (decision 414) ----------

const portraitUrls = new Map(); // art key → data URL, once read: a reply shows its portrait without a flash
/** A picture made smaller for keeping as a portrait (512 on its long side, JPEG). */
function shrink(url, max = 512) {
  return new Promise((resolve) => {
    const i = new Image();
    i.onload = () => {
      const k = Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(i.naturalWidth * k) || 1;
      c.height = Math.round(i.naturalHeight * k) || 1;
      c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    i.onerror = () => resolve(url);
    i.src = url;
  });
}
const readPortrait = async (key) => {
  if (portraitUrls.has(key)) return portraitUrls.get(key);
  const u = await art.get(key).catch(() => null);
  if (u) portraitUrls.set(key, u);
  return u;
};

/** The expressions as the box's text: one a line, "name: what is drawn | cue, cue". */
const exprText = (list) => list.map((o) => `${o.name}: ${o.draw || ''}${o.cues ? ` | ${o.cues.join(', ')}` : ''}`).join('\n');
/** …and back. */
export function parseExpressions(text) {
  return cleanExpressions(
    String(text || '')
      .split('\n')
      .map((line) => {
        const m = /^\s*([^:|]+?)\s*(?::\s*([^|]*))?(?:\|\s*(.*))?$/.exec(line);
        return m ? { name: m[1], draw: m[2] || '', cues: (m[3] || '').split(',') } : null;
      })
      .filter(Boolean),
  );
}

/**
 * Draws one expression portrait of a saved character and keeps it with its art (decision 414; 443: also for the
 * tools). → the image result. Throws when the look has no appearance.
 */
export async function drawPortrait(id, look, mood, onProgress) {
  if (!look?.words) throw new Error('Write the appearance first');
  const ask = moodPrompt(look, mood);
  const r = await hooks.makeImage({ prompt: ask.prompt, negative: ask.negative, ...(look.model ? { model: look.model } : {}), ...(look.loras ? { loras: look.loras.map((x) => ({ name: x.file, weight: x.strength })) } : {}), ...(look.seed != null ? { seed: look.seed } : {}), shape: 'portrait', ...(look.size ? { size: look.size } : {}), onProgress });
  const url = await shrink(r.url);
  await art.put(portraitKey(id, mood), url);
  portraitUrls.set(portraitKey(id, mood), url);
  return r;
}
/** The moods drawn, in the order the character's moods are listed. */
export const drawnInOrder = (look, list) => moodsOf(look).map((m) => m[0]).filter((m) => list.includes(m));

function portraitBox(id, read, getDrawn, setDrawn, seedInput, canDraw, setExprs) {
  const wrap = el('div', 'look-portraits');
  wrap.append(el('label', 'label', 'Expression portraits'));
  if (!id) {
    wrap.append(el('p', 'hint', 'Save the character first, then draw a portrait for each mood here.'));
    return wrap;
  }
  wrap.append(el('p', 'hint', 'A portrait for each mood, drawn from the appearance above with one seed so they match. A reply shows the one for its mood (Settings › Roleplay › Expression portraits).'));
  const grid = el('div', 'look-moods');
  const status = el('div', 'hint look-mood-status');
  let busy = false;
  const cells = new Map();
  const moodNames = () => moodsOf(read()).map((m) => m[0]);
  const paint = (mood) => {
    const c = cells.get(mood);
    if (!c) return;
    c.pic.innerHTML = '';
    const on = getDrawn().includes(mood);
    c.box.classList.toggle('drawn', on);
    if (!on) return c.pic.append(el('span', 'look-mood-emoji', moodEmoji(mood)));
    readPortrait(portraitKey(id, mood)).then((u) => {
      if (!u) return c.pic.append(el('span', 'look-mood-emoji', moodEmoji(mood)));
      const img = el('img');
      img.src = u;
      img.alt = mood;
      img.onclick = () => openImageViewer(u, mood);
      c.pic.append(img);
    });
  };
  const drawOne = async (mood) => {
    const lk = read();
    const r = await drawPortrait(id, lk, mood, (p) => p?.step && (status.textContent = `${moodEmoji(mood)} ${mood}: step ${p.step} of ${p.total}`));
    if (!getDrawn().includes(mood)) setDrawn(drawnInOrder(lk, [...getDrawn(), mood]));
    paint(mood);
    return r;
  };
  const go = async (moods) => {
    if (busy) return;
    if (!read()?.words) return toast('Write the appearance first');
    // one seed for all of them, so they show the same person: a new one is put into Seed if it was empty
    if (seedInput.value === '') seedInput.value = String(Math.floor(Math.random() * 2147483647));
    busy = true;
    wrap.querySelectorAll('button').forEach((b) => (b.disabled = true));
    try {
      for (const m of moods) {
        status.textContent = `${moodEmoji(m)} ${m}: getting ready…`;
        await drawOne(m);
      }
      status.textContent = moods.length > 1 ? `Drew ${moods.length} portraits.` : '';
    } catch (e) {
      status.textContent = `Could not draw it: ${e.message}`;
    } finally {
      busy = false;
      wrap.querySelectorAll('button').forEach((b) => (b.disabled = !canDraw));
    }
  };
  // the grid: the built-in moods, then the character's own (decision 443)
  const fillGrid = () => {
    grid.innerHTML = '';
    cells.clear();
    for (const mood of moodNames()) {
      const box = el('div', 'look-mood');
      box.dataset.mood = mood;
      const pic = el('div', 'look-mood-pic');
      const b = el('button', 'link-btn look-mood-draw', mood);
      b.type = 'button';
      b.title = `Draw the ${mood} portrait (again)`;
      b.disabled = !canDraw || busy;
      b.onclick = () => go([mood]);
      box.append(pic, b);
      grid.append(box);
      cells.set(mood, { box, pic });
      paint(mood);
    }
  };
  fillGrid();
  const all = el('button', 'ghost-btn small look-moods-all', '🎨 Draw the missing ones');
  all.type = 'button';
  all.disabled = !canDraw;
  all.onclick = () => {
    const missing = moodNames().filter((m) => !getDrawn().includes(m));
    if (!missing.length) return toast('Every mood has a portrait – tap one to draw it again');
    go(missing);
  };
  const clear = el('button', 'link-btn danger-text look-moods-clear', 'Remove them');
  clear.type = 'button';
  clear.onclick = async () => {
    if (!getDrawn().length || busy || !confirm('Remove all of the portraits?')) return;
    for (const m of getDrawn()) {
      portraitUrls.delete(portraitKey(id, m));
      await art.remove(portraitKey(id, m)).catch(() => {});
    }
    setDrawn([]);
    fillGrid();
  };
  const acts = el('div', 'row gap-sm');
  acts.append(all, clear);
  // its own expressions (decision 443): one a line – the AI can write them too (edit_persona's look.expressions)
  const own = el('details', 'look-exprs');
  own.append(el('summary', null, '🎭 Own expressions'));
  const ta = el('textarea', 'field mono look-exprs-text');
  ta.rows = 3;
  ta.placeholder = 'smug: smirking, half-lidded eyes | smirk, smug, scoff\nsleepy: drowsy, half-closed eyes, yawning | yawn, sleepy, drows';
  ta.value = exprText(read()?.expressions || []);
  if (ta.value) own.open = true;
  ta.addEventListener('change', () => {
    const list = parseExpressions(ta.value);
    setExprs(list);
    // the portrait of an expression taken out goes with it
    const kept = drawnInOrder(read(), getDrawn());
    for (const m of getDrawn().filter((x) => !kept.includes(x))) {
      portraitUrls.delete(portraitKey(id, m));
      art.remove(portraitKey(id, m)).catch(() => {});
    }
    setDrawn(kept);
    ta.value = exprText(list);
    fillGrid();
  });
  own.append(el('p', 'hint', `Up to ${EXPRESSIONS_MAX} more moods: one a line – name: what to draw | words that show it in a reply. A built-in mood's name changes how it is drawn.`), ta);
  wrap.append(grid, acts, own, status);
  return wrap;
}

/** A persona's portraits gone with it. */
export function removePortraits(p) {
  for (const m of p.look?.portraits || []) {
    portraitUrls.delete(portraitKey(p.id, m));
    art.remove(portraitKey(p.id, m)).catch(() => {});
  }
  dropCastPics(p.look, null, p.id); // and its cast's pictures (decision 527)
}

/** 'off' | 'avatar' | 'big' */
export const portraitsMode = () => (['off', 'avatar', 'big'].includes(pref('rpPortraits')) ? pref('rpPortraits') : 'avatar');

/**
 * A finished reply shows its mood's portrait: as the reply's avatar, and with "big" also beside the text. av: the
 * avatar element; after: the element the big portrait goes after. msg: the reply, for a mood found by meaning.
 */
export function showPortrait(p, text, av, after, msg = null) {
  const mode = portraitsMode();
  if (mode === 'off' || !p?.id) return;
  const drawn = p.look?.portraits || [];
  // decision 613: none of the mood words are in it – smart memory's model compares what it means, once per reply
  const unsure = msg && pref('smartMemory') && drawn.some((m) => m !== 'neutral') && !moodClue(text, p.look?.expressions).sure;
  const kept = unsure && msg.mood?.of === sigOf(text) && drawn.includes(msg.mood.m) ? msg.mood.m : null;
  const mood = kept || portraitMood(text, drawn, p.look?.expressions);
  if (mood) paintPortrait(p, mood, av, after, mode);
  if (!unsure || msg.mood?.of === sigOf(text) || state.current?.messages?.at(-1) !== msg) return; // only the newest: an old chat is not read again
  if (msg.streaming || comparing.get(msg) === text) return; // drawn again meanwhile, or it could not be asked
  comparing.set(msg, text);
  moodByMeaning(p, text).then((m) => {
    if (m === undefined || msg.content !== text) return;
    msg.mood = { of: sigOf(text), ...(m ? { m } : {}) };
    const conv = state.current?.messages?.includes(msg) && state.current;
    if (conv?.messages.some((x) => !x.greeting)) persist(conv); // (a chat with only a greeting is not kept yet)
    if (m && m !== mood && av.isConnected) paintPortrait(p, m, av, after, mode);
  });
}
const anchorVecs = new Map(); // the moods' sentences → their vectors
const comparing = new WeakMap(); // message → the text asked about
const asked = new WeakSet();
/** → a mood, null (nothing stands out), or undefined when it could not be asked. */
async function moodByMeaning(p, text) {
  const t = moodText(text);
  if (!t) return null;
  try {
    const embed = await loadEmbedder();
    const anchors = moodAnchors(p.look?.portraits || [], p.look?.expressions);
    const unit = (v) => {
      const l = Math.hypot(...v) || 1;
      return Array.from(v, (x) => x / l);
    };
    const fresh = anchors.filter(([, s]) => !anchorVecs.has(s));
    if (fresh.length) (await embed(fresh.map(([, s]) => s), 'document')).forEach((v, i) => anchorVecs.set(fresh[i][1], unit(v)));
    const q = unit((await embed([t], 'query'))[0]);
    return nearestMood(anchors.map(([m, s]) => [m, cosine(q, anchorVecs.get(s))]));
  } catch (e) {
    if (!asked.has(p)) logError('app', `A reply's mood could not be compared by meaning: ${e?.message || e}`); // the calm portrait stays
    asked.add(p);
    return undefined;
  }
}
function paintPortrait(p, mood, av, after, mode) {
  const key = portraitKey(p.id, mood);
  av.dataset.want = mood;
  const put = (u) => {
    if (!u || av.dataset.want !== mood) return; // the picture read last is not always the one wanted last
    av.innerHTML = '';
    av.style.background = '';
    const img = el('img');
    img.src = u;
    img.alt = '';
    av.append(img);
    av.dataset.mood = mood;
    after?.parentNode?.querySelector(':scope > .rp-portrait')?.remove();
    if (mode === 'big') {
      const big = el('img', 'rp-portrait');
      big.src = u;
      big.alt = `${p.name} – ${mood}`;
      big.title = `${p.name} – ${mood}`;
      big.onclick = () => openImageViewer(u, `${p.name} – ${mood}`);
      after?.after(big);
    }
  };
  if (portraitUrls.has(key)) put(portraitUrls.get(key));
  else readPortrait(key).then(put);
}

// ---------- the pictures in a chat (decision 416) ----------

/** Every picture drawn in a chat, oldest first → [{ url, caption, kind, at, who }] */
export function chatPictures(conv) {
  const out = [];
  for (const m of conv?.messages || []) {
    if (m.role !== 'assistant' || !m.pics) continue;
    const tags = new Map(picTags(m.content).map((t) => [t.key, t]));
    for (const [key, p] of Object.entries(m.pics)) {
      if (!p?.url) continue;
      const t = tags.get(key);
      out.push({ url: p.url, caption: t?.caption || '', kind: p.scene || t?.scene ? 'scene' : t?.photo ? 'photo' : 'pic', at: p.at || 0, who: p.who || [] });
    }
  }
  return out;
}

/** A full-screen grid of the chat's pictures; tap one to see it big. */
export function openGallery(conv) {
  if (!conv || document.querySelector('.pic-gallery')) return;
  const pics = chatPictures(conv);
  const box = el('div', 'pic-gallery');
  box.setAttribute('role', 'dialog');
  const head = el('div', 'pic-gallery-head');
  head.append(el('b', null, `🖼 Pictures in this chat (${pics.length})`));
  const all = el('button', 'ghost-btn small', '🔍 All chats'); // find one by its words, in every chat (decision 619)
  all.onclick = () => (box.remove(), hooks.openPictureHistory?.());
  head.append(all);
  const x = el('button', 'icon-btn pic-gallery-close', '✕');
  x.setAttribute('aria-label', 'Close');
  x.onclick = () => box.remove();
  head.append(x);
  box.append(head);
  if (!pics.length) box.append(el('p', 'hint pad', 'No pictures drawn in this chat yet. Pictures in replies (Settings › Roleplay) are drawn with a tap, or by themselves.'));
  const grid = el('div', 'pic-gallery-grid');
  for (const p of pics) {
    const f = el('figure', 'pic-gallery-item ' + p.kind);
    const img = el('img');
    img.loading = 'lazy';
    setPicImg(img, p.url);
    img.alt = p.caption || 'Picture';
    img.onclick = async () => openImageViewer(await picDataUrl(p.url), p.caption || 'Picture');
    f.append(img, el('figcaption', null, `${p.kind === 'scene' ? '🏞' : p.kind === 'photo' ? '📷' : '🖼'} ${p.caption || ''}`));
    grid.append(f);
  }
  box.append(grid);
  document.body.append(box);
}
hooks.openGallery = openGallery;
