# 0063 — Open Diff: a changed file's diff, without leaving the tree

Upstream's menu offers **Open Diff** on a changed file, which opens `git-diff` in a pane
beside the editor. This panel already has a two-column diff, but it lives in the Changes view:
to see what a file changed, the person leaves the tree, finds the file in a second list, and
presses it.

This spec adds the one-step version. It does **not** add a second diff — it reuses the one
this panel already draws.

## Where the diff opens

**The Changes view, scoped to that file.** Not a pane, not an overlay:

- The panel already has the diff (`showDiff`), the two-column pairing, the character
  highlights and the ruler. A second renderer would be a second thing to keep right.
- A pane would need a `git-diff` mod, which may not be installed — and the row would then be
  conditional on a probe, the way `Open Diff` is upstream.
- The Changes view is one press away (`2`, or the tab), and it is already where a diff is
  read.

So **Open Diff** means: switch to Changes, open the working-tree fold, select that file, and
draw its diff. The person lands where they would have gone, minus the searching.

## Finding the row

`showDiff(row, cx)` takes a Changes row, not a tree row — it reads `row.section` (`staged` vs
unstaged), `row.key` and `row.xy`. A tree row has none of those. So the row is looked up in
`changeRows(this.git)`, which is the same function the Changes view builds its list from:

```js
openDiff(rel, cx) {
  // A file with no change has no diff to show. The row is offered only when one exists, but
  // a refresh can land between the menu opening and the click.
  const rows = changeRows(this.git).filter((r) => r.rel === rel);
  if (!rows.length) return notify({ title: "No changes to show", body: rel, ... });
  // Staged and unstaged are two rows for one path ("MM"). The working tree is the one a
  // person is asking about, so an unstaged row wins.
  const row = rows.find((r) => r.section !== "staged") ?? rows[0];
  this.setView("changes", cx);
  this.folded = { ...this.folded, work: false };
  this.chg = { ...this.chg, commit: null };
  this.cursor = row.key;
  this.scrollTo = row.rel;
  this.showDiff(row, cx);
}
```

## When the row is offered

Only when the file **has** a change, and only in the Files view. The menu already knows the
git status — `row()` reads `this.marksFor(rel)` for the badge — so the condition costs nothing:

- **A modified, added, deleted or untracked file** gets the row.
- **A folder, an unchanged file, a commit row, a folder inside an ignored tree** does not.
- **Another machine** does not: the diff is a `git` process on the panel's own machine, and a
  remote folder's `git diff` is a different call this panel does not make. This is the same
  refusal `showDiff` would hit, said before the click instead of after.

## What stays

- **The Changes view.** Nothing about it changes; this only navigates into it.
- **`showDiff`.** It is called exactly as the view calls it, so the diff is the same diff.
- **The tree.** Its selection is left alone, so coming back to Files finds the file still
  selected.

## What this deliberately does not do

- **No `git-diff` mod dependency.** Upstream's row is conditional on that mod being installed;
  this one is not, because the diff is this panel's own.
- **No diff in a pane.** The panel is a panel; a third column would be a third thing to size.
- **No staged/unstaged choice.** `MM` files show the working-tree side, which is what the
  question "what did I change" means. The Changes view still shows both, one press away.

## Verified by

- `scripts/test-diff.cjs` against the real `changeRows` and the row-picking rule: a modified
  file picks the unstaged row; an `MM` file picks the unstaged one, not the staged; a clean
  file has no row; a folder is not offered.
- On the running panel: edit a file, right-click it in the tree, **Open Diff** — the Changes
  view opens with that file selected and its diff drawn.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
