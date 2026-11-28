# Delete through the Recycle Bin, not `rm`

Herdr exposes `readTextFile` and `writeTextFile` and nothing else for the filesystem,
so deleting has to go through `exec`. The obvious command is `rm`, and it is the wrong
one for this feature: a tree is a place where a row is selected by eye and a key is
pressed, which is exactly where a mis-aimed delete happens. There is no undo in the
mod, and a terminal command cannot offer one.

So `removePath()` is recoverable by default:

- **Windows** — `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile` /
  `DeleteDirectory` with `SendToRecycleBin`, through PowerShell. The path arrives as a
  `param($p)` argument, so a name with `[`, `*` or `$` is taken literally.
- **macOS** — `osascript` telling Finder to delete the `POSIX file`, which is the
  documented route to the Trash.
- **Linux** — plain `rm`, because a trash CLI is not something to depend on. This is
  the one platform where a delete is final.
- **A folder on another machine** — `rm -rf` through `exec({on})`. The remote has no
  Recycle Bin this mod can reach, and the confirm dialog says the delete is permanent
  before it runs.

A symlink is unlinked, never followed: removing a link must not take the folder it
points at with it. `dir` and `link` come from the tree's own `stat`, so no extra call
is needed to tell them apart.

**Consequences.** The delete is one `exec` per action, which is slower than a syscall
and shows up as a small delay on a big folder. In exchange a wrong `d` costs a trip to
the Recycle Bin rather than the file. The confirm dialog stays: recoverable is not the
same as free, and it is the only place the path is shown before it goes.

**Gotcha worth recording.** The first version left `$p` unset in the PowerShell
one-liner. The .NET call threw, PowerShell wrote the exception to stderr, and the
process still exited 0 — so the mod reported "File deleted" and nothing was deleted.
`param($p)` fixes the path and `$ErrorActionPreference = 'Stop'` makes the failure
reach the exit code. Both are load-bearing.

**Considered.** Shelling out to `rm` everywhere for consistency, with an `--undo` note
in the README. Rejected: consistency across platforms is worth less than the file
surviving a mistake, and the Linux case is the only one that loses the safety.
