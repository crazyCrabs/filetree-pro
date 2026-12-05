# 0070 — Four things that cost time, and the code they share

The request was "make it 100× faster and delete half the code". Measured first, because both
numbers are claims about this program and this program's numbers are on the record:

| What | Measured | Where |
|---|---|---|
| `rows()` over 60,300 rows | **4.3 ms** | bench against the real method |
| `rows()` over 10,100 rows | **0.56 ms** | same |
| `collator` sort, 2,000 names | 2.2 ms | same |
| one `git` process | 27–35 ms | `execFileSync`, `READ` flags included |
| `buildIndex` (first search keystroke) | **531 ms** | PowerShell recursive listing |
| same walk, native `readdir` | **0.8 ms** | measured on the same tree |
| `pumpFileSizes`, one folder | **655 ms** | PowerShell `Get-ChildItem` |
| Changes view, one refresh | **166 ms** | 7 `git` processes, two of them the same read |
| `fs/promises.readdir` on a project root | **1 ms** | probe in the running panel |

So "100×" is true of exactly one path — search's first keystroke — and false of the rest:
the panel's own JS is 0.1–4 ms and there is no 100× in it. And "half the code" is 2,596 of
5,191 code lines, which no amount of tidying reaches: the file has **one** uncalled function
(`imageSize`), zero uncalled constants, and four methods that are called only by the host
(`init`, `render`, `copySelection`, `repoFor`). The code is not padded; it is large.

What this spec does is the four things the measurements actually point at, and the fourth is
the only place a real deletion lives.

## 1. Search builds its index natively

`buildIndex()` starts one `powershell` process that walks the whole project with
`Get-ChildItem -Recurse`: **531 ms**, paid on the first keystroke after the query stops being
empty, and paid again whenever `this.index` is dropped (`changed()`, a structural watch batch,
a folder switch).

`fs/promises.readdir` answers in **1 ms** on the same folder (probed in the running panel,
`withFileTypes: true`, 12 entries). The whole walk with it is **0.8 ms** — 664× — and it is
the same call `listDir()` already uses on every folder expansion.

**This is also a bug, not only a slow path.** `listDir()`'s native branch is inside
`try { } catch { }`, and the catch falls through to PowerShell. A refused `readdir` would
therefore be invisible: every folder would quietly cost 425 ms and nothing would say so. The
probe answered that question before any of this was written: `readdir` works on a project
root, 1 ms. (`mkdir` does **not** — "outside every granted write root". Read is granted,
write is not, and this spec only needs read.)

The native walk:

- visits with an explicit stack, not recursion, so a deep tree cannot blow the stack;
- prunes `PRUNE` by **name at any depth** (`node_modules` nested three levels down is still
  pruned), and `HOME_PRUNE` only at the home folder, as the PowerShell version does;
- stops at 40,000 paths, the same ceiling;
- keeps the depth limits (`5` at home, `12` elsewhere);
- answers `{ dirs, all }` with the same shapes the search already reads.

The PowerShell and `find` branches are **kept**, after the native one. If `readdir` fails
(a remote folder, a permission the host refuses) the behaviour is exactly what it is today,
which is the reason to keep them rather than delete them.

## 2. One status read instead of two

`readGit()` (Files view) and `readChanges()` (Changes view) each run their own `git status`,
with different flags:

| Caller | Flags | Why |
|---|---|---|
| `readGit` | `-unormal --ignored=traditional` | the tree draws one row per entry, not one per untracked file |
| `readChanges` | `-uall`, no ignored | the list needs one row per untracked file, and both status letters |

A refresh in the Changes view runs `readGit` **and** `readChanges`: the same question twice,
~35 ms each, plus two `rev-parse`s and two `diff --numstat`.

**Measured: `-uall --ignored=matching` answers both.** On a repository with 5,000 untracked
files and an ignored `node_modules`, that one call took 43.6 ms and produced 5,009 records —
against 48.7 ms + 41.2 ms for the two it replaces. Parse time fell too (2.9 ms against 5.5).

The two flags are the decision, and each was measured:

- **`-uall`** because the Changes list needs every untracked file. The tree only *displays*
  untracked paths that are in `entries`, so extra records cost parse time and nothing else —
  2.9 ms at 5,000 files.
- **`--ignored=matching`, not `traditional`.** This is the argument spec 0055 closed, and the
  reason it closed is the reason it is right here: 0055 measured that the two modes differ
  **only at `-uall`**, where traditional lists all 4,301 files inside `node_modules` and
  matching answers two directory lines. 0055 said, in as many words, "with `-uall` the
  argument would matter, and matching would be the right one". This spec is that case.

`parseStatus` needs no change: matching still emits `!! node_modules/`, and the walk-up in
`isIgnored` already handles a folded directory.

