# 0068 — The panel stops taking the keyboard away from the text

`docs/specs/0068-copying-text-out-of-the-preview.md` describes what was built. This records
the one decision a future reader would otherwise undo.

## The decision

The panel root's `on_mouse_down("left")` handler now **skips the text area** instead of always
calling `this.handle.focus()`.

## Why it looked wrong

The root handler exists so that a click on the summary, the gaps, the footer — anywhere no row
claims — puts the keyboard back on the panel, which is what makes `d`, `n`, `j` and `k` work
without pressing a row first. Removing it outright would break that, and it is the kind of
handler a reader would restore on sight: "a click in the panel should focus the panel".

## Why it had to change

That handler runs on **every** press in the panel, including the press that starts a drag
across the text. `handle.focus()` moves the keyboard to the panel; the editor, which had it,
gets a `blur`; `blur` ends its drag. The measured symptoms:

- A drag across a line selected nothing. The same drag in a terminal pane selects text, so the
  gesture was fine and the editor was being interrupted.
- A double-click selected a word, and the highlight stayed — but `Ctrl+C` did nothing, because
  the editor no longer had the keyboard and the chord went to the panel's `key()`, which has
  no `c` branch for an open file.

## Why a region test and not `this.editing`

`editing` is set by the editor's own `focus` event, and the root handler runs **before** that
event fires. Reading it there would always see `false` on the press that matters. The test has
to be geometric: below the tab strip, above the change line, on the file half.

`inTextArea(x, y, box)` is that test, as a pure function over data, so both layouts are
covered by tests without a window. `textRegion(p)` assembles the box from `this.width`,
`this.height` and the same `TREE_SHARE`/`HALF_MIN` the renderer uses.

## The trap: `e.position` is not `this.width`

The first build compared `e.position` — **window** coordinates — against `this.width`, the
panel's own size. A right-click at window x=2050 was measured against a 728px panel, never
counted as text, and the menu never opened. The point must be `e.local_position`.

## The second trap: the popup steals the selection

`TextView` reports `on_selection_change(null)` when it loses the keyboard, and opening the
popup takes the keyboard. So a menu that read the live selection when it opened found it gone,
and `Copy` was dim on a selection the person could still see highlighted.

Two changes, both needed:

1. `on_selection_change` **ignores `null`** and keeps the last non-empty selection. It is
   cleared when the document changes (`activate`), not when the selection does.
2. `openTextMenu` snapshots the text and carries it to the popup, and `Copy` sends that
   snapshot back. The panel writes what the menu was opened on, not what is selected by the
   time the row is pressed.

## Alternatives rejected

- **Remove the root handler.** Breaks `d`/`n`/`j`/`k` after a click on the summary.
- **`Ctrl+C` branch in `key()`.** The editor handles the chord itself once it keeps the
  keyboard; a branch would also fire while the find box has it, which is how copying in a
  search field starts copying the file.
- **A `Select all` row in the rendered view.** `TextView` has no `set_selected_range`, so the
  row would name something it cannot do. The rendered view gets `Copy` alone.
- **Reading the selection at press time instead of snapshotting.** The selection is already
  gone by then — that is the whole problem.

## What a future reader should not "fix"

- The `null` in `on_selection_change` is ignored **on purpose**. Restoring
  `this.mdSel = null` there brings back the dim `Copy`.
- The snapshot in `openTextMenu` is not redundant with `selectedText()`. They read the same
  field at different times, and the time is the point.
