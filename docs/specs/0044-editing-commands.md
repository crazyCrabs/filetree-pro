# 0044 — Editing commands: lines, comments, lists, wrapping

The editor today can type and nothing else. `EditorState` gives `value`, `set_value`,
`selected_range`, `set_selected_range` and `replace` — that is the whole surface. There is no
`undo`, no `move_cursor`, no `select_line`. So every command in this spec is a **pure function
`(text, selection) → { range, insert, select }`** applied through those five calls, which is
also how `file-editor` does it (`edit.js`).

**Why bother.** A file panel that opens a file is a viewer until it can comment a block. The
three things a person reaches for in a side panel — comment this line, wrap that in brackets,
continue this list — are the difference between reading here and opening an editor elsewhere.

**What was measured before anything was designed.** Two questions decided the shape of this
spec, and neither could be answered by reading `gpui-kit.d.ts`:

1. *Which chords reach a mod while the editor has the keyboard?* A probe logged every
   `KeyEvent` in `key()` and chords were injected from outside. `Ctrl` + a letter or
   punctuation arrives (`ctrl-/`, `ctrl-b`, `ctrl-i`); **no chord with an arrow key arrives at
   all** (`Alt+Shift+↓`, `Ctrl+Alt+↓`, `Ctrl+Shift+↓` were injected and produced nothing).
2. *Does `EditorState.on("submit")` fire for a plain `Enter`?* **Yes** — logged with
   `{secondary: false, shift: false}`. So list continuation has a real trigger.

The first answer removed a feature from this spec (move-line) and the second kept one (lists).
Both are recorded below rather than left as guesses.

## The model

Every command returns one of:

```
{ range: {start, end}, insert: string, select: {start, end} }   // replace a span
null                                                             // nothing to do
```

`applyEdit` turns that into three calls: `set_value(text.slice(0, start) + insert + text.slice(end))`,
then `set_selected_range(select)`, then `afterProgrammaticEdit(cx)` — which is what writes the
draft and updates `doc.dirty`, since `set_value` raises no `change` event (spec 0040).

**`applyEdit` works on `this.doc()`, the active document, and refuses otherwise.** All three
of those calls go through the accessors, and `afterProgrammaticEdit` reads `this.doc()` itself —
so a command aimed at a background tab would edit the wrong file. Commands are only reachable
from the editor, which is only ever the active document, so the guard is a `return`, not a
second code path.

**One `set_value` per command, not one `replace` per line.** `set_value` is a single
replacement, so a whole-file rewrite is one undo step; a loop of `replace` calls would be
dozens. The cost is that the caret has to be put back explicitly, which the `select` field is
for.

## The commands

**Every key below was measured on this machine, not just checked against `keys.json`.** A
probe logged every `KeyEvent` that reached the mod's `key()` while the editor had the
keyboard, and injected each chord from outside. That produced two results the file could not:

- **`Ctrl` + a letter or a punctuation key arrives** — `ctrl-/`, `ctrl-b`, `ctrl-i` were all
  logged with `editing: true`. The editor does not consume them.
- **No chord with an arrow key arrives at all** — `Alt+Shift+↓`, `Ctrl+Alt+↓` and
  `Ctrl+Shift+↓` were injected and produced **no `KeyEvent`**. The editor takes every
  modified arrow for its own cursor and selection movement, and the mod never sees it.

So the line operations cannot be keyed on an arrow. This is the reason the table below looks
different from the first draft: the whole "move a line with `Alt+↑`" idea is dead on this host,
not merely awkward.

### Line operations

| Key | What | Measured |
|---|---|---|
| `Ctrl+Shift+D` | duplicate the selected lines below, selection in the copy | free; arrives (same shape as `ctrl-b`) |
| `Ctrl+Shift+K` | delete the selected lines | **taken** — `mod.open:picker`, so not used |
| `Tab` / `Shift+Tab` | indent / outdent the selected lines | the editor's own |

