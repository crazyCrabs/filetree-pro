# 0041 — The editor follows the settings, and the file

Reported as a gap against `file-editor`, and it is five gaps in one function. `buildEditor`
(main.js:2638) is the only place an `EditorState` is made, and it passes four of the eight
options the constructor accepts. The four it leaves out are the four that decide how text
*looks*, so every open file looks the same as it did on the first day:

```
doc.code = EditorState.new({ language, readonly, value,
  font_family: settings().font_family, font_size: 12,
  syntax: { keyword, string, comment, function, type, number, constant } });
```

- **No `soft_wrap`**, and its default is `false`. In the shipped 320px panel a long line is
  a horizontal scroll: the one thing that makes reading a file in a side panel unpleasant.
- **No `tab_size` / `hard_tabs`**, so every file is 2 spaces with soft tabs. A Makefile —
  which cannot be indented with spaces — shows its tabs at the renderer's own width, and
  every tab-indented file draws its indent guides in the wrong place.
- **`font_size: 12` is a literal.** `settings().font_size` is what the terminals and the
  diff use (main.js:3820 reads it), so the same panel draws 13px diff rows above a 12px
  editor.
- **No Markdown syntax colours.** Headings, bold, quotes and list marks are all plain
  foreground, so Markdown source reads as undifferentiated text.

Two more, smaller, in the same area:

- **`raw_html` is left at its default `true`**, so HTML inside a Markdown file is rendered
  as HTML in the preview. `file-editor` passes `false` and shows the tags as text.
- **The `Editor` element is not given a `text_size`** (main.js:5048). `file-editor` sets
  both the state's `font_size` and the element's `text_size` (fe main.js:1599).

## What changes

### 1. Wrapping, on by default, toggled with `w`

`soft_wrap: this.wrap` in the constructor, and `this.wrap` comes from `prefs.wrap ?? true`.

**On by default.** The panel this mod lives in is 320px wide by default; the alternative is
a scrollbar for every line over about 40 characters. `file-editor` also defaults wrap on
(`wrap: o.wrap !== false`).

Toggling does **not** rebuild the editor:

```js
this.wrap = !this.wrap;
this.code.set_soft_wrap(this.wrap);
this.savePrefs();
```

`set_soft_wrap` keeps the text and the selection, so the undo history survives — a rebuild
would throw it away for a display preference. The key is `w`, next to `e` / `r` / `o` in
`key()`, and it is free: the only `w` in the file is `Ctrl+W` for closing a tab.

Two differences from the three keys beside it:

- **It works while the file is read-only.** `e`, `r` and `o` all guard on `this.base !==
  null` because they write to or reopen the file. Wrapping is a way of *looking* at it, so a
  commit's version or a truncated read wraps too.
- **It is allowed in both views.** `e` / `r` / `o` stay inside `if (this.view === "tree")`
  because those letters already mean something in Changes (`r` refreshes the list). `w`
  means nothing there, so restricting it would be a surprise with no benefit.

Like those three, it is unreachable while the editor has the keyboard: `key()` returns early
when `this.editing` is true, so `w` is a typed `w` until `Esc` or a click in the tree. That
is the existing rule for every tree-level key and it is not changed here.

No button. The file header already carries eight (main.js:4943–4953), and the title has
`flex_1` — a ninth would take the last of the name in a narrow panel. `w` is documented in
the README key table instead. See "What this deliberately does not do".

### 2. Indentation read from the file

A new pure function, `indentOf(name, text)`:

- `Makefile`, `*.mk`, `*.make` → `{ size: 8, hard: true }`. A Makefile's indentation must be
  a tab; rendering it as spaces is not a cosmetic difference.
- More leading tabs than space-indented lines → `{ size: 8, hard: true }`.
- Otherwise the most common step of 2, 4 or 8 between consecutive indented lines, over the
  first 2,000 lines → `{ size: step, hard: false }`.
- Nothing to go on (empty file, one level) → `{ size: 2, hard: false }`, the constructor's
  own default.

This is `file-editor`'s `edit.indent()` (fe edit.js:367) with its logic and its thresholds,
rewritten rather than imported: that file is not in this repo and a mod may import only
from its own folder.

Called once per editor, from `buildEditor`, on the text it is about to show — including the
draft, since a draft is what the person is looking at.

### 3. Font size from settings

`font_size: settings().font_size ?? 12` in the constructor, and `.text_size(...)` with the
same number on the `Editor` element. Both, because that is what `file-editor` does and what
the diff already does for its own rows.

### 4. Markdown syntax colours

Add the six keys the constructor documents for Markdown, mapped to the same theme roles the
code keys use:

