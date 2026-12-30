import { EXPRESSIONS_MAX, MOOD_NAMES, cleanExpressions } from './rpmoods.js';
import { cleanAliases, cleanCast } from './rppics.js';
import { cleanOutfits, MAX_OUTFITS } from './outfits.js';
import { TOOL_GROUPS } from './toolset.js';
import { planPersonaEdit, planLoreEdit, CARD_FIELDS, PERSONA_FIELDS } from './editpersona.js';
import { newEntry } from './lore.js';
import { keepTextPics } from './cardpics.js';
import { pictureSettings, sameName } from './picmeta.js';
import { PRESET_FIELD_HELP, STARTERS, planPresetChange, presetView, presets as presetList, findPreset } from './rppresets.js';
import { bytesFromB64 } from './bytes64.js';
// Tools that let the assistant make things for you: a chat persona, a lorebook, or a full roleplay character (card with
// its own lorebook). Every one asks you first and nothing is added without a yes.
const fn = (name, description, properties, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
});

const IMAGE_ARG = { type: 'integer', description: 'Optional: use a picture the user sent in this chat as the picture of what you create. 1 = the most recent image they sent, 2 = the one before it, and so on. Use it when the user sent a reference image for the look.' };
// a picture you made or changed yourself – a crop, a make_image result, a file you downloaded (decision 311)
const IMAGE_PATH_ARG = { type: 'string', description: 'Optional, instead of image: a picture file to use as its picture – one you made or edited (e.g. a crop saved as images/avatar.png, a make_image result), a workspace path, /phone/<path>, or an absolute path in the Linux shell. Save the file first, then pass its path here; there is no need to show it to the user and ask them to send it back.' };

// decision 753: said once, for the character itself; a row of cast or cast_changes takes the same (planLook checks them)
const OUTFITS_ARG = { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, words: { type: 'string' }, when: { type: 'string' } } } };
// how pictures drawn on the phone show a character (decision 431): the look the persona editor has, set by the tools
const LOOK_ARG = {
  type: 'object',
  description: "Optional: how pictures drawn on this phone during roleplay show it (its look). Only the fields you give change; \"\" clears one. appearance: the character's features as comma-separated English image-model words, used in every picture that names them. style: the art style for every picture in a chat with them – scenes too (medium, rendering, line work, colours, lighting, quality words; from picture_settings). negative: what to leave out. model and loras: only ones this phone has (picture_settings lists them). seed: keeps the character looking the same. cast: a card with MORE THAN ONE character – each of the others gets a row of their own (name, appearance, their own loras and seed), so a picture that names one draws them as they look (aliases: the other names the story uses for them, like a title – \"Captain Ashby\"); do not put their looks into the card's description. cast_changes: change, rename or take out one of them (or their pictures) without sending the whole cast again.",
  properties: {
    appearance: { type: 'string', description: 'e.g. 1girl, silver hair, long braid, green eyes, black coat' },
    outfits: { ...OUTFITS_ARG, description: `Named clothes, kept out of appearance (body, hair, face). First = default. Whole list, max ${MAX_OUTFITS}; [] clears. A cast row takes outfits too.` },
    style: { type: 'string', description: 'e.g. anime screencap, cel shading, soft lighting, pastel colors' },
    negative: { type: 'string' },
    model: { type: 'string', description: "An image model on this phone (id or name); \"\" for the Image Studio's" },
    loras: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, strength: { type: 'number' } }, required: ['file'] }, description: 'LoRA files on this phone, with their strength (1 = full)' },
    seed: { type: 'integer' },
    shape: { type: 'string', enum: ['', 'square', 'portrait', 'landscape'] },
    size: { type: 'integer', enum: [512, 768, 1024] },
    cast: {
      type: 'array',
      description: "Characters: the OTHER characters in this card (a card with two or more people), each with their own look for pictures – a picture that names one (full or first name) gets their appearance and LoRAs instead of the card's appearance; model, shape and art style stay the card's. The whole list (it replaces the one before; [] clears it), up to 100 – to change someone already in it use cast_changes instead. Pictures only: nothing here goes into the chat.",
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          aliases: { type: 'array', items: { type: 'string' }, description: 'Other names the story calls them by – a title with the surname, a nickname (e.g. "Captain Ashby" for Sasen Ashby); a picture or a reply that uses one is about them. Up to 8.' },
          appearance: { type: 'string' },
          loras: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, strength: { type: 'number' } }, required: ['file'] } },
          seed: { type: 'integer' },
          negative: { type: 'string' },
          // decision 527: their pictures (poses, outfits) – kept as they are unless these change them
          add_pictures: { type: 'array', items: { type: 'object', properties: { image: { type: 'integer', description: '1 = the picture the user sent last, 2 = the one before…' }, image_path: { type: 'string', description: 'Or a picture file: a workspace path (a make_image result), /phone/<path> or a shell path' } } }, description: 'Pictures to add to this person (up to 12 each, e.g. different poses). Their pictures stay as they are when you leave this out.' },
          remove_pictures: { type: 'array', items: { type: 'integer' }, description: 'Numbers of their pictures to take out (1 = the main one; read_persona says how many they have)' },
          main_picture: { type: 'integer', description: 'Which of their pictures (after adding and removing) is the main one, shown first' },
        },
        required: ['name', 'appearance'],
        additionalProperties: true, // decision 528: a picture under a guessed name is read; the result names what was not used
      },
    },
    // decision 529: one cast member changed without sending the whole list
    cast_changes: {
      type: 'array',
      description: "Characters: change the cast one person at a time – the others stay exactly as they are (use this instead of cast to edit, rename or remove someone, or their pictures). name finds them (any case); only the fields given change (\"\" clears one). A name not in the cast adds them. remove: true takes them out (and their pictures).",
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          aliases: { type: 'array', items: { type: 'string' }, description: 'Other names the story calls them by – a title with the surname, a nickname (e.g. "Captain Ashby" for Sasen Ashby); a picture or a reply that uses one is about them. Up to 8.' },
          rename_to: { type: 'string' },
          remove: { type: 'boolean' },
          appearance: { type: 'string' },
          outfits: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, words: { type: 'string' } } } },
          loras: { type: 'array', items: { type: 'object', properties: { file: { type: 'string' }, strength: { type: 'number' } }, required: ['file'] } },
          seed: { type: 'integer' },
          negative: { type: 'string' },
          add_pictures: { type: 'array', items: { type: 'object', properties: { image: { type: 'integer' }, image_path: { type: 'string' } } }, description: '{ image: n } (1 = the picture the user sent last) or { image_path } (a workspace path, /phone/<path> or a shell path)' },
          remove_pictures: { type: 'array', items: { type: 'integer' }, description: 'Numbers of their pictures to take out (1 = the main one)' },
          main_picture: { type: 'integer', description: 'Which of their pictures (after adding and removing) is the main one' },
        },
        required: ['name'],
        additionalProperties: true,
      },
    },
    expressions: {
      type: 'array',
      description: `Characters: their own expressions (moods) for expression portraits, beside the built-in ${MOOD_NAMES.join(', ')} – the whole list (it replaces the one before; [] clears it), up to ${EXPRESSIONS_MAX}. name: one lowercase word; draw: image-model words for that face (the appearance is added); cues: word stems that show it in a reply's words ("smirk" matches smirks, smirking). A built-in name changes how that mood is drawn and adds cues to it. Draw them with draw_portraits.`,
      items: { type: 'object', properties: { name: { type: 'string' }, draw: { type: 'string' }, cues: { type: 'array', items: { type: 'string' } } }, required: ['name'] },
    },
  },
};

const GROUPS = TOOL_GROUPS.map(([k]) => k);
const TOOLS_ARGS = {
  tools: { type: 'boolean', description: 'Tools on (true) or off (false) when a chat with it starts. Leave out to use the app default (for a change: to keep it as it is).' },
  toolset: {
    type: 'array',
    items: { type: 'string', enum: GROUPS },
    description: 'Only these tool groups are given to it (the others are never sent – a smaller prompt). Leave out for all (for a change: keep as it is). Fit it to the job, e.g. a roleplay or writing persona: [] or ["web"]; research: ["web","files","delegate"]; coding: ["web","python","files","shell","preview","delegate","skills","autonomy","mcp"]. Groups: ' + TOOL_GROUPS.map(([k, l]) => `${k} = ${l.replace(/^\S+\s/, '')}`).join('; '),
  },
  add_tools: { type: 'array', items: { type: 'string' }, description: 'Single tools it gets although their group is not in toolset, by tool name (e.g. a writing persona with no groups that still keeps notes: ["memory"]; one that reads the calendar: ["calendar"]). Give the whole list – it replaces the one before; [] clears it. Leave out to keep it as it is.' },
  remove_tools: { type: 'array', items: { type: 'string' }, description: 'Single tools taken away although their group is on, by tool name (e.g. web on but no screenshot_page: ["screenshot_page"]). The whole list; [] clears it. Leave out to keep it as it is.' },
  tool_kits: { type: 'array', items: { type: 'string' }, description: "The user's tool kits to give it, by name (read_persona shows a persona's kits and the ones there are). With a kit, the kits decide its tools; toolset, add_tools and remove_tools are kept for when the kits are taken off. The whole list; [] takes every kit off. Leave out to keep it as it is." },
};
const TOOL_NAME = /^[a-z][a-z0-9_]{1,60}$/;
const names = (x) => (Array.isArray(x) ? [...new Set(x.map(String).filter((n) => TOOL_NAME.test(n)))] : null);
/** add_tools / remove_tools → the persona's single-tool picks; undefined = keep them as they are, null = clear them. */
export function picksArg(a) {
  const on = names(a.add_tools);
  const off = names(a.remove_tools);
  if (!on && !off) return undefined;
  const p = { ...(on?.length ? { on } : {}), ...(off?.length ? { off: off.filter((n) => !on?.includes(n)) } : {}) };
  if (p.off && !p.off.length) delete p.off;
  return p.on || p.off ? { ...p, keepOn: !on, keepOff: !off } : { keepOn: !on, keepOff: !off };
}
/** tool_kits → kit names to give (undefined = keep them as they are). */
export const kitsArg = (a) => (Array.isArray(a.tool_kits) ? [...new Set(a.tool_kits.map((n) => String(n || '').trim()).filter(Boolean))] : undefined);
// decision 529: what is applied – a group or tool name that is not one is said, not echoed as if it were
const badNames = (x) => (Array.isArray(x) ? [...new Set(x.map(String).filter((n) => !TOOL_NAME.test(n)))] : []);
const toolsNote = (a) =>
  [a.tools === false ? 'tools off' : a.tools === true ? 'tools on' : '', Array.isArray(a.toolset) ? `tools: ${a.toolset.filter((g) => GROUPS.includes(g)).join(', ') || 'none'}${a.toolset.some((g) => !GROUPS.includes(g)) ? ` (not tool groups, left out: ${a.toolset.filter((g) => !GROUPS.includes(g)).join(', ')} – the groups are ${GROUPS.join(', ')})` : ''}` : '', badNames(a.add_tools).length || badNames(a.remove_tools).length ? `not tool names, left out: ${[...badNames(a.add_tools), ...badNames(a.remove_tools)].join(', ')}` : '', names(a.add_tools) ? `single tools given: ${names(a.add_tools).join(', ') || 'none'}` : '', names(a.remove_tools) ? `single tools taken away: ${names(a.remove_tools).join(', ') || 'none'}` : '', Array.isArray(a.tool_kits) ? `tool kits: ${a.tool_kits.join(', ') || 'none'}` : ''].filter(Boolean).join(', ');

