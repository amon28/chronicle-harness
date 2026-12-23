/** What another app shared but the phone could not hand over (ShareTargetPlugin): said, not dropped (decision 606). → '' or a line. */
export function skippedNote(skipped) {
  const list = (skipped || []).filter((x) => x?.name);
  if (!list.length) return '';
  const names = list.slice(0, 5).map((x) => `${x.name} (${x.why || 'could not be read'})`);
  return `Not taken over: ${names.join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
}
