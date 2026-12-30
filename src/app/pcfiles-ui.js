// 🗂 Files on my PC (decision 223): Settings › Connections. A computer running scripts/pc-files.py, its address and
// secret; the assistant gets the pc_* tools while one is connected and switched on.
import { $, el, hooks, iconOnly, state, toast, uid } from './core.js';
import { askText, chooseOne, confirmSheet } from './choose.js';
import { saveSettings } from '../store.js';
import { pcHealth, parsePairing, onPcMoved } from '../pcfiles.js';
import { dropWay, wayOf } from '../pccable.js';
import { HAS_UPDATE, ownScript, updateOf, updatePc, userSaidYes } from '../pcupdate.js';
import { canUseCamera, cameraError, takePhoto } from '../camera.js';
import { decodeQr } from '../qrscan.js';

const pcs = () => (state.settings.pcFiles ||= []);
// the home-network and Tailscale addresses, the one in use first (decision 407)
const where = (p) => {
  const way = wayOf(p);
  if (way) return `🔌 ${way.kind === 'cable' ? 'Connected by cable' : 'Connected by cable (USB tethering)'} · without it ${[...new Set([p.url, ...(p.urls || [])])].join(' or ')}`;
  const other = (p.urls || []).filter((u) => u !== p.url);
  return other.length ? `${p.url} (in use) · also ${other.join(', ')}` : p.url;
};
const summary = (p) => [where(p), p.full ? `⚠ FULL CONTROL (any file, runs commands${p.screen ? ', sees and uses the screen' : ''})` : p.folders?.length ? `shares ${p.folders.join(', ')}` : '', p.full ? '' : p.folders ? (p.write ? 'reads and saves' : 'read-only') : 'not checked yet', p.os].filter(Boolean).join(' · ');

// Which pc-files.py a computer has, compared with the one in this app (decision 742): only of those that answered since the app
// was opened, and said nowhere else than here.
const reached = new Map(); // computer → its last answer
let mine = 0; // the version of the app's own pc-files.py
const updating = new Set();
const told = new Map(); // computer → how its update goes, or how it went; until it is looked at again
const own = (p) => `${p.id}|${p.secret}`;

async function health(p) {
  try {
    const h = await pcHealth(p);
    reached.set(own(p), h);
    mine ||= (await ownScript().catch(() => null))?.version || 0;
    return h;
  } catch (e) {
    reached.delete(own(p));
    throw e;
  }
}
/** The card was opened: the computers in use are asked, without a word when one does not answer. Only those that proved once that they
 * are the user's (signed): any other would be sent the secret itself, and so would whatever has that address in this Wi-Fi. That stays with 🩺. */
async function lookAround() {
  await Promise.all(pcs().filter((p) => p.enabled !== false && p.url && p.secret && p.signed && !updating.has(p.id)).map((p) => health(p).catch(() => null)));
  if ($('#pcf-box')?.open) render();
}
function versionLine(p) {
  const words = told.get(p.id);
  const u = updating.has(p.id) ? null : updateOf(p, reached.get(own(p)), mine);
  if (!u && !words) return null;
  const line = el('div', 'pcf-ver');
  if (words) {
    const s = el('span', 'hint pcf-told', words);
    s.setAttribute('role', 'status');
    line.append(s);
  }
  if (!u) return line;
  line.append(el('span', 'hint', `pc-files.py: version ${u.from}, this app has ${u.to}.${u.can ? '' : ` ${u.why}`}`));
  if (u.can) {
    const b = el('button', 'ghost-btn small', '⬆ Update it');
    b.onclick = (e) => update(p, u, e);
    line.append(b);
  }
  return line;
}
async function update(p, u, tap) {
  if (updating.size) return toast('One computer after the other');
  const hint = `Version ${u.to}, which came with this app, takes the place of version ${u.from}. Folders, secret and all other settings stay. The computer takes no work for about 20 seconds, and internet shared over the cable breaks off for that time; if a command is running there or a file is on its way, nothing is changed and you are told. The old version is kept beside the new one. If the new one does not answer, the old one goes on by itself.${u.from < HAS_UPDATE ? ` Do this first one when you can get to ${p.name}: if it is cut off in the middle (the computer is switched off), nothing answers until somebody signs in there again.` : ''}`;
  const ok = await chooseOne(`Update pc-files.py on “${p.name}”?`, [{ label: `Update to version ${u.to}`, value: true }, { label: 'Not now', value: false }], hint);
  // both taps were a finger's: a script can press buttons, but it is not believed here
  if (ok !== true || navigator.userActivation?.isActive === false || !userSaidYes(tap, p) || !pcs().includes(p)) return;
  updating.add(p.id);
  const say = (t) => {
    told.set(p.id, t);
    if ($('#pcf-box')?.open) render();
  };
  try {
    const r = await updatePc(p, { onStatus: say });
    await health(p).catch(() => null);
    updating.delete(p.id);
    say(r.words);
  } catch (e) {
    updating.delete(p.id);
    say(`✗ ${e?.message || e}`);
  }
}

