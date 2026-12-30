// Share to Chronicle: what other apps share (a link, text, pictures, files) → pick what to do with it.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { filesFromBase64 } from '../clip.js';
import { skippedNote } from '../sharenote.js';
import { newChat, openSheet } from './chatlist.js';
import { $, el, hooks, state, toast } from './core.js';
import { attachFiles } from './composer.js';
import { openTalk, updateToolsChip } from './extras.js';
import { waitsFor } from './sides.js';
import { withShared } from '../talk.js';

const isUrl = (t) => /^https?:\/\/\S+$/i.test(String(t || '').trim());
let shared = null;

function actionsFor(s) {
  const url = isUrl(s.text) ? s.text.trim() : '';
  const hasImg = s.files.some((f) => f.type.startsWith('image/'));
  const acts = [];
  if (url) {
    acts.push(['📖 Read it and summarize', `Read this page and summarize it for me: ${url}`, true, true]);
    acts.push(['📸 See how it looks (phone + desktop)', `Take screenshots of ${url} on a phone and a desktop and describe its layout and design.`, true, true]);
  } else if (s.text) {
    acts.push(['📝 Summarize', 'Summarize this:', true, false]);
    acts.push(['🌍 Translate to English', 'Translate this to English:', true, false]);
    acts.push(['💡 Explain it simply', 'Explain this simply:', true, false]);
  } else if (hasImg) {
    acts.push(['👁 Describe it', 'Describe this picture in detail.', true, false]);
    acts.push(['🔤 Read the text in it', 'Transcribe all the text in this picture.', true, false]);
  } else if (s.files.length) {
    acts.push(['📝 Summarize it', 'Summarize this file:', true, true]);
  }
  acts.push(['💬 Just open it in a chat', '', false, !!url]);
  return acts;
}

function show(s) {
  shared = s;
  const p = $('#share-preview');
  p.innerHTML = '';
  if (s.subject && s.subject !== s.text) p.append(el('div', null, s.subject));
  if (s.text) p.append(el('div', null, s.text.slice(0, 600) + (s.text.length > 600 ? '…' : '')));
  for (const f of s.files) p.append(el('div', 'share-file', `📎 ${f.name} · ${Math.max(1, Math.round(f.size / 1024))} KB`));
  if (s.skipped) p.append(el('div', 'share-file', `⚠️ ${s.skipped}`));
  const box = $('#share-actions');
  box.innerHTML = '';
  for (const [label, prompt, send, tools] of actionsFor(s)) {
    const b = el('button', 'menu-item', label);
    b.onclick = () => run(prompt, send, tools);
    box.append(b);
  }
  $('#share-here').checked = false;
  openSheet('#share-sheet', true);
}

async function run(prompt, send, tools) {
  const s = shared;
  const here = $('#share-here').checked;
  openSheet('#share-sheet', false);
  if (!here || !state.current) {
    newChat({ side: 'chat' });
  }
  if (tools) {
    state.current.tools = true; // reading a page / taking screenshots needs the agent tools
    updateToolsChip();
  }
  if (!here) hooks.putAside?.(); // what you had typed for a new chat of your own is not written over
  const input = $('#input');
  const body = [prompt, s.text].filter(Boolean).join(prompt && s.text && !isUrl(s.text) ? '\n\n' : ' ').trim();
  // into the open chat: what you had typed there stays, and is not sent along by itself (decision 650)
  const draft = here && input.value.trim() ? input.value : '';
  const words = prompt && isUrl(s.text) && prompt.includes(s.text) ? prompt : body;
  input.value = draft ? withShared(draft, words) : words;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const conv = state.current;
  if (s.files.length) await attachFiles(s.files);
  if (state.current !== conv && state.current !== waitsFor(conv)) return; // you went to another chat meanwhile: what is typed there is not to be sent (decision 750)
  if (send && !draft && input.value.trim()) $('#send-btn').click();
  else input.focus();
}

/** Shared straight to a character (decision 610): into the box of their chat, for you to send. */
async function shareTo(pid, s) {
  // the share may be what started the app: the chats first
  for (let n = 0; !document.body.dataset.ready && n < 300; n++) await new Promise((r) => setTimeout(r, 100));
  if (!(await openTalk(pid))) return false;
  const input = $('#input');
  input.value = withShared(input.value, s.text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  if (s.files.length) await attachFiles(s.files);
  if (s.skipped) toast(s.skipped, 6000);
  input.focus();
  return true;
}

export async function handleShare(payload) {
  // a recording or a video (decision 421): its address only – it goes to 🎙 Transcribe audio
  const media = (payload.files || []).filter((f) => f.uri && !f.base64);
  const sent = (payload.files || []).filter((f) => f.base64);
  // one at a time, and not together with pictures or files: the others are named, not dropped (decision 720)
  const left = (list) => list.map((f) => ({ name: f.name || 'A recording', why: 'share a recording or a video by itself' }));
  if (media.length && !sent.length && hooks.openTranscribe) {
    const rest = skippedNote([...(payload.skipped || []), ...left(media.slice(1))]);
    if (rest) toast(rest, 6000);
    return hooks.openTranscribe({ uri: media[0].uri, name: media[0].name, mime: media[0].mime });
  }
  const files = filesFromBase64(sent.map((f) => ({ mime: f.mime, base64: f.base64 }))).map((f, i) => {
    const name = sent[i].name || f.name;
    return new File([f], name, { type: f.type });
  });
  const skipped = skippedNote([...(payload.skipped || []), ...left(media)]);
  if (!payload.text && !files.length) return toast(skipped || 'Nothing to share', skipped ? 6000 : undefined);
  const s = { text: (payload.text || '').trim(), subject: payload.subject || '', files, skipped };
  if (payload.to && (await shareTo(payload.to, s))) return;
  show(s);
}
globalThis.__ocmOnShare = handleShare; // for tests

if (Capacitor.isNativePlatform()) {
  registerPlugin('ShareTarget').addListener('share', (e) => handleShare(e));
}
