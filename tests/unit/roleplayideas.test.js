import { afterEach, describe, expect, it, vi } from 'vitest';
import { activeLore, importLorebook, newEntry, worldInfoJson } from '../../src/lore.js';
import { parseSteps, questBlock, saidYes, stepsFromLines } from '../../src/quest.js';
import { READY_STAGES, keepStage, sigOf, stageData, stageDocument, stageFromAnswer, stageStep, stageTells, stripStage } from '../../src/stages.js';
import { stripChoices } from '../../src/choices.js';
import { runCreatorTool } from '../../src/creatortools.js';
import { toolDefs } from '../../src/tools.js';
import { mcpToolList } from '../../src/cctools.js';
import { isWriteCall } from '../../src/planmode.js';

const entry = (o) => ({ ...newEntry(), enabled: true, ...o });
const text = (r) => r.text;

describe('lorebook (571)', () => {
  afterEach(() => vi.restoreAllMocks());
  const book = (...entries) => ({ id: 'b', name: 'B', entries, recursive: false });
  const wolves = entry({ id: 'w', keys: ['road'], content: 'WOLVES', group: 'Road events', groupWeight: 90 });
  const trader = entry({ id: 't', keys: ['road'], content: 'TRADER', group: 'road events', groupWeight: 10 });
  it('takes one entry of a group, by weight, and leaves the others alone', () => {
    const b = book(wolves, trader, entry({ id: 'x', keys: ['road'], content: 'MUD' }));
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    let r = text(activeLore([b], 'the road'));
    expect(r).toContain('WOLVES');
    expect(r).not.toContain('TRADER');
    expect(r).toContain('MUD');
    Math.random.mockReturnValue(0.95);
    r = text(activeLore([b], 'the road'));
    expect(r).toContain('TRADER');
    expect(r).not.toContain('WOLVES');
  });
  it('an entry that is still on keeps its place in the group', () => {
    const b = book({ ...wolves, sticky: 5 }, trader);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { timers } = activeLore([b], 'the road', { turn: 1 });
    Math.random.mockReturnValue(0.99);
    expect(text(activeLore([b], 'the road', { turn: 2, timers }))).toContain('WOLVES');
  });
  it('an entry that fits by meaning comes without its keyword', () => {
    const b = book(entry({ id: 'k', keys: ['Aldric'], content: 'THE KING' }));
    expect(text(activeLore([b], 'who rules here?'))).not.toContain('THE KING');
    expect(text(activeLore([b], 'who rules here?', { near: new Map([['k', 0.5]]) }))).toContain('THE KING');
  });
  it('groups survive SillyTavern export and import', () => {
    const back = importLorebook(JSON.parse(JSON.stringify(worldInfoJson({ ...book(wolves), byMeaning: true }))));
    expect(back.entries[0]).toMatchObject({ group: 'Road events', groupWeight: 90 });
    expect(back.byMeaning).toBe(true);
  });
});

describe('story goal (571)', () => {
  it('says the next step only, and nothing once all are done', () => {
    const q = { goal: 'Peace', steps: [{ text: 'They meet', done: true }, { text: 'They argue' }, { text: 'They forgive' }] };
    expect(questBlock(q)).toContain('Next: They argue');
    expect(questBlock(q)).toContain('Already happened: They meet');
    expect(questBlock(q)).not.toContain('They forgive');
    q.steps.forEach((s) => (s.done = true));
    expect(questBlock(q)).toBe('');
    expect(questBlock({ goal: 'Peace', steps: [] })).toContain('Goal: Peace');
    expect(questBlock(undefined)).toBe('');
  });
  it('reads steps and the yes', () => {
    expect(parseSteps('1. **They meet**\n- They argue\n\nStep 3: Peace')).toEqual(['They meet', 'They argue', 'Peace']);
    expect(stepsFromLines('They meet\nNew', [{ text: 'They meet', done: true }])).toEqual([{ text: 'They meet', done: true }, { text: 'New' }]);
    expect([saidYes('YES.'), saidYes('**Yes**'), saidYes('No, yes'), saidYes('')]).toEqual([true, true, false, false]);
  });
});

describe('stages (572)', () => {
  it('hides the block and reads it', () => {
    const r = 'She nods.\n<stage>{"trust": 2}</stage>';
    expect(stripStage(r)).toBe('She nods.');
    expect(stripChoices(r)).toBe('She nods.');
    expect(stripStage('She nods.\n<stage>{"tr')).toBe('She nods.');
    expect(stripStage('She nods.\n<sta')).toBe('She nods.');
    expect(stageData(r)).toEqual({ trust: 2 });
    expect(stageData('<stage>oops</stage>')).toBe(null);
  });
  it('the state belongs to the reply: an edit, a retry or a delete goes back to the one before', () => {
    const conv = { stageId: 's', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'one' }] };
    keepStage(conv, 's', null, { state: 0, tell: 'start' });
    expect(stageStep(conv, 's')).toMatchObject({ kind: 'reply', state: 0 });
    keepStage(conv, 's', conv.messages[1], { state: 1, tell: 'after one' });
    expect(stageStep(conv, 's')).toMatchObject({ kind: 'restore', state: 1 });
    expect(stageTells(conv)).toContain('after one');
    conv.messages.push({ role: 'user', content: 'x' }, { role: 'assistant', content: 'two' });
    expect(stageStep(conv, 's')).toMatchObject({ kind: 'reply', state: 1 });
    keepStage(conv, 's', conv.messages[3], { state: 2 });
    conv.messages[3].content = 'two, edited';
    expect(stageStep(conv, 's')).toMatchObject({ kind: 'reply', state: 1 });
    conv.messages.length = 2;
    expect(stageStep(conv, 's')).toMatchObject({ kind: 'restore', state: 1 });
    expect(stageStep(conv, 'other')).toMatchObject({ kind: 'reply', state: null });
    expect(() => keepStage(conv, 's', conv.messages[1], { state: 'x'.repeat(30000) })).toThrow();
    expect(conv.messages[1].stage.of).toBe(sigOf('one'));
  });
  it('the page cannot end its frame, and the writer answer is read', () => {
    const d = stageDocument('T', '"></iframe><script>parent.x=1</script>');
    expect(d.split('<iframe').length).toBe(2);
    expect(d).toContain('&quot;></iframe>');
    expect(stageFromAnswer('Here:\n```html\n<b>x</b>\n```\nEnjoy')).toBe('<b>x</b>');
    expect(stageFromAnswer('I cannot')).toBe('');
    for (const s of READY_STAGES) for (const m of s.html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function('stage', 'document', m[1])).not.toThrow();
  });
});

