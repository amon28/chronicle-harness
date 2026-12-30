// The chats' Linux folders for "Export everything": git projects made there and files over 32 MB are in no backup, since the
// app keeps no copy of them. Packed with tar inside Linux as the home folder is (movedata.js), not with git bundles: a bundle
// loses what is staged, all stashes but one, hooks and submodules. Without node_modules, virtual environments and caches.
//
// Nothing of a chat's folder is ever replaced here. The import is unpacked beside, checked, and only then moved in, by renames:
// what a chat has already stays, and what differs from it goes into a folder beside. A file somebody else made can hold anything:
// a path that leaves its folder ends the import, a link that leads out of the chat's folder is left out.
import { MOVE_DIR } from './movedata.js';
import { SHELL_ONLY, hostPath, workFolder, wsKey } from './shellfs.js';
import { syncWork } from './bridge.js';
import { getWorkspaceById } from './sandbox.js';
import { releaseShell, runShell, usedShells } from './shell.js';

const DIR = `${MOVE_DIR}/chats`;
export const CHATS_TAR = `${DIR}/chats.tar.gz`;
/** The name everything in the file is under; the first entry tells it from a Linux home file by this. */
export const TOP = 'chronicle-linux-chats';
const WORK = '/mnt'; // where this shell sees all chats' folders (Debian has this folder, so the bind needs no other)
const SHELL = 'move-chats';
/** A chat's folder name under WORK. */
export const folderOf = (id) => workFolder(id).slice(5);

// always left out by name; `target`, `venv` and `.venv` can be a folder of the user's own: only when they look like what a tool made
const CACHES = [...SHELL_ONLY].filter((n) => !['.git', '.venv', 'venv', 'target'].includes(n));

