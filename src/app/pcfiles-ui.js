// 🗂 Files on my PC (decision 223): Settings › Connections. A computer running scripts/pc-files.py, its address and
// secret; the assistant gets the pc_* tools while one is connected and switched on.
import { $, el, hooks, iconOnly, state, toast, uid } from './core.js';
import { askText } from './choose.js';
import { saveSettings } from '../store.js';
import { pcHealth, parsePairing, onPcMoved } from '../pcfiles.js';
import { canUseCamera, cameraError, takePhoto } from '../camera.js';
import { decodeQr } from '../qrscan.js';

const pcs = () => (state.settings.pcFiles ||= []);
// the home-network and Tailscale addresses, the one in use first (decision 407)
const where = (p) => {
  const other = (p.urls || []).filter((u) => u !== p.url);
  return other.length ? `${p.url} (in use) · also ${other.join(', ')}` : p.url;
};
const summary = (p) => [where(p), p.full ? `⚠ FULL CONTROL (any file, runs commands${p.screen ? ', sees and uses the screen' : ''})` : p.folders?.length ? `shares ${p.folders.join(', ')}` : '', p.full ? '' : p.folders ? (p.write ? 'reads and saves' : 'read-only') : 'not checked yet', p.os].filter(Boolean).join(' · ');

async function check(p, status) {
  status.textContent = `Checking ${p.name}…`;
  try {
    const h = await pcHealth(p);
    Object.assign(p, { folders: h.folders, write: h.write, full: h.full, os: h.os, screen: h.screen || '', ui: h.ui || '', checkedAt: Date.now() });
    saveSettings(state.settings);
    status.textContent = h.full
      ? `✓ ${p.name}${h.host ? ` (${h.host})` : ''} gives FULL CONTROL: the assistant can reach every file and run commands there (you are asked before each command unless a chat is in Auto or Bypass)${h.screen ? `, and see and use its screen (${h.screen}; asked once per chat in Review)` : h.version >= 7 ? ' – its screen cannot be seen there (install Pillow, or pyautogui)' : ' – update pc-files.py to version 7 to let it see and use the screen'}.`
      : `✓ ${p.name}${h.host ? ` (${h.host})` : ''} shares ${h.folders.join(', ') || 'nothing'} – ${h.write ? 'the assistant can read and save there' : 'read-only'}.`;
    return true;
  } catch (e) {
    status.textContent = `✗ ${e?.message || e}`;
    return false;
  }
}

function render() {
  const list = $('#pcf-list');
  if (!list) return;
  list.innerHTML = '';
  if (!pcs().length) list.append(el('p', 'hint pad', 'No computer connected yet.'));
  for (const p of pcs()) {
    // decision 519: the whole address shows (it wraps), the name can be changed, and the buttons are icons under it
    const row = el('div', 'persona-item pcf-item conn-item');
    const t = el('div', 'persona-text');
    t.append(el('div', 'persona-title', (p.enabled === false ? '⏸ ' : '') + p.name), el('div', 'persona-desc', summary(p)));
    const test = iconOnly('🩺', 'Test the connection', 'act act-icon');
    test.onclick = async () => {
      await check(p, $('#pcf-status'));
      render();
    };
    const onoff = p.enabled === false ? iconOnly('▶', 'Turn on', 'act act-icon') : iconOnly('⏹', 'Pause', 'act act-icon');
    onoff.title = p.enabled === false ? 'Turn on: let the assistant use this computer again' : 'Pause: keep it, but the assistant does not get it';
    onoff.onclick = () => {
      p.enabled = p.enabled === false;
      saveSettings(state.settings);
      render();
    };
    const ren = iconOnly('✏', 'Rename', 'act act-icon');
    ren.onclick = async () => {
      const v = await askText('Rename this computer', p.name, { ok: 'Rename', max: 60 });
      if (!v?.trim()) return;
      const name = v.trim().slice(0, 60);
      if (pcs().some((x) => x !== p && x.name.toLowerCase() === name.toLowerCase())) return toast(`Another computer is called ${name} already`);
      p.name = name;
      saveSettings(state.settings);
      render();
    };
    const rm = iconOnly('🗑', 'Remove', 'act act-icon');
    rm.onclick = () => {
      state.settings.pcFiles = pcs().filter((x) => x !== p);
      saveSettings(state.settings);
      render();
    };
    const acts = el('div', 'conn-acts');
    acts.append(test, onoff, ren, rm);
    row.append(t, acts);
    list.append(row);
  }
}

// the address in use changed (the phone left home, or came back): kept, so the next start tries it first
onPcMoved((moved) => {
  const p = pcs().find((x) => x.id === moved.id);
  if (!p) return;
  p.url = moved.url;
  saveSettings(state.settings);
  if ($('#pcf-box')?.open) render();
});