const EDIT_LIST = { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['old_text', 'new_text'] } };
export const creatorDefs = () => [
  fn(
    'roleplay_presets',
    `See, make, change and delete the user's roleplay presets (Settings › Roleplay presets): named sets of the roleplay model, its reasoning effort, the samplers and the roleplay prompts. "Standard" is the Roleplay page's own settings (read it with preset "Standard"; it is changed there, not here). A preset holds only what it changes – the rest follows Standard. Call list, then read, before a change. create, edit and delete ask the user first. Fields: ${Object.entries(PRESET_FIELD_HELP).map(([k, v]) => `${k} (${v})`).join('; ')}. Prompts can use {{char}} and {{user}}. Ready-made starting points for create's "from": ${STARTERS.map((x) => x.name).join(', ')}.`,
    {
      action: { type: 'string', enum: ['list', 'read', 'create', 'edit', 'delete'] },
      preset: { type: 'string', description: 'read / edit / delete: its name or id (from list); "Standard" to read the base settings' },
      name: { type: 'string', description: 'create: the new preset’s name' },
      from: { type: 'string', description: 'create: start as a copy of this preset, a starter, or "Standard" (the default)' },
      set: { type: 'object', description: 'create / edit: whole fields to set, e.g. {"rpPhi": "…", "samplers": {"temperature": 0.9, "max_tokens": 600}, "name": "New name"}; "" clears a field (it follows Standard again)' },
      edits: { ...EDIT_LIST, description: 'create / edit: exact text replacements inside a prompt field [{field, old_text, new_text}] (field: rpMain, rpPhi, rpNote, rpPrefill or rpImpersonate; default rpPhi)' },
      make_default: { type: 'boolean', description: 'create / edit: true makes it the preset every roleplay uses unless a chat picks another; false (edit) stops it being the default' },
    },
    ['action'],
  ),
  fn(
    'test_roleplay_reply',
    `Try one roleplay reply without starting a chat, to check how a character and a roleplay preset behave together – e.g. when the user says replies come out too long, too short, or out of character. It builds the prompt exactly as a real chat would (the character's card and greeting, the preset's prompts, model, reasoning effort and samplers), sends one user message, and shows the reply with its length (words, paragraphs), whether it was cut off by the max length, where that limit comes from, the card's greeting and example lengths (models copy those), and every line of the preset or card that talks about length. Nothing is saved and nothing asks first, but each reply costs what one reply on that model costs. A preset on Claude Code is tested on Claude Code (the user's Claude plan; slower, as each reply starts its own session). To fix something: change the preset with roleplay_presets (or the character with edit_persona), then test again with the same message to compare. Use runs 2–3 when the length varies a lot.`,
    {
      character: { type: 'string', description: 'The roleplay character: its name or id (from list_personas)' },
      preset: { type: 'string', description: 'A roleplay preset (name or id from roleplay_presets list), or "Standard"; leave out for the default preset every roleplay uses' },
      message: { type: 'string', description: 'What the user says, as they would type it ({{user}} and {{char}} work). Default: a short, ordinary greeting. Use the kind of message the user complained about.' },
      history: { type: 'array', items: { type: 'object', properties: { role: { type: 'string', enum: ['user', 'char'] }, text: { type: 'string' } }, required: ['role', 'text'] }, description: 'Optional earlier turns, oldest first, to test a reply later in a chat (instead of starting from the greeting)' },
      runs: { type: 'integer', description: '1–3 replies to the same message, to see how much the length varies (default 1)' },
      model: { type: 'string', description: 'Optional: a model id to try instead of the one the preset or character uses' },
      show_prompt: { type: 'boolean', description: 'Also return the whole prompt that was sent (long)' },
    },
    ['character'],
  ),
  fn(
    'edit_persona',
    `Change part of an existing chat persona or roleplay character – the rest stays exactly as it is. Use this (not save_persona / save_character) to adjust something: a detail in the description, the tone of the prompt, the first message (greeting), extra greetings, the character's note, the picture, the tools. Call read_persona first to see the current text. "edits" are exact text replacements inside one field (old_text must match exactly, like edit_file); "set" replaces whole fields. Fields – persona: ${PERSONA_FIELDS.join(', ')} (greeting = the first message a roleplay with it opens with; alternate_greetings = the other first messages, swiped on it); character (a full card): ${CARD_FIELDS.join(', ')} (first_mes = the greeting; depth_prompt = the character's note, as text). Greetings can be added and removed with add_greetings / remove_greetings on both. The user approves the change first.`,
    {
      persona: { type: 'string', description: 'Name or id (from list_personas)' },
      edits: { ...EDIT_LIST, description: 'Exact replacements: [{field, old_text, new_text}] – field defaults to prompt (persona) or description (character)' },
      set: { type: 'object', description: 'Whole fields to replace, e.g. {"scenario": "…", "tags": ["fantasy"]}' },
      add_greetings: { type: 'array', items: { type: 'string' }, description: 'Extra greetings (alternate first messages) to add' },
      remove_greetings: { type: 'array', items: { type: 'integer' }, description: 'Numbers (1-based, as read_persona lists them) of extra greetings to remove' },
      image: { ...IMAGE_ARG, description: 'Optional: make a picture the user sent in this chat its picture (1 = the most recent image they sent, 2 = the one before…)' },
      image_path: IMAGE_PATH_ARG,
      look: LOOK_ARG,
      draw_portraits: { type: 'array', items: { type: 'string' }, description: 'Characters: draw these expression portraits on this phone (mood names – built-in or its own expressions – or ["missing"] for every one not drawn yet), from its look after this change. Needs an appearance in the look and an image model on the phone; each takes a while.' },
      delete: { type: 'boolean', description: 'Delete this persona or character entirely (with its memories; asks first). Built-ins cannot be deleted.' },
      ...TOOLS_ARGS,
    },
    ['persona'],
  ),
  fn(
    'edit_lorebook',
    'Change entries of an existing lorebook (by its name, or the name of the character it belongs to) without rewriting it: add new entries, update some (by their name or one of their keys – new keys, new content, exact text edits inside the content, timing), or remove some. The user approves first.',
    {
      lorebook: { type: 'string', description: 'Lorebook name, or the character/persona it is attached to' },
      add: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, keys: { type: 'array', items: { type: 'string' } }, secondary_keys: { type: 'array', items: { type: 'string' } }, content: { type: 'string' }, constant: { type: 'boolean' }, enabled: { type: 'boolean' }, sticky: { type: 'integer' }, cooldown: { type: 'integer' }, delay: { type: 'integer' }, group: { type: 'string', description: 'Entries with the same group name: only one of those that start is used, drawn at random (random events, encounters)' }, group_weight: { type: 'integer', description: 'Its share of the draw, default 100' } }, required: ['content'] } },
      update: { type: 'array', items: { type: 'object', properties: { entry: { type: 'string', description: 'Its name or one of its keys' }, keys: { type: 'array', items: { type: 'string' } }, content: { type: 'string' }, edits: EDIT_LIST, constant: { type: 'boolean' }, enabled: { type: 'boolean' }, sticky: { type: 'integer' }, cooldown: { type: 'integer' }, delay: { type: 'integer' }, group: { type: 'string', description: 'Entries with the same group name: only one of those that start is used, drawn at random (random events, encounters)' }, group_weight: { type: 'integer', description: 'Its share of the draw, default 100' } }, required: ['entry'] } },
      remove: { type: 'array', items: { type: 'string' }, description: 'Entries to delete (name or key)' },
      delete: { type: 'boolean', description: 'Delete the whole lorebook (asks first)' },
    },
    ['lorebook'],
  ),
  fn(
    'picture_settings',
    "How a picture was drawn – e.g. the reference picture the user sent for a character – so roleplay pictures drawn on this phone can match its style. Reads the settings drawing apps keep inside a picture (prompt, negative prompt, model, LoRAs, seed, sampler: A1111/Forge, ComfyUI, NovelAI, InvokeAI, Fooocus, Civitai downloads, pictures made on this phone) and says which of its model and LoRAs this phone has. A picture without settings (a screenshot, or one a site or app saved again) gets its art style described instead. Then keep what fits in the character's look (look.style; look.model and look.loras only from this phone) with save_character or edit_persona.",
    { image: { ...IMAGE_ARG, description: '1 = the most recent picture the user sent in this chat (default), 2 = the one before…' }, image_path: { type: 'string', description: 'Or a picture file: a workspace path, /phone/<path> or an absolute shell path' } },
  ),
  fn('list_personas', "List the user's existing personas and roleplay characters (id, name, kind, whether built-in, description). Call this before creating or changing one so you update the right thing instead of making a copy.", {}),
  fn(
    'read_persona',
    "Read one existing persona or character in full (system prompt, or the whole card and lorebook) by name or id, e.g. to improve it. With picture: true you also see its picture (the full card art, or its avatar) – to describe it, write a greeting or description that fits it, or compare it with a new one.",
    { persona: { type: 'string', description: 'Name or id' }, picture: { type: 'boolean', description: 'Also look at its picture (card art or avatar)' } },
    ['persona'],
  ),
  fn(
    'save_character',
    'Create a roleplay character for the user. Give the finished SillyTavern/Chub character card as JSON (chara_card_v2: {spec, spec_version, data:{name, description, personality, scenario, first_mes, mes_example, alternate_greetings, system_prompt, post_history_instructions, creator_notes, tags, character_book}}). An embedded character_book becomes the character\'s lorebook. The user is asked to approve first; it appears in their Roleplay list. To change a character later, call save_character again – a same-named character is updated only if the user agrees to add it as a new copy.',
    { card: { type: 'object', description: 'The character card JSON (a JSON string also works)' }, replace: { type: 'string', description: 'To CHANGE an existing character instead of adding a new one: its name or id (see list_personas). Its card is replaced and its lorebook updated; the picture stays unless you pass image or image_path.' }, image: IMAGE_ARG, image_path: IMAGE_PATH_ARG, look: LOOK_ARG, ...TOOLS_ARGS },
    ['card'],
  ),
  fn(
    'save_lorebook',
    'Create a lorebook (world info) for the user from SillyTavern/Chub world-info JSON ({entries:[{keys:[...], content, comment, constant, insertion_order, position,…}]}) or a card-style character_book. Optionally attach it to a character or persona by name. The user is asked to approve first.',
    {
      name: { type: 'string' },
      lorebook: { type: 'object', description: 'The lorebook JSON (a JSON string also works)' },
      attach_to: { type: 'string', description: 'Optional: name of a character/persona to attach this lorebook to' },
    },
    ['name', 'lorebook'],
  ),
  fn('read_stage', 'Stages: small pages in a panel above a roleplay chat that follow the story (meters, a map, dice, a mini-game). Without a name: the rules a page must keep to and the stages there are – call it before writing one. With a name: its page.', { name: { type: 'string', description: 'Name or id' } }),
  fn(
    'save_stage',
    'Make a stage for roleplay chats, or change one (replace). Give html (the whole page) or, to change one, edits. The page is tried out first – start, one reply, reopened – and you get what it showed, saved and told; with mistakes it is not saved. Then the user is asked. With attach_to every new chat with that character starts with it.',
    {
      name: { type: 'string' },
      html: { type: 'string', description: 'The page, as read_stage says' },
      replace: { type: 'string', description: 'Name or id of the stage to change' },
      edits: { type: 'array', items: { type: 'object', properties: { old_text: { type: 'string' }, new_text: { type: 'string' } }, required: ['old_text', 'new_text'] }, description: 'With replace, instead of html: exact, unique pieces to swap' },
      attach_to: { type: 'string', description: 'Name or id of the roleplay character' },
      test_reply: { type: 'string', description: 'A reply to try it with' },
      test_data: { type: 'object', description: "What that reply's <stage> block holds, e.g. {\"trust\": 2}" },
    },
    ['name'],
  ),
  fn(
    'save_persona',
    'Create a chat persona (an assistant with its own system prompt) for the user, or UPDATE an existing one – yours or a built-in like the Persona Maker – when a persona with that name (or the id you pass) already exists; it is changed in place, never copied. Use list_personas / read_persona first when the user asks to change something. The user is asked to approve first. Write the prompt in second person ("You are …"), concrete about role, tone, what to do and not do.',
    {
      name: { type: 'string' },
      id: { type: 'string', description: 'Optional: id of the existing persona to update (from list_personas)' },
      prompt: { type: 'string', description: 'The system prompt' },
      description: { type: 'string', description: 'One line shown in the persona list' },
      emoji: { type: 'string', description: 'One emoji for the avatar' },
      ...TOOLS_ARGS,
      image: IMAGE_ARG,
      image_path: IMAGE_PATH_ARG,
      look: LOOK_ARG,
    },
    ['name', 'prompt'],
  ),
];

