# Tracking upstream `filetree`

This mod is a fork of `filetree` in
[cybertron288/herdr-mods](https://github.com/cybertron288/herdr-mods), path
`filetree/mods/filetree`. Upstream is the source of truth for everything except the
editing and file-creation features; when it fixes a bug in git parsing or folder
listing, we want that fix.

## What we forked from

| | |
|---|---|
| Repo | `https://github.com/cybertron288/herdr-mods` |
| Path | `filetree/mods/filetree` |
| Version | `0.1.18` |
| Commit | `34e7c3348e954fd0a1147b846898db8c3e37e526` (2026-11-03) |

`mod.json` records the same in `forked_from`.

## How far we've diverged

Only **two files** differ from upstream:

| File | Why |
|---|---|
| `main.js` | editing, saving, file creation, rename, cut/copy/paste, the Changes view, the lane graph |
| `mod.json` | `title`, `forked_from` instead of `cloned_from`, and a `palette` list (spec 0054) |

Everything else — `icons.js`, `bridge.ts`, `config.json`, the SVGs, the Material
Icon Theme licence — is upstream's, byte for byte. Keep it that way: the smaller
the diff, the cheaper every future sync.

## Checking for upstream changes

```powershell
pwsh -File scripts/sync-upstream.ps1
```

It shallow-clones upstream into a temp folder and diffs `filetree/mods/filetree`
against `mods/filetree-pro/`, skipping files Herdr generates (`gpui-kit.d.ts`,
`jsconfig.json`). Output tells you which upstream files moved and whether our
`main.js` still applies cleanly.

## Bringing a change across

`main.js` is the only file where the two diverge, so it's the only one that needs a
merge. Our additions are deliberately kept in **contiguous blocks** so a
three-way merge has something to work with:

1. `makeDir()`, `splitName()`, `removePath()` — new top-level helpers after `psQuote`
2. `initDialog()`, `create()`, `renderDialog()` — one block before `renderMenu()`
3. `initConfirm()`, `remove()`, `renderConfirm()` — the delete dialog, after `renderDialog()`
4. `save()`, `edit()` — inside the preview section
5. `newThing()`, `deleteThing()`, `deleteSelected()`, `targets()`, `forget()`, `revealCreated()` — next to `openMenu()`
6. key branches — `n` (tree **and** with a file open), `d`, `e`, `r`, `Ctrl+S`
7. header buttons — `+`, `Source`, `Save`, `✎`, `↺`, `⌫`
8. the `created` / `deleted` blocks in `render()` and one `nextCommand()` loop in `init()`
9. multi-select — `this.marks` / `this.anchor` / `pressMods`, the modifier capture on
   the list **wrapper**, `move(..., extend)`, and the tint in `row()`
10. the Changes view — `VIEWS` entry, `emptyChg()`, `SECTION` / `sectionsOf()` /
    `letterOf()` / `changeRows()`, `diffRows()` / `diffTint()`, `keyOf()`, and the
    `readChanges()` / `showDiff()` / `gitAct()` / `commit()` / `readLog()` /
    `showCommit()` / `showCommitDiff()` methods; `row()` dispatches to
    `sectionRow()` / `changeRow()` / `logRow()`; `render()` adds `diffPanel()` and
    `commitBar()`; `remove()` grew the `discard` branch; `git.xy` is new
11. the lane graph — `LANE_W` / `NODE_R` / `LANE_TONES`, `buildGraph()`, `laneX()` /
    `gwOf()` / `laneColor()`, `parentsOf()`, and `laneGraph()`; `readLog()` asks for
    `%p` and stores `chg.graph`. `buildGraph()` frees every other lane still waiting
    for the commit it just drew (two branches converging on one parent leave that
    parent in two slots, and `at()` only finds the first). A bend is a **union of 2px
    discs** along `curvePoints()` (spec 0082) rather than a stack of vertical boxes — a
    stack is a staircase however many steps it has — and it spans a **full row**: each row
    carries `bands` from the previous dot to its own and draws them overflowing upward, so
    `through` is gone and a bend is not squeezed into 13px (spec 0083). The bend is Git
    Graph's `0.8 × the fall`, and samples are spaced by arc length, not by `t`. `LANE_W`
    12 → 16,
    `NODE_R` 3.4 → 4, a new `LINE_W` / `HALO_W`, `LANE_TONES` is Git Graph's twelve hex
    values instead of six theme keys, `laneX()` leads in a whole lane, `laneGraph()`
    takes `here` and rings HEAD rather than a merge, and every segment is painted twice
    (halo, then colour; a curve lays all its halos down before any of its ink, and the
    vertical a curve branches from is painted around it so its halo cannot notch the
    lane). `buildGraph()` reads `bands` from a `before` snapshot and resolves each one's
    source lane — the merge that claimed the lane, the lane arriving at this row's dot,
    or the lane itself — and `readLog()` always passes `--remotes` with `All` — there is
    no `Rmt` button and no `logScope.remotes`
12. the graph's scope and labels — `LOG_PAGE` / `REF_MAX`, `parseRefs()`, `refPills()`,
    `refPill()`, `moreRow()`, `scopeBtn()`, `setLogScope()`, `loadMoreLog()`, the
    `logScope` / `logLimit` / `moreAsked` fields, the `--branches --tags [--remotes]
    --decorate=full` arguments and the `%D` field in `readLog()`, the uncommitted
    pseudo-commit and the `log:more` row in `changeRowsFiltered()`, the `r.more` /
    `r.dirty` branches in `row()` and `press()`, the `a` / `Shift+A` keys, the `here`
    tint in `logRow()`, and `commitMeta()` with the `%an%x1f%ae%x1f%ar%x1f%P%x1f%B`
    read in `showCommit()`. `refPill()`'s remote half reads the remote's own name
    (`origin/master` → `origin`), where upstream's is the branch name repeated
13. folds and the draggable diff — `this.folded` / `this.diffH` / `this.diffDrag` /
    `this.diffActual` / `this.height`, `DIFF_DEFAULT` / `CHROME_H`, `foldRow()`,
    `diffArea()` / `diffAutoHeight()` / `clampDiffH()` / `moveDiffDrag()` /
    `endDiffDrag()`, `this.diffScroll`, the `fold:history` / `fold:work` rows in
    `changeRowsFiltered()`, the `r.fold` branches in `row()` / `press()` / `keys()`;
    `diffPanel(t, R)` (no `fixed` argument), the root's `on_mouse_move` /
    `on_mouse_up` / `on_hover` for the drag, `this.diffX` (a `ScrollHandle` on the
    horizontal scroll area), the wrapper's explicit `.w(need)` rather than
    `w_full().min_w()`, and `setView()` / `refresh()` loading the log
14. fast listing — the `readdir` import and the native fast path in `listDir()`,
    `pumpSizes()` split into `pumpFileSizes()` / `pumpDirSizes()` and
    `this.sizedDirs`, `open()` loading ancestors with `Promise.all`,
    `refresh(cx, dirs)` and the `this.again` queue keeping its scope, `changed()`
    narrowing the reload to the folders the watch named, and `relTo()` stripping the
    `\\?\` long-path prefix; `stamp()` and `MONTHS` are deleted and the date column
    with them
15. the diff's scrollers and bars — `BAR` / `splitPaneW()` (spec 0081), and in
    `diffPanel()` the `ft-diff-x` scroller is closed **before**
    `Scrollbar.vertical("ft-diff")` / `Scrollbar.horizontal("ft-diff-x")`, so both are
    siblings of the scroller rather than children of its content (a bar inside it
    translated with the content and drifted). The content wrapper also carries
    `on_scroll_wheel((_e, cx) => cx.stop_propagation())`, so the wheel scrolls the rows
    and does not reach the x-scroller: sideways movement is the bar's job alone. The
    wide view is two real scrollers, one per column (`ft-diff-l` / `ft-diff-r`), each
    with its own `Scrollbar.horizontal`; the two `v_virtual_list`s share `this.diffScroll`
    so the pair scrolls vertically as one, `splitSideRow()` draws one column's row, and
    `resetDiffScroll()` puts all four handles back at the start on a new file
    (`this.diffX` / `this.diffLX` / `this.diffRX`). `splitRow()` / `paneBars()` /
    `paneX` / `paneDrag` are deleted
16. the editor's furniture — tabs (`docs` / `active`, `tabStrip()`), the find bar
    (`find` / `findTyping` / `searchFile()` / `stepFind()`), the change ruler
    (`RULER` / `MARK`, `rulerFor()`), image previews (`IMAGE_MAX`, `stageImage()`),
    drafts (`DRAFT_KEEP` / `draftKey()` / `draftWrite()`), and the editing commands
    (`UNDO_FOR`, the five `editCommand` transforms). All of it is our own; none of
    upstream's methods changed shape to make room
17. the close guard — `requestClose()`, `afterClose()`, and the `keepDocs` argument on
    `reset()`. Upstream's `reset()` closes the editor unconditionally; ours leaves it
    alone when a re-mount carries documents (spec 0035)
18. the text menu — `openTextMenu()` / `textMenuAct()` / `seenTextMenu`, plus the
    geometry guard in the root's `on_mouse_down` so a press inside a `TextView` does not
    take the keyboard away from it (spec 0068). Upstream has no text menu at all
19. nested repositories — `this.repos` / `this.nested` / `this.marksFor()` / `repoFor()` /
    `rekeyMarks()`, the `.git` probe in `loadFolder()`, and the `own` branch in `row()`
    (spec 0059). Upstream treats the whole folder as one checkout
20. drag to move — `rowAt()`, `dropTarget()`, `pressRow()`, `moveRowDrag()`, `DRAG_FROM`,
    `this.rowDrag` / `this.rowAim`, and the handlers on the list **wrapper** rather than
    on a row (spec 0061). Upstream has no drag
21. the git writes, as pure argument builders — `stashRef()` / `stashArgs()` /
    `gitWords()` / `conflictPair()` / `stagesOf()` / `busyState()` / `REFUSED` /
    `BUSY_WORDS`, `LITERAL`, and the `READ` prefix (specs 0074–0077). Upstream's
    `gitAct()` and `commit()` have none of these; every write goes through them
22. the network — `NET` / `NET_TIMEOUT` / `NET_LOCK` / `netArgs()` / `remoteOf()` /
    `netWords()` / `pullWords()` / `pushWords()` / `netDone()` / `netHelp()` /
    `netTaken()` and `net()`, plus the three `nextCommand` branches and the `palette`
    entries (spec 0078)
23. the buttons — `commitCount()` / `commitLabel()` / `pushOffer()` / `pullTip()` /
    `pushTip()` / `fetchTip()`, the `net()` closure inside `summary()`, and the
    push-offer branch in `commitBar()` (spec 0079)
24. the staleness check — `git.head` (upstream's `readGit()` discards the third line of
    its own `rev-parse`), `headMoved()` / `branchMoved()` / `staleReason()`, and the one
    call each in `gitAct()` / `commit()` / `net()` (spec 0080)

**Deleted from upstream** (ADR 0008), so a merge must not bring them back:

- the `recent` entry in `VIEWS`, `recentRows()`, `flatRow()`, `pill()`, `ago()`,
  `KIND`, `revealInTree()`, the `history` list and its `localStorage` key, the `⊘`
  Clear-the-list button, and the `r.flat` branches in `row()`, `press()` and `keys()`
- the unconditional `summary()` call in `render()`: it is now `.when(chg, …)`

To merge:

```sh
git remote add upstream https://github.com/cybertron288/herdr-mods.git
git fetch upstream
git merge-file -p mods/filetree-pro/main.js <base> <upstream>   # or your editor's 3-way merge
```

Simpler in practice: read upstream's `main.js` diff since the commit above, then
apply the same hunks by hand. Our blocks don't overlap upstream's logic, so each
hunk lands cleanly.

After merging, update `forked_from.commit` in `mod.json` and the table above, then:

```powershell
pwsh -File scripts/install.ps1
```

## Claude activity hook

Upstream's optional hook, unchanged. It needs [bun](https://bun.sh). Merge into
`~/.claude/settings.json`:

```json
"hooks": {
  "PreToolUse":         [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "bun \"$HOME/.config/herdr-app/mods/filetree-pro/bridge.ts\"", "timeout": 5 }] }],
  "PostToolUse":        [{ "matcher": "Read|Grep|Glob|Write|Edit|MultiEdit|NotebookEdit|Bash", "hooks": [{ "type": "command", "command": "bun \"$HOME/.config/herdr-app/mods/filetree-pro/bridge.ts\"", "timeout": 5 }] }],
  "PostToolUseFailure": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "bun \"$HOME/.config/herdr-app/mods/filetree-pro/bridge.ts\"", "timeout": 5 }] }],
  "UserPromptSubmit":   [{ "hooks": [{ "type": "command", "command": "bun \"$HOME/.config/herdr-app/mods/filetree-pro/bridge.ts\"", "timeout": 5 }] }]
}
```

Restart Claude Code sessions afterwards. The path points at **this** mod's
`bridge.ts`; if you also run upstream's `filetree`, both write to the same
`activity.jsonl` and both light up.

## Publishing to herdr.dev/mods

Upstream's own guidance, which applies here:

1. Put this folder in a public GitHub repo.
2. Write `RECIPE.md` — a brief another agent could rebuild the mod from.
3. Save a screenshot as `preview.png`.
4. Add the repo topic **`herdr-mod`**.

It appears at herdr.dev/mods within the hour. `RECIPE.md` and `preview.png` are
written; what is left is the public repo and the topic. See
[docs/adr/0003-publish-as-a-mod.md](docs/adr/0003-publish-as-a-mod.md).
