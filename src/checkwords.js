// What “Check a backup” says (decision 741), from the report of backupinspect.js or of pc-files.py.
const some = (n, one, more = `${one}s`) => `${Number(n).toLocaleString('en-US')} ${Number(n) === 1 ? one : more}`;
/** What one file in the zip is, in words. Never a chat's title; "workspaces/" alone: a file of a locked chat, or known is false: which ones are locked could not be read. */
function what(name, known) {
  const n = String(name);
  if (n === 'backup.json') return 'the chats, characters and settings (backup.json)';
  if (n === 'workspaces.json') return 'the list of the chats’ files';
  if (n === 'history.json') return 'the list of the Image Studio’s pictures';
  if (n === 'left-out.json') return 'the list of the pictures that could not be read when it was made';
  if (n === 'workspaces/') return known ? 'a file of a locked chat' : 'a file of a chat';
  if (/^workspaces\/[^/]+\//.test(n)) return `a chat’s file “${n.split('/').slice(2).join('/').slice(-120)}”`;
  if (n.startsWith('pics/')) return `a picture in a chat (${n.slice(5, 90)})`;
  if (n.startsWith('art/')) return 'a character’s picture';
  if (n.startsWith('pictures/')) return `a picture of the Image Studio (${n.slice(9, 90)})`;
  if (n.startsWith('extra/')) return 'a chat’s git history or search index';
  return `“${n.slice(-120)}”`;
}
const listed = (names, n, known) => {
  const w = [...new Set((names || []).map((x) => what(x, known)))].slice(0, 5);
  return w.length ? `: ${w.join(', ')}${n > w.length ? ' …' : ''}` : '';
};

/** → { ok: true, false or null (whole, with something you should know), head, lines }. date, size: how a time and a size are written. */
export function checkWords(r, { date, size }) {
  if (r.why) return { ok: false, head: 'This is not a backup that can be restored', lines: [`${/^backup\.json/.test(r.why) ? '' : r.why[0].toUpperCase()}${r.why.slice(/^backup\.json/.test(r.why) ? 0 : 1)}.`, `Size: ${size(r.size)}.`, 'What to do: choose another file. If this was your backup, make a new one and check that.'] };
  const none = (r.bad || []).some((b) => b.name === 'backup.json') || (r.problems || []).some((p) => p.kind === 'json'); // then nothing is known of the chats
  const wrong = [];
  const notes = [];
  if (r.badCount) wrong.push(`${some(r.badCount, 'file')} in it ${r.badCount === 1 ? 'is' : 'are'} damaged${listed((r.bad || []).map((b) => b.name), r.badCount, !none)}. A restore may leave ${r.badCount === 1 ? 'it' : 'them'} out${(r.bad || []).some((b) => b.name === 'backup.json') ? ', and without backup.json nothing can be restored' : ''}.`);
  for (const p of r.problems || []) {
    if (p.kind === 'json' && p.why) wrong.push(`The chats and settings (backup.json) cannot be read: ${p.why}. Nothing can be restored from it.`);
    else if (p.kind === 'zip') wrong.push('The zip’s own list of files is damaged: other programs will not open it, and what a restore brings back may not be all.');
    else if (p.kind === 'list') wrong.push('The list of the chats’ files (workspaces.json) cannot be read: the files come back, but with today’s date.');
    else if (p.kind === 'gone') wrong.push(`${some(p.n, 'file')} of chats ${p.n === 1 ? 'is' : 'are'} on its list but not in it${listed(p.names, p.n, !none)}.`);
    else if (p.kind === 'history') wrong.push(`${some(p.n, 'picture')} of the Image Studio ${p.n === 1 ? 'does' : 'do'} not come back: ${p.n === 1 ? 'it is' : 'they are'} missing in it, or not on its list of them.`);
    else if (p.kind === 'settings') wrong.push('It has no settings in it: no characters, no memories.');
    else if (p.kind === 'twice') notes.push(`${some(p.n, 'file')} ${p.n === 1 ? 'is' : 'are'} in it more than once: a restore takes the last one.`);
    else if (p.kind === 'pieces') notes.push('Its help list for the next backup is damaged. A restore does not need that list.');
    else if (p.kind === 'count') notes.push(p.n ? `Its help list for the next backup names ${some(p.n, 'chat or file', 'chats or files')} that ${p.n === 1 ? 'is' : 'are'} not in it.` : 'Its help list for the next backup does not name all the chats that are in it.');
    else if (p.kind === 'left') wrong.push(`${some(p.n, 'picture')} could not be read on the phone when it was made and ${p.n === 1 ? 'is' : 'are'} missing${listed(p.names, p.n, !none)}.`);
    else if (p.kind === 'unlisted') notes.push(`${some(p.n, 'file')} of chats ${p.n === 1 ? 'is' : 'are'} in it but not on its list: ${p.n === 1 ? 'it comes' : 'they come'} back with today’s date.`);
    else if (p.kind === 'shown') notes.push(`${some(p.n, 'picture')} shown in chats ${p.n === 1 ? 'is' : 'are'} not in it: deleted on the phone before, or it could not be read${listed(p.names, p.n, !none)}.`);
  }
  const ok = wrong.length ? false : notes.length ? null : true;
  const has = [
    `${some(r.chats, 'chat')} with ${some(r.messages, 'message')}${r.locked ? ` (${r.locked} locked)` : ''}`,
    r.files ? `${some(r.files, 'file')} of ${some(r.filesIn, 'chat')} (${size(r.fileBytes)})` : 'no files of chats',
    `${some(r.pictures, 'picture')} made in chats`,
    ...(r.history ? [`${some(r.history, 'picture')} of the Image Studio`] : []),
    ...(r.art ? [`${some(r.art, 'character picture')}`] : []),
    `${some(r.personas, 'character or persona', 'characters and personas')}`,
    `${some(r.memories, 'memory', 'memories')}`,
    ...(r.extras ? [`${some(r.extras, 'git history or index', 'git histories and indexes')}`] : []),
  ];
  const t = Date.parse(r.at);
  return {
    ok,
    head: ok === false ? 'Not complete' : ok ? 'Complete' : 'Complete, with a note',
    lines: [
      ...wrong, ...notes,
      ...(ok === false ? [] : [`All ${some(r.entries, 'file')} in it were read, and none is damaged.`]),
      none && !Number.isFinite(t) ? `Size: ${size(r.size)}.` : `Made: ${Number.isFinite(t) ? date(t) : 'it does not say when'}${r.build ? ` by build #${r.build}` : ' (it does not say by which version of the app)'}. Size: ${size(r.size)}.`,
      ...(none ? [] : [`In it: ${has.join(', ')}.`]),
      ...(none ? [] : [r.keys ? '🔑 It holds API keys or sign-ins: keep it private.' : 'No API keys or sign-ins in it.']),
      ...(ok === false ? [`What to do: make a new backup now and check that one.${none ? '' : ' Keep this one until then: a restore brings back the rest of it.'}`] : ok ? [] : [(r.problems || []).some((p) => ['count', 'pieces', 'twice'].includes(p.kind)) ? 'What to do: a restore brings back all that is in it. To be sure, make a new backup and check that one.' : 'What to do: nothing. A restore brings back all that is in it.']),
    ],
  };
}
