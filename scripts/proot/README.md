What `scripts/fetch-proot.sh` builds the app's proot from, next to proot's source (fetched from GitHub by tag, checked by SHA-256).

| File | What | Licence, source |
|---|---|---|
| `chronicle.patch` | the changes to proot, explained at its top | GPL-2.0-or-later, https://github.com/termux/proot |
| `stat-1-8445136.patch`, `stat-2-6d19f1f.patch`, `stat-3-0d19bc1.patch` | upstream's commits, unchanged: proot makes a stat itself, at the first of the two stops. After 5.1.107.105, in no release yet | GPL-2.0-or-later, https://github.com/termux/proot |
| `stat-4-statx.patch` | the same for `statx`, by Chronicle | GPL-2.0-or-later |
| `freeze-334e520.patch` | upstream's commit, fitted to this release: a program that moves data with `splice` or `sendfile` no longer freezes the others | GPL-2.0-or-later, https://github.com/termux/proot |
| `libtalloc_2.6.0_aarch64.deb` | Termux's package, unchanged | LGPL-3.0-or-later (talloc.h says so; Termux lists GPL-3.0), https://www.samba.org/ftp/talloc/talloc-2.6.0.tar.gz |
| `libandroid-shmem_0.7_aarch64.deb` | Termux's package, unchanged | BSD 3-Clause, https://github.com/termux/libandroid-shmem |

The packages are kept here because Termux deletes a version when the next one comes.
