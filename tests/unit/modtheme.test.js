import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../src/modexamples.js';
import { contrast, themeCss, themeGradient, themeRefused, themeSaid } from '../../src/modtheme.js';

const back = (background, more = {}) => ({ dark: { background, ...more } });
describe('a gradient in a mod theme (decision 639)', () => {
  it('colours that can be read on are used exactly', () => {
    const t = back({ colors: ['#3a1236', '#0c2140'], angle: 90 });
    expect(themeCss(t)).toContain('--app-back:linear-gradient(90deg,#3a1236,#0c2140)');
    expect(themeCss(t)).not.toContain('data-theme="light"');
    expect(themeSaid(t)).toEqual(['Colours of the whole app, in the dark look only', 'Gradient behind the chat in the dark look: #3a1236 → #0c2140, 90°, exactly the colours asked for']);
    expect(themeRefused(t)).toEqual([]);
    expect(themeCss(back({ colors: ['#101010', '#202020'] }))).toContain('(180deg,');
  });
  it('full red, green and blue are toned down until text reads everywhere, and it is said', () => {
    for (const [side, text, text2] of [['dark', '#ececee', '#a1a1a8'], ['light', '#18181b', '#55555c']]) {
      const g = themeGradient({ background: { colors: ['#ff0000', '#00ff00', '#0000ff'] } }, side);
      const cols = g.css.match(/#[0-9a-f]{6}/g);
      expect(cols).toHaveLength(3);
      expect(new Set(cols).size).toBe(3);
      for (const c of cols) {
        expect(contrast(c, text)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c, text2)).toBeGreaterThanOrEqual(3);
      }
      expect(g.said).toMatch(/toned down to \d+%, \d+%, \d+% of the colours asked for/);
    }
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
  });
  it('anything else is refused with the reason and the way to write it; the other colours stay', () => {
    const cases = [
      ['linear-gradient(red, blue)', 'it is an object, not CSS'],
      [{ colors: ['#111111'] }, 'colors is a list of 2 to 4 colours'],
      [{ colors: ['#111111', '#222222', '#333333', '#444444', '#555555'] }, 'colors is a list of 2 to 4 colours'],
      [{ colors: ['#111111', 'red'] }, '"red" is no #rrggbb colour'],
      [{ colors: ['#111111', '#222222;}body{display:none'] }, 'is no #rrggbb colour'],
      [{ colors: ['#111111', '#222222'], angle: '45deg' }, 'angle is a whole number from 0 to 359'],
      [{ colors: ['#111111', '#222222'], angle: 360 }, 'angle is a whole number'],
      [{ colors: ['#111111', '#222222'], type: 'radial' }, 'there is only colors and angle, no type'],
    ];
    for (const [g, why] of cases) {
      const t = back(g, { accent: '#ff00aa' });
      expect(themeCss(t)).toMatch(/--accent:#ff00aa/);
      expect(themeCss(t)).not.toMatch(/app-back|body|gradient/);
      expect(themeRefused(t).join()).toContain(why);
      expect(themeRefused(t).join()).toContain("background: { colors: ['#3a0d2e', '#0d1b3a'], angle: 160 }");
    }
    expect(themeRefused(back({ colors: ['#111111', '#222222'] }, { bg: '#333333', text: '#3a3a3a' })).join()).toContain('cannot be read on bg (#333333) itself');
    expect(themeRefused({ dark: { bg: 'linear-gradient(red, blue)' } }).join()).toContain('A gradient goes beside it: background:');
    expect(themeRefused(null)).toEqual([]);
    expect(themeCss({ dark: { background: null } })).toBe('');
  });
  it('text that is hard to read on bg is said', () => {
    expect(themeSaid({ light: { text: '#cccccc' } }).join()).toMatch(/Hard to read in the light look: text on bg has a contrast of 1\.\d/);
  });
  it('the ready-made one is used exactly as written', () => {
    let t;
    new Function('mod', EXAMPLES.find((e) => e.manifest.id === 'dusk-gradient').code)({ theme: (x) => (t = x) });
    expect(themeRefused(t)).toEqual([]);
    expect(themeSaid(t).filter((x) => x.includes('exactly the colours asked for'))).toHaveLength(2);
  });
});
