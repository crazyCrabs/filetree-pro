# The diff's drag: events on the root, and a height measured not guessed

Three faults, all in the Changes view's diff, and all reported as one feeling: the
diff was bad to use.

## 1. The drag died the moment it began

`on_mouse_move` is delivered **only while its own element is hovered**. The handler was
on the 22px grip, so the sequence was: press the bar, move up, the pointer crosses into
the diff below, the handler stops receiving moves. The diff froze mid-gesture and the
release never arrived.

`herdr-git-graph` had already solved this: its `moveDrag` and `endDrag` sit on the
panel's root element, with `on_hover(false)` ending a drag whose pointer left the panel.
That is the fix adopted here — the root's `on_mouse_move` calls `moveDiffDrag`, its
`on_mouse_up` calls `endDiffDrag`, and `on_hover(false)` cancels.

One more hole the same source does not have: a release **outside the window** never
arrives as `on_mouse_up` at all. `moveDiffDrag` therefore ends the drag itself when
`e.pressed_button` is undefined, so the height cannot keep following a pointer after the
button is gone.

## 2. The drag jumped on the first pixel

The drag recorded its starting height as `height ?? (this.height ?? 800) * 0.45`, and
`this.height` was **never assigned** — `on_size_change` recorded only `width`. So every
drag started from a hard-coded 360 regardless of where the diff actually was, and the
first pointer move snapped it there.

Two changes:

- `on_size_change` now records `this.height` (divided by the zoom, because layout sizes
  are window px while `h()` takes layout px).
- `diffArea` gives its element a stable id and records `this.diffActual` from its own
  `on_size_change`; a press takes `from: this.diffActual`. The start is the height on
  screen, not a number derived from anything.

Verified against a rendered panel: at `auto=342.7`, a 120px upward drag gave `463` and a
200px downward drag from the press point gave `142.7`. No jump, exact tracking.

## 3. A new file opened at the old file's offset

The diff list had no `track_scroll` handle, so its position belonged to the list id and
survived every change of file. Scrolling 300 lines into one file and clicking another
showed that file's line 300.

The list now has `this.diffScroll`, and `showDiff` / `showCommitDiff` call
`scroll_to_item(0, "top")` before reading.

## The automatic height is not a share

It was `flex_1` against a `flex_1` list — an even split, unchangeable. That wastes the
panel on whichever side has nothing: a three-commit history sat above 400px of empty
space while the diff had 180px.

`herdr-git-graph`'s `detailHeight()` is the right shape, and it was adopted:

```
auto = clamp(max(DIFF_DEFAULT, panel - CHROME_H - rows * ROW))
```

A short list hands the diff everything it does not use; a long one keeps the diff at
`DIFF_DEFAULT` (320). `clampDiffH` also keeps three list rows visible, so dragging the
diff tall in a small window leaves a few rows rather than none.

**`CHROME_H` is measured, not guessed.** The first attempt set it to 150 from a run in
which a separate bug had hidden the commit box; the box came back, the chrome grew by
49px, and the two rows it cost showed as a list cut off mid-row. Measuring the real
elements — list viewport 340.7, diff 392.7, panel 932.7 — put the chrome at 199.3, and
`CHROME_H = 200`.

## A bug this uncovered

`commitBar()` returned `null` when `chg.log` was set, on the assumption that a loaded log
meant "browsing history". ADR 0009 made the log load **with the tab**, so `chg.log` is
always set and the commit box was hidden on every visit to the Changes view. It is now
hidden only while `chg.commit` is open, which is the actual read-only case. `Esc` had the
same assumption and cleared `log`, which now only made the history vanish; that branch is
gone.

## What was taken from `herdr-git-graph`, and what was not

Taken: the root-mounted drag trio (`moveDrag`/`endDrag`/`on_hover`), `unit()` dividing
pointer deltas by the zoom, and the shape of `detailHeight()`/`clampDetail()`.

Not taken: its diff rendering. It is the same design as ours — virtual list, one number
column, whole-row tint, horizontal scroll, 20px rows. There is no side-by-side view, no
word-level highlighting and no context folding to copy.

Not taken, and worth a separate decision: the full-branch log (`--branches --tags
--remotes` with `%D` refs), ref labels, paged loading and the dashed "uncommitted
changes" row. Those are the parts where the current view is not yet a git graph — it
reads `log HEAD` only, so an unmerged branch is invisible.