// One Perl process (Debian always has perl-base): every program started under proot costs time, and names can hold anything.
// $D its own folder, $W the chats' folders, $F the file to import; $D/here: the chats to look at. Answers in $D/out, a line each.
const SCRIPT = String.raw`use strict; no warnings 'recursion'; use POSIX ();
my ($mode, $D, $W, $F) = @ARGV;
my $TOP = '${TOP}';
my %cache = map { $_ => 1 } qw(${CACHES.join(' ')});
open(my $h, '<', "$D/here") or die "no list\n"; chomp(my @here = <$h>); close $h;
open(my $out, '>', "$D/out") or die "Cannot write: $!\n";
sub say_ { print $out join("\t", map { my $x = $_; $x =~ s/[\t\r\n]/?/g; $x } @_), "\n" }
sub names { opendir(my $d, $_[0]) or do { warn "$_[0]: Cannot open: $!\n"; return }; return sort grep { $_ ne '.' && $_ ne '..' } readdir $d }
sub there { my @s = lstat $_[0]; return scalar @s }
sub gitdir { my $d = $_[0]; return there("$d/HEAD") && -d "$d/objects" && -d "$d/refs" } # .git itself, or a bare repository
sub leave { my ($d, $n, $up) = @_; # a folder that comes back by itself
  return 0 if !($cache{$n} || -e "$d/pyvenv.cfg" || -e "$d/CACHEDIR.TAG" || $n eq 'target' && (-e "$up/Cargo.toml" || -e "$up/pom.xml"));
  return !there("$d/.git") } # a project of its own does not, whatever it is called or was made with ("python3 -m venv ." in it)

# ---- look and pack
my ($n, $list, @later); # $n: { files, bytes, gits } of the chat it is at; @later: when packing, the .git folders, and their objects
sub walk { my ($p, $git) = @_;
  if (!$git && gitdir("$W/$p")) { $git = 1; $n->{gits}++;
    if ($list) { push @{$later[0]}, [$n, $p]; return } }
  for my $e (names("$W/$p")) {
    next if $e =~ /^\.l2s\./; # proot's own: the names that stand for them are packed whole
    my $q = "$p/$e";
    my @s = lstat "$W/$q" or next;
    if (-l _) { $n->{files}++ }
    elsif (-d _) {
      if ($git && $list && $e eq 'objects' && gitdir("$W/$p")) { push @{$later[1]}, [$n, $q]; next }
      next if !$git && leave("$W/$q", $e, "$W/$p");
      print $list "$q\0" if $list;
      walk($q, $git);
      next }
    elsif (-f _) {
      next if $git && $e =~ /\.lock$|^gc\.pid$/ && $q !~ m{/hooks/}; # of a git that runs now: there it would block git for good
      next if $q =~ m{/\.claude/\.credentials\.json$}; # never leaves Linux (decision 167)
      $n->{files}++; $n->{bytes} += $s[7] }
    else { next }
    print $list "$q\0" if $list } }
if ($mode eq 'look' || $mode eq 'pack') {
  if ($mode eq 'pack') { open($list, '>', "$D/list") or die "Cannot write: $!\n" }
  my %here = map { $_ => 1 } @here;
  my @chats;
  for my $c (@here) {
    next if !-d "$W/$c" || -l "$W/$c";
    push @chats, $n = { c => $c, files => 0, bytes => 0, gits => 0 };
    print $list "$c\0" if $list;
    walk($c, 0) }
  my $r = 0;
  if ($mode eq 'pack') {
    close $list or die "Cannot write the list: $!\n";
    # A git may commit while this runs. So tar first reads what names objects (branches, index, logs), and only after that the
    # objects are looked up: it opens each list when it is through with the one before, and these two are pipes.
    # --hard-dereference: each name with its own bytes, so that nothing is a hard link (under proot a link to an absolute path) there
    my @pipe = ("$D/gits", "$D/objects");
    for (@pipe) { POSIX::mkfifo($_, 0600) or die "Cannot make a pipe: $!\n" }
    defined(my $tar = fork) or die "Cannot start tar: $!\n";
    if (!$tar) {
      exec('tar', '-czf', "$D/chats.tar.gz", '--format=posix', '--pax-option=delete=atime,delete=ctime', '--hard-dereference', '--ignore-failed-read',
        '--warning=no-file-changed', '--no-recursion', "--transform=flags=r;s,^,$TOP/,", '-C', $W, '--null', '--verbatim-files-from', '-T', "$D/list", map { ('-T', $_) } @pipe);
      POSIX::_exit(2) }
    $SIG{PIPE} = 'IGNORE'; # a tar that ended says why itself
    my $over = 0;
    for my $k (0, 1) {
      # (not waiting in the open: a tar that ended before would leave this here for ever)
      until ($over || sysopen($list, $pipe[$k], POSIX::O_WRONLY() | POSIX::O_NONBLOCK())) {
        $over = waitpid($tar, POSIX::WNOHANG()) or select(undef, undef, undef, 0.02) }
      last if $over;
      fcntl($list, POSIX::F_SETFL(), 0);
      for my $o (@{$later[$k]}) { ($n, my $q) = @$o; print $list "$q\0" if $k; walk($q, 1) }
      close $list }
    waitpid($tar, 0) if !$over;
    $r = $?;
    unlink "$D/list", @pipe }
  for (@chats) { say_('CHAT', @$_{qw(c files bytes gits)}) if $_->{files} }
  for my $c (names($W)) { say_('OTHER', $c) if !$here{$c} && there("$W/$c/.git") }
  exit($r & 127 ? 2 : $r >> 8) }

# ---- what is in the file
sub bad { say_('BAD', $_[0]); exit 3 }
sub plain { my $s = $_[0]; my %c = (n => "\n", t => "\t", r => "\r", a => "\a", b => "\b", f => "\f", v => "\013", '\\' => '\\');
  $s =~ s/\\([0-7]{3}|.)/length($1) == 3 ? chr oct $1 : $c{$1} || $1/ge; return $s }
if ($mode eq 'list') {
  open(my $t, '-|', 'tar', '-tvzf', $F, '--quoting-style=escape', '--numeric-owner', '--full-time') or die "tar: $!\n";
  my (%c, @order, $any);
  while (<$t>) { chomp;
    my ($type, $size, $n) = /^(.)\S+ +\S+ +(\d+) \S+ \S+ +(.*)$/ or bad('an entry that is no file');
    $n =~ s/ -> .*// if $type eq 'l';
    next if $type eq 'd' && $n eq "$TOP/";
    bad('a path that leaves its folder') if $n =~ m{^/} || $n =~ m{(^|/)\.\.(/|$)};
    my ($c, $rest) = $n =~ m{^$TOP/([\w.-]{1,48})(?:/(.*))?$} or bad('other files than the chats\' folders');
    bad('a path that leaves its folder') if $c =~ /^\.+$/;
    bad('a kind of file the app never packs') if $type !~ /[-dl]/;
    $c{$c} ||= (push(@order, $c), [0, 0, 0])[1];
    $c{$c}[0]++; $c{$c}[1] += $size if $type eq '-';
    if ($type eq 'd' && defined $rest && $rest =~ m{^((?:.*/)?)\.git/$}) { my $at = plain($1);
      next if $at =~ m{(^|/)\.git/};
      $c{$c}[2]++;
      say_('HERE', $c, $at) if there("$W/$c/$at.git") } }
  close $t or bad('it is damaged or not whole');
  say_('CHAT', $_, @{ $c{$_} }) for @order;
  exit 0 }

# ---- bring it in
# where a link leads, step by step as the system goes (a name before ".." can be a link too): 1 when it stays in the chat's folder
sub inside { my ($root, $at, $to) = @_; my (@at, @todo, $n, $gone) = @$at;
  my $go = sub { my $t = $_[0];
    if ($t =~ m{^/}) { $t =~ s{^/workspace(?=/|$)}{} or return 0; @at = () }
    unshift @todo, grep { $_ ne '' && $_ ne '.' } split m{/}, $t; return 1 };
  $go->($to) or return 0;
  while (@todo) { my $c = shift @todo;
    if ($c eq '..') { return 0 if $gone || !@at; pop @at; next }
    my $x = join('/', $root, @at, $c);
    if (!$gone && -l $x) { return 0 if ++$n > 40; $go->(readlink $x) or return 0; next }
    $gone = 1 if !-d $x;
    push @at, $c }
  return 1 }
my @drop;
sub check { my ($root, @at) = @_;
  my $d = join('/', $root, @at);
  my $m = (lstat $d)[2] & 07777; chmod $m | 0700, $d if ($m & 0700) != 0700; # a folder that cannot be written cannot be moved either
  for my $e (names($d)) { my $x = "$d/$e"; lstat $x;
    if (-l _) { push @drop, $x if !inside($root, [@at], readlink $x) }
    elsif (-d _) { check($root, @at, $e) }
    elsif (!-f _) { push @drop, $x } } }
# never over something that came meanwhile (a shell may be at work there): renameat2 with NOREPLACE, where there is one
my $nr = (POSIX::uname())[4] =~ /aarch64|arm64/ ? 276 : 316;
my $why = '';
sub put { my ($s, $t) = @_;
  return 1 if syscall($nr, -100, $s, -100, $t, 1) == 0;
  return 0 if $!{EEXIST} || there($t);
  return 1 if rename($s, $t);
  $why = "$!"; return 0 }
sub same { my ($s, $t) = @_; return 0 if -s $s != -s $t;
  open(my $a, '<', $s) or return 0; open(my $b, '<', $t) or return 0;
  my ($x, $y);
  while (1) { my $n = read($a, $x, 1 << 20); read($b, $y, 1 << 20); return 0 if $x ne $y; return 1 if !$n } }
# is there anything in $s that is not the same in $t? (an empty folder that is missing is nothing)
sub lacks { my ($s, $t) = @_;
  return !-l $t || readlink($s) ne readlink($t) if -l $s;
  return -l $t || !-f $t || !same($s, $t) if !-d $s;
  return 1 if there($t) && (-l $t || !-d $t);
  for my $e (names($s)) { return 1 if lacks("$s/$e", "$t/$e") }
  return 0 }
my $stuck = 0;
# The file's own version of what is here already and differs: into a folder of its own in the chat, under the same path. Nobody can
# tell here which is right: the one here may be only the old copy the zip had of a file that grew over 32 MB in Linux.
sub beside { my ($s, $c, $p) = @_; my @up = split m{/}, $p; my $e = pop @up;
  K: for my $k ('', 2 .. 20) {
    my ($at, $d) = ("imported-files$k", "$W/$c");
    for ($at, @up) { $d .= "/$_"; mkdir $d; next K if -l $d || !-d $d }
    return $at if there("$d/$e") ? !lacks($s, "$d/$e") : put($s, "$d/$e") }
  return '' }
# A bare repository both have: the app keeps its small files, so the zip brought it without a pack over 32 MB. An object is named by
# what is in it: those that are missing can come in. Its branches stay. (.idx last: git takes it for the pack being there)
sub objects { my ($s, $t, $c, $p) = @_;
  return if -l $s || -l $t;
  for my $d (grep { /^([0-9a-f]{2}|pack)$/ } names($s)) {
    next if -l "$s/$d" || !-d "$s/$d";
    mkdir "$t/$d";
    next if -l "$t/$d" || !-d "$t/$d";
    for my $e (sort { ($a =~ /idx$/) <=> ($b =~ /idx$/) } names("$s/$d")) {
      next if $e !~ /^([0-9a-f]{38}|[0-9a-f]{62}|pack-[0-9a-f]+\.\w+)$/ || there("$t/$d/$e") || -l "$s/$d/$e" || !-f "$s/$d/$e";
      if (!put("$s/$d/$e", "$t/$d/$e") && !there("$t/$d/$e")) { $stuck++; say_('STUCK', $c, "$p$d/$e", $why) } } } }
sub merge { my ($S, $c, $p) = @_; # $p: '' or 'a/b/'
  my ($s, $t) = ("$S/$c/$p", "$W/$c/$p");
  if (gitdir($t)) { # a bare one
    objects("$s/objects", "$t/objects", $c, $p . 'objects/') if gitdir($s);
    for my $e (names($s)) { if ($e ne 'objects' && lacks("$s$e", "$t$e")) { say_('KEPT', $c, $p); last } }
    return }
  # (a .git that is a file, of a submodule: the zip brought it, and the repository is elsewhere)
  if (there("$t.git") && there("$s.git") && (-d "$s.git" || lacks("$s.git", "$t.git"))) { say_('KEPT', $c, $p); return }
  # .git last: when this is cut off, an import once more sees a project that is not there yet, and brings the rest
  for my $e (sort { ($a eq '.git') <=> ($b eq '.git') } names($s)) {
    next if $e eq '.git' && $stuck;
    next if !there("$t$e") && put("$s$e", "$t$e");
    if (!there("$t$e")) { $stuck++; say_('STUCK', $c, "$p$e", $why); next }
    if (!-l "$t$e" && -d "$t$e" && !-l "$s$e" && -d "$s$e") { merge($S, $c, "$p$e/"); next }
    next if !lacks("$s$e", "$t$e");
    my $at = beside("$s$e", $c, "$p$e");
    if ($at) { say_('DIFF', $c, "$p$e", $at) } else { $stuck++; say_('STUCK', $c, "$p$e", $why) } } }
if ($mode eq 'put') {
  my $S = "$D/in/$TOP";
  mkdir "$D/in" or die "Cannot make a folder: $!\n";
  open(my $m, '>', "$D/members") or die "Cannot write: $!\n"; print $m "$TOP/$_\0" for @here; close $m;
  my $r = system('tar', '-xzpf', $F, '--no-same-owner', '--delay-directory-restore', '-C', "$D/in", '--null', '--verbatim-files-from', '-T', "$D/members");
  exit 4 if $r; # nothing was brought into a chat yet
  unlink $F;
  for my $c (@here) { next if -l "$S/$c" || !-d "$S/$c";
    @drop = (); check("$S/$c");
    for my $x (@drop) { unlink $x; say_('LINK', $c, substr($x, length "$S/$c/")) }
    mkdir "$W/$c";
    if (-l "$W/$c" || !-d "$W/$c") { $stuck++; say_('STUCK', $c, '', 'no folder'); next }
    my $was = $stuck; $stuck = 0; # counted for this chat alone: its .git waits for all of its files
    merge($S, $c, ''); say_('DONE', $c) if !$stuck;
    $stuck += $was }
  exit($stuck ? 5 : 0) }
`;

