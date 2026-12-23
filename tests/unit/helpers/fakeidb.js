// A small in-memory IndexedDB: enough for src/store.js (string and [id, path] keys, in order; one transaction after
// another). Import it before the module that opens the database. ctl.delay: ms a write takes (a slow phone).
const cmp = (a, b) => {
  const A = Array.isArray(a);
  const B = Array.isArray(b);
  if (A !== B) return A ? 1 : -1;
  if (!A) return a < b ? -1 : a > b ? 1 : 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (cmp(a[i], b[i])) return cmp(a[i], b[i]);
  return a.length - b.length;
};
export const ctl = { delay: 0 };
const isRange = (r) => !!r && typeof r === 'object' && 'lo' in r;
const inside = (k, r) => (r == null ? true : isRange(r) ? cmp(k, r.lo) >= 0 && cmp(k, r.hi) <= 0 : cmp(k, r) === 0);
class Store {
  constructor(tx, s) {
    Object.assign(this, { tx, s });
  }
  run(fn) {
    const r = {};
    this.tx.todo.push(() => {
      r.result = fn();
      r.onsuccess?.();
    });
    return r;
  }
  put(value, k) {
    const v = structuredClone(value); // copied at once, as the real one does
    return this.run(() => {
      const key = this.s.keyPath ? v[this.s.keyPath] : k;
      this.s.rows = [...this.s.rows.filter((x) => cmp(x[0], key)), [key, v]].sort((a, b) => cmp(a[0], b[0]));
      return key;
    });
  }
  get(k) {
    return this.run(() => structuredClone(this.s.rows.find((x) => inside(x[0], k))?.[1]));
  }
  getAll(r) {
    return this.run(() => this.s.rows.filter((x) => inside(x[0], r)).map((x) => structuredClone(x[1])));
  }
  getAllKeys(r) {
    return this.run(() => this.s.rows.filter((x) => inside(x[0], r)).map((x) => x[0]));
  }
  delete(r) {
    return this.run(() => void (this.s.rows = this.s.rows.filter((x) => !inside(x[0], r))));
  }
  clear() {
    return this.run(() => void (this.s.rows = []));
  }
}
let last = Promise.resolve();
const open = (stores) => ({
  objectStoreNames: { contains: (n) => !!stores[n] },
  createObjectStore: (n, o) => (stores[n] = { rows: [], keyPath: o?.keyPath }),
  close() {},
  transaction(_names, mode) {
    const tx = { todo: [], objectStore: (n) => new Store(tx, stores[n]) };
    last = last.then(async () => {
      await new Promise((r) => setTimeout(r, mode === 'readwrite' ? ctl.delay : 0));
      while (tx.todo.length) tx.todo.shift()();
      tx.oncomplete?.();
    });
    return tx;
  },
});
const databases = {};
globalThis.IDBKeyRange = { bound: (lo, hi) => ({ lo, hi }) };
globalThis.indexedDB = {
  open(name) {
    const r = {};
    setTimeout(() => {
      const isNew = !databases[name];
      r.result = open((databases[name] ||= {}));
      if (isNew) r.onupgradeneeded?.();
      r.onsuccess?.();
    });
    return r;
  },
};
