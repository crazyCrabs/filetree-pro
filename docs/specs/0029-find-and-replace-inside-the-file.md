# 0029 — Find and replace inside the open file

Third of the four. `file-editor` has `Cmd+F` find, `Cmd+Alt+F` replace, regex, case, whole
word, and `Cmd+G` / `Cmd+Shift+G` to step.

**The problem.** There is one search box in this panel and it searches the **tree**. With a
file open, there is no way to find anything inside it — the reader is scrolling. Every editor
has this; a file panel that can open a 2000-line file but not find a line in it is half a
tool.

## What changes

A find bar, opened with `Ctrl+F`, drawn **under the file header** and above the text, the
same place `file-editor` puts it. It is one row: the query, the match count (`3 / 17`), the
toggles, and the arrows. `Ctrl+F` again closes it; `Esc` closes it and returns the keyboard
to the text.

The query and its options live in `this.find` on the view, not on a document: stepping
through one file and then opening another should not carry a query across, but reopening the
bar in the same session should remember what was searched. The bar's input is a retained
`InputState`, so a re-render cannot lose a half-typed query.

### Matching

| Option | Meaning |
|---|---|
| case-sensitive (`Aa`) | off by default, matching `file-editor` and VS Code |
| whole word (`ab`) | a match must not be flanked by a word character |
| regex (`.*`) | the query is a regular expression |

Matching is done on the document's text in one pass, with `RegExp` and the `g` flag, built
with `new RegExp(escape(query), flags)` so a query like `a.b` is literal unless regex is on.
An invalid regex is not an error dialog — the count reads `bad pattern` and the arrows do
nothing, which is what every editor does.

The match list is capped at 5000 entries. A query that matches more than that on a large file
would build an array big enough to stall the frame, and no one steps through 5000 matches;
the count reads `5000+` in that case.

### Stepping

`Enter` and `Ctrl+G` go to the next match, `Shift+Enter` and `Ctrl+Shift+G` to the previous,
wrapping at the ends. Stepping selects the match with
`code.set_selected_range({ start, end })`.

**It cannot scroll the match into view.** `EditorState` exposes no `reveal`/`scroll_to`, and
`ScrollHandle.scroll_to_item` works only on `overflow_*_scroll` elements and virtual lists —
never on an `Editor` (measured against `gpui-kit.d.ts`). So the match is selected and the
count says where it is, but a match far down the file stays off screen until the person
scrolls. This is stated here rather than papered over: the alternative was a fake "revealed"
state that would look right in a test and do nothing in use.

### Replacing

`Ctrl+Alt+F` reveals the second row: the replacement text and `Replace` / `All`.

- **Replace** replaces the current match and steps to the next, one undo step.
- **Replace All** does every match in **one** `code.replace` over a rebuilt string, not one
  call per match, so it is one undo step and does not fight the editor's own change events
  once per match.

  It must go through `set_selected_range` + `replace`, **not** `set_value`: measured,
  `set_value` raises no `change` event, so `dirty` stayed false and no draft was written.
  And `replace` does not reliably raise it either — measured in 0028's regression pass — so
  `afterProgrammaticEdit` sets `dirty` and queues the draft explicitly after the call.

## What this deliberately does not do

- **No find in the tree's search box.** That box is the tree's, and merging the two would
  make `Esc` ambiguous. `Ctrl+F` is inside a file; `/` is the tree.
- **No find across files.** That is a project-wide search, which is a different feature with
  its own performance story; it is not in this spec.
- **No incremental search while typing in the tree's sense.** The count updates as you type;
  the selection does not move until you press `Enter`, so typing does not scroll the file out
  from under the reader.
- **No replace across documents.** Only the active one.

## Traps found while building it

- **`EditorState` cannot scroll a selection into view.** This was already known from the API
  survey and it shaped the feature: the bar selects the match and the count says where it
  is, but a match far down the file stays off screen. The spec says so instead of promising
  a reveal that cannot be built.
- **`typing` is the tree search box's flag, not the panel's.** Reusing it for the find bar
  made the `Esc` branch unreachable — the flag was false whenever the bar had the keyboard.
  The bar has its own `findTyping`, set from its inputs' own focus and blur events.
- **`replace()` does not reliably raise `change` either.** Found while building 0028's
  regression pass: the text grew and the `change` handler counted zero calls, so `dirty`
  stayed false and no draft was written. `afterProgrammaticEdit` now updates both by hand
  after every programmatic replace.
- **A search must not jump on every keystroke.** The first version always took match 0, so
  typing scrolled the reader back to the top of the file. It now keeps the first match at
  or after the cursor.

## Verified by

- Open a file with a known string three times, `Ctrl+F`, type it: the count reads `1 / 3`,
  `Enter` three times returns to the first, `Shift+Enter` goes back.
  Measured on `RECIPE.md`: `the` → 734 matches, the selection moving `{129,132}` → `{260,263}`.
- Turn on regex, search `^\s*//`: only comment lines match. Enter an invalid pattern: the
  count reads `bad pattern` and nothing throws. Measured: `(` gave `bad pattern` and no
  matches; `a.b` found 0 literally and 18 as a regex, which is the escape working.
- Replace All on a string that appears five times: five replacements, one `Ctrl+Z` undoes
  all five. Measured on 734 matches: every `the` became `THE` and 0 remained, in one call.
- `Esc` in the bar returns the keyboard to the text, and typing goes into the file.
- Confirmed on a screenshot: the bar under the file header, the query, `no matches`, the
  three toggles and both arrows.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`.
