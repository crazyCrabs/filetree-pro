# 0040 — A mount does not keep the last mount's editors

Reported: with two or more tabs open, switching between them raises

```
This view could not be re-rendered
this editor state has been released and can no longer be rendered
    at new (eval_script:1559:56)
    at render (…\mods\filetree-pro\main.js?v=10:5031:37)
```

## What is actually wrong

`EditorState` is owned by the mount that created it, and a released state throws on every
read — including the read `Editor.new()` does before drawing.

The documents themselves survive a re-mount on `globalThis` (spec 0035). Their `code` fields
go with them, and that is the bug: the objects are plain data and cross fine, but the native
state inside them belongs to the script instance that made it, and the host frees it when it
tears that instance down.

### The first fix was wrong, and the measurement says why

The first attempt rebuilt an editor only when `state.value()` threw. It passed a probe that
switched layouts, and it still failed on a hot reload. A probe logging every stage of the
mount shows why:

```
MOUNT-START #2   docs=[a.txt:alive, b.txt:alive, c.txt:alive]   ← init, still answers
MOUNT-BEFORE-REHYDRATE #2  docs=[a.txt:alive, …]
REHYDRATE-IN #2  docs=[a.txt:alive:t=3, …]                      ← so nothing was rebuilt
MOUNT-AFTER-REHYDRATE #2  docs=[a.txt:alive, …]                 ← still answers
RENDER #2        code=DEAD docs=[a.txt:DEAD, b.txt:DEAD, c.txt:DEAD]   ← 3 ms later, all dead
```

**The host mounts the new view before it tears down the old one.** The release lands between
`init` and the first `render`, so a liveness check at `init` answers *yes* for states that are
about to die — and then the frame is drawn from a dead one.

The only sound question is **who built this state**. A state that survives a mount is by
definition not one this mount built.

## What changes

**`doc.text` holds the text**, updated in the `change` handler, in `afterProgrammaticEdit`,
and after a save. `doc.base` cannot stand in for it: `base` is the *disk* snapshot, and the
whole point of a dirty document is that the two differ.

**`doc.editor` holds the mount id that built the editor**, and `this.mountId` comes from a
counter on `globalThis` so it keeps rising across mounts.

**`buildEditor(doc, text)`** builds a document's editor and stamps it. Both the first read and
the rebuild go through it; `openDoc` and `revealCreated` call it instead of each carrying a
copy of that block.

**`rehydrate(cx)` runs in `init` on every re-mount** and rebuilds every document whose
`editor !== this.mountId` — unconditionally, with no liveness check. Two cases are skipped:

- an image or a rendered Markdown document, which never had an editor;
- nothing else. A document whose state still answers is rebuilt anyway, because it belongs to
  the previous instance and will die before the first frame.

A document whose read was still in flight has no `text`, and the task that would have filled
it belonged to the mount that went away (`live()` compares `this.ctx`), so it is read again
rather than left on "Loading file…" forever.

`FileTree.alive(state)` still exists and is still used to answer "can this be read", but it
is **not** the rebuild test. That is the trap this spec records.

### What is lost on a re-mount

The undo history, the caret and the selection. They live inside the released state and cannot
be read back — `selected_range()` throws on it too. The text is kept, so nothing typed is
lost; only the ability to undo past the reload.

## The install script, which this uncovered

`scripts/install.ps1` copied to a staging folder and then did `Remove-Item $dest` followed by
`Move-Item $stage $dest`. Both halves are wrong while the app is running:

- **The gap.** Between the delete and the move, `<dest>/main.js` does not exist. Herdr reloads
  on the change and reports `no main.js in <dest>`, parking the panel on that error until the
  next reload. Measured.
- **The handle.** Moving the *old folder* aside fails outright — `being used by another
  process` — so the whole install throws and leaves the mod uninstalled.

Now the stage is built and validated, then its files are copied **over** the existing ones
with `main.js` last. Nothing is ever absent, a failure before `main.js` leaves the old working
copy in place, and the script runs repeatedly while the app is open.

## What this deliberately does not do

- **No change to when a re-mount happens.** That is the host's decision, and 0035's reason for
  carrying documents at all — an image opened during start — still holds.
- **No re-read from disk on a re-mount.** A dirty document would lose its text, and a
  read-only document (a commit's version, a truncated file, a remote folder) has nothing on
  disk to re-read.
- **No attempt to keep the caret.** Recorded on every keystroke it would still be wrong after
  a pointer-only move, and a caret in the wrong place is worse than one at the top.
- **No per-frame liveness guard in `render`.** It would hide the next instance of this bug
  behind a "DEAD" placeholder instead of failing loudly, and the real fix is to never hold a
  state across a mount.

## Verified by

- A probe in the installed copy that logs every stage of a mount with a timestamp and asks
  each carried state whether it still answers. Before the fix: `REHYDRATE-IN … alive` then
  `RENDER code=DEAD` 3 ms later. After: `code=alive` on every frame, `errors: []`.
- Four consecutive hot reloads with three tabs open and an edit made in between:
  `REHYDRATE-IN #5 docs=[a.txt:t=3, b.txt:t=3, c.txt:t=10]` — the edited text survived, and
  every tab stayed `alive`.
- `scripts/test-tabs.cjs`: 36 assertions. The load-bearing one is *"a live state from an
  earlier mount is still rebuilt"* — it fails if the liveness check comes back. Neutering
  `rehydrate` fails 4 of them.
- `install.ps1` run twice in a row with the app open: `installed` and `check passed` both
  times, no staging folder left, repo and installed copy byte-identical.
- `node --check`; `herdr-app check`.
