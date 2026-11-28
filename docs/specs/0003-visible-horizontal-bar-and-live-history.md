# 0003 — A visible horizontal bar, and a history that notices new commits

Two follow-ups to spec 0002, both found by using the panel.

## 1. The horizontal scrollbar exists but is never seen

### What is wrong

`overflow_x_scrollbar()` paints a bar of its own, and `Scrollbar`'s default mode is
`"scrolling"`: the bar shows only while the area is being scrolled. On a trackpad that
is a flicker; with a mouse it is invisible until you already know to drag where the bar
would be. So the area scrolls (spec 0002 measured `content 814 / viewport 444`), and the
bar is still effectively absent.

`Scrollbar.horizontal(id)` cannot simply be added to the current element: the two halves
are matched by name **and** the area must be a plain `overflow_x_scroll`, not
`overflow_x_scrollbar` — the latter "paints a bar of its own and shares nothing". Adding
a `Scrollbar` next to it would find no area and be reported in the log rather than drawn.

### The change

```
div().id("ft-diff-x").size_full().overflow_x_scroll().track_scroll(this.diffX)
  .child(<the list, .w(need)>)
…
.child(Scrollbar.horizontal("ft-diff-x").mode("always").absolute().inset_0())
```

- `overflow_x_scrollbar()` → `overflow_x_scroll()`: no bar of its own.
- A `Scrollbar.horizontal` with the same id, `mode("always")`, absolutely placed over
  the area. The bar has no size of its own; the element it is put in is what it fills, so
  it is placed as an absolute overlay on the scroll area's box.
- It stays visible, which is the point: the complaint was not that the bar flickers but
  that it cannot be found.

The vertical bar keeps `Scrollbar.vertical("ft-diff").viewport_from_layout()` as it is;
`viewport_from_layout` is what keeps it inside the list's box rather than reaching over
the header above.

**Overlap.** An always-on horizontal bar covers the last row's bottom edge by its own
thickness. The area gets `.pb(8)` so the final line is not hidden behind it, matching
what the vertical bar already costs on the right.

### Verified by

- Open a diff whose longest line overflows: a horizontal bar is visible **without**
  scrolling first, at the bottom of the diff.
- Dragging it moves the text; the bar does not disappear when the pointer leaves.
- On a panel wide enough that nothing overflows: no bar, and the last row is not clipped.
- The vertical bar still works and still sits inside the list's box.

## 2. History does not show a commit made after the log was read

### What is wrong

`readLog()` is called from two places, both guarded by `if (!this.chg.log)`:

```js
// setView()
if (view === "changes" && this.root) { this.readChanges(cx); if (!this.chg.log) this.readLog(cx); }
// refresh()
if (this.view === "changes") { this.readChanges(cx); if (!this.chg.log) this.readLog(cx); }
```

The guard was added so the log is not re-read on every 10-second `refresh()`. The
consequence is that the log is read **once, ever**: commit from a terminal, and the
History fold keeps showing the list as it was at that moment. Only a restart or a folder
change re-reads it.

`readChanges()` — the working tree's status — is called on every refresh and *is* current,
so the two halves of the view disagree: the Working tree fold updates, History does not.

### The change

Re-read the log on every `refresh()` **while the Changes view is shown**, and drop the
guard. `readLog()` is one `git log` with `-n 201`; it already runs only when the view is
visible, and it is the same order of cost as `readChanges()`'s `git status` beside it.

`setView("changes")` keeps its own call, so entering the view reads the log even when no
refresh has happened yet.

The fold's scroll position is untouched by a re-read: the rows are rebuilt from the same
`this.chg.log` array shape and the virtual list keys them by index, so a refresh that
changes nothing scrolls nothing.

### Verified by

- With the Changes tab open, make a commit in a terminal: the new commit appears in
  History within one refresh interval (≤10s), without touching the panel.
- Make a commit **from the panel's own commit box**: the new commit appears the same
  way, and the Working tree fold empties at the same time.
- Entering the view after the log was never read still loads it.
- A refresh that changes nothing does not jump the list's scroll position.

## What this does not do

- **No shorter refresh for the log alone.** The 10-second tick is the whole panel's; a
  separate faster tick for git would be two reads racing each other.
- **No commit watching.** The folder watch already fires on changes under the folder; a
  `.git` watcher is a different mechanism and would re-read on every index write.
- **No sticky horizontal bar over the header.** It sits at the bottom of the diff, not
  under the diff's title.
