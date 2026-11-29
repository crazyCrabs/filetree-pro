# 0013 — The diff in two columns, like VS Code's

Reported: the diff should look like the one VS Code Git Graph opens. Git Graph itself does
not draw a diff — it sends `viewDiff` to the extension host and VS Code's **native diff
editor** renders it. So the reference is VS Code's diff editor, not Git Graph's code.

A first version, to be judged on screen. If two columns read worse than the current
unified view in this panel, the unified view comes back (it stays in the file either way,
selected by width).

## What the native editor shows, and what is reachable here

| VS Code | here |
|---|---|
| two panes, old left, new right | **yes** — this spec |
| a line-number gutter per pane | **yes** |
| changed characters tinted inside a changed line | **yes** — `inlineDiff()` |
| collapsed unchanged regions | **no** — see below |
| syntax highlighting | **no** — ADR 0007 already settled this |
| whitespace-difference dots | **no** |
| click a line to open the file there | **no** — no editor jump in this mod |

**Why no folding.** `v_virtual_list` takes one row height for the whole list. Collapsed
regions would need per-row heights, which means either a second list or a rebuilt one;
both are a bigger change than this spec, and folding is the least visible part of the
look. It can be a later spec.

**Why no syntax highlighting.** Unchanged from ADR 0007: no tokenizer in this runtime, and
a grammar table per language is not worth it. In a diff the red/green sides carry the
meaning; a second colour layer fights them.

## The data

`diffRows()` already produces `{ kind, number, text }` per line, where `kind` is `"+"`,
`"-"`, `" "`, `"@"` or `""`. That is enough to pair the sides — the pairing is a second
pass, not a rewrite of the parser.

New: **`diffSides(rows)`** returns `{ left: [...], right: [...], longest }`, where each
entry is `{ number, text, kind, inline }`:

- A `" "` line goes to both sides, numbered on each.
- A run of `"-"` lines followed by a run of `"+"` lines becomes a **block**: the two runs
  are zipped index by index, so `-a`/`+b` share a row. Leftover lines on either side get
  a row with a blank partner.
- A `"@"` header goes to **both** sides as a header row, so each pane keeps its context.
- `""` (the `\ No newline` marker and anything unparsed) goes to both, unnumbered.

**`inlineDiff(a, b)`** compares the two texts of a paired row and returns the character
ranges that differ, for tinting. A plain LCS over characters, capped at 400 characters a
side; past that it returns nothing and the row keeps only its whole-line tint. The cap
matters: a minified `main.js` line is thousands of characters, and an O(n²) table on it
would stall the frame.

The pairing runs **once per diff**, in `showDiff()` / `showCommitDiff()` next to
`diffRows()`, not in the renderer — the renderer is called twice per frame and must stay
cheap.

## The layout

```
+------------------------------------------+
| ‹file name›                    ‹note›  × |   header, unchanged
+------------------------------------------+
|  12 │ old text          │  12 │ new text |   one row: two panes
|  13 │ removed          │     │          |
|     │                  │  13 │ added    |
+------------------------------------------+
| [======= horizontal bar =======]         |
+------------------------------------------+
```

- One `v_virtual_list` of **paired rows**, each row an `h_flex` of two panes. One list,
  not two: the sides must stay on the same row, and two lists would need their scroll
  positions synchronised every frame.
- Each pane is `flex_1().min_w(0)` with its own gutter (`w(gutter)`, right-aligned, `dim`)
  and its own text (`truncate`).
- A 1px vertical `border_color(t.border)` between the panes, and the row's own height
  stays `h` — the two panes never differ in height.
- Tints: the whole line keeps `alpha(tint, 0.12)` on its own side only. Inside a paired
  row, `inlineDiff()`'s ranges get `alpha(tint, 0.34)` behind the text.

**Each pane takes exactly half the panel, always.** Two columns side by side is the point;
a pane that grew to fit its longest line pushed its partner off screen — a 170-character
line in a 620px panel asked for ~1300px, and the left pane alone filled the viewport, so
the right one could not be seen at all. A long line therefore truncates inside its pane,
and the **unified view is where a long line is read whole**. The content is one panel wide
in split mode, so the horizontal bar stays inert until the panel itself is too narrow.

This was the user's choice after seeing both: panes that fit their content made the diff
horizontally scrollable but never showed both sides at once, which defeats two columns.

## Narrow panels

Below **`SPLIT_MIN = 560`** logical pixels the panel draws the **unified** view it has
today. Two panes in a 460px panel leave ~200px each, and a diff that truncates every line
twice is worse than one that truncates once.

`this.width` is already tracked by the panel's `on_size_change`, so the switch is a read,
not a new measurement. The unified renderer stays in the file, called when
`this.width < SPLIT_MIN`.

## What stays

- `diffRows()` and `diffTint()` — the parser and the tint choice are unchanged.
- The header strip, the `×`, the drag grip, `diffH` / `diffAutoHeight()` / `clampDiffH()`.
- Both bars: `Scrollbar.vertical("ft-diff")` and the bottom `BAR` strip for
  `Scrollbar.horizontal("ft-diff-x")`, siblings of `ft-diff-x` (spec 0011).
- The wheel stopping at the content (spec 0012).
- The unified renderer, as the narrow-panel fallback.

## What this does not do

- **No folding of unchanged regions** (above).
- **No syntax highlighting** (ADR 0007).
- **No per-pane horizontal scroll.** Both panes share one scroller, and since the content
  is one panel wide in split mode the bar stays inert. Two independent x-scrollers would
  let the panes drift apart, which is exactly what a diff must not do.
- **No inline-vs-split toggle button.** Width decides. A toggle can come later if the
  width rule reads wrong.

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- On a wide panel, a modified file shows two panes, each with its own line numbers, and a
  changed line's changed characters are tinted darker than the rest of the line.
- A pure addition shows its left pane empty on that row; a pure deletion shows its right
  pane empty.
- Narrowing the panel below `SPLIT_MIN` switches to the unified view with no error and no
  lost content.
- The horizontal bar scrolls both panes together; the wheel scrolls only vertically.
- Confirmed on a screenshot of a rendered panel.
