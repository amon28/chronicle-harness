import { test, expect } from './helpers.js';

// decision 521: "can you improve this schedule check UI?" – a check every 7 minutes printed its whole prompt each time
const LONG = 'Pose panel tester loop (user said "keep continuing": retest without asking). First read-only: python C:\\Users\\Alex\\Desktop\\out\\claude_session.py "HANDOFF document review" 4000 via pc_shell. If the session is still working on round 4 (bug 7), answer exactly NOTHING_NEW and send no input. If it finished replying, check the PC is not in use (idle time), retest in game: replace the pack folders in the test world copy; test bug 7 (pick a named pose, nudge one bone, the pose must stay; also sliders, mirror, reset, copy/paste). Send real bugs back, close the game, delete my shots. Report briefly. If all of it passes, say so and cancel this task.';
const seed = (long) =>
  new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const now = Date.now();
      const t = r.result.transaction(['conversations', 'messages'], 'readwrite');
      const messages = [
        { role: 'user', content: 'test it every 7 minutes', at: now - 60000 },
        { role: 'assistant', content: 'Scheduled.', at: now - 59000 },
        { role: 'user', content: `⏰ Scheduled check (st_oa3zzo, every 7 min): ${long}\n\n[Quiet check: if there is nothing new worth telling the user, answer with exactly NOTHING_NEW and nothing else. Otherwise say briefly what is new.]`, at: now - 1000, scheduled: true, schedIds: ['st_oa3zzo'], quiet: true },
        { role: 'assistant', content: 'Bug 7 still there.', at: now },
      ];
      t.objectStore('conversations').put({ id: 'sc1', title: 'Pose tester', createdAt: now - 60000, updatedAt: now, personaId: 'general', split: 1, schedules: [{ id: 'st_oa3zzo', prompt: long, every: 7, next: now + 420000, quiet: true }] });
      t.objectStore('messages').put(messages, 'sc1');
      t.oncomplete = res;
    };
  });

test('a scheduled check is a small card: kind, how often, three lines of its prompt; tap for all of it', async ({ app }) => {
  await app.evaluate(seed, LONG);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("Pose tester") .conv-title');
  const card = app.locator('.sched-card');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.sched-kind')).toHaveText('⏰ Scheduled check');
  await expect(card.locator('.sched-when')).toHaveText('every 7 min');
  // not the model's own note, and not the whole prompt at once
  await expect(card).not.toContainText('NOTHING_NEW and nothing else');
  const prompt = card.locator('.sched-prompt');
  const lh = await prompt.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
  const shut = (await prompt.boundingBox()).height;
  expect(shut).toBeLessThan(lh * 3.6);
  await prompt.click();
  await expect(prompt).toHaveAttribute('aria-expanded', 'true');
  expect((await prompt.boundingBox()).height).toBeGreaterThan(shut * 2);
  // ⚙ opens the scheduled tasks
  await card.locator('button[aria-label="Scheduled tasks"]').click();
  await expect(app.locator('#sched-sheet')).toHaveClass(/open/);
});
