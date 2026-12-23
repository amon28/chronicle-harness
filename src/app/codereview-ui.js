// A /review's findings in the chat (decision 611): a list of cards – how bad, where, what goes wrong – each with a Fix
// button that sends the request into this chat. What it says and how it is asked for: src/codereview.js.
import { el, hooks, state, toast } from './core.js';
import { persist } from './chatlist.js';
import { fixRequest, LEVEL_WORD, placeOf } from '../codereview.js';

const ask = (msg, list) => {
  const conv = state.current;
  if (!list.length || !conv?.messages.includes(msg)) return;
  hooks.sendToChat?.(conv.id, fixRequest(list, msg.findings.where));
  for (const f of list) f.asked = true;
  persist(conv);
  hooks.drawMsg?.(conv, msg);
  if (state.runs.has(conv.id)) toast('Goes out when this reply is done');
};

hooks.findingsCard = (msg) => {
  const r = msg.findings;
  const box = el('div', 'findings');
  const n = r.findings.length;
  box.append(el('div', 'findings-head', `🔎 Review of ${r.where}: ${n ? `${n} finding${n === 1 ? '' : 's'}` : 'nothing wrong was found'}`));
  if (r.summary) box.append(el('p', 'findings-sum', r.summary));
  for (const f of r.findings) {
    const c = el('div', `finding ${f.level}`);
    const top = el('div', 'finding-top');
    top.append(el('span', `finding-level ${f.level}`, LEVEL_WORD[f.level]));
    if (f.file) {
      const at = el('button', 'link-btn finding-at', placeOf(f));
      at.onclick = async () => (await hooks.openWsFile?.(f.file)) || toast(`${f.file} is not in this chat’s files now`);
      top.append(at);
    }
    c.append(top, el('div', 'finding-title', f.title));
    if (f.why && f.why !== f.title) c.append(el('div', 'finding-why', f.why));
    if (f.fix) c.append(el('div', 'finding-fix dim', `Suggested: ${f.fix}`));
    const fix = el('button', 'act finding-go', f.asked ? '✓ Asked to fix' : '🔧 Fix');
    fix.disabled = !!f.asked;
    fix.onclick = () => ask(msg, [f]);
    c.append(fix);
    box.append(c);
  }
  const left = r.findings.filter((f) => !f.asked);
  if (left.length > 1) {
    const all = el('button', 'act findings-all', `🔧 Fix all ${left.length}`);
    all.onclick = () => ask(msg, left);
    box.append(all);
  }
  if (n) box.append(el('div', 'hint', 'A model found these: it can be wrong. Fix asks the assistant to check each one first.'));
  return box;
};
