// /learn (decision 609): a small model reads what you corrected in this chat and proposes a rule, a memory or a skill edit.
// Each is shown as the change it makes; nothing is kept without your Approve. See src/learn.js.
import { collapseDiff, lineDiff } from '../diff.js';
import { checkLearn, learnRequest, learnSystem, learnTranscript, ownWordsOf, parseLearn } from '../learn.js';
import { isLocalModel } from '../localllm.js';
import { learnCandidates, newMemory, visibleMemories } from '../memory.js';
import { canCallModel } from '../models.js';
import { AGENT_FILES } from '../planmode.js';
import { addToAgentsMd } from '../remember.js';
import { bytesToText, wsPut } from '../sandbox.js';
import { editSkill } from '../skills.js';
import { saveSettings } from '../store.js';
import { chatDeleted, openSheet } from './chatlist.js';
import { $, chatPersona, convIsRp, el, hooks, isGroup, groupMembers, memoryOn, pref, state, toast, toolsOn } from './core.js';
import { filesOrSay, rewriteText } from './engine.js';
import { wsMem } from './extras.js';
import { modelName } from './render.js';

const NAMES = { rule: '📝 Rule', memory: '🧠 Memory', skill: '🎓 Skill' };
let busy = false;

/** The file this workspace's rules are in: the one the assistant already gets, else a new AGENTS.md. */
const rulesFile = (w) => AGENT_FILES.find((p) => w.files[p]) || 'AGENTS.md';
const rulesIn = (w) => (w?.files[rulesFile(w)] ? bytesToText(w.files[rulesFile(w)].data) : '');

/** Your own skills this chat used (not the app's guides, nor a pack's: an update would put those back). */
function skillsUsed(conv) {
  const calls = conv.messages.flatMap((m) => [
    ...(m.rounds || []).flatMap((r) => (r.calls || []).filter((c) => c.name === 'use_skill').map((c) => String(c.arguments || ''))),
    ...(m.acpParts || []).filter((p) => p.t !== 'text' && /skill/i.test(`${p.title || ''} ${p.name || ''}`)).map((p) => `${p.title || ''} ${JSON.stringify(p.input || '')}`),
  ]);
  return (state.settings.agentSkills || []).filter((k) => k.source !== 'builtin' && !k.pack && k.enabled !== false && calls.some((t) => t.includes(k.name))).slice(0, 4);
}
/** What tools and files brought into the chat: background, never something you said. */
const readIn = (conv) =>
  conv.messages.flatMap((m) => [
    ...(m.rounds || []).flatMap((r) => (r.calls || []).map((c) => c.result)),
    ...(m.acpParts || []).filter((p) => p.t !== 'text').map((p) => p.output),
    ...(m.files || []).map((f) => f.text),
    ...(m.atFiles || []).map((f) => f.text),
  ]).filter((t) => typeof t === 'string' && t.length > 40);

hooks.learnFromChat = async (conv, focus = '') => {
  if (busy) return toast('Already reading this chat…');
  const userText = ownWordsOf(conv.messages);
  if (conv.messages.filter((m) => m.role === 'user').length < 2) return toast('There is nothing to learn from yet: /learn looks at what you corrected in this chat');
  if (conv.temp) return toast('A temporary chat leaves nothing behind – tap “Keep it” first', 4000);
  const rp = convIsRp(conv);
  const who = (isGroup(conv) && groupMembers(conv)[0]) || chatPersona(conv);
  const mem = memoryOn(conv, who);
  const kinds = rp ? (mem ? ['scene'] : []) : [toolsOn(conv) && 'rule', mem && 'memory'].filter(Boolean);
  const skills = rp ? [] : skillsUsed(conv);
  if (skills.length) kinds.push('skill');
  if (!kinds.length) return toast('Memory is off for this chat, so there is nowhere to keep what it teaches', 4000);
  const own = hooks.modelHere?.(conv)?.model || state.settings.model;
  const auto = ['auto', 'chat'].includes(pref('learnModel') || 'auto');
  const model = hooks.ccJobModel?.(conv) || (isLocalModel(own) && auto ? own : learnCandidates(state.models, pref('learnModel'), own)[0] || own);
  if (!canCallModel(state.settings, state.models, model)) return toast('Pick a model you can use first (Settings › Connections)');
  busy = true;
  toast(`${modelName(model)} is reading this chat…`, 6000);
  try {
    const w = kinds.includes('rule') ? await filesOrSay(conv) : null;
    const rules = rulesIn(w);
    const memories = visibleMemories(state.settings.memories, who.id, conv.id, rp).map((m) => m.text);
    const out = await rewriteText(conv, { system: learnSystem(kinds, focus), user: learnRequest({ transcript: learnTranscript(conv.messages), rules, memories, skills }), model, tag: 'learn' });
    const found = parseLearn(out);
    if (!found) throw new Error('the model did not answer in the form asked for – try again, or pick another model in 🧠 Memory');
    const { list, dropped } = checkLearn(found, { kinds, userText, refs: readIn(conv), rules, memories, skills });
    if (chatDeleted(conv.id)) return;
    if (!list.length) return toast(dropped ? 'Nothing to keep: what it found is there already, or did not come from your own words' : 'Nothing to learn here: it found no correction worth keeping', 4500);
    show(conv, list, { model, who, rp, file: w ? rulesFile(w) : '' });
  } catch (e) {
    toast(`/learn: ${String(e?.message || e).slice(0, 160)}`, 5000);
  } finally {
    busy = false;
  }
};

