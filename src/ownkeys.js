// The app's own keys (providers, GitHub, search…), as they are set now: a server's error can repeat the key it was sent,
// and that text is shown, kept in the chat and written to the error log (decision 650).
let own = [];
/** From the settings, whenever they are read or saved. secrets: what splitSecrets takes out of them. */
export function setOwnKeys(secrets) {
  const list = [];
  const walk = (v) => (typeof v === 'string' ? v.trim().length >= 8 && list.push(v.trim()) : v && typeof v === 'object' && Object.values(v).forEach(walk));
  // (an agent's keys are masked on their own, agentkeys.js; headers and an SSH key are more than a key)
  const { agentKeys: _a, mcpHeaders: _h, githubSshKey: _s, ...rest } = secrets || {};
  walk(rest);
  own = [...new Set(list)].sort((a, b) => b.length - a.length);
}
export const hideOwnKeys = (text) => own.reduce((t, k) => (t.includes(k) ? t.split(k).join('[your key]') : t), String(text ?? ''));
