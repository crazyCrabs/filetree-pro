# 0028 — Tabs, so opening a second file does not lose the first

Second of the four, and the largest. `file-editor` keeps a strip of open files with pinning,
Close Others, Close to the Right, and a temporary tab that a single click reuses.

**The problem.** `show(rel)` calls `closePreview()` first. Opening `b.ts` while `a.ts` has
unsaved work therefore silently discards it — the guard in 0027 would catch it, but a guard
that fires on every second click is not a feature, it is a tax. The panel holds exactly one
file because it holds exactly one `EditorState`, one `base`, one `dirty`.

## The model

A **document** is everything that belongs to one open file:

```
{ rel, on, code, md, base, dirty, fileRev, error, scroll, pinned, temporary }
```

`this.docs` is an ordered array of them; `this.active` is the id of the one shown. An id is
`JSON.stringify([on, rel])`, so the same path on two machines is two documents, which is
correct — they are two different files.

The view keeps `this.doc()` returning the active document, and every existing read of
`this.code` / `this.base` / `this.dirty` / `this.file` / `this.fileRev` goes through it. That
is the part that touches the most code: those five fields are read in `render`, `key`,
`save`, `edit`, `reload`, `rekey`, `forget` and the header. They become accessors on the view
rather than fields, so no call site has to change its shape.

Measured before writing this: **95 reads** of those five fields across `main.js`
(`file` 40, `code` 24, `base` 14, `fileRev` 9, `dirty` 8). The accessor approach is what
keeps this from being a 95-line diff with 95 chances to miss one.

### The strip

One row above the file header, drawn only when more than one document is open. Each tab is
the file's icon, its name, and a dot when dirty; a pin glyph when pinned; a `×` on hover and
on the active tab. Tabs are 22 px high, the same as the view tabs, so the two rows read as
one system.

A **temporary** tab is what a single click in the tree opens. There is at most one per
panel: opening another file by single click replaces it, which is what makes browsing the
tree not leave forty tabs behind. Double-click, editing the file, or pinning it makes the tab
permanent. This is `file-editor`'s behaviour and it is the right one — it is also why the
first click does not have to ask.

Long names truncate in the middle (`src/comp…nents.ts`), because a file's extension and the
end of its folder are what tell two similar paths apart. When two tabs share a base name,
each shows the shortest parent that distinguishes them, the way `file-editor` does.

### The keys

| Key | What |
|---|---|
| `Ctrl+W` | close the active tab; a dirty one goes through 0027's guard |
| tab strip `‹` `›` | previous / next tab; clicking a tab switches to it |

Stepping the strip has **no keyboard shortcut**, and that is a constraint rather than a
choice: the app binds `Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+PageUp` and `Ctrl+PageDown`
globally to `tab.next` / `tab.prev`, so none of them ever reaches a mod. Any other chord
would be a key the person did not ask for, and the tabs are already clickable. The strip
carries its own arrows instead.

`Ctrl+W` is handled in `key()`, not in `keys.json`: it is free globally, so it arrives at the
panel normally. `Ctrl+S` is the one that has to be bound per mod, because a global binding
would take it from every terminal (`RECIPE.md`).

### Closing

- A clean tab closes at once.
- A dirty tab asks `Save`, `Discard`, `Cancel` (0027's dialog, reused).
- **Close Others** and **Close to the Right** skip pins, then walk the rest: clean ones close
  first, dirty ones ask one at a time, and `Cancel` stops the whole run and leaves what is
  still open open. That ordering is `file-editor`'s and it is the one that does not lose work
  to a mis-click.
- The right-click menu on a tab: `Close`, `Pin` / `Unpin`, `Close Others`, `Close to the
  Right`, `Close All`.

### Pinning

A pinned tab keeps its place at the left of the strip and survives `Close All`. Its
document — text included — is restored from 0027's draft store when the panel is reopened, so
a pin is a promise that the file is still there.

## What this deliberately does not do

- **No split view of two files.** The diff already uses both halves of the panel; a second
  split would make three ways to divide the same width. Two files side by side is what
  `file-editor` is for, and a tree panel is not the place to reimplement it.
- **No tab reordering by drag.** Order is open order with pins first, which is predictable;
  drag reordering is a second interaction to maintain for little gain in a 320 px panel.
- **No more than 20 documents.** Each holds an `EditorState`; past twenty, the least recently
  used unpinned one is closed (through the guard if dirty). The limit is stated in the
  README, because a silent eviction would be a surprise.
- **No change to how a file is opened from another mod.** `shared(NAME.preview)` still opens
  or focuses, now as a temporary tab.

## Traps found while building it

- **A document that is not active must still build its editor.** The first version gated
  the whole read on `this.active === doc.id`, so opening three files in a row left two tabs
  with no `EditorState` — they showed "Loading file…" forever. Only the *notification* is
  gated now; the work is not.
- **`EditorState.replace()` does not reliably raise `change`.** Found in the regression
  pass: the text grew, the handler counted zero calls, `dirty` stayed false and no draft
  was written. `afterProgrammaticEdit` updates both by hand. This also corrects 0029.
- **Reopening a Markdown file "as source" needs a rebuild, not a switch.** `show(rel,
  asText)` on a file already in the strip switched to its rendered view instead of building
  the editor. The condition is now `!asText || have.code`.
- **A rename has to re-key the document id.** The id carries the path, so `rekey` rewrites
  `d.rel` and `d.id` — otherwise the strip kept the old name and `doc()` stopped finding the
  active tab.
- **`forget` has to walk every document, not just the active one.** A tab for a deleted file
  would fail to save and point at nothing.

## Verified by

- Open three files, check the strip shows three tabs with the active one marked; `Ctrl+W`
  closes one and the next becomes active.
  Confirmed on a screenshot: `README.md` / `RECIPE.md` / `UPSTREAM.md` in the strip, the
  active one highlighted with its `×`, and the `‹` `›` arrows at the right.
- Reopening a file already in the strip **switches** rather than re-reads — measured: the
  `EditorState` object is the same one, so the undo history survives.
- Switching away and back leaves the document's editor intact — measured: after a switch to
  a second file and back, `code=true` and the text is still there.
- A programmatic Replace All marks the tab dirty and queues a draft (this is the case that
  caught `replace()` not raising `change`).
- Closing a clean tab drops it at once; deleting an open file drops its tab too.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`.