**Move-up / move-down is dropped, not re-keyed.** The only chords left that reach a mod are
`ctrl` + a letter, and every plausible letter for "move the line" is either taken
(`ctrl-shift-k`, `ctrl-shift-l`, `ctrl-shift-b`, `ctrl-shift-p`) or would be a key nobody
guesses. `Ctrl+Shift+D` for duplicate survives because `d` is the editor's own convention for
it and the chord is free. Moving a line is then done the way it was before this spec: cut and
paste. A key that has to be documented twice to be found is worse than no key.

### Comments

### Comments

`Ctrl+/` toggles a line comment on every line the selection touches. **Free** in `keys.json`.
The token comes from the file's extension, and an unknown extension does nothing rather than
guessing.

A block comment is used where the language has no line comment (`.css`, `.html`, `.sql`). **Not
Markdown**: `<!-- -->` inside a Markdown file renders as nothing, which *changes what the
document says* when the person meant to keep the text visible. Markdown gets no comment
command at all — a deliberate refusal, not an omission.

The rule for "already commented" is `file-editor`'s: every non-blank line in the span must
start with the token (after its own indentation). If they all do, the token comes off all of
them; otherwise it goes on all of them. Indentation is preserved and the token is placed at the
shallowest indentation in the span, so a block that is half-indented does not get a ragged
comment column.

### Lists, in Markdown

`Enter` inside a Markdown list continues it; `Enter` on an empty list item removes the marker
instead. The markers understood are `-`, `*`, `+`, `1.` (numbered, incremented), and `- [ ]` /
`- [x]` (task lists, continued unchecked).

**Measured, so this ships.** A probe pressed `Enter` in the editor and logged the state's
`submit` event: it fired, with `InputEvent` `{secondary: false, shift: false}`. That is the
one thing this feature needed, because a `change` handler cannot tell `Enter` from a pasted
newline and a command that fires on a paste would corrupt the file.

The rule itself is a pure function `continued(before, text, cursor)` — the text up to the
cursor, the whole text, the offset — so it is tested without an editor and the handler is
three lines.

### Wrapping

With a selection (or the word under the cursor), wrap it:

| Key | Wraps in | Measured |
|---|---|---|
| `Ctrl+B` | `**` — bold, in Markdown | free, arrives |
| `Ctrl+I` | `*` — italic, in Markdown | free, arrives |
| `` Ctrl+` `` | `` ` `` — code, in Markdown | free |
| `(` `[` `{` `"` `'` | the pair, with the selection inside and the closing one not typed | the editor's own typing |

`Ctrl+B` and `Ctrl+I` are the two chords measured arriving with the editor focused, and they
are *also* what a person expects to mean bold and italic in a Markdown file — which is exactly
what they will do here.

The bracket pair is the one that pays for itself in a code file: select `foo`, press `(`, get
`(foo)` with `foo` still selected.

