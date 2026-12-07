# Gotchas

The long record behind `RECIPE.md`: the traps that cost time while building filetree-pro, in
the order they were learned. The ones a rebuild must know before writing the first line stay
in `RECIPE.md`; this file is for when a behaviour surprises you. The text is copied verbatim,
so a number in one is a measurement, not an estimate.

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

- **A change line is not a ruler, and the ruler was dropped for a measured reason.** Spec 0041
  promised a right-side change strip (0045). Measuring `EditorState` showed it cannot be done
  honestly: no `scroll_offset()`, no `reveal`, and 8px of a 300px panel holds a few pixels of
  information on a long file. Spec 0047 replaced it with one line of text under the editor
  (`+2 −1 · 2 changes` plus two arrows), which needs no scroll position at all. If a later
  version of the host gains `reveal`, the ruler becomes worth revisiting; until then it is a
  map with no "you are here".

- **A probe must enter through the same door as the real flow.** The 0023 fixes were tested
  by probes that called `cx.spawn` themselves — so they held a valid `AsyncContext` and the
  same code passed in the probe and failed in use. Drive the real entry point
  (`shared(NAME.created)` here), not a convenient one.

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

- **`cmd` reads `/` as a switch.** `cmd /c move /y C:/a/b.txt C:/a/c.txt` fails with
  "the system cannot find the path" — it parses `C:` then treats `/a/b.txt` as flags.
  Every path handed to `cmd` must be backslashed (`winPath`). PowerShell does not care,
  which is why the delete path never hit this.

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

- **A save reloads the mod, and a reload is a re-mount.** `scripts/install.ps1` copies the
  file and the host reloads it, so anything open at that moment crosses a mount boundary.
  A session that has installed the mod ten times (`?v=10`) has crossed it ten times, which
  is why a re-mount bug can look like "it worked for an hour and then broke".

- **`install.ps1` must not delete or move the mod folder while the app is open.** Deleting it
  leaves a gap where Herdr reports `no main.js in <dest>` and parks the panel on that error;
  moving the old folder aside fails outright with `being used by another process`. Copy the
  staged files **over** the existing ones with `main.js` last: nothing is ever absent, and a
  failure before `main.js` leaves the old working copy in place.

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
