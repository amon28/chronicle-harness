import { test, expect } from './helpers.js';

// docs/UI.md: the light theme's code colours were scoped on the first selector of each list only, so the rest
// (built-ins, regexes, attributes…) took the light colours in the dark theme too
test('code colours follow the theme: dark keeps its own, light gets the light ones', async ({ app }) => {
  const colours = () =>
    app.evaluate(() => {
      const box = document.createElement('pre');
      box.innerHTML = '<span class="hljs-built_in">b</span><span class="hljs-regexp">r</span><span class="hljs-params">p</span>';
      document.body.append(box);
      const out = [...box.children].map((s) => getComputedStyle(s).color);
      box.remove();
      return out;
    });
  await app.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  expect(await colours()).toEqual(['rgb(255, 166, 87)', 'rgb(165, 214, 255)', 'rgb(121, 192, 255)']);
  await app.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  expect(await colours()).toEqual(['rgb(149, 56, 0)', 'rgb(10, 48, 105)', 'rgb(5, 80, 174)']);
});
