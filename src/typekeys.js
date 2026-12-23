// Typing into a program that is waiting in the shell (decision 615), for the assistant (shell_job send) and for you
// (the box of a running command). Pure functions; jobs.js sends, ShellPlugin.java `input` writes.

// what a terminal sends for each key; the first four also mean something to a program without one
const KEYS = { enter: '\r', 'ctrl-c': '\x03', space: ' ', y: 'y', n: 'n', 'ctrl-d': '\x04', esc: '\x1b', tab: '\t', backspace: '\x7f', up: '\x1b[A', down: '\x1b[B', right: '\x1b[C', left: '\x1b[D' };
export const KEY_NAMES = Object.keys(KEYS);
const PLAIN_OK = new Set(['enter', 'ctrl-c', 'space', 'y', 'n']);
// in a shell these bring back or complete a command nobody has read: the guard would judge half of it
const SHELL_NO = new Set(['up', 'down', 'left', 'right', 'tab', 'esc']);

const keyName = (k) => {
  const s = String(k || '').trim().toLowerCase().replace(/^\^(\w)$/, 'ctrl-$1').replace(/^(ctrl|control|c)[-+ ](\w)$/, 'ctrl-$2').replace(/^arrow[-_ ]?/, '');
  return { return: 'enter', escape: 'esc', del: 'backspace' }[s] || s;
};

/** Does this command leave a shell (or something that runs one) waiting for commands? */
export const opensShell = (cmd) =>
  String(cmd || '').split(/\n|&&|\|\||[;|&]/).some((part) => {
    const words = part.trim().replace(/^(?:\w+=\S*\s+|exec\s+|sudo\s+|env\s+|nohup\s+|timeout\s+(?:(?:-[ks]\s+\S+|-\S+)\s+)*[\d.]+[smhd]?\s+)+/, '').split(/\s+/);
    const name = words[0]?.split('/').pop() || '';
    if (/^(ssh|su|mosh|telnet|tmux|screen|chroot|nsenter)$/.test(name)) return true;
    if (name === 'adb' || name === 'docker' || name === 'podman') return words.includes('shell') || words.includes('exec') || words.includes('run');
    return /^(sh|bash|dash|ash|zsh|ksh|fish)$/.test(name) && (words.includes('-i') || words.slice(1).every((w) => /^(?:--?|\+)\w/.test(w) && !/^-\w*c/.test(w)));
  });

// control characters inside the text would be keys that nobody named
const clean = (text) => String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '');

/** The line as it would stand once this is typed: what the shell guard judges. */
export const typedLine = (job, args = {}) => {
  const k = keyName(args.key);
  return `${job?.line || ''}${clean(args.text)}${k === 'space' || k === 'y' || k === 'n' ? KEYS[k] : ''}`;
};

/**
 * What to send for { text, key, enter }. job: { cmd, terminal, line }.
 * → { data } to write, { interrupt: true } for a Ctrl-C where there is no terminal, or { error }; with `line` (what
 * stands on the line afterwards) and `said` (for the card).
 */
export function planTyping(job, { text, key, enter } = {}) {
  const words = clean(text);
  const k = key ? keyName(key) : '';
  if (!words && !k) return { error: 'Give text to type (Enter is added), or a key.' };
  if (k && !KEYS[k]) return { error: `There is no key "${key}". Keys: ${KEY_NAMES.join(', ')}. Anything else goes in text.` };
  const shell = opensShell(job?.cmd);
  if (k && !job?.terminal && !PLAIN_OK.has(k)) return { error: `${k} means nothing to this program: it was started without a terminal. Stop it and start it again with the shell tool and terminal: true.` };
  if (shell && (SHELL_NO.has(k) || /\t/.test(words))) return { error: 'No arrows or Tab in a shell: they bring back or complete a command that was not checked. Type the whole command.' };
  if (shell && job.terminal && /(^|[^\\])![\w!$^*?-]/.test(words)) return { error: 'No "!" history in a shell (it brings back a command that was not checked). Type the whole command.' };
  if (k === 'ctrl-c' && !job?.terminal) return { interrupt: true, line: '', said: 'Ctrl-C' };
  const withEnter = enter === undefined ? !!words && !k : enter === true;
  const nl = job?.terminal ? '\r' : '\n';
  const data = (words + (k ? KEYS[k] : '') + (withEnter ? '\r' : '')).replace(/[\r\n]/g, nl);
  const line = k === 'backspace' ? typedLine(job, { text: words }).split('\n').pop().slice(0, -1) : k === 'ctrl-c' || k === 'ctrl-d' ? '' : (typedLine(job, { text: words, key: k }) + (k === 'enter' || withEnter ? '\n' : '')).split('\n').pop();
  return { data, line, said: [words, k || ''].filter(Boolean).join(' ') + (withEnter ? ' ⏎' : '') };
}

const shq = (v) => "'" + String(v).replace(/'/g, "'\\''") + "'";
/**
 * The command on a real terminal, through `script` (Debian has it): menus, REPLs and password questions work there. The
 * defaults that keep programs from asking are taken off – here somebody can answer.
 */
export const onTerminal = (cmd) =>
  `if command -v script >/dev/null 2>&1; then env -u GIT_TERMINAL_PROMPT -u PIP_NO_INPUT -u NPM_CONFIG_YES script -qefc ${shq(`stty rows 40 cols 100 2>/dev/null; ${cmd}`)} /dev/null; else echo '[no terminal here: the program "script" is missing, so this runs as an ordinary command]'; sh -c ${shq(cmd)}; fi`;
