# 0068 — Copying text out of the preview

Selecting text in the preview does not work, so nothing can be copied out of it. This spec
makes three things true:

1. A drag across the text selects it.
2. Right-clicking a selection copies it.
3. The same two things work in the rendered Markdown view, not just the source view.

## What is there now

`textRow` holds one of three things (spec 0031): `Editor.new(this.code)` for a text file,
`imagePane` for a picture, and `TextView.markdown(...).selectable(true)` for a Markdown file
shown rendered. The Markdown view is already selectable — `selectable(true)` is upstream's
own switch — so its selection exists. The source view's `EditorState` has
`selected_range()` and `set_selected_range()`, and a double-click in it visibly selects a
word (measured). So the selection machinery exists in both views.

What does not exist is a way to *make* a selection by dragging, or to *take* one.

### The drag

A synthetic drag (`mouse_event` press, `SetCursorPos` in 24 steps, release) selects nothing in
the editor, while the same drag selects text in a terminal pane, and a double-click in the
editor selects a word. So the editor is not refusing the press: it is refusing the **move**
between them. This is consistent with the one thing the panel does on every press:

```
root.on_mouse_down("left", (_e, cx) => { this.handle.focus(); cx.notify(); })
```

The panel root takes the keyboard on every press that no row claimed — which is exactly the
press that starts a drag in the text. `handle.focus()` moves the keyboard to the panel, and
the editor, which had it, gets a `blur`; `blur` ends its drag. That is also why `Ctrl+C`
after a double-click does nothing: the selection is there but the editor no longer has the
keyboard, so the chord goes to the panel's `key()`, which has no `c` branch for a file.

**The fix is not "remove the root handler".** It is what puts the keyboard back on the tree
after a click on the summary, and `d` / `n` / `j` / `k` depend on it. The fix is to leave the
editor alone: when the press is inside the text, the editor already took the keyboard for
itself, and taking it away is the bug.

The condition cannot be `this.editing`: a click in the text does not set `editing` until the
editor's own `focus` event fires, and the root handler runs before that. It has to be a
**region** test — the press is below the tab strip and above the change line, on the file
half — computed from `this.height` and the chrome already known, the way `treePx()` computes
the split. That keeps the rule in one place and testable.

## Design

### 1. The root handler steps aside over the text

```
// The press is in the text area: the editor has taken the keyboard for itself, and taking
// it back is what ends its drag and swallows Ctrl+C. The region is arithmetic, not a flag,
// because the root handler runs before the editor's own `focus` event can set one.
if (this.textRegion(e.position)) return;
this.handle.focus(); cx.notify();
```

`textRegion(p)` answers whether a window-space point is inside the text pane: below the tab
strip, above the change line, and on the file half (right of the split when wide, below the
tree when narrow). Its inputs are `this.height`, `this.width`, `this.file`, and the same
constants `textRow` is built from, so the two cannot drift.

A pure function `inTextArea(x, y, box)` takes the geometry as data and is what the tests
drive; the method only assembles the box.

### 2. Right-click copies the selection

The editor owns its right-click, so the menu has to come from the panel. `on_mouse_down("right")`
on the text row is refused by `Editor`, so the listener goes where the other pointer listeners
already are — the panel root — and the region test from item 1 says whether the press was in
the text.

The popup is the existing `menu` overlay (spec 0055 item 4), not a new one: same renderer,
same keyboard walk, same "closes before the action runs" rule. A new `kind: "text"` carries
the rows:

| Row | When it does something | What it does |
|---|---|---|
| `Copy` | a selection exists | puts the selection on the clipboard |
| `Select all` | source view only | selects the whole document |
| `Find…` | source view only | opens the find bar (spec 0029) |

`Copy` with nothing selected is **dim, not absent** — the row is how you learn the gesture
exists, and a menu that changes height depending on state is a menu whose rows move under the
pointer. With no selection and no `Select all` yet pressed, it is dim; after `Select all` it
is live.

`Select all` is a **source-view row only**. `EditorState` has `set_selected_range`, so the
whole file really is selected and the selection is drawn. `TextView` has no such call, so a
`Select all` row in the rendered view would name something it cannot do — the rendered view
gets `Copy` alone, and a drag is how a sentence is picked there.

Both views answer "what is selected" differently:

- Source: `code.selected_range()` → `code.value().slice(start, end)`.
- Rendered: `TextView`'s selection is reported by `on_selection_change`, which the panel
  currently does not subscribe to. Subscribe in `render`'s `TextView` chain, keep
  `this.mdSel = { text, range }` on the panel, and copy `mdSel.text`.

`on_selection_change` fires with `null` when the selection is cleared, so the panel's copy is
never stale. It also fires with whitespace alone as `null` — that is the host's rule and it is
the right one: copying three spaces is never what was meant.

### 3. What "selected" means when the menu opens

`Copy` reads the selection **when the row is pressed**, not when the menu opened. The
selection cannot change while the popup is up (the popup takes the keyboard), but reading at
press time means one code path — `copySelection(cx)` — used by the menu row, and later by any
key binding, with no cached copy to go stale.

`copySelection(cx)` answers whether it copied anything:

```
copySelection(cx) {
  const text = this.selectedText();
  if (!text) return false;
  cx.write_to_clipboard(text);
  return true;
}
```

`selectedText()` is the pure part: `code` → slice by range, `md` → `mdSel.text`, else `""`.

## What this deliberately does not do

- **No `Ctrl+C` branch in `key()`.** The chord belongs to the editor, and with item 1 the
  editor keeps the keyboard long enough to handle it. Adding a branch would also fire while
  the find box has the keyboard, which is how a copy in the search field starts copying the
  file.
- **No selection across the tree and the text.** They are different lists with different
  owners; a drag that starts in one and ends in the other is a drag nobody meant.
- **No "copy path" in this menu.** The Files menu already has it, and the two menus are about
  different things: one is about a file, this one is about text.
- **No syntax-highlighted copy.** `value().slice()` is the text as it is stored, which is what
  pasting into a file or a terminal should give.

## Verification

- `test-copy.cjs`, new: `inTextArea` across the wide and narrow layouts, `selectedText` for
  both views, and `copySelection` answering false with no selection and not touching the
  clipboard.
- A real drag across a line in the source view selects it — **on a screenshot**, because a
  synthetic drag cannot prove it (the measurement above).
- Right-click on that selection opens the three-row menu with `Copy` live; pressing it and
  pasting into a terminal gives the selected text.
- The same in a rendered Markdown file: select a sentence with the mouse, right-click, Copy.
- A click on the summary still puts the keyboard on the panel (`d` / `n` still work), which
  is the regression item 1 could cause.
