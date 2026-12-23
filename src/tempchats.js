// The ids of temporary chats (decision 588), kept in localStorage: at the next start what a closed app left of them is
// deleted. Apart from chatlist.js because the backup and the error log have to know them too (decision 604).
const KEY = 'tempChats';
export const tempIds = () => {
  try {
    const l = JSON.parse(globalThis.localStorage?.getItem(KEY));
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
};
const seen = new Set(); // also the ones left since the app started: a reply stopped by leaving can still log an error
export function setTempIds(l) {
  l.forEach((id) => seen.add(id));
  if (l.length) localStorage.setItem(KEY, JSON.stringify(l));
  else localStorage.removeItem(KEY);
}
/** 👻 › Keep it: from now on an ordinary chat. */
export function keptTemp(id) {
  setTempIds(tempIds().filter((x) => x !== id));
  seen.delete(id);
}
export const isTempId = (id) => !!id && (seen.has(id) || tempIds().includes(id));
