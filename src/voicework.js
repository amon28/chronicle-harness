// Conversation mode while an agent works (decision 618): what a few spoken words mean then, whether they were yours, and
// what the agent is doing in a word or two. Pure functions; app/voicemode.js listens and speaks.

export const HOLD_MS = 3000; // what was heard while it works is shown this long before it goes: a tap drops it
export const PROGRESS_MS = 25000; // at most one spoken line in this time…
export const PROGRESS_FIRST_MS = 8000; // …and none about work that is over at once

/** "stop" → the work ends; "end voice mode" → the conversation does; anything else is a message (''). */
export function spokenOrder(text) {
  const t = String(text || '').toLowerCase().replace(/[.!?,…]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(stop|end|exit|quit) (the )?(voice|conversation)( mode)?$|^(goodbye|bye bye|end|exit)$/.test(t)) return 'end';
  if (/^(please |ok |okay |now |hey )?(stopp?|cancel|halt|abort)( (stop|it|that|this|now|please|working|the work|right now|immediately))*$/.test(t)) return 'stop';
  return '';
}

/**
 * Were these words said by the person who holds the conversation (decision 587: a TV or people further away are far quieter)?
 * heard, mine: how loud these words were, and your last message, 0 to 1; null where the phone did not say.
 */
export const isYou = (heard, mine) => heard == null || mine == null || heard >= mine * 0.5;

const DOING = [
  [/^(read_file|list_files|glob_files|grep_files|repo_map|find_symbol|view_images|phone_list|phone_read|pc_read|pc_list|pc_search)$/, 'Reading files'],
  [/^(write_file|edit_file|apply_patch|move_file|delete_file|phone_write|phone_import|phone_delete|pc_write|pc_edit|pc_import)$/, 'Changing files'],
  [/^(shell|shell_job|run_python|run_script|pc_shell|pc_job|ralph_loop|tool_.*)$/, 'Running a command'],
  [/^(web_search|deep_research)$/, 'Searching the web'],
  [/^(fetch_url|api_request)$/, 'Reading a page'],
  [/^(browser|screenshot_page|preview_page)$/, 'Looking at a page'],
  [/^(delegate|claude_code|antigravity|codex|advisor)$/, 'Working with a helper'],
  [/^make_image$/, 'Making a picture'],
];
/** What a reply being written is at, for the ear: never a file's name or a command, only the kind of step. '' = nothing to say. */
export function doingNow(msg) {
  const calls = msg?.rounds?.at(-1)?.calls || [];
  const call = calls.findLast((c) => c.status === 'running' || c.status === 'writing') || null;
  return call ? DOING.find(([re]) => re.test(call.name))?.[1] || 'Still working' : '';
}
/** Does this reply work in steps (tools, an agent)? A plain answer is over in a moment, and its chat stays as it was. */
export const inSteps = (msg) => !!msg?.streaming && (!!msg.rounds?.length || !!msg.live?.length);
