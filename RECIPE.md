# filetree-pro

An IDE-style file tree for Herdr side panels, forked from cybertron288/herdr-mods' filetree
(MIT). It follows the focused terminal's folder and shows git colours and line counts.
Unlike upstream it edits files in place, creates and renames them, cuts and copies to the
system clipboard, and deletes to the Recycle Bin. A Changes view stages, unstages,
discards and commits, with a two-column diff that highlights changed characters like VS
Code, and History draws the log as a Git Graph lane graph.

![filetree-pro](preview.png)

## What you see

Everything upstream draws, unchanged: header with the folder name and the **Tree** /
**Changes** tabs, a filter box with tool buttons, a 26px-row virtual list with Material
Icon Theme icons and git colours, and a footer with the selected path and Claude's last
git action.

The branch summary — branch name, `↑↓`, a modified/new/deleted bar and its legend —
draws in **Changes only**. In the tree it was 60px above a list whose job is opening
files, and the rows already carry their own git colour. Upstream's **Recent** tab is
gone: it needed the optional Claude hook to show anything, and Changes already answers
"what changed here".

Two additions:

1. **A `+` tool button** in the filter row, first of the Tree tools, 20px square,
   `t.dim`, hover `t.hover`. Tooltip: "New file (n) · Shift+n for a folder".
2. **A file-open header.** When a file is open the header shows, left to right: a
   back chevron, the file's 14px icon, the path, then —
   - **`+`** to make a file beside this one (same as `n`), so the tree's own
     creation entry point is not lost while the editor has the panel;
   - **`Source`** (a text button) only while a Markdown file is rendered;
   - **`Save`** (text, `t.foreground` when there are unsaved changes, `t.dim`
     otherwise);
   - **`read-only`** in 11px `t.dim` when the file can't be saved;
   - **`✎`** to take or leave the keyboard;
   - **`↺`** to reload from disk;
   - **`↗`** (open in default app, local only), **`⧉`** (copy path), **`@`** (send to
     agent).

## How it behaves

**Editing.** A preview is created with `EditorState.new({ readonly: false })` unless
the read was truncated or the folder is remote. The editor only types once it has the
keyboard: `e` or `✎` focuses it, `Esc` blurs it. Until then the tree's own keys still
work, which is why `e`/`r`/`Esc` are handled in the tree's key handler and only
`Ctrl+S` is handled in both places.

**Saving.** `writeTextFile(abs, text, expected)` with `expected` being the exact text
the file was read as. A file changed on disk by something else is refused with a
toast, not overwritten. The header's `↺` reloads and the person retries; there is no
"save anyway".

**Markdown.** Rendered by default. `Source` (or `e`) reopens it as text in the
editor, so it can be edited like any other file.

**New file / new folder.** `n`, `Shift+n`, the `+` button, or the right-click menu's
"New file here" / "New folder here" opens a dialog copy of this mod
(`openOverlay({ mod: "filetree-pro", kind: "dialog", props: { dialog } })`, 380×200).
The name is typed once; `/` nests, so `src/lib/x.ts` creates both folders and the
file. A folder selected in the tree is the target; a file (or nothing) targets that
file's folder. **With a file open in the editor** the target is that file's folder,
and `n` / `Shift+n` / the header's `+` all reach the same `newThing()`, so the entry
point survives the editor taking the whole panel. `newThing()` refuses while the open
file is dirty, because creating replaces it. A new file opens in the editor
immediately. An existing name is refused before the write — `"new.ts" is already
there` — and nothing is emptied.

**After creating.** The dialog copy writes `filetree-pro.created`
(`{root, rel, kind, n}`) with `setShared`; the panel sees a new `n`, reveals the path
in the Tree tab and opens a new file. `revealCreated()` closes an open preview first,
so the tree has the panel again.

**Selecting several.** `this.marks` is a `Set` of rels; `this.cursor` stays the
anchor row and `this.anchor` is where a Shift range starts. `targets()` returns the
marks, or `[cursor]` when the set is empty, so one delete path serves both. The
modifiers come from the list **wrapper's** `on_mouse_down`, not from
`on_item_click` (which reports only `(key, cx)`) — a press always precedes the click
on the same row, so `this.pressMods` is current by the time the click lands. The
wrapper matters: `on_mouse_down` on a `v_virtual_list` is not wired, and `check`
warns about it. `Ctrl`/`Cmd` toggles one row, `Shift` ranges from the anchor, a plain
click clears the set; `Ctrl+A` takes every row and `Esc` clears. Marked rows get
`alpha(t.accent, 0.18)` so the set is visible when the cursor is elsewhere, and the
footer reads `N selected`.

**Deleting.** `d`, the right-click menu's "Delete…", or the header's `⌫` opens a
second dialog copy (`props().confirm`, 400×200, 420×260 for several) naming what
will go. `Esc` cancels, `Enter` deletes. `removePath()` does the work and is
**recoverable by default**:
`[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile` / `DeleteDirectory` with
`SendToRecycleBin` on Windows, `osascript` + Finder on macOS, plain `rm` on Linux.
A folder takes its subtree; a symlink is unlinked rather than followed. A path on
another machine has no trash to use, so it is `rm -rf` there and the dialog says it
is permanent.

