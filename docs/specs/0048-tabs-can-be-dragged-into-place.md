# 0048 — Tabs can be dragged into place

Twenty tabs can be open (spec 0028) and their order is the order they were opened, with
pinned ones first. That is predictable and it is also fixed: a tab opened at the wrong moment
sits in the wrong place for as long as it is open, and the only way to move it is to close it
and open it again.

This adds dragging. Press a tab, move it left or right, release. Nothing else changes.

## The one thing the host will not do

There is **no `transform` and no `translate`** on `Element` (`gpui-kit.d.ts`, checked). So a
tab cannot be lifted out of the strip and follow the pointer — the usual "ghost tab under the
cursor" is not available, and neither is a floating preview.

What is available is a repaint. So the drag **reorders the strip live**: as the pointer
crosses a neighbour's midpoint, the array is reordered and the strip redraws with the dragged
tab in its new slot. The tab jumps from slot to slot instead of sliding.

That is the whole feedback, and it is honest: the thing that moves on screen is the real
order, not a picture of it. It also means there is nothing to undo on release — the order is
already what the person sees.

## The model

One pure function decides where the tab goes:

```
tabSlot(widths, from, at, gap, lo, hi) → index
```

- `widths` — every tab's width, in the same unit as `at`, in strip order.
- `from` — the dragged tab's index now.
- `at` — the pointer's x in the strip's content coordinates.
- `gap` — the space between tabs (`TAB_GAP`, 2).
- `lo`, `hi` — the slots this tab is allowed to land in.

It answers the number of tabs whose **midpoint** is left of the pointer, not counting the
dragged one:

```js
let x = 0, count = 0;
for (let i = 0; i < n; i++) {
  if (i !== from && x + widths[i] / 2 < at) count++;
  x += widths[i] + gap;
}
return Math.max(lo, Math.min(hi, count));
```

Two properties make it the right rule rather than an approximation:

- **A click never reorders.** At the press the pointer is inside the tab, so `at` is between
  the dragged tab's own left edge and its right edge. Every tab before it has its midpoint
  left of that, every tab after has its midpoint right of it, so `count === from`. No
  threshold, no "did it move 3px" flag: the arithmetic already says "same place".
- **It is the insertion index directly.** `count` is how many tabs end up before the dragged
  one, which is the index to insert at once it is spliced out — for a move left or right
  alike (`splice(from, 1)` then `splice(count, 0, d)`).

`lo`/`hi` keep a drag inside its own group. Pinned tabs are first (`pinOrder`), and dragging an
unpinned tab past them would put it in a region it does not belong to. VS Code has the same
rule for the same reason: pinned tabs are a separate region, not a state a drag can set.

## What the drag needs from the pointer

The tab's own press gives the two numbers that make `at` computable without ever measuring
where the strip is:

```
at = left(from) + grab + (pointerX_now - pointerX_press) / zoom
```

- `grab` is `local_position.x` at the press — how far into the tab the pointer went.
- `left(from)` is the sum of the widths before it plus the gaps.
- `pointerX_now - pointerX_press` is the movement, divided by `zoom` because `e.position` is
  window px while widths are layout px.

No element's absolute position is needed, so the strip's own scroll offset cancels out: a
dragged tab in a scrolled strip behaves exactly like one at the start.

The widths come from `on_size_change` on each tab — the documented way to measure a layout
box, and the reason each tab already has a stable id (`ft-tab-<id>`). They are kept in a map
and never notified: a measurement is not a change.

## What changes

| Piece | Change |
|---|---|
| `TAB_GAP` | new constant, `2`, matching the strip row's `gap(2)` |
| `tabSlot` | new pure function, above the tab code |
| `this.tabW` | `Map` of tab id to width, filled by `on_size_change` |
| `this.tabDrag` | `{ id, from, grab, x }` while a drag is live, else `null` |
| tab's `on_mouse_down` | records the drag and activates the tab |
| tab's `on_size_change` | records its width |
| root `on_mouse_move` | calls `moveTabDrag` alongside the other three drags |
| root `on_mouse_up` / `on_hover(false)` | calls `endTabDrag` |
| `moveTabDrag` | computes the slot and reorders in place |

The reorder **must be in place** (`splice`), for the reason spec 0035 gives: the global that
carries the documents to the next mount points at that array.

It also **rewrites `seq`** for every tab in strip order. `pinOrder` sorts by `seq`, so without
that a later pin toggle would sort the tabs back to open order and silently undo the drag.
After a drag, `seq` *is* the strip order, which is what a pin should preserve.

## What stays

- **Pinned first.** A drag reorders within a group and stops at the boundary; it never pins or
  unpins. Pinning stays where it is — the tab menu's **Pin** and nothing else.
