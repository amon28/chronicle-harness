// A new Claude Code chat's session starts a claude program (300-400 MB) in the phone's Linux, and the first message waited
// for all of it. Here one session is opened while that message is typed, and kept beside the chat until it is sent: the
// message takes it when it would have opened the very same one, else it is closed. Pure: acp-ui.js opens and closes.
import { IDLE_MS } from './ccidle.js';

/** Less free memory than this and nothing is opened early: the process is 300-400 MB, and Android closes apps before the last GB. */
export const EARLY_FREE = 1.5 * 1024 ** 3;
/** memory: what the phone says of itself ({ availBytes, low }), or nothing when it cannot be asked. */
export const enoughFree = (memory) => !memory?.low && !(memory?.availBytes < EARLY_FREE);

/**
 * The one session opened early.
 * open(one) → its id; sets one.client and one.key (all that session/new is told) right before it asks for the session,
 * and gives up when one.gone. wanted(conv): this chat's next message would start a new session now.
 */
export class EarlySession {
  constructor({ open, wanted, ms = () => IDLE_MS, now = Date.now }) {
    Object.assign(this, { open, wanted, ms, now, one: null, closing: null, timer: 0 });
    this.tried = new WeakSet(); // chats where it failed: not tried again with each key
  }
  /** A key was typed in this chat's message box. */
  typed(conv) {
    if (this.one && (this.one.conv !== conv || this.one.client?.closed || !this.wanted(conv))) this.drop();
    if (this.one) return void (this.one.at = this.now()); // still being written: not unused
    if (this.tried.has(conv) || !this.wanted(conv)) return;
    const one = (this.one = { conv, at: this.now(), promptAt: this.now(), client: null, key: '', gone: false });
    // the one before is closed first: never two of them
    one.opening = Promise.resolve(this.closing).then(() => this.open(one));
    one.opening.catch(() => {
      // quiet: the message opens its own and says what is wrong
      if (!one.gone && !one.client?.closed) this.tried.add(conv);
      if (this.one === one) this.clear();
    });
    this.watch();
  }
  /** Unused for a while, or the chat was left or moved to another model: let go. */
  watch() {
    clearTimeout(this.timer);
    const left = this.one.at + this.ms() - this.now();
    if (left <= 0 || !this.wanted(this.one.conv)) return void this.drop();
    this.timer = setTimeout(() => this.watch(), Math.min(left, 5000));
  }
  clear() {
    clearTimeout(this.timer);
    this.one = null;
  }
  /** The chat's message is on its way: the session is that send's now, to use or to let go. */
  take(conv) {
    const one = this.one?.conv === conv ? this.one : null;
    if (one) this.clear();
    return one;
  }
  /** Is it the session this message would open? (asked for already – one still being got ready is not waited for) */
  static fits(one, client, key) {
    return !!one && !one.gone && !!one.key && one.key === key && one.client === client && !client.closed;
  }
  /** Close it; one still opening is closed when it is there. → when it is closed */
  drop(one = this.one) {
    if (!one) return this.closing || Promise.resolve();
    one.gone = true;
    if (this.one === one) this.clear();
    const done = one.opening.then((sid) => (one.client.closed ? null : one.client.closeSession(sid))).catch(() => {});
    this.closing = done;
    done.then(() => this.closing === done && (this.closing = null));
    return done;
  }
}
