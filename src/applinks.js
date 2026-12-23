// The chronicle:// links Android opens the app with: a Tasker prompt, a widget, a home-screen shortcut, a notification.

/**
 * Hands each link to `handle` once, when the app is ready (the chats loaded, its own new chat made): before that, a
 * reply notification found no chat and a persona shortcut's chat was replaced by the boot's.
 *
 * Only the "appUrlOpen" event is listened to: Capacitor keeps the link that STARTED the app and gives it to the first
 * listener, so asking App.getLaunchUrl as well handled that link twice – two chats and two paid replies for one
 * Tasker prompt – and again whenever the page was loaded anew (decision 606).
 */
export function listenForLinks(App, handle, isReady = () => !!document.body.dataset.ready) {
  const whenReady = (fn, n = 0) => (isReady() || n > 300 ? fn() : setTimeout(() => whenReady(fn, n + 1), 100));
  return App.addListener('appUrlOpen', (e) => whenReady(() => handle(e.url)));
}