const q = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
// (the number may be another program's by now, after the phone started again: only one that has this folder in its command)
const killCmd = (dir) => `P=$(cat ${q(dir + '/pid')} 2>/dev/null); [ -n "$P" ] && grep -qaF ${q(dir)} "/proc/$P/cmdline" 2>/dev/null && kill -- "-$P" 2>/dev/null`;
/** Start one of the script's jobs in the background: it can take longer than one command may run. here: folder names. */
export function chatsJobCmd(mode, here, { dir = DIR, work = WORK, file = '' } = {}) {
  return [
    killCmd(dir), // one that an app closed meanwhile left running
    `D=${q(dir)}; rm -rf "$D"; mkdir -p "$D"; chmod 700 "$D"`,
    `printf '%s' '${btoa(SCRIPT)}' | base64 -d > "$D/job.pl"; printf '%s' '${btoa(here.map((x) => x + '\n').join(''))}' | base64 -d > "$D/here"`,
    `setsid nohup sh -c 'echo $$ > "$0/pid"; LC_ALL=C TZ=UTC perl "$0/job.pl" "$1" "$0" "$2" "$3"; echo $? > "$0/job.exit"' "$D" ${mode} ${q(work)} ${q(file)} > "$D/log" 2>&1 < /dev/null &`,
    'echo "@@STARTED"',
  ].join('\n');
}
/** How it is doing: @@EXIT <code> or @@RUN (neither: it never began), @@SIZE <bytes of the packed file>, @@FREE <KB on the phone>; at its end what it said. */
export function chatsStatusCmd({ dir = DIR } = {}) {
  return [
    `D=${q(dir)}`,
    // before the size: when it ends in between, the size would be the one of before
    'E=; [ -s "$D/job.exit" ] && E=$(cat "$D/job.exit")',
    // stopped by Android (it ends other programs of an app when it wants the memory): it never says its end
    'P=$(cat "$D/pid" 2>/dev/null); if [ -z "$E" ] && [ -n "$P" ] && ! kill -0 "$P" 2>/dev/null; then E=$(cat "$D/job.exit" 2>/dev/null); E=${E:-137}; fi',
    'S=0; [ -f "$D/chats.tar.gz" ] && S=$(wc -c < "$D/chats.tar.gz"); echo "@@SIZE $S"; echo "@@FREE $(df -Pk "$D" 2>/dev/null | tail -n 1 | sed "s/  */ /g" | cut -d" " -f4)"',
    'if [ -n "$E" ]; then echo "@@EXIT $E"; echo "@@SKIPPED $(grep -c "Cannot" "$D/log" 2>/dev/null)"; echo "@@OUT"; for K in CHAT HERE KEPT DONE BAD OTHER; do grep "^$K" "$D/out" 2>/dev/null | head -n 5000; done; for K in DIFF LINK STUCK; do echo "N$K $(grep -c "^$K" "$D/out" 2>/dev/null)"; grep "^$K" "$D/out" 2>/dev/null | head -n 5; done; echo "@@LOG"; tail -n 5 "$D/log" 2>/dev/null; elif [ -n "$P" ]; then echo "@@RUN"; fi; true',
  ].join('\n');
}
/** → { done, runs, code, size, free (bytes, NaN when not known), skipped, chats: [{ folder, files, bytes, gits }], bad: why the file is
 * refused, here: git projects both have, kept: the same after 'put', brought: [folders], diff, links, stuck: the first five of each, log } */
