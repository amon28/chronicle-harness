// Settings › search: one field above the menu finds pages and single settings. The index is read from the Settings
// sheet itself (the menu's items and the labels, switches, headings and buttons on each page), so a setting added to
// index.html is found without a list to keep up to date; src/settingsearch.js adds the words the labels do not use.
import { searchSettings } from '../settingsearch.js';
import { speedSwitches } from '../speedswitch.js';
import { $, el } from './core.js';
import { showSettingsPage, showSpeed } from './settings.js';

const textOf = (node, drop = '.dim, .t-hint, .badge, .info-btn, .info-text, select, input, textarea') => {
  const c = node.cloneNode(true);
  c.querySelectorAll(drop).forEach((x) => x.remove());
  c.querySelectorAll('svg').forEach((x) => x.remove());
  return c.textContent.replace(/\s+/g, ' ').trim();
};
const extraOf = (node) => [...node.querySelectorAll('.dim, .t-hint, .info-text')].map((x) => x.textContent).join(' '); // explanations behind ⓘ are found too
// a control hidden on purpose (not available here: web build, no Linux…) is not offered
const shown = (node, page) => {
  for (let n = node; n && n !== page; n = n.parentElement) if (n.hidden) return false;
  return true;
};

/** The choices under a switch are hidden while it is off: found all the same, and the switch is where it leads (decision 650). */
const switchOf = (node, page) => {
  let hid = null;
  for (let n = node; n && n !== page; n = n.parentElement) if (n.hidden) (hid = n);
  const sw = hid?.previousElementSibling;
  return sw?.matches('label.toggle') && !sw.hidden && shown(sw, page) && !sw.querySelector('input')?.checked ? sw : null;
};
const nameOf = (node) => (node.matches('select') ? node.getAttribute('aria-label') : textOf(node));
const ITEMS = '.label, label.hint.inline, .toggle, h3.section, summary, .ghost-btn.block, .btn-grid > button, .link-btn, label:has(input, select, textarea), select[aria-label], button[id].ghost-btn, button[id].primary-btn';
let index = null;
function buildIndex() {
  const out = [];
  let order = 0;
  const titles = {};
  for (const b of document.querySelectorAll('#set-nav .set-item')) {
    const page = b.dataset.page;
    const label = textOf(b.querySelector('.set-txt b') || b);
    titles[page] = label;
    out.push({ kind: 'page', page, open: page ? null : b, label, hint: b.querySelector('.set-txt small')?.textContent || '', where: '', order: order++ });
  }
  for (const page of document.querySelectorAll('#settings-sheet .set-page')) {
    const pid = page.dataset.page;
    let section = '';
    for (const node of page.querySelectorAll(ITEMS)) {
      if (node.closest('#speed-list')) continue; // below
      if (node.matches('h3.section, .own-section > summary')) section = textOf(node);
      const sw = shown(node, page) ? null : switchOf(node, page);
      if (!shown(node, page) && !sw) continue;
      if (node.matches('button') && node.closest('.toggle, summary')) continue;
      const two = node.matches('.btn-2line') ? node.querySelector('.b-txt b') : null; // "Snippets" + its explanation
      const label = nameOf(two || node);
      if (!label || label.length < 2 || (node.matches('button') && !/\S\s+\S/.test(label))) continue; // (a button of one word says nothing out of its place)
      // a label's own hint is the paragraph right after its field
      let hint = extraOf(node) + (two ? ' ' + (node.querySelector('.b-txt small')?.textContent || '') : '');
      const next = node.matches('.label') ? node.nextElementSibling?.nextElementSibling : null;
      if (next?.matches('.hint')) hint += ' ' + next.textContent;
      out.push({ kind: 'setting', page: pid, label: label.slice(0, 90), hint, where: `${titles[pid] || pid}${section && section !== label ? ` › ${section}` : ''}`, node: sw || node, order: order++ });
    }
  }
  // the speed switches stand in a closed box without its rows (decision 748): from their list. (A name longer than a row is found by its last words too)
  const box = textOf($('#speed-box > summary'));
  for (const s of speedSwitches()) out.push({ kind: 'setting', page: 'data', speed: s.id, label: s.name.slice(0, 90), hint: s.name.length > 90 ? `${s.name} ${s.hint}` : s.hint, where: `${titles.data} › ${box}`, node: null, order: order++ });
  // the sheets a Settings button opens (memory, usage, phone models, MCP) are searched too: their settings live there
  for (const [sheetSel, openSel] of SUB_SHEETS) {
    const sheet = $(sheetSel);
    const opener = $(openSel);
    const page = opener?.closest('.set-page');
    if (!sheet || !page || !shown(opener, page)) continue;
    const pid = page.dataset.page;
    const title = textOf(sheet.querySelector('h2') || opener);
    let section = '';
    for (const node of sheet.querySelectorAll(ITEMS)) {
      if (node.matches('h3.section')) section = textOf(node);
      if (!shown(node, sheet) || (node.matches('button') && node.closest('.toggle, summary'))) continue;
      const label = nameOf(node);
      if (!label || label.length < 2) continue;
      out.push({ kind: 'setting', page: pid, opener, sheet, label: label.slice(0, 90), hint: extraOf(node), where: `${titles[pid] || pid} › ${title}${section && section !== label ? ` › ${section}` : ''}`, node, order: order++ });
    }
  }
  return out;
}
const SUB_SHEETS = [
  ['#memory-sheet', '#settings-memory'],
  ['#usage-sheet', '#open-usage'],
  ['#models-sheet', '#open-models-2'],
  ['#mcp-sheet', '#open-mcp'],
  ['#cards-sheet', '#open-cards'],
];

