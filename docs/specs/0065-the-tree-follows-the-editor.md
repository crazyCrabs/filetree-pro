# 0065 — The tree follows the editor: highlight the open file, and go to it

Two reports of the same missing link:

- **After opening a file, the tree does not show where it is.** The cursor stays on whatever
  was pressed, so a file opened from the filter box, from Changes, or by a search is not
  findable again without scrolling.
- **There is no way back from the editor to the file.** Upstream has `reveal()`: open the
  folder, put the cursor on the file, scroll to it. This panel has nothing.

Both are about `this.file` — the active document's path — which the panel already tracks.
What it has never done is tell the tree.

## 1. Highlight

`row()` gains one condition, next to the cursor's:

```js
const open = rel === this.file;          // the editor is showing this file
```

An open file is drawn with a **left bar**, not a background tint: the cursor already owns the
background (`t.selected`), and a marked row owns a tint. A third background would be a third
meaning for the same colour. A 2px bar on the left edge says "this is the one in the editor"
and composes with all three.

**A folder whose file is open** is highlighted the same way only when it is **closed** — that
is upstream's rule, and it is the useful one: an open folder shows the file itself, so marking
the folder too would mark two rows for one file.

## 2. Reveal

A menu row and a key:

- **the tab's own menu** (`TAB_ACTIONS`) gains **Reveal in tree**;
- `filetree-pro.reveal` in `keys.json`, so it is reachable from the keyboard.

```js
revealFile(cx) {
  const rel = this.file;
  if (!rel) return;
  // Every folder on the way is opened, because a collapsed parent hides the row no matter
  // where the cursor is.
  const dirs = ancestors(rel);
  const missing = dirs.filter((d) => !this.folders.has(d));
  this.setView("tree", cx);
  this.cursor = rel;
  this.scrollTo = rel;
  if (missing.length) this.open(missing, cx, () => { this.scrollTo = rel; });
  else cx.notify();
}
```

`ancestors()` already exists and is what a search result uses to open its way down. `open()`
takes a callback for exactly this "scroll to it when the folders are in" case (spec 0030's
search jump uses it).

**A commit's version reveals nothing.** `fileRev` means the text came from `git show`, and
the path may not exist on disk — there is no row to land on. The row is disabled there, and
the key does nothing rather than moving the cursor to a file that is not there.

## Why the highlight and the reveal are one spec

They are the two directions of the same fact, and they share the same source (`this.file`).
Built separately, the highlight would have to be re-derived inside `reveal` and the two could
disagree — a row lit while the cursor is somewhere else is exactly the confusion this is
meant to remove.

## What stays

- **The cursor.** It is the keyboard's position and stays where the person put it. The
  highlight is separate, and the two can be on different rows — which is the honest state
  after clicking a file and then arrowing away.
- **`this.file`.** No new field. The active document already answers it, and a cached copy
  would be one more thing to keep in step.

## What this deliberately does not do

- **No auto-scroll on open.** Opening a file from the filter box does not move the tree. The
  tree is often scrolled somewhere else on purpose, and a jump on every click would take that
  away. `Reveal in tree` is the explicit request.
- **No highlight in the Changes view.** Its rows are git statuses, and the open file's row
  there is the diff that is already showing.
- **No breadcrumb, no second cursor.** One bar, one meaning.

## Verified by

- `scripts/test-reveal.cjs`: `ancestors()` for a nested path; the folders that would be
  opened for a file already visible is none; for a file in a closed folder is that folder;
  for a deep path is every level; a commit's version reveals nothing.
- On the running panel: open `mods/filetree-pro/main.js` from the filter box, scroll the tree
  elsewhere — the row keeps a left bar; press **Reveal in tree** — every folder opens, the
  cursor lands on the file and it is scrolled into view.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
