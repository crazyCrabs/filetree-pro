# 0054 — Five gaps against `file-editor`, closed

Specs 0050–0053 closed the gaps that were about behaviour. This one closes five that are about
**reachability and polish**: things `file-editor` has, that this mod has the machinery for and
does not expose.

Read against `file-editor` 0.1.19 (`mods/file-editor/`, 2655 lines in 8 files). Each item below
was checked in both trees, not from memory.

## 1. The pane can be reached from the keyboard

`file-editor` declares `"focusable": true` in `mod.json`. This mod does not, so `pane.go`
(`Alt+H/J/K/L`) cannot move onto it — the only ways in are a click and `herdr-app do pane.focus`.

That is the whole of the change:

```json
{
  "place": "none",
  "focusable": true,
  ...
}
```

**It also obliges one thing.** The host's note is explicit:

> With `"focusable": true` in `mod.json`, `pane.go` can move onto this copy and send `"focus"`.
> Focus your own handle then (`this.handle.focus()`) and handle keys with `on_key_down`.

So the `nextCommand()` loop gains a branch. Without it the pane takes focus and nothing has the
keyboard — every keystroke is swallowed, which is worse than not being focusable at all:

```js
else if (c === "focus") { this.handle.focus(); this.editing = false; }
```

`editing = false` is deliberate: arriving by keyboard means the tree has the keyboard, not the
editor. `focusEditorSoon` exists for the case where the person wants the text, and `e` still
takes them there.

## 2. Commands are in the palette

`file-editor` lists five commands in `mod.json`'s `palette`, so `Ctrl+Shift+P` finds them. This
mod lists none, so nothing it can do is discoverable that way.

The five that are worth listing — each is a thing a person would look for by name, and each is
already implemented:

| Title | Command | What it does |
|---|---|---|
| `Files: Next Change` | `filetree-pro.next-change` | step to the next change against `HEAD` |
| `Files: Previous Change` | `filetree-pro.prev-change` | step to the previous one |
| `Files: Next Match` | `filetree-pro.find-next` | step the find matches |
| `Files: Previous Match` | `filetree-pro.find-prev` | step back |
| `Files: Select Next Same` | `filetree-pro.next-same` | `Ctrl+D`'s command |

`words` carries the synonyms the palette searches: `"git diff head change jump"` and so on.

**The palette command and the `keys.json` chord are the same name.** That is the point: the four
commands 0051 added are already reachable by chord; listing them makes them reachable by name
too, with no second implementation.

## 3. A tooltip says which chord it has

`file-editor` has `hint(text, command)`:

```js
const keyLabel = chord => formatShortcut(chord, app()?.platform === "macos");
function hint(text, command) {
  const bound = keys().find(k => k.action === `${MOD}.${command}` && !k.keys.includes(" "));
  return bound ? `${text} (${keyLabel(bound.keys)})` : text;
}
```

This mod's tooltips are hard-coded strings. `Alt+F3` steps changes, and the arrow's tooltip says
`"Next change"` and nothing about it. The person has to read `keys.json` to find out the chord
exists.

The change is `hint()` plus a `keyLabel()`. **`keyLabel` is not `formatShortcut` copied** — that
function is 51 lines of macOS/Linux/Windows glyph handling, and this mod is Windows-only in
practice but should not print `⌘` on a machine that has no such key. A smaller one that answers
`Alt+F3` / `Ctrl+Shift+G` / `Ctrl+/` from the chord string is enough, and 20 lines rather than 51.

Where it goes — the tooltips that name a command with a chord:

| Tooltip today | Becomes |
|---|---|
| `"Next change"` | `Next change (Alt+F3)` |
| `"Previous change"` | `Previous change (Alt+Shift+F3)` |
| `"Find in this file"` | `Find in this file (Ctrl+F)` |
| `"Save"` | `Save (Ctrl+S)` |

**`keys()` is the source, not a table.** A hard-coded map would drift the first time someone
rebinds; `keys()` reads what is actually bound. A command with no binding gets no suffix, which is
correct — `Ctrl+W` closes a tab with no `keys.json` entry because `key()` handles it.

