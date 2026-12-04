# 0050 — A change jump lands where you can see it

Spec 0047 put two arrows under the editor that step to the next and previous change against
`HEAD`. They move the caret with `set_selected_range`, which is the only way a mod can scroll
an `Editor`. They move it in **one step**, and one step is not always enough.

## What goes wrong

`set_selected_range` scrolls the editor only as far as the selection needs. Coming from above,
that means the selection's first line lands on the pane's **last** row — visible, technically,
with the change itself pushed off the bottom. The caret is on the change and the change is not
on screen.

`herdr-powertools`' `file-editor` hit the same thing and solves it by going round the houses:

```js
// The cursor goes there in three moves, a frame or two apart:
// under the change, above it, then the change.
this.travel(d, [at(m.line + m.count + AROUND), at(m.line - AROUND), diff.range(text, m)], cx);
```

`AROUND` is 3 and the moves are 40ms apart. The first jump overshoots below, which forces the
editor to scroll the change's neighbourhood into view; the second overshoots above; the third
lands on the change, and by then the editor is already showing that part of the file.

## What changes

`stepMark` (spec 0047) gains the same three-move walk:

```js
stepMark(by, cx) {
  const d = this.doc();
  ...
  const range = markRange(text, m);
  // Three moves, not one: `set_selected_range` scrolls only as far as the selection needs, so
  // a single jump from above leaves the change on the pane's last row.
  const at = (line) => { const o = markLineStart(text, line); return { start: o, end: o }; };
  const below = at(m.line + Math.max(1, m.count) + AROUND);
  const above = at(m.line - AROUND);
  this.travel(d, [below, above, range], cx);
}
```

`travel(d, moves, cx)` is new, and is `file-editor`'s:

- Each move is `set_selected_range`, then a `cx.timer.after(MOVE_AFTER, …)` before the next.
- A **turn counter** guards it: a second jump while one is in flight takes over, and the first
  one stops rather than fighting for the caret.
- It checks `this.doc() === d` and the text has not changed, so a jump that outlives its
  document does nothing.

`markLineStart(text, line)` is the small helper `markRange` already implies — the offset of a
line's first character, clamped. It is extracted so the two overshoots and the final range
share one definition of "where a line starts".

## Why three and not two

- **One move** is the bug: the change can sit on the last row.
- **Two moves** (below, then the change) fixes the from-above case and breaks the from-below
  one: coming up, the overshoot below scrolls the wrong way and the change ends on the first
  row.
- **Three moves** puts an overshoot on both sides, so whichever direction the jump came from,
  the change has a row or two of context on each side. That is what `file-editor` settled on
  after the same problem, and 3 lines of context is enough for a change of any size.

## What stays

- **The two arrows.** Still `on_click`, still no keyboard shortcut for them (0047's reason
  holds: no arrow chord reaches a mod). Spec 0051 adds a keyboard route through `keys.json`,
  which is a different mechanism and does not change this.
- **The change line itself** — `+2 −1 · 2 changes`, the counts, when it is hidden. Untouched.
- **`diffMarks` / `markRange` / `nextMark`.** The first two are reused as they are; `nextMark`
  still decides which mark is next.
- **`Ctrl+F`.** Its own jump is `set_selected_range` on a match, and it has the same one-step
  problem — but a find match is usually a word on a line, and the line is what matters. Left
  alone rather than changed in a spec about changes.

## Traps to watch for

- **`cx.timer.after` cannot be cancelled.** The turn counter is the cancellation: each jump
  bumps `this.turn`, and a move whose turn no longer matches returns without touching the
  caret. Without it, two quick arrow clicks leave two chains racing.
- **The text can change between moves.** A keystroke during the 40ms window would make the
  pre-computed offsets wrong, so each move re-checks the text it was computed from and stops
  if it moved. 40ms is short enough that this is rare and cheap enough to guard anyway.
- **`set_selected_range` on a line past the end.** `markLineStart` clamps to the text length,
  which is what the deleted-mark case already does (0047).

## Verified by

- `scripts/test-marks.cjs`, against the real `markLineStart`:
  - line 0 answers offset 0; a middle line answers the character after its newline;
  - a line past the end clamps to `text.length` rather than throwing;
  - CRLF text answers the position after `\r\n`, not between them.
- `scripts/test-marks.cjs`, against `travel` driven by a fake timer: three moves arrive in
  order, each `set_selected_range` receives the offsets computed from the text, and a second
  `travel` started before the first finishes leaves only the second one's moves.
- A real-panel pass: a change near the bottom of a long file, jumped to from the top, ends up
  on screen with lines of context above and below — confirmed on a screenshot.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-tabs` (126), `test-edit` (79), `test-indent` (21), `test-watch` (26), `test-paste`
  (27) still pass.

## What this deliberately does not do

- **No `reveal`.** The host has none; three `set_selected_range` calls are the substitute, and
  they are what the upstream editor uses too.
- **No scroll position read.** The editor does not report it, so "is the change on screen" is
  never asked — the walk is designed to make it true without knowing.
- **No change to find's jump.** It is one step and stays one step; see above.