describe('stages made by an agent (576)', () => {
  const mk = (tried = {}, answer) => {
    const log = [];
    const pages = { st_1: '<b>one</b><script>stage.on("start", () => {})</script>' };
    const host = {
      rules: 'THE RULES', max: 200000,
      list: () => [{ id: 'st_1', name: 'Map', users: ['Mira'] }, { id: 'ready:Bonds', name: 'Bonds', users: [], ready: true }],
      read: (id) => pages[id] || 'READY PAGE',
      try: async (html, o) => (log.push(['try', html, o]), { errors: [], start: { shown: 'day 1', tell: 'count' }, reply: { shown: 'day 2', state: { day: 2 } }, restore: { shown: 'day 2' }, ...tried }),
      save: (o) => (log.push(['save', o]), { id: o.id || 'st_new' }),
    };
    return { log, ask: async (q, [yes]) => (log.push(['ask', q]), answer || yes), creator: { stages: () => host, list: () => [], find: (q, kind) => (q === 'Mira' && kind === 'character' ? { id: 'p1', name: 'Mira', character: true } : null) } };
  };
  const did = (c) => c.log.map((x) => x[0]).join(' ');
  const html = '<b id="n"></b><script>stage.on("reply", () => stage.save(1))</script>';
  it('read_stage gives the rules and the list, or a page', async () => {
    const all = (await runCreatorTool('read_stage', {}, mk())).result;
    expect(all).toContain('THE RULES');
    expect(all).toContain('Map (st_1) – new chats with Mira start with it');
    expect((await runCreatorTool('read_stage', { name: 'map' }, mk())).result).toContain('<b>one</b>');
    await expect(runCreatorTool('read_stage', { name: 'x' }, mk())).rejects.toThrow('No stage "x". There are: Map');
  });
  it('tries the page, asks, saves it with the character, and says what it did', async () => {
    const c = mk();
    const r = await runCreatorTool('save_stage', { name: 'Days', html, attach_to: 'Mira', test_data: { a: 1 } }, c);
    expect(did(c)).toBe('try ask save');
    expect(c.log[0][2].data).toEqual({ a: 1 });
    expect(c.log[1][1]).toBe('Add the stage “Days” and start new chats with Mira with it?');
    expect(c.log[2][1]).toMatchObject({ name: 'Days', html, personaId: 'p1' });
    expect(r.result).toContain('After a reply it showed "day 2", saved {"day":2}');
  });
  it('does not ask or save when the page has mistakes, does not follow the chat, or the user says no', async () => {
    const bad = mk({ errors: ['x is not defined'] });
    expect((await runCreatorTool('save_stage', { name: 'Days', html }, bad)).result).toContain('x is not defined');
    expect(did(bad)).toBe('try');
    const deaf = mk();
    expect((await runCreatorTool('save_stage', { name: 'Days', html: '<b>hi</b>' }, deaf)).ok).toBe(false);
    expect(did(deaf)).toBe('try');
    const no = mk({}, 'make it blue');
    expect((await runCreatorTool('save_stage', { name: 'Days', html }, no)).result).toContain('make it blue');
    expect(did(no)).toBe('try ask');
  });
  it('changes one by exact pieces; a name that is taken needs replace', async () => {
    const c = mk();
    await runCreatorTool('save_stage', { name: 'Map', replace: 'Map', edits: [{ old_text: 'one', new_text: '$& two' }] }, c);
    expect(c.log.at(-1)[1]).toMatchObject({ id: 'st_1', html: '<b>$& two</b><script>stage.on("start", () => {})</script>' });
    expect(c.log[1][1]).toContain('Used by Mira');
    await expect(runCreatorTool('save_stage', { name: 'Map', replace: 'Map', edits: [{ old_text: 'b>', new_text: '' }] }, mk())).rejects.toThrow('2 times');
    await expect(runCreatorTool('save_stage', { name: 'map', html }, mk())).rejects.toThrow('already');
    await expect(runCreatorTool('save_stage', { name: 'Days', html, attach_to: 'Nobody' }, mk())).rejects.toThrow('No character called "Nobody"');
  });
  it('is offered with the creator tools, also to Claude Code, and counts as a change', () => {
    const names = mcpToolList(toolDefs({ creator: true })).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['read_stage', 'save_stage']));
    expect(toolDefs({ creator: false }).map((t) => t.function.name)).not.toContain('save_stage');
    expect(isWriteCall('save_stage', {})).toBe(true);
    expect(isWriteCall('read_stage', {})).toBe(false);
  });
});
