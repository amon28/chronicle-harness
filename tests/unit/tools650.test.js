// Decision 650: each test states what should happen, and failed when it was written.
import { describe, expect, it } from 'vitest';
import { firstRun, isNothingNew, runScheduleTool, takeDue } from '../../src/autonomy.js';
import { repo } from '../../src/git.js';
import { hooksFor } from '../../src/hooks.js';
import { asksFirst, isWriteCall, planAnswer } from '../../src/planmode.js';
import { shellDanger, shellReadOnly } from '../../src/shellguard.js';

const guard = (cmds) => cmds.filter((c) => !shellDanger(c));

describe('a shell command that changes something is not called a look', () => {
  it('git config with a value writes (and can name a program git then runs)', () => {
    const writes = ["git config --global core.fsmonitor 'sh /workspace/x.sh'", "git config --global diff.external 'rm -rf /phone/DCIM #'", 'git config --local user.name Alex', "git config --show-origin --global alias.st '!sh x.sh'"];
    expect(writes.filter(shellReadOnly)).toEqual([]);
    for (const command of writes) {
      expect(isWriteCall('shell', { command })).toBe(true); // 📋 Plan
      expect(asksFirst('shell', { command })).toBe(true); // 🛡 Ask first
    }
    expect(shellReadOnly('git config --get user.name')).toBe(true);
  });
});

describe('the guard asks before the commands it promises to ask about', () => {
  it('deleting phone files one by one, in the ways a loop or a pipe does it', () => {
    expect(guard(['for f in /phone/DCIM/*.jpg; do rm "$f"; done', 'ls /phone/DCIM/*.jpg | xargs rm', 'cd /phone/DCIM && ls | xargs rm', 'find /phone/DCIM -name "*.jpg" | while read f; do rm "$f"; done', "find /phone/DCIM -name '*.jpg' -exec sh -c 'rm \"$1\"' _ {} \\;", 'unlink /phone/a.jpg'])).toEqual([]);
  });
  it('overwriting phone files with everyday programs', () => {
    expect(guard(["sed -i 's/a/b/' /phone/notes.txt", 'curl -o /phone/notes.txt https://example.com/x', 'wget -O /phone/notes.txt https://example.com/x', 'tar xf a.tar -C /phone', 'unzip -o a.zip -d /phone', 'truncate -s 0 /phone/notes.txt'])).toEqual([]);
  });
  it('commands given to a shell on its input', () => {
    expect(guard(["sh <<'E'\nrm -rf /root\nE", "bash <<'EOF'\nrm -rf /phone/DCIM\nEOF", "echo 'rm -rf /root/proj' | sh"])).toEqual([]);
  });
  it('the same commands behind other everyday starters and options', () => {
    expect(guard(['setsid rm -rf /root/x', 'time -p rm -rf /root/x', 'timeout --signal KILL 10 rm -rf /root/x', 'sudo --user root rm -rf /root/x', 'flock /tmp/l rm -rf /root/x', "su -c 'rm -rf /root/x'", 'rm --recurs -f /root/x', 'R=-rf; rm $R /root/x'])).toEqual([]);
  });
  it('git commands that throw work away', () => {
    expect(guard(['git checkout -f', 'git switch -f main', 'git switch --discard-changes main', 'git restore --staged --worktree .', 'git branch -d -f x', 'git checkout HEAD .', 'git push --del origin x'])).toEqual([]);
  });
});

describe('hooks', () => {
  it('and leaves everyday loops, pipes and variables in the workspace alone', () => {
    const fine = ['for f in *.js; do node --check "$f"; done', 'ls src | xargs wc -l', 'find . -name "*.js" | while read f; do grep -n TODO "$f"; done', "sed -i 's/a/b/' src/app.js", 'curl -o data.json https://example.com/x', 'tar xf a.tar -C vendor', 'git restore --staged .', 'git switch main', 'git branch -d merged', "bash <<'E'\nnpm test\nE", 'timeout 10 npm test', 'D=dist; ls $D', 'rm -rf node_modules'];
    expect(fine.filter((c) => shellDanger(c))).toEqual([]);
  });
  it('a filter of * means every tool, as in Claude Code (a guard hook with it never ran, and nothing said so)', () => {
    expect(hooksFor([{ event: 'pre_tool', matcher: '*', command: 'exit 2' }], 'pre_tool', 'shell')).toHaveLength(1);
  });
});

describe('schedule_task', () => {
  const ctx = (list) => ({ schedules: { list: () => list, add: (t) => list.push(t), remove: () => true, update: (id, f) => f(list.find((x) => x.id === id)) } });
  it('every_minutes: 0 is once, as it is for edit – not every 5 minutes for ever', () => {
    const list = [];
    runScheduleTool({ prompt: 'remind Alex to call Mara', in_minutes: 30, every_minutes: 0 }, ctx(list));
    expect(list[0].every).toBeUndefined();
  });
  it('a daily 08:00 task stays at 08:00 when the clocks change', () => {
    const was = process.env.TZ;
    process.env.TZ = 'Europe/Berlin';
    try {
      const next = new Date(2027, 2, 27, 8, 0).getTime();
      const { keep } = takeDue([{ id: 'a', prompt: 'news', next, every: 1440 }], next + 1000);
      const d = new Date(keep[0].next);
      expect([d.getDate(), d.getHours()]).toEqual([28, 8]);
    } finally {
      if (was === undefined) delete process.env.TZ;
      else process.env.TZ = was;
    }
  });
  it('a time that does not exist, or a day without a time, is refused instead of read as another', () => {
    const now = new Date(2027, 0, 5, 12, 0).getTime();
    expect(() => firstRun({ at: '25:99' }, now)).toThrow();
    expect(() => firstRun({ at: '2027-02-30 08:00' }, now)).toThrow();
  });
});

describe('🌿 Git › Restore', () => {
  it('“nothing is lost”: what was not committed yet is in the history afterwards', async () => {
    const enc = (t) => new TextEncoder().encode(t);
    const dec = (b) => new TextDecoder().decode(b);
    const w = { files: { 'a.txt': { data: enc('one') } } };
    const r = repo(w, {});
    const first = await r.commitAll('first');
    w.files['a.txt'] = { data: enc('two') };
    await r.commitAll('second');
    w.files['a.txt'] = { data: enc('three – typed after the last commit') };
    w.files['new.txt'] = { data: enc('never committed') };
    await r.restore(first, 'first');
    const kept = [];
    for (const c of await r.log()) for (const [p, f] of await r.filesAt(c.oid)) kept.push(`${p}: ${dec(await r.blob(f.oid))}`);
    expect(kept).toContain('a.txt: three – typed after the last commit');
    expect(kept).toContain('new.txt: never committed');
  });
});

describe('answers read the wrong way', () => {
  it('“Skip” on a plan is not an approval: everywhere else a skipped permission question means no', () => {
    expect(planAnswer('(no preference – decide for yourself and say what you chose)', { steps: ['delete the old files'] }).plan.status).not.toBe('approved');
  });
  it('a quiet check that says NOTHING_NEW in code marks or quotes has nothing new', () => {
    expect(['`NOTHING_NEW`', '"NOTHING_NEW"', '_NOTHING_NEW_', '```\nNOTHING_NEW\n```'].filter((t) => !isNothingNew(t))).toEqual([]);
  });
});
