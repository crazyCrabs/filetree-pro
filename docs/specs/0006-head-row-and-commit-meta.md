# 0006 — HEAD stands out, and a commit says who and why

Two gaps found by comparing against `herdr-git-graph` after spec 0001.

## 1. Nothing marks the commit you are on

`logRow()` colours the checked-out branch's **pill**, and nothing else. In a list of 300
commits the row for HEAD is indistinguishable from its neighbours except by reading a
small pill, and when the pill is folded away with the History fold, or when the row is
scrolled past, "where am I" has no answer.

`herdr-git-graph` gives HEAD a ring instead of a filled dot and tints its row. The ring is
already implicit here — `laneGraph()` draws a ring for merge commits — so the change is a
background tint plus a semibold subject, which is what survives the row being narrow.

### The change

In `logRow()`:

- A commit with `refs` containing a `head` branch gets `bg(alpha(lane, 0.10))`, where
  `lane` is its own lane colour, so the tint matches the line it sits on.
- Its subject becomes `font_medium()` **whether or not it is selected** — currently only
  the selected row is medium, which makes selection and "you are here" the same signal.
- The tint loses to selection: `selected` still wins, because the cursor is what the keys
  act on.

No new field: `refPills()` already computes `head` from `%D`, and `logRow` already
computes `pills`. The check is `pills.some((p) => p.head)`.

**Detached HEAD** counts as being on a commit: `parseRefs()` emits `{ kind: "detached" }`
for a bare `HEAD`, so the row is tinted the same way. Its pill already reads `HEAD`.

## 2. A commit's detail is a file list and nothing else

Picking a commit calls `showCommit()`, which reads `--name-status` and `--numstat` and
shows the files. The message body, the author, the date and the parents are read by
nobody. So the panel can say *what* changed and not *who* changed it or *why*.

`herdr-git-graph` shows message, hash, parents, author, email, date and committer above
the files. That is one more `git show -s` call, on data this view already has the commit
for.

### The change

`showCommit()` gains a second read, in the same `Promise.all` as the two it already
makes:

```
git show -s --format=%an%x1f%ae%x1f%at%x1f%P%x1f%B <sha>
```

- `%an` author name, `%ae` email, `%at` author timestamp, `%P` full parent shas, `%B`
  the raw subject **and body**.
- Stored as `chg.commit.meta = { author, email, time, parents, message }`.
- A `-s` read is one object lookup; the two existing reads are the expensive ones, so
  this is free beside them.

Rendering: a header block above the file rows, inside the History fold, before the
`cf:` rows.

- Line 1: the full subject, `font_medium`, wrapping to **two lines at most**
  (`line_clamp(2)`) — a 372px panel cannot show a long subject and a file list.
- Line 2: `author · <age>` in `t.muted`, truncating. The age is the same `ago()` the row
  uses, so no new formatter.
- The body, if any: `t.muted`, 11px, **clamped to 6 lines** with a `… more` marker when
  it was cut. A commit body can be a paragraph or a changelog; the fold is not the place
  for either in full.
- `parents` are **not** drawn as a line of their own. The lane graph above already says
  where they are, and a row of 40-character shas in a 372px panel says nothing.

The block is one row in the list — `{ key: "cm:meta", meta: true }` — so it scrolls with
the files and the virtual list stays one surface. It carries no cursor and no mark, like
a section header.

**The file count moves into this block** (`3 files · +12 −4`), because it reads better
next to the author than as a separate row, and the fold's own `count` already carries the
number.

## What stays

- `logRow()`'s structure, the lane drawing, the pills.
- `showCommit()`'s two existing reads and its `chg.commit.files` shape.
- `showCommitDiff()`, the diff panel, the fold.

## What this does not do

- **No checkout, no right-click, no fetch.** Unchanged from spec 0001's decision.
- **No author or hash column.** The panel is 372px; the subject needs the width. Author
  is in the detail block instead.
- **No committer line.** It differs from the author only after a rebase or an applied
  patch; the author is what "who wrote this" means.
- **No full message expansion.** Six clamped lines and a marker; `git show` in a terminal
  is one keystroke away.

## Verified by

- The checked-out commit's row is tinted in its lane colour with a medium subject, and it
  is still tinted while another row is selected (the selection wins visually, the tint
  returns when the selection moves).
- On a detached HEAD the row is tinted too.
- Picking a commit shows subject, `author · age`, the body clamped to 6 lines, and
  `n files · +A −D` above the file list.
- A commit with no body shows no body block; a one-line message shows one line.
- The block scrolls with the file rows and is not selectable.
- Numbers quoted in comments are measured on a rendered panel.
