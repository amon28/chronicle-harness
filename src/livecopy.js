/**
 * The next start: does the reply that was saved on its own while it was written (decisions 258, 666) belong into the
 * chat as it was saved, and where? Pure logic; chatlist.js calls it when a chat's messages are read.
 */
import { olderVersions, versionsBefore } from './versions.js';

const resumes = (m) => m.resumed || 0;

/**
 * live: { index, msg, versions }. Puts the reply into `messages`, marked as still being written, and says how:
 * 'back' (its place was empty, or held what had been written before), 'retried' (over the version it was to replace,
 * which stays as an older one, with the messages that followed it), or '' – the chat was saved after it, and is the
 * newer one.
 */
export function putLiveBack(messages, live) {
  const { index, msg, versions } = live || {};
  if (!msg || !(index >= 0) || index > messages.length) return '';
  const was = messages[index];
  const put = (more) => messages.splice(index, Infinity, { ...msg, ...more, streaming: true });
  // ↻ Retry: the chat still holds the reply from before it, one version short. Later messages belong to that one
  if (was?.role === 'assistant' && versions === (was.alts?.length || 1) + 1 && !(msg.at <= was.at)) {
    const tail = messages.slice(index + 1);
    put(olderVersions(versionsBefore(was, tail)));
    return 'retried';
  }
  // decision 501: else only as the chat's last message – a later one was saved after this copy (a second turn Claude Code
  // took by itself while the first was open), and cutting the chat after this one took it out
  if (index < messages.length - 1) return '';
  if (was) {
    const same = was.at === msg.at;
    // ▶ Resume: the chat still holds the same reply, as it was cut off
    const resumed = same && resumes(msg) > resumes(was);
    const older = msg.at < was.at || (same && resumes(msg) < resumes(was));
    if (!resumed && (!was.streaming || older)) return '';
  }
  put(was?.alts && !msg.alts ? { alts: was.alts, altIndex: was.altIndex } : {});
  return 'back';
}
