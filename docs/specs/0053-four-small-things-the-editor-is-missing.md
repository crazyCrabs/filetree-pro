# 0053 — Four small things the editor is missing

Four gaps against `file-editor`, each small on its own, grouped because they share a spec and
none of them needs a design decision. Anything larger — CSV tables, PDF pages, HTML snapshots —
is deliberately out (see the end).

## 1. `Ctrl+D` selects the next occurrence

`file-editor` binds `cmd-d` to `next-same`, and VS Code binds the same chord to the same
command. This mod has no equivalent: selecting a word and replacing every use of it means
selecting each one by hand or opening find.

`nextSame(text, sel)` is `file-editor`'s, ported as-is:

```js
export function nextSame(text, sel) {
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

## 2. SVG is drawn, not shown as text

Spec 0030 draws images by extension, and **SVG is deliberately not in the list** — it was left
out because an SVG is text and might be edited. That reasoning holds for editing and not for
viewing: opening a `.svg` today shows a wall of markup, which is never what a person wanted.

`file-editor` renders SVG in full colour. It can, because it stages a raster; this mod's image
path already stages a copy (`stageImage`), so the same route works.

What changes:

- `IMAGE_EXT` gains `svg`, and `imageExt` answers `svg` for it — but only for **display**.
- An SVG opened in the tree still opens the **editor** (it is text, and the Source button
  exists for the same reason Markdown has one). The image pane is what the *preview* draws,
  reached the same way Markdown's rendered view is.
- Sizing: `file-editor`'s `svgDimensions()` reads `width`/`height`, falling back to `viewBox`,
  because a raster of an SVG with no intrinsic size comes out at the wrong scale. That function
  is ported.

**No rasterisation here.** GPUI's image element takes a path; whether it decodes SVG is the
host's question, and the first thing the implementation does is open one and look. If it does
not, the fallback is the honest one: show the markup as text and say so, rather than a blank
pane.

## 3. A link can be clicked

Two places:

- **In a rendered Markdown page**, clicking a link opens it. `TextView.markdown` gives selection
  ranges, and `file-editor` maps them back to source offsets (`markdownLinks`). This mod's
  rendered view is `TextView.markdown(...).selectable(true)` with no link handling, so a link
  is currently selectable text and nothing more.
- **In source**, `Ctrl`+click on a URL opens it. `file-editor`'s `urlAt(text, selection)` finds
  the URL under the caret.

Both end at `cx.open_url(url)`, which the host provides. The URL is opened in the **browser**,
not fetched — a mod that fetched a URL from a file would be a surprise.

Scope: `http`/`https` only. A `file://` link is a path, and opening arbitrary paths from file
content is a different feature with a different risk.

## 4. The change line says where the caret is

The line under the editor (0047) already has the space and the shape:

```
+2 −1  2 changes                    ‹ ›
```

It gains a position at the right, before the arrows:

```
+2 −1  2 changes          12:5       ‹ ›
```

`line:column`, 1-based, both from `selected_range().end` through the text. It updates on the
same `change` event the marks already listen to, and it is computed from the text, not from an
editor API — the host exposes no line/column.

This is the one item that is not in `file-editor`: it has a footer with sizes and counts but not
a cursor position. It is here because the line exists and a cursor position is the most-asked
question of an editor that has no gutter.

## What stays

- **Everything in 0050–0052.** This spec is additive.
- **The image pane's extension list** for the other formats. SVG joins it; nothing leaves it.
- **The editor for SVG.** It stays text-editable; only the preview draws it.
- **The find bar.** `Ctrl+F` still opens it; `Ctrl+D` does not replace it.

## Traps to watch for

- **`Ctrl+D` in a terminal is the app's**, but this binding is scoped to `mod:filetree-pro`.
  Same note as 0051.
- **`TextView.markdown` link mapping is offset arithmetic**, and a Markdown link's rendered
  range does not equal its source range. `file-editor`'s `markdownLinks` builds the map from the
  source text; porting it means porting that, not guessing.
- **An SVG with no `width`/`height` and no `viewBox` has no size.** `svgDimensions` answers
  `null` and the pane must say so rather than draw a 0×0 image.
- **A click in a rendered page must not also select.** `on_selection_change` fires for a click
  that moves the caret; the link handler has to distinguish "the person clicked a link" from
  "the person selected text that happens to include a link".

## Verified by

- `scripts/test-edit.cjs`, against the real `nextSame`:
  - a collapsed caret selects the word under it;
  - a selection selects the next occurrence, not the current one;
  - from the last occurrence it wraps to the first;
  - a needle that appears once answers `null` (no move, so the chord does nothing rather than
    re-selecting);
  - a needle with no word under a collapsed caret answers `null`.
- `scripts/test-edit.cjs`, against the real `svgDimensions`:
  - `width="10" height="20"` answers `{width: 10, height: 20}`;
  - only a `viewBox` answers its two last numbers;
  - neither answers `null`;
  - a `viewBox` with a zero side answers `null`.
- A real-panel pass, on screenshots:
  - `Ctrl+D` twice on a word selects the word, then its next occurrence;
  - opening an `.svg` shows the markup in the editor and its picture in the preview;
  - clicking a link in a rendered Markdown page opens the browser;
  - the change line shows `12:5` and it follows the caret.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-marks` (46 + 0050/0052's), `test-tabs` (126), `test-indent` (21), `test-watch` (26),
  `test-paste` (27) still pass.

## What this deliberately does not do

- **No multi-cursor.** `EditorState` cannot add one, and the chords that would drive it are
  modified arrows, which 0044 measured as never arriving.
- **No CSV table.** A paged, column-resizable, cell-editable table is a second renderer with
  its own state; it is a spec of its own and not obviously worth one for a file tree's preview.
- **No PDF.** It needs Poppler on the machine, and a file tree that fails to show a PDF because
  a binary is missing is worse than one that says "not shown here".
- **No HTML snapshot.** It needs a headless browser and a loopback server; the security surface
  is not worth a preview.
- **No fetching.** A clicked link opens the browser; nothing is downloaded by the panel.
- **No line numbers in the gutter.** The host draws no gutter a mod can reach; the change line's
  `12:5` is the substitute.