function render() {
  const q = $('#set-search').value;
  const list = $('#set-results');
  const on = !!q.trim();
  list.hidden = !on;
  document.querySelectorAll('#set-nav > .set-group, #set-nav > .set-item').forEach((x) => (x.hidden = on));
  list.innerHTML = '';
  if (!on) return;
  index ||= buildIndex();
  const found = searchSettings(index, q);
  if (!found.length) {
    list.append(el('p', 'hint', 'Nothing found. Try another word – e.g. “key”, “battery”, “backup”.'));
    return;
  }
  for (const e of found) {
    const b = el('button', 'set-result' + (e.kind === 'page' ? ' page' : ''));
    b.append(el('b', null, e.label), el('small', null, e.kind === 'page' ? 'Page' : e.where));
    b.onclick = () => go(e);
    list.append(b);
  }
}

/** Open the setting's page, scroll to it and light it up for a moment. */
function go(e) {
  if (e.open) return e.open.click(); // a menu item with a sheet of its own (Image Studio, Mods…), not a page
  showSettingsPage(e.page);
  let node = e.speed ? showSpeed(e.speed) : e.node;
  // the page may have drawn its rows again as it opened: the row with the same words
  if (!node?.isConnected && !e.opener) node = [...document.querySelectorAll(`#settings-sheet .set-page[data-page="${e.page}"] :is(${ITEMS})`)].find((n) => nameOf(n)?.slice(0, 90) === e.label);
  if (e.opener) {
    e.opener.click(); // a setting in a sheet Settings opens: open it over Settings first
    // the sheet may have drawn its rows again as it opened: the row with the same words
    if (!node?.isConnected || node.offsetParent === null) node = [...e.sheet.querySelectorAll(ITEMS)].find((n) => n.offsetParent !== null && textOf(n).slice(0, 90) === e.label) || node;
  }
  if (!node?.isConnected) return;
  for (let d = node.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
  const flash = [node];
  if (node.matches('.label') && node.nextElementSibling && !node.nextElementSibling.matches('.label, h3')) flash.push(node.nextElementSibling);
  requestAnimationFrame(() => {
    node.scrollIntoView({ block: 'center' });
    for (const f of flash) {
      f.classList.remove('set-flash');
      void f.offsetWidth; // restart the animation
      f.classList.add('set-flash');
      setTimeout(() => f.classList.remove('set-flash'), 1800);
    }
  });
}

$('#set-search').addEventListener('input', render);
$('#set-search').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('#set-results .set-result')?.click();
});
// read the sheet again each time Settings opens: rows shown or hidden by what this phone can do may have changed
new MutationObserver(() => {
  if ($('#settings-sheet').classList.contains('open')) index = null;
}).observe($('#settings-sheet'), { attributes: true, attributeFilter: ['class'] });
// …and after one of the sheets it opens closes: what it shows may have changed
for (const [sheetSel] of SUB_SHEETS) $(sheetSel)?.addEventListener('sheet-close', () => (index = null));
export { buildIndex as buildSettingsIndex, go as goToSetting };
