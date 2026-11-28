# 0002 — A horizontal scrollbar that actually scrolls, and a working-tree return that does not wait

Two defects, both reported against the Changes view.

## 1. The diff has no usable horizontal scrolling

### What is wrong

The diff's scroll area is built as:

```
div().id("ft-diff-x").size_full().overflow_x_scrollbar()
  .child(div().w_full().min_w(<longest line>).h_full()
    .child(v_virtual_list("ft-diff", …).size_full()))
```

Measured on a 444px panel with an 88-character longest line: the content needs
**701px**, and the scroll handle reported `content=814 viewport=814` — the two are equal,
so there is no distance to scroll and no scrollbar to drag.

Two causes, stacked:

- **`w_full()` on the wrapper** makes the wrapper's width 100% of the scroll area, so the
  wrapper can never be wider than its viewport. `min_w` then has nothing to do: a box
  that is told to be full width and *at least* 701px inside a 444px parent is laid out at
  the parent's width, because `w_full()` resolves first.
- **`v_virtual_list` takes its width from its content** (`with_item_to_measure_index`).
  It does not produce overflow; it reports the width it measured and the scroll area
  treats that as the viewport. This is the same trap already recorded for the file list.

The file preview does scroll horizontally, but that is the `Editor` component's own
scrolling (`soft_wrap: false` by default), not an `overflow_x_scrollbar` wrapper. It is
not a pattern that can be copied onto a virtual list.

### The change

Give the list an **explicit width** instead of asking it to fill and then to be at
least something:

```
div().id("ft-diff-x").size_full().overflow_x_scrollbar()
  .child(v_virtual_list("ft-diff", …).w(need).h_full().track_scroll(this.diffScroll))
```

- `need` is the same number as before: `max(260, longest * size * 0.62 + gutter * size *
  0.62 + 24)`. It stays an estimate — the 0.62 is the monospace advance as a fraction of
  the font size — but it only has to be *wide enough*, and a little too wide costs a
  little empty scroll, not a broken layout.
- Each row keeps `w_full()`, so its tint and its hunk bar span the full scroll width and
  the background does not stop halfway when scrolled right.
- `overflow_x_scrollbar()` paints its bar on the base layer; `Scrollbar`'s default mode is
  `"scrolling"`, so the bar appears while scrolling. That is the existing behaviour and it
  is fine — the complaint was that there was nothing to scroll, not that the bar was shy.

`need` is computed from the rows **actually loaded**, so a diff whose longest line is
clamped at 4,000 characters gets a wide but finite scroll, as today.

### Verified by

- On a panel narrower than the longest line: the bar appears on a horizontal wheel or a
  drag, and the text moves. Reading the right end of a long line is possible.
- On a panel wider than the longest line: no horizontal scroll, and the rows still span
  the full width (no ragged background).
- Scrolling right, then picking another file: the new diff starts at the left edge (the
  `scroll_to_item(0)` from ADR 0010 already handles the vertical; the horizontal offset is
  reset by the same re-read because the list is rebuilt with a new width).

## 2. Returning to the working tree leaves the history empty for ~10 seconds

### What is wrong

The `← working tree` breadcrumb runs:

```js
this.chg = { ...this.chg, commit: null, log: this.chg.log ? null : this.chg.log };
```

With the log loaded — which it always is, since ADR 0009 — `chg.log` is truthy, so this
**sets it to null**. The history fold goes empty. Nothing re-reads it until
`cx.timer.every(10000, …)` fires `refresh()`, and `refresh()` only calls `readLog()` when
`this.chg.log` is null. So the list comes back on the next 10-second tick: the observed
delay.

The `Esc` path had the same assumption and was fixed in ADR 0010; this button was missed.

### The change

The breadcrumb's only job is to close the open commit. It becomes:

```js
this.chg = { ...this.chg, commit: null };
```

The log stays, so the history fold keeps its rows and the list is correct on the next
frame.

While here, the same line's `hover((s) => s.font_semibold())` is removed: a hover that
changes text weight re-lays out the row and makes the breadcrumb twitch. It gets
`text_color(t.foreground)` on hover instead, matching the other hoverable chips.

### Verified by

- Open a commit from History, press `← working tree`: the commit's files are replaced by
  the log **immediately**, with no wait and no empty frame.
- The same from `Esc`.
- The log does not disappear at any point during the transition.

## What this does not do

- **No soft wrap for the diff.** ADR 0009's reason stands: `v_virtual_list` needs one
  height per row, and a wrapped line's height depends on a width known only after layout.
- **No word-level highlighting, no side-by-side view.** Unchanged from ADR 0007.
- **No new key.** The breadcrumb and `Esc` both already mean "close the commit".