## 4. Five Markdown commands and a link opener

### The five

`file-editor`'s `edit.js` has, and this mod's `editCommand` does not:

| Command | `file-editor` | Here |
|---|---|---|
| `strike` | `wrap(text, sel, "~~")` | ✗ |
| `link` | `link(text, sel)` — a selection becomes `[text](url)` with `url` selected | ✗ |
| `bullets` | `list(text, sel, "bullet")` — toggle `- ` on each selected line | ✗ |
| `numbers` | `list(text, sel, "number")` — toggle `1. `, renumbering | ✗ |
| `tasks` | `list(text, sel, "task")` — toggle `- [ ]`, and tick when already all tasks | ✗ |

`strike` is one line, because `wrapMark` already exists. `link` is `file-editor`'s function
ported as-is. The three list commands are one function, `list(text, sel, kind)`, also ported —
it is 22 lines and the only subtlety is that a numbered list renumbers the items under it.

**`line-up` / `line-down` are not in this spec.** `file-editor` binds them to `Alt+Up`/`Alt+Down`,
and 0044 measured that **no chord with an arrow reaches a mod while the editor has the keyboard**.
The function (`move(text, sel, by)`) is 15 lines and could be ported, but there is no chord to
reach it and a button for it would be a fourth way to move a line. Left out with the reason
stated rather than silently skipped.

### The chords

`file-editor`'s `keys.json` uses `cmd-*`, which is the macOS spelling. On Windows the equivalent
is `ctrl-*`, and each of these was checked against the installed `keys.json`'s `global` section:

| Chord | Command | Free? |
|---|---|---|
| `ctrl-k` | `filetree-pro.link` | **free** (`ctrl-shift-k` is `mod.open:picker`, not this) |
| `ctrl-shift-x` | `filetree-pro.strike` | **taken** — `pane.close` |
| `ctrl-shift-7` | `filetree-pro.bullets` | free |
| `ctrl-shift-8` | `filetree-pro.numbers` | free |
| `ctrl-shift-9` | `filetree-pro.tasks` | free |

`ctrl-shift-x` is a collision and is **not** used. `Ctrl+Shift+7/8/9` are the Windows spellings of
`Cmd+Shift+7/8/9` and are free; they are also awkward to reach, so the palette entry and the
Markdown toolbar (item 5) are the real routes and the chords are a bonus.

Strike gets **`ctrl-alt-x`** instead — free, and `Alt` is where "extra mark" lives in this mod
already (`Alt+F3`). It is not `file-editor`'s chord, and that is stated rather than pretended.

### The link opener

0053 said `Ctrl`+click on a URL in source could not be built, and that was right about the click:
the `Editor` owns its mouse events. **The conclusion was too wide** — `file-editor` also has
`file-editor.open-link` as a *command*, and a command needs no mouse:

```js
if (name === "open-link" && d?.state && !d.preview) {
  const url = edit.urlAt(d.text, d.state.selected_range());
  if (url) openWeb(url, cx);
  else notify({ title: "No web link at the cursor", level: "info" });
}
```

`urlAt(text, selection)` is `file-editor`'s `urls()` generator narrowed to the caret: find every
`http(s)://` in the text, answer the one the selection touches. It is ~25 lines because URL
matching has real edge cases — trailing punctuation, balanced brackets, and a host that must not
be empty — and those are exactly what a hand-rolled regex gets wrong.

Bound to **`ctrl-alt-l`** (free; `alt-l` is `pane.go:right`). Listed in the palette as
`Files: Open Link at Cursor`.

**Scope: `http`/`https` only**, as in 0053. A `file://` URL is a path, and handing paths from file
content to the system opener is a different feature with a different risk. `file-editor`'s own
comment says the same.

## 5. Markdown commands get a toolbar row

`file-editor` draws a 32px row above the text with nine buttons — `B` `I` `S` `</>` `Link`,
a divider, `• List` `1. List` `☐ Tasks` — shown only for a Markdown file.

