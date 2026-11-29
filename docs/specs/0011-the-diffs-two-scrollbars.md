# 0011 — The diff's two scrollbars stop crossing each other

Reported: the horizontal bar in the diff works, but while scrolling left and right the
**vertical** bar travels diagonally — it slides from top-right to bottom-left and back.
Dragging the vertical bar on its own is fine.

## Why

The two bars were written *inside* the horizontal scroller, not beside it. `ft-diff-x`'s
`.child(...)` call spanned both `Scrollbar`s, so both were children of the scrolling
content:

```js
.child(div().id("ft-diff-x").size_full().overflow_x_scroll().track_scroll(this.diffX)
  .child(div().w(<content width>) ... )            // the content, wider than the panel
  .child(Scrollbar.vertical("ft-diff") ... )       // <- inside the scroller
  .child(Scrollbar.horizontal("ft-diff-x") ... )   // <- inside the scroller
```

That one nesting mistake explains every symptom:

- The vertical bar is a child of the scrolled content, so it **translates left** with the
  content when the horizontal offset grows. That is the diagonal drift.
- Dragging the horizontal bar moves the content, which moves the vertical bar.
- Dragging the vertical bar alone moves no content, so it looks normal.

It also explains a red herring that cost a long detour: while the bars were inside the
scroller, **any** attempt to give them their own box (a wrapper, `top/bottom`, `h_full`)
broke rendering entirely — the box was being laid out as part of the scrollable content,
where a full-size box has nothing to measure against.

The earlier diagnosis in this spec — "both bars are `absolute().inset_0()` overlays on
one parent, so each measures against a box that includes the other's strip" — was wrong.
`Scrollbar` still "has no size or position of its own — it fills the element it is put in"
(`gpui-kit.d.ts`), but the element it was filling was the scrolled content, not the panel.

## The change

One character: close the `ft-diff-x` `.child(...)` call **before** the two bars, so they
become siblings of the scroller instead of its children.

```js
.child(div().id("ft-diff-x").size_full().overflow_x_scroll().track_scroll(this.diffX)
  .child(div().w(<content width>) ... ))          // <- one extra `)` closes the scroller here
.child(Scrollbar.vertical("ft-diff").viewport_from_layout()
  .scroll_size(1, d.diff.length * h).absolute().inset_0())
.child(Scrollbar.horizontal("ft-diff-x").mode("always")
  .absolute().left(0).right(BAR).bottom(0).h(BAR))
```

The bars stay as they were otherwise: `inset_0` for the vertical one (its box is the
panel, which is what it should measure against), and the bottom `BAR`-tall strip for the
horizontal one, stopping `BAR` short of the right so the two strips do not overlap in the
corner.

## How this was found, and why it took so long

A hand-rolled paren counter said the bars were already siblings (`d=1`). It did not skip
string literals and comments, so the `(` inside `"ft-diff-x"`, inside comments, and
inside the template text all skewed the depth. A scanner that skips strings, template
literals, line comments and block comments gives the true answer: the scroller's
`.child(` ran from line 2134 to **2168**, swallowing both bars.

Two lessons, both now in `RECIPE.md`:

- **Never count parens by hand or with a naive counter.** Use a scanner that skips
  strings and comments, or let the parser say so (`herdr-app check` reports the exact
  line and column).
- **"A wrapper makes the panel blank" is a symptom, not a constraint.** When adding a
  box breaks rendering, suspect that the element is not where you think it is in the
  tree before concluding the box model is at fault.

## What stays

- `Scrollbar.vertical("ft-diff")` and `Scrollbar.horizontal("ft-diff-x")` — names and
  pairing unchanged.
- `overflow_x_scroll()` on `ft-diff-x`, and the explicit content width that makes it
  scrollable (spec 0002).
- `mode("always")` on the horizontal bar, `viewport_from_layout()` and
  `scroll_size(1, rows * rowHeight)` on the vertical one.
- `pb(8)` on `ft-diff-x`, which keeps the content clear of the horizontal strip.

## What this does not do

- **No change to the list's virtualisation.** `v_virtual_list` still draws only the
  visible rows.
- **No new scrollbar for the commit list.** That one is a single vertical bar with no
  horizontal sibling, so it has nothing to cross.
- **No `overflow_x_scrollbar()`.** Its bar follows the theme and defaults to showing only
  while scrolling, and `.mode("always")` on it made the content disappear. The
  hand-placed pair is what works.

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- A rendered panel shows the diff with its horizontal bar along the bottom.
- Dragging the horizontal bar left and right leaves the vertical thumb's x fixed.
- Dragging the vertical bar up and down leaves the horizontal thumb's y fixed.
