# 0039 — A paste is one process, not twenty-four

Reported: copying and pasting in the tree feels slow.

`4ec008a` answered that with concurrency: four copy processes at a time, plus a
`sourceFolderFlags` pass to learn which sources were folders and a `pasteWaves` scheduler to
keep overlapping cuts apart. It is well written and it does not work. This spec replaces it.

## Measured

24 files of 2 KB, through this mod's own `copyPath` / `copyPaths`, on this machine:

| Shape | Time | Note |
|---|---|---|
| One process per file — the original | 1235 ms | 24 × `cmd /c copy` |
| Four at a time — `4ec008a` | 1234 ms | **no gain at all** |
| One process for the batch | **606 ms** | 24 × `Copy-Item` in one `powershell` |

An earlier run of the same comparison, with a wider fan-out, put the concurrent version at
1156–1306 ms against 1483 ms serial: a best case of 1.28×, and four workers *slower* than
two.

The reason is that a paste of N files is N process launches, and the launch is the cost
(202–220 ms, `RECIPE.md`). Four processes at once are four launches competing for the same
CPU; they do not overlap, they queue with extra scheduling. The only way to win is to launch
fewer processes.

Also measured, for the record, as alternatives that were rejected:

| Shape | Time | Why not |
|---|---|---|
| `robocopy` with a file list | 77 ms | exit codes are meaningless (`1` = copied, `0` = nothing to do), `/MOVE` on a folder was measured to leave the source in place while reporting success |
| `xcopy /e` of a whole folder | 109 ms | takes no file list — only valid when the entire folder is the selection |
| one `cmd` with `&`-joined `copy` lines | 62 ms, 0/24 arrived | `cmd /c` parses it as one command line and mangles the arguments |

## What changes

**`copyPaths(entries, on)` and `movePaths(entries, on)` replace the four helpers.**
One `powershell -Command` per batch, a loop inside it, one line of output per path
(`OK<TAB>path` / `FAIL<TAB>path<TAB>message`). The `Map` they return is keyed by source path,
so the caller keeps its per-path reporting: one locked file leaves the other nine copied and
says which one stayed.

**Two checks moved into the script**, because both are races JS cannot win from outside:

- `Test-Path` on the source. Without it `Copy-Item` reads a missing path as a wildcard
  pattern and copies nothing while reporting success — measured: a batch with one nonexistent
  source printed OK for it.
- `Test-Path` on the destination. `Copy-Item` into an existing folder **merges** it, so a
  paste whose name was already taken would silently mix two folders. `freeName` picks a free
  name already; this is the guard for something appearing between the listing and the copy.

**A cut copies first, then removes the source**, inside the same process, and only removes
after the copy reported OK. The old code used `cmd move`, which is a rename and fails across
volumes; `robocopy /MOVE` was measured to leave a folder's source behind while reporting
success. Copy-then-remove works across volumes and cannot lose a file: a failed copy leaves
the source where it was.

**`topMost(jobs)` drops a path whose parent is also in the batch.** Selecting `dir` and
`dir/file.txt` used to run both, and the second failed because its source left with the
first. The concurrent version needed a wave scheduler for this; dropping the child is the
same answer with less machinery.

**`[Console]::OutputEncoding=[Text.Encoding]::UTF8` on every batch script.** PowerShell's
stdout is the console code page, not UTF-8, so a CJK path came back as `????` and the `OK`
line never matched the path JS sent — the copy succeeded and was reported as a failure.
Found by the test for `中文 名.txt`; the same line was missing from the Recycle Bin batch
(0036), which had the same latent bug.

### Kept from `4ec008a`

The quiet success. A successful copy, cut, paste or path-copy no longer raises a toast; only
failures do. That was a real request and it is unrelated to the performance work.

### Reverted from `4ec008a`

`sourceFolderFlags` and `dirOfRel`. Neither is needed: `Copy-Item -Recurse` copies a folder
whether or not the caller knew it was one, so the question "is this a directory" — and the
extra listing per parent that answered it — disappears. `pasteWaves` and `runPasteJobs` go
with them.

## What this deliberately does not do

- **No concurrency.** Measured to buy nothing, and it would put N error dialogs on screen
  when N paths are locked.
- **No `robocopy`.** 77 ms against 606 ms is real, but its exit codes cannot express
  per-path success, and its `/MOVE` was measured to be wrong for folders. Correct error
  reporting is worth 500 ms on a batch of 24.
- **No change to the clipboard formats**, the local-only rule, the same-folder cut no-op, or
  the `name (2).ext` collision naming.
- **No change to rename or the image staging**, which still use the single-path `copyPath` /
  `movePath`.

## Verified by

- `scripts/test-paste.cjs`: 27 assertions against the shipped helpers — name reservation
  (including case folding), duplicate basenames from different folders, cut-into-own-folder,
  `topMost`, and an end-to-end batch of 11 entries including a folder, a CJK name and an
  apostrophe. Plus the failure paths: a missing source, an occupied destination, and a move
  that must not delete its source.
- The measured comparison above, on this machine, recorded rather than estimated.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; the repo copy and
  the installed copy are byte-identical.
