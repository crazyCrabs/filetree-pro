# Select several rows with a Set, and read the modifiers from the list wrapper

The tree was built around one `this.cursor` string. Multi-select is a small addition
on top rather than a replacement: `this.marks` is a `Set` of rels, `this.cursor` stays
the anchor row, and `targets()` returns the marks or `[cursor]` when the set is empty.
That last line is what keeps the feature from doubling the delete path — a
single-selection delete is just a set of one.

The awkward part is the API. `on_item_click` reports `(key, cx)`: the row's key and a
context, with no modifiers. `Ctrl`+click and `Shift`+click are the whole feature, so
they have to come from somewhere. Two candidates:

- **`on_mouse_down` on the list.** `check` rejects it: a `v_virtual_list` is not a
  plain `div`, and the shell only installs input listeners on elements it owns
  outright. The warning is explicit — "`on_mouse_down` is not wired on a
  `v_virtual_list`".
- **`on_mouse_down` on the wrapper around the list.** Works, because the wrapper is
  an ordinary `div`. A press always precedes the click on the same row, so
  `this.pressMods` is current by the time `on_item_click` runs.

We took the wrapper. It is a little fragile in the sense that it depends on press
ordering rather than on the click carrying what it needs, but the alternative is not
available and the ordering is not incidental: a click is defined as a press and a
release on the same target.

**Range selection** is computed from `this.rows()` — the rows as currently shown — not
from the filesystem. A `Shift`+click across a collapsed folder therefore selects
exactly what is on screen, which is what the person sees and expects, and it never
selects a file they cannot see.

**Consequences.** Marked rows get `alpha(t.accent, 0.18)` so a set stays visible when
the cursor moves elsewhere; a plain click clears the set, so the common case costs
nothing. The footer shows `N selected` instead of a path when more than one is marked.
Right-clicking inside the selection acts on all of it, outside it on the row under the
pointer — the file-manager convention, and the only way to reach multi-delete from the
menu.

**Considered.** A dedicated checkbox column. Rejected: it costs horizontal space on
every row and makes the tree look like a settings form. Modifier+click is what a file
tree is expected to do.
