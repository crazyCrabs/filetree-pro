# 0034 — The tab strip belongs to the file, not to the panel

Reported: "why is the tab strip at the very top instead of above the file preview? It feels
disconnected."

It does, and the reason is a leftover from 0031 rather than a decision.

## Where it came from

Before 0031 the file view owned the whole panel:

```js
if (this.file) return root.child(strip).child(editor);   // strip directly above the editor
```

The strip was the editor's own title row. 0031 put the tree on screen beside the file and,
to avoid restructuring the body, left the strip on `root` — between the header and the body.
That moved it from "the editor's title" to "the panel's title", and 0031's own text recorded
the move as a feature:

> The tab strip sits under the header and above both halves, so it is one row for the whole
> panel rather than one per half.

That sentence is the bug. With the tree between the strip and the file, the strip describes
something it is not next to. Wide, it is worse: the strip spans the whole panel while the
file it names is in the right column only.

## What changes

**The strip moves inside the file half**, as its first row.

```
narrow (stacked)              wide (columns)
┌────────────────────┐        ┌──────────────────────────────┐
│ header             │        │ header                       │
├────────────────────┤        ├───────────────┬──────────────┤
│ tree               │        │               │ README.md ×  │
├────────────────────┤        │ tree          ├──────────────┤
│ README.md ×        │        │               │ editor       │
├────────────────────┤        │               │              │
│ editor             │        │               │              │
└────────────────────┘        └───────────────┴──────────────┘
```

The strip is always the first row of the half that holds the file, so it is always adjacent
to what it names.

### What this fixes besides the look

- **The 26px compensation goes.** `treePx(look.header + (strip ? 26 : 0) + SPLIT_BAR)` had to
  subtract the strip's height because the strip sat above the split. With the strip inside
  the file half it no longer eats the tree's share, so the term is deleted rather than kept
  as a zero.
- **The strip stops spanning the tree.** In the wide layout the tree column no longer has a
  tab row above it, which is what made it read as "the panel's tabs" rather than the file's.

### The header keeps the file's name

The header still shows the file's icon and name. That is now redundant with the strip, and it
is kept on purpose: the header is where `Save`, `✎`, `↺` and the rest live, and a row of
buttons with no subject is worse than a repeated one. The redundancy is one short string at
the top of a panel that is otherwise mostly whitespace, and removing it would make the header
mean "some file" instead of "this file".

## What this deliberately does not do

- **No per-file toolbar inside the strip.** `Save` / `✎` / `↺` stay in the header. Moving them
  into the strip would make the strip 26px taller or the buttons 12px wide.
- **No strip when no file is open.** It is the file's title row; with no file there is no
  title.
- **No change to what a tab is**, to the arrows, or to the close guard.

## Verified by

- Narrow (419px): the strip is directly above the editor, with the tree and its drag bar
  above it. Confirmed on a screenshot: `README.md • | RECIPE.md × | ‹ ›` sits under the tree,
  immediately over `1 # filetree-pro`.
- Wide (960px): the strip is inside the right column only; the tree column has no tab row.
  Confirmed on a screenshot.
- The tree's share does not change between one and two tabs, because the `+ 26` term for a
  strip above the split is deleted rather than left as a zero. Measured: `treePx=358` with
  `bodyH=896`, which is the 40% share with only the header and the bar subtracted.
- Dragging the split bar still stops at 120px on either side.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; 28 diff, 16
  `relTo` and 22 author unit tests still pass.