**What changes structurally:** one read produces one `git` object, and both views read it.
`readGit` keeps its narrow pass (the tree's own counts, the branch, the nested checkouts);
`readChanges` becomes a `then`-callback on the same read rather than a second one. A refresh
in the Changes view is 4 processes instead of 7: ~100 ms instead of 166 ms.

**Not merged:** the nested-checkout reads (spec 0059). They are one `status` per checkout in
a different repository, so they are not the same question and cannot share an answer.

## 3. Sizes for every visible folder in one process

`pumpFileSizes()` starts **one PowerShell per folder** with visible file rows, each ~655 ms.
Ten expanded folders with Σ on is ten processes.

One call answers all of them: `Get-ChildItem -LiteralPath <dir>` per folder inside one
`-Command`, emitting `dir\tname\tsize\tlink` lines. The parse is a split; the cost is one
process start (~270 ms) plus the listings, which are the same listings.

Only folders not already in `sizedDirs` are asked, so the steady state is still zero
processes. The native `readdir` cannot help here: `Dirent` has no size, and `fs/promises` has
no `stat` (RECIPE).

## 4. The comments, compacted — and the honest number

2,835 of 8,353 lines were comments (33.9%), written to the standard in `AGENTS.md`: explain
*why*, name the trap, the rejected alternative, the measurement. They are not noise, and
deleting them is not a speed-up — it is trading the record for a line count.

**What this spec originally claimed was wrong.** It said the compaction would reach −900 to
−1,200 lines. Measured after doing it: **−236 comment lines** (2,835 → 2,599), **−221 lines
total** (8,353 → 8,132, −2.6%), and **+13 code lines**, because items 1 and 3 added
`walkNative` and `readSizes` (~45 lines). The spec's number was written before the work and
was optimistic by a factor of five.

The reason is visible in the result: 203 comment blocks of two lines or fewer were checked as
"restates the code", and every one of them carried a fact — a measured number (`531 ms`,
`4,301 lines`), a rejected alternative (`↥` renders as `↑` at 12px), or a host trap
(`on_size_change` needs a stable `id`). Deleting them would make the next reader repeat the
measurement. So the compaction is a **compression**: 118 blocks of five lines or more were
rewritten to say the same thing in fewer words, and nothing that a future reader would
re-litigate was dropped.

Anything past −2.6% means deleting features, not prose. That is a different decision, and this
spec does not make it.

## What this deliberately does not do

- **No rewrite of `render`.** 369 lines, called every frame, and 0.1–4 ms of the time is in
  it. Splitting it would be a readability change dressed as a speed-up.
- **No removal of the PowerShell / `find` fallbacks.** They are the remote-folder path.
- **No change to what the tree shows.** `-unormal` versus `-uall` was a display decision;
  the merged read keeps the display identical because the tree only draws paths it has.
- **No deleting comments that carry a measurement.** See item 4: this is why the file is
  −2.6% and not −50%.
- **No feature removed to reach a line count.** Deleting the lane graph, the two-column diff,
  nested checkouts, undo or drafts would be ~1,000 more lines and about −15% — and it would
  be five features gone to satisfy a number. That is a different request.

## What the measurements say after the work

Run `node scripts/bench.cjs`. On this machine, this repository:

| What | Before | After |
|---|---|---|
| search's first keystroke | 563 ms (PowerShell walk) | **2.6 ms** (native walk) — 221× |
| Changes view, one refresh | 198 ms, 7 processes | **116 ms**, 4 processes |
| Σ sizes, 4 folders | 1,728 ms | **475 ms** |
| `rows()` over 60,300 rows | 4.07 ms | 3.91 ms (unchanged; this was never the cost) |

"100×" is true of the search keystroke and false of the rest. That is the finding, not a
shortfall: the panel's own JS was already 0.1–4 ms, and no amount of rewriting makes a
4 ms function 100× faster.

## How this is verified

- `node --check mods/filetree-pro/main.js`.
- `pwsh -File scripts/install.ps1` reports `check passed`; repo and installed copy identical.
- New `scripts/test-index.cjs`: the native walk against a fixture tree — pruning by name at
  depth, the home prune, the depth limit, the 40,000 ceiling, and `dirs`/`all` shapes equal
  to what the search reads.
- New `scripts/test-status.cjs`: one merged `status` string parsed for both views — the tree
  sees the same `status`/`xy`/`ignored` it saw from `-unormal --ignored=traditional`, and the
  Changes list sees the same rows it saw from `-uall`.
- `scripts/test-*.cjs` all still pass (713 now: the 668 from before plus 16 in `test-index`
  and 29 in `test-status`).
- Measured after: first search keystroke, Changes refresh, and one size pass — printed by
  `scripts/bench.cjs`, committed so the next reader can re-run them rather than trust this
  table.
