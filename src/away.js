/**
 * Is the app in the background? (decision 579) While a reply runs, Android's side keeps the page "visible" so its
 * timers and tool calls go on; document.hidden would then say the app is in front, and "reply finished" would not be
 * notified. MainActivity says where the app really is (window.__ocmAway), and document.hidden, visibilityState and
 * visibilitychange – what the app's code uses – follow both.
 */
export function followAway(doc = document, win = window) {
  const real = Object.getOwnPropertyDescriptor(doc, 'hidden') || Object.getOwnPropertyDescriptor(win.Document.prototype, 'hidden');
  const realHidden = () => !!real?.get?.call(doc);
  let away = false;
  const hidden = () => away || realHidden();
  Object.defineProperty(doc, 'hidden', { configurable: true, get: hidden });
  Object.defineProperty(doc, 'visibilityState', { configurable: true, get: () => (hidden() ? 'hidden' : 'visible') });
  let told = doc.hidden;
  // one event for each real change: the browser's own comes too when no reply runs
  doc.addEventListener('visibilitychange', (e) => (doc.hidden === told && e.isTrusted ? e.stopImmediatePropagation() : void (told = doc.hidden)), true);
  win.__ocmAway = (v) => {
    away = !!v;
    if (doc.hidden !== told) doc.dispatchEvent(new win.Event('visibilitychange', { bubbles: true }));
  };
}
if (typeof document !== 'undefined' && typeof Document !== 'undefined') followAway();