export function parseChatsStatus(text) {
  const t = String(text || '');
  const num = (re) => Number(re.exec(t)?.[1] ?? NaN);
  const code = num(/^@@EXIT (\d+)/m);
  const lines = (/^@@OUT\n([\s\S]*?)^@@LOG$/m.exec(t)?.[1] || '').split('\n').map((l) => l.split('\t'));
  const of = (k) => lines.filter((l) => l[0] === k).map((l) => ({ folder: l[1], path: l[2] || '', more: l[3] || '' }));
  const count = (k) => Number(lines.find((l) => l[0].startsWith(`N${k} `))?.[0].split(' ')[1] || 0);
  return {
    done: !Number.isNaN(code), runs: /^@@RUN$/m.test(t), code, size: num(/^@@SIZE (\d+)/m) || 0, free: num(/^@@FREE (\d+)/m) * 1024, skipped: num(/^@@SKIPPED (\d+)/m) || 0,
    chats: lines.filter((l) => l[0] === 'CHAT').map((l) => ({ folder: l[1], files: Number(l[2]), bytes: Number(l[3]), gits: Number(l[4]) })),
    here: of('HERE'), kept: of('KEPT'), brought: of('DONE').map((x) => x.folder), others: of('OTHER').length, bad: of('BAD')[0]?.folder || '',
    diff: of('DIFF'), diffs: count('DIFF'), links: of('LINK'), linked: count('LINK'), stuck: of('STUCK'), log: (/^@@LOG\n([\s\S]*)$/m.exec(t)?.[1] || '').trim().slice(-600),
  };
}
/** Stop what still runs and take everything of it away; a chat's folder is not touched. */
export const chatsCleanCmd = ({ dir = DIR, all = MOVE_DIR } = {}) => `${killCmd(dir)}; ${killCmd(all)}; rm -rf ${q(all)}; true`;
const alive = (dir) => `{ P=$(cat ${q(dir + '/pid')} 2>/dev/null); [ -n "$P" ] && kill -0 "$P" 2>/dev/null && grep -qaF ${q(dir)} "/proc/$P/cmdline" 2>/dev/null; }`;
/** Does a job (this file's or movedata.js') that an app closed meanwhile left still run? Else how the home folder's one ended, if it did. */
export const jobsLeftCmd = ({ dir = DIR, all = MOVE_DIR } = {}) => `if ${alive(dir)} || ${alive(all)}; then echo "@@RUN"; else echo "@@OVER $(cat ${q(all + '/home.exit')} 2>/dev/null)"; fi`;
/** Is a picked file this one, and not a Linux home file? */
export const isChatsCmd = (file) => `N=$(tar -tzf ${q(file)} 2>/dev/null | head -n 1); case "$N" in ${TOP}/*) echo "@@CHATS";; *) echo "@@OTHER";; esac`;

