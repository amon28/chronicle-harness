// Several sounds as one (decision 665): one after the other, or under the others, as on the tracks of a sound program. Where
// each stands is worked out here; the page's own sound engine then adds them up.
const RATE = 44100;
/** The longest mix, seconds: unpacked it is 20 MB for each minute. */
export const MIX_MAX = 1800;

/**
 * list: [{ seconds: its length, place: 'after' | 'with' | 'under', gap, volume, loop }]
 * after: once the last 'after' one has ended, plus gap (below 0: into it); with: when that one begins, plus gap; under: from
 * the start to the end of everything, again and again when it is short.
 * → { seconds, at: [{ start, stop }] in the list's order }
 */
export function layout(list) {
  let end = 0;
  let begun = 0;
  const at = list.map((x) => {
    if (x.place === 'under') return null;
    const start = Math.max(0, (x.place === 'with' ? begun : end) + (Number(x.gap) || 0));
    if (x.place !== 'with') [begun, end] = [start, start + x.seconds];
    return { start, stop: start + x.seconds };
  });
  const over = at.filter(Boolean);
  const seconds = Math.min(MIX_MAX, over.length ? Math.max(...over.map((x) => x.stop)) : Math.max(0, ...list.map((x) => x.seconds)));
  return { seconds, at: at.map((x) => x || { start: 0, stop: seconds }) };
}
/** Two channels as the bytes of a WAV; louder than a file can hold: all of it quieter by the same amount. */
export function wavOfMix(chans, rate = RATE) {
  let peak = 1;
  for (const c of chans) for (const v of c) if (Math.abs(v) > peak) peak = Math.abs(v);
  const n = chans[0].length;
  const pcm = new Int16Array(n * chans.length);
  chans.forEach((c, k) => {
    for (let i = 0; i < n; i++) pcm[i * chans.length + k] = Math.round((c[i] / peak) * 32767);
  });
  const b = new Uint8Array(44 + pcm.byteLength);
  const v = new DataView(b.buffer);
  const put = (at, s) => [...s].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
  put(0, 'RIFF');
  v.setUint32(4, 36 + pcm.byteLength, true);
  put(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, chans.length, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2 * chans.length, true);
  v.setUint16(32, 2 * chans.length, true);
  v.setUint16(34, 16, true);
  put(36, 'data');
  v.setUint32(40, pcm.byteLength, true);
  b.set(new Uint8Array(pcm.buffer), 44);
  return b;
}
const Ctx = () => globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
export const unpack = (bytes) => new (Ctx())(1, 1, RATE).decodeAudioData(bytes.slice().buffer);
/** list as for layout(), each with sound: an AudioBuffer. fade: seconds in and out of what lies under the rest. → { wav, mono, seconds } */
export async function mixed(list, { fade = 1.5 } = {}) {
  const { seconds, at } = layout(list);
  if (!seconds) throw new Error('nothing to put together');
  const ctx = new (Ctx())(2, Math.ceil(seconds * RATE), RATE);
  list.forEach((x, i) => {
    const s = ctx.createBufferSource();
    s.buffer = x.sound;
    const g = ctx.createGain();
    const v = x.volume ?? 1;
    g.gain.value = v;
    if (x.place === 'under') {
      s.loop = x.seconds < seconds;
      const f = Math.min(fade, seconds / 3);
      g.gain.setValueAtTime(0, 0);
      g.gain.linearRampToValueAtTime(v, f);
      g.gain.setValueAtTime(v, seconds - f);
      g.gain.linearRampToValueAtTime(0, seconds);
    }
    s.connect(g).connect(ctx.destination);
    s.start(at[i].start);
    s.stop(at[i].stop);
  });
  const out = await ctx.startRendering();
  const chans = [out.getChannelData(0), out.getChannelData(1)];
  return { wav: wavOfMix(chans, RATE), mono: chans[0], seconds };
}
