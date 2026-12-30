// The off switch of closed-sheets.css. The rule holds without any script, so the very first layout already has it; the
// class that turns it off is set here, by the entry, before the app itself loads.
import { speedSwitch } from './speedswitch.js';

const skipClosed = speedSwitch({ id: 'closed-sheets', group: 'chats', name: 'Start faster: lay out a page only when it opens', change: apply });

function apply() {
  globalThis.document?.documentElement.classList.toggle('sheets-laid-out', !skipClosed());
}
apply();
