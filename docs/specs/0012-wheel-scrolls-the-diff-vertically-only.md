# 0012 — The wheel scrolls the diff vertically only

Reported: with the pointer over the diff, one turn of the wheel moves **both** bars — the
vertical one scrolls and the horizontal one shifts too. Horizontal movement should happen
only by dragging the horizontal bar.

## Why

The diff nests two scroll owners on the same pointer:

```js
.child(div().id("ft-diff-x").size_full().overflow_x_scroll() ...   // owns the wheel
  .child(div().w(<content width>) ...                              // the content
    .child(v_virtual_list("ft-diff", ...)))                        // also owns the wheel
```

`overflow_x_scroll()` "owns horizontal wheel and touch scrolling for overflowing children"
(`gpui-kit.d.ts`). The wheel event travels the element path, so the virtual list scrolls
vertically **and** the enclosing x-scroller receives the same delta and moves the content
sideways. One gesture, two axes.

This was invisible while the bars were mis-nested (spec 0011): the vertical bar moved with
the content, so both bars appearing to move looked like one bug. Now that the bars are
placed correctly, the two-axis wheel is its own, clearly visible behaviour.

## The change

Stop the wheel at the content, before it reaches the x-scroller:

```js
.child(div().w(<content width>).h_full()
  .on_scroll_wheel((e, cx) => cx.stop_propagation())   // <- new
  .child(v_virtual_list("ft-diff", ...)))
```

`cx.stop_propagation()` stops the event reaching the handlers **above** this element, which
is where `ft-diff-x` sits. The virtual list is *below* it and has already scrolled, so
vertical scrolling is untouched.

The horizontal bar keeps `mode("always")` and its own strip, and stays the only way to move
the content sideways — dragging it, as asked.

## What stays

- `overflow_x_scroll()` on `ft-diff-x`: it still clips the wide content and still gives the
  bar something to drive.
- Dragging the horizontal bar, and the keyboard/`scroll_to_item` paths that move the list.
- The vertical bar's `scroll_size(1, rows * rowHeight)` (spec 0011).

## What this does not do

- **No custom scrollbar.** The bar stays a real `Scrollbar`; only wheel routing changes.
- **No horizontal wheel at all**, including Shift+wheel and a trackpad's horizontal axis.
  That is the point of the request: sideways movement is the bar's job.
- **No change outside the diff.** The file list above keeps its own single vertical bar.

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- One wheel turn over the diff scrolls the rows and leaves the horizontal bar's thumb at
  the left end.
- Dragging the horizontal bar still moves the content sideways.
