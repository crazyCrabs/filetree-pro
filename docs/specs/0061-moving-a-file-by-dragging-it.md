# 0061 — Moving a file by dragging it onto a folder, inside the tree

Spec 0056 concluded this could not be done and put the asymmetry in the README: **drag out,
yes; drag within, no.** This spec reopens it, because 0056 missed a mechanism.

## What 0056 got right, and what it did not ask

The constraint it found is real and unchanged: `v_virtual_list`'s renderer runs for the
visible range only, and **handlers and retained state are refused inside it**. So a row cannot
carry `on_mouse_down` / `on_mouse_move` / `on_mouse_up` the way `file-explorer`'s rows do.

What 0056 never asked is whether the gesture needs a **row** handler at all. It does not. It
needs to know which row is under the pointer, and that is arithmetic:

```
index = floor((localY / zoom + scroll.offset().y) / ROW)
```

The list is a uniform `ROW` (26) high — that is already passed to `v_virtual_list` as
`item_sizes` — and `ScrollPosition.offset()` is documented to be in the same pixels the rows
are written in. Both numbers are already in this file.

So the three handlers go on **one element each, outside the renderer**, where they are legal:

| Where | Which | What it does |
|---|---|---|
| the wrapper `div` around the list | `on_mouse_down` | records the press: row, position, modifiers |
| the same wrapper | `on_mouse_move` | past `DRAG_FROM`, becomes a drag; recomputes the aim |
| the panel root (already there) | `on_mouse_up` | finishes the drag, or lets the click through |
| the same wrapper | `on_drop` | unchanged — files from Explorer |

`on_mouse_down` on the wrapper already exists, for `pressMods`. This adds the position to the
same record.

## The gesture

- A press records `{ key, x, y, dir, name }` and nothing else. **No visual change**: a click
  that opens a file must still look like a click.
- The first move past **2 px** (the same threshold upstream uses) turns it into a drag. Only
  then does anything repaint, and the dragged row fades to 50%.
- While dragging, the row under the pointer is the aim:
  - a **folder** row aims at that folder;
  - a **file** row aims at the folder it is in, which is what upstream does and what the
    pointer's position means;
  - the empty room under the last row aims at the root, so a file can be dragged out of a
    folder to the top.
- The aimed row is tinted, and its whole subtree with it when the aim is a folder — that is
  how a person sees where the file will land before letting go.
- Release moves. Release where the aim is nothing (the same folder the file is already in, a
  file's own row in its own folder, or inside the file's own subtree) does nothing at all and
  the click proceeds, so a plain click on a file still opens it.

## What it refuses

- **A folder into itself or its own subtree.** `docs/` cannot go into `docs/sub/`. The check
  is the prefix test `aim === from || aim.startsWith(from + "/")`, and the aim is then treated
  as nothing rather than as an error — dragging over your own folder simply does not light up.
- **Another machine.** `movePaths` runs `mv` through `exec(..., { on })`, which works, but the
  aim arithmetic and `freeName` are local. `paste` already refuses a remote folder with a
  notice; a drag does the same, once, on the release. Silent no-ops are worse than a refusal.
- **A name that is already taken.** A move is not a copy: overwriting is the one outcome a
  person would not expect from a drag. The drop is refused and the notice names the clash —
  `freeName` would silently make `a (2).txt`, which for a *move* is a new file nobody asked
  for.
- **The Changes view.** Its rows are git statuses, and a commit row's `rel` is a sha. The
  drag is wired only where the tree is.

## The native drag on the same press

`drag_paths` stays on the row (spec 0055 item 1): a release over a terminal still types the
path there. 0056 warned that doing both on one press would "move the file *and* leave a path
in whatever terminal was underneath". That warning was about a design where the internal move
ran on the press; it does not apply here, because the two outcomes are separated by **where
the release happens**:

- released over the tree → the wrapper's `on_mouse_up` fires and moves the file; no terminal
  is under the pointer, so nothing is typed;
- released over a terminal → the pointer left the wrapper, the wrapper's `on_mouse_up` never
  fires, and the host's drag delivers the path.

`file-explorer` ships exactly this pairing on the same press, so the shape is at least not
novel. **What is not measured here** is whether this host starts the OLE drag on the press
itself; if it did, the wrapper would never see the release and the internal move would never
run. The feature would then simply do nothing — drag-out still works, so there is no
regression, but there is no move either. That is why this goes in the "needs a real mouse"
list below rather than being called verified: a synthesised drag cannot start an OLE drag at
all (spec 0058), so it can neither confirm nor deny this.

## After the move

`rekey(from, to, cx)` already exists and already moves everything a path is a key for: the
cached listing, the open-folder set, the size cache, the marks, the cursor, the open documents
and their drafts (spec 0028/0039). A drag-move calls it and then `refresh`, which is the same
path a rename takes — so an open file that was moved stays open under its new name.

`setUndo({ kind: "move", … })` records it, so `Ctrl+Z` takes it back with the machinery spec
0055 item 3 already built (`items: [{ rel, now, was }]`).

## What this deliberately does not do

- **No drop target on the panel header or the branch row.** The room under the list is the
  root, and that is the one place a file has to be draggable to.
- **No drag between two panels.** Two mounts, two `this.root`s; a cross-panel move needs a
  shared handshake and is a different feature.
- **No reorder.** Rows are sorted by folder-then-name; a drag that reordered them would not
  survive the next listing.
- **No change to `drag_paths`.** Drag out is not touched.

## Verified by

- `scripts/test-move.cjs`, against the real `aimAt` / `dropMove` arithmetic: a row index from
  a position and a scroll offset at several offsets and zooms; the aim rules for a folder, a
  file, the empty room and the same-folder case; the refusal for a folder into its own
  subtree; the clash refusal.
- **Owed — a real mouse.** Whether the internal move runs at all depends on the host not
  starting its own drag on the press. A synthesised drag cannot answer that (spec 0058), so
  this is the one part of this spec that has to be confirmed by hand: drag `dist/test.txt`
  onto `docs/` and see whether it moves. If it does not, the honest outcome is to remove the
  gesture and restore 0056's README paragraph — not to leave a drag that looks like it works.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.

## What this changes about 0056

0056 is not wrong about the constraint, and it stays as the record of why the per-row design
was refused. Its conclusion — "drag within, no" — is what this spec replaces, and the README's
asymmetry paragraph goes with it.
