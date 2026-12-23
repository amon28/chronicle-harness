import { describe, it, expect } from 'vitest';
import { runAppControlTool, settingValue } from '../../src/appctl.js';
import { isWriteCall } from '../../src/planmode.js';

const mk = (answer) => {
  const log = [];
  const rows = [
    { id: 'theme', label: 'Theme', where: 'Look', type: 'choice', value: 'dark', options: [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }] },
    { id: 'times', label: 'Show message times', where: 'Chat', type: 'switch', value: true },
    { id: 'shell-guard', label: 'Shell guard', where: 'Tools' },
  ];
  const chats = [{ id: 'a', title: 'Trip', here: true, when: '2026-12-01' }, { id: 'b', title: 'Tax', folder: 'Work', when: '2026-11-01' }, { id: 'c', title: 'Long run', busy: true, when: '2026-11-01' }];
  const appControl = {
    pages: () => ['Look'], findSettings: (q) => rows.filter((r) => r.label.toLowerCase().includes(q)), setting: (id) => rows.find((r) => r.id === id) || null,
    setSettings: (l) => (log.push(['set', l]), l.forEach((x) => (rows.find((r) => r.id === x.id).value = x.value))),
    chats: () => chats, folders: () => ['Work'], changeChats: async (ids, a, c) => (log.push(['chats', ids, a, c]), ids.length),
  };
  return { log, appControl, ask: async (q, [yes]) => (log.push(['ask', q]), answer || yes) };
};
describe('app_settings and manage_chats (577)', () => {
  it('sets what it may after a yes, showing old and new', async () => {
    const c = mk();
    const r = await runAppControlTool('app_settings', { action: 'set', changes: [{ id: 'theme', value: 'Light' }, { id: 'times', value: 'off' }] }, c);
    expect(c.log[0][1]).toBe('Change these settings?\n\nTheme: Dark → Light\nShow message times: on → off');
    expect(c.log[1][1]).toEqual([{ id: 'theme', value: 'light' }, { id: 'times', value: false }]);
    expect(r.ok).toBe(true);
  });
  it('never what an agent may do, and nothing when one of them is wrong or the user says no', async () => {
    for (const ch of [{ id: 'shell-guard', value: false }, { id: 'theme', value: 'pink' }, { id: 'nope', value: 1 }]) {
      const c = mk();
      await expect(runAppControlTool('app_settings', { action: 'set', changes: [{ id: 'times', value: false }, ch] }, c)).rejects.toThrow();
      expect(c.log).toEqual([]);
    }
    const no = mk('Not now');
    expect((await runAppControlTool('app_settings', { action: 'set', changes: [{ id: 'times', value: false }] }, no)).ok).toBe(false);
    expect(no.log).toHaveLength(1);
    expect((await runAppControlTool('app_settings', { action: 'find', query: 'guard' }, mk())).result).toContain('only the user can change it');
  });
  it('checks numbers, colours and times', () => {
    expect(settingValue({ type: 'number', min: 1, max: 5 }, '3')).toBe(3);
    expect(() => settingValue({ type: 'number', min: 1, max: 5 }, 9)).toThrow('from 1 to 5');
    expect(() => settingValue({ type: 'number' }, '')).toThrow();
    expect(() => settingValue({ type: 'color' }, 'red;')).toThrow();
    expect(() => settingValue({ type: 'time' }, '25:00')).toThrow();
  });
  it('changes chats together with one question', async () => {
    const c = mk();
    await runAppControlTool('manage_chats', { action: 'move', chats: ['this', 'b'], folder: 'Travel' }, c);
    expect(c.log[0][1]).toBe('Move “Trip”, “Tax” to the folder “Travel” (new)?');
    expect(c.log[1].slice(1, 3)).toEqual([['a', 'b'], 'move']);
    const r = mk();
    await runAppControlTool('manage_chats', { action: 'rename', chats: ['b'], titles: ['Tax 2026'] }, r);
    expect(r.log[0][1]).toContain('“Tax” → “Tax 2026”');
    await expect(runAppControlTool('manage_chats', { action: 'rename', chats: ['a', 'b'], titles: ['x'] }, mk())).rejects.toThrow('one name for each');
    await expect(runAppControlTool('manage_chats', { action: 'archive', chats: ['this'] }, mk())).rejects.toThrow('archive itself');
    await expect(runAppControlTool('manage_chats', { action: 'archive', chats: ['c'] }, mk())).rejects.toThrow('still writing');
    await expect(runAppControlTool('manage_chats', { action: 'pin', chats: ['zz'] }, mk())).rejects.toThrow('No chat "zz"');
  });
  it('looking is allowed in plan mode, changing is not', () => {
    expect(isWriteCall('app_settings', { action: 'find' })).toBe(false);
    expect(isWriteCall('app_settings', { action: 'set' })).toBe(true);
    expect(isWriteCall('manage_chats', { action: 'list' })).toBe(false);
    expect(isWriteCall('manage_chats', { action: 'pin' })).toBe(true);
  });
});
