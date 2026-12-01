# 0031 — The tree stays on screen, so a second file can be opened

Reported: "how do I open a second tab? Double-clicking a file jumps to the file view and I
can't pick another one."

That is exactly what the code does. `render()` ends with:

```js
if (this.file) { return root.child(editor) }   // tree never drawn
return root.child(tree)                        // editor never drawn
```

So the two are alternatives, not companions. The tab strip built in 0028 has no way to gain a
second tab from the UI: the only route is `Esc` back to the tree, pick a file, and `Esc` again
for the next. A tab feature that needs two keystrokes per tab is not a tab feature.

## What changes

The panel splits. **The tree and the open file are on screen at once**, with the same tab
strip above them.

| Panel width | Layout |
|---|---|
| ≥ 560 px | tree on the left, file on the right, a 1 px divider between |
| < 560 px | tree on top, file below, a draggable bar between |

560 is `SPLIT_MIN`, the number the diff already uses for the same question ("two panes in a
460 px panel leave ~200 px each, and a diff that truncates every line twice is worse than one
that truncates once"). Reusing it keeps one threshold in the file instead of two that would
drift apart.

The narrow case is the common one — the panel ships at 320 px — so it is the case that
matters. Top/bottom is the only split that fits: two columns in 320 px give 160 px each,
which shows neither a file name nor a line of code.

### What the split costs

Each half keeps its own scroll position, because they are two scrollers already:
`this.scroll` for the tree and the editor's own for the file. Nothing new to store.

The tree half gets a **minimum of 120 px** and the file half the rest. A tree shorter than
four rows is not a tree, and a file shorter than four lines is not a file; past those limits
the bar stops rather than letting either vanish. The height is dragged with the same
`on_mouse_move` handler the diff's bar uses, and is remembered for the session.

### The header stays one

The panel header is above both halves and keeps its current contents: the back arrow, the
file's icon and name, `+`, `Save`, `✎`, `↺`, and the rest. It describes the **active file**,
which is what it already did. With no file open it shows the tree's controls, exactly as now.

The tab strip sits under the header and above both halves, so it is one row for the whole
panel rather than one per half.

### Selecting a file does not steal the tree

A single click still selects a tree row and a double click still opens it — into a tab, as
0028 built. The difference is that the tree is still there afterwards, so the next double
click adds the next tab.

**`Esc` and the back arrow no longer close the file.** They return the keyboard to the tree
and leave the tabs alone; closing is `Ctrl+W` or a tab's `×`. That is a behaviour change and
it is the point of this spec: with the tree always visible there is nothing to "go back" to,
and `Esc` meaning "throw the file away" would make the tab strip unreachable again.

`Esc` on a dirty file therefore stops asking Save / Discard / Cancel — there is no close to
guard. The guard moves to `Ctrl+W` and the tab's `×`, which are the two ways to close now.

## What this deliberately does not do

- **No resizable columns in the wide case.** A 1 px divider, fixed half-and-half, like the
  diff's split. A second draggable divider is a second piece of drag state for a layout most
  panels never reach.
- **No hiding the tree.** A person who wants the file alone can widen the pane; there is no
  collapse toggle in this spec, because a toggle is a mode and the complaint was about a mode.
- **No change to what a tab is.** Temporary, permanent, pinned, and the 20-document cap are
  0028's and stay.
- **No split of two files.** Still one file half. Two files side by side is what a dedicated
  editor pane is for, and 0028 already declined it.

## Verified by

- At 419 px (the shipped narrow panel): open a file, the tree is above it, `treePx` is 373
  of a 870 px body; both halves and the tab strip are on screen.
  Confirmed on a screenshot: `Files` / `Changes` tabs, the tree with `Working tree` and
  `History`, the commit box, and below it `1 # filetree-pro` from `RECIPE.md`.
- Widen the panel past 560 px (measured at 930 px): the split turns into columns — tree
  left, file right, a 1 px divider, same tabs, same scroll positions.
  Confirmed on a screenshot.
- `Esc` with a dirty file returns the keyboard to the tree and leaves the tab; `Ctrl+W`
  asks Save / Discard / Cancel.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`.

## Two things found while building it

**`on_size_change` on the split's own box never fires.** The obvious way to get the body's
height is to measure the box that holds the two halves. A probe logged `bodyH` for thirty
ticks while the split was plainly on screen and it stayed 0, so the height is derived from
`this.height` less the chrome the render already knows about (`look.header` plus the strip)
instead. That is a derivation, not a measurement, and the drag clamps against it — the
number is written back to `this.bodyH` by `treePx()` so the drag and the layout agree.

**The view switch had to move into the tree half.** `Files` / `Changes` lived in the panel
header and were hidden while a file was open. With `Esc` no longer closing the file there is
no way back to a header that shows them, so the Changes view would have been unreachable
while a file is open. One `viewTabs()` now serves both places: the header when the tree is
alone, the tree half when a file is open.

**`this.width` and `SPLIT_MIN` were in different units.** `this.width` is what the layout
reports, which is window px, while `SPLIT_MIN` was chosen as a logical px. At zoom 1.54 a
560 px panel is 363 logical px, so the split would have gone to two columns at 181 px each —
exactly what the threshold exists to prevent. The comparison divides by the zoom now. The
diff's split still compares window px to the same constant and has the same latent error;
that is left alone rather than changed quietly in a spec about the tree.
