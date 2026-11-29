# 0014 — Each pane of the diff scrolls sideways on its own

Reported after 0013: two columns are good, but a long line is cut off at the pane edge and
there is no way to read the rest. The horizontal bar is needed back — one per pane, so both
columns stay side by side while either one scrolls.

## Why the shared bar cannot do this

0013's first attempt let the content grow to fit both sides and put one bar under it. That
works for one column, and fails for two: the content became two panes wide, so scrolling
right slid the **left** pane off screen to reveal the right one. You could see either pane
whole, never both. Shrinking the content to one panel fixed that and made the bar inert.

The two requirements — both panes visible, and a bar that reveals a long line — can only
both hold if **each pane scrolls independently**. One scroller spanning both cannot: the
panes are siblings inside it, so they share one offset.

## The change

The vertical list stays single (`ft-diff`), because the sides must stay on the same row and
one vertical bar serves both. Sideways movement becomes **per-pane state**, applied per row:

```js
this.paneX = { left: 0, right: 0 };        // logical px, per pane
```

Each pane in a row is a fixed-width clip with its content shifted by that offset:

```js
div().w(paneW).overflow_hidden()          // the clip
  .child(div().w(paneNeed).ml(-this.paneX.left)   // the content, wider than the clip
    .child(/* gutter + text */))
```

A row is one element, so every row shifts by the same offset and the pane scrolls as a
whole — the same way the vertical list moves every row together.

## The bars

Two bars, one under each pane, drawn in the diff's own footer strip (`BAR` = 8 tall), each
only when its pane overflows:

- Track: `div().h(BAR).w(paneW)`, `t.raised` background, one per pane, side by side in an
  `h_flex` so they line up with the panes above.
- Thumb: `div().absolute().left(x).w(w).h(BAR)`, `t.muted`, where
  `w = max(24, trackW * trackW / needW)` and `x = offset / (needW - trackW) * (trackW - w)`.
- Drag: a press anywhere on the track jumps the thumb there and starts a drag; `on_mouse_move`
  on the panel root keeps following the pointer (the same reason `diffDrag` lives on the root
  — `on_mouse_move` only fires while its own element is hovered).

**The drag is driven by the pointer's travel, not by its position.** A press reports
`local_position` relative to the bar; the move arrives on the panel root, whose coordinates
are a different origin. Deriving a position from the move therefore compared two frames and
the thumb did not move. So the press records `fromX` (window px) and `fromOffset` (the
current offset), and each move applies the *delta*:

```js
const dx = (e.position.x - d.fromX) / zoom;
const next = d.fromOffset + (dx / d.travel) * d.max;   // clamped to [0, d.max]
```

A delta is the same in both frames, which is why this works where the absolute version did
not. `this.paneDrag` is cleared by `on_mouse_up` / `on_hover(false)` exactly like `diffDrag`.

`Scrollbar` is not used for these: it pairs with a scroll *area* by name, and there is no
area here — the offset is script state, not a scroller's. Drawing the thumb is a dozen lines
and keeps the two panes independent.

## Widths

`paneNeed` is that side's own longest line: `longest * charW + gutterW`. The pane keeps half
the panel as a floor, so a short diff still fills its column and the two panes stay equal in
width. When `paneNeed <= paneW` the pane does not overflow and gets no bar.

The panel's width comes from `on_size_change`, which reports **window px**; `w()` takes
layout px, so it is divided by `settings().zoom` before use. (0013 used the raw value only
as a threshold, where the distinction did not matter.)

## What stays

- One `v_virtual_list` of paired rows, one vertical bar, `scroll_size(1, rows * h)`.
- The wheel still stops at the content (0012): it scrolls rows, never sideways.
- `diffSides()` / `inlineDiff()` / `spanRuns()` — the pairing and the character tints.
- The unified view below `SPLIT_MIN`, with its own single bar, unchanged.
- `ft-diff-x` keeps `overflow_x_scroll` and its `Scrollbar.horizontal` for the unified view.
  In split mode the content is one panel wide so it never scrolls; the two new bars do the
  work instead.

## What this does not do

- **No linked sideways scrolling.** Moving the left pane leaves the right one where it was.
  That is the point: the sides are read independently.
- **No folding, no syntax highlighting** — unchanged from 0013 / ADR 0007.
- **No horizontal wheel.** Sideways is the bar's job in both layouts (0012).

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- In a wide panel with a long line: both panes are visible, each with a bar under it;
  dragging one bar reveals the rest of that pane's line and leaves the other pane still.
- A pane whose lines all fit shows no bar.
- Narrowing below `SPLIT_MIN` returns to the unified view with one bar, unchanged.
- Confirmed on a screenshot of a rendered panel: two panes, two bars, and a replaced line
  reading `const INLINE_MAX = 400;` in red on the left against
  `const INLINE_MAX = 200;` in green on the right, with `INLINE_MAX` tinted darker on both.

## Measured

- 278-line diff, 620px panel: pairing cached at `sidesCache.rows = 278`, no frame
  interruption. Before the cache — and with `INLINE_MAX = 400` — the same diff reported
  "This view could not be re-rendered / interrupted at inlineDiff", because the LCS ran on
  every changed pair inside `render`.
- `inlineDiff` cost, measured on a 278-pair diff: **13.8 ms before** the common
  prefix/suffix trim, **1.8 ms after**. A worst case of 99 fully-rewritten 200-character
  pairs went from 29 ms to **0.15 ms** once a wholesale rewrite (`MID_MAX`) skips the table.
  Caching alone was not enough: `render` can run before the pre-compute, so the function
  itself had to be cheap.
- Drag arithmetic, checked by driving `movePaneDrag` directly with `travel=200, max=400`:
  pointer `100 → 0`, `160 → 120`, `220 → 240`, `400 → 400` (clamped). A 60 px move scrolls
  120 px, the ratio `max / travel`.
