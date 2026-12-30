// Text made from text (a finished message drawn as HTML), kept to be shown again. The one used longest ago goes first, when
// there are too many or when they are too much together: 400 long answers were 20 MB that stayed until the app closed (710).
export function textCache({ most = 400, chars = 4e6 } = {}) {
  const m = new Map();
  let sum = 0;
  const drop = (k) => {
    sum -= k.length + m.get(k).length;
    m.delete(k);
  };
  return {
    get(k) {
      const v = m.get(k);
      if (v !== undefined) (m.delete(k), m.set(k, v)); // most recently used last
      return v;
    },
    set(k, v) {
      if (m.has(k)) drop(k);
      m.set(k, v);
      sum += k.length + v.length;
      while (m.size > 1 && (m.size > most || sum > chars)) drop(m.keys().next().value);
    },
    get size() {
      return m.size;
    },
    get chars() {
      return sum;
    },
  };
}
