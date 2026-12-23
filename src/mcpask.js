// A question an MCP server asks you in the middle of a tool call (decision 612; the protocol calls it elicitation):
// a small form, or a page to open in your browser. Here: the server's request read into what the sheet shows, and what
// you typed checked against what the server asked for. Everything in it was written by the server, so it is only text.
//   https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation (and the same forms in 2026-07-28)

const MAX_FIELDS = 20;
const MAX_OPTIONS = 60;
const str = (v, n) => String(v ?? '').slice(0, n);
// a password, a key, a code from your bank: a server may not ask for one in a form (the page kind is for those)
const SECRET = /pass(word|phrase|code)?\b|passwd|secret|api[\s_-]?key|access[\s_-]?key|private[\s_-]?key|token|credential|\bpin\b|\bcvv\b|\bcvc\b|card[\s_-]?number|\biban\b|one[\s_-]?time|\botp\b|seed phrase/i;
const spaced = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');

const optionsOf = (s) => {
  const list = Array.isArray(s?.enum) ? s.enum.map((v, i) => ({ value: v, label: str(s.enumNames?.[i] ?? v, 200) })) : (s?.oneOf || s?.anyOf || []).filter((o) => o && 'const' in o).map((o) => ({ value: o.const, label: str(o.title ?? o.const, 200) }));
  return list.filter((o) => typeof o.value === 'string').slice(0, MAX_OPTIONS);
};

/** The form's fields: [{ key, kind: text | number | bool | one | many, title, hint, required, secret, def, … }], or null when it cannot be shown. */
export function formFields(schema) {
  const props = schema?.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return null;
  const keys = Object.keys(props);
  if (keys.length > MAX_FIELDS) return null;
  const required = Array.isArray(schema.required) ? schema.required : [];
  const out = [];
  for (const key of keys) {
    const p = props[key] || {};
    const f = { key, title: str(p.title || spaced(key), 120), hint: str(p.description, 500), required: required.includes(key) };
    const options = p.type === 'array' ? optionsOf(p.items) : optionsOf(p);
    if (p.type === 'array') {
      if (!options.length) return null; // a list of anything else is not in the protocol
      Object.assign(f, { kind: 'many', options, min: p.minItems, max: p.maxItems, def: (Array.isArray(p.default) ? p.default : []).filter((v) => options.some((o) => o.value === v)) });
    } else if (options.length) Object.assign(f, { kind: 'one', options, def: options.some((o) => o.value === p.default) ? p.default : '' });
    else if (p.type === 'boolean') Object.assign(f, { kind: 'bool', def: p.default === true });
    else if (p.type === 'number' || p.type === 'integer') Object.assign(f, { kind: 'number', whole: p.type === 'integer', min: p.minimum, max: p.maximum, def: typeof p.default === 'number' ? String(p.default) : '' });
    else if (p.type === 'string') Object.assign(f, { kind: 'text', format: ['email', 'uri', 'date', 'date-time'].includes(p.format) ? p.format : '', min: p.minLength, max: p.maxLength, def: typeof p.default === 'string' ? str(p.default, 4000) : '' });
    else return null;
    if (f.kind === 'text' && SECRET.test(`${spaced(key)} ${f.title} ${f.hint}`)) Object.assign(f, { secret: true, def: '' }); // never filled in for you
    out.push(f);
  }
  return out;
}

const FORMAT = {
  email: [/^[^\s@]+@[^\s@]+$/, 'an e-mail address'],
  uri: [/^[a-z][a-z0-9+.-]*:\S+$/i, 'a full address (https://…)'],
  date: [/^\d{4}-\d\d-\d\d$/, 'a date'],
};
/** What was typed ({ key: value }) → { content } to send, or { errors: { key: why } }. A field left empty is not sent. */
export function checkForm(fields, values) {
  const errors = {};
  const content = {};
  for (const f of fields) {
    let v = values[f.key];
    if (f.kind === 'bool') {
      content[f.key] = v === true;
      continue;
    }
    if (f.kind === 'many') {
      const list = f.options.map((o) => o.value).filter((x) => (v || []).includes(x));
      if (list.length < Math.max(f.required ? 1 : 0, list.length || f.required ? f.min || 0 : 0)) errors[f.key] = `Pick at least ${Math.max(1, f.min || 0)}`;
      else if (f.max >= 0 && list.length > f.max) errors[f.key] = `Pick at most ${f.max}`;
      else if (list.length || f.required) content[f.key] = list;
      continue;
    }
    v = f.secret ? String(v ?? '') : String(v ?? '').trim();
    if (!v) {
      if (f.required) errors[f.key] = 'This one is needed';
      continue;
    }
    if (f.kind === 'one') {
      if (f.options.some((o) => o.value === v)) content[f.key] = v;
      else errors[f.key] = 'Pick one of the list';
    } else if (f.kind === 'number') {
      const n = Number(v.replace(',', '.'));
      if (!Number.isFinite(n)) errors[f.key] = 'A number, please';
      else if (f.whole && !Number.isInteger(n)) errors[f.key] = 'A whole number, please';
      else if (typeof f.min === 'number' && n < f.min) errors[f.key] = `At least ${f.min}`;
      else if (typeof f.max === 'number' && n > f.max) errors[f.key] = `At most ${f.max}`;
      else content[f.key] = n;
    } else {
      const [re, what] = FORMAT[f.format] || [];
      if (f.min > 0 && v.length < f.min) errors[f.key] = `At least ${f.min} characters`;
      else if (f.max >= 0 && v.length > f.max) errors[f.key] = `At most ${f.max} characters`;
      else if (re && !re.test(v)) errors[f.key] = `This should be ${what}`;
      else if (f.format === 'date-time') {
        const at = new Date(v);
        if (Number.isNaN(at.getTime())) errors[f.key] = 'This should be a date and time';
        else content[f.key] = at.toISOString();
      } else content[f.key] = v;
    }
  }
  return Object.keys(errors).length ? { errors } : { content };
}

/** The page a server wants opened: { url, before, host, after, warn }, or null for an address that is never opened. */
export function pageLink(raw, serverUrl = '') {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    return null;
  }
  let own = '';
  try {
    own = new URL(serverUrl).host;
  } catch {
    /* a server run in Linux has no address */
  }
  // https only – or the server's own plain-http address, which you gave the app yourself
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && own && u.host === own)) return null;
  if (u.username || u.password || u.href.length > 4000) return null; // "https://bank.com@other.site" is other.site
  const i = u.href.indexOf(u.host);
  const warn = [
    /(^|\.)xn--/i.test(u.hostname) ? 'The name of this site has letters that can look like other letters. Check that it is the site you think it is.' : '',
    own && u.host !== own ? `This is another site than the server’s own (${own}).` : '',
    u.protocol === 'http:' ? 'The connection to this page is not encrypted.' : '',
  ].filter(Boolean).join(' ');
  return { url: u.href, before: u.href.slice(0, i), host: u.host, after: u.href.slice(i + u.host.length), warn };
}

/** A server's request as the sheet takes it: { message, fields } or { message, link }, or { message, refuse: why }. */
export function questionOf(params, server) {
  const message = str(params?.message, 2000).trim() || 'It gave no reason.';
  const mode = params?.mode || 'form';
  if (mode === 'url') {
    const link = pageLink(params.url, server?.url);
    return link ? { message, link } : { message, refuse: 'it wanted an address opened that is not a safe web page' };
  }
  const fields = mode === 'form' ? formFields(params?.requestedSchema) : null;
  return fields ? { message, fields } : { message, refuse: 'its question is of a kind this app cannot show' };
}
