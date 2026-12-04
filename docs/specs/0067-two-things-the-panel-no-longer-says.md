# 0067 — Two things the panel no longer says

Two reports, both "this is noise now":

1. **`?:1 M:2` on a folder row** is not wanted. There is a git panel for that.
2. **Open in VS Code** is not wanted. "Open in default app" is enough.

Both are removals, so the interesting part of this spec is what *else* goes with them.

## 1. The folder counts

`countChips` draws three numbers on a **folder** row — `?:n` untracked, `M:n` modified,
`D:n` deleted — totalled over the whole subtree. A **file** row instead draws one status
letter (`M`, `?`, `D`). The counts exist because a folded folder hides its files, so the
row was the only place the subtree's state showed.

**Why they go.** A folder's subtree totals are what a git panel is for, and the number was
also the widest thing on a 320px row — it sat right of the name and pushed `docs/specs`-deep
names into truncation. A file row's single letter stays: that is the row's own state, and it
is what tells you a file is modified before you open it.

What goes with it:

- `countChips()` itself, and its call in `row()`.
- `git.counts` — **not** the map, which `summary()` still reads for the branch row's
  `12 files · +34 −12`, but the per-folder filling in `parseStatus` (`up(rel, …)` walking
  ancestors and incrementing a triple). With no reader it is dead work on every status read.
- The `counts` branch in `row()`'s badge logic, which becomes: a file shows its status letter,
  an ignored row shows `⊘`.

`rekeyMarks` keeps re-keying `counts` — it is one line in a function whose whole point is
"every map a row reads", and removing one of them there is how a half-re-keyed object gets
built the next time something reads it. The map stays in `emptyGit()` for the same reason.

## 2. Open in VS Code, and the mechanism under it

`externalApps` in `config.json` is a list of launchers, each probed once (a PowerShell start
per launcher, cached for 30 s) and shown as a menu row when the probe said yes. It was built
for "open this in VS Code" (spec 0057), and `config.json` ships exactly one entry:

```json
{ "label": "Open in VS Code", "kind": "command", "command": "code" }
```

**Why it goes.** "Open in default app" is the row people actually reach for, and it needs no
probe, no cache, no config. Two rows that open the same file in two editors is a choice the
panel does not need to offer — and the launcher row is also the slowest thing in the menu:
the popup could not open until the probe answered, so the first right-click after every
reload waited on a process.

**The whole mechanism goes, not just the entry.** Emptying `config.json` would hide the row
while leaving `probeApp`, `launchApp`, `availableApps`, `primeApps`, `runApp`, the
`m-app-*` rows and the `shared(NAME.app)` dispatch behind it — 400 lines that no config
reaches, and a menu that silently starts probing again if anyone puts an entry back. A
removed feature should be removed.

What that touches:

| Piece | What happens |
|---|---|
| `probeApp`, `launchApp`, `probeCache`, `PROBE_FOR` | deleted |
| `availableApps`, `primeApps`, `runApp` | deleted |
| `m-app-*` rows in `menuRows` | deleted |
| `shared(NAME.app)` branch, `seenApp` | deleted |
| `externalApps` in `DEFAULTS` and `config.json` | deleted |
| `primeApps(cx, () => this.openMenu(…))` at three call sites | becomes a plain `this.openMenu(…)` |
| `openMenu`'s `apps` field | deleted |

**`primeApps` was also the menu's delay.** Every call site is
`this.primeApps(cx, () => this.openMenu(…))` — the menu waited for the probes. Removing it
means the Files menu opens on the same frame as the click, which is a speed-up nobody asked
for but everybody gets.

## What stays

- **"Open in default app"** (`m-open`), unchanged: `openExternal(abs)` and one line.
- **A file row's status letter** and the `⊘` on an ignored row.
- **The branch summary's** `12 files · +34 −12` — that is the panel's own total, not a
  per-folder count.
- **`config.json` as a file.** It still holds `activity`, `follow`, `column` and `open`.

## What this deliberately does not do

- **No "configure external apps" replacement.** If a launcher is wanted later, it is a new
  spec with a reason; the panel is not keeping a slot warm for it.
- **No change to `openExternal`.** "Open in default app" is untouched.
- **No change to the Changes view's per-file `+n −n`.** That is a diff line count on the row
  the diff belongs to, not a subtree total.

## Verified by

- `scripts/test-menu.cjs`: the local file's row list is the one without `m-app-*`, and the
  popup's height follows the shorter list; a `default`-kind launcher is gone too (the entry
  itself no longer exists to be skipped).
- `scripts/test-follow.cjs`: a folder row's `menuRows` is unaffected; the project menu's four
  rows are unchanged.
- `scripts/test-marks.cjs`: `parseStatus` no longer fills `counts`, and the summary's totals
  still read correctly from `diff`/`xy`.
- On the running panel: a folder row shows no `?:n M:n`; a file row still shows its letter;
  right-clicking a file offers "Open in default app" and no VS Code row; the menu opens with
  no perceptible delay after a reload.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