**Several at once.** `deleteThing(items)` takes a list. A folder that contains
another item in the list is dropped first — deleting the parent takes the child, and
asking twice for one tree is noise. `remove()` loops `removePath` over the list and
does not stop on a failure: it collects what failed, deletes the rest, and leaves the
dialog open naming the ones that did not go. On success the copy writes
`filetree-pro.deleted` (`{root, rels, n}`); the panel calls `forget()`, which drops
each path (and a folder's subtree) from `entries` / `folders` / `sizes` / `marks`,
closes a preview of any of them, then refreshes so git counts follow.

**Gotcha.** `DeleteFile` with `$p` unset reports success and deletes nothing: the
.NET call throws inside PowerShell, and without `param($p)` plus
`$ErrorActionPreference='Stop'` the exit code stays 0. `removePath()` sets both.

**The Changes view.** A third view (`VIEWS`, tab `2`) with its own read, because the
tree's `readGit()` drops one of the two status letters: it folds `XY` into a single
strongest letter for the colour. `readChanges()` runs a second `git status
--porcelain=v1 -z --untracked-files=all` and keeps `git.xy` (`Map<rel, "XY">`), then
`changeRows(git)` groups it into **Conflicts** (`U`, `AA`, `DD`), **Staged** (X set) and
**Changes** (Y set). A file can be in two groups: `MM` diffs differently under each, so
it appears under both with its own letter — `letterOf(xy, side)` reads the right column.
The summary row above the list is the tree's own `summary()`, unchanged, so the branch
and totals follow for free.

**Row keys.** In the tree a row is its path. In the Changes view one path can be two
rows, so rows carry `key` (`section:path`, `h:section` for a header, `c:sha` for a
commit, `cf:path` for a file in one) and `keyOf(row)` is what the cursor, `marks` and
the virtual list's key function all use. `press()` and `move()` skip headers — a
header is a label, not something to stage. `targets()`/`targetRows()` map keys back to
rows, so `deleteSelected()` and the multi-select from ADR 0006 keep working.

**The diff.** `git diff [--cached] -- <path>` (or `git show <sha> -- <path>`), cut at
the first `@@`, `diffRows()` numbers each side and untabs, and a `v_virtual_list` of
fixed-height rows draws it — so 1,500 lines cost what 20 do. `diffPanel()` reads from
either `chg` (working tree) or `chg.commit` (history); both feed the same renderer.
Tint only, no syntax: see ADR 0007.

**Stage, unstage, discard.** `git add --` and `git restore --staged --`; both act on
every marked row and neither asks, because both are undoable. `git checkout HEAD --`
for a discard, with `git rm --cached --force` when the file has no HEAD version (an
added, never-committed file); an untracked file has no earlier version, so it goes to
the Recycle Bin instead. Discard opens the same confirm overlay as delete with
`props().confirm.discard = true`, which changes the wording and the action in
`remove()`. A discard writes `filetree-pro.discarded`; the panel re-reads on it.

**Commit.** `git diff --cached --name-only` decides: staged content commits as is,
nothing staged means `git add -A` first (the stock panel's rule). The message box is
an `InputState` whose Enter commits; `commitTyping` keeps the tree's letters out of it,
the same guard as `typing` for the filter box.

**History.** `git log --date-order --decorate=full --branches --tags [--remotes]
--pretty=%h%x1f%p%x1f%an%x1f%ar%x1f%s%x1f%D -n <limit + 1>`. `\x1f` so a subject with
spaces, `:` or tabs stays one field; `%D` is NUL-free and comma-space separated, so it
survives the same framing. `--decorate=full` gives `refs/heads/main` rather than `main`,
which is what tells the three kinds apart. `--all` is **not** used: it walks private
refs of other tools (`refs/t3/checkpoints/*`) and those appear as unlabelled orphans.
The extra commit past the limit is how `hasMore` is known without a second call.
The log is **a fold of the Changes
view, not a mode**: `changeRowsFiltered()` always emits a `fold:history` row and a
`fold:work` row, then the rows under each unless `this.folded` hides them. So the list
is never empty, folding is a filter on the array rather than a second render path, and
the working tree stays in sight while a commit is read. Picking a commit sets
`chg.commit` and the History fold's rows become that commit's files
(`show --name-status` + `--numstat` for the counts); the fold's own title becomes
`Commit <sha>` and is the way back. Both are read-only: `commitBar()` returns null and
the stage keys return early.

**The log loads with the tab.** `setView("changes")` and `refresh()` both call
`readLog()` when `chg.log` is null. Without the second one a panel restored onto the
Changes tab never loads it: `prefs.view` is already `"changes"`, so `setView` returns
early on its `view === this.view` guard.

**Folds and the diff's height.** `this.folded = { history, work }` drives both folds;
`l` folds the history, `Enter`/`Space` on a fold row toggles it, and a click on the row
does the same in `press()`. The Diff is not a fold — it is `this.diffH`, `0` meaning
automatic and a pixel count once dragged.

The automatic height is the room the list leaves: `panel - CHROME_H - rows * ROW`,
floored at `DIFF_DEFAULT` (320) and capped by `clampDiffH`. A three-commit history
therefore hands the diff the rest of the panel instead of splitting it in half, and a
long one keeps the diff at 320. `CHROME_H` is 200, **measured** on a rendered panel: at
932.7px tall the list's viewport was 340.7 and the diff 392.7, leaving 199.3 for the
header, the branch summary, the filter row, the commit box and the footer. Guessing it
at 150 — the value from a run where a bug had hidden the commit box — cost two rows and
showed as a list cut off mid-row.

**The drag lives on the root, not the bar.** `on_mouse_move` is delivered only while its
own element is hovered, so a handler on the 22px bar stops the instant the pointer
reaches the diff below it: the drag freezes mid-gesture and the release is lost. The
root's `on_mouse_move` / `on_mouse_up` call `moveDiffDrag` / `endDiffDrag`, with
`on_hover(false)` ending a drag whose pointer left the panel.

**The drag starts from the height on screen.** `diffArea` gives its element an id and
records `this.diffActual` from `on_size_change`; a press takes `from: this.diffActual`,
not a recomputed number. Recomputing made the diff jump on the first pixel of every
drag. `moveDiffDrag` also ends the drag when `e.pressed_button` is undefined, because a
release outside the window never arrives as `on_mouse_up`.

`e.position` is in window px while `h()` takes layout px, so the delta is divided by
`settings().zoom`, and so is the height recorded from `on_size_change`.

**A new file starts at the top.** The diff list has its own `VirtualListScrollHandle`
(`this.diffScroll`); `showDiff` and `showCommitDiff` call `scroll_to_item(0, "top")`
before reading. Without it the list keeps the last file's offset, so a short file opened
after a long one shows its end.

**Horizontal scrolling needs an explicit width, not `w_full()` + `min_w()`.** The wrapper
around the list must be `w(<need>)`, where `need` is the longest line's estimated width.
`w_full().min_w(need)` looks equivalent and is not: `w_full()` resolves first, so the box
is the viewport's width and `min_w` never makes it wider. Worse, `v_virtual_list` takes
its width from its content and reports that back as the viewport, so the scroll area saw
`content == viewport` (measured 814 against 814) and had nothing to scroll. With an
explicit width the same panel measures `content 814 / viewport 444`.

Measure the **scroll area's** handle (`this.diffX`, a `ScrollHandle`), not the list's
`VirtualListScrollHandle`: the list reports its own size, which is not what the bar
measures, and it reads as "no overflow" even when the bar is fine.

**Listing a folder is native, sizes are not.** `listDir()` starts with
`readdir(path, { withFileTypes: true })` from `fs/promises`: 0-2 ms for names and "is a
directory", against 425 ms for a PowerShell process of which 270 is the process starting.
That is the whole reason opening a folder felt like a second.

`Dirent` carries a name and nothing else — no size, no mtime, and Herdr exposes no `stat`
— so:

- **File sizes** need a process. `pumpFileSizes()` runs one per folder with visible file
  rows, not one per row, and writes onto the entries already in `this.entries`. Off the
  click path: the names are on screen first.
- **Folder sizes** are a recursive total, still `du` and still Unix-only.
- **The date column is gone.** It was the only consumer of `mtime`, and `mtime` was the
  only reason to ask for anything beyond a name.

`open()` loads the ancestor chain with `Promise.all`, not one `await` after another:
`a/b/c` was three process launches in sequence.

**`refresh(cx, dirs)` takes a scope.** `changed()` maps the watch's paths to their parent
folders and reloads only those; `null` means every open folder, which is what the
10-second tick asks for. The queued rerun keeps the scope — a narrowed pass must not
become a whole-tree reload because it had to wait.

**The watch reports long-form Windows paths.** `\\?\C:\...` shares no prefix with the root
as the panel holds it, so `relTo()` returned null for every changed path and the refresh
fell back to everything. It strips the `\\?\` prefix first. Verified with five cases
(plain, long-form, root itself, nested, outside the root).

**Ref pills.** `parseRefs()` turns `%D` into `{kind, name, head}`, and `refPills()`
orders them: the checked-out branch first, then branches, then tags, then remotes. A
remote whose name ends in a local branch's name is folded into that branch's pill as a
second segment (`main origin/main`), so a pushed branch is one pill and not two.
`refPill()` draws one: 16px tall, 1px border, monospace 10px, the current branch filled
with its lane colour. **Pills are not clickable** — no width table, no hit test; the
virtual list's `on_item_click` keeps reporting the whole row.

**The uncommitted row.** `changeRowsFiltered()` prepends `{ key: "c:*", dirty: true }`
with a pseudo-commit `{ sha: "*", uncommitted: true, parents: [head] }` when
`git.xy.size` is non-zero. Pressing it unfolds the Working tree fold and moves the cursor
to its first file, rather than listing the same files a second time: this panel already
has that fold, and `herdr-git-graph` does not. Its lane edge is **not** dashed —
`laneGraph()` draws solid lines only, and a dashed edge would need a second drawing pass
for one row; the `*` in place of a sha and the muted subject carry the meaning instead.

**Paging.** `LOG_PAGE` is 300. `readLog()` reads `limit + 1` and sets
`chg.hasMore = rows.length > limit`. When `hasMore`, `changeRowsFiltered()` appends a
`{ key: "log:more", more: true }` row inside the history fold; pressing it, or scrolling
to the end of the list, calls `loadMoreLog()`, which raises `logLimit` by one page and
re-reads. `moreAsked` is set **before** the read so a frame that keeps landing on the
last row asks once, not once per frame.

**The scope.** `logScope = { all, remotes }`, persisted in `prefs`. `all` adds
`--branches --tags`, `remotes` adds `--remotes`; turning `all` off turns `remotes` off
with it. Two buttons sit in the filter box (`scopeBtn`, a text toggle with a filled
on-state) and `a` / `Shift+A` do the same from the keyboard. The History fold's title
appends `all` / `all +remotes` — a 20px button's on-state is easy to miss, and the
header is where the consequence is read.

**A pill's two halves answer two questions.** The left half is the branch, the right half
is **where** that branch is — the remote's name, not the branch name again.
`pill.remote` holds `origin/master`, and the renderer must slice **before** the slash
(`slice(0, indexOf("/"))`). Slicing after it draws `master | master`, which reads as two
branches of the same name; that is exactly the bug reported from `D:\WORK\cute_pet`.
`refPills()` keeps only one remote per branch (`host.remote = r.name` is a single
assignment), and a second remote falls through to a pill of its own — deliberate, because
`origin | upstream` would eat a 372px row.

**The HEAD row.** `logRow()` tints the row HEAD sits on with `alpha(lane, 0.10)` — its own
lane colour, so the tint reads as part of the line. `here` is
`pills.some((p) => p.head) || refs.some((x) => x.kind === "detached")`: a detached HEAD is
still the commit you are on. The selection wins over the tint, because the cursor is what
the keys act on. The subject is medium on **both** the selected row and the HEAD row —
they answer different questions.

**A commit's header is a strip, not a list row.** `commitMeta()` draws it above the list
in `render()`. It cannot be a row: `v_virtual_list` places every row at one height, so a
three-line block inside the list **overlapped the file row under it** (seen on a
screenshot before the fix). Above the list it also stays in sight while the files scroll.
`showCommit()` reads it with `git show -s --format=%an%x1f%ae%x1f%ar%x1f%P%x1f%B` in the
same `Promise.all` as the two file reads. `%ar` is git's relative date, so no formatter
is needed. The body is capped by `max_h(66)` — four lines of 11px at 1.5 line height —
because the API has no line clamp.

**The graph's numbers are Git Graph's, read from its source.** Not estimated from a
screenshot — `mhutchie/vscode-git-graph` publishes them:

| | value | where |
|---|---|---|
| lane pitch | 16 | `src/config.ts`, `grid.x` |
| first lane offset | 16 | same line, `grid.offsetX` |
| row height | 24 | same line, `grid.y`; ours stays 26, a row is shared with the file rows |
| bend | 0.8 × the fall | `web/graph.ts` `Branch.draw`, `d = config.grid.y * 0.8` |
| node radius | 4 | `web/graph.ts`, `circle.setAttribute('r', '4')` |
| line width | 2 | `web/styles/main.css`, `path.line` |
| halo width | 4 | same file, `path.shadow` |
| colours | 12, `#0085d9` first | `src/config.ts` |

`laneX()` is `lane * LANE_W + LANE_W`, not `+ LANE_W / 2`: `offsetX: 16` is a **whole
lane's worth** of lead-in, which is why Git Graph's graph never touches the panel edge.

**A band belongs to the row below it** (spec 0083). A row may not paint under its own dot:
the next row's background is painted afterwards and covers it — and the selected row's is a
solid colour. So the 26px from the previous dot to this one is drawn by the **later** row,
overflowing upwards. That is what gives a bend a full row; drawn inside its own row it gets
13px, and 13px for a one-lane jump is a bent wire, not an S. `buildGraph` gives each row
`bands: [{from, to, colour}]`, `from` being the lane the segment comes from: the merge the
row above used to claim this lane, the lane arriving into this row's dot, or the lane itself
when it only passes.

**A curve's halo eats the lane it leaves.** The curve is tangent-vertical at its start, so
its first samples sit inside the 4px halo of the vertical it branches from; painting the
vertical first cut a **4.7px notch** right under the dot (measured), and that dot belongs to
the row above, so nothing here could cover it. The order that works: the vertical a curve
**branches from** lays down its halo before the curves and only its ink after them; every
other vertical is painted whole after the curves, so a crossing still cuts its gap into the
line passing over.

**Samples are spaced by arc length, not by `t`.** With the bend at 0.8 the curve moves
**2.4x** faster at its ends than in the middle, so even `t` steps leave a gap exactly where
the line has to look vertical. `curvePoints()` measures a 64-chord table and lays the
samples at equal distances along it.

**Fractional positions snap to the device pixel.** Measured on one theme: 2px bars at
`top(1)`, `top(1.25)` and `top(1.5)` render on the same device row, with the same hard edge;
only `rounded()` antialiases. A denser disc chain therefore cannot buy a finer staircase —
the shape is the only lever, and at 1x a diagonal is always a pixel staircase.
(`paint_path` is not reachable and the kit has no rotation, so an SVG-quality stroke is off
the table.)

**Every segment is painted twice** — a 4px background-coloured halo, then the 2px colour —
so two crossing lines show a gap in the lower one instead of blending. A curve's discs lay
**all** their halos down before any of their ink, or each disc's halo paints over the
previous disc's ink and the curve reads as a dotted line.

**`--remotes` is always on with `All`, and there is no `Rmt` button.** `--remotes` only adds
commits reachable *solely* from a remote-tracking ref. Measured on all three repositories
here — `cute_pet` 24→24, `agent_cli_settings` 16→16, `exam` 22→22 — the difference is
**zero** on a synced repo, so the button was a no-op that looked broken. It is additive
(`git log` lists a commit once however many refs reach it), so always passing it costs
nothing and reveals commits when a remote is ahead. `%D` decorates `origin/master` either
way, so the pills never needed the flag.

**The lane graph.** `buildGraph(commits)`` runs once per log read, not per frame: it
walks the commits newest-first and keeps `lanes`, an array where each slot holds the sha
that lane is waiting for. A commit takes the lane waiting for it, or the first free lane
for a tip; its first parent inherits that lane (the "main line"), and each other parent
claims or reuses a lane. Per row it records `{lane, edges, bands}` — where the node goes,
the edges leaving for the next row, and the 26px band that comes into it from the dot above
(see "A band belongs to the row below it").
`laneColor()` cycles a six-colour palette by lane index, so a lane keeps its colour down
the page and two neighbours never match. A commit with two parents draws as a ring
(`bg` = background, `border_1` = its lane colour) rather than a filled dot.

**A lane must be released when its commit arrives, on every slot.** `at()` is
`lanes.indexOf(sha)`, so it finds **one** lane. Two branches that converge on the same
parent leave that parent in two slots — `[d85612b, d85612b]` — and the second is never
cleared, so its line draws to the bottom of the list. On `agent_cli_settings` that was a
second vertical from the merge down to the last row, seven rows past where the branch
ended. The fix is the pass over `before`: every slot still waiting for `c.sha` that is not
the commit's own lane is released (`if (j !== lane) release(j, row)`). Trailing `null` slots
are not popped (upstream does); a stale index costs one slot and keeps the lane's colour,
since `laneColor()` cycles by index.

**Gotcha.** `paint_path` (the `PathBuilder` API) is **not legal inside a virtual list's
renderer**. That renderer is called twice per frame — once to measure a representative
row, once to place the visible ones — and a rejected `paint_path` drops every row with no
error at all: the list just stays blank while `rows.length` is correct. The graph is
therefore drawn with plain boxes: a 2px `div` per straight run, and a merge's curve as a
union of discs whose centre follows `t²(3-2t)` (see the next note). Re-tried `paint_path`
here in 0.1.18 and it still blanks the whole list — the note above is current, not
historical.

- **A stack of columns is a staircase, however many steps it has.** 24 vertical steps fixed
  the *breaks* between segments but not the shape: each box is 2px wide and the union's
  outline steps by up to a pixel per box, which at 3x reads as jagged blocks. What reads as
  a stroke is a **union of 2px discs** sampled along the path: `rounded()` is antialiased
  (the nodes prove it), and the envelope between samples dips `s²/(8r)` — 0.03px at 0.5px
  spacing with a 1px radius, under a device pixel. Denser sampling cannot fix the *steps*
  themselves (see "Fractional positions snap to the device pixel"), only the breaks.
- **Half a row is not enough for a bend.** The discs were right, the span was wrong: a
  `merge`/`arrive` inside its own row has 13px to cross one lane, and 13px makes a bent
  wire. Spec 0083 draws a full 26px band and the shape is Git Graph's own — see "A band
  belongs to the row below it".
- **A 1px-tall element is painted two times out of three.** A ladder of identical `5×1`
  white bars at `top(-13…12)`, one per integer row, inside a graph column came out **2 on,
  1 off, period 3**; `rounded(0.5)` changed nothing, and the same ladder at `5×2` lit every
  row. So 2px is the **coarsest vertical unit this renderer draws reliably**, and the
  subpixel rasteriser a stroke would want — one row per device pixel, the edge as alpha —
  cannot exist here. `alpha` itself is fine (a disc at `alpha(colour, 0.5)` blends to
  (80,18,63) on the panel background); it just has nowhere to go: at 2px rows the step is
  2px tall, which is *coarser* than the disc chain, where `rounded()` antialiases in both
  axes and the envelope moves a fraction of a pixel per sample. Measured and rejected in
  spec 0084; `ribbonRows()` in that spec is the ready next step if the host ever fixes 1px
  elements.

**Gotcha.** A lane graph is the one place the row's height matters to more than layout:
`logRow` must be `h(ROW)` with an `h(ROW)` graph column, not `h_full()`. A `h_full()`
column inside a flex row with no definite height collapses to zero, and the rows vanish
the same way the `paint_path` failure looks — blank list, correct `rows.length`.

**Gotcha.** `child(null)` is a render error, not a no-op: "child(value) expects an
element, a string, or an entity". `diffPanel()` and `commitBar()` both return null when
they have nothing to draw, so the call sites need `?? div().h(0).flex_none()`. The
symptom is nasty — the panel shows "This view could not be re-rendered" and keeps
drawing the last frame that worked, so a hot reload looks like it did nothing.

**Gotcha.** Hot reload is not reliable once a view has failed to render: the panel
freezes on its last good frame and file edits change nothing on screen. Restart the
window (`hc` keeps the terminals alive) rather than chasing a phantom bug in code you
already fixed.

## Built from

**Files.** `mods/filetree-pro/` — a fork of `filetree/mods/filetree` at upstream
`0.1.18` (commit `34e7c334`). Only `main.js` and `mod.json` differ from upstream;
every other file is upstream's byte for byte. `mods/file-icons/` (upstream, separate)
is the icon store: SVGs are read from `mods/file-icons/icons/<id>.svg`.

**mod.json.** `{ "place": "none", "overlay": { "width": 210, "height": 206 },
"title": "filetree-pro", "version": "0.1.0", "forked_from": {...} }`.
`place: "none"` means a layout block or `pane.split --mod filetree-pro` puts it
somewhere.

**The two names.** `NAME = "filetree"` is the prefix of the **shared** keys other
mods read (`filetree.view`, `filetree.preview`) and of `localStorage`'s `prefs` and
`history`; it stays `"filetree"` so those mods and the person's saved preferences
keep working. `MOD = "filetree-pro"` is this mod's folder, used for overlays and the
`config.json` path. Never swap them.

**One view, three roles.** `main.js` default-exports one `View`. `props().menu` renders
the right-click popup; `props().dialog` renders the New file / New folder dialog
(`initDialog` / `renderDialog`); neither means the tree itself.

**herdr imports:** `spaces`, `panes`, `agents`, `focused`, `exec`, `readTextFile`,
`writeTextFile`, `watchFolder`, `theme`, `settings`, `window`, `layout`, `home`,
`appHome`, `props`, `run`, `notify`, `openOverlay`, `closeOverlay`, `shared`,
`setShared`, `nextCommand`. Commands: `pane.focus`, `terminal.paste`,
`layout.toggle` (from the person's keys).

**gpui-kit / gpui-base:** `View, div, svg, image`; `v_flex, h_flex, Editor,
EditorState, InputState, Input, Scrollbar, v_virtual_list, VirtualListScrollHandle,
TextView`.

**Programs it runs:** `git` (read-only: `--no-optional-locks`,
`-c core.fsmonitor=false`, `-c diff.autoRefreshIndex=false`), `sh` / PowerShell for
listing and indexing, `find`, `du`, and `open` / `xdg-open` / `Invoke-Item`. New
here: `mkdir -p` on Unix, `[System.IO.Directory]::CreateDirectory` through PowerShell
on Windows.

**Files it reads outside its folder:** the project it shows,
`~/.local/state/herdr-filetree/activity.jsonl` (the optional Claude hook's log), and
its own `config.json`. No network.

## Watch out

- **`relTo` returns the path in the spelling it was given.** It folds Windows case for the
  comparison it makes, but `relTo("C:/proj", "C:/PROJ/A.TS")` answers `"A.TS"` — measured, not
  assumed. So anything matching a watch path against a stored `rel` has to fold too, and has to
  decide **whether** to fold from the root the same way `relTo` does: folding a POSIX path would
  merge `A.ts` with `a.ts`, which are two files there. `docsInBatch` does this; a naive
  `rels.has(d.rel)` does not, and the failure is silent — the file simply never updates.
- **A write in flight looks like a disk change.** `saveTab` writes asynchronously and the folder
  watch reports the panel's own write. `doc.saving` is set around the write and cleared in a
  `finally`; the document pass skips a document that has it. Do not replace the flag with a time
  window — the write's own duration is the thing to test, and a window either misses a slow write
  or hides a real change that arrived right after a fast one.
- **`rehydrate` must not skip a document merely because it has an error.** A file deleted while
  its tab was open has an error *and* an editor and text. Skipping it left `doc.code` pointing at
  a state the previous mount released — the crash spec 0040 exists to prevent. The skip is for
  "nothing was ever read".
- **`set_value` raises no `change` event, and the re-read must not reuse
  `afterProgrammaticEdit`.** That method writes a draft; a document that just took the disk's own
  content has nothing to draft. `takeDiskText` sets `text`, `base` and `dirty` itself and leaves
  the draft alone.
- **A run of closes is a state machine, not a loop.** The close guard is answered through
  `shared(NAME.answer)` on a **later frame**, so a `for` loop over the tabs would open every
  dialog at once. `beginClose` / `advanceClose` close every clean tab in one pass, then ask
  about one dirty tab per frame, re-entering from `takeAnswer`. `Cancel` drops the rest of the
  run — a sweep that kept going after a Cancel would close the files the person just refused.
- **A scroll container clips its own siblings.** `overflow_x_scroll` on the row that also
  held the `‹` `›` arrows scrolled the arrows away, so the only control that could reach a
  clipped tab was clipped itself. The strip is two rows: tabs scroll inside, arrows outside.
  Measured on the real panel: 8 tabs, content 718.67 px, viewport 344 px.
- **Opening a tab does not go through `activate()`.** `show()` assigns `this.active`
  directly, so anything `activate` does about the *strip* (revealing the new tab) has to be
  done in `show()` too. A new eighth tab opened off-screen until this was fixed.
- **`() => for (...)` is not an expression.** A probe that generates `go(n, () => <step>)`
  produces invalid JavaScript for a `for` statement, and the whole module fails to load with
  `unexpected token in expression: 'for'`. Wrap the body in a block: `() => { ... }`. The
  symptom is a panel that renders the *previous* version with no errors of its own.
- **`cx.timer.every(1000, …)` means a probe threshold above 1000 never comes due.** `tick`
  runs once a second, so `now - last > 1500` is false on every call. Use 900 or less.
- **A `\t` is about 2.4 columns wide and a mod cannot change that.** `EditorState.new` takes
  `tab_size` and `hard_tabs`, and both are honoured — for what `Tab` inserts and for where
  the indent guides sit. The *drawn width* of a tab character is Herdr's text renderer's,
  measured at about 2.4 columns on 0.1.18, so a tab-indented file's guides do not line up
  with eight. `file-editor` fixes this with a native patch to the app; a mod cannot. Pass the
  settings, and say so in the README rather than pretending the guides are right.
- **`soft_wrap` defaults to `false`.** A new `EditorState` scrolls long lines sideways unless
  told otherwise, and the default panel is 320px — so the omission is not neutral, it is a
  horizontal scrollbar on most real files. `set_soft_wrap()` changes it on a live state and
  keeps the text and the selection; rebuilding the editor to change it throws away the undo
  history for a display preference.
- **`EditorState.set_value()` raises no `change` event, and `replace()` does not reliably
  either.** Measured twice, in two different files: `set_value` left `dirty` false and wrote
  no draft, and `replace()` grew the text while the `change` handler counted zero calls. So
  a programmatic edit cannot rely on the event to update `dirty` or the draft —
  `afterProgrammaticEdit` does both explicitly, and it is called after every replace.
- **`EditorState` has no way to scroll a selection into view.** There is no `reveal`, and
  `ScrollHandle.scroll_to_item` only works on `overflow_*_scroll` elements and virtual
  lists, never on an `Editor`. A find bar can select a match; it cannot bring it on screen.
  What *does* work: `set_selected_range` moves the caret and the editor scrolls to show it.
  That is the whole "go to a place" mechanism a mod has, and spec 0047's change arrows use it.
- **A change line is not a ruler, and the ruler was dropped for a measured reason.** Spec 0041
  promised a right-side change strip (0045). Measuring `EditorState` showed it cannot be done
  honestly: no `scroll_offset()`, no `reveal`, and 8px of a 300px panel holds a few pixels of
  information on a long file. Spec 0047 replaced it with one line of text under the editor
  (`+2 −1 · 2 changes` plus two arrows), which needs no scroll position at all. If a later
  version of the host gains `reveal`, the ruler becomes worth revisiting; until then it is a
  map with no "you are here".
- **A `cx` from `render()` is dead after an `await`.** A `Context` "is valid only for the
  call that produced it". Passing one into a closure that a task later runs throws
  `cx is no longer valid: it was captured during an earlier call and used later` — and if
  that closure lives inside a `cx.spawn`, the rejection is swallowed and the work simply
  never happens, with no message anywhere. `open()` now hands its callback the task's own
  `cx`; use that. This is why a new file opened without focus for three rounds: the focus
  helper's first line was `cx.timer.after`, it threw, and nothing said so.
- **A save's continuation must take the task's `cx`, not the caller's.** The same trap one
  level deeper, and it reached a person: editing a file, pressing `Ctrl+W`, and choosing
  **Save** in the unsaved-changes dialog threw `cx is no longer valid` and left the tab open.
  `saveTab` wrote the file through `await writeTextFile(...)` and then called its `after`
  callback — but that callback had been built at the dialog's `render` frame as
  `() => this.advanceClose(cx)`, so the `cx` it closed over was dead. `after` now receives the
  task's own context (`after?.(cx)` inside the spawn) and both call sites take it:
  `(acx) => this.refresh(acx)` and `(acx) => this.advanceClose(acx)`. **The general rule:
  anything called after an `await` in a spawn takes the spawn's `cx` as an argument; never
  let a continuation close over the context that started the task.**
- **A probe must enter through the same door as the real flow.** The 0023 fixes were tested
  by probes that called `cx.spawn` themselves — so they held a valid `AsyncContext` and the
  same code passed in the probe and failed in use. Drive the real entry point
  (`shared(NAME.created)` here), not a convenient one.
- **`copy` on a directory exits 0 and writes a corrupt file.** Handed a folder, `cmd /c copy`
  does not fail — it writes one *file* containing the first file it found inside, plus a
  `\x1a`. Measured: exit 0, `is a directory: no`, content `b'world\n\x1a'`. So choosing
  `copy` over `xcopy` is not a cosmetic mistake, it replaces a folder with garbage and
  reports success. The choice must come from the filesystem, not from `rows()`: `rows()`
  only holds folders that are **open**, so a collapsed folder used to answer "not a folder".
- **`move` and `copy` disagree about collisions.** `move /y` onto an existing file replaces
  it; `move` of a *locked* file fails with exit 1. Neither ever says "already exists" — that
  message came from this mod's own name check, which ran against an empty listing when the
  target folder could not be read.
- **`relTo` must fold case on Windows and must not on POSIX.** A clipboard path in a
  different case is the same file on Windows and a different one on Linux. Deciding from
  the path (`/^[a-zA-Z]:[\\/]/`) rather than from `window().platform` keeps a remote POSIX
  folder correct while the panel runs on Windows. The returned relative path keeps the
  clipboard's spelling — the move needs the real name.
- **`fs/promises` has no `stat` here.** It is a whitelist (`exists, mkdir, readFile, readdir,
  rmdir, unlink, writeFile`) and importing a name that is not on it makes the whole module
  fail to load, which shows as "filetree-pro did not load". To learn whether a path is a
  folder, list its parent and read `dir` from the entry.
- **A `git` call costs ~20 ms in this runtime before `git` does anything.** Measured on a
  small repository: 25–36 ms run directly, 45–57 ms through the mod's `exec`. So the number
  of processes matters more than the work each one does — four reads in a row was the whole
  reason a refresh took 216–309 ms. Started together (`Promise.all`) the same four take
  74–81 ms: 2.3–4.3×. `readGit()` and `readChanges()` both do this now.
- **`rev-parse --show-toplevel --show-prefix --verify -q HEAD` is one call, and its exit
  code lies.** On a repository with no commit it exits **1** but still prints the toplevel,
  so a `code === 0` test reports "not a git repository" for a freshly `git init`'d folder.
  Test the first line of stdout instead; the third line is HEAD, present only when there is
  a commit. (A folder that is not a repository exits 128 with an empty first line.)
- **`git diff HEAD` cannot go in that `Promise.all`.** On a repository with no commit it
  fails with `fatal: bad revision 'HEAD'`, so it has to wait for the merged `rev-parse` to
  say HEAD exists. `git status` has no such dependency and is safe to start immediately.
- **`code.focus()` is silent when the Editor is not in the render tree yet, and it cannot
  work at all while the window has no focus owner.** Closing a dialog overlay leaves the
  window with *no* focused element — measured: `handle.is_focused()` stays false for seconds
  afterwards. `handle.focus()` restores the panel, and only then can the editor take the
  keyboard, **one frame later**: the two calls in the same tick did nothing. `focusEditorSoon`
  does exactly that. And **never set `editing = true` optimistically**: it gates `key()`, so
  a `true` the editor did not earn swallows every keystroke while nothing receives them.
- **`blur()` is the oracle for "does it really have focus".** It clears `editing` only if
  the editor had the keyboard; a `true` after `blur()` proves the flag was a lie.
- **Closing a mod copy cancels its pending calls.** A confirm dialog is a copy of the mod,
  so `closeOverlay()` *before* a `cx.spawn` cancels that very task — a multi-select delete
  then removes only the first entry, the one whose process had already launched. Close the
  overlay inside the spawn, after the loop.
- **The mod runtime's `fs/promises` is a whitelist, and it is gated.** `import * as fs`
  from `"fs/promises"` yields exactly `exists, mkdir, readFile, readdir, rmdir, unlink,
  writeFile` — no `rename`, `copyFile`, `cp`, `stat`. A named import of a missing function
  fails the **whole module** with `undefined export 'rename'`, which shows as "filetree-pro
  did not load" and nothing else. `import "fs"`, `"path"`, `"os"` and `"node:fs"` are
  refused outright ("this runtime's built-in modules are `gpui-kit`, `gpui`, `gpui-base`,
  `gpui-shell`, `gpui-fps`, `gpui-component`"). And even the whitelisted functions are
  checked against `capabilities.fs.read` / `.write` in `mod.json`, so a panel pointed at a
  folder the manifest did not name fails with "outside every granted read root". A panel
  follows whatever folder the space was opened on, which a manifest cannot know — so the
  fs module is unusable here. `readTextFile` / `writeTextFile` (the herdr API) have no such
  gate; file verbs go through `exec`.
- **`cmd` reads `/` as a switch.** `cmd /c move /y C:/a/b.txt C:/a/c.txt` fails with
  "the system cannot find the path" — it parses `C:` then treats `/a/b.txt` as flags.
  Every path handed to `cmd` must be backslashed (`winPath`). PowerShell does not care,
  which is why the delete path never hit this.
- **`execFile`-style arrays quote names correctly; one `/c` string does not.**
  `["/c","move","/y","a b.txt","中文 名.txt"]` works; `["/c", "move /y \"a b.txt\" ..."]`
  fails on both. Pass the arguments separately.
- **`setTimeout` does not exist in the shell.** Use `cx.timer.after(ms, cb)`; a `TEMP-TEST`
  block that reaches for `setTimeout` throws `not available in the shell` and takes the
  whole timer chain with it.
- **PowerShell costs 202–220 ms before it does anything.** Measured empty, warm. `cmd`
  starts in 15–22 ms. The Recycle Bin needs PowerShell (`Microsoft.VisualBasic`), so a
  delete is ~400 ms; a move or a copy does not, so it goes through `cmd`.
- **`New-Item` has no `-LiteralPath`.** Only `-Path`, which globs. On Windows the
  folder creation goes through `[System.IO.Directory]::CreateDirectory($p)` with the
  path as a literal; using `New-Item` fails on ordinary paths.
- **`writeTextFile(path, "", null)` misreports a duplicate.** It answers "the file
  changed outside Herdr", which is wrong for a new file, so `create()` checks
  `readTextFile(...) !== null` first and reports "already there".
- **`Ctrl+S` is bound per mod**, in `keys.json` under `mod:filetree-pro`, never
  globally: a global binding would eat it from every terminal.
- **`Ctrl+Tab`, `Ctrl+Shift+Tab`, `Ctrl+PageUp`, `Ctrl+PageDown` never reach a mod.** The
  shipped `keys.json` binds all four globally to `tab.next` / `tab.prev`, and the more
  specific section is the one that wins. A branch for them in `key()` is dead code that
  looks alive — written once, then found by checking `keys.json` rather than by testing.
  Step a list with on-screen buttons instead.
- **No chord with an arrow key reaches a mod while the editor has the keyboard.** Measured
  with a probe that logged every `KeyEvent` in `key()` and injected the chords through
  `SendInput`: `ctrl-/`, `ctrl-b` and `ctrl-i` all arrived with `editing: true`, while
  `alt-shift-down`, `ctrl-alt-down` and `ctrl-shift-down` produced **no `KeyEvent` at all**.
  The editor takes every modified arrow for its own cursor and selection movement. So "move
  this line up" cannot be keyed; `ctrl` + a letter is the only shape that gets through, and
  `ctrl-shift-d` (duplicate) is the one worth spending. This is the measurement the old
  RECIPE note said could not be made — it can, with `SendInput` plus a `TEMP-TEST` logger,
  and it is worth doing before choosing a key rather than after.
- **`EditorState.on("submit")` fires for a plain `Enter`.** Measured: a `submit` arrived with
  `{secondary: false, shift: false}`. That is the only sound trigger for continuing a
  Markdown list — a `change` handler cannot tell `Enter` from a pasted newline, and a command
  that fires on a paste corrupts the file.
- **A `TEMP-TEST` logger should write with `writeTextFile`, not `exec`.** An `exec` from
  `tick` produced no file and no error, twice. `writeTextFile(path, body, previousBody)`
  works — pass the last body as `expected`, and reset `expected` to `null` after a failure or
  the next write is refused as stale. A logger driven from `tick` also has to log
  **something every tick**: a flush that compares the buffer length to the last length it
  wrote will otherwise stop after the first line.
- **`on_size_change` on a plain `div()` does not fire.** Measuring a layout box that way
  looks right and silently does nothing: a probe logged the value for thirty ticks and it
  stayed 0 while the box was plainly on screen. The panel root's own `on_size_change`
  works. Anywhere else, derive the height from `this.height` and the chrome you already
  know, and write it back to a field so the drag and the layout agree.
- **A child `div` does not fill the height of an `h_flex` row, and `absolute` percentages do
  not place.** Four layouts were tried for the change ruler (spec 0052) and three of them drew
  **one** bar out of three:
  - `div().w(8)` beside an `Editor` in an `h_flex` — the box is as tall as the row's own
    sizing, not the editor's, and `h_full()` did not change that (measured ~160px where the
    text had ~400).
  - `absolute().top(0).bottom(0).right(0)` with `top("4.5%")` on the bars — the container
    got a box, and still one bar drew. A **pixel** `top(20)`/`top(100)` did land correctly, so
    the percentage is what fails to resolve, not the positioning.
  - `flex_grow(n)` on spacer and bar, and `h(0) + flex_grow(1)` cells — one bar each.
  What works is a **fixed-height column**: `div().h(200).flex().flex_col()` holding rows of
  `h(gap)` and `h(4)`, with the offsets computed in JS. No measurement, no percentage, no
  grow factor. If a strip must be a map, do the arithmetic yourself.
- **`on_size_change` never fires on a strip with an `id` either**, even one that looks stable
  (`ft-ruler`). The root's handler is the only one that runs; a probe on the strip logged
  nothing while the strip was plainly on screen. Do not build a layout that waits for it.
  The one exception is a **row you give `id` *and* a `self_stretch` box** — the image frame
  (spec 0060) does fire, but only after both, and only because the row it sits in is the
  panel's own `flex_1` area. Treat it as a last resort, not a pattern.
- **A child of an `h_flex` row does not fill the row's height.** `imagePane` is laid out in
  `textRow`, and its `flex_1().min_h(0)` bought a height of 24.67px — the padding — because a
  child's `flex_1` in a row means *width*. `self_stretch()` is what makes it fill. Without
  it `on_size_change` reports the wrong `vh` and a fitted image computes a scale near zero:
  the pane looks empty while the footer still says `229 KB`.
- **A picture that sizes itself can shake the panel.** Drawing at `w * scale` widened the row,
  the wider row reported a wider viewport, the wider viewport raised the scale, and the
  picture grew again — a feedback loop, visible as the image shaking. `min_w(0)` on the pane
  and the frame is the fix: the row takes its width from the panel and never from its
  content, so the loop has nothing to run on. Any element whose size is derived from a
  measured size needs this.
- **`this.width` is window px; a threshold chosen as logical px needs `/ zoom`.** The
  layout reports the panel scaled by the zoom, so `this.width >= 560` at zoom 1.54 splits
  at 363 logical px — two 181 px columns, which is what the number was picked to avoid.
  Divide before comparing.
- **`children()` takes an array, not one element.** Passing a single element throws
  `value is not iterable` at render, which the panel reports as "This view could not be
  re-rendered". `child()` is the one-element form.
- **`paint_path` is not reachable from a mod.** `gpui-kit.d.ts` declares it on GPUI's
  `Window`, but a mod's `render(cx)` receives a `Context`, and `herdr`'s `window()` answers
  the OS window's state (`platform`, `maximized`, …), not a GPUI window. Measured from inside
  a virtual list: `typeof window.paint_path === "undefined"`, 12 attempts, 0 painted, while
  `typeof PathBuilder === "object"` — the builder exists, the painter does not. So a curve
  has to be drawn from boxes, which is why `laneGraph` stacks 24 of them. `git-panel` calls
  `window.paint_path(...)` on the bare global, which in a mod is the `herdr` function; that
  line is not drawing on this host either.
- **A re-mount is a new `this`, not the same one re-initialised.** The host builds a new view
  and calls `init()` on it, so every field set by the previous mount is simply absent —
  `this.docs` is `undefined`, not `[]`. Measured by stamping `globalThis.__same = this` at the
  top of `init` and logging `SAME`/`NEW`: four mounts in one start, all `NEW`. Anything that
  must outlive a mount goes on `globalThis`; anything that must *not* (focus handles, scroll
  handles, input states) is rebuilt each time.
- **A re-mount also releases every `EditorState` the last mount made.** This is the part that
  is easy to miss, because the document objects themselves survive: carrying them across
  `globalThis` carries the *state* too, and the host frees it.
- **Do not test a carried state with `value()` to decide whether to rebuild it.** The host
  mounts the new view **before** it tears the old one down, so at `init` the old states still
  answer — measured, all three went dead between `init` and the first `render`, 3 ms later:

  ```
  REHYDRATE-IN #2  docs=[a.txt:alive, …]      ← liveness says yes, so it skipped
  RENDER #2        code=DEAD docs=[a.txt:DEAD, …]   ← 3 ms later, all dead
  ```

  The sound question is *who built this state*, not *is it alive*. Stamp each editor with the
  mount id that made it (`doc.editor = this.mountId`, the id counted on `globalThis`) and
  rebuild every document whose stamp is not this mount's, unconditionally. This cost a whole
  wrong fix: the liveness version passed a layout-switch probe and still failed on a hot
  reload (spec 0040).
- **Async work belongs to a mount, not only to a folder.** `current(ctx)` compared only
  `this.ctx`, so a task that started before a re-mount still passed it, built an editor into
  the shared documents *after* the new mount had rehydrated, and stamped it with the dead
  mount's id. The host releases that state with the old mount and the next frame throws
  `this editor state has been released` (issue #2). `current()` now also requires
  `this.mountId === globalThis.__filetreeMount`. The same rule for `revealCreated`: build the
  tab in the frame that saw the message, not in `open`'s callback after the folder read.
  The host stops an old task at its next `cx` use, but such a build happens *before* the
  first `cx` use in the callback, so that stop cannot catch it. Test `this`, not `cx`.
- **The text has to live on the document.** `doc.text`, updated in the `change` handler, in
  `afterProgrammaticEdit` and after a save. `doc.base` cannot stand in: it is the *disk*
  snapshot, and a dirty document is precisely one where the two differ.
- **A save reloads the mod, and a reload is a re-mount.** `scripts/install.ps1` copies the
  file and the host reloads it, so anything open at that moment crosses a mount boundary.
  A session that has installed the mod ten times (`?v=10`) has crossed it ten times, which
  is why a re-mount bug can look like "it worked for an hour and then broke".
- **`install.ps1` must not delete or move the mod folder while the app is open.** Deleting it
  leaves a gap where Herdr reports `no main.js in <dest>` and parks the panel on that error;
  moving the old folder aside fails outright with `being used by another process`. Copy the
  staged files **over** the existing ones with `main.js` last: nothing is ever absent, and a
  failure before `main.js` leaves the old working copy in place.
- **An array kept on `globalThis` must never be replaced, only mutated.** `this.docs = []` and
  `this.docs = this.docs.filter(...)` both hand back a different array, leaving the global
  pointing at the old one — so the next mount restored an empty list, or documents that had
  already been closed. Use `length = 0` and `splice`. This is what made an image opened during
  start flash away (spec 0035): the assignment succeeded, the mount arrived, and the global
  was still the array from before the push.
- **The editor takes the keyboard only on focus.** A key handler that always treats
  letters as tree commands will steal `j`/`k` from the editor; check `this.editing`.
- **`on_click` hands the handler `(event, cx)`, not `(cx)`.** Writing
  `.on_click(act)` where `act` is `(cx) => this.remove(cx)` passes the **ClickEvent**
  as `cx`; `ClickEvent` has only `click_count` and `modifiers`, so `cx.spawn` is
  undefined and the click dies with an uncaught TypeError that looks like "the button
  does nothing". Always write `.on_click((_e, cx) => act(cx))`. `on_key_down` is the
  same shape, which is why `Enter` kept working while the buttons did not.
- **A virtual list carries no modifiers.** `on_item_click` reports `(key, cx)` only,
  so `Ctrl`/`Shift`+click must read `e.modifiers` from an `on_mouse_down` on the
  **wrapper**. Putting that handler on the `v_virtual_list` itself does nothing —
  `check` warns "`on_mouse_down` is not wired on a `v_virtual_list`".
- **Three states stay read-only**: over 400,000 characters (the read is truncated, so
  saving would destroy the tail), a folder on another machine (`writeTextFile` is
  local only), and a file with a NUL byte.
- **`du` is off on Windows**, as upstream: sizes (`Σ`) show dates only.
- **The dialog is a second copy of the mod**, not a separate mod. It shares the
  module, so state set at module scope would leak between the panel and the dialog;
  keep state on the instance.
- **Never use `NAME` for a path or overlay**, and never `MOD` for a shared key.
  `ICON_DIR` is the one place that reads `mods/file-icons/`, on purpose.
- **A delete reports success while deleting nothing** if `$p` is unset in the
  PowerShell one-liner. The .NET call throws, but the shell exits 0, so the mod thinks
  it worked. `param($p)` and `$ErrorActionPreference='Stop'` are both required.
- **A `Scrollbar` placed "beside" a scroller may be inside it.** `Scrollbar` "has no
  size or position of its own — it fills the element it is put in" (`gpui-kit.d.ts`), so
  if its `.child(...)` sits inside the scroll area's own `.child(...)` chain it becomes
  part of the scrolled content and **translates with the content** — a vertical bar then
  drifts left as you scroll right, and dragging the other bar drags it along. It looks
  like a box-model bug and is a paren bug. Check with a scanner that skips strings and
  comments (a naive counter is fooled by `"ft-diff-x"` and by `(` in comments), or let
  `herdr-app check` name the line.
- **"Adding a wrapper makes the panel blank" means the element is not where you think.**
  A full-size box (`top(0).bottom(0)`, `h_full()`, `absolute().inset_0()`) laid out as
  part of scrollable content has nothing to measure against and collapses. Before
  blaming GPUI's box model, confirm the element's real parent in the tree.
- **A hand-rolled paren counter is not a parser.** It must skip `"…"`, `'…'`, `` `…` ``,
  `//` and `/* … */`; otherwise the depth it reports is meaningless and you will "prove"
  a nesting that is not there. `herdr-app check` reports the exact line and column for
  real syntax errors.
- **`overflow_x_scroll()` also takes the wheel for the vertical axis.** The element "owns
  horizontal wheel and touch scrolling for overflowing children", and a wheel event is
  delivered along the whole element path — so a `v_virtual_list` inside an
  `overflow_x_scroll` scrolls **and** the outer scroller moves sideways on the same turn.
  Put `on_scroll_wheel((_e, cx) => cx.stop_propagation())` on the content wrapper: it
  stops the event at that element, above the list (which has already scrolled) and below
  the x-scroller.
- **Two `v_virtual_list`s can share one `VirtualListScrollHandle`.** Measured: two lists
  side by side, both `track_scroll(this.diffScroll)`, a wheel over either pane moved both
  to the same row (27 → 38 → 52 → 55). That is what makes a split view with a **real**
  scroller and a **real** `Scrollbar` per pane possible: without a shared vertical
  position the two columns drift apart and the whole idea is dead.
- **A pane in an `h_flex` needs `h_full()`, and a list inside a scroller needs the sized
  wrapper.** Missing either, both lists drew **nothing**: no error, `errors: []`, an empty
  body below a correct header. Same silent-blank family as `paint_path`. The shapes that
  work: `div().flex_1().min_w(0).h_full().relative()` → `div().id(..).size_full()
  .overflow_x_scroll()` → `div().w(need).h_full()` → `v_virtual_list(..).size_full()`.
- **A scroll position is filed by element id, and outlives the file that put it there.**
  Opening a new diff brought the previous one's horizontal offset with it (measured ~90px),
  because the scroller kept its id. `showDiff` already reset the vertical list; the
  horizontal ones need the same, which is what `resetDiffScroll()` does with four handles.
- **A hand-drawn bar is never the same as the host's.** Measured on one theme, same panel:
  the host's horizontal thumb is 6px at rest and 8px on hover, no track at all, square
  ends, `alpha(t.muted, 0.58)` → `0.90`, minimum 40px. The hand-drawn one was 8px on an
  8px `raised` strip, `rounded(3)`, full `t.muted`, 24px minimum, no hover. If a real
  scroller can be arranged, arrange it.
- **`render` is not a place for quadratic work.** Anything O(n·m) there — a per-pair LCS,
  a nested scan — stalls the frame and the panel reports **"This view could not be
  re-rendered / interrupted"**, which looks like a crash but is a timeout. Compute it once
  per diff in the `showDiff()` task and cache it keyed by the array's identity
  (`this.sidesCache`); `render` then only reads. A repaint must never recompute.
- **A 400-character LCS cap is too generous when it runs per pair.** 227 rows × a 400²
  table inside one frame is enough to be interrupted. Trim the common prefix and suffix
  before building the table — a typical one-word edit then costs a 1×1 table instead of
  400×400 — and skip the table entirely when both middles are long (`MID_MAX`), because a
  wholesale rewrite reads as one tinted block anyway. Measured on a 278-pair diff: 13.8 ms
  before the trim, 1.8 ms after; worst case 29 ms → 0.15 ms.
- **Caching a slow function is not a fix on its own.** `render` can run before the
  pre-compute that fills the cache (a width change, a theme change, a notify from anywhere),
  so the slow path is still reachable. Make the function cheap *and* cache it.
- **`on_mouse_down` and `on_mouse_move` may not share an origin.** A press on a bar reports
  `local_position` relative to that bar; the move arrives on whatever element holds
  `on_mouse_move` — here the panel root — so `position` is relative to a different frame.
  Mixing them makes a drag that does not move, or jumps. Record the press's `position` and
  the starting value, then drive the drag by the **delta**; a delta is the same in both
  frames. This is what `diffDrag` does — a delta is the same in both frames.
- **`openOverlay()` props carry data, not functions.** A popup is a *second copy* of the
  mod: it has its own `props()`, its own `cx`, and no reference to the panel that opened
  it. Passing `act: () => this.gitAct(...)` in the props looks right and fails silently —
  the closure is lost in serialisation, so the click closes the popup and nothing happens.
  The Files menu already worked this way: it writes a request to `setShared()` and the
  panel acts on it in `sync()`. Any new popup has to follow the same route. The item is
  `{ id, label, act: "<name>", ...payload }`; the panel's `sync()` compares `n` against a
  `seen*` field and dispatches on `act`.
- **`child(null)` is a render error, and the guard can be about the wrong thing.**
  `.when(Boolean(this.cursor || this.chip || chg), (el) => el.child(this.footer(t)))`
  reads as "there is something to show", but `footer()` can still return `null` for the
  inputs it was given — after the Changes view's hint strip was removed, a cursor with
  nothing marked did exactly that. The error freezes the panel on its last frame and hot
  reload stops working. Compute the element once into a local and test *that*.
- **`localStorage` and `shared()` keys outlive labels.** Renaming the "Tree" tab is a
  label change only: the view id stays `"tree"`, because it is the stored key. Changing it
  would silently reset every existing panel's view to the default.
- **Removing a header row removes the only thing that distinguished two rows.** The Changes
  view listed a file twice for `MM` — once under `Staged`, once under `Changes` — and the
  headers were what told them apart. Deleting the headers left two identical `M` rows for
  the same path. The letter's colour and a dot before the name had to be added *in the same
  change*; a refactor that removes a group is not done until every row still says which
  group it came from.
- **A border on a row is clipped by the row's rounding.** `.border_l(2)` on a rounded row
  renders as a bracket `(` at the corners rather than a bar. A small `div()` inside the
  row is not clipped.
- **A row with fewer children is not aligned with the one above it.** A folder row drew
  `chevron + icon`; a file row drew `icon`, so the file's icon sat one chevron-width left of
  the folder's — at every depth. Adding an empty slot of the chevron's width to the file row
  is what aligns them, and anything later added to that row (a status dot) has to go *into*
  the slot rather than before it, or it shifts the icon again.
- **Anything that walks the row list has to know about the new row kinds.** Adding a folder
  row meant auditing every `rows().filter(...)`: `changeTargets()`, `Ctrl+A`, `Shift+Click`
  ranges, `Shift+Arrow`, and the `dirty` row's "first file" lookup each had to exclude it,
  or a folder would be handed to `git add`.
- **A selection is not a plan.** `changeTargets()` returns every marked file row, which is
  right — it is the selection. But `git restore --staged` on an untracked file exits 1 with
  `pathspec ... did not match any file(s) known to git`, and an untracked row's `section` is
  `changed`, so it was a legal mark. Marking one modification and one new file — the
  ordinary case — lit the error strip for a failure the user did not cause. Each action has
  to filter the selection by what it can reach, in the action rather than in
  `changeTargets()`, because a discard legitimately acts on both sides.
- **A glyph is only unambiguous next to the other glyphs in the same panel.** The Changes
  view's stage button was `+`, the same position and glyph as the Files view's "new file".
  The replacement pair was going to be `✓` / `↥`; on a screenshot `↥` renders as `↑` at
  12px, which is the Files view's "up a folder" — the collision moved one button right. Only
  `+` had actually collided, so unstage kept `−`. Check a new glyph on a rendered panel, not
  by its character name.
- **Counting a selection must not rebuild the row list.** `actTargets()` calls
  `changeTargets()`, which calls `rows()`. Calling it three times from `render` to fill three
  tooltips rebuilds the whole tree three times per frame — the thing this list already warns
  about. The counts are derived from the `rows` render has already built.
- **A modifier captured for a later event has to be consumed by that event.** `on_item_click`
  reports only `(key, cx)`, so the modifiers come from an `on_mouse_down` on the wrapper and
  are read back at click time. Assigning them and never clearing them meant one `Ctrl`+click
  turned *every* later plain click into a `Ctrl`+click: the selection accumulated when the
  gesture said replace, which reads as "multi-select is broken". The click handler reads the
  value and resets it in the same statement. Any state passed between two events needs the
  same treatment — the question is always what clears it.
- **A row key that encodes state dies when the state changes.** Keys are `section:path`, and
  staging moves a file from `changed:` to `staged:`. `gitAct()` remapped the *cursor* after
  its re-read and left `marks` alone, so the selection silently became a set of keys nothing
  answered to, `changeTargets()` returned empty, and a commit afterwards committed only what
  had been staged before. When an action changes what a key names, rebuild the set from the
  paths, not from the keys.
- **`exec`'s array form quotes each argument whole, which `explorer.exe /select,` rejects.**
  `exec("explorer.exe", ["/select,C:\\a b\\c.txt"])` arrives as `"/select,C:\a b\c.txt"` — one
  token, not a switch plus a path. Explorer opens **nothing**, and what the person sees is
  whatever window was already in front, which is why "Show in folder" looked like it jumped to
  Documents. Measured with a COM window walk: the whole-token form opens no window with a
  space and without one; `/select,"<path>"` opens the folder. Anything whose *first* argument
  is a switch fused to a value has to go through `Start-Process -ArgumentList`, where the
  pieces can be quoted separately.
- **A single-quoted PowerShell string does not interpret a backtick, so `$` must not be
  escaped there.** `'cost`$5.txt'` is literally ``cost`$5.txt``; the backtick stays and the
  path stops existing. Inside `'...'` the only escape is `''` for an apostrophe — everything
  else, including `$` and a backtick, is literal. This was the first attempt at the fix above
  and it broke only file names containing `$`, which is exactly the kind of case a smoke test
  with `a b.txt` misses.
- **`this.find` was created only on a first mount, and `afterClose()` writes to it.** A
  re-mount is a new `this` (spec 0035), so the `if (!again)` guard skipped it and the field was
  `undefined`; closing the **last** tab then threw `cannot set property 'matches' of
  undefined` inside `requestClose`, *before* `cx.notify()`. No notify, no frame: the panel kept
  drawing a tab that was already closed until a timer happened to redraw, measured at 8068 ms.
  Two lessons: a field the render path writes unconditionally belongs to the mount and must be
  built on every mount; and a close that notifies afterwards needs `try/finally`, or any throw
  in between costs a frame.
- **One PowerShell process per path is the wrong shape for a batch.** Recycle Bin deletion
  needs `Microsoft.VisualBasic.FileIO.FileSystem`, and calling it once per file meant ten
  start-ups of 202–220 ms each. One `-Command` with the list as a PowerShell array literal and
  the loop inside it does the same work in 675 ms for four paths. Report per path as
  `OK<TAB>path` / `FAIL<TAB>path<TAB>message` rather than by exit code — the exit code is one
  number for the whole batch, and "which one stayed behind" is the only thing worth reporting.
- **Parallel processes do not make a paste faster; fewer processes do.** Measured on 24 files
  through this mod's `exec`: one process per file 1235 ms, four at a time 1234 ms, one process
  for the batch 606 ms. The cost is the launch, so four launches at once just queue on the same
  CPU — and at eight workers it was slower than two. A concurrency scheduler here is complexity
  that buys nothing. `robocopy` is faster still (77 ms) but its exit code cannot say which path
  failed (`1` means "copied", `0` means "nothing to do", and both mean success), and its
  `/MOVE` was measured to leave a folder's source in place while reporting success.
- **`Copy-Item` needs two `Test-Path` guards.** Without one on the source it reads a missing
  path as a **wildcard pattern**, copies nothing, and reports success. Without one on the
  destination it **merges** into an existing folder instead of failing, so a paste whose name
  was taken silently mixes two folders. Both are races against the filesystem, so both belong
  in the script rather than in JS.
- **PowerShell's stdout is the console code page, not UTF-8.** A CJK path printed by
  `Write-Output` comes back as `????`, so a per-path `OK` line never matches the path JS sent:
  the copy succeeded and was reported as a failure. Every batch script that echoes a path must
  start with `[Console]::OutputEncoding=[Text.Encoding]::UTF8`. Found by a test for
  `中文 名.txt`; a smoke test with `a b.txt` misses it.
- **`cx.notify()` is illegal inside `render` — it throws, it is not a no-op.** The message is
  `cx.notify() is not allowed during the render phase`, and the panel shows it to the person as
  "This view could not be re-rendered", naming neither the action nor the call. That is the
  whole of spec 0049's first round, and it survived one fix because the probe wrapped only
  `tabAction` instead of the whole `render`: the throw happens on the `notify()` line, but the
  stack that explains *why* only exists with the frame above it. Wrap `render` itself when
  chasing one of these.
- **`render()` must not release an editor state it is still drawing.** The tab menu's answer
  arrives at the top of `render`, and acting on it there was the rest of spec 0049: pin
  replaced `this.docs` with `pinOrder`'s new array while the frame was drawing the old one, and
  "Close to the Right" released the editor states the frame was about to hand to
  `Editor.new`. Two fixes, and they are opposites: a reorder must happen **in place**
  (`splice(0, len, ...next)`) because both the frame and `globalThis.__filetreeDocs` hold that
  array; a close must be **deferred** (`cx.spawn(async (acx) => …)`, with the task's own `cx`)
  because releasing is what the frame cannot survive. A single "Close" never showed it —
  `closeTab` runs from a click, not from a frame.
- **A cut is copy-then-remove, not a rename.** `cmd move` fails across volumes, and
  `robocopy /MOVE` was measured to leave a folder's source behind while reporting success.
  Copying first and removing only after the copy reported OK cannot lose a file: a failed copy
  leaves the source exactly where it was.
- **`git push` hangs and times out while `curl` reaches github.com: git is not using the
  proxy.** Measured here: FlClash listens on `127.0.0.1:7890`, the system proxy routes
  browsers and `curl` through it, and git — which does not read the system proxy — goes direct
  and hits a poisoned DNS answer for `github.com` (`20.6.7.17` from the router, `57.155.223.240`
  from 8.8.8.8; the real one is `140.82.113.4`). The symptom is `Failed to connect to
  github.com:443 after 21000 ms`, which reads like the network is down; `api.github.com`
  answering `200` at the same moment is the tell, because it resolves correctly.
  Fix it once per clone, not per push:
  ```bash
  git config --local http.proxy  http://127.0.0.1:7890
  git config --local https.proxy http://127.0.0.1:7890
  ```
  Diagnosis order: `curl -s -o /dev/null -w "%{http_code}" --max-time 10 https://github.com`
  (a `000` means the connection never opened), then `nslookup github.com` (a wrong address is
  the cause), then check whether git has a proxy configured. Do not retry the push in a loop —
  five attempts were spent on this, and none of them could have worked. `http.version=HTTP/1.1`
  is not the fix; it was a coincidence that the one push which succeeded had it set.
- **The screenshot is already in `SetCursorPos` coordinates.** Measured three times, in specs
  0048, 0051 and 0055: `herdr-app shot` writes a 2560×1528 PNG, `SetCursorPos` speaks
  1706×1018, and a click at the PNG's own (1373, 387) lands on the row drawn at (1373, 387).
  Do **not** divide by 1.5 — an earlier note here said to, and the divisions put every click
  somewhere else. The two numbers differ because the PNG is upscaled, not because the space is
  scaled.
  `SetCursorPos` still **silently clamps** past the real space, so verify with
  `SetCursorPos(x, y)` then `GetCursorPos` when a click does nothing.
  **The trap that cost time in 0055:** the click lands wherever the window *is*, so after
  moving or maximising Herdr the old coordinates point at a different row. Take a fresh
  screenshot, measure the row in *that* PNG, and click those numbers. Two rounds were spent
  dividing by the DPI ratio and landing on the terminal pane instead.
- **A synthetic mouse drag cannot start an OLE drag.** Measured in 0058 while trying to prove
  `on_drop`: press, 40 steps of `SetCursorPos`, then release produced **no drag ghost** at all,
  so Explorer never began the drag and nothing was dropped. `mouse_event` is enough to click,
  to right-click and to hover; it is not enough for a drag out of Explorer. Do not read a
  silent probe as "the host does not deliver drops" — the gesture may never have happened.
- **Injected keys reach the app only through a correctly shaped `SendInput`.** Three shapes
  were measured, two of them silently doing nothing:
  - `keybd_event` — **no `KeyEvent` at all**. Not just unreliable; nothing arrives.
  - `SendInput` with an `INPUT` whose `Marshal.SizeOf` is 32 (no `Size = 40` on the struct) —
    **nothing arrives**; `SendInput` returns 0 and no error is raised anywhere.
  - `SendInput` with `[StructLayout(LayoutKind.Explicit, Size = 40)]` on `INPUT`, a real
    `wScan` from `MapVirtualKey(vk, 0)`, and `AttachThreadInput(fgThread, myThread, true)`
    before `SetForegroundWindow` — **works**, `ctrl-s`, `ctrl-g` and `alt-f3` all arrived.
  `SetForegroundWindow` on its own is refused when the calling process does not own the
  foreground, and the refusal is silent; `AttachThreadInput` is what makes it legal. The ALT
  tap this file used to recommend is a weaker workaround for the same refusal.
  Also: `ShowWindow(h, 3)` (maximise), not `9`/`5`/`SW_RESTORE` — those un-maximise the window
  (1706×1018 at 0,0 became 1280×820 at 241,105), moving every coordinate.
- **A chord added to `keys.json` while the app is running does not take effect.** It is read
  at start-up: `ctrl-s` (already in the file) worked throughout, while a freshly added
  `ctrl-g` produced nothing until `herdr-app do app.restart`. This cost most of a session —
  the probe looked broken while the binding was simply not loaded.
- **A `TEMP-TEST` probe that compares against a snapshot stops logging when the file is
  deleted.** `writeTextFile(path, body, last)` skips a write whose text is unchanged, so a
  probe whose body has not changed writes nothing — and one whose file was removed by hand
  never recreates it, because it still remembers the old text. Write with `expected: null` and
  no comparison while probing: a log that is skipped is a log that lies about being live.
- **Patching the installed copy from a Python heredoc turns `\\n` into a real newline.** The
  shell's heredoc and Python's own string escapes both act on the text, so a JS template
  literal meant to be `` `${a}\n${b}` `` arrived split across two source lines — a syntax
  error, which Herdr reports only as the panel keeping its old drawing. `node --check` on the
  installed copy caught it; nothing else did, and the probe looked like a mod that was
  ignoring its command. Use `String.fromCharCode(10)` inside generated code, and always run
  `node --check` on the installed file after patching it.
- **A mod command reaches exactly one copy of the panel.** `nextCommand()` is one loop per
  mounted view, so `herdr-app do filetree-pro.x` answering `{"ok": true}` does not say which
  panel got it. With two copies on screen — which is the normal case in a wide layout — a
  probe that writes a file from `this` may be reporting the copy nobody is looking at. Give
  each instance its own log file name, or drive one panel at a time.
- **Keyboard injection can stop working for a whole session, and the baseline is the control.**
  In this session `ctrl-b` did nothing with the caret visibly in the editor, and so did
  `ctrl-s`; the *same* window with the previous commit installed behaved identically, which
  is what ruled out a regression. Before spending time on a chord, install the baseline and
  try the same chord there. A harness that injects keys is a test rig, not the app.
- **`frame/palette` reads `mods/*/mod.json` once, at start, and caches it.** A `palette` key
  added to a mod does not appear in `Ctrl+Shift+P` after `app.restart` — the shipped frame is
  replaced from the app's own copy at start. Verify a palette entry by replaying
  `modEntry`'s checks against the installed file, not by opening the palette.
- **`"focusable": true` alone does nothing measurable here.** With the flag set and the
  `"focus"` branch present, `handle.is_focused()` still answered `false` after a click, and
  `Alt+L` did not move the keyboard onto the panel; without the flag, identical. Keep the
  branch (it is what makes the flag safe) and leave the flag out until a pass can show it
  working.
- **A root `on_mouse_down("left")` that calls `handle.focus()` ends every drag in the text.**
  Measured in 0068: a drag across a line in the `Editor` selected nothing, while the same
  drag in a terminal pane selected text and a double-click in the editor selected a word.
  The press starts the drag, the editor takes the keyboard for it, and the root handler takes
  it back — `blur` ends the drag. `Ctrl+C` after a double-click was dead for the same reason.
  The test cannot be `this.editing`: the root handler runs before the editor's `focus` event.
  It has to be geometric, and the point must be `e.local_position` — `e.position` is window
  coordinates, and comparing it to the panel's own `this.width` never matches.
- **`TextView` reports `on_selection_change(null)` when it loses the keyboard.** Opening a
  popup takes the keyboard, so a menu that reads the live selection when it opens finds it
  gone — `Copy` drew dim on a selection still visibly highlighted. Keep the last non-empty
  selection (ignore the `null`) and carry a snapshot into the popup; do not read the live
  selection at press time.
- **`drag.ps1` does not drag.** It moves with `SetCursorPos`, which produces no
  `WM_MOUSEMOVE`, so nothing is dragged — a terminal pane selected text only because the
  press and release happened to be enough there. `drag3.ps1` moves with
  `mouse_event(0x0001, dx, dy)`, which does produce moves and does select in both the
  `Editor` and a `TextView`. Use `drag3.ps1` to prove a drag, and read a silent `drag.ps1`
  as "the harness never dragged", not "the panel ignored it".
- **The screenshot is the window's client area, 1:1, at this DPI.** `herdr-app shot` writes
  2378×1489 for a 2400×1500 window whose client area is 2378×1489, so a point measured in
  the PNG maps to the screen as `png + client origin` (measured `(101, 60)` here). Adding the
  origin twice, or none, puts every click on a different row — this cost most of a session
  in 0068. Confirm with `wr2.ps1` before trusting a coordinate.
- **An `Editor` paints its selection only while it holds the keyboard.** Measured in 0069:
  `Select all` set `{0, len}`, the menu reopened with `Copy` live (so the range was really
  there), and the screen showed no highlight at all — the popup had taken the keyboard. A
  selection you cannot see reads as no selection. Setting a range is only half the job; the
  editor has to be given the keyboard afterwards, through `focusEditorSoon` (a plain
  `focus()` is dropped while the window has no focus owner).
- **A flag that is only read in one branch is not a guard.** `key()` knew `findTyping` in its
  `Escape` branch and nowhere else, so every other key fell through to the tree while the find
  bar had the keyboard: `d` ran `deleteSelected()` and opened the delete dialog for the file
  being searched, `n` opened new-file, `Ctrl+C` copied the file's *path*. The bar needs the
  same bail the tree's filter box has (`if (this.findOpen && this.findTyping) return;`),
  placed below `Ctrl+F` / `Ctrl+W` / `Esc` / `Ctrl+S` so those keep their meaning.
- **The same bail is what made the focus retry necessary.** `findTyping` is set by the
  input's own `focus` event, and `openFind` called `findInput.focus()` in the frame the popup
  closed — silently dropped, because the window had no focus owner. So the flag stayed false
  and the guard did nothing. `focusFindSoon` repeats the two-step from `focusEditorSoon`:
  `handle.focus()` now, the input's `focus()` a frame later, retried until the event arrives.
  `Ctrl+F` still asks the input directly first, so its first keystroke is not delayed.
- **`fs/promises.readdir` works on a project root; `mkdir` does not.** Measured in 0070 with a
  probe that wrote its answer to `shared.json`: `readdir` on `C:\Users\ltj\Desktop\exam`
  answered 12 entries in 1 ms, while `mkdir` in the same folder failed with "outside every
  granted write root; add its directory to capabilities.fs.write in the manifest". So read is
  granted and write is not, and the native walk behind search needs no manifest change.
- **A native fast path inside `try { } catch { }` can be dead and look fine.** `listDir`'s
  `readdir` branch has always been wrapped that way, with the catch falling through to
  PowerShell — so if the host had refused it, every folder would have quietly cost 425 ms and
  nothing would have said so. The probe is what answered it; the code could not.
- **"Faster" has a ceiling, and it is not the JS.** Measured in 0070: `rows()` over 60,300 rows
  is 4.3 ms, the diff and the graph are the same order, and `collator` sorting 2,000 names is
  2.2 ms. The time is in **process starts** — 27–35 ms per `git`, 270 ms of a PowerShell's
  425 ms. So the wins are "fewer processes" (one status for two views, one size pass for N
  folders) and "no process at all" (search), not "rewrite the loops". A request to make the
  panel 100× faster can only be answered honestly by measuring first; here it was true of
  exactly one path.
- **`-uall --ignored=matching` is the pair that merges the two status reads.** `-unormal
  --ignored=traditional` (the tree) and `-uall` (the Changes list) were two calls asking git
  the same question. The merged form answers both, and the modes only differ at `-uall` — the
  case spec 0055 named when it closed the `--ignored=matching` argument. At `-uall`,
  `traditional` lists every file inside `node_modules` (measured 4,301 lines, and **no**
  directory entry, which breaks `isIgnored`'s walk-up); `matching` answers one directory line.
- **Comments in this file are not deletable padding.** Compacting the 118 longest blocks
  removed 236 lines and no facts. Of the 203 two-line blocks checked as "restates the code",
  every one named a measurement, a rejected alternative or a host trap. A future request to
  "halve the file" is a request to remove features, not prose — measured in 0070 at −2.6%.
- **Two methods with one name: the class keeps the last, silently.** `search(query, cx)` (the
  filter box) and `search(cx, keep)` (find-in-file) both existed; the second replaced the first,
  so every keystroke in the filter box ran the *file* search with a string where `cx` belongs
  and threw — swallowed by the host, so the list simply never moved. `node --check` is happy
  with both. Found only by probing a real panel in 0071, and it had been there since the first
  version with both a filter box and a find bar. A duplicate-method scan is worth running before
  assuming a control works.
- **`SendInput`-injected characters do not fire the host's `Input` `change` event.**
  `type2.ps1` (SendInput) put `spec` in the filter box while `change` never fired; the same text
  through `PostMessage(hwnd, WM_CHAR, …)` (`typechar.ps1`) did. A real keyboard is the WM_CHAR
  path, so this is a testing artefact — but it means "the box shows the text" is not evidence
  that the handler ran. Probe `shared.json` when the distinction matters.
- **A `shared()` answer read in `tick` is up to a second late, because `tick` is a one-second
  timer.** `setShared` re-renders every mod within a few milliseconds, so the panel was awake
  and not looking. Measured three presses: 108ms, 513ms, 967ms — a uniform draw, which is why a
  control sometimes feels instant and sometimes dead. Read the answer in `render` and act with
  `cx.timer.after(0, …)`; the act itself is refused during a draw ("This view could not be
  re-rendered"), so the deferral is required, not decoration (spec 0072).
- **`focusEditorSoon`'s first step is `handle.focus()`, which is the tree.** It is a two-step
  because a *dialog* closing leaves the window with no focus owner and a bare `code.focus()` is
  dropped. A *popup* does not: a direct call focused the editor in 14ms. Using the helper
  unconditionally is what made `Select all` light up the filter box and the cursor row before
  the text. Call the direct focus first and keep the helper as the dialog fallback (spec 0072).
- **Screen coordinates are PNG coordinates plus the client origin `(101, 60)`.** `wr2.ps1`
  prints the origin; clicking a menu row at the PNG y without adding it lands a row or two off,
  which reads as "the click did nothing" when it actually hit the row below.
- **`git restore --staged` does not work before the first commit.** It answers
  `fatal: could not resolve 'HEAD'` and exits 128, so Unstage was dead in every brand-new
  project. `git reset -q -- <path>` does the same job, works in both states, and on an `MM`
  file takes only the index half (measured: `MM` → ` M`, text kept) — spec 0074.
- **A path handed to `git add` / `reset` / `checkout` is a *pathspec*, not a path.** With
  `a[1].txt` and `a1.txt` both modified, `git add -- 'a[1].txt'` stages **both**: `[1]` is a
  character class. `--literal-pathspecs` fixes it. Next.js puts dynamic routes in folders named
  `[slug]`, so this is not exotic. Keep the flag off `READ` — that prefix is applied to reads,
  and it would also turn the deliberate whole-tree `.` in `diff HEAD --numstat -- .` into a
  literal.
- **`git checkout HEAD -- <path>` on an `MM` file throws away both halves.** Measured: `MM`
  became empty, with nothing holding the text. `git stash push --include-untracked -m … -- <paths>`
  keeps it, and it is one stash for a whole batch. `--include-untracked` is required — without
  it git refuses a never-seen file with "did not match any file(s) known to git".
- **`git stash pop` refuses a sha.** `git stash pop <sha>` answers "'<sha>' is not a stash
  reference"; only `stash@{n}` is accepted, and `n` shifts whenever anything newer is stashed.
  Store the sha and resolve it through `git stash list --format='%H %gd'` at undo time.
- **`stash pop` alone loses the index.** On a discarded `MM` file a plain pop gives ` M` — the
  text is back but the staged half is not. `stash pop --index` gives `MM`. Measured both ways;
  undo has to mean "the change is back", not "the text is back".
- **`git stash push` fails in a repository with no commit** ("You do not have the initial
  commit yet", exit 1). A discard there has to fall back to the old path, and it is the one case
  where the discard is not recoverable — but the file had no committed version to recover to.
- **Two `setShared` calls in the same millisecond carry the same `n`.** The panel acts only
  when `n` changes, so a batch that published one message per path lost all but the first — and
  the undo record rode on the last one. Publish one message for the batch.
- **`fs/promises`'s `exists()` returns a Promise, so it is always truthy.** Passing it into a
  synchronous test (`paths.some((p) => exists(p))`) answers "yes" for every path, so every
  repository looked like it had a merge in progress. Resolve it with `await` first; spec 0075's
  `busyState` takes the paths already known to exist and is synchronous for that reason.
- **`git commit` mid-rebase silently replaces the message of the commit being replayed.** The
  panel committed during a rebase, then `git rebase --continue` answered "Successfully rebased"
  — the original subject was gone from the history with no error anywhere. During a merge the
  same command keeps the commit but replaces `Merge branch '…'`. Both are why the commit box
  now refuses instead of guessing (spec 0075).
- **`git rev-parse --path-format=absolute --git-path …` answers several markers in one call**,
  and in a linked worktree it names `.git/worktrees/<name>/…`, not the main repository's
  `.git/`. Do not build those paths by hand: `--git-path` already knows where they are.
- **`git commit`'s conflict message is four lines and two of them are `hint:`.** The sentence
  that matters is the `fatal:` at the bottom; `error:` above it is a detail. Filter `hint:` and
  prefer `fatal:` over `error:` — the other order shows the wrong half of the same message.
- **`ShowWindow(SW_HIDE)` does not make `window()?.visible` false.** Hidden but not minimised,
  the host still reported `visible: true` and the 10-second timer kept running (measured: the
  refresh counter went 3 → 6 over 26 s). Only `SW_MINIMIZE` (`IsIconic` true) flips it. Test the
  pause with minimisation, not with hiding.
- **`git diff -- <path>` on an unmerged file is a *combined* diff, not a two-way one.** It prints
  `@@@ -1,1 -1,1 +1,5 @@@` and gives every line **two** status characters, so a parser that reads
  `@@` and `line[0]` puts the hunk header through as plain text and leaves a literal `+` inside
  each `+` row. Diff `:2:<path>` against `:3:<path>` instead — an ordinary two-way diff. Which
  stages exist depends on the conflict kind (`UU`/`AA` have 2+3, `UD` has 1+2, `DU` has 1+3), so
  ask `git ls-files --unmerged` rather than deriving it from the `XY` letters.
- **`:2:<path>` is revision syntax, not a pathspec.** `--literal-pathspecs` makes no difference
  to it, so `a[1].txt` needs no escaping there — measured both ways. Do not add `LITERAL` to that
  call "for consistency": it does nothing and implies the wrong reason.
- **`MERGE_HEAD` exists while the merge is still being resolved.** It survives `git add` on the
  resolved conflict and is cleared by the commit — so "MERGE_HEAD present" does not mean "a commit
  would be wrong". `git merge --continue` *is* `git commit` (same two-parent commit, same cleared
  marker). A rebase, by contrast, has `rebase-merge/` and a `git commit` there swallows the message
  of the commit being replayed while `rebase --continue` reports success (spec 0076).

## Done when

- `herdr-app check mods/filetree-pro` passes.
- In a layout block, the panel shows the folder name, Files/Changes tabs, the filter row
  with a `+` button, and 26px rows with icons — and no branch summary until you press
  `2` for Changes.
- Double-click a file: it opens in the editor with `Save`, `✎`, `↺`, `↗`, `⧉`, `@` in
  the header. Type, `Ctrl+S`, and the file on disk changes.
- Open a `.md`: it renders, and the header shows `Source`; press it and the text
  appears in the editor.
- `n`, type `src/lib/x.ts`, Enter: both folders and the file are created, and the new
  file opens. Repeat with the same name: `"x.ts" is already there`, and the first
  file is untouched.
- `Shift+n`, type `docs`, Enter: the folder appears in the tree.
- Select a file, press `d`: the dialog names it and offers `Delete file`. Confirm, and
  the row goes and the file is in the Recycle Bin. Restore it from there to check.
- Select a folder with files in it, press `d`: the dialog says "Delete this folder?"
  and the whole subtree goes.
- Open a file, press `d`: the preview closes and the tree is back, without the row.
- Press `2`: the Changes tab lists the working tree in **Conflicts** / **Staged** /
  **Changes**, each file with a status letter and `+A −D`. A file staged and then
  edited again appears under both, with `M` in each.
- Pick a file: its diff shows below — hunk header, line numbers, `−` red, `+` green.
  Pick an untracked file: the whole file shows as added lines.
- Mark three files, press `s`: all three move to Staged. Press `u`: back. Press `x`:
  the dialog says `Discard changes in 3 files?` and names the Recycle Bin for the
  untracked ones.
- Type a message, press `Enter`: the commit lands, the list empties, the branch row's
  totals drop to zero, and the tree's `Changes` count follows.
- Open the Changes tab: `History` is already populated — no key needed — with a lane
  graph, sha, subject and age. A merge shows a ring with a curve to the lane its second
  parent took; two branches are two coloured columns.
- Click the `History` title: the commits fold away and the title reads `folded`. Click
  again: they come back. Same for `Working tree`.
- Pick a commit: its files appear under `Commit <sha>` **and** the working tree stays
  listed below. `Esc` goes back to the log.
- Drag the `Diff` bar up: it grows and the right side reads `<n>px · double-click to
  reset`. Double-click it: it goes back to sharing what the list leaves.
- `Ctrl`+click three rows: each keeps a tint and the footer reads `3 selected`.
  Press `d`: the dialog says `Delete N items?` and lists them; confirm, and all three
  are in the Recycle Bin.
- `Ctrl`+`A` selects every visible row; `Esc` clears it; a plain click clears it too.
- Right-click a marked row: the menu's item reads `Delete N items…` and deletes the
  selection, not just the row under the pointer.
- Open a file in `docs/`, then press `n`: the dialog says `In docs`, and creating
  lands there. The panel leaves the editor and shows the tree again.
- Open a file, type in it, then press `n` or click the header's `+`: the toast says
  the file has unsaved changes and no dialog opens.
- With a file over 400 KB open, the header says `read-only` and `Save` does nothing.
- Change a file in another program while it is open here, then `Ctrl+S`: the toast
  refuses the write and names the reload key.
- **Click, don't just press keys.** `Enter` and a button go through different handlers,
  so a key-only test passes while every button is dead. For both dialogs: type a name,
  then click **Create file**; open the delete dialog, then click **Delete file**. The
  work must actually happen.
- **Network commands need a real remote, not a fake one.** `git fetch` with no remote
  exits 0 and prints nothing, and `git push` writes success to stderr — so a test that
  reads "stderr is empty" gets both backwards. Use `git init --bare` plus two clones.
- **`herdr-app do <mod>.<command>` reaches every copy of the panel.** With the layout's
  copy and a split both open, one `pull` runs twice in one repository and git answers
  `fatal: Cannot fast-forward to multiple branches` (each alone succeeds). The claim
  lives in `shared("filetree.net")`, not in `chg.busy`.
- **A `401` hangs when Git Credential Manager is configured** — `GIT_TERMINAL_PROMPT=0`
  does not stop it, because GCM is a GUI program. `-c credential.interactive=false`
  turns it into exit 128 in about a second.
- **A test server in the same process as `spawnSync` deadlocks.** `spawnSync` blocks the
  event loop, so the server never accepts the connection and the command waits for the
  full timeout — which looks exactly like the product hanging. Use `spawn` and await
  `close`.
- **A read must not clear a write's error — but it owns its own.** `applyChanges` and
  `readLog` both used to answer `error: null`, and the Changes view re-reads both on every
  refresh, so a failure lived at most 10 seconds. `applyChanges` no longer touches `error`;
  `readLog` reports into `logError`, and a successful read clears that. One shared field also
  made an empty repository's `fatal:` permanent: the log read wrote it into `error`, and
  success was forbidden to clear it (spec 0085).
- **`git log` on a repository with no commit is a failure unless `--ignore-missing HEAD`.**
  The plain command exits 128 with `fatal: your current branch 'master' does not have any
  commits yet`; `--ignore-missing HEAD` answers **exit 0 with no output**, which is an empty
  history. The flag was in 0001's spec and missing from the implementation, so a freshly
  `git init`'d folder showed a permanent fatal in the Changes view.
- **`git pull --ff-only` says the reason in a `hint:` line**, which `gitWords` drops:
  git's own `fatal:` is `Not possible to fast-forward, aborting.` The file names for a
  dirty worktree are the tab-indented lines under the `error:` line.
- **A rejected push has a useless `error:` line.** `error: failed to push some refs to
  '…'` names the remote; the story is the line above, `! [rejected] … (fetch first)`.
- **`node --check` does not catch a missing parameter.** Using `R` inside `summary(t)` (it is
  `commitBar`'s argument) passed `node --check` and failed in the host with
  `R is not defined`. The host's parser is the real one; only a reload shows this class of bug.
- **Synthetic clicks do not reach this app.** `SetCursorPos` plus `SendInput` puts the pointer
  on a button (the cursor position is confirmed) and nothing fires — not even the
  `Files`/`Changes` tabs. Same family as the `keybd_event` note above. Verify a button's
  command through `herdr-app do <mod>.<cmd>` and check the `on_click` binding by reading it.
- **A screenshot is not 1:1 with the window.** `herdr-app shot` answers 2378×1489 for a
  1600×1000 window (client 1585×992), so PNG → screen is
  `png * 1585/2378 + 67, png * 992/1489 + 40` — not a fixed offset. Every earlier note that
  said "PNG + (101, 60)" assumed a 2400×1500 window.
- **A pre-check on the write path ripples through every scripted test.** Adding the staleness
  check (spec 0080) broke three suites at once: their fake `exec` answered *every* `rev-parse`
  with the same payload, and the new question is `rev-parse --verify -q HEAD`. Answer it by
  its arguments (`args.includes("--verify")`), not by the command name.
- **`--verify` refuses any non-revision argument.** `git rev-parse --verify -q HEAD
  --symbolic-full-name HEAD` exits 1 even with a valid HEAD, so the sha and the branch name
  are two calls — measured.
- **`this.git` can be absent in a test's `view`.** Reading `this.git.head` unguarded throws
  there while production always has one; `this.git?.head` costs nothing and keeps the helper
  testable on its own. The same goes for anything `init()` creates and a method touches —
  `resetDiffScroll()` needs `?.` on all four scroll handles, and `test-conflict.cjs` found
  that by calling `showDiff` on a `view` built by hand.
- **Commit before a verification that resets.** `git reset --hard` while checking a
  branch-switch case wiped the uncommitted `main.js` for spec 0080 — the edits had to be
  rewritten from scratch. Any verification step that can move HEAD gets a commit first.
