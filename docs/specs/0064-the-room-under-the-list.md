# 0064 — The room under the list: right-click the project, drop into it

Upstream's tree has a `tail()` element below the last row. It is not decoration:

- a **right-click** there opens the project's menu (new file, new folder, paste, add files);
- it is a **drop target** for a file dragged onto the root;
- a press there **ends a drag** whose release the panel never saw.

This panel's list simply stops. Below the last row is the scroll area's empty space, and a
right-click there does nothing at all — which reads as a missing panel, because that is where
"the project" would be.

## The element

A `div` with `flex_1`, after the virtual list, inside the same scroll column. It is drawn
**only in the Files view**: in Changes the rows are git statuses and the empty room has no
meaning.

```js
.when(!chg, (el) => el.child(div().id("ft-tail").flex_1().min_h(24)
  .on_mouse_down("left", (_e, cx) => { this.pressMods = {}; this.rowDrag = null; this.rowAim = null; cx.notify(); })
  .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.primeApps(cx, () => this.openMenu(null, true, false)); })
  .when(!this.on, (el) => el.on_drop((e, cx) => this.bringIn(e.paths, "", cx)))))
```

`openMenu(rel, dir, link)` currently expects a path. It gains the "nothing was clicked" case:
`rel === null` means the project root, which is what the menu already does for the header.
The menu rows for that case are the ones it already has for a folder, minus Rename, Cut, Copy
and Delete — there is no file to act on.

## Why a press there also ends a drag

A drag that started on a row and ended in the empty room means "move it to the root" (spec
0061). Two things have to be true for that to work:

1. the press clears `rowDrag`, so a stale drag cannot be finished by a later click;
2. `on_mouse_up` on the panel root still runs, and `dropTarget(rows, null, from)` answers `""`
   for "the empty room is the root" — which it already does.

So the tail does not implement the drop; it only has to not swallow the press.

## The header, too

Upstream also opens this menu from the header. This panel's header already shows the folder
name and the view switch, and a right-click there currently does nothing. The same
`openMenu(null, …)` goes on the header's folder row, so "the project menu" has one meaning and
two places to reach it.

## What it refuses

- **The Changes view.** No tail is drawn, so there is nothing to right-click.
- **A remote folder for `on_drop`.** `bringIn` already refuses it with a notice; the drop
  target is not registered there, so nothing happens at all rather than a notice per drop.
- **No new menu rows.** The project menu is the folder menu without the per-entry actions.
  A second set of rows would drift from the first.

## What this deliberately does not do

- **No background colour.** The room stays the list's own background. A tinted strip would
  read as a row.
- **No `on_hover` tint.** Hover styling on empty space promises a click does something, and
  the only thing here is a right-click.
- **No drag from the tail.** It is a target, not a source.

## Verified by

- `scripts/test-menu.cjs`: `menuRows` for `rel === null` has New file, New folder, Paste and
  Add files, and none of Rename, Cut, Copy, Delete, Open, Reveal.
- On the running panel: right-click under the last row — the project menu opens; pick New
  file — the dialog opens with the root as its folder.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
