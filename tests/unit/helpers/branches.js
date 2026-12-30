// What Edit, Retry and the swipes do to a chat's messages (send, regenerate, switchVersion and switchAlt in
// src/app/engine.js), without the screen: for tests of what is kept with a version. `ver` is src/versions.js – the bench
// research/bench/old-pictures passes the earlier one too.
export function branchSteps({ ALT_FIELDS, altSnapshot, keepShown, olderVersions }) {
  const userVersion = (m) => ({ content: m.content, images: m.images, at: Date.now(), tail: null });
  /** Your message i is sent again, and answered by `reply`. */
  const edit = (msgs, i, content, reply) => {
    const old = msgs[i];
    const versions = old.versions ? [...old.versions] : [userVersion(old)];
    versions[old.vIndex ?? 0] = { ...userVersion(old), tail: msgs.slice(i + 1) };
    const msg = { role: 'user', content, at: Date.now() };
    msg.versions = [...versions, userVersion(msg)];
    msg.vIndex = msg.versions.length - 1;
    msgs.splice(i, Infinity, msg, reply);
  };
  /** Reply i is written again: `reply`. */
  const retry = (msgs, i, reply) => {
    const last = msgs[i];
    const tail = msgs.slice(i + 1);
    const alts = last.alts ? [...last.alts] : [altSnapshot(last)];
    alts[last.altIndex ?? 0] = { ...altSnapshot(last), tail: tail.length ? tail : undefined };
    msgs.splice(i, Infinity, keepShown(Object.assign(reply, olderVersions(alts))));
  };
  /** Version j of message i on screen. */
  const show = (msgs, i, j) => {
    const m = msgs[i];
    if (m.versions) {
      m.versions[m.vIndex] = { ...userVersion(m), tail: msgs.slice(i + 1) };
      const v = m.versions[j];
      m.content = v.content;
      msgs.splice(i + 1, Infinity, ...(v.tail || []));
      m.versions[j] = { ...v, tail: null };
      m.vIndex = j;
      return;
    }
    const now = msgs.slice(i + 1);
    m.alts[m.altIndex] = { ...altSnapshot(m), tail: now.length ? now : undefined };
    const { tail, ...fields } = m.alts[j];
    m.alts[j] = fields;
    for (const k of ALT_FIELDS) if (!(k in fields) && !['at', 'personaId', 'model'].includes(k)) delete m[k];
    Object.assign(m, fields);
    m.altIndex = j;
    if (now.length || tail?.length) msgs.splice(i + 1, Infinity, ...(tail || []));
  };
  /** Every message you can bring on screen by swiping: `see` is called with each. */
  const visitAll = (msgs, see, i = 0) => {
    const m = msgs[i];
    if (!m) return;
    const n = (m.versions || m.alts || []).length;
    if (!n) {
      see(m);
      return visitAll(msgs, see, i + 1);
    }
    const was = m.versions ? m.vIndex : m.altIndex;
    for (let j = 0; j < n; j++) {
      if (j !== (m.versions ? m.vIndex : m.altIndex)) show(msgs, i, j);
      see(m);
      visitAll(msgs, see, i + 1);
    }
    show(msgs, i, was);
  };
  return { edit, retry, show, visitAll };
}