```js
heading: t.ansi5, list: t.ansi5, code: t.ansi2,
quote: t.dim, link: t.ansi4, strong: t.ansi3, emphasis: t.ansi6
```

Unspecified Markdown keys fall back to the code keys, which is why only these six are needed.
They are passed for **every** file, not only `.md`: an unknown key on a non-Markdown
language is ignored, and branching here would mean two constructors to keep in step.

### 5. `raw_html(false)` on the preview

HTML inside a Markdown file shows as text. This is a behaviour change and the one item here
that a person may notice: a README with `<br>` or `<img>` will show the tag.

Chosen anyway, for two reasons: `file-editor` does it (fe main.js:1293), and the TextView's
HTML path is the one surface here we have never tested against real files. Showing tags is
predictable; rendering half of them is not.

## What stays

- **`buildEditor` stays the only place an `EditorState` is made.** Everything above is an
  argument to it, so a re-mount (spec 0040) rebuilds with the same options for free.
- **The undo history across a wrap toggle.** `set_soft_wrap`, not a rebuild.
- **`prefs` stays the one place view preferences live** (`showHidden`, `showSize`, `view`,
  `logAll`). `wrap` joins them.
- **No change to the find bar, the diff, the tree, or the tabs.**

## Verified by

- `scripts/test-indent.cjs` (new), against the real `indentOf` in `main.js` — **21 assertions,
  all passing**: Makefile / GNUmakefile / `.mk` / `.make`; a Makefile indented with spaces
  still reads as a tab file; `Makefile.ts` does not; tab-indented text; 2-, 4- and 8-space
  files; a 4-space file with one 2-space line (the common step wins, not the first); empty,
  one-line and single-level files; the first 2,000 lines deciding rather than the tail; no
  name and a `null` name; CRLF giving the same answer as LF.
- `scripts/test-tabs.cjs` — **49 assertions, all passing**, 13 of them new. They call the
  real `buildEditor` with `theme`, `settings` and `EditorState` stubbed and read the options
  object it passed: `soft_wrap` from the preference, `tab_size` / `hard_tabs` from the file,
  `font_size` 13 from `settings()` rather than the literal 12, the Markdown syntax keys, the
  document keeping its text for a re-mount, the mount stamp, and `readonly` still following
  `base === null`.
- `scripts/test-paste.cjs` (27), and the three temp tests — diff, `relTo`, author circles —
  all still pass.
- **On screenshots of the real panel** (320px, the shipped width):
  - A 179-character line in `long.ts` wrapped onto six rows, with no horizontal scrollbar.
  - `w` turned wrapping off and the same line became one row, cut at the right edge.
  - `four.ts` drew its 4-space steps; `Makefile` opened with its own tab indent.
- `node --check`; `pwsh -File scripts/install.ps1` reports `check passed`; repo copy and
  installed copy byte-identical; no `TEMP-TEST` left; `herdr-app status` reports
  `errors: []`.
- **Measured, and not what the spec hoped:** a literal tab is drawn about 2.4 columns wide
  by the stock renderer, so a Makefile's indent guides do not line up with eight columns.
  `tab_size` and `hard_tabs` are still passed and are still what `Tab` does; the width is
  the renderer's and a mod cannot set it. Recorded in the README's Limits rather than
  papered over.

## What this deliberately does not do

- **No per-file wrap.** `file-editor` keeps `wrap` per open file in `localStorage`. Here it
  is one preference for the panel. A per-file map grows without bound like the draft store
  does, and a file that genuinely wants wrap off is rare enough that `w` is one keystroke
  away. Revisit if it turns out to be wrong in use.
- **No `w` button in the header.** The header has eight buttons and a shrinking title; a
  ninth costs the file's name in the layout where the name matters most. If spec 0042 gives
  the tab strip real horizontal scrolling, a Wrap button fits there.
- **No fix for the renderer's tab width.** `tab_size` decides indentation and `Tab`, but the
  width a `\t` is drawn at belongs to Herdr's own text renderer, and a mod is given no say.
  Measured at about 2.4 columns, so a Makefile's guides do not line up with eight. The only
  fix is a native patch to the app (`file-editor` ships one and needs it built), which is out
  of scope for a mod. Recorded in the README's Limits.
- **No re-read of a file's indentation after it changes on disk.** That needs spec 0043's
  disk watch; until then indentation is read once, when the editor is built.
- **No Markdown toolbar** (bold, italic, list buttons). That is spec 0044's editing
  commands, and it needs the `replace`-based edit path that does not exist yet.
- **No right-side change ruler.** It needs a diff against `HEAD` per open file, which is a
  spec of its own (0045).
