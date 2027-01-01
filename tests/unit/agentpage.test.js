// Decision 769: the assistant's hidden page and the phone's keyboard. What Android does is tried in an emulator
// (scripts/kbtest/); here: nobody makes a hidden page, or a place for one, that takes the focus again.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const dir = new URL('../../android/app/src/main/java/dev/chronicle/app/', import.meta.url);
const code = (f) => readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const plugin = code('BrowserPlugin.java');

test('every page of the browser is one that leaves the focus alone, in a place that does so too', () => {
  const made = [...plugin.matchAll(/new (WebView|AgentPage)\(/g)].map((m) => m[1]);
  // the one plain WebView only tells the first address of a window too many; it is never put into the app's window
  expect(made).toEqual(['AgentPage', 'WebView']);
  expect(plugin).toMatch(/boolean inPlace\([\s\S]*?new WebView\(a\)/);
  expect([...plugin.matchAll(/s\.holder = (.*);/g)].map((m) => m[1]).filter((x) => x !== 'null')).toEqual(['AgentPage.holder(a)']);
  expect(code('AgentPage.java')).toMatch(/setDescendantFocusability\(FOCUS_BLOCK_DESCENDANTS\)/);
});

test('the browser asks for Android’s focus only for a page on your screen', () => {
  const asks = [...plugin.matchAll(/([\w.]+)\.requestFocus\(\)/g)].map((m) => ({ who: m[1], before: plugin.slice(Math.max(0, m.index - 900), m.index) }));
  expect(asks.map((a) => a.who).sort()).toEqual(['before', 's.web', 'w']);
  for (const a of asks.filter((a) => a.who !== 'before')) expect(a.before).toMatch(/s\.overlay\.addView\((s\.web|w),/);
  expect(plugin).not.toMatch(/showSoftInput|toggleSoftInput/);
});

test('a colour field closes no app on an old WebView', () => {
  // up to 91 WebView itself falls over when a colour field finds no activity; 92 is the first that does not (web_contents_impl.cc)
  const page = code('AgentPage.java');
  expect(page).toMatch(/OLD_COLOURS = before\(92, WebView\.getCurrentWebViewPackage\(\)\)/);
  expect(page).toMatch(/if \(OLD_COLOURS\)[^;]*ColorChooserAndroid[^;]*return false;/);
});
