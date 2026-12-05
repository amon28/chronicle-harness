import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// decision 329: Capacitor 9's System Bars plugin hands the page the bars' heights as --safe-area-inset-*, which the
// layout reads (src/style.css). That holds only with 'css' insets and an edge-to-edge window.
describe('system bars on Capacitor 9', () => {
  it("insets stay 'css': the layout reads --safe-area-inset-*", () => {
    const cfg = JSON.parse(readFileSync('capacitor.config.json', 'utf8'));
    expect(cfg.plugins?.SystemBars?.insetsHandling).toBe('css');
    expect(readFileSync('src/style.css', 'utf8')).toMatch(/var\(--safe-area-inset-top/);
  });
  it('the window is edge-to-edge, right after super.onCreate (as Capacitor 9 sets it up)', () => {
    const src = readFileSync('android/app/src/main/java/dev/chronicle/app/MainActivity.java', 'utf8');
    const code = src.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
    const sup = code.indexOf('super.onCreate(savedInstanceState);');
    expect(sup).toBeGreaterThan(0);
    expect(code[sup + 1]).toMatch(/^(androidx\.activity\.)?EdgeToEdge\.enable\(this\);$/);
  });
});