async function check(p, status) {
  if (!updating.has(p.id)) told.delete(p.id);
  status.textContent = `Checking ${p.name}…`;
  try {
    const h = await health(p);
    Object.assign(p, { folders: h.folders, write: h.write, full: h.full, os: h.os, screen: h.screen || '', ui: h.ui || '', host: h.host || '', checkedAt: Date.now() });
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
      hooks.cableChanged?.();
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
      hooks.cableWords?.(); // the lines about the cable name it too (decision 732)
      render();
    };
    const rm = iconOnly('🗑', 'Remove', 'act act-icon');
    rm.onclick = async () => {
      if (!(await confirmSheet(`Remove “${p.name}”?`, 'The assistant can no longer use this computer. To connect it again you need its pairing link. Nothing on the computer is deleted.', 'Remove'))) return;
      state.settings.pcFiles = pcs().filter((x) => x !== p);
      saveSettings(state.settings);
      dropWay(p);
      hooks.cableChanged?.();
      render();
    };
    const acts = el('div', 'conn-acts');
    acts.append(test, onoff, ren, rm);
    const ver = versionLine(p);
    row.append(t, ...(ver ? [ver] : []), acts);
    list.append(row);
  }
}

// the address in use changed (the phone left home, or came back): kept, so the next start tries it first
onPcMoved((moved) => {
  const p = pcs().find((x) => x.id === moved.id);
  if (!p) return;
  p.url = moved.url;
  if (moved.signed) p.signed = true; // version 11: it has to prove itself from now on (decision 693)
  saveSettings(state.settings);
  if ($('#pcf-box')?.open) render();
});

