# 0047 — A change line under the editor

The panel can show a whole repository's diff, and it can edit a file. What it cannot say is
**"this file differs from `HEAD` in three places"** — the one fact a person wants while
editing, without leaving the text to look at it.

This is not the right-side change ruler 0041 mentioned (spec 0045). That was dropped after
measuring: `EditorState` has no `scroll_offset()` and no `reveal`, so a ruler cannot show
where the viewport is, and on a 3000-line file in a 300px panel the marks collapse into a few
pixels. A strip that cannot say "you are here" is a decoration.

What ships instead is **one line of text** under the editor:

```
+12 −3 · 2 changes        ‹ ›
```

and two arrows to step through them.

## Why this and not the ruler

- **It fits the panel.** The shipped layout is 300px wide. A line of text uses the width it
  has; an 8px strip at 300px is 2.7% of the panel for a mark that is 4px tall.
- **It survives long files.** "2 changes" is true whether the file is 30 lines or 3000; a
  proportional strip on 3000 lines is not readable.
- **It needs no scroll position.** The count and the jumps come from the diff alone.
- **The jump is honest.** `set_selected_range` moves the caret and the editor scrolls to show
  it — which is the only "scroll to a place" a mod has. `find` already relies on it.

## The model

`diffMarks(head, text)` is a pure function over two texts, answering:

```
{ marks: [{ kind: "added" | "changed" | "deleted", line, count, gone }], lines }
```

- `line` is 0-based in the **current** text; `count` is how many lines the change covers
  there; `gone` is how many lines the change removed.
- `lines` is the current text's line count, so a caller can turn a line into an offset.
- `kind` is `added` when nothing was removed, `deleted` when nothing was added, `changed`
  otherwise — the three states the line shows.

The algorithm is `file-editor`'s `diff.compare` (MIT): trim the common prefix and suffix,
then run an LCS over what is left, then fold consecutive adds/deletes into one mark. The
prefix/suffix trim is what makes the common case — a few edited lines in a big file — cheap.

`diffMarks` is not `git diff`'s output and does not parse it. `git show HEAD:rel` gives the
baseline text, and the editor already holds the current text; comparing the two in-process
costs no process and no waiting on the file to be saved.

## The line

Under the editor, above nothing, one row 20px tall:

| Part | What |
|---|---|
| `+N` | lines added, green — only when N > 0 |
| `−N` | lines removed, red — only when N > 0 |
| `· N changes` | how many marks, or `No changes` when there are none |
| `‹` `›` | click to step to the previous / next change |

It is drawn only when the file has a baseline — a git repository, the working tree, a file
that is not an image or a rendered Markdown page. A folder outside git shows nothing rather
than `+0 −0`, because "no differences" and "no way to know" are different facts.

While the baseline is being read, the line says `…` rather than `No changes`: a wrong "no
changes" is a lie that lasts a second.

### Buttons, not keys

`‹` and `›` are `on_click`, exactly like the tab strip's own arrows (spec 0042). There is no
shortcut, and that is deliberate:

- **Every chord worth using is taken or unreachable.** 0044 measured that no chord with an
  arrow key reaches a mod while the editor has the keyboard, and `Ctrl`+a letter is the only
  shape that does — but the letters that would mean "next change" (`n`, `j`, `k`, `g`) are
  either the app's or already the tree's. A key that has to be documented twice is worse than
  a button nobody has to learn.
- **The tab strip set the precedent.** `‹` `›` beside the tabs exist for the same reason: the
  chords that would do it (`Ctrl+Tab`, `Ctrl+PageUp`) never arrive.
- **Two 16px buttons cost 32px of a row that is already there.** The row exists to hold the
  count; the arrows ride along.

A click is also the only way to step changes **without the keyboard leaving the text**: a
person reading a diff under their cursor does not want to press a chord and lose their place.

Stepping wraps: from the last change, `›` goes to the first. A file with no marks does
nothing rather than jumping to the top, and the arrows are dimmed then, so a button that does
nothing does not look broken.

## Where the baseline comes from

`git show HEAD:<rel>` through the same `READ` flags the rest of the mod uses, cached on the
document:

- **Read once when the file opens**, then re-read at most every 2s while the file is open.
  A commit landing under an open tab is rare; a read per keystroke would be a process per
  keystroke.
- **The marks are recomputed 200ms after the last keystroke**, not on every `change`. A burst
  of typing is one LCS.
- **`HEAD` may not have the file** — a new, untracked file. Then the baseline is `""` and
  every line is `added`. That is what `git diff` says about it too.
- **A folder on another machine has no baseline.** `exec` runs locally; `on !== null` means
  the file is remote and the line stays hidden.

## What stays

- **The Changes view's diff.** It answers a different question (the whole repository, line by
  line) and is not touched. This line is about one open file.
- **`Ctrl+F` and its match count.** The find bar already has a count; this is a second,
  independent one and they do not share state.
- **The editor.** Nothing here changes the text, so no `set_value`, no
  `afterProgrammaticEdit`, no draft.