This mod has the commands as chords only. A person who does not know `Ctrl+B` will not find bold.
The row is the same nine buttons in the same order, reusing the existing `button()` helper.

**Shown only when the open file is Markdown and editable** — `d.code && /\.(md|markdown|mdx)$/`
and `d.base !== null`, the same guard `editCommand` already applies. A read-only Markdown file
gets no row, because every button would do nothing.

**It sits below the tab strip and above the find bar**, in the file half, next to the text it
edits. Not in the panel header: the header describes the folder, and this describes the file.

## What stays

- **Every chord that already exists.** `Ctrl+S`, `Ctrl+F`, `Ctrl+W`, `Ctrl+/`, `Ctrl+D`,
  `Ctrl+Shift+D`, `Ctrl+B`/`Ctrl+I`/`` Ctrl+` ``, `Alt+F3`, `Alt+Shift+F3`, `Ctrl+G`,
  `Ctrl+Shift+G`. Nothing here rebinds one of those.
- **`key()`'s editing branch.** The new Markdown commands arrive the same way `bold` does — a
  `ctrl`+letter branch above the `editing` bail. No second routing.
- **The change line, the ruler, the arrows.** Untouched.
- **`editCommand`'s guard.** `d.base === null` still refuses every command, so a read-only file
  cannot be edited by a chord, a palette entry or a button.

## Traps to watch for

- **`focusable: true` without the `"focus"` branch is a trap, not a feature.** The pane takes the
  keyboard and hands it to nobody. Measured in `file-editor`'s own comment; do not ship one
  without the other.
- **`keys()` returns every binding, in every section.** Filter on `k.action === "filetree-pro.x"`,
  and take the first whose `keys` has no space (a space means a chord *sequence*, which a tooltip
  cannot show in one line). `file-editor`'s `hint` does exactly this.
- **A palette entry is not a button.** It runs the command with no `cx` from a click; the
  `nextCommand()` loop's handler is the only place that can act, so a palette command must be one
  the loop already knows. Listing a name the loop does not handle is a silent no-op — check each
  of the five against the `else if` chain.
- **`ctrl-shift-x` is `pane.close`.** Do not add it; the mod would take the window's close chord
  away from every other panel.
- **`urlAt` must not match a path.** `file-editor`'s `urls()` has a final test —
  `/^https?:\/\/(?:\[[0-9a-f:.]+\]|[^/?#()[\]{}\\]+)/i` — that rejects `http://` with no host.
  Porting the generator without it turns `http://` in prose into an openable link.
- **The toolbar row costs 32px of text height.** It appears only for Markdown, so a Markdown file
  and a source file in the same panel have different text heights. That is what `file-editor`
  does and it is the right trade: the buttons are about the file on screen.

## Verified by

- `scripts/test-edit.cjs`, against the real `list(text, sel, kind)`:
  - `bullets` on three plain lines prefixes each with `- `, and again removes it;
  - `numbers` on three plain lines answers `1. ` `2. ` `3. `, and again removes them;
  - `tasks` on `- a` / `- b` answers `- [ ] a` / `- [ ] b`; pressing it again ticks both to
    `[x]`; a third press un-ticks;
  - a mixed selection (one bulleted, one plain) is made uniform rather than toggled;
  - a blank line inside the selection is left blank;
  - CRLF text keeps its `\r`.
- `scripts/test-edit.cjs`, against the real `link(text, sel)`:
  - a selection becomes `[text](url)` with `url` selected;
  - a selected URL becomes `[](url)` with the cursor between the brackets;
  - a collapsed caret on a word takes that word as the text.
- `scripts/test-edit.cjs`, against the real `urlAt(text, sel)`:
  - a caret inside `https://example.com/x` answers that URL;
  - trailing `.` and `,` are not part of it;
  - a balanced `(…)` inside the URL survives; an unbalanced `)` does not;
  - `http://` with no host answers `null`;
  - `file:///C:/x` answers `null`.
- `scripts/test-edit.cjs`, against the real `chordLabel`:
  - `alt-f3` → `Alt+F3`, `ctrl-shift-g` → `Ctrl+Shift+G`, `ctrl-/` → `Ctrl+/`;
  - an unknown single letter is uppercased rather than dropped.
- A real-panel pass, on screenshots:
  - a Markdown file in source mode shows the nine-button row (`B` `I` `S` `</>` `Link`,
    `• List` `1. List` `☐ Tasks`); a `.txt` file and a rendered Markdown preview show none;
  - clicking the row's `B` on `# Links` produced `**# Links**` and the change line read
    `+1 −1 · 1 change` — the button goes through `editCommand`, not a second path;
  - clicking `• List` on a line prefixed it with `- `.
- **Driven through `nextCommand()`, not the keyboard.** Keyboard injection was unreliable in
  this session's window — `Ctrl+B` on the *0053 baseline* also did nothing, with the caret
  visibly in the editor (the status line moved), so it is the injection harness and not this
  change. Each of the eleven commands answered `{"ok": true}` from
  `herdr-app do filetree-pro.<name>`, and a temporary `test-*` command ran the real functions
  inside the loaded mod and wrote their answers out:
  - `urlAt` over the real `link.md`: offsets 20/30/40/50 inside the address answer
    `https://github.com/cytron288/herdr-mods`, offset 0 (the `# Links` line) answers `null`,
    and offset 70 inside `file:///C:/Windows` answers `null` — `file:` is refused;
  - `strike` on `hello` → `~~hello~~`; `link` on `hello` → `[hello](url)`;
  - `bullets` on `a\nb\nc` → `- a\n- b\n- c`; `numbers` → `1. a\n2. b\n3. c`;
  - `tasks` on `- a\n- b` → `- [ ] a\n- [ ] b`; again on `- [ ] a\n- [ ] b` →
    `- [x] a\n- [x] b`.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-marks` (61), `test-tabs` (126), `test-edit` (145 — 99 before this spec),
  `test-indent` (21), `test-watch` (26), `test-paste` (27) still pass.

### Two things this pass did not confirm

- **The palette list.** `mod.json`'s six entries parse, and each passes `frame/palette`'s
  `modEntry` check when its logic is replayed against the installed file — but `Ctrl+Shift+P`
  in the running app did not list them. `frame/palette` is a shipped frame mod that reads
  `mods/*/mod.json` once at start and caches the answer, so a `palette` key added to a mod is
  not picked up by `app.restart`; the shipped frame is replaced at start from the app's own
  copy. That is host behaviour, not something this mod can change, and the declaration is the
  same shape `file-editor` ships.
- **`focusable: true`.** It was added and then **taken back out**: with it in place the panel
  still answered `handle.is_focused() === false` after a click, exactly as it did without it,
  and `Alt+L` did not move the keyboard onto it either. Since the `"focus"` branch is the half
  that makes `focusable` safe and it is harmless on its own, the branch stays and the flag
  does not — shipping a flag that does not do what it says is worse than not shipping it. If
  a later pass finds the pane-go path working, the flag is one line to put back.

## What this deliberately does not do

- **No `line-up` / `line-down`.** No chord with an arrow reaches a mod (0044, measured), and a
  button for it would be a fourth route to the same edit. `file-editor` has it because it can
  bind `Alt+Up`.
- **No `search-project`.** It needs a `project-search` mod to talk to. This mod has its own
  filter across unopened folders, which is a different question ("find a file" rather than
  "find in files"); bridging them is a spec of its own.
- **No CSV, PDF or HTML.** They are three renderers with their own state, not four small things.
  A spec each, if ever.
- **No remote saving.** `file-editor` writes to another machine through a shell script with a
  `cksum` check. This mod is read-only off this computer by design (ADR 0005's neighbourhood);
  changing that is an ADR, not a spec item.
- **No `formatShortcut`.** Its 51 lines cover three platforms' modifier glyphs and chord
  sequences; this mod needs one line per chord on one platform.
- **No `icns` / `tiff` / `heic`.** Three extensions on a Windows-only panel, for formats Windows
  does not produce. If a person asks, it is one word each in `IMAGE_EXT` — but nobody has.
