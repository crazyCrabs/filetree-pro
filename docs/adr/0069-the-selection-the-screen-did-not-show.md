# 0069 — The selection the screen did not show, and the letters the tree took

`docs/specs/0069-two-things-the-text-menu-got-wrong.md` describes what was built. This records
the two decisions a future reader would otherwise undo.

## 1. `Select all` gives the editor the keyboard

The range was never the bug. `set_selected_range({0, len})` worked from the day it shipped;
measured in 0069, the menu reopened after `Select all` with `Copy` **live**, which is the menu
reading `selectedText()` and getting the whole file back.

What was missing is that an `Editor` **paints** a selection only while it holds the keyboard.
The row is pressed in a popup, the popup takes the keyboard, the popup closes, and the editor
is left blurred with a selection it does not draw. The report — "no selection effect, so it
reads as not selected" — is exactly right about what the screen showed.

So the row now calls `focusEditorSoon(cx)` after setting the range. That function already
exists for this exact moment (it is what every path uses after an overlay closes) and it is a
**retry**, not a call: `focus()` is dropped while the window has no focus owner, which is the
state a closing popup leaves behind. `focusEditorSoon` puts the keyboard on the panel, then
asks the editor a frame later, then retries until the editor's own `focus` event sets
`editing`.

Two consequences, both wanted and both stated in the spec:

- `Ctrl+C` works immediately after `Select all`, because the chord is the editor's now.
- `editing` becomes true, so a letter types into the file instead of running a tree key. The
  person asked for the text; they are in the text.

**Rejected: a custom highlight.** `Editor` has no `highlight_range` (only `TextView` does), and
painting a rectangle behind the text would not follow the host's wrapping or its selection
colour. Taking the keyboard is one call to code that already exists.

**Rejected: leave the keyboard alone and accept the invisible selection.** Then the row does
nothing visible, which is the bug.

**Accepted:** the editor may scroll when it takes focus, because its caret is the selection
head. There is no call to move a caret without moving the selection, and a highlighted
document is what the row promises.

## 2. The find bar's guard is the input, not the bar

`key()` has two flags for "text owns the keyboard" and used each in exactly one place:
`typing` for the tree's filter box, `findTyping` for the find bar's `Escape`. Every other key
therefore fell through while the query box had the keyboard, and `d` reached
`deleteSelected()`.

The fix is the same bail the filter box has, placed **below** `Ctrl+F`, `Ctrl+W`, `Esc` and
`Ctrl+S` and above everything else. That order is the decision: the four chords above act on
the bar or the tab, not on the query, and they keep working while it is open; the chords below
(`Ctrl+Z`, cut/copy/paste) and every tree key are the input's.

**Rejected: `if (this.findOpen) return;`** — a bar left drawn while the editor has the keyboard
(a click in the text does that) would swallow every tree key.

**Rejected: a `Ctrl+C` branch that copies the query.** The input handles it itself once it has
the keyboard, and a branch would also fire in the tree's filter box.

## The trap that made the guard insufficient on its own

A guard keyed on a flag is only as good as the flag. `findTyping` is set by the input's own
`focus` event, and `openFind` called `findInput.focus()` in the frame the popup closed — where
it is silently dropped. So the flag stayed false, the guard did nothing, and the report was not
"`d` is ignored" but "`d` deleted my file": the key reached the panel and the panel acted.

`focusFindSoon` is the retry that makes the flag true: `handle.focus()` now, the input's
`focus()` a frame later, repeated until `findTyping` is set. It is deliberately the same shape
as `focusEditorSoon`, including asking directly first so `Ctrl+F`'s first keystroke is not
lost to a delay.

## What a future reader should not "fix"

- The `focusEditorSoon` call in `selectAll` is **not** a focus steal to be removed. Without it
  the selection is invisible, which is the whole bug.
- The `findTyping` bail must stay **below** `Ctrl+F` / `Ctrl+W` / `Esc` / `Ctrl+S`. Moving it
  up makes `Ctrl+F` unable to close the bar it opened.
- `focusFindSoon`'s retry is not defensive padding. One `focus()` call measurably does not
  survive the popup closing.
