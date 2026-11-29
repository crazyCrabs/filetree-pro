# 0016 — The working tree is a file tree, and it comes first

Reported after 0015: the working tree "feels bad" next to Git Graph, and History sits
above it when the changes are what you came for.

Two changes, one of them a redesign:

1. **The working tree's files are a flat list in path order.** `docs/specs/a.md` and
   `docs/b.md` are split by a file in `docs/` that sorts between them, so a folder's
   files are not adjacent. Every row repeats the full directory (`docs/specs/` on three
   rows in a row) and the **file name is pushed right and truncated** — on a 620px panel
   `docs/specs/0014-each-pane-scrolls-sideways.md` cuts the name you are scanning for.
2. **History comes first.** It is the biggest thing in the panel and the least often
   wanted: you open Changes to commit, and the history is what you scroll past to reach
   the commit box. Git Graph draws the working tree as a row on top of HEAD, at the top.

## 1. A file tree, like Git Graph's default File View

Git Graph's commit details offers `File Tree` (the default) and `File List`, and the tree
has `compactFolders` on by default: a chain of folders with one child each collapses into
a single row (`docs/specs`). That is the shape this takes.

The rows are built from the same `changeRows()` output, regrouped:

- Group by `dirOf(rel)`. A folder becomes a row of its own, with the count of files under
  it and its own `+A −D` sum, and its children indent under it.
- **Compact chains.** A folder whose only child is another folder is merged with it:
  `docs` → `docs/specs` when `docs` holds nothing else. This is what keeps a deep
  repository readable in a 620px panel.
- A folder row folds and unfolds by click, `Enter` or `Space`, the way the Files view's
  folders do. Folded, its `+A −D` is still the whole subtree's.
- Ordering: folders before files, then `collator` on the name — the same rule the Files
  view uses, so the two views sort alike.

**The file name comes first, the directory is gone.** In a tree the directory is already
the row above, so repeating it on the file row is what forced the name off the right edge.
A file row is `<letter> <icon> <name>`; the name truncates only when the name itself is
too long, which is the case that should truncate.

**A file keeps the folder's arrow slot.** A folder row is `chevron 10 + gap 5 + icon`; a
file row has no arrow, so without a placeholder its icon sat 15px left of the folder icon
beside it — at every depth, not just the root. A file therefore draws an empty 10px slot
where the arrow would be, which is what puts a root file's icon on the same vertical line
as a root folder's. Folder and file icons are both 14px for the same reason: 13 against 14
left the two baselines a pixel apart.

The staged dot goes *inside* that slot. Outside it, marking a file shifted its icon, so the
two rows of an `MM` pair no longer lined up with each other.

### `section` stays, the headers go

A file can be both staged and changed (`MM`), and the two halves are different diffs:
`showDiff()` diffs the index for one and the working tree for the other, and `gitAct()`
addresses the index or the tree depending on it. So `section` stays on every row and
`key` keeps its `section:path` form.

What goes is the **section headers**. `Staged` and `Changes` each cost a 24px row with a
dot, a name and a count, to say what the status letter already says: `M ` is staged, ` M`
is changed, `MM` is both. With the headers gone a file that is in both sections appears
twice under the same folder — once as `M `, once as ` M` — which reads as two different
changes because they are.

Two things replace the headers, because two identical `M` rows are otherwise the same row
twice:

- **The letter's colour** is the side: green in the index, yellow not, red a delete or a
  conflict — the tones the header dots used.
- **A green dot before the name** on the index side. Colour alone at 11px is too faint to
  compare two rows; a dot is read on its own. (A left border was tried first and the row's
  rounding clipped it into a bracket.)

The panel's summary bar already carries the totals (`n modified · n new`, the `+A −D`),
so nothing is lost but the repetition.

## 2. Working tree first

`changeRowsFiltered()` emits `fold:work` before `fold:history`. Everything else follows:
the scroll-to-end "load more" check and the `l` key are about the history fold and do not
care about its position.

`fold:work` opens by default (it already did); History stays as it is.

## What stays

- `fold:work` / `fold:history`, folding by click / `Enter` / `Space`.
- `key = section:path`, `marks`, the cursor, stage/unstage/discard, the diff, the commit
  box.
- The git right-click menu, which reads `row.section` to decide Stage vs Unstage.
- The Files view, untouched.

## What this does not do

- **No "File List" toggle.** Git Graph has both views and a per-repository override; one
  shape is enough here until someone asks for the other.
- **No per-folder folding memory across reloads.** `folded` is per session (ADR 0009's
  reasoning about `localStorage` being one store per mod applies again).
- **No rename detection.** `git status` reports a rename as delete + add unless
  `--find-renames` is asked for, and this read does not ask.

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- A working tree with files in `docs/specs/`, `mods/filetree-pro/` and the root shows
  folder rows with counts, files indented under them, folders before files.
- A folder holding only another folder reads as one row (`docs/specs`).
- Clicking a folder row folds it; the count and `+A −D` stay the whole subtree's.
- An `MM` file appears twice — `M ` under Staged, ` M` under Changes — and each shows its
  own diff. The staged row is the one with the green dot before the name.
- No `Staged` / `Changes` header rows.
- A root file's icon and a root folder's icon sit on the same vertical line; a file inside
  a folder is indented one level with the folder's children.
- The staged dot does not shift the icon of the row it is on.
- History is below the working tree.
- Confirmed on a screenshot of a rendered panel.
