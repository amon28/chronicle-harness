import { describe, it, expect } from 'vitest';
import { changedGuidance, deferredSections, guideSigs } from '../../src/tools.js';

// decision 432: a chat that loaded tools before an app update changed their guidance gets the new guidance once
const on = { creator: true, device: true, lazy: true };
describe('guidance of tools loaded before an update', () => {
  it('a chat from before (no fingerprints) gets the guidance of what it loaded, once', () => {
    const g = changedGuidance(on, ['read_persona']);
    expect(g.text).toContain('picture_settings');
    expect(g.text).not.toContain(deferredSections(on).find((x) => x.key === 'device').text.slice(0, 40));
    expect(changedGuidance(on, ['read_persona'], g.sigs).text).toBe('');
  });
  it('load_tools keeps the fingerprints, so a later message adds nothing until the text changes', () => {
    const sigs = guideSigs(on, ['edit_persona'], { other: 'x' });
    expect(sigs.other).toBe('x');
    expect(changedGuidance(on, ['edit_persona'], sigs).text).toBe('');
    expect(changedGuidance(on, ['edit_persona'], { ...sigs, creator: 'old' }).text).toContain('picture_settings');
    expect(changedGuidance(on, [], {}).text).toBe('');
  });
});
