# 0052 — The change ruler, done the way that works

Spec 0045 planned a strip beside the text marking every change, and it was dropped in 0047
with the reason "`EditorState` has no `scroll_offset()` and no `reveal`, so a strip cannot show
where the viewport is". The first half of that is true. The second half — that a strip without
a viewport marker is not worth drawing — is wrong, and `herdr-powertools`' `file-editor` shows
why.

## How it actually works

Its ruler does not ask where the viewport is. It draws the file's **whole height** and lets the
pane clip it:

```js
div().h(lines * rowHeight(...)).max_h("100%").overflow_hidden()
  .children(marks.map(m => div().absolute()
    .top(`${(m.line / lines) * 100}%`)
    .h(`${(m.count / lines) * 100}%`)
    .on_click(() => this.change(0, m, cx))))
```

`max_h("100%")` with `overflow_hidden` means the box is as tall as the pane, and the marks
inside are positioned **by fraction of the file**. So:

- A short file's marks sit level with their lines, because the box is only as tall as the file.
- A long file's marks bunch toward the top, showing **where in the file** the changes are.
- The strip never scrolls, so it never needs to know the scroll position.

Its own comment is honest about what it is not:

> It is a map and not a margin: Herdr's editor gives a mod nothing to draw beside a line, and
> doesn't say how far it is scrolled.

A map is still useful. "The changes are all in the last third" is a real answer, and every mark
is a **click target**.

## What changes

A strip 8px wide on the right edge of the text, drawn only when the change line is drawn
(spec 0047: a git baseline exists and the file is editable text).

**It is a column of fixed-height rows, not absolutely positioned bars.** The spec above is
what `file-editor` does, and it is what was tried first. It does not work here — see "Three
layouts that failed" below — so the strip is built as a `v_flex` column of `MARK`-px rows:
a spacer row for the gap before each change, then a bar row for the change itself. All the
offsets are integers computed from `RULER_H`, a fixed 200px, because no height can be
measured (RECIPE: `on_size_change` on a non-root element does not fire).

Each bar is a 4px-wide row, coloured by kind:

| Kind | Colour |
|---|---|
| `added` | `ansi2` |
| `changed` | `ansi4` |
| `deleted` | `ansi1` |

- A bar is always `MARK = 4` px tall, whatever the change's size, so a one-line change in a
  3000-line file is still something to hit.
- `tooltip` is `markSay(mark)` — the same words the change line uses ("Lines 12–14 changed").
- A click calls `gotoMark`, which lands the same way the arrows do (spec 0050's three-move
  walk). A bar is a different way to *choose* a mark, not a different way to land on it.
- `RULER_H` being fixed means the map is slightly off on a very short or very tall pane. It is
  a map; a map that is a few percent out still answers "the changes are in the last third".

## Three layouts that failed

Each was measured on a real panel before the next was tried, and each is worth recording
because each looks correct in `file-editor`:

1. **`top("4.5%")` on an `absolute` child** — the upstream layout. Drew **one** bar out of
   three. A pixel `top()` worked (20 and 100 both landed), so the percentage is what did not
   resolve, not the positioning.
2. **`flex_grow` on a spacer/bar column** — `div().flex_grow(n)` for the gap and for the bar,
   no heights at all. Drew one bar.
3. **`h(0) + flex_grow(1)` cells** — the "split evenly" idiom, one cell per stretch of the
   file, coloured where a mark falls. Drew one bar, and the bars that did draw were spread
   over the wrong height.

The strip also collapsed to zero height twice: as a plain child of the file half's `v_flex`
and as an `h_full` child of the text row. `absolute().inset_0()` gave it a box but the bars
inside it still did not place. What finally worked is a **fixed-height column** — the mod
does the arithmetic, so nothing has to be measured and no percentage has to resolve.

## Why this and not a scrollbar

A scrollbar shows where you are. This shows **what changed**. The panel already has a real
scrollbar (the editor's own), so a second one beside it would be a worse copy of something that
is already there. A change map answers a question nothing else in the panel answers for the
open file — the Changes view answers it for the whole repository, which is a different question.

## What stays

- **The change line under the editor.** The strip is the same information drawn twice: the line
  is exact and readable, the strip is spatial and clickable. Neither replaces the other.
- **The arrows.** Still the keyboard-free way to step. The strip is a third route.
- **`diffMarks`.** The strip reads the same marks; nothing recomputes.
- **The tree's own scrollbar and the diff's hand-drawn `BAR`.** Untouched; this is a new strip
  in a new place.

## Traps to watch for

- **No height can be measured.** `on_size_change` on a non-root element does not fire (RECIPE),
  so `RULER_H` is a constant. Do not replace it with a percentage or a measured value without
  reading "Three layouts that failed" first — each of those looks right and draws one bar.
- **The fraction is of the text's line count, not of the pane's rows.** They are different
  numbers and confusing them puts every mark in the wrong place on a long file.
- **A wrapped long line takes more than one row.** `soft_wrap` is on by default (0041), so the
  bars drift when lines above them wrap. It is accepted: the strip is a map, and a map that is
  slightly off is still a map.
- **A click must not steal the keyboard.** Same rule as 0047's arrows: `on_mouse_down` stops
  propagation, and the jump does not call `focus()`.
- **A bar at 8px is nearly invisible in a screenshot.** The panel is upscaled 1.5× by
  `herdr-app shot`, so a 4px bar is 6px of PNG and easy to mistake for a scrollbar tick. Widen
  the strip temporarily when measuring; do not conclude from the small picture that nothing
  drew.

## Verified by

- The placement arithmetic, exercised on a real panel rather than in a unit test: it is five
  lines inside `changeRuler`, and it was the layout, not the arithmetic, that needed proving.
  The cases the arithmetic has to get right are the ones the panel showed: a change at line 0
  sits at the top, one at the last line sits at the bottom, and a deletion (`count === 0`) is
  one row rather than none.
- A real-panel pass, on a screenshot: a file with changes at lines 10, 100 and 195 of 201
  draws three bars at the right fractions. Confirmed by widening the strip to 20px for the
  measurement, because at 8px the bars are a few pixels each and the screenshot is upscaled
  by 1.5 — at 20px all three were plainly visible in the same places.
- The strip is **not** drawn for a file outside git, a commit's version, or an image — the same
  cases the change line hides itself for.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-marks` (61), `test-tabs` (126), `test-edit` (89), `test-indent` (21), `test-watch`
  (26), `test-paste` (27) still pass.

## What this deliberately does not do

- **No viewport indicator.** The host does not report the scroll position, so the strip cannot
  say "you are here". It says where the changes are, and the editor's own scrollbar says where
  you are.
- **No scroll-synced highlighting of the current change.** Same reason.
- **No drag on the strip.** A drag would imply the strip is a scrollbar; it is a map.
- **No correction for wrapped lines.** `soft_wrap` is on by default (0041), so a long line above
  a change shifts every bar below it. Correcting that would need a way to measure wrapped rows,
  which the host does not give.
- **No proportional bar height.** A 20-line change and a 1-line change are the same 4px. The
  fixed-column layout has no per-bar height to spend, and "where" is the question the strip is
  for.
