/**
 * Comments on lines of a diff (decision 611): gathered while you read what changed, then sent together as one message.
 * A comment: { path, line, t: ' ' | '+' | '-', text: the line, note }.
 */
import { numbered } from './codereview.js';

/** The lines of a shown diff that can be commented on: [{ line, t, text }], null for a "… 12 unchanged lines" row. */
export const lineSpots = (ops) => numbered(ops).map((o) => (o.t === '…' ? null : { line: o.n, t: o.t, text: String(o.s ?? '') }));

const same = (a, b) => a.path === b.path && a.line === b.line && a.t === b.t && a.text === b.text;
export const noteAt = (list, spot) => (list || []).find((n) => same(n, spot)) || null;
/** The list with this spot's comment set; an empty one takes it out. */
export function withNote(list, spot, note) {
  const text = String(note || '').trim().slice(0, 2000);
  const rest = (list || []).filter((n) => !same(n, spot));
  return text ? [...rest, { path: spot.path, line: spot.line, t: spot.t, text: spot.text.slice(0, 400), note: text }] : rest;
}

const quote = (s) => {
  const t = s.trim().slice(0, 200);
  const f = t.includes('`') ? '``' : '`';
  return t ? `${f}${f.length > 1 ? ` ${t} ` : t}${f}` : '(an empty line)';
};
/** All of them as one message, file by file in the order of the lines. where: "the phone folder “Notes”", for files that are not in 📁. */
export function notesMessage(list, { where = '' } = {}) {
  const files = [...new Set(list.map((n) => n.path))].sort();
  const parts = files.map((p) => {
    const mine = list.filter((n) => n.path === p).sort((a, b) => a.line - b.line);
    return `${p}\n${mine.map((n) => `- line ${n.line}${n.t === '-' ? ' (removed)' : ''}: ${quote(n.text)}\n  ${n.note.replace(/\n/g, '\n  ')}`).join('\n')}`;
  });
  return `My comment${list.length === 1 ? '' : 's'} on your changes${where ? ` in ${where}` : ''}:\n\n${parts.join('\n\n')}`;
}
