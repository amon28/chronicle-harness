// Decision 614: a scanned PDF's pages are sent as pictures, chosen first; no text recognition is pretended.
import { describe, it, expect } from 'vitest';
import { parsePages, pageRanges, scanCost, scanPresets, scanText, looksScanned, SCAN_MAX_PAGES } from '../../src/scanpdf.js';
import { fileToPrompt, readAttachment, scanFile } from '../../src/files.js';
import { makePdf } from './helpers/pdf.js';

describe('the pages typed', () => {
  it('reads single pages and ranges, in order and once each', () => {
    expect(parsePages('7, 1-3 2', 10)).toEqual([1, 2, 3, 7]);
    expect(parsePages('1 – 3', 3)).toEqual([1, 2, 3]);
  });
  it('says what is wrong', () => {
    expect(() => parsePages('', 5)).toThrow(/Type the pages/);
    expect(() => parsePages('one', 5)).toThrow(/not a page/);
    expect(() => parsePages('4-9', 5)).toThrow(/pages 1 to 5/);
    expect(() => parsePages('0', 5)).toThrow(/pages 1 to 5/);
    expect(() => parsePages('1-999999999', 1e9)).toThrow(`At most ${SCAN_MAX_PAGES}`);
  });
  it('writes them back short', () => expect(pageRanges([1, 2, 3, 7])).toBe('1–3, 7'));
});

it('says the cost, with a price only when one is known', () => {
  expect(scanCost(5)).toBe('about 10,000 tokens');
  expect(scanCost(5, 3)).toBe('about 10,000 tokens (≈ $0.03)');
  expect(scanPresets(3)).toEqual([3]);
  expect(scanPresets(12)).toEqual([12, 5]);
  expect(scanPresets(300)).toEqual([5, SCAN_MAX_PAGES]);
});

it('a stamp on every page does not make a scan a text', () => {
  expect(looksScanned(0, 3)).toBe(true);
  expect(looksScanned(66, 3)).toBe(true);
  expect(looksScanned(3000, 3)).toBe(false);
});

describe('a picked PDF', () => {
  const file = (pages, name = 'letter.pdf') => new File([makePdf(pages)], name, { type: 'application/pdf' });
  it('without text comes back as a scan', async () => {
    const r = await readAttachment(file(['', '']), { allowImages: true, scans: true });
    expect(r).toMatchObject({ kind: 'scan', name: 'letter.pdf', pageCount: 2, chars: 0 });
    expect(r.bytes.length).toBeGreaterThan(100); // still there to draw from: pdf.js empties the array it is given
  });
  it('is refused in words where nobody can ask', async () => {
    await expect(readAttachment(file(['']), { allowImages: true })).rejects.toThrow(/no selectable text/);
  });
  it('with text on most pages says which have none', async () => {
    const r = await readAttachment(file(['This page has a fair amount of text on it, enough for a page of a report', '', 'And so has the last page of this small file here, with more words than the others']), { allowImages: true, scans: true });
    expect(r.kind).toBe('file');
    expect(r.note).toContain('page 2 has no text');
  });
});

it('the model is told which pages it was given', () => {
  const scan = { name: 'letter.pdf', size: 1000, pageCount: 12, bytes: new Uint8Array(3) };
  expect(scanText({ ...scan, pages: [1, 2] })).toContain('pages 1–2 are attached as pictures; the others were not sent');
  const f = { ...scanFile(scan, [1, 2]), inWorkspace: 'letter.pdf' };
  expect(fileToPrompt(f, true)).toMatch(/path="\/workspace\/letter\.pdf"[\s\S]*pages 1–2 are attached/);
  expect(fileToPrompt(f, false)).not.toContain('/workspace');
});
