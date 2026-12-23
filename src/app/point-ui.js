// The page preview's 🎯 Point (decision 615): tap an element, write what about it, and it waits as a chip in the
// message box – several, one after the other. The page's own side is src/pointpage.js.
import { $, hooks, state, toast } from './core.js';
import { renderAttachments } from './composer.js';
import { pointLabel, pointQuote, readPointed, readPointPic } from '../pointpage.js';

const frame = $('#html-frame');
const btn = $('#html-point');
const form = $('#point-form');
const input = $('#point-text');
let on = false;
let page = '';
let picked = null; // what the page said about the tapped element, and its picture when that has come

const tell = (what) => frame.contentWindow?.postMessage({ ocmPoint: what }, '*'); // '*': a sandboxed page has no address
function forget() {
  picked = null;
  form.hidden = true;
  input.value = '';
}
function setOn(v) {
  on = v;
  btn.setAttribute('aria-pressed', String(v));
  btn.classList.toggle('active', v);
  $('#point-hint').hidden = !v;
  forget();
  tell(v ? 'on' : 'off');
}
/** A page was opened in the preview. name: whose page, for the message. */
hooks.previewOpened = (name) => {
  page = name || '';
  setOn(false);
};
btn.onclick = () => setOn(!on);
$('#html-reload').addEventListener('click', () => setOn(false)); // the page starts anew and knows nothing of it
$('#point-up').onclick = () => tell('up');
$('#point-x').onclick = () => {
  forget();
  tell('clear');
};
window.addEventListener('message', (e) => {
  if (!on || e.source !== frame.contentWindow) return;
  const p = readPointed(e.data);
  if (p) {
    picked = p;
    $('#point-what').textContent = pointLabel(p);
    form.hidden = false;
    return;
  }
  const pic = readPointPic(e.data);
  if (pic && picked?.id === pic.id) picked.src = pic.src;
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!picked) return;
  state.pending.push(pointQuote(picked, input.value, page));
  renderAttachments();
  const n = state.pending.filter((a) => a.kind === 'quote').length;
  forget();
  tell('clear');
  input.blur();
  toast(n > 1 ? `${n} notes wait in the message box` : 'It waits in the message box – tap the next one, or close the preview', 3000);
});