// a phone with less than this left is as good as full: the job is stopped, or other apps (and this app's own saves) would fail
export const LEAVE_FREE = 100 * 1024 * 1024;
const MARK = 'ocm_moveChats'; // (not "ocm.…": those are moved with the export)
const mark = (on) => {
  try {
    if (on) localStorage.setItem(MARK, on);
    else localStorage.removeItem(MARK);
  } catch {
    /* no storage: then a cut-off job's files are only taken away by the next one */
  }
};
const run = async (cmd, timeoutMs = 30000) => (await runShell(cmd, { id: SHELL, timeoutMs, mounts: `${await hostPath('work')}:${WORK}` }))?.output;
/** From before a big file is made or picked until cleanChats: an app closed meanwhile takes it away at its next start. what: 'home' while /root is unpacked. */
export const beginChats = (what = '1') => mark(what);
export async function cleanChats() {
  await run(chatsCleanCmd(), 60000);
  mark(false);
  usedShells.add(SHELL);
  await releaseShell(SHELL); // it was only for this
}
/**
 * Waits for what runs on in Linux although the page started anew (decision 717): it was ended half-way, with half of /root
 * replaced. → { exit: how the home folder's tar ended, null when it was cut off } or null when Linux does not answer
 */
export async function jobsOver({ wait = 3000 } = {}) {
  for (let silent = 0; silent < 5; ) {
    const t = (await run(jobsLeftCmd()).catch(() => '')) || '';
    const over = /@@OVER ?(\d*)/.exec(t);
    if (over) return { exit: over[1] ? Number(over[1]) : null };
    silent = /@@RUN/.test(t) ? 0 : silent + 1;
    await new Promise((r) => setTimeout(r, wait));
  }
  return null;
}
/** Was the app closed in the middle of a job? Then its files are still there. → '' or what it was (beginChats) */
export const chatsCutOff = () => {
  try {
    return localStorage.getItem(MARK) || '';
  } catch {
    return '';
  }
};
/** Run a job and wait for it. mode 'look' | 'pack' | 'list' | 'put'; onProgress(bytes packed so far). Throws when the phone gets full. */
export async function chatsJob(mode, here, { file = '', onProgress = null, wait = 1000 } = {}) {
  await run(chatsJobCmd(mode, here, { file }));
  for (let silent = 0; ; ) {
    await new Promise((r) => setTimeout(r, wait));
    const s = parseChatsStatus(await run(chatsStatusCmd()).catch(() => '')); // one that fails says nothing about the job
    if (s.code === 127) throw new Error('it needs the Debian Linux (Settings › Connections › Linux terminal)'); // no Perl
    if (s.code === 137) throw new Error('Android stopped it. Keep the app open and try again');
    if (s.done) return s;
    silent = s.runs ? 0 : silent + 1;
    if (silent >= 5) throw new Error('Linux does not answer'); // an export must not wait for this for ever
    if ((mode === 'pack' || mode === 'put') && s.free < LEAVE_FREE) throw new Error('there is not enough free space on the phone');
    onProgress?.(s.size);
  }
}
/**
 * Before 'put': the restored files go from the app into each chat's Linux folder. Then the import finds them there and adds the
 * rest. The other way round the next sync finds two copies of each file it never saw before, and tells the model they differ.
 */
