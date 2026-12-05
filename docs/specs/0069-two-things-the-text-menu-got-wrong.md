# 0069 — Two things the text menu got wrong

Two reports about spec 0068's menu, both "it did something other than what the row says":

1. **`Select all` shows no selection.** The row runs, the menu closes, nothing on screen is
   highlighted — so it reads as "nothing was selected".
2. **Typing in the find bar deletes the file.** Right-click → **Find…**, type `d`, and the
   delete dialog opens instead of the letter landing in the query.

Both are in the same menu and both are about *who has the keyboard*, which is why they are
one spec.

## 1. `Select all` selects and shows nothing

`selectAll(cx)` already does the right thing to the state:

```js
const len = d.code.value().length;
d.code.set_selected_range({ start: 0, end: len });
```

Measured in 0068: after `Select all`, the menu reopened with `Copy` **live**, so the range is
really set and `selectedText()` really slices the whole file. What is missing is the paint.

An `Editor` draws its selection only while it **has the keyboard**. The row is pressed in a
popup, the popup takes the keyboard, the popup closes, and the editor is left blurred with a
selection it does not draw. A selection you cannot see is indistinguishable from no selection,
which is the report.

**The fix is to give the editor the keyboard after selecting**, through the retry that already
exists for exactly this moment — `focusEditorSoon(cx)`. It is the same dance every other path
uses after an overlay closes: `handle.focus()` now, `code.focus()` on the next frame, retry
until the editor's own `focus` event sets `editing`. Without the retry the `focus()` is
silently dropped, because closing an overlay leaves the window with no focus owner (measured,
see RECIPE).

Two consequences, both wanted:

- `Ctrl+C` now works straight after `Select all`, because the editor holds the keyboard and
  the chord is its own. That is what the row is for.
- `editing` becomes true, so a letter types into the file rather than running a tree key. The
  person asked to select the text; they are in the text.

**Accepted:** the editor may scroll to the end of the selection when it takes focus, because
its caret is the selection head. That is the host's behaviour and there is no call to move a
caret without moving the selection. It is also not harmful — the point of the row is that
something is visibly highlighted.

The rendered Markdown branch is unchanged: it has no `Select all` row (spec 0068), and
`TextView` has no `set_selected_range`.

## 2. The find bar's letters go to the tree

`key()` has one guard for text that owns the keyboard:

```js
if (this.typing) { … }      // the tree's filter box
```

`typing` belongs to the tree's filter box only. The find bar has its own flag, `findTyping`,
and `key()` reads it in exactly one place — the `escape` branch. Every other key falls
through:

| Typed | What happens now | What should happen |
|---|---|---|
| `d` | `deleteSelected()` → the confirm dialog | `d` in the query |
| `n` | new-file dialog | `n` |
| `j` / `k` | the tree's cursor moves | `j` / `k` |
| `/` | the keyboard jumps to the tree's filter box | `/` |
| `Ctrl+C` | copies the **file's path** to the clipboard | copies the query |

So the find bar needs the same bail the filter box has, placed where the chords that are
*not* about typing still win:

```js
// `Ctrl+S` above, so a save works from the bar too.
if (this.findOpen && this.findTyping) return;
```

Above `Ctrl+Z` (the panel's undo must not fire while the bar types), above the
`Ctrl+X`/`C`/`V` block (they would act on the file list), and above every tree key. Below
`Ctrl+F`, `Ctrl+W`, `Esc` and `Ctrl+S`, which keep their meaning while the bar is open.

### Why the flag was false in the first place

The guard only works if `findTyping` is true, and `openFind` cannot make it true in the frame
the menu closes: `findInput.focus()` is dropped while the window has no focus owner, so the
input never fires `focus` and `findTyping` stays false. That is why the report is not merely
"`d` does nothing" but "`d` deleted my file" — the key reached the panel, so the panel acted.

So `openFind` gets the same two-step as `focusEditorSoon`:

```js
focusFindSoon(cx) {
  this.handle.focus();                                  // now
  cx.timer.after(40, (cx) => this.findInput?.focus());  // next frame
  // retry until the input's own focus event sets `findTyping`
}
```

`findTyping` is both the retry's success signal and the guard, which is what makes the retry
worth writing: a bar whose input silently did not get the keyboard was not just unhelpful, it
was the thing that deleted a file.

## What this deliberately does not do

- **No "select all" row in the rendered view.** Unchanged from 0068; `TextView` has no
  `set_selected_range`.
- **No custom highlight for the selection.** `Editor` has no `highlight_range`, and drawing
  one behind the text would not match the host's own selection colour or its wrapping.
- **No `Ctrl+A` branch in `key()`.** The editor and the input each handle it themselves; a
  branch would fire in the filter box and the find bar too.
- **No change to what `Copy` sends.** It still copies the snapshot the menu took (0068); this
  spec only makes the selection visible and keeps the query's letters out of the tree.

## Verification

- `test-copy.cjs`: `selectAll` on a source document asks the editor for the keyboard
  (`focusEditorSoon` is recorded, not run), and still sets the full range.
- `test-find.cjs`, new: `key()` with `findOpen` and `findTyping` returns before the tree keys
  — `d`, `n`, `j`, `/`, `Ctrl+C`, `Ctrl+Z` — and still lets `Ctrl+F`, `Ctrl+W`, `Esc` and
  `Ctrl+S` through. Driven against the real `key()` with a stub `cx` that records
  `stop_propagation`.
- On screen: `Select all` leaves the text visibly highlighted (screenshot), and `Ctrl+C`
  straight after it puts the file on the clipboard.
- On screen: right-click → `Find…`, type `d` — the letter appears in the query, the match
  count updates, and no dialog opens.
