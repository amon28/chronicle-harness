// The phone's side of a file sent to a computer (FileSender.java + FolderPlugin.send…), played with node: the same steps, one
// piece in memory. For the tests of pcsend.js against the real scripts/pc-files.py.
import { createHash } from 'node:crypto';
import { existsSync, statSync, openSync, readSync, closeSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';

/** dir: the linked folder. o.onPiece(n, sender): before the n-th piece goes out; o.metered(): what the network is. */
export function phoneFolder(dir, o = {}) {
  const open = new Map();
  const log = { parts: [], most: 0, posts: 0, opened: 0, closed: 0, cancelled: 0 };
  const seen = (p) => {
    const st = statSync(p);
    return `${st.size} ${st.mtimeMs}`;
  };
  return {
    log,
    exists: async ({ path }) => (existsSync(join(dir, path)) ? { exists: true, isDir: statSync(join(dir, path)).isDirectory(), size: o.noSize ? 0 : statSync(join(dir, path)).size } : { exists: false, isDir: false, size: 0 }),
    read: async ({ path }) => ({ base64: readFileSync(join(dir, path)).toString('base64') }),
    sendNet: async () => ({ metered: !!o.metered?.() }),
    sendOpen: async ({ path }) => {
      const p = join(dir, path);
      if (!existsSync(p)) throw new Error(`no such file: ${path}`);
      const id = `s${++log.opened}`;
      open.set(id, { p, fd: openSync(p, 'r'), was: seen(p), size: statSync(p).size, read: 0, sum: createHash('sha256'), n: 0 });
      return { id, size: o.noSize ? -1 : statSync(p).size };
    },
    sendNext: async ({ id, most }) => {
      const s = open.get(id);
      if (!s) throw new Error('Stopped');
      s.piece = Buffer.alloc(Math.min(most, 8 << 20));
      const n = readSync(s.fd, s.piece, 0, s.piece.length, s.read);
      s.piece = s.piece.subarray(0, n);
      log.most = Math.max(log.most, n);
      s.read += n;
      s.sum.update(s.piece);
      if (s.read > s.size) throw new Error('the file was changed while it was read (it grew)');
      if (n) return { length: n, done: false, sha256: createHash('sha256').update(s.piece).digest('hex') };
      if (seen(s.p) !== s.was) throw new Error('the file was changed while it was read');
      return { length: 0, done: true, size: s.read, sha256: s.sum.digest('hex') };
    },
    sendTail: async ({ id, most }) => {
      if (o.noTail) return { data: '' };
      const s = open.get(id);
      const b = readFileSync(s.p); // (as ZipCheck.tail: from pieces.json on, the last file, or the list alone)
      const e = b.lastIndexOf('PK\x05\x06', undefined, 'latin1');
      if (e < 0) return { data: '' };
      const list = b.readUInt32LE(e + 16);
      const last = b.lastIndexOf('PK\x01\x02', undefined, 'latin1');
      const from = b.toString('latin1', last + 46, last + 57) === 'pieces.json' ? b.readUInt32LE(last + 42) : list;
      return { data: b.length - from > most ? '' : b.subarray(from).toString('base64') };
    },
    sendSkim: async ({ id, length }) => {
      const s = open.get(id);
      if (!s) throw new Error('Stopped');
      await o.onSkim?.(s, length);
      const b = Buffer.alloc(length);
      if (readSync(s.fd, b, 0, length, s.read) < length) throw new Error('the file was changed while it was read (it is shorter)');
      s.read += length;
      s.sum.update(b);
      log.skimmed = (log.skimmed || 0) + length;
      return { sha256: createHash('sha256').update(b).digest('hex') };
    },
    sendAgain: async ({ id, at, length }) => {
      const s = open.get(id);
      if (at + length > s.read) throw new Error('that part was not read yet');
      s.piece = Buffer.alloc(length);
      readSync(s.fd, s.piece, 0, length, at);
      return { length, sha256: createHash('sha256').update(s.piece).digest('hex') };
    },
    sendPart: async ({ id, from, length }) => ({ sha256: createHash('sha256').update(open.get(id).piece.subarray(from, from + length)).digest('hex') }),
    sendPost: async ({ id, url, headers, free, from = 0, length = 0 }) => {
      const s = open.get(id);
      if (!s) throw new Error('Stopped');
      if (free && o.metered?.()) throw Object.assign(new Error('only mobile data, or another network that is paid by use, is there'), { code: 'METERED' });
      log.posts++;
      s.n++;
      const how = (await o.onPiece?.(s.n, s)) || '';
      const part = length ? s.piece.subarray(from, from + length) : s.piece;
      log.parts.push(part.length);
      return new Promise((ok, no) => {
        const r = request(url, { method: 'POST', agent: false, headers: { ...headers, 'Content-Type': 'application/octet-stream', 'Content-Length': part.length } }, (a) => {
          let body = '';
          a.on('data', (d) => (body += d));
          a.on('end', () => (how === 'lose the answer' ? no(new Error('Connection reset')) : ok({ status: a.statusCode, headers: a.headers, body })));
        });
        s.req = r;
        r.on('error', no);
        if (how === 'cut') {
          r.write(part.subarray(0, part.length >> 1));
          return setTimeout(() => r.destroy(new Error('Software caused connection abort')), 50);
        }
        r.end(part);
      });
    },
    sendCancel: async ({ id }) => {
      log.cancelled++;
      open.get(id)?.req?.destroy(new Error('Socket closed'));
    },
    sendClose: async ({ id }) => {
      const s = open.get(id);
      if (!s) return;
      open.delete(id);
      log.closed++;
      s.req?.destroy(new Error('Socket closed'));
      closeSync(s.fd);
    },
  };
}