export async function chatsIntoLinux(ids) {
  for (const id of ids) {
    if (wsKey(id) !== id) continue; // it works in another chat's folder now: its own is not synced
    await getWorkspaceById(id).then((w) => syncWork(w, id)).catch(() => {}); // the chat's next command tries again, and says why
  }
}
// (no answer: taken for a Linux home file, as every file was before there were two kinds)
export const isChatsFile = async (file) => /@@CHATS/.test(await run(isChatsCmd(file), 60000).catch(() => ''));

// ---------- what is said (name(folder) → the chat's name) ----------
const n = (k, one, many = one + 's') => `${k} ${k === 1 ? one : many}`;
const sum = (list, k) => list.reduce((t, c) => t + c[k], 0);
const some = (list, of) => [...new Set(list.map(of))].slice(0, 3).join(', ');
const at = (x, name) => `“${name(x.folder)}”${x.path ? ` (${x.path.replace(/\/$/, '')})` : ''}`;
/** Before the export. look: what 'look' said. */
export function packQuestion(look, name, size) {
  const { chats, free, others } = look;
  const bytes = sum(chats, 'bytes');
  const big = [...chats].sort((a, b) => b.bytes - a.bytes)[0];
  return [
    `Also save the chats' Linux folders, as one more file? Git projects made there, with their commits, and files over 32 MB are in none of the other files.`,
    `${n(chats.length, 'chat')}, ${sum(chats, 'gits')} git ${sum(chats, 'gits') === 1 ? 'project' : 'projects'}, ${size(bytes)} before packing${chats.length > 1 ? ` (the biggest: “${name(big.folder)}”, ${size(big.bytes)})` : ''}.${free < 2 * bytes + LEAVE_FREE ? ` It may not fit: ${size(free)} are free on this phone, and up to ${size(2 * bytes)} are needed for a while.` : ''}`,
    `Left out: node_modules, virtual environments, caches and build folders${others ? `, and ${n(others, 'git project')} of deleted chats` : ''}. Addresses in a git project can hold a sign-in: keep this file as private as the others.`,
    'Cancel exports the rest without it.',
  ].join('\n\n');
}
/** Before the import. list: what 'list' said; mine: its chats that are on this phone. */
export function importQuestion(list, mine, name, size) {
  const away = list.chats.length - mine.length;
  const here = list.here.filter((h) => mine.some((c) => c.folder === h.folder));
  return [
    `Import the Linux folders of ${n(mine.length, 'chat')} (${size(sum(mine, 'bytes'))}, ${n(sum(mine, 'gits'), 'git project')})?`,
    `Nothing here is replaced: a file that is already there stays, and when the one in the file differs, it goes into a folder “imported-files” of that chat.${here.length ? ` ${n(here.length, 'git project is', 'git projects are')} already here and ${here.length === 1 ? 'stays as it is: the one' : 'stay as they are: those'} in the file ${here.length === 1 ? 'is' : 'are'} left out, with ${here.length === 1 ? 'its' : 'their'} files – ${some(here, (x) => at(x, name))}${here.length > 3 ? '…' : ''}.` : ''}`,
    ...(away ? [`${n(away, 'chat')} of the file ${away === 1 ? 'is' : 'are'} not on this phone and left out. To get ${away === 1 ? 'it' : 'them'}, restore the zip first.`] : []),
    'Only import a file you made yourself: a git project can hold scripts that run.',
  ].join('\n\n');
}
/** After it. r: what 'put' said. */
export function importSaid(r, name) {
  const out = [`Linux folders of ${n(r.brought.length, 'chat')} imported.`];
  if (r.kept.length) out.push(`${n(r.kept.length, 'git project was', 'git projects were')} already here and ${r.kept.length === 1 ? 'stays as it is' : 'stay as they are'}: ${some(r.kept, (x) => at(x, name))}${r.kept.length > 3 ? '…' : ''}.`);
  if (r.diffs) out.push(`${n(r.diffs, 'file')} here ${r.diffs === 1 ? 'differs from the imported one and stays. The imported one is' : 'differ from the imported ones and stay. The imported ones are'} in the folder ${some(r.diff, (d) => `“${d.more}”`)} of the chat – look which you want: ${some(r.diff, (x) => at(x, name))}${r.diffs > 3 ? '…' : ''}.`);
  if (r.linked) out.push(`${n(r.linked, 'link')} out of the chat's folder ${r.linked === 1 ? 'was' : 'were'} left out: ${some(r.links, (x) => at(x, name))}${r.linked > 3 ? '…' : ''}.`);
  if (r.stuck.length) out.push(`✗ Not everything could be moved in: ${some(r.stuck, (x) => at(x, name))} – ${r.stuck[0].more || 'no reason given'}. Import the file once more.`);
  return out.join(' ');
}
