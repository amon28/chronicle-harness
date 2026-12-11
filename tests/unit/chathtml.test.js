import { describe, expect, it } from 'vitest';
import { chatHtml, messageHtml } from '../../src/chathtml.js';
import { picTags } from '../../src/rppics.js';

// decision 416: an illustrated page of a chat
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
describe('messageHtml', () => {
  const text = '*She looks up.*\n\n![By the fire](imagine: Mira by a campfire)\n\n"Sit." ![web](https://example.com/w.png)\n\n![photo: me](imagine: Mira waving)<choices>Sit\nLeave</choices>';
  const [fire, photo] = picTags(text);
  it('actions, a drawn picture in place, one not drawn, a web picture as a link, choices left out', () => {
    const h = messageHtml(text, { [fire.key]: { url: PNG } });
    expect(h).toBe(
      '<p><em>She looks up.</em></p>\n' +
        `<figure class="pic"><img src="${PNG}" alt="By the fire"><figcaption>🖼 By the fire</figcaption></figure>\n` +
        '<p>&quot;Sit.&quot; <a href="https://example.com/w.png" rel="noreferrer">🖼 web</a></p>\n' +
        '<p class="nopic">📷 me <span>(not drawn)</span></p>',
    );
    expect(photo.photo).toBe(true);
  });
  it('the text is escaped, and only a real picture is put in', () => {
    expect(messageHtml('<script>x</script> **bold**\nline')).toBe('<p>&lt;script&gt;x&lt;/script&gt; <strong>bold</strong><br>line</p>');
    expect(messageHtml('![a](imagine: b)', { [picTags('![a](imagine: b)')[0].key]: { url: 'javascript:alert(1)' } })).toContain('class="nopic"');
    expect(messageHtml('![x](javascript:alert(1))')).not.toContain('href');
  });
});

describe('chatHtml', () => {
  it('a page with the title, who wrote each message, the count of pictures, and nothing loaded from outside', () => {
    const conv = { messages: [{ role: 'user', content: 'Hi <b>' }, { role: 'assistant', content: '![a](imagine: b)', pics: { [picTags('![a](imagine: b)')[0].key]: { url: PNG } } }, { role: 'system', content: 'hidden' }, { role: 'assistant', content: '' }] };
    const h = chatHtml(conv, { title: 'Tea & <cakes>', user: 'Alex', nameOf: () => 'Mira', at: 0 });
    expect(h).toContain('<title>Tea &amp; &lt;cakes&gt;</title>');
    expect(h).toContain('2 messages · 1 picture ·');
    expect(h).toContain('<h2>Alex</h2>\n<p>Hi &lt;b&gt;</p>');
    expect(h).toContain('<h2>Mira</h2>');
    expect(h).not.toContain('hidden');
    expect(h).toContain("default-src 'none'; img-src data:");
  });
});
