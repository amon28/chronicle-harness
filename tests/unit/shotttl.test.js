import { describe, expect, it } from 'vitest';
import { expireCallImages, expiredShots, shotTtl, ttlWords } from '../../src/shotttl.js';
import { shotNote } from '../../src/tools.js';

const H = 3600 * 1000;
const NOW = 1_800_000_000_000;

describe('agent screenshots are temporary (decision 518)', () => {
  it('only screenshots in output/screenshots/ past their time', () => {
    const files = {
      'output/screenshots/browser-c1-1.jpg': { mtime: NOW - 25 * H },
      'output/screenshots/browser-c1-2.jpg': { mtime: NOW - 2 * H },
      'output/screenshots/preview-index.html-mobile.jpg': { mtime: NOW - 30 * H },
      'output/kept.jpg': { mtime: NOW - 100 * H }, // moved out: kept
      'images/image-1.png': { mtime: NOW - 100 * H },
    };
    expect(expiredShots(files, shotTtl(24), NOW).sort()).toEqual(['output/screenshots/browser-c1-1.jpg', 'output/screenshots/preview-index.html-mobile.jpg']);
    expect(expiredShots(files, shotTtl(0), NOW)).toEqual([]); // "keep them"
    expect(expiredShots([{ path: 'output/screenshots/a.jpg', mtime: NOW - 2 * H }], shotTtl(1), NOW)).toEqual(['output/screenshots/a.jpg']);
  });
  it('the pictures inside old messages go, with how many there were; not in a reply being written', () => {
    const old = { role: 'assistant', at: NOW - 30 * H, rounds: [{ calls: [{ name: 'browser', images: [{ url: 'data:image/jpeg;base64,AAAA', path: 'x' }] }, { name: 'shell' }] }] };
    const recent = { role: 'assistant', at: NOW - H, rounds: [{ calls: [{ name: 'browser', images: [{ url: 'data:x' }] }] }] };
    const writing = { role: 'assistant', at: NOW - 30 * H, streaming: true, rounds: [{ calls: [{ name: 'browser', images: [{ url: 'data:x' }] }] }] };
    const swiped = { role: 'assistant', at: NOW - 30 * H, rounds: [], alts: [{ rounds: [{ calls: [{ images: [{ url: 'data:a' }, { url: 'data:b' }] }] }] }] };
    expect(expireCallImages([old, recent, writing, swiped], shotTtl(24), NOW)).toBe(3);
    expect(old.rounds[0].calls[0].images).toBeUndefined();
    expect(old.rounds[0].calls[0].imagesGone).toBe(1);
    expect(recent.rounds[0].calls[0].images).toHaveLength(1);
    expect(writing.rounds[0].calls[0].images).toHaveLength(1);
    expect(swiped.alts[0].rounds[0].calls[0].imagesGone).toBe(2);
    expect(expireCallImages([recent], shotTtl(0), NOW)).toBe(0);
  });
  it('a result that saved a screenshot tells the agent it is temporary', () => {
    const r = shotNote({ ok: true, result: 'Screenshot of https://a.com. Saved as /workspace/output/screenshots/browser-c1-3.jpg' }, 24);
    expect(r.result).toMatch(/temporary: deleted 1 day after/);
    expect(r.result).toMatch(/move it out of that folder/);
    expect(shotNote({ ok: true, result: 'no picture' }, 24).result).toBe('no picture');
    expect(shotNote({ ok: true, result: 'Saved as /workspace/output/screenshots/a.jpg' }, 0).result).not.toMatch(/temporary/);
    expect(ttlWords(6)).toBe('6 hours');
    expect(ttlWords(168)).toBe('7 days');
    expect(ttlWords(1)).toBe('1 hour');
  });
});
