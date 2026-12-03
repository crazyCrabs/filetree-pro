# 0040 — A mount does not inherit the last mount's editors

Reported: with two or more tabs open, switching between them raises

```
This view could not be re-rendered
this editor state has been released and can no longer be rendered
    at new (eval_script:1559:56)
    at render (…\mods\filetree-pro\main.js?v=10:4988:37)
```

## What is actually wrong

`EditorState` is owned by the mount that created it. When the host drops a view it releases
those states, and a released state throws on every read — including the read `Editor.new()`
does before drawing. Measured with a probe that asks each carried state for its text at
`init`:

```
MOUNT #1 carried=none
MOUNT #2 carried=a.txt:DEAD(this editor state has been released), b.txt:DEAD(…), c.txt:DEAD(…)
RENDER-DEAD c.txt …
```

Spec 0035 put the documents on `globalThis` so a re-mount would not drop a file that was
opened during start. The documents are carried; the `EditorState` inside each one is **not
carried by the host**, only by us, and by the time the next mount looks at it, it is dead.

That is why it looked like a tab bug. It is not one: any re-mount with a file open poisons
the strip. The reported `v=10` is the tell — the mod had been reloaded ten times in that
session (`scripts/install.ps1` saves the file, and a save reloads the mod). After a reload
the panel keeps drawing its last good frame; the first thing that asks for a new frame is a
tab click, so a tab click is where the error surfaced. Switching host tabs and
`layout.hide/show` do not re-mount (re-measured); a layout switch and a mod reload do.

## What changes

**The text moves onto the document.** `doc.text` holds what the editor holds, updated on
`change` and on a programmatic edit. `doc.base` alone is not enough: it is the *disk*
snapshot, and the whole point of a dirty document is that the two differ.

**`buildEditor(doc, text)` builds a document's editor**, and both the first read and the
rebuild go through it. It sets `doc.text`, creates the `EditorState`, and installs the
`focus` / `blur` / `change` handlers. `openDoc` and `revealCreated` call it instead of each
carrying their own copy of that block.

**`rehydrate(cx)` runs on every mount after the folder is settled.** For each carried
document it rebuilds the editor from `doc.text`. Two cases are not rebuilt:

- a document whose `code` still answers `value()` — it belongs to this mount already, and
  rebuilding would throw away its undo history for nothing;
- an image or a rendered Markdown document, which never had an editor.

A document whose read was still in flight when the last mount went away has no `text` yet,
and the task that would have filled it belongs to that mount (`live()` compares
`this.ctx`), so `rehydrate` asks for it again rather than leaving "Loading file…" forever.

`FileTree.alive(state)` is the test, and it is a `try { state.value() }` because that is the
only signal the host gives: there is no `is_released()`.

### What is lost on a re-mount

The undo history, the caret and the selection. They live inside the released state and
cannot be read back — `selected_range()` throws on it too. The text is kept, so nothing a
person typed is lost; only the ability to undo past the reload.

## What this deliberately does not do

- **No change to when a re-mount happens.** That is the host's decision, and 0035's reason
  for carrying documents at all — an image opened during the start — still holds.
- **No re-read from disk on a re-mount.** A dirty document would lose its text, and a
  read-only document (a commit's version, a truncated file, a remote folder) has nothing on
  disk to re-read.
- **No attempt to keep the caret.** Recorded on every keystroke it would still be wrong after
  a pointer-only move, and a caret that jumps to the wrong place is worse than one at the top.

## Verified by

- A probe in the installed copy that releases nothing itself and asks each carried state for
  its text: `MOUNT #2 carried=…:DEAD(…)` before the fix, `alive` after it.
- The same probe driving the reported action — open three files, click between the tabs —
  with a layout switch in the middle, which is a real re-mount.
- `scripts/test-tabs.cjs`: carried documents with a dead state are rebuilt with their text;
  a live state is left alone; a document with no text is re-read.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; the repo copy and
  the installed copy are byte-identical.