export const creatorPrompt = () =>
  '- Before changing something the user already has (a persona, a character, even the Persona Maker itself), call list_personas and read_persona, then change it in place – for a small change use edit_persona / edit_lorebook (only what changes; the rest stays exactly as it is), and save_persona / save_character with replace only to rewrite it completely. Never make a second copy. When roleplay replies come out wrong (too long, too short, out of character), test_roleplay_reply shows a real reply from the character with a preset and what shapes its length; change one thing, then test again with the same message. You can create things for the user: save_character (a full roleplay character card with its lorebook), save_lorebook, and save_persona (a chat assistant). Give each one only the tools it needs with tools/toolset (and single tools with add_tools / remove_tools – e.g. a light persona that keeps only memory) – a roleplay character usually needs none or just web, which keeps its prompt small. To give one a picture: image: 1 for the picture the user sent last, or image_path for a file you made or cropped (workspace path, /phone/<path> or a shell path) – also with edit_persona. To show pictures inside a greeting, the description or the creator\'s notes (shown in the chat and on the character\'s page, never sent to a model), write ![caption](path) – or <img src="path"> in a designed HTML text – with the same kinds of path: on saving, the app keeps a copy of each picture and the text then points at card-pic:…; keep those addresses as they are when you edit the text. When the user sends a reference picture for a character (or asks for pictures in a style), call picture_settings on it: it reads the prompt, model and LoRAs it was drawn with, or gets its art style described; then keep the style (and the character\'s appearance) in its look, so pictures drawn in roleplay match it. Each asks the user to approve, so make the real thing and call the tool rather than pasting it into chat. For a big character, keep each call small: save_character with the card (a short lorebook at most), then save_lorebook with attach_to for a large one – one huge call can get cut off and fail. A card with more than one character (a duo, a family, a party): the main character\'s features go in look.appearance and each of the others gets a row in look.cast (name, aliases – the titles and other names the story calls them, e.g. Captain Ashby for Sasen Ashby – appearance as image-model words, optionally their own loras and seed, and up to 12 pictures of them with add_pictures – a picture the user sent, or a file you made) – set with edit_persona or save_character; to change, rename or take out someone already in the cast, or add or remove one of their pictures, use look.cast_changes with just that person – never resend the whole cast for it; their looks do not go into the description. If the user has creation skills (character-sheet, lorebook, scenario, initial-message, example-dialogue…), load them with use_skill first.\n- When the user wants a new ability from an MCP server (GitHub, a database, a service), use manage_mcp: search the registry, add the server (they approve it), then test it; switch off tools they will not need. Tokens and secret values are never yours to set – ask them to enter those in Settings › Connections › MCP servers.';

