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

- **`copy` on a directory exits 0 and writes a corrupt file.** Handed a folder, `cmd /c copy`
  does not fail — it writes one *file* containing the first file it found inside, plus a
  `\x1a`. Measured: exit 0, `is a directory: no`, content `b'world\n\x1a'`. So choosing
  `copy` over `xcopy` is not a cosmetic mistake, it replaces a folder with garbage and
  reports success. The choice must come from the filesystem, not from `rows()`: `rows()`
  only holds folders that are **open**, so a collapsed folder used to answer "not a folder".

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

- **`execFile`-style arrays quote names correctly; one `/c` string does not.**
  `["/c","move","/y","a b.txt","中文 名.txt"]` works; `["/c", "move /y \"a b.txt\" ..."]`
  fails on both. Pass the arguments separately.

- **`setTimeout` does not exist in the shell.** Use `cx.timer.after(ms, cb)`; a `TEMP-TEST`
  block that reaches for `setTimeout` throws `not available in the shell` and takes the
  whole timer chain with it.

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

- **A re-mount is a new `this`, not the same one re-initialised.** The host builds a new view
  and calls `init()` on it, so every field set by the previous mount is simply absent —
  `this.docs` is `undefined`, not `[]`. Measured by stamping `globalThis.__same = this` at the
  top of `init` and logging `SAME`/`NEW`: four mounts in one start, all `NEW`. Anything that
  must outlive a mount goes on `globalThis`; anything that must *not* (focus handles, scroll
  handles, input states) is rebuilt each time.

- **A re-mount also releases every `EditorState` the last mount made.** This is the part that
  is easy to miss, because the document objects themselves survive: carrying them across
  `globalThis` carries the *state* too, and the host frees it.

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

- **An array kept on `globalThis` must never be replaced, only mutated.** `this.docs = []` and
  `this.docs = this.docs.filter(...)` both hand back a different array, leaving the global
  pointing at the old one — so the next mount restored an empty list, or documents that had
  already been closed. Use `length = 0` and `splice`. This is what made an image opened during
  start flash away (spec 0035): the assignment succeeded, the mount arrived, and the global
  was still the array from before the push.

- **The dialog is a second copy of the mod**, not a separate mod. It shares the
  module, so state set at module scope would leak between the panel and the dialog;
  keep state on the instance.

- **Never use `NAME` for a path or overlay**, and never `MOD` for a shared key.
  `ICON_DIR` is the one place that reads `mods/file-icons/`, on purpose.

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

- **`EditorState.new` is refused during `render`, like `notify` and `release`.** Creating an
  editor in the frame fails the whole draw with `EditorState.new() cannot run during render;
  create state in init() or in an event`, and the panel shows "This view could not be
  re-rendered" while the file is already on disk (issue #4). Build state in `init`, or defer
  the action with `cx.timer.after(0, …)`; a `0` delay is the next frame, not an `await`, so the
  mount id you checked before scheduling is still the one to check again in the callback.

- **One `exec` is a process start, and on a Defender-scanned machine that is 1–4 seconds.**
  Measured on issue #5's machine with two agents near 100% CPU: `cmd /c exit` 13.3 s,
  `git --version` 2.2 s, `git log -n 301` 2.3 s — the 301 commits cost ~80 ms over starting
  git, so the wait is the launch, not the read. The 10-second refresh must not start a process
  for something nobody can see: the History fold's `git log` runs beside the git read when the
  fold is open, and while folded only when `git.head` (or the scope) differs from what filled
  the count. Start it **before** `await readGit`, not after it; that is one serial launch
  removed from every refresh. The larger half is machine-side: Defender exclusions for Git,
  the repository and `~/.config/herdr-app` take a start from seconds to 0.2–0.5 s.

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

- **`fs/promises`'s `exists()` returns a Promise, so it is always truthy.** Passing it into a
  synchronous test (`paths.some((p) => exists(p))`) answers "yes" for every path, so every
  repository looked like it had a merge in progress. Resolve it with `await` first; spec 0075's
  `busyState` takes the paths already known to exist and is synchronous for that reason.

The rest are in `docs/GOTCHAS.md`, in the order they cost time. That file is a record, not a
brief: this one stays under the 64 KB that herdr.dev/mods reads, so a new trap goes there
unless a rebuild would fail without it.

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
