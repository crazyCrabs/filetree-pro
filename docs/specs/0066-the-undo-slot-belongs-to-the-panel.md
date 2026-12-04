# 0066 — The undo slot lives in the panel, not in the dialog

Reported: **rename `dist/122.py`, press `Ctrl+Z`, get "Nothing to undo"** — every time, with no
window in which it worked.

## Why

`Ctrl+Z` reads `this.undo`, and `setUndo` writes `this.undo` plus `globalThis.__filetreeUndo`
so the slot survives a remount:

```js
setUndo(entry) {
  this.undo = entry;
  globalThis.__filetreeUndo = entry;
}
```

`globalThis` is **per script instance**, not per mod. A rename runs in the rename dialog, which
is `openOverlay({ mod: MOD, kind: "dialog", … })` — a second copy of this mod with its own
`this` and its own `globalThis`. So `doRename`'s `setUndo` filled *that* copy's slot, which
nobody ever reads, and the panel's slot stayed `null`. `undoLast` then took its first branch:

```js
if (!u || u.root !== this.root || u.on !== this.on) → "Nothing to undo"
```

The same bug sat on **delete**: `remove()` runs in the confirm dialog, so a delete's Recycle
Bin record was written into the dialog's copy and lost when the overlay closed. Two of the
three undoable acts never worked. Only a cut-paste did, because `paste()` runs on the panel.

The tests did not catch it because they call `undoLast` on the same object that called
`setUndo` — the one arrangement where the two `globalThis`es are the same object.

## The fix

The record is made where the move or the delete happens, and **installed by the panel** when
the message that already reports the change arrives. Both messages already cross the copy
boundary through `shared()`, so this adds a field rather than a mechanism:

```js
// rename dialog
const undo = { kind: "move", root, on, at: Date.now(), items: [{ rel: to, now: …, was: … }] };
setShared(`${NAME}.renamed`, { root, from, to, n: Date.now(), undo });

// delete dialog
setShared(`${NAME}.deleted`, { root, rels: [], n: Date.now(), undo: { kind: "trash", … } });

// the panel, in both branches
if (re.undo) this.setUndo(re.undo);
if (gone.undo) this.setUndo(gone.undo);
```

**The delete case needs one extra message.** Deletions are published per entry so the rows
leave the tree as the batch reports back; the undo record is only known when the batch ends.
So it goes out on its own message with `rels: []`, and the panel's branch skips `forget` for
an empty list — `forget([])` would walk every cached folder to remove nothing.

## What this deliberately does not do

- **No change to `setUndo`.** The `globalThis` copy is still right: it is what carries the
  slot across a remount, and that works. The bug was *where* it was called from.
- **No undo stack.** Still one slot, still five minutes, still cleared on a folder change
  (spec 0055 item 3). This spec makes the existing slot reachable, not larger.
- **No change to discard.** A discard is a `git checkout`, and git has no "undo a checkout" —
  the reflog is not something this panel should be reaching into. It records nothing, which
  is why the row is a discard and not a delete.
- **No change to `remove()`'s per-entry publish.** The rows still leave one at a time; the
  undo message is additional, not a replacement.

## Verified by

- `scripts/test-undo.cjs`: the two cross-copy shapes, against a view whose `globalThis` is
  **not** the one that made the record — the panel branch installs it, and `undoLast` then
  finds it; a `deleted` message with `rels: []` installs the slot and does not call `forget`;
  a `deleted` message with paths still drops them; a message with no `undo` field leaves the
  slot alone rather than clearing it.
- On the running panel: rename `dist/1.md` → `dist/122.py`, press `Esc` then `Ctrl+Z`, and
  the name goes back. Delete a file, `Esc`, `Ctrl+Z`, and it comes back from the Recycle Bin.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
