# 0017 — Batch actions say what they will do

Three problems, found while answering "can several files be staged at once?".

**The batch already works.** `changeTargets()` expands `marks`, `gitAct()` loops over the
result, and `Ctrl+A` / `Ctrl+Click` / `Shift+Click` / `Shift+Arrow` all fill `marks`. What
follows is not a new capability — it is making the existing one honest and visible.

## 1. `+` means two opposite things

The toolbar's first button is the same glyph in both views and means the opposite:

| View | Button | Does |
|---|---|---|
| Files | `+` | new file |
| Changes | `✓` | stage the selection |

Same position, same size, same colour. In the Changes view, reaching for "new file" staged
whatever was marked; in Files, reaching for "stage" created a file. Neither is undoable by
the same key that caused it.

**Stage becomes `✓`.** `+` stays with the Files view, where it is the conventional glyph and
has no competitor. Only `+` collided: Files has no `−`, so unstage keeps it.

`↥` was tried for unstage and rejected on a screenshot — at 12px it renders as `↑`, which is
the Files view's "up a folder". The same collision, moved one button to the right. A glyph
is only unambiguous if nothing else in the panel is close to it, and that cannot be judged
from a character name.

## 2. A batch of `git restore --staged` fails on an untracked file

Measured:

```
$ git restore --staged -- untracked.txt
error: pathspec 'untracked.txt' did not match any file(s) known to git
```

`changeTargets()` returns every marked file row, and an untracked file's `section` is
`changed`, so it is a legal target. Marking a tracked modification and an untracked file
together — the ordinary case — and pressing `u` runs the restore on both, the second one
fails, and the panel's error strip lights up with a failure that is not the user's fault.

The same asymmetry exists on the other side: `stage` on a row that is already fully staged
succeeds but changes nothing, so the notification counts a file it did not stage.

**Filter the targets by what the action can do**, inside `gitAct()` and not in
`changeTargets()` — a discard acts on both sides, so the filter is per action:

| Action | Acts on rows whose `section` is |
|---|---|
| `stage` | `changed`, `conflict` |
| `unstage` | `staged` |
| `discard` | any |

A row that is both (`MM`) has two rows with two keys, so marking both and pressing `u`
unstages exactly the index half and leaves the working-tree half alone — which is what the
two rows were always meant to mean.

Skipping is silent, as asked: the notification keeps reporting only what ran
(`Unstaged 3`, not `Unstaged 4` with an error under it). If *nothing* is left after the
filter, the press does nothing and says so in one short line — silence there would read as
a broken button.

## 3. The toolbar does not admit it is acting on a selection

The tooltips say "Stage the selection (s)", which is true and unreadable: a tooltip is only
seen by someone already hovering the button they were unsure about. The count of what will
happen is the thing that answers "will this hit one file or nine?".

**The buttons follow the selection.** With two or more rows marked:

- the tooltip names the count — `Stage 4 files (s)`, counting only the rows this action can
  actually act on, so it never promises more than it does;
- the button takes its on-state colour, so the row of buttons shows that a selection exists
  without adding a single pixel of width.

At one or zero marked rows the tooltip is the old text and the buttons are dim: a single
file is the cursor's job, and colouring the toolbar for it would make the colour mean
"there is a cursor", which is always.

## What stays

- `changeTargets()` keeps returning every marked file row. It is the selection, not the
  plan; only `gitAct()` knows what each action can do.
- `Ctrl+A`, the range and toggle modifiers, the `N selected` footer, `s` / `u` / `x`.
- Discard's confirmation dialog, and the untracked-to-Recycle-Bin path in it.
- No per-row hover buttons. `v_virtual_list` forbids handlers in its item renderer —
  `on_item_click` reports `(key, cx)` with no coordinates — so a row cannot host several
  independently clickable parts. There is also no per-row hover state, so the buttons
  could not be revealed on hover the way VS Code's are; always-on buttons would eat the
  file name, which is the width this view just recovered.

## What this does not do

- **No "Stage all" / "Unstage all" button.** `Ctrl+A` then the button is the same two
  presses, and a fourth button would compete for the width the count needs.
- **No per-file stage button in the row.** Blocked by the runtime, above.

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- In the Changes view the first toolbar button is `✓`, not `+`; in Files it is still `+`
  and still creates a file.
- Measured on a working tree of six files (`M ` README.md, ` M` ×3, `??` ×2), marking all
  six: `stage` 5, `unstage` 1, `discard` 6. The counts follow what each action can reach,
  not the six marks.
- Marking a tracked modification and an untracked file, then `u`: no error strip, the
  notification counts only the file that was unstaged, the untracked file is untouched.
  Measured: `README.md` went from `M ` to ` M`, `error` stayed `null`.
- Marking both rows of an `MM` file and pressing `u`: the green dot disappears, the
  working-tree row stays.
- With four files marked, the stage tooltip reads `Stage 4 files (s)` and the button is
  lit; with one file marked, it reads `Stage the selection (s)` and is dim.
- Confirmed on a screenshot of a rendered panel.
