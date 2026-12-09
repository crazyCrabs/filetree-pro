# filetree-pro

An IDE-style file tree for [Herdr](https://herdr.dev) side panels, with **in-place
editing and file creation** — the two things the upstream
[filetree](https://github.com/cybertron288/herdr-mods) mod deliberately leaves out.

A fork of [cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods)
(`filetree/mods/filetree`, MIT). See [UPSTREAM.md](UPSTREAM.md) for how this fork
tracks its parent, [docs/specs/](docs/specs/) for what is being built next, and
[docs/adr/](docs/adr/) for why the decisions were made.

## Compared with Herdr's own Files and Changes panels

Herdr ships two side panels, `files` and `changes`, wired into its default `main` layout.
Both are **read-only** — Herdr rewrites its own mods on every start — so an editable tree
or a two-column diff cannot be added to them; it has to be a mod of its own. That is what
this one is, and it is why the comparison that matters is against those two, not only
against the upstream `filetree` it forked.

Measured from the shipped code: `files` is 285 lines and `changes` is 331.

| | Herdr `files` + `changes` | `filetree-pro` |
|---|---|---|
| Edit a file in place | — (preview is `readonly: true`) | **yes**, `Ctrl+S` with a snapshot check |
| New file / folder | — | `n` / `Shift+n`, `+` button, right-click menu |
| Rename | — | `F2` or the menu, one item at a time |
| Cut / copy / paste | — | `Ctrl+X` / `Ctrl+C` / `Ctrl+V`, **the system clipboard** — Explorer can paste what you cut here |
| Delete | — | `d`, **to the Recycle Bin** |
| Keyboard-driven list | — (every row is `on_click`) | `j`/`k`, `Enter`, `Space`, `Ctrl+A`, `Shift`+arrows |
| Filter / search | — | one box, across folders not yet opened |
| Stage / unstage | — (commit runs `git add -A`) | per file, in bulk, and only what the action can reach |
| Discard | — | per file, with a confirmation |
| Diff | one column, whole-file | **two columns**, side-by-side, per-pane horizontal scroll |
| Character-level highlighting | — | **yes**, within a changed line |
| History | — | **lane graph**, all branches, refs, paging |
| Commit | `git add -A` then commit | commits what is staged; stages everything only when nothing is |
| Folder list limit | 500 per folder, 5,000 total | 2,000 per folder |

**Nothing on disk is replaced.** Herdr's `files` and `changes` stay exactly where they are;
this is a third panel, and the layout points at it (see [Install](#install)). Both can be
open at once — they read the same folder and the same repository.

## What it adds over upstream

| | upstream `filetree` | `filetree-pro` |
|---|---|---|
| Preview a file | read-only, `readonly: true` | **editable** |
| Save | — | `Ctrl+S`, snapshot-checked write |
| New file | — | `n`, `+` button, right-click menu |
| New folder | — | `Shift+n`, right-click menu |
| Rename | — | `F2`, right-click menu |
| Cut / copy / paste | — | `Ctrl+X` / `Ctrl+C` / `Ctrl+V` on the system clipboard |
| Markdown | rendered | rendered, **`Source`** button for its text |
| Unsaved work | lost when the panel closes | **kept as a draft**, restored on reopen |
| A file changed on disk | you find out on the next save | **noticed**: a clean file follows, a dirty one offers Load / Keep |
| Images | "no text preview" | **drawn in the pane**, with size and path |
| Find in a file | — | `Ctrl+F`, with case / whole word / regex, and replace |
| Several files open | one at a time | **tabs**, with pinning, a `×` on each, `Ctrl+W`, and drag to reorder |
| Tree while a file is open | the tree is replaced | **both on screen**: side by side when the panel is wide, tree above the file when it is narrow |
| Delete | — | `d`, **to the Recycle Bin** |
| Select several | — | `Ctrl`/`Shift`+click, `Ctrl+A` |
| Take a change back | — | `Ctrl+Z`: the last delete (from the Recycle Bin), rename or move, for five minutes |
| Bring files in | — | **Add files…** in the menu (drag from Explorer is wired but unproven — see below) |
| Get a file's path into a terminal | — | **drag the row** — Herdr types the path where you drop it |
| Open in an editor | — | **any launcher in `config.json`**, offered only when a probe finds it installed |
| A folder that is its own repository | the outer repository's marks, so every file inside looks untracked | **its own marks**, and an ignored checkout stays a visible repository |
| Git view | a status line | **Changes tab**: groups, per-file diff, stage / unstage / discard / commit, history |
| What this file changed | — | **a line under the editor**: `+2 −1 · 2 changes`, with `‹` `›` to step to them |

Everything else is upstream's, unchanged: git status colours, `+N −N` line counts,
cross-folder search, Material Icon Theme icons, and the optional Claude Code activity
hook.

Upstream's **Recent** tab is gone. It listed what Claude had read and written, which
only worked with the optional hook registered, and the Changes tab already answers
"what changed here". The branch row moved with it: it now shows in Changes only, where
the branch and its distance from upstream are the point; in the tree it was 60px of a
panel whose job is opening files.

## Install

Copy the mod folder into the Herdr app home:

```powershell
pwsh -File scripts/install.ps1
```

That copies `mods/filetree-pro/` into `~/.config/herdr-app/mods/`, runs
`herdr-app check`, and prints what to add to your layout. Or do it by hand:

```powershell
Copy-Item -Recurse mods/filetree-pro "$HOME/.config/herdr-app/mods/"
herdr-app check "$HOME/.config/herdr-app/mods/filetree-pro"
```

Then put it in a layout block:

```json
{ "id": "files", "type": "block", "content": { "mod": "filetree-pro" } }
```

Or open it beside a terminal:

```sh
herdr-app do pane.split --direction right --mod filetree-pro
```

### The keys it needs

`Ctrl+S` and the four chords in the table under [Keys](#keys) go through `keys.json`, not
through the panel's own key handler — that is what makes them work while the editor has the
keyboard. Merge these into `mod:filetree-pro` in `~/.config/herdr-app/keys.json`:

```json
"mod:filetree-pro": {
  "ctrl-s": "filetree-pro.save",
  "ctrl-shift-e": "filetree-pro.edit",
  "alt-f3": "filetree-pro.next-change",
  "alt-shift-f3": "filetree-pro.prev-change",
  "ctrl-g": "filetree-pro.find-next",
  "ctrl-shift-g": "filetree-pro.find-prev",
  "ctrl-d": "filetree-pro.next-same"
}
```

`install.ps1` does **not** write this file: it is yours, and an existing `keys.json` with your
own chords in it must not be replaced. A chord added while Herdr is running is not picked up —
`herdr-app do app.restart` applies it.

The Markdown chords (`Ctrl+B`, `Ctrl+I`, `` Ctrl+` ``, `Ctrl+/`, `Ctrl+Shift+D`, `Ctrl+K`,
`Ctrl+Alt+X`, `Ctrl+Shift+7/8/9`, `Ctrl+Alt+L`) need **no** entry here: the panel's own key
handler sees them while the editor has the keyboard. So do `Ctrl+F`, `Ctrl+W`, `Ctrl+Z` (take
back the last change, when the tree has the keyboard) and the tree's single-letter keys. The
seven above are the ones that must work *from anywhere*, which is what `keys.json` buys.

### The icons it needs

The tree draws its file and folder icons from the **`file-icons`** mod
(`mods/file-icons/icons/`). Install it too — from the upstream repo:

```sh
cp -R filetree/mods/file-icons ~/.config/herdr-app/mods/
```

Without it the tree still works; rows just show blank icons.

## Keys

The tree and the open file are **on screen at once**. When the panel is at least 560 px
wide they sit side by side; below that — including the shipped 320 px panel — the tree is
on top and the file below, with a bar between them you can drag. Either half keeps at least
120 px, so neither can be dragged away.

That is what makes a second tab reachable: the tree stays clickable while a file is open, so
a second double-click adds a second tab instead of replacing the first. `Esc` and `←` put
the keyboard back on the tree rather than closing the file.

**One click previews, a second keeps.** A plain click on a file opens it in a *temporary*
tab — drawn in italics — and the next plain click on another file reuses that tab instead of
adding one. Double-click, `Enter` and `p` open it for good, and so does typing in it, pinning
it, or double-clicking its tab. A `Ctrl`-click or `Shift`-click is a selection gesture and
opens nothing. If `config.json`'s `open` hands files to an external program, one click still
only moves the cursor.

**Right-click a tab** for Close, Pin/Unpin, Close Others, Close to the Right and Close All.
The bulk closes act on the tab you right-clicked, not the one showing, and they skip pinned
tabs — which is what pinning is for. Dirty tabs are asked about one at a time, and `Cancel`
stops the rest of the run.

**Drag a tab to move it.** The strip reorders as the pointer passes a neighbour's midpoint, so
what is on screen is the order you are choosing. A drag stays inside its own group: pinned tabs
are first and dragging one never unpins it, because pinning is a state the menu sets, not
something a drag decides. A plain click still only opens the tab — the reorder is decided by
where the pointer is, so a click that does not move crosses no midpoint and changes nothing.

**A row can be dragged out, but not within.** Dragging a row onto a terminal types its path
there — Herdr owns that gesture, and it works for a file and for a folder. Moving a file onto
another folder in the tree is **Cut → Paste**, not a drag, and that asymmetry is a constraint
rather than an oversight: the tree is a `v_virtual_list`, whose renderer may not register a
pointer handler or keep state between frames, and a move needs a press, a move and a release
tracked across rows. Upstream `file-explorer` can drag within its tree because it builds every
row on every frame; this panel gives that up for a list that stays fast in a folder with
thousands of entries. Spec `0056` has the three alternatives and why each was refused.

**Files dragged in from Explorer are wired but unproven.** The tree's container registers
`on_drop` and copies what arrives through the same path `Add files…` uses, so if the host
delivers the event it works. It has not been confirmed with a real drop: a synthesised drag
never starts an OLE drag at all (no drag ghost), so the gesture cannot be reproduced from
here. Use `Add files…` if a drop does nothing. Spec `0058` has the details.

**A folder that is its own repository is marked by *that* repository.** A vendored package, a
worktree, or a folder that is simply its own project: its rows show its own status, not the
outer repository's — which would otherwise call the whole folder untracked and mark every
tracked file inside it as new. A nested checkout that the outer repository **ignores** is drawn
with a faded name and icon (the outer repository does ignore it, and that is worth knowing)
but a **full-colour badge**, so it reads as "a repository that happens to be ignored" rather
than as "ignored". The badge's `⊘` is not drawn for such a folder.

Two limits, both deliberate: a nested checkout is asked about when its folder is **expanded**,
so a folded one shows the outer marks until then (one `git` process per folded candidate on
every listing was measured at 71 ms each); and the **Changes** tab stays the outermost
repository's, so a file inside a nested checkout still diffs against the outer `HEAD`. Spec
`0059` has both decisions and why.

**An open file follows the disk.** The panel watches the folder, so a file rewritten by an
agent, a `git checkout` or another editor is noticed without polling. A file with **no unsaved
changes** just updates. A file with unsaved changes gets a bar above the text — `Load the file`
takes the disk's version, `Keep my text` keeps yours and makes the next save replace what is
there instead of being refused. A file deleted underneath an open tab goes read-only and says
so.

**The tab strip belongs to the file half**, not to the panel: it is the first row above the
editor, so it is always next to what it names. In the wide layout it sits inside the right
column only, and the tree column has no tab row above it.

**It is drawn for one file too**, with its `×`: that is the visible way to close,
and it is the only one, since `Esc` no longer closes. Every tab has its own `×`, not just the
active one. The `‹` `›` arrows appear once there is a second tab, because stepping a list of
one does nothing; they sit outside the scrolling row so they cannot scroll away. A dirty
tab's `×` — like `Ctrl+W` — asks Save / Discard / Cancel first.

Two open files with the same name get the shortest parent that tells them apart
(`src/index.ts` next to `lib/index.ts`), and the same path on two machines gets the machine's
name as well.

While a file is open:

| Key | What |
|---|---|
| `e` / `✎` | take the keyboard (Markdown opens as source first) |
| `Ctrl+S` | save |
| `Ctrl+F` | find in this file; `Ctrl+Alt+F` also replaces |
| `Ctrl+G` / `Ctrl+Shift+G` | next / previous find match, from the keyboard |
| `Ctrl+D` | select the next place the selection appears (wraps at the end) |
| `Alt+F3` / `Alt+Shift+F3` | next / previous change against `HEAD`, from the keyboard |
| `‹` `›` (under the editor) | step to the previous / next change against `HEAD` |
| `Ctrl+W` | close this tab; a dirty one asks Save / Discard / Cancel |
| `Ctrl+/` | comment or uncomment the selected lines |
| `Ctrl+Shift+D` | duplicate the selected lines below |
| `Ctrl+B` / `Ctrl+I` | **bold** / *italic* around the selection, in Markdown |
| `Ctrl+Alt+X` | ~~strikethrough~~ around the selection, in Markdown |
| `Ctrl+K` | turn the selection into a `[text](url)` link, in Markdown |
| `Ctrl+Shift+7` / `8` / `9` | bulleted / numbered / task list, in Markdown; pressing again undoes it, and a task ticks |
| `Ctrl+Alt+L` | open the `http(s)` address under the caret in the browser |
| `` Ctrl+` `` | `code` around the selection, in Markdown |
| `(` `[` `{` `"` `'` | with text selected, wrap it in the pair instead of replacing it |
| `Enter` | in a Markdown list, continue it (`-`, `*`, `+`, `1.`, `- [ ]`); on an empty item, end it |
| tab `×` | close that tab; the same guard |
| tab strip `‹` `›` | previous / next tab (shown from the second tab on) |
| `w` | wrap long lines, or scroll them sideways; remembered |
| `Esc` | leave the editor and put the keyboard back on the tree — the file stays open |
| `r` / `↺` | reload from disk |
| `o` / `↗` | open in the default app |
| `n` / `Shift+n` / `+` | new file / new folder, beside the open file |
| `d` / `⌫` | delete this file |

While the tree has the keyboard:

| Key | What |
|---|---|
| `n` | new file |
| `Shift+n` | new folder |
| `F2` | rename the row under the cursor |
| `Ctrl`+`X` / `Ctrl`+`C` | cut / copy the selection to the system clipboard |
| `Ctrl`+`V` | paste into the folder under the cursor |
| `d` | delete the selection (all marked rows, else the cursor) |
| `Ctrl`+`A` | select everything in the list |
| `Shift`+`↑` `↓` | grow the selection |
| `j` `k` / arrows | move |
| `Enter` | open a file, toggle a folder |
| `/` | filter (searches folders you haven't opened) |
| `.` | toggle dotfiles |
| `1` `2` | Files / Changes |
| `p` | preview |
| `y` / `Y` | copy relative / absolute path |
| `a` | send `@path` to the agent in this tab |
| `Ctrl`+`Z` | take back the last delete, rename or move (five minutes; the tree has the keyboard) |

Right-click a row for the menu: New file here, New folder here, Preview, Open in
default app, Show in folder, Copy path, **Cut**, **Copy**, **Rename…**, **Paste**, **Add
files…**, Send to agent, Delete. The menu answers `↑` `↓`, `Enter` and `Esc` as well as the
mouse. The **Changes** view has
its own menu, built the way Git Graph's is: a commit offers Add commit to chat and the
two copy items; a file inside a commit offers Open file at this commit, Copy relative path
and Add to chat; a changed file offers Stage or Unstage, Discard…, Open file, Copy
relative path and Add to chat. Nothing there repeats what a click already does — there is
no "Open changes" or "View diff" — and nothing rewrites history: no checkout, branch, tag,
cherry-pick or reset.

## What this file changed

With a file open in a git folder, a line under the editor says how the file differs from
the last commit:

```
+2 −1  2 changes                    ‹ ›
```

`+N` is lines added, `−N` lines removed, and the count is how many separate places changed.
`‹` and `›` step to the previous and next one, wrapping round; the caret lands on the change
and the editor scrolls to it. The numbers are `HEAD` against **what is on screen**, so a
buffer you have not saved yet already shows its changes — that is the useful answer while
typing, and it is what the marks are for.

There is no shortcut for the arrows, and that is not an oversight: a chord the editor does
not swallow is hard to find (see Limits), and the two buttons are the control the tab strip
already uses for the same reason.

The line is hidden when there is nothing to compare with — a folder outside git, a file on
another machine, a commit's own version, an image, or a file over 400 KB. `+0 −0` would say
"no differences" when the truth is "no way to know".

## Rename, cut, copy and paste

`F2` renames the row under the cursor; the menu's **Rename…** does the same. The dialog
opens with the current name selected, so typing replaces it, and `Enter` renames.

- A rename is a filesystem move (`cmd /c move` on Windows, `mv` elsewhere), not `git mv`:
  git finds the rename by content, and `git mv` refuses an untracked file.
- The tree, the marks, the cursor and an open editor all follow the new path — an editor
  that had the file open stays on it, with its snapshot still valid.
- Only one row at a time: "rename these three" has no single new name to ask for.

`Ctrl+X` / `Ctrl+C` put the selection on the **system clipboard**, so pasting in Explorer
moves or copies the actual files. The paths also go on the text clipboard, so pasting into
a terminal or an editor gives the paths. Both formats are written on every copy.

`Ctrl+V` pastes into the folder under the cursor (or beside the file under it, or into the
open file's folder). A name already taken becomes `name (2).ext`, then `(3)`. A **cut** is
spent by pasting: the clipboard is rewritten as a copy of what landed, so a second paste
duplicates instead of moving something that is no longer there.

Successful path and file copy, cut, and paste actions are silent; failures still show a
notification. A multi-item paste is **one process** for the whole batch rather than one per
file, which is what makes pasting twenty files feel instant instead of two seconds.

- Only paths **inside this folder** are pasted. A file from elsewhere would need a decision
  about where its folder goes, and that is a drag-and-drop question, not a paste one.
- **Local folders only.** The system file clipboard holds local paths; on a folder on
  another machine the cut and copy items say so instead of writing paths that cannot work.
- A **folder** is copied as a tree, whether or not it is expanded in the panel. The choice
  between copying a file and copying a tree is made by looking at the path, not at what is
  on screen — asking the tree once made a collapsed folder be copied as a single file.
- Windows reports some paths in long form (`\\?\C:\...`) and the clipboard can hand back a
  path in a different case. Both are recognised as the same file, because on Windows they
  are. On a Linux or macOS folder, case is still significant.
- If the target folder cannot be read, the paste says so and does nothing. It used to
  proceed with no known names and then collide, which read as "a file of that name already
  exists".

## Changes

The **Changes** tab (`2`) is a git view for the folder you are in: what changed, the
diff of the file you pick, and the four actions you need without leaving the panel.Every key below is also a button in the panel, so the strip under the list that used to
list them is gone — it only says `N selected` when more than one row is marked.

| Key | What |
|---|---|
| `s` | stage the selection |
| `u` | unstage the selection |
| `x` | discard the selection's changes (asks first) |
| `c` | focus the commit message box; `Enter` there commits |
| `l` | fold or unfold the history |
| `a` | all branches / current branch |
| `Shift+A` | include remote branches |
| `r` | re-read the working tree |
| `Enter` | open the file itself |
| `Esc` | back to the working tree, then clear the selection |

Files are shown as a **file tree**, the way Git Graph's commit details draws them: folders
before files, a chain of folders holding one folder collapses into one row (`docs/specs`),
and each folder carries the whole subtree's count and `+A −D`. Click a folder (or press
`Enter` / `Space` on it) to fold it. A file row is just its name — the folder is the row
above, so repeating the directory would only push the name off the edge of a narrow panel.

The status letter sits on the **right**, beside `+A −D`. Its colour says which side of the
index the row is on: green staged, yellow not, red a delete or a conflict. A file that is
both staged and changed (`MM`) appears twice, because the two halves are different diffs —
the staged row has a **green dot** before its name. Picking a row shows its diff below: a
hunk header, line numbers, `−` lines red, `+` lines green. A panel at least 560px wide
draws the diff as two columns; each column scrolls sideways on its own, with the same
scrollbar the rest of the app uses, while the pair scrolls up and down as one.

A **conflicted** file shows our side against theirs, not git's combined diff: the two blobs
are compared directly (`ours :2: ← → theirs :3:` above the hunk), so the line numbers are
real and the conflict markers do not appear with an extra `+`. When one side deleted the
file, the base is compared against the side that survived.

The **working tree comes first**, above the history: it is what the tab is opened for, and
the commit box is right below it.

**Stage and unstage** act on every marked row, else the cursor. Both are undoable, so
neither asks. **Discard** is the destructive one: it puts the file back the way the last
commit has it, and **keeps what it removed as a stash**, so `Ctrl+Z` brings the change back —
including the staged half of a file that was both staged and modified. A file git has never
seen goes to the Recycle Bin instead. It always asks first.

**Selecting several**: `Ctrl`+click adds or removes one file, `Shift`+click takes a range
from the last plain click, `Ctrl+A` marks them all. With two or more marked, the footer
says `N selected` and names both gestures. A stage or unstage keeps the selection — the
marked files stay marked on the side they moved to — so marking three files, staging them
and committing commits all three.

**Commit** commits what is staged; with nothing staged it stages everything, the way
the stock Changes panel does. The button says how many files that is — `Commit 3 files` —
and after a commit, with nothing typed and a branch ahead of its upstream, it becomes
`Push ↑1` and pushes instead. The message box is one line — a commit subject. A body
belongs in `git commit -v` or the terminal.

**It refuses while git is mid-operation.** A merge, rebase, cherry-pick or revert in
progress, or a detached HEAD, and the Commit button answers with what to do instead —
`run \`git rebase --continue\``. Committing during a rebase would swallow the message of
the commit being replayed, and `git rebase --continue` would then report success over it;
during a merge it would replace the `Merge branch '…'` git prepared. The panel cannot know
which message you meant, so it hands the decision back rather than guessing.

**When git fails, the panel says why**, in its own bar above the list — one line, git's own
`fatal:` sentence, without the `hint:` tutorial around it. That bar used to be drawn only
when the list was empty, which is exactly when nothing had failed yet. It stays until the
next write: a refresh does not wipe it, so a failure is still there when you look back. A
failed *history* read is separate: it clears on the next successful read, and a repository
with no commit yet is not a failure — it shows an empty History, not `fatal: your current
branch … does not have any commits yet`.

**The list is a snapshot, and a write checks it is still current.** The panel re-reads every
10 seconds. In between, a `git checkout`, `reset` or rebase in a terminal makes the rows
describe a repository that no longer exists — a stage then acts on a same-named file in
another history, and a commit lands on a branch nobody was looking at. So before a write the
panel asks git for HEAD's sha and compares: stage, unstage and discard care about the
history; commit and push also check the branch, because two branches can point at one commit
and a commit there goes to the branch you were not looking at. A mismatch is refused with
`HEAD moved · the list was read at a1b2c3d · refresh to see the new one` — it does not
refresh and retry, because a check that silently catches up is no check at all. `r` is the
way forward, and it is your decision.

**Fetch, Pull, Push** are the branch row's own numbers, made clickable: `↑2` pushes, `↓1`
pulls, `⟳` fetches. The digits were already there, so the buttons cost no width. Fetch is a
separate glyph because `↓` disappears when there is nothing to pull — and finding out whether
there is something is exactly what a fetch is for. It is hidden below 280px, where the row
has no room left.

The `↓n` tooltip says what the click will do, and when both sides moved it says the branches
have diverged and the panel does not merge — before the click, not after. The button stays
clickable: you may want to see git say it.

Fetch prunes deleted remote branches and skips tags; Pull is `--ff-only` and **never
merges**; Push sets the upstream on a branch that has none, and only then. A repository with
no remote says `No remote configured` rather than pretending it fetched something.

All three run with `-c credential.interactive=false`, which is the difference between a
second and a hang: a 401 with Git Credential Manager configured opens a GUI login window
that `GIT_TERMINAL_PROMPT=0` does not stop. They also carry a 20-second timeout, and only
one runs per repository at a time even with the panel open twice.

A branch that has a remote shows one pill with two halves: the branch, then **where** it
is (`master | origin`). The commit you are on is **tinted in its lane colour** with a medium subject, so "where am
I" survives a list of 300. Picking a commit shows who wrote it: subject, `author · age`,
the message body (up to four lines), and `n files · +A −D` above the file list.

**History** is a fold of this view, not a mode: it lists commits with a **lane graph**
down the left, the way VS Code's Git Graph draws one. `All` in the filter box reads every
branch, tag and remote-tracking branch, so an unmerged branch is visible; 300 commits at a
time, more as you scroll. Each row carries its **ref pills** —
the checked-out branch filled, tags in yellow, and a remote folded onto its branch as
`main origin/main`; the pills share the row with the subject, capped at about half the
width so a commit with many branches cannot push the subject off. Beside the graph is the
**author's initials in a circle**, coloured from a hash of the name, so one person is the
same colour in every repository and their commits are findable without reading the names.
The sha is not a column — it is in the row's tooltip and in the commit's own header. On top
sits `* Uncommitted changes (n)` when the tree is dirty;
pressing it opens the Working tree fold rather than a second copy of the same files. Each commit
sits on a lane and lanes keep their colour down the page so a branch is one line to
follow. The checked-out commit is a **ring**; a merge is read from its curve, which
crosses to the lane its other parent took. The geometry — lane pitch, node size, line
width, the twelve colours starting at blue, and the shape of the bend (vertical where it
leaves a lane and where it joins one, a whole row to cross) — is VS Code Git Graph's own. A branch that
merges back closes a **loop**: its line bends into the commit it joins, in the branch's own
colour, instead of stopping at the row. Picking a
commit shows its files inside the fold, with the working tree still listed below it;
`Esc` or the breadcrumb goes back to the log. Both the log and a commit are read-only:
no stage or commit buttons there.

The log loads when the tab does, so the history is there without a key. `l` folds it
away when the changes need the room. A folded History is not re-read on the ten-second
refresh — only when `HEAD` moves — so a fold left closed costs no git process; unfolding
reads it again.

**Folds.** History and Working tree each fold to their title bar — click the title, or
put the cursor on it and press `Enter` or `Space`. Folding is how a narrow panel gets
read: fold History to work through a long list of changes, fold the changes to read the
history, fold both to give the diff the panel.

**The diff's height.** It takes whatever the list does not use, so a short history hands
it most of the panel and a long one keeps it at 320px. **Drag the `Diff` bar** to set a
height yourself; the right side then reads `<n>px`. **Double-click** it to go back to
automatic. The drag keeps following the pointer past the bar and past the panel, and
every new file starts at its first line.

The lanes come from the log's parents, not from `git log --graph`: the commits stay in
`git log`'s order (newest first) and the graph is computed beside it, so a merge's row
is where its date puts it rather than where a topological sort would. That is what Git
Graph does too, and it keeps the list sortable by the other columns.

Diff colours are tints, not syntax highlighting. gitview gets per-line colouring from
its own Rust binary (syntect); this mod is pure JavaScript and has no tokenizer, so it
tints the side (`+` green, `−` red) and leaves the text in the theme's foreground.
That reads better at 12px anyway, and it costs nothing on a 1,500-line diff.

## Copy text out of a file

Select text in the preview and right-click it:

| Row | What it does |
|---|---|
| **Copy** | puts the selection on the clipboard |
| **Select all** | selects the whole file (source view only) |
| **Find…** | opens the find bar (source view only) |

**Copy** is dim with nothing selected rather than missing, so the row is where the
gesture is discovered. Drag to select, or double-click a word. A rendered Markdown
file offers **Copy** alone: its text view has no programmatic "select all", and a row
that named something it could not do would be worse than one row fewer.

`Ctrl+C` works too, once the editor has the keyboard — which is what a click in the
text now gives it. Before this, every press in the panel took the keyboard back, so a
drag selected nothing and `Ctrl+C` after a double-click did nothing.

**Select all** leaves the whole file visibly highlighted and puts the keyboard in the
editor, so `Ctrl+C` copies it straight away. The highlight is drawn only while the
editor has the keyboard, which is why the row takes it: a selection you cannot see
looks like no selection. The keyboard goes **straight to the editor** — the tree half
does not flash first — and the whole thing lands within a frame of the press.

**Find…** puts the keyboard in the query box, and while it is there the letters are the
query's — `d` types a `d` rather than deleting the file. `Ctrl+F` closes the bar,
`Esc` gives the text back, `Ctrl+S` saves.

## Select several

| Do this | To |
|---|---|
| `Ctrl`+click (`Cmd` on macOS) | add or remove one row |
| `Shift`+click | take the range from the last row you clicked |
| `Shift`+`↑` `↓` | grow the selection with the keyboard |
| `Ctrl`+`A` | select everything in the list |
| `Esc` | clear the selection |

Marked rows keep a tint, and the footer reads `N selected`. A plain click clears the
set. Right-clicking a marked row acts on the whole selection; right-clicking outside
it acts on the row under the pointer.

## Delete

`d`, the right-click menu's **Delete**, or the `⌫` in the file-open header. A
confirm dialog names what will go before anything happens; `Esc` cancels, `Enter`
confirms.

- **Recoverable.** On Windows the file goes to the Recycle Bin and on macOS to the
  Trash, so a mis-aimed Delete can be undone from there.
- A folder goes with everything in it — the dialog says "Delete this folder?".
- A symlink is removed as a link; the folder it points at is left alone.
- Deleting the file you are reading closes the preview and returns to the tree.
- The rows leave the tree **the moment you confirm**, before the Recycle Bin call finishes.
  That call needs a PowerShell process and takes ~400 ms, so waiting for it would be a
  visible pause for no reason; the notification arrives when it does.

**Several at once.** With rows selected, `d` asks `Delete N items?`, lists the first
three, and deletes them in **one** Recycle Bin pass: a single PowerShell process handles
the whole list, so ten files cost one process start instead of ten. A folder that holds
another selected path is dropped from the list, since deleting the parent takes the child
anyway. If one fails the rest still go, and a notification names what did not.

**On a folder on another machine** there is no Recycle Bin to use, so the delete is
permanent. The dialog says so before you confirm.

## New file / new folder

The dialog takes a name; `/` makes the folders on the way, so `src/lib/x.ts`
creates both directories and the file in one step.

- A **folder** selected in the tree is where the new thing goes; a **file** (or
  nothing) puts it beside, in that file's folder.
- **With a file open in the editor**, the new thing goes in that file's folder and
  the tree shows it. `n`, `Shift+n` and the header's `+` all work there, so you don't have
  to leave the file first. Unsaved edits are kept as a draft
  when the file closes, so creating something never asks you to save first.
- A new file opens in the editor with the caret in it, ready to type — no extra click on
  the pencil. The editor is given the keyboard by the same task that opened the file,
  because a `cx` captured in `render()` is dead by the time that task resumes.
- An existing name is refused — `"new.ts" is already there` — and **nothing is
  emptied**. The check happens before the write, because
  `writeTextFile(path, "", null)` answers a duplicate with a "changed outside
  Herdr" message that would mislead here.

## Limits

- **No move-line command.** Every chord with an arrow key — `Alt+↑`, `Alt+Shift+↓`,
  `Ctrl+Alt+↓` — is consumed by the editor before the mod sees it (measured, not assumed), and
  `Ctrl`+a letter is the only shape that gets through. Cut and paste moves a line. **Duplicate**
  does exist, on `Ctrl+Shift+D`.
- **No heading shortcuts.** `Ctrl+1`…`Ctrl+6` are the app's tab selector, and a mod never
  receives a chord the app already binds.
- **Comments need an extension that names a language.** `.txt` and Markdown get nothing
  rather than a guessed `#`. Markdown is refused on purpose: `<!-- -->` inside it renders as
  nothing, so "commenting" would change what the document says.
- **No right-side change ruler.** `EditorState` has no `scroll_offset()` and no `reveal`, so a
  strip beside the text cannot show where the viewport is — it would be a map with no "you are
  here". On a 3000-line file in a 300px panel the marks also collapse into a few pixels. The
  line under the editor says the same thing in words, and can be read.
- **No keyboard shortcut for stepping changes.** Measured: no chord with an arrow key reaches
  a mod while the editor has the keyboard, and the `Ctrl`+letter combinations worth using are
  taken. The two arrows are clicked, like the tab strip's own.
- **A rename from a terminal is not followed.** `mv` reaches the panel as "the old path went
  away", so an open tab says the file is no longer on disk instead of following it. The panel's
  own rename dialog does re-key the tab. Following an external rename means guessing which new
  path is the old one, and a wrong guess moves your editor to the wrong file.
- **A pin survives `Close All`, not a restart.** The open documents live on `globalThis` and
  go with the process, so the strip starts empty every time. Persisting it means persisting
  paths and their order.
- **Local only.** `writeTextFile` is local, so a folder on another machine opens
  read-only and the header says `read-only`. Remote browsing, git status and
  preview all still work.
- **Text and images.** A PNG, JPEG, GIF, WebP, BMP, ICO or AVIF opens as a picture, with
  its size and path under it. Every other binary file (a NUL byte and no image extension)
  is reported as binary and not previewed or edited. **SVG is text**, and previews as
  source. **No PDF or CSV table.**
- **HTML inside Markdown shows as tags.** The preview renders Markdown, not the HTML in it,
  so `<br>`, `<img>` and a `<details>` block appear as text. That is deliberate: a
  half-rendered tag is harder to read than a visible one, and it is what `file-editor` does.
- **A tab is about 2.4 columns wide.** The editor's renderer picks the width of a `\t`
  itself; a mod cannot set it. So a tab-indented file gets the right `tab_size` and
  `hard_tabs` — and therefore the right indentation when you press `Tab` — but its
  indent guides line up with the renderer's width, not with eight columns. This is the
  stock renderer's behaviour, not a choice made here.
- **400 KB.** A larger file is cut at 400,000 characters for preview and opens
  read-only, since a truncated read can't be saved back safely.
- **Folder sizes** are off on Windows: `du` isn't there. **File sizes** work everywhere
  and arrive a moment after the names, because the fast listing carries names only.
- **No date column.** It cost a second process per folder and was removed for that.
  `Σ` now toggles sizes only.
- **Drafts are capped.** One per path, kept while the text differs from the file, written
  400 ms after typing stops. Up to 40 drafts, 256 KB each; past either the oldest go.
  They are **plain text** in Herdr's own storage, exactly as `prefs` is — a secret typed
  into a file and not saved is a secret in a file on disk.
- **No draft for a read-only file.** A commit's version, a truncated read and a folder on
  another machine have nothing to write back to, so nothing is kept for them.
- **Images: 50 MB, and no zoom.** A picture over 50 MB is refused with its size named, and
  the file is copied into the mod's own `data/preview/` first — `image()` only reads from
  the application's folder, not from anywhere on disk. Images in a folder on another
  machine cannot be shown at all. There is no pan or zoom; the picture is fitted to the
  pane.
- **At most 20 open files.** Each holds an `EditorState`; past twenty the least recently
  used unpinned tab is closed, through the guard if it is dirty. Stated here because a
  silent eviction would be a surprise.
- **A reload keeps the text, not the undo history.** Saving the mod reloads it, and a reload
  rebuilds every open editor from the text it was holding — so nothing typed is lost, but
  `Ctrl+Z` cannot go back past the reload, and the caret returns to the top. The state itself
  cannot be carried: the host frees it when the view goes away.
- **No split view of two files.** The diff already uses both halves of the panel. Two files
  side by side is what a dedicated editor pane is for.

## Configuration

`config.json` in the mod folder, read once at start. Same keys as upstream:

| Key | Values | Default |
|---|---|---|
| `activity` | `reads and writes`, `writes`, `reads`, `none` | `reads and writes` |
| `follow` | `true`: open folders and scroll to Claude's activity | `true` |
| `column` | `size` shows sizes at start; anything else hides them (the date column is gone) | `date` |
| `open` | `preview`, `""` (default app), or a command with `{path}` / `{dir}` | `preview` |

`open: "preview"` now means "open in the built-in editor". Set `""` to send
double-click to the system's default app instead.

## Claude Code activity (optional)

Upstream's `bridge.ts` hook still works and is unchanged. It writes tool activity
to `~/.local/state/herdr-filetree/activity.jsonl`, which both mods read. To enable
it, register the hook in `~/.claude/settings.json` — see
[UPSTREAM.md](UPSTREAM.md#claude-activity-hook) for the exact JSON.

Without it, everything else works. The tree's flash highlights and the branch row's
git chip are what it feeds; no view depends on it.

## What it runs and reads

Same as upstream, plus nothing new:

- `git` (read-only: `--no-optional-locks`, no index refresh), `sh` / PowerShell
  for listing, `du` for sizes, and `open` / `xdg-open` / `Invoke-Item` to open files.
- The search index is walked with `readdir` in-process (a few ms); the `find` / PowerShell
  walk is kept as the fallback for a folder the host refuses to read or one on another
  machine. A folder listing is native for the same reason.
- One `git status` answers both the Files and the Changes view, and one PowerShell process
  sizes every visible folder at once.
- New here: `mkdir` (or `[System.IO.Directory]::CreateDirectory` on Windows) to
  create folders.
- Reads the project folder it shows, `~/.local/state/herdr-filetree/activity.jsonl`,
  and its own `config.json`. **No network access.**

## Development

```sh
pwsh -File scripts/install.ps1        # copy into the app home and check
pwsh -File scripts/sync-upstream.ps1  # see what upstream changed
pwsh -File scripts/package.ps1        # build dist/filetree-pro-<version>.zip
```

The mod folder is the source of truth; `install.ps1` copies it into
`~/.config/herdr-app/mods/` and Herdr hot-reloads it.

Work starts with a spec in `docs/specs/`, not with code — see [AGENTS.md](AGENTS.md).

## Licence

MIT, as upstream. `LICENSE` carries cybertron288's copyright; the Material Icon
Theme licence ships in `LICENSE-material-icon-theme.txt`.
