# 0015 — The tab is called Files, and Changes gets its own menu

Three things reported together, all about the same confusion: the panel's two views are
two tools, but they read as one tool with a mode switch.

1. The first tab is called **Tree**. "Tree" names the *shape* of the list, not what it is
   for. Every other file panel calls it Files or Explorer; the person opening it wants
   files.
2. Right-clicking a row in **Changes** opens the Files menu — New file here, New folder
   here, Preview, Show in folder, Delete. On a commit row `rel` is a sha, so "New file
   here" would create a folder named after a hash. The menu is not merely redundant, it is
   wrong.
3. The strip under the Changes list is a key hint: `s stage · u unstage · x discard ·
   c commit · l fold history · r reload`. Every one of those has a button already — `+`,
   `−`, `↺`, `⟳` in the toolbar, the commit box, and a fold that opens on click. A hint
   strip that repeats the buttons is noise in the 24px a narrow panel can least spare.

## 1. The tab

`VIEWS`'s label becomes `Files`; the id stays `"tree"`, because it is the key in
`localStorage` and in `shared("filetree.view")` and renaming it would silently reset every
existing panel's view. The icon stays the folder.

Nothing else changes: `1` / `2` still switch, the tooltips follow the label.

## 2. A git menu, modelled on Git Graph

Right-click dispatches on the view. Files keeps `openMenu()` untouched. Changes opens a
second popup, built per row kind, in the shape Git Graph uses for its commit-details file
menu:

| Row | Items |
|---|---|
| a commit | **Add commit to chat** · Copy commit hash · Copy subject |
| a file inside a commit | **Open file at this commit** · Copy relative path · Add to chat |
| a changed file | **Stage** / **Unstage** (by section) · **Discard…** · **Open file** · Copy relative path · Add to chat |
| a section header, a fold, "load more" | no menu |
| `* Uncommitted changes` | no menu — pressing the row already opens the working tree |

**No "Open changes" and no "View diff".** A single click already does both: a commit row
runs `showCommit()`, a file inside one runs `showCommitDiff()`. A menu item that repeats
the click is the same mistake as the key-hint strip (section 3) — it advertises something
the panel already answers to. The uncommitted row is the same case: its only possible item
would be "Open working tree", which is what clicking it does.

**Copy relative path stays.** It is the one item here that the panel cannot do otherwise:
the diff, the commit and the row all show the path, but none of them hands it to you as
text. It is also what makes "Add to chat" useful for a path the agent's folder is not
inside of.

Deliberately absent, matching the rest of this mod: checkout, branch, tag, cherry-pick,
reset, revert, drop. ADR 0007 scopes this panel to reading and to stage/unstage/discard/
commit; a menu is not the place to introduce history rewriting.

### "Open file at this commit" is a blob, not a file

`readTextFile` reads the working tree. A commit's version of a path may not exist on disk
at all — it may have been renamed or deleted since. So the item runs
`git show <sha>:<rel>` and shows the result in the preview **read-only**: there is nothing
to write a blob back to.

`show()` grows a fifth parameter, `rev`. With a `rev` the text comes from `git show`
instead of `readTextFile`, `this.base` stays `null` (so the Save button and `e` are
already refused by the existing read-only path), and the title reads
`<rel> @ <short sha>`. A binary blob is caught by the `\0` check `show()` already has.

### "Add to chat"

Git Graph adds the commit and its files to the chat. Here the agent is a terminal in the
tab, so the same idea is a pasted mention:

- commit → `commit <short> "<subject>" `
- commit file → `@<rel> at <short> `
- changed file → `@<rel> `

`sendToAgent()` splits into `agentInTab()` (find the address and its cwd), `pasteToAgent()`
(put text in the clipboard, focus the pane, paste, restore the clipboard) and
`sendToAgent()` (the `@path` wrapper it already was). The three callers of `sendToAgent`
are unchanged.

## 3. The footer

The key hint is removed from the Changes view. What survives is the one thing a row cannot
say for itself: how many rows are marked. So the Changes footer is `null` unless two or
more rows are marked, and then it is a single `N selected`.

That needs one fix in `render()`: it currently calls `this.footer(t)` inside
`.when(Boolean(this.cursor || this.chip || chg), …)`, and `child(null)` is a render error.
The footer is computed once into a local and the guard tests *that*.

`l` still folds the history from the keyboard — only the hint goes. README keeps the key.

## What stays

- `openMenu()` and the Files right-click menu, unchanged.
- Every key binding in the Changes view: `s` `u` `x` `c` `l` `a` `r`.
- The toolbar buttons, the commit box, the fold-on-click behaviour.
- `localStorage` keys and `shared()` names.

## What this does not do

- **No history rewriting from the menu** (see above).
- **No "open file at this commit" for a file the commit deleted** — the item is omitted.
- **No multi-row git menu.** A right-click acts on the row under the pointer, like Git
  Graph; the marked set is still what `s` / `u` / `x` and the toolbar act on.
- **No rename of the `"tree"` view id.**

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- The first tab reads **Files**; `1` and `2` still switch views, and the view survives a
  restart (the id did not change).
- Right-clicking a commit in Changes offers Add commit to chat and the two copy items,
  and **no** "New file here" / "Delete" / "Open changes".
- Right-clicking a file inside an open commit offers Open file at this commit, Copy
  relative path and Add to chat, and **no** "View diff".
- Right-clicking `* Uncommitted changes` opens no menu at all.
- Right-clicking a changed file offers Stage (under Changes) or Unstage (under Staged),
  Discard…, Open file, Copy relative path, Add to chat.
- "Open file at this commit" on a file from an older commit shows the old text, the title
  carries `@ <sha>`, and the panel is read-only.
- With nothing marked, the Changes view has no strip under the list; with two rows marked
  it reads `2 selected`.
- Confirmed on a screenshot of a rendered panel.