- **`indentOf`, `commentOf`, the tab strip.** Untouched.

## Traps to watch for

- **`EditorState` cannot scroll to a line.** The jump is `set_selected_range`, which moves the
  caret; the editor scrolls to show it, and that is the whole mechanism. Do not look for
  `reveal` — there is none (RECIPE).
- **A mark's `line` is in the current text, not the old one.** A deletion has no line of its
  own in the new file: it is reported at the line where the removed text used to be, which is
  the line after it now. Off-by-one here puts the caret on the wrong line.
- **`exec` is local.** `on !== null` is a remote folder; there is no `git` there and the line
  must be hidden, not shown with an error.
- **A `cx` after an `await` is dead** (spec 0046). The baseline read is a spawn; anything it
  calls afterwards takes the spawn's `cx` as an argument.
- **The count is not a diff of the disk.** It is `HEAD` against what is **on screen**, so a
  dirty buffer shows the marks it will have once saved. That is the useful answer while
  typing, and it is what the marks are for.
- **A 400 KB truncated read has no baseline to compare.** `base === null` means read-only for
  a reason; skip the marks there rather than comparing a truncated text against `HEAD` and
  reporting a thousand deletions.

## Verified by

- `scripts/test-marks.cjs` (new), against the real `diffMarks`, `markLine` and
  `nextMark`:
  - **nothing changed**: identical texts give no marks, and `lines` is the real count.
  - **added**: a block inserted in the middle is one `added` mark at the right line, with the
    right `count` and `gone === 0`.
  - **deleted**: a block removed is one `deleted` mark, `count === 0`, `gone` the number
    removed, at the line the removal starts.
  - **changed**: one line replaced is one `changed` mark with `count === 1` and `gone === 1`.
  - **two separate changes** are two marks, in order, not one spanning both.
  - **a change at the first line** and **at the last line** land on line 0 and the last line.
  - **an empty old text** (a new file) is one `added` mark covering everything.
  - **an empty new text** (everything deleted) is one `deleted` mark.
  - **CRLF**: a file whose only change is line endings is not reported as every line changed.
  - **`markLine`** turns a mark into a `{start, end}` selection over the current text, and a
    deletion answers a collapsed caret.
  - **`nextMark`** wraps in both directions and answers `null` for no marks.
- A real-panel pass, on a screenshot and through a `TEMP-TEST` block that called the same
  code a click does:
  - The baseline was read: `head` 26 characters, marks `changed@1+1-1` for a file whose second
    line went `bravo` → `BRAVO`. That is `git diff --numstat`'s `1 1` for the same file.
  - `stepMark(1)` put the selection on `{6, 11}` — exactly `BRAVO` — and set `markLine` to 1.
  - After editing in another line, the marks became `changed@1+1-1 added@4+1-0`: the new line
    appeared as its own mark rather than merging into the first.
  - On the rendered panel the line reads **`+2 −1 2 changes`** with `‹` `›` at the right, and
    clicking `›` selected the `BRAVO` line in the editor (confirmed on a magnified crop).
  - A layout bug was found this way: the counts were three sibling elements and wrapped in the
    300px row, so `+2` sat above `−1`. They are one `h_flex` now.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`; `herdr-app status` reports `errors: []`.
- `scripts/test-marks.cjs` — **46 assertions, all passing**. `test-edit` (79),
  `test-indent` (21), `test-watch` (26), `test-tabs` (94) and `test-paste` (27) still pass.

## Two things found by building it

- **A `head` left `undefined` means "still loading", not "no baseline".** `readHead` used to
  return early for a document with `base === null` — a commit's version, a remote folder, a
  truncated read — without setting `head` at all. The change line reads `head === null` as "no
  baseline, hide the row" and `undefined` as "being read, show `…`", so those files would have
  shown an ellipsis for ever. The guard now sets `head = null` in every one of those cases.
- **The counts have to be one flex row.** `+2`, `−1` and the change count were three siblings in
  the 20px row, and in the shipped 300px panel the first two wrapped — `+2` sat above `−1`.
  Wrapping them in one `h_flex` with `flex_none` fixes it, and the change count keeps the
  flexible middle so the arrows stay right.

## What this deliberately does not do

- **No keyboard shortcut for stepping.** Every chord worth using is taken or unreachable
  (0044 measured that no arrow chord arrives); the two arrows are the honest control, and
  they match the tab strip's own `‹` `›`.
- **No minimap.** It needs a rendered thumbnail of the text, which is a second text renderer.
- **No right-side ruler.** `EditorState` has no `scroll_offset()` and no `reveal`, so a strip
  cannot show where the viewport is; and 8px of a 300px panel cannot show much either. This
  line replaced that idea rather than adding to it.
- **No `git diff` parsing.** The baseline comes from `git show HEAD:rel` and the comparison
  is in-process, so the line does not depend on the file being saved or staged.
- **No marks outside git.** A folder that is not a repository shows nothing rather than
  pretending every line is new.
- **No staging or discarding from this line.** It reports and it jumps; the Changes view is
  where a change is acted on.
