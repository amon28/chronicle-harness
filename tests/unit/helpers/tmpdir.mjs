import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
/** All folders the tests make lie in one of their own, which goes with the run: they were left behind, over 10 MB each time. */
export default function setup() {
  const was = process.env.TMPDIR;
  const dir = mkdtempSync(join(tmpdir(), 'chronicle-unit-'));
  process.env.TMPDIR = dir;
  return () => {
    if (was === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = was;
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  };
}
