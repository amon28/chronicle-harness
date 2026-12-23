// 🎯 Story goal (decision 571): where a roleplay is heading, in steps. The step now is sent with each message; every few
// replies a helper model looks whether it was reached. Pure: the wording, the parsing.
export const QUEST_EVERY = 3; // replies between looks

/** What the model is told, or '' without a goal (or when all of it is done). */
export function questBlock(q) {
  const goal = String(q?.goal || '').trim();
  if (!goal) return '';
  const steps = q.steps || [];
  const now = steps.find((s) => !s.done);
  if (steps.length && !now) return '';
  const done = steps.filter((s) => s.done).slice(-3);
  return [
    '[Where the story is heading – steer towards it through what happens, little by little. Never announce it, never rush it, and never decide for {{user}}: they may take another way]',
    `Goal: ${goal}`,
    done.length ? `Already happened: ${done.map((s) => s.text).join('; ')}` : '',
    now ? `Next: ${now.text}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const QUEST_STEPS_SYSTEM = 'You plan roleplay stories. Break the goal into 3 to 6 steps the story passes through in order, each one short line saying something that visibly happens (under 15 words), fitting what has happened so far. Do not decide what the user\'s character feels or chooses. Answer with the steps only, one per line.';
export const QUEST_CHECK_SYSTEM = 'You check whether something has happened in a roleplay. Answer YES only when the messages show it clearly happened, else NO. One word.';

/** The steps in a helper's answer. */
export const parseSteps = (text) =>
  String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|step \d+:?)\s*/i, '').replace(/\*\*/g, '').trim())
    .filter((l) => l && l.length <= 200)
    .slice(0, 8);
/** Steps edited as lines: a step whose words stay keeps its tick. */
export function stepsFromLines(text, old = []) {
  const done = new Set(old.filter((s) => s.done).map((s) => s.text));
  return parseSteps(text).map((t) => ({ text: t, ...(done.has(t) ? { done: true } : {}) }));
}
export const saidYes = (text) => /^\W*yes\b/i.test(String(text || ''));
