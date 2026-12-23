// decision 336: Capacitor's PluginCall.getLong answers only for a number JSON kept as a Long, so a whole number that
// fits an int (Anima Turbo's seed, a size under 2 GB) read as missing – every plugin reads them with Args.whole
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '../../android/app/src/main/java/dev/chronicle/app');

describe('whole numbers from the app', () => {
  it('no plugin reads one with call.getLong', () => {
    const bad = readdirSync(dir)
      .filter((f) => f.endsWith('.java'))
      // a PluginCall's by name (a string), whatever it is called – a Cursor's getLong takes a column number,
      // and stored preferences (`sp`) keep a Long as one
      .filter((f) => /(?<!\bsp)\.getLong\(\s*"/.test(readFileSync(join(dir, f), 'utf8')));
    expect(bad).toEqual([]);
  });
  it('Anima Turbo takes its seed through Args.whole', () => {
    expect(readFileSync(join(dir, 'LocalDreamPlugin.java'), 'utf8')).toMatch(/final Long asked = Args\.whole\(call, "seed"\);/);
  });
});
