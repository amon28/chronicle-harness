// The pages of others (stages, mod panels, mods, run_script) have no WebRTC, which their Content-Security-Policy does
// not cover, and no frame inside that would have a fresh one (decision 605).
import { describe, it, expect } from 'vitest';
import vm from 'node:vm';
import { JAIL } from '../../src/jail.js';
import { stageDocument } from '../../src/stages.js';
import { modDocument } from '../../src/mods.js';
import { scriptDocument } from '../../src/runscript.js';

/** Just enough of a page: a tree, querySelector for a list of tags, MutationObserver that is run by flush(). */
function page() {
  const sb = { Reflect, Object, String, Array };
  vm.createContext(sb);
  vm.runInContext(
    `const boxes = [];
    class Node { constructor() { this.kids = []; } append(...k) { for (const c of k) { c.up = this; this.kids.push(c); } }
      all() { return this.kids.flatMap((k) => [k, ...k.all()]); } find(sel) { const t = sel.split(','); return this.all().find((k) => t.includes(k.tag)) || null; } }
    class Element extends Node { constructor(tag) { super(); this.tag = tag; }
      remove() { this.up.kids.splice(this.up.kids.indexOf(this), 1); }
      attachShadow() { return (this.root = new ShadowRoot()); }
      insertAdjacentHTML(at, html) { this.wrote = (this.wrote || '') + html; }
      setHTMLUnsafe() {} }
    class DocumentFragment extends Node { querySelector(s) { return this.find(s); } }
    class ShadowRoot extends DocumentFragment { setHTMLUnsafe() {} }
    class Document extends Node { querySelector(s) { return this.find(s); } write() { throw new Error('the real one'); } static parseHTMLUnsafe() {} }
    class MutationObserver { constructor(f) { this.f = f; } observe(root, o) { this.o = o; boxes.push(this); } }
    class RTCPeerConnection {}
    var webkitRTCPeerConnection = RTCPeerConnection;
    globalThis.RTCPeerConnection = RTCPeerConnection;
    Object.assign(globalThis, { Node, Element, DocumentFragment, ShadowRoot, Document, MutationObserver, document: new Document() });
    globalThis.flush = () => boxes.forEach((b) => b.f());`,
    sb,
  );
  return { run: (js) => vm.runInContext(js, sb) };
}

describe('the pages of others', () => {
  it('lose WebRTC for good', () => {
    const p = page();
    p.run(JAIL);
    expect(p.run('[typeof globalThis.RTCPeerConnection, typeof globalThis.webkitRTCPeerConnection]').join()).toBe('undefined,undefined');
    expect(p.run('try { Object.defineProperty(globalThis, "webkitRTCPeerConnection", { value: 1 }); 1 } catch (e) { 0 }')).toBe(0);
  });
  it('keep no frame, in the page or in a shadow root, also when the page changed the built-ins', () => {
    const p = page();
    p.run(JAIL);
    p.run(`var div = new Element('div'), host = new Element('div'); document.append(div, host); div.append(new Element('iframe'), new Element('b'));
      var root = host.attachShadow({ mode: 'closed' }); root.append(new Element('iframe'));
      Element.prototype.remove = () => {}; Document.prototype.querySelector = () => null; DocumentFragment.prototype.querySelector = () => null; MutationObserver.prototype.observe = () => {};
      flush();`);
    expect(p.run('div.kids.map((k) => k.tag).join()')).toBe('b');
    expect(p.run('root.kids.length')).toBe(0);
  });
  it('cannot make a closed shadow root from HTML text', () => {
    const p = page();
    p.run(JAIL);
    expect(p.run('[typeof Element.prototype.setHTMLUnsafe, typeof ShadowRoot.prototype.setHTMLUnsafe, typeof Document.parseHTMLUnsafe]').join()).toBe('undefined,undefined,undefined');
    p.run(`document.currentScript = new Element('script'); document.write('<b>', 'x</b>');`);
    expect(p.run('document.currentScript.wrote')).toBe('<b>x</b>'); // document.write still writes where the script is
    expect(stageDocument('T', '<div><template shadowrootmode="closed"><iframe></iframe></template></div>')).not.toMatch(/shadowrootmode/i);
  });
  it('run it before anything of theirs', () => {
    const inner = stageDocument('T', '<b>page</b>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    expect(inner.indexOf(JAIL)).toBeGreaterThan(0);
    expect(inner.indexOf(JAIL)).toBeLessThan(inner.indexOf('window.stage ='));
    expect(stageDocument('T', '<b>page</b>', {}, 'PANELAPI').replace(/&quot;/g, '"').replace(/&amp;/g, '&')).toContain(JAIL + 'PANELAPI'); // a mod's panel
    for (const d of [modDocument('T', { id: 'x', name: 'X', version: '1', permissions: [] }, 'MINE()'), scriptDocument('T', 'MINE()')]) {
      expect(d.indexOf(JAIL)).toBeGreaterThan(0);
      expect(d.indexOf(JAIL)).toBeLessThan(d.indexOf('MINE()'));
    }
  });
});
