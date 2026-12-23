// What runs first in the pages of others – stages, mods, run_script (decision 605). Their Content-Security-Policy
// forbids every address, but it does not cover WebRTC: a "TURN server" with the chat's text as its user name was asked
// like any other. So the page loses WebRTC before its own code runs, and frames too: a frame inside would have a fresh
// one (srcdoc is not an address, so frame-src does not stop it).
// What it uses later it takes now: the page may change the built-ins, not what is held here.
export const JAIL = `(() => {
  const gone = (o, k) => { try { Object.defineProperty(o, k, { value: undefined, configurable: false, writable: false }); } catch (e) { /* not here */ } };
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) gone(globalThis, k);
  if (typeof MutationObserver === 'undefined') return;
  const call = Reflect.apply, Watch = MutationObserver, { observe } = MutationObserver.prototype, { remove, attachShadow } = Element.prototype;
  const FRAMES = 'iframe,frame,object,embed,fencedframe,portal';
  // a frame put into the page is taken out again in the same moment, before its document has loaded
  const watch = (root, find) => {
    const clear = () => { for (let f; (f = call(find, root, [FRAMES])); ) call(remove, f, []); };
    call(observe, new Watch(clear), [root, { childList: true, subtree: true }]);
    clear();
  };
  watch(document, Document.prototype.querySelector);
  // …also inside a shadow root, which the document's watcher does not see into; those made from HTML text cannot be made
  const find = DocumentFragment.prototype.querySelector;
  Element.prototype.attachShadow = function (init) { const r = call(attachShadow, this, [init]); watch(r, find); return r; };
  for (const c of [Document, Element, ShadowRoot]) for (const o of [c, c.prototype]) for (const k of Object.getOwnPropertyNames(o)) if (/unsafe/i.test(k)) gone(o, k);
  const put = Element.prototype.insertAdjacentHTML;
  Document.prototype.write = Document.prototype.writeln = function (...a) { const s = document.currentScript; if (s) call(put, s, ['beforebegin', a.join('')]); };
})();`;
/** A page's HTML without shadow roots of its own (<template shadowrootmode>): JAIL could not see into a closed one. */
export const noShadowHtml = (html) => String(html).replace(/shadowroot(?=mode)/gi, 'data-');
