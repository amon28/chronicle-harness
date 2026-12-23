// Decision 614: a chat folder's own instructions, and what new chats in it start with.
import { describe, expect, it } from 'vitest';
import { FOLDER_PROMPT_MAX, folderBlock, folderOf, folderSetUp, folderStart, setFolderUp } from '../../src/folders.js';
import { ccModelFor } from '../../src/ccmodels.js';

const settings = { folders: [{ id: 'f1', name: 'Garden', mode: 'chat', prompt: '  Keep it short.  ' }, { id: 'f2', name: 'Plain', mode: 'chat' }] };
const have = {
  personas: [{ id: 'p1' }, { id: 'c1', cardMode: true }],
  models: [{ id: 'm1' }],
  workspaces: [{ id: 'ws-1' }],
  isRp: (p) => p.cardMode,
};

describe('the instructions', () => {
  it('go to the chats in the folder only', () => {
    expect(folderBlock(settings, { folderId: 'f1' })).toBe('## Instructions for every chat in “Garden”\nKeep it short.');
    expect(folderBlock(settings, { folderId: 'f2' })).toBe('');
    expect(folderBlock(settings, { folderId: 'gone' })).toBe('');
    expect(folderBlock(settings, {})).toBe('');
    expect(folderBlock({}, { folderId: 'f1' })).toBe('');
    expect(folderOf(settings, { folderId: 'f2' }).name).toBe('Plain');
  });
});

describe('a new chat in the folder', () => {
  it('starts with the persona, model and workspace set', () => {
    expect(folderStart({ mode: 'chat', personaId: 'p1', model: 'm1', workspace: 'ws-1' }, have)).toEqual({ personaId: 'p1', modelPin: 'm1', pinOwn: true, workspace: 'ws-1' });
    expect(folderStart(null, have)).toEqual({});
    expect(folderStart({ mode: 'chat' }, have)).toEqual({});
  });
  it('starts as any other when what was set is gone', () => {
    expect(folderStart({ mode: 'chat', personaId: 'x', model: 'x', workspace: 'x' }, have)).toEqual({});
  });
  it('a character only in a roleplay folder, and no shared files there', () => {
    expect(folderStart({ mode: 'chat', personaId: 'c1' }, have)).toEqual({});
    expect(folderStart({ mode: 'rp', personaId: 'c1', workspace: 'ws-1' }, have)).toEqual({ personaId: 'c1' });
    expect(folderStart({ mode: 'rp', personaId: 'p1' }, have)).toEqual({});
  });
  it('is not taken by the last Claude Code pick when the folder has a model', () => {
    const s = { ccPick: 'opus' };
    expect(ccModelFor({ messages: [] }, s, { ready: true })).toBe('opus');
    expect(ccModelFor({ messages: [], modelPin: 'm1', pinOwn: true }, s, { ready: true })).toBeNull();
    // picked in the chat itself: it is a Claude Code chat
    expect(ccModelFor({ messages: [], acp: { agentId: 'acp_claude_phone', model: 'opus' }, modelPin: 'm1', pinOwn: true }, s, { ready: true })).toBe('opus');
  });
});

describe('setting it up', () => {
  it('keeps what is set, takes away what is emptied, and says whether anything changed', () => {
    const f = { id: 'f', name: 'A', mode: 'chat' };
    expect(setFolderUp(f, { prompt: ' Hi ', personaId: 'p1', model: '', workspace: '' })).toBe(true);
    expect(f).toEqual({ id: 'f', name: 'A', mode: 'chat', prompt: 'Hi', personaId: 'p1' });
    expect(folderSetUp(f)).toBe('instructions, persona');
    expect(setFolderUp(f, { prompt: 'Hi', personaId: 'p1' })).toBe(false);
    expect(setFolderUp(f, { prompt: '  ' })).toBe(true);
    expect(f).toEqual({ id: 'f', name: 'A', mode: 'chat' });
    expect(folderSetUp(f)).toBe('');
    setFolderUp(f, { prompt: 'x'.repeat(FOLDER_PROMPT_MAX + 50) });
    expect(f.prompt).toHaveLength(FOLDER_PROMPT_MAX);
  });
});
