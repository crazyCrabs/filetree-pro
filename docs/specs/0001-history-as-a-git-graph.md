# 0001 — Make the History fold an actual git graph

## Why

The History fold reads `git log ... -n 200` with no scope flags, so it walks **HEAD
only**. An unmerged branch is invisible, a tag is invisible, and a commit that is not
reachable from the current branch does not exist as far as the panel is concerned. That
is a commit list, not a git graph. Compared against `herdr-git-graph`, four things are
missing and they are the four that make a graph readable:

1. commits from all branches, with their refs
2. the labels that say *which* branch a row belongs to
3. more than 200 commits, loaded as the list is scrolled
4. a row for the uncommitted changes, hanging off HEAD

## What changes

### 1. Scope: read every branch, tag and remote

`readLog()` currently runs:

```
git log --pretty=%h%x1f%p%x1f%an%x1f%ar%x1f%s -n 200
```

It becomes:

```
git log -z --date-order --decorate=full
        --branches --tags [--remotes] --ignore-missing HEAD
        --pretty=%h%x1f%p%x1f%an%x1f%ar%x1f%s%x1f%D
        -n <limit + 1>
```

- `--branches --tags` are always on: a branch you have not merged is exactly what a
  graph is for. `--remotes` is a toggle, because a busy remote can double the list.
- `--ignore-missing` keeps a repository with no commits an empty log rather than an
  error.
- `--date-order` for parity with `herdr-git-graph`. The lane graph requires children
  before parents; both the default order and `--date-order` guarantee that, and
  `--date-order` is the one that is stable across git versions.
- `-n <limit + 1>`: the extra commit is how `hasMore` is known without a second call.
- `%D` is appended as a sixth field. It is NUL-free and comma-space separated, so it
  survives the `\x1f` framing.
- **Not** `--all`: it also walks private refs of other tools (`refs/t3/checkpoints/*`),
  which show up as unlabelled orphan commits.

`-z` is **not** added: it would replace the newline record separator that the current
`split("\n")` relies on, and `%D` never contains a newline. Keep line framing.

### 2. Labels on each row

`%D` parses into `commit.refs`, an array of `{ kind, name, head }`:

| Input | kind | name |
|---|---|---|
| `HEAD -> refs/heads/main` | `branch` | `main`, `head: true` |
| `refs/heads/fix` | `branch` | `fix` |
| `refs/tags/v1` | `tag` | `v1` |
| `refs/remotes/origin/main` | `remote` | `origin/main` |
| `HEAD` alone (detached) | `detached` | `HEAD` |

Rendering rules:

- Each ref is a pill: 18px tall, 1px border, rounded 5, monospace 11px, `max_w` 120 and
  truncating.
- The checked-out branch is filled with the lane colour and its text in the background
  colour, so the current branch reads first.
- Tags take `t.ansi3`; branches and remotes take the lane colour.
- A remote whose name ends with a local branch's name is **not** drawn as its own pill:
  it rides on the local branch's pill as a second segment, the way Git Graph shows
  `main origin/main`. Its text drops the remote name (`origin/main` → `main`).
- Pills are drawn **before** the subject, inside the same flex row, and the subject
  truncates. The row never wraps.

**Labels are not clickable in this pass.** That is why there is no `LABEL` character
width table and no `hitLabel`: pills are sized by flex and the virtual list's
`on_item_click` keeps reporting the whole row. Clicking a row still opens the commit.

**No new assets.** The mod ships `git-branch`, `git-compare`, `chevron-*`, `clock`,
`file`, `folder`, `search`. There is no `tag`, `check` or `cloud` icon, and adding SVGs
for three pills is not worth it: labels are text with a border, and only the branch pill
carries the existing `git-branch` glyph.

### 3. Paging

- `LOG_PAGE = 300`. `this.logLimit` starts at `LOG_PAGE` and resets to it whenever
  `this.root` changes.
- `readLog()` reads `logLimit + 1` and sets `hasMore = commits.length > logLimit`,
  trimming to `logLimit`.
- When `hasMore`, `changeRowsFiltered()` appends one row
  `{ key: "log:more", more: true, e: { name: "", dir: false } }` after the history
  commits, inside the history fold.
- `press()` treats `more` like a fold: it is a control, not a selection. Pressing it
  calls `loadMore()`.
- Scrolling to the end loads the next page without a click, the way `herdr-git-graph`
  does: in the list's render callback, if `range.end > log.length && hasMore && !loading`
  and the limit has not already been asked for, spawn `loadMore()`. `moreAsked` guards
  against asking twice for the same limit.
- The row reads `Load 300 more commits`, or `Loading more commits…` while in flight.

### 4. The uncommitted row

When the working tree is not clean, a pseudo-commit is prepended to the log:

```js
{ sha: "*", parents: [headShort], uncommitted: true, dashed: true,
  subject: `Uncommitted changes (${n})`, author: "", when: "" }
```

- `n` is the working tree's file count, which `readChanges()` already computes.
- `buildGraph()` needs no change: one parent on the same lane is the ordinary case. It
  gains one field of passthrough — a row whose commit is `dashed` renders **its own
  leaving edge** as a dashed line.
