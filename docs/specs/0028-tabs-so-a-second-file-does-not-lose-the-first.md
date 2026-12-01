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
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | next / previous tab |
| `Ctrl+1`…`Ctrl+9` | the n-th tab |

`Ctrl+W` and `Ctrl+Tab` are registered in `keys.json` under `mod:filetree-pro`, not handled
in `key()`, for the reason `RECIPE.md` already records: a `Ctrl` chord that reaches `key()`
has already been claimed by the application. They arrive through `nextCommand()`.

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

## Verified by

- Open three files, check the strip shows three tabs with the active one marked; `Ctrl+W`
  closes one and the next becomes active.
- Single-click five files in the tree: one temporary tab, its name changing each time.
- Edit a file, single-click another: the temporary tab is replaced **only** if the dirty one
  was made permanent by the edit — otherwise the guard appears. (Edits make a tab permanent,
  so this is the case that must be checked.)
- Pin a tab, `Close All`: the pinned tab remains, and after a reload it is still there with
  its text.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`.
