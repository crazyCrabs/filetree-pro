# 0053 — Four small things the editor is missing

Four gaps against `file-editor`, each small on its own, grouped because they share a spec and
none of them needs a design decision. Anything larger — CSV tables, PDF pages, HTML snapshots —
is deliberately out (see the end).

## What changes

### 1. `Ctrl+D` selects the next occurrence

`file-editor` binds `cmd-d` to `next-same`, and VS Code binds the same chord to the same
command. This mod had no equivalent: selecting a word and replacing every use of it meant
selecting each one by hand or opening find.

`nextSame(text, sel)` is `file-editor`'s, ported as-is:

```js
function nextSame(text, sel) {
  if (sel.start === sel.end) { const word = wordAt(text, sel.start); return word ? { select: word } : null; }
  const needle = text.slice(sel.start, sel.end);
  let at = text.indexOf(needle, sel.end);
  if (at < 0) at = text.indexOf(needle);
  return at < 0 || at === sel.start ? null : { select: { start: at, end: at + needle.length } };
}
```

Two behaviours worth naming:

- **A collapsed caret selects the word under it.** That is the first press, and it is what makes
  the chord usable without selecting first.
- **It wraps.** From the last occurrence it goes back to the first, so pressing it repeatedly
  cycles rather than stopping.

**A selection, not several cursors.** The host's `EditorState` has no API for adding a cursor —
`set_selected_range` sets **the** selection. So this selects one occurrence at a time; it is
"select next same" as a move, not as a multi-cursor. Multi-cursor in `file-editor` is Herdr's
own (`Alt-click`, `Cmd-Alt-Up/Down`), and 0044 measured that no modified-arrow chord reaches a
mod, so this spec does not pretend to add it.

`Ctrl+D` is free in `keys.json`. It goes through `nextCommand` like 0051's four, for the same
reason: the editor has the keyboard while you are editing, and `key()` would not see it.

### 2. SVG is drawn, not shown as text

Spec 0030 draws images by extension, and **SVG was deliberately not in the list** — it was left
out because an SVG is text and might be edited. That reasoning was about editing, and it does
not survive the question "what happens when you open one": a wall of markup, which is never
what a person wanted.

**The host decodes SVG.** This was the one thing the spec could not settle on paper, so it was
measured first: a 120×80 SVG with a green rect and a yellow circle drew as exactly that picture,
at the right size, with `a.svg 171 B` under it. So the whole feature is one word in a list:

```js
const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg"];
```

`file-editor` needs `svgDimensions()` because it rasterises the SVG itself and a picture with no
intrinsic size comes out at the wrong scale. This mod hands the path to the host's image
element, which reads the file's own `width`/`height`/`viewBox`. **`svgDimensions` is therefore
not ported** — it would be a function nothing calls.

An SVG is still text on disk, and the image path never reads it as text: `stageImage` copies the
bytes and the pane draws the copy.

### 3. A link can be clicked

In a rendered Markdown page, clicking a link opens it in the browser. **That is the host's
default**, not something this mod adds: `TextViewElement.on_link_click` *overrides* the default
opening and reports the URL instead, so the feature is not calling it. `raw_html(false)` stays,
so an HTML tag in the source is visible rather than being a click target.

**Source `Ctrl`+click is deliberately not done.** `file-editor` has `urlAt(text, selection)`
because it owns its editor's mouse events; this mod does not — the `Editor` element handles its
own clicks and a mod cannot see them. A spec item that cannot be built is not built.

Scope of what opens: whatever the host hands to the browser. A `file://` link is a path, and
this mod does not narrow that — it also does not add to it.

### 4. The change line says where the caret is

The line under the editor (0047) gains a position at the right, before the arrows:

```
+2 −1  2 changes          12:5       ‹ ›
```

`line:column`, 1-based, both from `selected_range().end` through the text. The host exposes no
line/column, so `position(text, at)` counts it, clamping `at` to the text length — a truncating
read can leave a selection past the end, and `1:100` for a two-character file is a lie a person
would notice.

**It is recomputed in `render`, not cached.** `EditorState` reports no selection-change event, so
there is nothing to hang an update on: it is right while typing (which fires `change`) and one
move stale after a bare arrow key. That is stated rather than papered over; a cached value would
be stale in exactly the same places and wrong in more.

## What stays

- **Everything in 0050–0052.** This spec is additive.
- **The image pane's extension list** for the other formats. SVG joins it; nothing leaves it.
- **The find bar.** `Ctrl+F` still opens it; `Ctrl+D` does not replace it.

## Traps to watch for

- **`Ctrl+D` in a terminal is the app's**, but this binding is scoped to `mod:filetree-pro`.
  Same note as 0051.
- **A selection that is past the end.** A truncated read leaves `selected_range()` naming an
  offset the text no longer has; `position` clamps, and `nextSame` answers `null` rather than
  slicing something odd.
- **An SVG with no size at all.** The host draws it at whatever its own default is; this mod
  does not measure it and does not pretend to.

## Verified by

- `scripts/test-edit.cjs`, against the real `nextSame`:
  - a collapsed caret selects the word under it, and answers `null` with no word there;
  - a selection selects the next occurrence, not the current one;
  - from the last occurrence it wraps to the first;
  - a needle that appears once answers `null` (no move, so the chord does nothing rather than
    re-selecting).
- `scripts/test-edit.cjs`, against the real `position`:
  - offset 0 is `1:1`; the first character of a line is column 1; a middle column counts from
    the line start;
  - an offset past the end clamps instead of reporting `1:100` for a two-character file;
  - CRLF text counts the line after the newline, not between the two bytes.
- A real-panel pass, on screenshots:
  - **`Ctrl+D`** on `big.txt`: the first press selected `line` on row 1, the second moved the
    selection to `line` on row 2, the third to row 3.
  - **`行:列`**: the change line showed `1:1` on opening and `1:5` after a click five characters
    into the first line.
  - **SVG**: `a.svg` drew as a green rectangle with a yellow circle, at 120×80, with
    `a.svg 171 B` under it — not as markup.
  - **A link**: a rendered Markdown page showed both links as links. The click itself is the
    host's default and was not driven from a script (that would open a browser window); what
    this spec adds is not overriding it.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-marks` (61), `test-tabs` (126), `test-edit` (99), `test-indent` (21), `test-watch` (26),
  `test-paste` (27) still pass.

## What this deliberately does not do

- **No multi-cursor.** `EditorState` cannot add one, and the chords that would drive it are
  modified arrows, which 0044 measured as never arriving.
- **No `Ctrl`+click on a URL in source.** The `Editor` owns its mouse events and a mod cannot see
  them; `file-editor` can only because it owns its editor.
- **No `svgDimensions`.** The host decodes SVG and reads its size itself; the function would be
  dead code.
- **No CSV table.** A paged, column-resizable, cell-editable table is a second renderer with
  its own state; it is a spec of its own and not obviously worth one for a file tree's preview.
- **No PDF.** It needs Poppler on the machine, and a file tree that fails to show a PDF because
  a binary is missing is worse than one that says "not shown here".
- **No HTML snapshot.** It needs a headless browser and a loopback server; the security surface
  is not worth a preview.
- **No fetching.** A clicked link opens the browser; nothing is downloaded by the panel.
- **No line numbers in the gutter.** The host draws no gutter a mod can reach; the change line's
  `12:5` is the substitute.