- Dashes are drawn as a column of 1.5px divs with gaps (a 3px dash, 3px gap), because a
  `div` has no dash style and `paint_path` is illegal inside a virtual list (RECIPE).
  Lanes passing *through* the row stay solid.
- Its node is a hollow ring in `t.dim`.
- **Pressing it unfolds and focuses the Working tree fold** rather than opening a second
  copy of the changed files. `herdr-git-graph` lists the files inside its details pane,
  but that panel has no working-tree fold; this one does, and two lists of the same files
  would be two places to look. Concretely: `this.folded.work = false`, close any open
  commit (`chg.commit = null`), move the cursor to the first file row, and scroll to it.
  If the working tree is already unfolded and the cursor is already on a file, the press
  does nothing — it is not a toggle.

### 5. Scope controls: two buttons in the filter box

The filter box now holds the view's tools (spec 0005), so two more buttons go there
rather than into a second row:

- **`All`** — a 20px text button, toggles All branches / Current branch. Off is the
  default and reads dim; on reads `t.foreground` with `t.raised` behind it, the same
  treatment as the tree's `Σ` / `◉` toggles.
- **`Rmt`** — toggles remotes. Only meaningful with `All` on, so it is disabled (dim, no
  hover) while `All` is off, and turning `All` off turns remotes off with it.

Both sit after the existing tools, on the far side of the divider, so the box reads
`[ 🔍 field | + − ↺ ⟳ | All Rmt ]`. They are `flex_none` at their natural text width, so
on a narrow panel the `Input` gives way — the same rule as spec 0005.

The History fold header still appends `all` / `all +remotes` in `t.dim` when either is
on: a button's own on-state is easy to miss at 20px, and the header is where the
consequence is read.

`a` and `Shift+A` remain as shortcuts for the same two toggles — plain `a` is unbound in
this view (`Ctrl+A` stays select-all), and the footer's hints gain `a all`.

Both flags live in `this.logScope = { all: false, remotes: false }` and are persisted
through `savePrefs()`, because a person who wants all branches wants them next launch.

Default is `{ all: false, remotes: false }` — the current behaviour, so nothing changes
until asked.

### 6. Visual parity, cheap

- A merge commit's subject is `t.dim` rather than `t.foreground`, so merges recede.
- The checked-out commit's row gets a faint lane-coloured background and a semibold
  subject, so "where am I" is answerable at a glance.
- The uncommitted row's subject is `t.muted`.

## What stays

- `buildGraph()`'s lane algorithm. It already handles multi-parent merges and was
  verified against `git log --graph` on three repositories.
- `laneGraph()`'s div-based drawing, `LANE_W` / `NODE_R` / `LANE_TONES`.
- The fold structure from ADR 0009: `fold:history` / `fold:work`, `this.folded`, the
  drag and its `CHROME_H = 200`.
- `showCommit()` / `showCommitDiff()`: a commit's files and diff.
- `readChanges()`: the working tree read is unchanged; the uncommitted row only reads
  its file count.

## What this deliberately does not do

- **No right-click menu, no checkout, no branch operations.** Those need the menu,
  dialog and execute scaffolding that is 600 of `herdr-git-graph`'s 1,943 lines. The
  panel is a viewer; commits happen in a terminal.
- **No column resizing, no author/hash columns.** The panel is 372px; two more columns
  would leave the subject nothing.
- **No Manygit / multi-repo.** One panel, one folder.
- **No clickable labels.** Recorded above; a later pass could add the width table.
- **No `--all`.** Private refs of other tools pollute the graph.

## Verification

The repo has no test suite, so verification is by observation plus one cross-check
against git itself.

1. `node --check mods/filetree-pro/main.js`.
2. `pwsh -File scripts/install.ps1` → `check passed`.
3. Repo copy and the installed copy byte-identical; no `TEMP-TEST` left.
4. Build a throwaway repository with the shape that matters, borrowing the recipe from
   `herdr-git-graph/tests/graph.test.mjs`: `main` with a merged `feature`, an **open**
   `fix` branch, a tag `v1`, and a bare remote with `main` and `fix` pushed.
   - History lists `fix`'s commits, which the old read could not see.
   - The `fix` row carries a `fix` pill; the merge row carries `main`, `origin/main`
     and `v1`.
   - The lane count matches `git log --graph --oneline --all` for that repo.
5. Leave the working tree dirty: the `Uncommitted changes (n)` row is on top, its line
   to HEAD is dashed, and pressing it shows the changed files.
6. With 300+ commits, scrolling to the end loads the next page; the `Load 300 more`
   row appears and works when clicked.
7. `a` flips the header between `History <n>` and `History <n> all`; `Shift+A` adds
   `+remotes`; the state survives a restart.
8. Every number quoted in a comment is measured, not estimated.

## Order

1. Scope flags + `%D` + `parseRefs` + labels. (The visible change.)
2. Paging.
3. Uncommitted row.
4. Visual parity + scope keys + prefs.

Step 1 alone is worth shipping; each step leaves the panel working.