/** A computer from a pairing link (the QR code, a pasted link, a chronicle://pc link opened from elsewhere): checked, then kept. */
async function pair(link, { name = '' } = {}) {
  const pp = parsePairing(link);
  if (!pp) return toast('That is not a pc-files.py QR code or link');
  const box = $('#pcf-box');
  if (box && !box.open) box.open = true;
  // the same computer again (a new secret after it was restarted without --autostart): updated, not added twice
  const urls = [pp.url, pp.alt].filter(Boolean);
  const same = pcs().find((x) => urls.some((u) => u === x.url || x.urls?.includes(u)));
  const p = same || { id: 'pc_' + uid().slice(0, 8), enabled: true };
  const before = { ...p };
  Object.assign(p, { url: pp.url, secret: pp.secret, name: same?.name || name || pp.name || 'My PC' });
  if (pp.alt) p.urls = urls;
  else delete p.urls;
  if (!same && pcs().some((x) => x.name === p.name)) p.name += ` (${pp.url.replace(/^https?:\/\//, '')})`;
  if (!(await check(p, $('#pcf-status')))) {
    if (same) {
      delete p.urls;
      Object.assign(p, before);
    }
    return;
  }
  if (!same) pcs().push(p);
  saveSettings(state.settings);
  render();
  toast(`${same ? 'Updated' : 'Connected'} ${p.name}`);
}
hooks.pcPair = (url) => {
  // a link from outside the app (another app, a web page) could name any computer: asked first
  const pp = parsePairing(url);
  if (!pp) return toast('That chronicle://pc link is not complete');
  if (!confirm(`Connect Chronicle to the computer "${pp.name || pp.url}" at ${pp.url}${pp.alt ? ` (or over Tailscale at ${pp.alt})` : ''}? Its files (and, if it allows it, commands) become available to the assistant.`)) return;
  document.querySelector('#open-settings')?.click();
  document.querySelector('.set-item[data-page="connect"]')?.click();
  pair(url);
};

$('#pcf-scan').onclick = async () => {
  try {
    const photo = await takePhoto();
    if (!photo) return;
    $('#pcf-status').textContent = 'Reading the QR code…';
    const text = await decodeQr(photo);
    if (!text) return ($('#pcf-status').textContent = 'No QR code found in the photo – hold the phone steady, closer, with the whole code in view, and try again.');
    await pair(text, { name: $('#pcf-name').value.trim() });
  } catch (e) {
    const why = cameraError(e);
    if (why) $('#pcf-status').textContent = why;
  }
};

// a picture of the QR code from the gallery: a screenshot of the computer's screen, or a photo sent from it (decision 409)
$('#pcf-pick').onclick = () => $('#pcf-pick-input').click();
$('#pcf-pick-input').onchange = async () => {
  const input = $('#pcf-pick-input');
  const file = input.files?.[0];
  input.value = ''; // the same picture can be picked again
  if (!file) return;
  $('#pcf-status').textContent = 'Reading the QR code…';
  let text = '';
  try {
    text = await decodeQr(file);
  } catch {
    return ($('#pcf-status').textContent = 'That picture could not be opened – pick a PNG or JPEG.');
  }
  if (!text) return ($('#pcf-status').textContent = 'No QR code found in that picture – crop it to the QR code, or take a sharper screenshot, and try again.');
  await pair(text, { name: $('#pcf-name').value.trim() });
};

$('#pcf-add').onclick = async () => {
  if (parsePairing($('#pcf-url').value)) {
    await pair($('#pcf-url').value, { name: $('#pcf-name').value.trim() });
    $('#pcf-url').value = $('#pcf-secret').value = $('#pcf-name').value = '';
    return;
  }
  const url = $('#pcf-url').value.trim().replace(/\/+$/, '');
  const secret = $('#pcf-secret').value.trim();
  if (!/^https?:\/\/[^\s/]+(:\d+)?$/.test(url)) return toast('Enter the address pc-files.py printed (http://…:8766)');
  if (!secret) return toast('Enter the secret pc-files.py printed');
  const p = { id: 'pc_' + uid().slice(0, 8), name: $('#pcf-name').value.trim() || 'My PC', url, secret, enabled: true };
  if (pcs().some((x) => x.name === p.name)) return toast(`There is already a computer called ${p.name} – give this one another name`);
  // checked before it is kept: a wrong address or secret is said now, not in the middle of a chat
  if (!(await check(p, $('#pcf-status')))) return;
  pcs().push(p);
  saveSettings(state.settings);
  $('#pcf-url').value = $('#pcf-secret').value = $('#pcf-name').value = '';
  render();
};
$('#pcf-box').addEventListener('toggle', () => {
  if (!$('#pcf-box').open) return;
  $('#pcf-scan').hidden = !canUseCamera();
  render();
});
