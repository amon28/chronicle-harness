// An illustrated page of a chat (decision 416): the chat to read in any browser, with the pictures drawn in it in
// place. One self-contained .html file – the pictures are inside it; a picture from the web stays a link, so opening
// the file loads nothing from anywhere. Pure.
import { withPicSlots } from './rppics.js';
import { stripStage } from './stages.js';
import { voiceAsText } from './voicetag.js';
import { wordsOf } from './notices.js';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const SAFE_IMG = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/** One message's text as HTML: paragraphs, *actions*, **bold**, its pictures (drawn ones in place). */
export function messageHtml(content, pics = {}) {
  const nonce = 'Q';
  const { text, tags } = withPicSlots(voiceAsText(stripStage(content).replace(/<choices>[\s\S]*?<\/choices>/gi, '').trim()), nonce);
  let h = esc(text)
    .replace(/!\[([^\]\n]*)\]\((https?:\/\/[^)\s]+)\)/g, (_m, alt, url) => `<a href="${url}" rel="noreferrer">🖼 ${alt || 'a picture on the web'}</a>`)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  const slot = new RegExp(`&lt;div class=&quot;rp-pic&quot; data-pic=&quot;${nonce}-(\\d+)&quot;&gt;&lt;/div&gt;`, 'g');
  h = h.replace(slot, (_m, i) => {
    const t = tags[Number(i)];
    const got = t && pics?.[t.key];
    const icon = t?.scene ? '🏞' : t?.photo ? '📷' : '🖼';
    const cap = esc(t?.caption || '');
    if (got?.url && SAFE_IMG.test(got.url)) return `\n\n<figure class="${t.scene ? 'scene' : t.photo ? 'photo' : 'pic'}"><img src="${got.url}" alt="${cap}">${cap ? `<figcaption>${icon} ${cap}</figcaption>` : ''}</figure>\n\n`;
    return t ? `\n\n<p class="nopic">${icon} ${cap || 'A picture'} <span>(not drawn)</span></p>\n\n` : '';
  });
  return h
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (p.startsWith('<figure') || p.startsWith('<p class="nopic"') ? p : `<p>${p.replace(/\n/g, '<br>')}</p>`))
    .join('\n');
}

/** The whole page. nameOf(m) → who wrote an assistant message. → HTML text */
export function chatHtml(conv, { title = 'Chat', user = 'User', nameOf = () => 'Assistant', at = Date.now() } = {}) {
  const rows = [];
  let n = 0;
  for (const m of conv?.messages || []) {
    if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !wordsOf(m).trim()) continue;
    const who = m.role === 'user' ? user : nameOf(m);
    n += Object.values(m.pics || {}).filter((p) => p?.url).length;
    rows.push(`<article class="${m.role}"><h2>${esc(who)}</h2>\n${messageHtml(wordsOf(m), m.role === 'assistant' ? m.pics : {})}</article>`);
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
:root { color-scheme: light dark; --bg: #faf8f5; --fg: #222; --dim: #777; --card: #fff; --user: #eef3ff; --line: #e4e0da; }
@media (prefers-color-scheme: dark) { :root { --bg: #16161a; --fg: #e8e6e3; --dim: #999; --card: #1f1f25; --user: #1c2435; --line: #2c2c34; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 17px/1.6 Georgia, 'Times New Roman', serif; }
main { max-width: 720px; margin: 0 auto; padding: 24px 16px 64px; }
header h1 { margin: 0 0 4px; font-size: 1.7em; } header p { margin: 0 0 24px; color: var(--dim); font-size: .9em; }
article { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 12px 16px; margin: 12px 0; }
article.user { background: var(--user); }
article h2 { margin: 0 0 4px; font: 600 .8em/1.4 system-ui, sans-serif; color: var(--dim); text-transform: uppercase; letter-spacing: .04em; }
article p { margin: .5em 0; } em { color: var(--dim); }
figure { margin: 12px 0; } figure img { display: block; max-width: 100%; max-height: 80vh; border-radius: 10px; margin: 0 auto; }
figure.photo { max-width: 320px; background: #fafafa; color: #333; padding: 8px 8px 4px; border-radius: 6px; box-shadow: 0 3px 12px rgba(0,0,0,.25); }
figcaption { text-align: center; font-size: .85em; color: var(--dim); margin-top: 4px; } figure.photo figcaption { color: #444; }
.nopic { color: var(--dim); font-style: italic; } .nopic span { font-size: .85em; }
a { color: inherit; }
</style></head><body><main>
<header><h1>${esc(title)}</h1><p>${rows.length} messages · ${n} picture${n === 1 ? '' : 's'} · ${esc(new Date(at).toLocaleDateString())}</p></header>
${rows.join('\n')}
</main></body></html>
`;
}