- **The temporary-tab rule.** Dragging is looking at a tab, not working in it, so a preview
  tab stays a preview. Only an edit, a pin or a double-click keeps it (spec 0042).
- **`‹` `›`, `×`, the right-click menu, `Ctrl+W`.** Untouched.
- **The strip's scroll position.** The drag does not scroll the strip; a tab dragged past the
  edge reorders by arithmetic, and the strip is not moved to follow it.
- **Close order.** `closeTargets` reads the array, so "Close Others" after a drag closes the
  tabs that are now on the right of the one clicked — which is what it should mean.

## Traps to watch for

- **No `transform`.** Do not reach for one; the redraw is the animation.
- **`on_size_change` needs a stable id, and on a plain `div()` it does not fire at all**
  (RECIPE). Tabs already carry `ft-tab-<id>`, and the handler is added on the same element
  that has it. If a width is missing the drag answers "no move" rather than guessing.
- **`e.position` is window px, widths are layout px.** Divide the movement by `zoom` before
  mixing them, or the slot boundaries land in the wrong place at any zoom but 1.
- **`pressed_button` going away is the release.** A release outside the window never sends
  `on_mouse_up`, so the move handler has to end the drag when `pressed_button` is absent —
  the same guard the tree, pane and diff drags use.
- **A click must not reorder.** It does not, by the midpoint rule; do not add a movement
  threshold on top, because then a small drag would do nothing at all.
- **`pinOrder` returns a new array.** The drag must not use it; it splices in place.

## Verified by

- `scripts/test-tabs.cjs` — **112 assertions, all passing**, 18 of them new for `tabSlot`:
  - a press inside a tab answers its own index, for the first, a middle and the last tab,
    and at a tab's right edge;
  - moving right past one midpoint answers that index, and past two answers two;
  - moving left the same, plus "left of every midpoint moves to the front";
  - dragging past either end clamps to the first and last slot;
  - uneven widths put a narrow tab's midpoint where its own width says, which is what makes
    this a midpoint rule and not a tab count;
  - `lo`/`hi` stop an unpinned drag at the pinned boundary and keep a pinned tab inside it;
  - one tab, no tabs, and an unmeasured (0-width) tab all answer a valid index.
- A **real mouse drag**, driven with `SetCursorPos` and `mouse_event` against the running
  panel, with a `TEMP-TEST` block logging the numbers the handlers received:
  - the press logged `local.x` 49.3 and `w` 104.67 — the tab's own measured width, from
    `on_size_change`;
  - 30 pointer moves arrived at the panel root, each carrying a position;
  - `from` went **1 → 2 and back**, so the array was reordered mid-drag rather than on release;
  - on screen the strip went from `UPSTREAM.md · RECIPE.md · README.md` to
    `UPSTREAM.md · README.md · RECIPE.md` — confirmed on a magnified crop.
- A `TEMP-TEST` block also drove the full path directly, with the widths the strip measured
  (`[112, 104.67, 126]`): dragging the last tab to the front left it first, `seq` rewritten
  to `[0, 1, 2]`, and `tabDragged` set; a 1px move left the order alone.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`; `herdr-app status` reports `errors: []`.
- `test-marks` (46), `test-edit` (79), `test-indent` (21), `test-watch` (26), `test-paste`
  (27) still pass.

## What the real drag cost to measure

The click coordinates were wrong three times before the drag worked, and the reason is worth
recording because it is not about this mod: `herdr-app shot` writes a **2560×1528** PNG while
`SetCursorPos` speaks a **1706×1066** coordinate space (the desktop's scaled space on a 150%
display). A screenshot coordinate has to be divided by about 1.5 before it is a click
coordinate. Two of the failed attempts were also reading the wrong row: the tree's file rows
and the tab strip are both white text on the same background, and the crop that "showed the
tabs" was showing the tree.

The probe was the thing that settled it. It logged `local.x` and the tab's width, so the tab's
left edge came out as `pos.x - local.x` — arithmetic instead of a guess — and the next click
landed.

## What this deliberately does not do

- **No ghost tab.** There is no `transform`, so a tab cannot leave the strip; the redraw is
  the feedback instead of a picture of one.
- **No drag between groups.** A drag never pins or unpins. That is a state change, and the
  menu is where state changes live.
- **No auto-scroll at the strip's edge.** A tab can be dragged to a slot that is off screen,
  and the strip does not chase it. Scrolling the strip is `‹` `›`'s job and it already works.
- **No reordering by keyboard.** The strip is a row of tabs, not a list with a cursor; a
  keyboard move would need a focus model the strip does not have.
- **No persistence across a restart.** Tab order is part of the run, like the open tabs
  themselves (0035). Saving it would mean saving the tabs, which is a separate decision.
