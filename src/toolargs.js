// A tool call's arguments as the model sent them (JSON text), read in ONE way by everything that looks at them: the
// runner salvaged {…} out of text around it (a ```json fence, <|end|> after it) while the shell guard, 🛡 Ask first and
// the SSH-push question parsed strictly and saw nothing – so a fenced `rm -rf /phone/DCIM` ran unasked (decision 602).

/** The arguments; throws when there is no JSON object to read. */
export function parseArgs(raw) {
  if (!raw || !raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    // some models wrap args oddly; try to salvage the first JSON object
    const s = raw.indexOf('{');
    const e = raw.lastIndexOf('}');
    if (s >= 0 && e > s) return JSON.parse(raw.slice(s, e + 1));
    throw new Error('Tool arguments were not valid JSON');
  }
}

/** The same arguments as clean JSON text; text that cannot be read stays as it is (the tool then says what is wrong). */
export function cleanArgs(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return raw;
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    try {
      return JSON.stringify(parseArgs(raw));
    } catch {
      return raw;
    }
  }
}

/** The arguments for a check before the call runs: an object or the JSON text; {} when they cannot be read (it will not run). */
export function argsOf(args) {
  if (typeof args !== 'string') return args || {};
  try {
    return parseArgs(args) || {};
  } catch {
    return {};
  }
}