function show(conv, list, { model, who, rp, file }) {
  $('#learn-note').textContent = `From “${conv.title || 'this chat'}”, read by ${modelName(model)}. Nothing is kept until you approve it.`;
  const where = { rule: `${file} of this chat’s workspace`, memory: rp ? 'this roleplay only' : 'every assistant' };
  $('#learn-list').replaceChildren(
    ...list.map((p) => {
      const item = el('div', 'learn-item');
      const pre = el('pre', 'diff');
      const end = (t) => String(t || '').replace(/\n+$/, ''); // the line break at its end is no line of its own
      for (const o of collapseDiff(lineDiff(end(p.before), end(p.after))).filter((x) => p.before || x.t !== '-')) pre.append(el('div', o.t === '+' ? 'd-add' : o.t === '-' ? 'd-del' : o.t === '…' ? 'd-skip' : '', o.t === '…' ? `… ${o.s} …` : `${o.t === ' ' ? '  ' : o.t + ' '}${o.s}`));
      const row = el('div', 'row gap-sm');
      const yes = el('button', 'primary-btn small', 'Approve');
      const no = el('button', 'ghost-btn small', 'Skip');
      const done = (t) => {
        row.replaceChildren(el('span', 'hint', t));
        item.dataset.done = '1';
        if (!$('#learn-list').querySelector('.learn-item:not([data-done])')) openSheet('#learn-sheet', false);
      };
      yes.onclick = async () => {
        yes.disabled = true;
        try {
          await keep(conv, p, { who, rp });
          done('✓ Kept');
          toast({ rule: '📝 Added to the workspace’s rules', memory: '🧠 Remembered', skill: `Skill “${p.name}” changed` }[p.kind]);
        } catch (e) {
          yes.disabled = false;
          toast(String(e.message || e).split('\n')[0].slice(0, 200), 5000);
        }
      };
      no.onclick = () => done('Skipped');
      row.append(yes, no);
      item.append(el('b', null, NAMES[p.kind]), el('div', 'hint', p.kind === 'skill' ? `Changes “${p.name}”, in every chat` : `For ${where[p.kind]}`), pre);
      if (p.why) item.append(el('div', 'hint', `Because: ${p.why}`));
      item.append(row);
      return item;
    }),
  );
  openSheet('#learn-sheet', true);
}

/** Approved: written into what is there NOW – it can have changed since it was proposed. */
async function keep(conv, p, { who, rp }) {
  if (chatDeleted(conv.id) && (rp || p.kind === 'rule')) throw new Error('That chat was deleted');
  if (p.kind === 'rule') {
    const w = await filesOrSay(conv);
    wsPut(w, rulesFile(w), addToAgentsMd(rulesIn(w), p.text), { by: 'you' });
    wsMem.set(conv.id, w);
    hooks.filesChanged?.();
    return;
  }
  if (p.kind === 'memory') state.settings.memories.push(rp ? { ...newMemory(p.text, who.id), conv: conv.id } : newMemory(p.text));
  else editSkill(state.settings.agentSkills, { name: p.name, edits: [p.edit] });
  saveSettings(state.settings);
}