const asObject = (v, what) => {
  let x = v;
  if (typeof x === 'string') {
    try {
      x = JSON.parse(x.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      throw new Error(`${what} is not valid JSON`);
    }
  }
  if (!x || typeof x !== 'object') throw new Error(`${what} must be a JSON object`);
  return x;
};
const entryCount = (b) => (Array.isArray(b?.entries) ? b.entries.length : Object.keys(b?.entries || {}).length);

/**
 * The picture asked for, as a data URL; null when none was. image_path: a file the model made or changed (a crop, a
 * make_image result…), read as show_image reads one (decision 311); image: the n-th picture the user sent.
 */
async function pickImage(args, ctx, deps = {}) {
  const path = String(args.image_path || '').trim();
  if (path) {
    if (!deps.imageFile) throw new Error('A picture file cannot be used here – use image (a picture the user sent) instead.');
    return await deps.imageFile(path);
  }
  if (args.image == null || args.image === false) return null;
  const n = Math.max(1, Number(args.image) || 1);
  const url = ctx.userImage?.(n);
  if (!url) throw new Error(`The user has not sent ${n === 1 ? 'an image' : `${n} images`} in this chat – leave out "image", or ask them to send one.`);
  return url;
}

/** How the picture is named to the user (asking) or the model (the result). */
const picLabel = (args, told = false) => (String(args.image_path || '').trim() ? `the picture ${String(args.image_path).trim().split('/').pop()}` : told ? 'the picture they sent' : 'the picture you sent');

// the texts that can show pictures from files (decision 430): what the user reads – greetings, description, notes
const CARD_PIC_FIELDS = ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes', 'alternate_greetings'];
const PERSONA_PIC_FIELDS = ['description', 'greeting', 'alternate_greetings'];
/**
 * The local pictures in obj's texts (those that differ from before): read and kept, the texts changed in place to
 * point at the kept copies. → [{ hash, url, path, caption }] to store once the user agrees.
 */
async function textPics(obj, fields, deps, before = {}) {
  if (!obj) return [];
  const texts = {};
  for (const f of fields) if (obj[f] != null && JSON.stringify(obj[f]) !== JSON.stringify(before[f])) texts[f] = obj[f];
  const r = await keepTextPics(texts, deps.imageFile);
  Object.assign(obj, r.texts);
  return r.pics;
}
const picsLabel = (pics) => (pics.length ? `${pics.length === 1 ? 'a picture' : `${pics.length} pictures`} in its texts (${pics.map((p) => p.path.split('/').pop()).join(', ')})` : '');
async function storePics(ctx, pics) {
  if (!pics.length) return;
  if (!ctx.creator.textPics) throw new Error('Pictures in texts cannot be kept here.');
  await ctx.creator.textPics(pics);
}

/**
 * The look asked for (decision 431), checked: a model or LoRA must be one this phone has (by id, file or a close name),
 * else an error that lists what it has. → the fields to change ("" clears), or null when none.
 */
function planLook(v, ctx) {
  if (v == null) return null;
  const x = asObject(v, 'look');
  const out = {};
  const choices = ctx.creator.imageChoices?.() || null;
  const text = (k) => (x[k] == null ? undefined : String(x[k]));
  if (text('appearance') !== undefined || text('words') !== undefined) out.words = text('appearance') ?? text('words');
  for (const k of ['style', 'negative', 'shape']) if (text(k) !== undefined) out[k] = text(k);
  // decision 753: the whole list; [] or "" clears it. What was not kept is said
  const outfits = (list, where) => {
    if (list === '') return [];
    if (!Array.isArray(list)) throw new Error(`${where} must be a list of {name, words, when?}`);
    const kept = cleanOutfits(list.map((o) => ({ name: o?.name, words: o?.words ?? o?.appearance ?? o?.clothes, when: o?.when })));
    if (list.length && !kept.length) throw new Error(`${where}: each needs a name and words – nothing was changed`); // (not: none, which clears them)
    if (kept.length < list.length) (out.lookNotes ||= []).push(`${where}: ${kept.length} of ${list.length} kept (up to ${MAX_OUTFITS}, each with a name and words)`);
    return kept;
  };
  if (x.outfits != null) out.outfits = outfits(x.outfits, 'look.outfits');
  if (x.seed !== undefined) out.seed = x.seed === null ? '' : x.seed;
  if (x.size != null) out.size = x.size;
  if (x.model != null) {
    const m = String(x.model).trim();
    const list = choices?.models || [];
    const hit = m && (list.find((c) => c.id === m || c.name.toLowerCase() === m.toLowerCase()) || list.find((c) => sameName(c.name, m) || sameName(c.id, m)));
    if (m && !hit) throw new Error(`No image model "${m}" on this phone – ${list.length ? `it has: ${list.map((c) => `${c.name} (${c.id})`).join(', ')}` : 'it has none yet'}. Leave out model to draw with the Image Studio's.`);
    out.model = hit ? hit.id : '';
  }
  if (x.expressions != null) {
    if (x.expressions !== '' && !Array.isArray(x.expressions)) throw new Error('look.expressions must be a list of {name, draw, cues}');
    out.expressions = cleanExpressions(x.expressions || []);
    if (Array.isArray(x.expressions) && x.expressions.length && !out.expressions.length) throw new Error('look.expressions: each needs a name (one word) and draw or cues');
  }
  const lib = (choices?.loras || []).filter((l) => !l.why);
  const loraPicks = (list, where) => {
    if (!Array.isArray(list)) throw new Error(`${where} must be a list of {file, strength}`);
    if (list.length > 4) (out.lookNotes ||= []).push(`${where}: kept the first 4 of ${list.length} LoRAs (4 slots)`);
    return list.slice(0, 4).map((l) => {
      const f = String(l?.file || l?.name || '').trim();
      const hit = lib.find((c) => c.file === f) || lib.find((c) => sameName(c.file, f));
      if (!hit) throw new Error(`No LoRA "${f}" on this phone – ${lib.length ? `it has: ${lib.map((c) => c.file).join(', ')}` : 'it has none'}. Leave it out.`);
      return { file: hit.file, strength: Number(l.strength ?? l.weight ?? 1) };
    });
  };
  if (x.loras != null) out.loras = loraPicks(x.loras, 'look.loras');
  // decision 522: the other characters in the card
  if (x.cast != null) {
    if (x.cast !== '' && !Array.isArray(x.cast)) throw new Error('look.cast must be a list of {name, appearance, loras?, seed?, negative?}');
    out.cast = cleanCast((x.cast || []).map((r, i) => ({ name: r?.name, aliases: r?.aliases, words: r?.appearance ?? r?.words, ...(r?.loras != null ? { loras: loraPicks(r.loras, `look.cast[${i}].loras`) } : {}), seed: r?.seed, negative: r?.negative })));
    // (a row that says nothing of outfits keeps the ones it has: setLook)
    for (const row of out.cast) {
      const r = x.cast.find((o) => String(o?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40) === row.name);
      if (r?.outfits != null) row.outfits = outfits(r.outfits, `look.cast ${row.name}: outfits`);
    }
    if (Array.isArray(x.cast) && x.cast.length && !out.cast.length) throw new Error('look.cast: each needs a name (2 letters or more)');
    // decision 529: rows left out (no name, the same name twice) are said
    if (Array.isArray(x.cast) && out.cast.length < x.cast.length) {
      const seen = new Set();
      const left = x.cast
        .map((r, i) => {
          const n = String(r?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
          if (n.length < 2) return `row ${i + 1} (no name)`;
          if (seen.has(n.toLowerCase())) return `row ${i + 1} ("${n}" a second time)`;
          seen.add(n.toLowerCase());
          return seen.size > 100 ? `row ${i + 1} (over 100)` : '';
        })
        .filter(Boolean);
      (out.lookNotes ||= []).push(`cast: ${out.cast.length} of ${x.cast.length} rows kept – left out: ${left.join(', ')}`);
    }
    // decision 527: pictures to add or take out – the adding is read after (pickImage is async), in castPictures
    const ops = (Array.isArray(x.cast) ? x.cast : [])
      .map((r) => ({ name: String(r?.name || '').trim(), add: castPicsAsked(r).slice(0, 12), remove: Array.isArray(r?.remove_pictures) ? r.remove_pictures.map(Number).filter((n) => n >= 1) : [], main: Number(r?.main_picture) || 0 }))
      .filter((o) => o.name && (o.add.length || o.remove.length || o.main));
    if (ops.length) out.castPics = ops;
    // what the tool did not use is said in the result (decision 528: an agent on the old schema guessed six names for
    // the picture, all ignored without a word, and could not tell whether any had worked)
    const ignored = [...new Set((Array.isArray(x.cast) ? x.cast : []).flatMap((r) => Object.keys(r || {}).filter((k) => !CAST_KEYS.has(k))))];
    if (ignored.length) out.castIgnored = ignored;
  }
  // decision 529: one cast member at a time – only what is given changes
  if (x.cast_changes != null) {
    if (!Array.isArray(x.cast_changes)) throw new Error('look.cast_changes must be a list of {name, …the fields to change}');
    const changes = [];
    for (const [i, r] of x.cast_changes.entries()) {
      const name = String(r?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (name.length < 2) throw new Error(`look.cast_changes[${i}]: name is required (who to change)`);
      if (r.remove === true) {
        changes.push({ name, remove: true });
        continue;
      }
      const set = {};
      if (r.appearance != null || r.words != null) set.words = String(r.appearance ?? r.words).replace(/\s+/g, ' ').trim().slice(0, 600);
      if (r.outfits != null) set.outfits = outfits(r.outfits, `look.cast_changes[${i}].outfits`);
      if (r.negative != null) set.negative = String(r.negative).replace(/\s+/g, ' ').trim().slice(0, 300);
      if (r.aliases != null) set.aliases = cleanAliases(r.aliases, r.rename_to || name); // decision 530
      if (r.seed !== undefined) set.seed = r.seed === null || r.seed === '' ? undefined : r.seed;
      if (r.loras != null) set.loras = r.loras === '' ? [] : loraPicks(r.loras, `look.cast_changes[${i}].loras`);
      const rename = r.rename_to != null ? String(r.rename_to).replace(/\s+/g, ' ').trim().slice(0, 40) : '';
      if (r.rename_to != null && rename.length < 2) throw new Error(`look.cast_changes[${i}].rename_to: a name of 2 letters or more`);
      const add = castPicsAsked(r).slice(0, 12);
      const remove = Array.isArray(r.remove_pictures) ? r.remove_pictures.map(Number).filter((n) => n >= 1) : [];
      const main = Number(r.main_picture) || 0;
      changes.push({ name, set, ...(rename ? { rename } : {}), ...(add.length || remove.length || main ? { pics: { add, remove, main } } : {}) });
      const unused = Object.keys(r).filter((k) => !CHANGE_KEYS.has(k));
      if (unused.length) out.castIgnored = [...new Set([...(out.castIgnored || []), ...unused])];
    }
    if (changes.length) out.castChanges = changes;
  }
  return Object.keys(out).length ? out : null;
}

/** The fields of a cast row the tool reads – the schema's, and the names an agent guesses for a picture (decision 528). */
const PIC_ALIASES = ['add_pictures', 'pictures', 'images', 'image_paths', 'image', 'image_path', 'imagePath', 'picture', 'avatar', 'portrait', 'photo', 'path', 'file'];
const CAST_KEYS = new Set(['name', 'aliases', 'appearance', 'words', 'outfits', 'loras', 'seed', 'negative', 'remove_pictures', 'main_picture', ...PIC_ALIASES]);
const CHANGE_KEYS = new Set([...CAST_KEYS, 'rename_to', 'remove']);
/** A cast row's pictures to add, under any of those names: a path is a file, a number a picture the user sent. */
function castPicsAsked(r) {
  const list = [];
  for (const k of PIC_ALIASES) {
    const v = r?.[k];
    if (v == null || v === '' || v === false) continue;
    for (const a of Array.isArray(v) ? v : [v]) {
      if (typeof a === 'string' && a.trim()) list.push({ image_path: a.trim() });
      else if (typeof a === 'number' && a >= 1) list.push({ image: a });
      else if (a && typeof a === 'object' && (a.image_path || a.path || a.image != null)) list.push(a.image_path || a.path ? { image_path: String(a.image_path || a.path) } : { image: Number(a.image) || 1 });
    }
  }
  return list;
}
/** What a look's cast pictures did, for the result. */
const castPicsDone = (look) =>
  (look?.castPics?.length ? ` Cast pictures: ${look.castPics.map((o) => `${o.name}${o.add.length ? ` +${o.add.length}` : ''}${o.remove.length ? ` −${o.remove.length}` : ''}${o.main ? ` (main: ${o.main})` : ''}`).join('; ')} – read_persona shows each one's count.` : '') +
  (look?.lookNotes?.length ? ` Note: ${look.lookNotes.join('; ')}.` : '') +
  (look?.castIgnored?.length ? ` Not used (no such cast field): ${look.castIgnored.join(', ')}. A cast row takes name, aliases, appearance, outfits, loras, seed, negative, add_pictures [{ image_path } or { image: n }], remove_pictures, main_picture.` : '');

/** Decision 527: the pictures a look's cast adds, read (a picture the user sent, or a file) – before the user is asked. */
async function castPictures(look, ctx, deps) {
  const read = (list) => Promise.all(list.map((a) => pickImage({ image: a?.image ?? (a?.image_path ? undefined : 1), image_path: a?.image_path }, ctx, deps)));
  for (const op of look?.castPics || []) op.add = await read(op.add);
  for (const ch of look?.castChanges || []) if (ch.pics) ch.pics.add = await read(ch.pics.add);
  return look;
}
/** What cast_changes does, in words – for the question and the result. had: the cast's names now (to say added / not there). */
function castChangesText(look, had) {
  if (!look?.castChanges?.length) return '';
  const known = new Set((had || []).map((n) => String(n).toLowerCase()));
  const words = { words: 'appearance', outfits: 'outfits', negative: 'leave out', seed: 'seed', loras: 'LoRAs', aliases: 'other names' };
  return look.castChanges
    .map((c) => {
      const there = !had || known.has(c.name.toLowerCase());
      if (c.remove) return there ? `${c.name} taken out` : `${c.name} – not in the cast, nothing to take out`;
      const bits = [...Object.keys(c.set).map((k) => words[k] || k), c.rename ? `renamed ${c.rename}` : '', c.pics?.add.length ? `+${c.pics.add.length} picture${c.pics.add.length === 1 ? '' : 's'}` : '', c.pics?.remove.length ? `−${c.pics.remove.length} picture${c.pics.remove.length === 1 ? '' : 's'}` : '', c.pics?.main ? `main picture ${c.pics.main}` : ''].filter(Boolean);
      return `${c.name}${there ? '' : ' added (not in the cast before)'}${bits.length ? ` (${bits.join(', ')})` : ''}`;
    })
    .join('; ');
}
const outfitsText = (list) => list.map((o, i) => `${o.name}${i ? '' : ' (default)'}${o.when ? `, ${o.when}` : ''}: ${(o.words || '').slice(0, 120)}`).join('; ');
const LOOK_NAMES = { words: 'appearance', outfits: 'outfits', style: 'art style', negative: 'leave out', model: 'model', loras: 'LoRAs', seed: 'seed', shape: 'shape', size: 'size', expressions: 'own expressions', cast: 'cast', castPics: 'cast pictures', castChanges: 'cast changes' };
const lookLabel = (look) => (look ? `look (${Object.keys(look).filter((k) => k !== 'castIgnored' && k !== 'lookNotes').map((k) => LOOK_NAMES[k] || k).join(', ')})` : '');
const lookShown = (look) => (look?.style ? `\n\nArt style: ${look.style.slice(0, 300)}` : '') + (look?.words ? `\n\nAppearance: ${look.words.slice(0, 300)}` : '') + (look?.outfits?.length ? `\n\nOutfits: ${outfitsText(look.outfits)}` : '') + (look?.expressions?.length ? `\n\nOwn expressions: ${look.expressions.map((o) => o.name).join(', ')}` : '') + (look?.cast?.length ? `\n\nCast: ${look.cast.map((c) => `${c.name}${c.words ? ` – ${c.words.slice(0, 120)}` : ''}${c.outfits?.length ? ` (outfits: ${c.outfits.map((o) => o.name).join(', ')})` : ''}`).join('; ')}` : '') + (look?.castPics?.length ? `\n\nCast pictures: ${look.castPics.map((o) => `${o.name}${o.add.length ? ` +${o.add.length}` : ''}${o.remove.length ? ` −${o.remove.length}` : ''}${o.main ? ` (main: ${o.main})` : ''}`).join('; ')}` : '');

/** The picture picture_settings reads: its own bytes (the file as sent, settings and all) → { bytes, label, url?, path? } */
async function pictureSource(args, ctx, deps) {
  const path = String(args.image_path || '').trim();
  if (path) {
    if (!deps.imageBytes) throw new Error('A picture file cannot be read here – use image (a picture the user sent) instead.');
    return { bytes: await deps.imageBytes(path), label: path.split('/').pop(), path };
  }
  const n = Math.max(1, Number(args.image) || 1);
  const url = ctx.userImage?.(n);
  if (!url) throw new Error(`The user has not sent ${n === 1 ? 'a picture' : `${n} pictures`} in this chat – ask them to send it, or give image_path.`);
  // the file as attached is kept in the chat's files (the model is shown a smaller copy, without its settings)
  const kept = ctx.userImagePath?.(n);
  if (kept && deps.imageBytes) {
    const bytes = await deps.imageBytes(kept).catch(() => null);
    if (bytes) return { bytes, label: kept.split('/').pop(), url, sent: true };
  }
  return { bytes: bytesFromB64(url.split(',')[1] || ''), label: 'the picture they sent', url, sent: true, copy: true };
}

/** What the phone has of a picture's model and LoRAs. */
function onPhone(set, choices) {
  const models = choices?.models || [];
  const lib = (choices?.loras || []).filter((l) => !l.why);
  const m = set.model ? models.find((c) => sameName(c.name, set.model) || sameName(c.id, set.model)) : null;
  const lines = [];
  if (set.model) lines.push(`Model: ${set.model}${m ? ` – on this phone as ${m.name} (${m.id})` : ' – not on this phone'}`);
  for (const l of set.loras || []) {
    const hit = lib.find((c) => sameName(c.file, l.name));
    lines.push(`LoRA: ${l.name} at ${l.weight}${hit ? ` – on this phone as ${hit.file}` : ' – not on this phone'}`);
  }
  lines.push(models.length ? `This phone draws with: ${models.map((c) => `${c.name} (${c.id}${c.style ? `, ${c.style}` : ''})`).join('; ')}${lib.length ? `. Its LoRAs: ${lib.map((c) => c.file).join(', ')}` : ''}.` : 'No image model is on this phone yet (the user downloads one in On-device models › Image), so only the words can be kept for now.');
  return lines;
}

const STYLE_ASK = 'Describe only the art style of this picture, as one line of comma-separated words an image model understands: the medium (anime, digital painting, watercolor, 3d render, photo…), rendering and shading, line work, colours, lighting, detail and quality words, and an artist-like or era style if it is clear. Leave out the people, their clothes and what happens.';

/** A "not found" the model can act on: what matched, or what exists. */
function lookupError(q, found, ctx, wantCharacter) {
  if (found?.ambiguous) return `"${q}" matches several: ${found.ambiguous.join(', ')}. Use the exact name or the id from list_personas.`;
  if (found && !found.character && wantCharacter) return `"${found.name}" is a chat persona, not a roleplay character – change it with save_persona.`;
  const other = wantCharacter && ctx.creator.find(q, 'persona');
  const hint = other && !other.ambiguous ? ` (There is a chat persona called "${other.name}" – change that one with save_persona; to turn it into a roleplay character leave out "replace".)` : '';
  const names = ctx.creator.list().filter((p) => (wantCharacter ? p.kind === 'character' : true)).map((p) => `${p.name} (${p.id})`).slice(0, 40);
  return `No ${wantCharacter ? 'character' : 'persona'} called "${q}". Existing${wantCharacter ? ' characters' : ''}: ${names.join('; ') || 'none'}. Use one of these, or leave out "replace" to add a new one.${hint}`;
}

/** The persona asked for, read – or an error that lists what fits (several) or what exists (none), decision 270. */
function readPersona(ctx, q) {
  const p = ctx.creator.read(String(q || ''));
  if (p) return p;
  const found = ctx.creator.find?.(String(q || ''));
  if (found?.ambiguous) throw new Error(`"${q}" fits several: ${found.ambiguous.join('; ')}. Use the exact name or the id.`);
  const names = ctx.creator.list().map((x) => `${x.name} (${x.id})`);
  throw new Error(`No persona or character called "${q}". ${names.length > 40 ? `The first 40 of ${names.length}` : 'There are'}: ${names.slice(0, 40).join('; ') || 'none'}${names.length > 40 ? ' – list_personas shows them all' : ''}.`);
}

/** Long JSON, cut with a marker that says so (it was cut silently, in the middle of a field). */
const cutText = (text, max = 24000) => (text.length > max ? `${text.slice(0, max)}\n… [cut: ${text.length - max} more characters – ask for one field, e.g. read_persona and then edit_persona with only what changes]` : text);

/** Tool groups and tools you switched off for the persona of THIS chat stay off: the assistant may take more away, not switch them on (decision 699). */
function notOwn(ctx, p, args) {
  const open = ctx.creator.opens?.(ctx.convId, p.id, !args ? { gone: true } : { toolset: Array.isArray(args.toolset) ? args.toolset.filter((g) => GROUPS.includes(g)) : undefined, toolPicks: picksArg(args), toolKits: kitsArg(args) }) || [];
  if (open.length) throw new Error(`Not changed: “${p.name}” is the persona of this chat, and the user switched this off for it: ${open.join('; ')}. Only the user can switch it on: Personas › ${p.name} › 🛠 Tools. Leave toolset, add_tools, remove_tools and tool_kits out to change the rest.`);
}

async function approve(ctx, summary, yes = 'Add it') {
  if (!ctx.ask) throw new Error('Creating things needs your approval, which is not available here.');
  ctx.onStatus?.('waiting for your approval…');
  const answer = await ctx.ask(summary, [yes, 'Not now'], ctx.signal);
  return answer === yes ? null : answer;
}
const declined = (answer) => ({ ok: false, result: `The user said no (${answer}). Ask what to change, then try again.`, display: { error: 'declined' } });

/** read_stage and save_stage (decision 576): ctx.creator.stages() = { rules, list, read, try, save, max }. */
async function runStageTool(name, args, ctx) {
  const host = ctx.creator?.stages?.();
  if (!host) return { ok: false, result: 'Stages are not available here.', display: { error: 'unavailable' } };
  const list = host.list();
  const find = (q) => {
    const w = String(q).trim().toLowerCase();
    const hits = list.filter((s) => s.id.toLowerCase() === w).concat(list.filter((s) => s.name.toLowerCase() === w));
    if (hits.length === 1 || hits[0]?.id.toLowerCase() === w) return hits[0];
    throw new Error(hits.length ? `Several stages are called "${q}": ${hits.map((s) => s.id).join(', ')}. Use the id.` : `No stage "${q}". There are: ${list.map((s) => `${s.name} (${s.id})`).join('; ')}.`);
  };
  if (name === 'read_stage') {
    if (!String(args.name || '').trim()) return { ok: true, result: `${host.rules}\n\nThe stages there are:\n${list.map((s) => `- ${s.name} (${s.id})${s.ready ? ' – ready-made, a good example to read' : ''}${s.users.length ? ` – new chats with ${s.users.join(', ')} start with it` : ''}`).join('\n')}`, display: { path: 'stages' } };
    const s = find(args.name);
    return { ok: true, result: `Stage “${s.name}” (${s.id}):\n${host.read(s.id)}`, display: { path: s.name } };
  }
  const title = String(args.name || '').trim().slice(0, 40);
  if (!title) throw new Error('name is required');
  const old = args.replace ? find(args.replace) : null;
  if (!old && list.some((s) => s.name.toLowerCase() === title.toLowerCase())) throw new Error(`There is a stage called "${title}" already. To change it pass replace: "${title}"; else choose another name.`);
  let html = String(args.html || '').trim();
  if (args.edits?.length) {
    if (!old || html) throw new Error('edits go with replace, and without html');
    html = host.read(old.id);
    for (const [i, e] of args.edits.entries()) {
      const n = e?.old_text ? html.split(e.old_text).length - 1 : 0;
      if (n !== 1) throw new Error(`Edit ${i + 1}: old_text is ${n ? `in the page ${n} times – give more of it` : 'not in the page – read it with read_stage'}. Nothing was changed.`);
      html = html.replace(e.old_text, () => String(e.new_text ?? ''));
    }
  }
  if (!html && old) html = host.read(old.id); // only a new name, or a character
  if (!html) throw new Error('html is required: the page (read_stage without a name has the rules)');
  if (html.length > host.max) throw new Error(`The page is too long: ${html.length} characters, at most ${host.max}`);
  let who = null;
  if (args.attach_to) {
    who = ctx.creator.find(String(args.attach_to), 'character');
    if (!who || who.ambiguous) throw new Error(lookupError(args.attach_to, who, ctx, true));
  }
  ctx.onStatus?.('trying it out…');
  const t = await host.try(html, { text: args.test_reply ? String(args.test_reply) : undefined, data: args.test_data ?? null });
  if (t.errors.length) return { ok: false, result: `Not saved: the page has mistakes when it runs:\n${t.errors.map((e) => `- ${e}`).join('\n')}\nFix them and save again.`, display: { error: 'mistakes in the page' } };
  if (!/stage\s*\.\s*on\s*\(/.test(html)) return { ok: false, result: 'Not saved: the page never calls stage.on, so it would not follow the chat. read_stage without a name has the rules.', display: { error: 'does not follow the chat' } };
  const no = await approve(ctx, `${old ? `Change the stage “${old.name}”${old.name !== title ? ` (new name: “${title}”)` : ''}` : `Add the stage “${title}”`}${who ? ` and start new chats with ${who.name} with it` : ''}?${old?.users.length ? `\n\nUsed by ${old.users.join(', ')}.` : ''}`, old ? 'Change it' : 'Add it');
  if (no) return declined(no);
  const r = host.save({ id: old?.id, name: title, html, personaId: who?.id });
  const seen = (s) => `showed ${JSON.stringify(s.shown.slice(0, 400))}${s.tell !== undefined ? `, told the character ${JSON.stringify(s.tell.slice(0, 300))}` : ''}`;
  return {
    ok: true,
    result: `${old ? 'Changed' : 'Added'} the stage “${title}” (${r.id})${who ? `; new chats with ${who.name} start with it` : ''}. In a chat already begun the user picks it in ⋮ › More › Stage.\nTried out: at the start it ${seen(t.start)}. After a reply it ${seen(t.reply)}, saved ${JSON.stringify(t.reply.state).slice(0, 400)}. Reopened it ${seen(t.restore)}.${t.reply.state == null ? ' It saved nothing: fine only if it keeps nothing.' : ''}`,
    display: { path: title },
  };
}

/** roleplay_presets (decision 261): ctx.presets = { settings(), standard(), save(list, defaultId), models() }. */
async function runPresetTool(args, ctx) {
  const host = ctx.presets;
  if (!host) return { ok: false, result: 'Roleplay presets are not available here.', display: { error: 'unavailable' } };
  const s = host.settings();
  const action = String(args.action || '');
  if (action === 'list') {
    const l = presetList(s);
    const def = s.rpPresetId || '';
    const lines = [`standard · Standard (the Roleplay page's own settings)${def ? '' : ' · default'}`, ...l.map((p) => `${p.id} · ${p.name}${p.id === def ? ' · default' : ''}${p.model ? ` · model ${p.model}` : ''}`)];
    return { ok: true, result: lines.join('\n'), display: { path: String(l.length) } };
  }
  if (action === 'read') {
    if (/^(standard)?$/i.test(String(args.preset || '').trim())) return { ok: true, result: cutText(JSON.stringify(presetView({ name: 'Standard', ...host.standard() }), null, 1)), display: { path: 'Standard' } };
    const p = findPreset(presetList(s), args.preset);
    if (!p) throw new Error(`No preset “${args.preset}” – call list first`);
    if (p.ambiguous) throw new Error(`More than one preset matches: ${p.ambiguous.join(', ')} – give its id`);
    return { ok: true, result: cutText(JSON.stringify(presetView(p, host.standard()), null, 1)), display: { path: p.name } };
  }
  const plan = planPresetChange(s, action, args, { standard: host.standard() });
  const yes = action === 'delete' ? 'Delete it' : action === 'create' ? 'Make it' : 'Change it';
  const no = await approve(ctx, plan.summary, yes);
  if (no) return declined(no);
  host.save(plan.list, plan.defaultId);
  const model = action !== 'delete' && args.set?.model && host.models && !host.models().some((m) => m.id === args.set.model) ? ` Note: the model “${args.set.model}” is not in the user's model list now, so chats keep their own model.` : '';
  return { ok: true, result: plan.result + model, display: { path: args.name || args.preset || '' } };
}

/** test_roleplay_reply (decision 387): ctx.rpTest(opts, signal, onStatus) makes the reply (engine.js hooks.rpTest). */
async function runRpTest(args, ctx) {
  if (!ctx.rpTest || !ctx.creator) return { ok: false, result: 'Testing roleplay replies is not available here.', display: { error: 'unavailable' } };
  const q = String(args.character || '').trim();
  const found = ctx.creator.find(q);
  if (!found || found.ambiguous) throw new Error(lookupError(q, found, ctx, false));
  let presetId;
  const pq = String(args.preset ?? '').trim();
  if (/^standard$/i.test(pq)) presetId = '';
  else if (pq) {
    const p = findPreset(presetList(ctx.presets?.settings?.() || {}), pq);
    if (!p) throw new Error(`No preset “${pq}” – roleplay_presets list shows them`);
    if (p.ambiguous) throw new Error(`More than one preset matches: ${p.ambiguous.join(', ')} – give its id`);
    presetId = p.id;
  }
  const history = Array.isArray(args.history) ? args.history.filter((h) => h && String(h.text || '').trim()).map((h) => ({ role: h.role === 'user' ? 'user' : 'char', text: String(h.text) })) : [];
  const r = await ctx.rpTest({ characterId: found.id, presetId, message: String(args.message || ''), history, modelId: String(args.model || '').trim(), runs: args.runs }, ctx.signal, ctx.onStatus);
  return { ok: !r.runs.every((x) => x.error), result: rpTestReport(r, args.show_prompt === true), display: { path: `${r.character} · ${r.preset}` } };
}

const MAX_REPLY = 6000;
/** The test's result as the model reads it: settings in effect, then each reply with its numbers, then hints. */
export function rpTestReport(r, showPrompt = false) {
  const L = [];
  const sampl = Object.entries(r.samplers || {}).map(([k, v]) => `${k} ${Array.isArray(v) ? JSON.stringify(v) : v}`).join(', ');
  L.push(`Test of ${r.character} with the preset "${r.preset}" – model ${r.model}${r.effort ? `, reasoning ${r.effort}` : ''}. Nothing was saved.`);
  if (r.by) L.push(`Made by ${r.by} on ${r.account}, in a one-off session: the prompt is what a new ${r.by} roleplay session gets (its session prompt, then the message with the roleplay context), so this is like the first reply of a new session. Later in a long chat ${r.by} also has every earlier message in its session.`);
  L.push(`Samplers sent: ${sampl || 'none (the model’s defaults)'}. Max reply length (max_tokens) from ${r.maxFrom}.`);
  const tr = Object.entries(r.trims || {}).filter(([, v]) => v).map(([k]) => k);
  if (tr.length) L.push(`Clean-up after the reply (the Roleplay page): ${tr.join(', ')} – the numbers below are for the reply as the user sees it.`);
  const c = r.card || {};
  L.push(`Card: greeting ${c.greetingWords} words${c.altGreetingWords?.length ? `, other greetings ${c.altGreetingWords.join('/')} words` : ''}; example replies ${c.exampleReplyWords?.length ? `${c.exampleReplyWords.join('/')} words` : 'none'}; description ${c.descriptionWords} words.`);
  const f = r.fields || {};
  L.push(`Preset prompts (words): main ${f.rpMain}, instructions after the chat ${f.rpPhi}, author's note ${f.rpNote}, prefill ${f.rpPrefill}. Prompt sent: ${r.prompt.parts} messages, about ${Math.round(r.prompt.chars / 4)} tokens.`);
  if (r.lengthSays?.length) {
    L.push('', 'Lines that speak about length:');
    for (const x of r.lengthSays) L.push(`- ${x.where}: “${x.line}”`);
  } else L.push('', 'Nothing in the preset or the card says how long a reply should be.');
  r.runs.forEach((x, i) => {
    L.push('', `--- Reply ${i + 1}${r.runs.length > 1 ? ` of ${r.runs.length}` : ''}: ${x.error ? `FAILED (${x.error})` : `${x.words} words, ${x.paragraphs} paragraph${x.paragraphs === 1 ? '' : 's'}, ${x.chars} characters`}${x.usage?.completion_tokens ? `, ${x.usage.completion_tokens} tokens` : ''}, ${(x.ms / 1000).toFixed(1)} s${x.thought ? `, plus ${x.thought} characters of thinking` : ''}`);
    if (x.finish === 'length') L.push(`It was CUT OFF at the max length (max_tokens ${x.maxTokens ?? r.samplers?.max_tokens ?? '?'}): the model wanted to write more. A lower max_tokens only cuts replies; to make them shorter, say so in the prompts.`);
    if (!x.error && x.rawWords !== x.words) L.push(`(The model wrote ${x.rawWords} words; the clean-up left ${x.words}.)`);
    const t = x.shown || '';
    L.push(t.length > MAX_REPLY ? `${t.slice(0, MAX_REPLY)}\n… [${t.length - MAX_REPLY} more characters]` : t || '(empty)');
  });
  const ok = r.runs.filter((x) => !x.error);
  if (ok.length > 1) L.push('', `Lengths: ${ok.map((x) => x.words).join(', ')} words.`);
  if (showPrompt) {
    const text = r.prompt.messages.map((m) => `[${m.role}]\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`).join('\n\n');
    L.push('', '=== The prompt sent ===', text.length > 30000 ? `${text.slice(0, 30000)}\n… [cut: ${text.length - 30000} more characters]` : text);
  }
  return L.join('\n');
}

export async function runCreatorTool(name, args, ctx, deps = {}) {
  if (name === 'roleplay_presets') return runPresetTool(args, ctx);
  if (name === 'test_roleplay_reply') return runRpTest(args, ctx);
  if (!ctx.creator) return { ok: false, result: 'Creating things is not available here.', display: { error: 'unavailable' } };
  if (name === 'list_personas') {
    const l = ctx.creator.list();
    return { ok: true, result: l.map((p) => `${p.id} · ${p.name} · ${p.kind}${p.builtin ? ' · built-in' : ''}${p.lorebook ? ` · lorebook: ${p.lorebook}` : ''}${p.description ? ` · ${p.description}` : ''}`).join('\n') || 'No personas.', display: { path: String(l.length) } };
  }
  if (name === 'read_persona') {
    const p = readPersona(ctx, args.persona);
    const text = cutText(JSON.stringify(p, null, 1));
    if (args.picture !== true) return { ok: true, result: text, display: { path: p.name } };
    // its picture too (decision 266): the full card art, else the avatar; for a model that cannot see pictures, a vision
    // model describes it (as view_images does)
    const pic = await ctx.creator.picture?.(p.id);
    if (!pic?.url) return { ok: true, result: `${text}\n\n[${p.name} has no picture – only an emoji avatar.]`, display: { path: p.name } };
    const bytes = bytesFromB64(pic.url.split(',')[1] || '');
    const label = `${p.name} – ${pic.kind}`;
    const url = deps.shrinkImage ? await deps.shrinkImage(bytes, /^data:image\/jpe?g/.test(pic.url) ? 'picture.jpg' : 'picture.png') : pic.url;
    const images = [{ path: label, url }];
    if (!ctx.vision) {
      if (!ctx.describeImages) return { ok: true, result: `${text}\n\n[It has a picture, but this model cannot see pictures and no vision model is available to describe it.]`, display: { path: p.name } };
      ctx.onStatus?.('describing its picture…');
      const d = await ctx.describeImages(images, `Describe this character picture of ${p.name} in detail: appearance, clothing, colours, pose, mood and style.`, ctx.signal);
      return { ok: true, result: `${text}\n\n[Its picture, described by ${d.model} since you cannot see pictures directly:]\n${d.text}`, display: { path: p.name } };
    }
    return { ok: true, result: `${text}\n\nIts picture (${label}) is shown to you in the next message.`, images, display: { path: p.name } };
  }
  if (name === 'picture_settings') {
    const src = await pictureSource(args, ctx, deps);
    const set = pictureSettings(src.bytes);
    const choices = ctx.creator.imageChoices?.() || null;
    const keep = 'To draw roleplay pictures like it, keep in the look (save_character / edit_persona look): style = its art-style words (medium, rendering, lighting, quality and artist-like words – not the character), appearance = the character\'s own features, and model / loras only from those this phone has.';
    if (set) {
      const lines = [`Settings kept in ${src.label} (${set.source}):`, `Prompt: ${set.prompt || '(none)'}`];
      if (set.negative) lines.push(`Negative prompt: ${set.negative}`);
      const more = [set.seed != null && `seed ${set.seed}`, set.steps && `${set.steps} steps`, set.sampler && `sampler ${set.sampler}`, set.schedule && `schedule ${set.schedule}`, set.cfg != null && `CFG ${set.cfg}`, set.width && set.height && `${set.width}×${set.height}`].filter(Boolean);
      if (more.length) lines.push(`Also: ${more.join(', ')}.`);
      lines.push(...onPhone(set, choices), '', keep, 'A seed only gives the same picture with the same model, so keep it only with a model the phone has.');
      return { ok: true, result: lines.join('\n'), display: { path: src.label } };
    }
    const none = `${src.label} keeps no drawing settings${src.copy ? ' (only the smaller copy you were shown was found – the file as sent is not in this chat\'s files)' : ' (a screenshot, or a picture an app or site saved again, loses them)'}.`;
    const phone = onPhone({ loras: [] }, choices).join('\n');
    if (ctx.vision) {
      if (src.sent) return { ok: true, result: `${none} Look at it (you were shown it in this chat) and write its art style as comma-separated image-model words.\n${phone}\n\n${keep}`, display: { path: src.label } };
      const url = deps.shrinkImage ? await deps.shrinkImage(src.bytes, src.path || 'picture.png') : null;
      if (url) return { ok: true, result: `${none} It is shown to you in the next message: write its art style as comma-separated image-model words.\n${phone}\n\n${keep}`, images: [{ path: src.label, url }], display: { path: src.label } };
    }
    if (ctx.describeImages) {
      ctx.onStatus?.('describing its style…');
      const url = src.url || (deps.shrinkImage ? await deps.shrinkImage(src.bytes, src.path || 'picture.png') : null);
      if (url) {
        const d = await ctx.describeImages([{ path: src.label, url }], STYLE_ASK, ctx.signal);
        return { ok: true, result: `${none} Its art style, described by ${d.model} (you cannot see pictures):\n${d.text}\n${phone}\n\n${keep}`, display: { path: src.label } };
      }
    }
    return { ok: true, result: `${none} This model cannot see pictures and no vision model is available to describe it – ask the user what style it is.\n${phone}`, display: { path: src.label } };
  }
  if (name === 'save_character') {
    const raw = asObject(args.card, 'card');
    const data = raw.data && (raw.spec || raw.data.name) ? raw.data : raw;
    if (!String(data.name || '').trim()) throw new Error('The card needs a name');
    if (!String(data.description || '').trim()) throw new Error('The card needs a description');
    const card = raw.data && raw.spec ? raw : { spec: 'chara_card_v2', spec_version: '2.0', data };
    const image = await pickImage(args, ctx, deps);
    const pics = await textPics(card.data, CARD_PIC_FIELDS, deps);
    const look = await castPictures(planLook(args.look, ctx), ctx, deps);
    const n = entryCount(card.data.character_book);
    const summary = `Add the character “${card.data.name}”?\n\n${String(card.data.description).replace(/\s+/g, ' ').slice(0, 220)}…\n\n${[card.data.first_mes ? 'first message' : '', card.data.alternate_greetings?.length ? `${card.data.alternate_greetings.length} extra greetings` : '', card.data.mes_example ? 'example dialogue' : '', n ? `lorebook with ${n} entries` : '', image ? picLabel(args) : '', picsLabel(pics), lookLabel(look), toolsNote(args)].filter(Boolean).join(' · ')}${lookShown(look)}`;
    const target = args.replace ? ctx.creator.find(String(args.replace), 'character') : null;
    if (args.replace && (!target || target.ambiguous || !target.character)) throw new Error(lookupError(args.replace, target, ctx, true));
    if (target) notOwn(ctx, target, args);
    // decision 746: the same card a second time is not added, and the user is not asked about it
    const have = (h) => ({ ok: true, result: `Nothing was added: the user already has “${h.name}” (${h.id}), a character with this card or most of its text. To change it: edit_persona for a part, or save_character with replace: "${h.id}" for the whole card. A second one only when the user asks for it: then give it a name of its own.`, display: { path: h.name } });
    const here = !target && (await ctx.creator.already?.(card));
    if (here) return have(here);
    const lost = target ? await ctx.creator.overwrites?.(target.id, card) : [];
    const over = lost?.length ? `\nThis overwrites what was changed in it since it was imported: ${lost.join(', ')}.\n` : lost === null ? '\nWhat you changed in it yourself is overwritten too.\n' : ''; // decision 746
    const no = await approve(ctx, target ? summary.replace(/^Add the character/, 'Replace the character').replace('?\n', () => ` (keeps its place in your list)?\n${over}`) : summary);
    if (no) return declined(no);
    await storePics(ctx, pics);
    const r = await ctx.creator.character(card, image, target?.id, { tools: args.tools, toolset: args.toolset, toolPicks: picksArg(args), toolKits: kitsArg(args), look: look || undefined });
    if (r.here) return have(r);
    return { ok: true, result: `${r.updated ? 'Updated' : 'Added'} ${r.name}${r.lorebook ? ` with a ${r.lorebook}-entry lorebook` : ''}${image ? ` and ${picLabel(args, true)}` : ''}.${pics.length ? ` ${pics.length === 1 ? 'The picture' : `The ${pics.length} pictures`} in its texts ${pics.length === 1 ? 'is' : 'are'} kept in the app (the text now points at card-pic:… – leave those as they are).` : ''} The user finds it in their Roleplay list.${castPicsDone(look)}`, display: { path: r.name } };
  }
  if (name === 'edit_persona') {
    const cur = readPersona(ctx, args.persona);
    if (args.delete === true) {
      if (cur.builtin) throw new Error(`“${cur.name}” is built in and cannot be deleted – it can be changed, or restored in its editor`);
      notOwn(ctx, cur, null); // the chat would go on with the default persona and all its tools
      const no = await approve(ctx, `Delete ${cur.character ? 'the character' : 'the persona'} “${cur.name}” and the memories it learned? Chats that used it switch to the default persona.`, 'Delete it');
      if (no) return declined(no);
      await ctx.creator.remove(cur.id);
      return { ok: true, result: `Deleted “${cur.name}”.`, display: { path: cur.name } };
    }
    notOwn(ctx, cur, args);
    const plan = planPersonaEdit(cur, args);
    const image = await pickImage(args, ctx, deps);
    const pics = plan.card ? await textPics(plan.card, CARD_PIC_FIELDS, deps, cur.card || {}) : await textPics(plan.persona, PERSONA_PIC_FIELDS, deps, cur);
    const look = await castPictures(planLook(args.look, ctx), ctx, deps);
    const tsn = toolsNote(args);
    // expression portraits drawn on the phone (decision 443): which ones, checked before the user is asked
    const draw = Array.isArray(args.draw_portraits) && args.draw_portraits.length ? ctx.creator.portraitPlan?.(cur.id, args.draw_portraits, look) : null;
    if (Array.isArray(args.draw_portraits) && args.draw_portraits.length && !draw) throw new Error('Portraits cannot be drawn here');
    if (draw?.error) throw new Error(draw.error);
    const drawLabel = draw?.moods.length ? `draw ${draw.moods.length === 1 ? 'the portrait' : `${draw.moods.length} portraits`} (${draw.moods.join(', ')})` : '';
    const what = [...plan.changed, image ? `picture (${picLabel(args)})` : '', picsLabel(pics), lookLabel(look), tsn, drawLabel].filter(Boolean).join(', ');
    if (!what && draw) throw new Error('Every portrait asked for is drawn already – name the moods to draw them again');
    // the new greetings are shown in full: they are what the chats will open with
    const greet = plan.card ? [plan.card.first_mes !== cur.card?.first_mes ? plan.card.first_mes : ''] : [plan.persona.greeting !== (cur.greeting || '') ? plan.persona.greeting : ''];
    const shown = greet.filter((g) => g && g.trim()).map((g) => `\n\nGreeting: ${g.slice(0, 400)}${g.length > 400 ? '…' : ''}`).join('');
    const castTxt = castChangesText(look, (cur.look?.cast || []).map((c) => c.name));
    const no = await approve(ctx, `Change ${cur.character ? 'the character' : 'the persona'} “${cur.name}”: ${what}?${shown}${lookShown(look)}${castTxt ? `\n\nCast changes: ${castTxt}` : ''}`, 'Change it');
    if (no) return declined(no);
    await storePics(ctx, pics);
    await ctx.creator.edit(cur.id, { persona: plan.persona, card: plan.card, image, look: look || undefined, tools: typeof args.tools === 'boolean' ? args.tools : undefined, toolset: Array.isArray(args.toolset) ? args.toolset.filter((g) => GROUPS.includes(g)) : undefined, toolPicks: picksArg(args), toolKits: kitsArg(args) });
    // when it shows (decision 270): a greeting is how a NEW chat opens – a chat already going keeps its first message
    const greetChanged = plan.changed.some((c) => /greeting|first_mes/.test(c));
    const rest = plan.changed.some((c) => !/greeting|first_mes/.test(c)) || image || look || pics.length || tsn;
    const when = [greetChanged && 'the greetings are used by chats started from now on (a chat already going keeps the first message it opened with)', rest && 'the rest applies to every chat with it from its next reply'].filter(Boolean).join('; ');
    let drew = '';
    if (draw?.moods.length) {
      const d = await ctx.creator.drawPortraits(cur.id, draw.moods);
      drew = ` Portraits: ${d.drawn.length ? `drew ${d.drawn.join(', ')}` : 'none drawn'}${d.error ? ` – stopped: ${d.error}` : ''}.`;
    }
    return { ok: true, result: `Changed “${cur.name}”: ${what}. Everything else is as it was.${when ? ` When it shows: ${when}.` : ''}${drew}${castTxt ? ` Cast changes: ${castTxt}.` : ''}${castPicsDone(look)}`, display: { path: cur.name } };
  }
  if (name === 'edit_lorebook') {
    const book = ctx.creator.findLorebook(String(args.lorebook || ''), ctx.convId);
    if (!book) throw new Error(`No lorebook "${args.lorebook}" (and no character with that name that has one)`);
    if (args.delete === true) {
      const no = await approve(ctx, `Delete the lorebook “${book.name}” (${(book.entries || []).length} entries)?`, 'Delete it');
      if (no) return declined(no);
      await ctx.creator.removeLorebook(book.id);
      return { ok: true, result: `Deleted the lorebook “${book.name}”.`, display: { path: book.name } };
    }
    const plan = planLoreEdit(book.entries || [], args, newEntry);
    const no = await approve(ctx, `Change the lorebook “${book.name}”: ${plan.changed.join(', ')}?`, 'Change it');
    if (no) return declined(no);
    await ctx.creator.setLoreEntries(book.id, plan.entries);
    return { ok: true, result: `Lorebook “${book.name}”: ${plan.changed.join(', ')}. It now has ${plan.entries.length} entries.`, display: { path: book.name } };
  }
  if (name === 'save_lorebook') {
    const lb = asObject(args.lorebook, 'lorebook');
    const n = entryCount(lb.character_book || lb.data?.character_book || lb);
    if (!n) throw new Error('The lorebook has no entries');
    const title = String(args.name || '').trim() || 'Lorebook';
    const no = await approve(ctx, `Add the lorebook “${title}” (${n} entries)${args.attach_to ? ` and attach it to ${args.attach_to}` : ''}?`);
    if (no) return declined(no);
    const r = await ctx.creator.lorebook(title, lb, String(args.attach_to || '').trim());
    return { ok: true, result: `Added the lorebook “${title}” with ${r.entries} entries${r.attached ? ` and attached it to ${r.attached}` : args.attach_to ? ` (no character called "${args.attach_to}" was found, so it is not attached yet)` : ''}.`, display: { path: title } };
  }
  if (name === 'read_stage' || name === 'save_stage') return await runStageTool(name, args, ctx);
  if (name === 'save_persona') {
    const image = await pickImage(args, ctx, deps);
    const title = String(args.name || '').trim();
    const prompt = String(args.prompt || '').trim();
    if (!title || !prompt) throw new Error('name and prompt are required');
    const texts = { description: String(args.description || '') };
    const pics = await textPics(texts, ['description'], deps);
    const look = await castPictures(planLook(args.look, ctx), ctx, deps);
    const existing = ctx.creator.find(String(args.id || title), args.id ? undefined : 'persona');
    if (existing?.ambiguous) throw new Error(lookupError(args.id || title, existing, ctx, false));
    if (existing?.character) throw new Error(`“${existing.name}” (${existing.id}) is a roleplay character – change it with save_character and replace: "${existing.id}"`);
    if (existing) notOwn(ctx, existing, args);
    const no = await approve(ctx, `${existing ? 'Update' : 'Add'} the persona “${title}”${existing?.builtin ? ' (a built-in persona – it can be restored to the original in its editor)' : ''}${image ? ` with ${picLabel(args)}` : ''}${pics.length ? `${image ? ' and' : ' with'} ${picsLabel(pics)}` : ''}${look ? ` and its ${lookLabel(look)}` : ''}?\n\n${String(args.description || prompt).replace(/\s+/g, ' ').slice(0, 220)}${toolsNote(args) ? `\n\n${toolsNote(args)}` : ''}${lookShown(look)}`);
    if (no) return declined(no);
    await storePics(ctx, pics);
    const r = await ctx.creator.persona({ name: title, prompt, description: texts.description.slice(0, pics.length ? 400 : 120), emoji: String(args.emoji || '').slice(0, 4), tools: typeof args.tools === 'boolean' ? args.tools : undefined, toolset: Array.isArray(args.toolset) ? args.toolset.filter((g) => GROUPS.includes(g)) : undefined, toolPicks: picksArg(args), toolKits: kitsArg(args), image, look: look || undefined, id: existing?.id });
    return { ok: true, result: `${r.updated ? 'Updated' : 'Added'} the persona “${title}”. The user can pick it from the persona list.${castPicsDone(look)}`, display: { path: title } };
  }
  return null;
}
