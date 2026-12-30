// Chats as they were saved before decision 694, with the app's own notes in the replies (made-up people). Used by
// notices694.spec.js; put into storage as they are.
const note = (s) => ({ t: 'text', app: true, s });
const say = (s) => ({ t: 'text', s });
const tool = (id, title) => ({ t: 'tool', id, title, kind: 'execute', status: 'completed', input: { command: title }, output: 'ok' });
export const RESTART = "_(A new Claude Code session: Claude Code had been restarted (Android stops the app's Linux after a while in the background) and could not reopen this chat's session. It was given the chat so far as context.)_\n\n";
export const APP = '[Message from the Chronicle app, not from the user] ';
/** What acp.js acpRounds makes of the parts – written out here, so the test does not lean on the code it tests. */
function reply(at, personaId, ...acpParts) {
  const rounds = [];
  let text = '';
  let calls = null;
  for (const p of acpParts) {
    if (p.t === 'text') {
      if (calls) (rounds.push({ content: text, calls }), (text = ''), (calls = null));
      text += p.s;
    } else (calls ||= []).push({ id: p.id, name: 'shell', arguments: JSON.stringify({ command: p.title }), result: p.output, status: 'done', acp: true });
  }
  if (calls) (rounds.push({ content: text, calls }), (text = ''));
  return { role: 'assistant', model: 'Claude Code · Sonnet', personaId, at, acpParts, rounds, content: text.replace(/\n{3,}/g, '\n\n').trim() };
}
const user = (at, content, more = {}) => ({ role: 'user', content, at, ...more });
const T = 1798440000000;
const card = (id, name, emoji, bg, description) => ({ id, name, rp: true, cardMode: true, prompt: '', avatar: { emoji, bg }, card: { name, description } });
export const PEOPLE = [card('p_mira', 'Mira', '📖', '#3d5a80', 'Mira guards the old library at night.'), card('p_tomas', 'Tomas', '🕰️', '#7a4e2d', 'Tomas mends clocks.')];
const chat = (id, title, personaId, messages, more = {}) => ({ id, title, personaId, createdAt: T, updatedAt: T + 9e5, messages, ...more });
export const CHATS = [
  chat('n_rp', 'The library', 'p_mira', [
    user(T, 'I push the door open. “Is anyone still here?”'),
    reply(T + 1e4, 'p_mira', note(RESTART), say('*A lamp moves between the shelves.* “Only me, Alex. And I was hoping it was you.”')),
    user(T + 2e4, '“Show me the map.”'),
    reply(T + 3e4, 'p_mira', say('*She unrolls it on the desk.* “Here is the harbour, and here'), note('\n\n_(stopped: max_tokens)_'), say(' is the tower.”'), note('\n\n_(stopped: cancelled)_')),
    user(T + 4e4, '“And the key?”'),
    reply(T + 5e4, 'p_mira', note('_(stopped before it was sent)_')),
  ]),
  chat('n_group', 'Two at the library', 'p_mira', [
    user(T, 'I sit down between you two.'),
    reply(T + 1e4, 'p_mira', note("_(This chat's tools changed: the session was copied with the new setup – it keeps the conversation.)_\n\n"), say('*Mira pours the tea.* “You are late.”')),
    reply(T + 2e4, 'p_tomas', note('_(Opus is not offered by Claude Code now – Sonnet answers. Pick another one in the model list.)_\n\n'), say('*Tomas looks at his watch.* “By four minutes.”')),
  ], { group: { members: ['p_mira', 'p_tomas'], mode: 'all', name: '', scenario: '', mainId: null, sceneId: null } }),
  chat('n_work', 'Fix the build', 'general', [
    user(T, 'Run the tests in the background and tell me.'),
    reply(T + 1e4, 'general', note(RESTART), say('I start them.'), tool('t1', 'npm test'), say('They run now.')),
    reply(T + 2e4, 'general', note('_(Claude Code went on by itself – npm test ended)_\n\n'), say('All 12 tests passed.')),
    user(T + 3e4, `${APP}Your ask_model job job_ab12cd is done. Call ask_model_status with job_id "job_ab12cd" for its answer.`, { fromApp: true }),
    reply(T + 4e4, 'general', note('_(A new session on the PC – it does not remember the earlier turns.)_\n\n'), say('The answer is in.')),
  ]),
];
/** Into the page's storage, as an older version of the app left them. */
export const putChats = (page, chats = CHATS) =>
  page.evaluate(
    (chats) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          for (const c of chats) t.objectStore('conversations').put(c);
          t.oncomplete = res;
        };
      }),
    chats,
  );
export async function openSaved(page, title) {
  await page.evaluate(() => document.querySelector('#menu-btn').click());
  await page.evaluate((rp) => document.querySelector(`.mode-tab[data-mode="${rp ? 'rp' : 'chat'}"]`)?.click(), /library/i.test(title));
  await page.evaluate((t) => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(t)).querySelector('.conv-title').click(), title);
  await page.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await page.waitForFunction(() => document.querySelectorAll('#messages > .msg').length > 1);
}
