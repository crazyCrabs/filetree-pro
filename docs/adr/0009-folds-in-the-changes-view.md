# Folds, not modes: the Changes view's split

Two complaints about the Changes tab, and they turned out to be one problem.

**The history had to be entered.** `l` read the log, and `chg.log` **replaced** the
list: the working tree's rows disappeared while a commit was open, and pressing `l`
again threw the log away. So the view had two modes and no way to see both, and the
log was not loaded at all until the key was pressed.

**The diff was a fixed share of the panel.** `diffPanel()` returned a `flex_1` element
in a column whose list was also `flex_1` — an even split, unchangeable. In a 372px
panel that left the diff about 180px, and a diff of a long function does not fit in
180px. The panel had no way to give the diff more room.

## What was decided

**The log became a fold of the view.** `changeRowsFiltered()` now always emits two
header rows — `fold:history` and `fold:work` — and then the rows under each, unless
`this.folded` hides them. Three things follow from doing it in the row list rather than
in the layout:

- The list is never empty, so there is no "no rows" state to explain.
- Folding is a filter on an array, not a second render path: the virtual list, the
  keyboard, the click handling and the scrollbar all keep working unchanged.
- The working tree stays listed while a commit is open, because a commit only replaces
  the rows *inside* the history fold. The fold's own title becomes `Commit <sha>`,
  which is the way back.

The log loads with the tab (`setView` and `refresh` both call `readLog()`), so the fold
is populated on arrival. `l` folds it instead of entering it.

**The diff got a height.** `this.diffH` is `0` for automatic — the old `flex_1` share —
and a pixel count once dragged. The grip is the header bar itself rather than a separate
strip: a 4px strip is hard to hit and reads as a border, while a 22px bar with a label
is both a handle and the thing that says how tall the diff is. Dragging up grows it
(the bar sits on its top edge), a double-click resets to automatic.

`e.position` is in window pixels while `h()` takes layout pixels, so the delta is
divided by `settings().zoom`. Without that the diff jumps when zoomed.

## Why not `v_resizable`

Herdr ships `v_resizable(id)` with `resizable_panel()` children: draggable dividers
whose sizes live in the window and survive repaints. That is the obvious tool and it was
the first plan. Two things ruled it out here:

- It splits the panel into **panes**, and the Changes view's parts are not peers: the
  list is a virtual list that must stay one scrolling surface, and the history and the
  working tree share it. Two panes would mean two lists and two scroll positions.
- A `resizable_panel` can be hidden (`visible(false)`) but not folded to a header: the
  panel is gone, and with it the title that would unfold it.

Folds inside the one list, plus one dragged height for the diff, give the same control
with none of that.

## The cost

The diff's dragged height is per-session, not persisted: `diffH` is on the view, and
`localStorage` is one store per mod rather than per space (ADR 0008), so saving it would
carry one repo's preference into another's panel. `git-graph` persists its height through
`shared()`, which is app-wide for the same reason.

`diffH` is also clamped to `this.height - 140`, so dragging the diff tall in a small
window leaves the list a few rows rather than none — but it can still leave the list
small enough that folding History is the way to read the changes.