/** A computer from a pairing link (the QR code, a pasted link, a chronicle://pc link opened from elsewhere): checked, then kept. */
async function pair(link, { name = '', asked = true } = {}) {
  const pp = parsePairing(link);
  if (!pp) return toast('That is not a pc-files.py QR code or link');
  const box = $('#pcf-box');
  if (box && !box.open) box.open = true;
  // the same computer again (a new secret after it was restarted without --autostart): updated, not added twice
  const urls = [pp.url, pp.alt].filter(Boolean);
  // …but another computer that has the same address elsewhere (192.168.1.5 at home and at work) is another one
  const named = (x) => !x.host || !pp.name || x.host.startsWith(pp.name);
  let same = pcs().find((x) => x.secret === pp.secret);
  const there = same ? null : pcs().find((x) => named(x) && urls.some((u) => u === x.url || x.urls?.includes(u)));
  // over the cable nobody saw the address: it does not take the place of a computer that is here without a word
  if (there && (asked || confirm(`Is this the computer you already have as "${there.name}" (${there.url})? It gives that address too, but another secret.\n\nOK: "${there.name}" gets the new secret. Cancel: it is added as another computer.`))) same = there;
  const p = same || { id: 'pc_' + uid().slice(0, 8), enabled: true };
  const before = { ...p };
  Object.assign(p, { url: pp.url, secret: pp.secret, name: same?.name || name || pp.name || 'My PC' });
  if (pp.alt) p.urls = urls;
  else delete p.urls;
  delete p.signed; // a new secret: not proved yet
  if (!same && pcs().some((x) => x.name === p.name)) p.name += ` (${pp.url.replace(/^https?:\/\//, '')})`;
  if (!(await check(p, $('#pcf-status')))) {
    if (same) {
      delete p.signed;
      delete p.urls;
      Object.assign(p, before);
    }
    return;
  }
  if (!same) pcs().push(p);
  saveSettings(state.settings);
  render();
  toast(`${same ? 'Updated' : 'Connected'} ${p.name}`);
  return true;
}
hooks.pcPairLink = pair; // the first pairing over the cable (cable-ui.js)
hooks.pcRender = () => $('#pcf-box')?.open && render();
hooks.pcPair = (url) => {
  // a link from outside the app (another app, a web page) could name any computer: asked first
  if (hooks.pcOffer?.(url)) return; // the computer on the cable asks (cable-ui.js)
  const pp = parsePairing(url);
  if (!pp) return toast('That chronicle://pc link is not complete');
  if (!confirm(`Connect Chronicle to the computer "${pp.name || pp.url}" at ${pp.url}${pp.alt ? ` (or over Tailscale at ${pp.alt})` : ''}? Its files (and, if it allows it, commands) become available to the assistant.`)) return;
  document.querySelector('#open-settings')?.click();
  document.querySelector('.set-item[data-page="connect"]')?.click();
  pair(url);
};

// the check takes seconds on a slow network: a second tap would connect the computer twice (decision 712)
let adding = false;
async function oneAtATime(connect) {
  if (adding) return;
  const wait = (on) => ['#pcf-scan', '#pcf-pick', '#pcf-add'].forEach((id) => ($(id).disabled = adding = on));
  wait(true);
  await connect().finally(() => wait(false));
}

$('#pcf-scan').onclick = async () => {
  try {
    const photo = await takePhoto();
    if (photo) await oneAtATime(() => fromPhoto(photo));
  } catch (e) {
    const why = cameraError(e);
    if (why) $('#pcf-status').textContent = why;
  }
};
async function fromPhoto(photo) {
  $('#pcf-status').textContent = 'Reading the QR code…';
  const text = await decodeQr(photo);
  if (!text) return ($('#pcf-status').textContent = 'No QR code found in the photo – hold the phone steady, closer, with the whole code in view, and try again.');
  await pair(text, { name: $('#pcf-name').value.trim() });
}

// a picture of the QR code from the gallery: a screenshot of the computer's screen, or a photo sent from it (decision 409)
$('#pcf-pick').onclick = () => $('#pcf-pick-input').click();
$('#pcf-pick-input').onchange = async () => {
  const input = $('#pcf-pick-input');
  const file = input.files?.[0];
  input.value = ''; // the same picture can be picked again
  if (file) await oneAtATime(() => fromPicture(file));
};
async function fromPicture(file) {
  $('#pcf-status').textContent = 'Reading the QR code…';
  let text = '';
  try {
    text = await decodeQr(file);
  } catch {
    return ($('#pcf-status').textContent = 'That picture could not be opened – pick a PNG or JPEG.');
  }
  if (!text) return ($('#pcf-status').textContent = 'No QR code found in that picture – crop it to the QR code, or take a sharper screenshot, and try again.');
  await pair(text, { name: $('#pcf-name').value.trim() });
}

$('#pcf-add').onclick = () => oneAtATime(add);
async function add() {
  if (parsePairing($('#pcf-url').value)) {
    if (!(await pair($('#pcf-url').value, { name: $('#pcf-name').value.trim() }))) return; // no answer: the link stays for the next try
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
}
$('#pcf-box').addEventListener('toggle', () => {
  if (!$('#pcf-box').open) return;
  $('#pcf-scan').hidden = !canUseCamera();
  hooks.cableLook?.();
  render();
  if (pcs().length) lookAround();
});