Pressing the same mark again **removes** it (the `around` test in `file-editor`'s `wrap`), so
`Ctrl+B` is a toggle rather than a one-way door.

**A pair is typed, not commanded.** The editor consumes `(` before the mod sees it, so the pair
rule has to work from the `change` event: when the character just inserted is an opening one and
there is a selection, wrap it. That is a different mechanism from the commands above and is
called out here because it is the one place where "the editor already did something" has to be
undone and redone.

### Markdown headings — dropped

`Ctrl+1`…`Ctrl+6` would set the line's heading level, `Ctrl+0` would remove it. **All of them
are `tab.select:N` / `app.zoom_reset` globally**, and the probe confirms the app's binding wins:
no `KeyEvent` for them reached `key()`. They do not ship and the README does not mention them.

## What stays

- **The editor's own typing, undo and selection.** Every command goes through `set_value`, so
  the editor's undo history sees one change per command. Nothing is reimplemented.
- **`afterProgrammaticEdit`.** It is the only thing that updates `doc.text`, `doc.dirty` and
  the draft, because `set_value` raises no event (spec 0040).
- **`indentOf`** (spec 0041) decides what `Tab` inserts; these commands do not change it.
- **`Ctrl+F` / `Ctrl+S` / `Ctrl+W` / `w`.** Already bound and not touched.
- **No new dependency.** The commands are plain functions in `main.js`, tested under `node`,
  exactly as `indentOf` and `tabLabels` are.

## Traps to watch for

- **`editing` returns early from `key()`.** `if (this.file && this.editing) { if (k ===
  "escape") …; return; }` (checked, `main.js`). Every command here has to be handled **before**
  that branch, or it is unreachable the moment the editor has the keyboard — which is exactly
  when a person presses `Ctrl+/`.
- **A modified arrow key never reaches a mod.** Measured: `Alt+Shift+↓`, `Ctrl+Alt+↓` and
  `Ctrl+Shift+↓` were injected with `SendInput` while the editor had the keyboard, and the
  probe logged **no `KeyEvent` for any of them**. The editor takes them for cursor and
  selection movement. Any command that wants an arrow has to use a button instead — which is
  why move-line is not in this spec.
- **`set_value` raises no `change` event.** Already in RECIPE and it bites every command here:
  a command that only calls `set_value` leaves `doc.text` and `doc.dirty` describing the old
  text, and the next save writes a stale copy. Every command must end in
  `afterProgrammaticEdit(cx)`.
- **The selection after the edit is the command's job.** `set_value` does not preserve a caret,
  and the whole point of "duplicate this line" is that the cursor moves into the copy. The
  `select` field is what makes the command feel like an edit rather than a reload.
- **Half the obvious chords are the app's.** `Alt+↑`/`Alt+↓` are `agent.prev`/`agent.next`,
  `Ctrl+Shift+L` is `layout.switch`, `Ctrl+Shift+K` is `mod.open:picker`, `Ctrl+1`…`Ctrl+9`
  are `tab.select`, `Ctrl+0` is `app.zoom_reset`, `Ctrl+Shift+/` is `app.help`. Check
  `keys.json` *and* measure: a free chord and a reachable chord are different questions, and
  the arrows are free in `keys.json` yet still never arrive.
- **A block comment in Markdown is not a comment.** `<!-- -->` is valid HTML-in-Markdown and
  renders as nothing, which *changes the document's meaning* when the person meant to keep the
  text visible. Refusing is the honest choice.
- **`submit` fires for `Enter` — measured.** The probe logged a `submit` with
  `{secondary: false, shift: false}` on a plain `Enter`, so list continuation has a real
  trigger. Do not add a `change`-based fallback: it cannot tell `Enter` from a pasted newline.
- **A command on a read-only document must do nothing.** `base === null` means a commit's
  version, a truncated read, or a remote folder. `set_value` *does* work on a read-only state,
  so this has to be an explicit guard — otherwise `Ctrl+/` would edit a file that cannot be
  saved.
- **`applyEdit` must not run while a find bar owns the text.** `Ctrl+F` puts a match's range in
  the selection; a command that fires then would replace the match rather than the line. Check
  `this.findOpen` and `this.findTyping` the way the other file keys do.

## Verified by

- `scripts/test-edit.cjs` (new), against the real pure functions. Every command gets:
  - **duplicate**: the copy lands under the block and the selection is in the copy; the last
    line of the file duplicates without a trailing newline; an empty file returns `null`.
  - **comment**: adds the token at the shallowest indentation; removes it when every line has
    it; a half-commented span gets the token on all lines; blank lines are left alone; CRLF is
    preserved; a file type with no token returns `null`; Markdown returns `null`.
  - **wrap**: `(` around a selection gives `(sel)` with `sel` selected; pressing it again
    unwraps; with no selection the word under the cursor is wrapped; with no word an empty
    pair is inserted with the cursor between.
  - **list continuation**: `- a` gives `- `; `1. a` gives `2. `; `- [ ] a` gives `- [ ] `;
    `- [x] a` gives `- [ ] `; an empty item removes the marker; a non-list line gives nothing.
  - **`applyEdit`**: one `set_value` per command, the selection set afterwards,
    `afterProgrammaticEdit` called once, and nothing at all when `base === null`.
- **The two probes this spec was waiting on, run on the real panel** (a `TEMP-TEST` block in
  the installed copy, logging every `KeyEvent` and every `submit` to a file, with the chords
  injected through `SendInput`):
  - `Ctrl+/`, `Ctrl+B`, `Ctrl+I` each arrived with `editing: true` and the right `keystroke`.
  - `Alt+Shift+↓`, `Ctrl+Alt+↓`, `Ctrl+Shift+↓` produced **no `KeyEvent` at all** — which is
    why move-line is not in this spec and `Ctrl+Shift+D` replaces it for duplicate.
  - `Enter` fired `submit` with `{secondary: false, shift: false}` — which is why list
    continuation ships.
- A real-panel pass, driven by a `TEMP-TEST` block that called the same commands a keypress
  would, on `VERIFY-0044.js` and `VERIFY-0044.md`:
  - `comment` on line 2 of a `.js` file turned `  const x = 1;` into `  // const x = 1;` and
    left the selection on the commented line (19–36). Running it again restored the original
    text — the toggle is real.
  - `duplicate` on that line produced two identical lines with the selection in the copy
    (34–48).
  - After both, `dirty` was `true` and `base` still held the disk text, so
    `afterProgrammaticEdit` did its job and a save would write the new text.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`; `herdr-app status` reports `errors: []`.
- `scripts/test-edit.cjs` — **79 assertions, all passing**. `test-indent` (21),
  `test-watch` (26), `test-tabs` (94) and `test-paste` (27) still pass.

## Two things found by building it

- **`continuedItem` keeps a list numbered `1. 1. 1.` that way.** The renumbering is skipped
  when the first sibling under the new item already carries the current number, which is
  upstream's rule and a real style — Markdown renders `1.` on every line as 1, 2, 3 anyway.
  The test asserts both branches: `1. / 2. / 3.` counts on, `1. / 1. / 1.` is left alone.
- **`wordAt` at the end of a word belongs to that word.** `wordAt("foo ", 3)` answers `foo`,
  not `null`, because the scan looks left before it looks right. That is what makes `Ctrl+B`
  work with the caret parked after a word rather than only inside it, and it is why the test
  for "no word" has to use a position with a space on both sides.

## What this deliberately does not do

- **No move-line command.** Every arrow chord is consumed by the editor before a mod sees it
  (measured). Cut and paste still works; a key that had to be documented twice would not.
- **No heading shortcuts.** `Ctrl+1`…`Ctrl+6` are `tab.select:N` and `Ctrl+0` is
  `app.zoom_reset` globally, and the probe confirms they never reach the mod. A documented key
  that does nothing is worse than no key.
- **No `[...](url)` link command.** `Ctrl+Shift+L` is `layout.switch`. The bracket-pair rule
  already covers `[`, so a person gets `[text]` and types the URL — the one thing missing is a
  key nobody has left to spend.
- **No multi-cursor.** `EditorState` has one selection. Anything resembling multiple cursors
  would be a lie about what the editor can do.
- **No `Ctrl+D`-style "select next occurrence".** It needs a second selection to exist.
- **No auto-pairing of a *closing* bracket.** Typing `)` at a `)` the editor just inserted would
  need the keystroke before the editor consumes it. Only the opening half is handled, from the
  `change` event.
- **No formatting, no lint, no language server.** Out of scope by a wide margin.
- **No comment token for a language the file extension does not name.** A `.txt` gets nothing
  rather than a guessed `#`.
