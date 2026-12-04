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

A strip 8px wide on the right edge of the file half, drawn only when the change line is drawn
(spec 0047: a git baseline exists and the file is editable text).

Each mark is a 4px-wide bar, absolutely positioned by fraction:

| Kind | Colour | Position |
|---|---|---|
| `added` | `ansi2` | `top: line / lines`, `height: count / lines` |
| `changed` | `ansi4` | same |
| `deleted` | `ansi1` | same, with `count` treated as at least 1 |

- A mark whose lines reach the **last line** hangs from the bottom (`bottom: 0`), so its minimum
  height stays inside the box instead of being clipped in half.
- Every mark is at least `MARK = 4` px tall, so a one-line change in a 3000-line file is still
  something to hit.
- `tooltip` is `markSay(mark)` — the same words the change line uses ("Lines 12–14 changed").
- A click calls `stepMark`'s jump with that mark, so it lands the same way the arrows do
  (spec 0050's three-move walk).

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

- **`max_h("100%")` needs a parent that has a height.** The strip's box must be inside the file
  half's `v_flex` with `min_h(0)`, or "100%" resolves against nothing and the strip grows past
  the pane.
- **The fraction is of the text's line count, not of the pane's rows.** They are different
  numbers and confusing them puts every mark in the wrong place on a long file.
- **A wrapped long line takes more than one row.** `file-editor`'s comment admits its marks
  drift when lines above them wrap. This mod has `soft_wrap` on by default (0041), so the drift
  is real here too. It is accepted: the strip is a map, and a map that is slightly off is still
  a map. Do not try to correct it without a way to measure wrapped rows, which the host does
  not give.
- **A click must not steal the keyboard.** Same rule as 0047's arrows: `on_mouse_down` stops
  propagation, and the jump does not call `focus()`.

## Verified by

- `scripts/test-marks.cjs`, against a new pure `markSpan(mark, lines)`:
  - a one-line change at line 0 of 100 is `{ top: 0, height: 0.01 }`;
  - a change covering the last 10 of 100 lines is `{ top: 0.9, height: 0.1 }` and reports
    "reaches the last line", which is what makes it hang from the bottom;
  - a deletion (`count === 0`) is treated as one line rather than a zero-height mark;
  - a mark on a single-line file is the whole height.
- A real-panel pass, on a screenshot: a file with changes near the top, in the middle and at
  the end shows three marks at those fractions; clicking the middle one puts the caret on that
  change and scrolls to it.
- The strip is **not** drawn for a file outside git, a commit's version, or an image — the same
  cases the change line hides itself for, confirmed by opening each.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-tabs` (126), `test-edit` (79), `test-indent` (21), `test-watch` (26), `test-paste` (27)
  still pass.

## What this deliberately does not do

- **No viewport indicator.** The host does not report the scroll position, so the strip cannot
  say "you are here". It says where the changes are, and the editor's own scrollbar says where
  you are.
- **No scroll-synced highlighting of the current change.** Same reason.
- **No drag on the strip.** A drag would imply the strip is a scrollbar; it is a map.
- **No correction for wrapped lines.** See the trap above; it would need measurements the host
  does not provide.
