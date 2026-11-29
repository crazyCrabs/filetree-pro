# 0005 — Tools inside the filter box

## Why

The filter row is `[ filter box (flex_1) ][ +  −  ↺  ⟳ ]` — six or seven 20px buttons
outside the box. On a 372px panel the box shrinks to make room for them, so the field
that is typed into is the narrowest thing on the row and the buttons are the widest. The
row also has two different backgrounds: the box is `t.canvas` with a border, the buttons
sit on the panel's own background.

The space is there; it is just on the wrong side. Moving the tools inside the box gives
the text back the width the buttons were taking and makes the row one object instead of
two.

## What changes

The filter row becomes one bordered box containing, left to right:

1. the search glyph,
2. the `Input`, `flex_1`,
3. the clear `×`, when there is a query,
4. a 1px vertical divider,
5. the view's tools.

So the container keeps `.flex_1().min_w(0)` and the tools become its children instead of
its siblings. `Input` stays `flex_1` inside, which is what shortens the typing area
rather than the box.

Details:

- The tools keep their current ids, tooltips, glyphs and handlers — `button()` is
  unchanged, only the parent changes.
- A divider (`div().w(1).h(14).bg(t.border)`) separates the text from the tools, so the
  row reads as "field, then actions" rather than as one long strip of glyphs.
- The box's left padding stays 8 and its right padding drops to 4, so the last button's
  own padding is the box's edge and the tools do not look inset twice.
- The row keeps `.gap(2)` between the divider and the buttons, but the outer `.gap(2)`
  that separated box from tools is no longer needed and is dropped.
- The clear `×` moves before the divider, so it belongs to the text it clears.

No key, no config, no behaviour change: every button does what it did.

### Widths

Nothing here is a fixed width. `Input` is `flex_1`, so on a narrow panel the text area is
what gives way; on a wide one it grows. The buttons stay `flex_none` at 20px. The total
is the same as before minus the outer gap — the box now uses the full row.

## What this does not do

- **No overflow menu.** If a future view needs more buttons than fit, the answer is a
  menu, not shrinking the glyphs further. Not needed at six.
- **No relabelling.** The buttons stay glyphs with tooltips; adding text labels would
  cost more width than the box just gained.
- **No change to the Changes view's footer hints.** Those are key reminders, not buttons.

## Verified by

- Both views: the filter box spans the row, and the tools sit inside its right edge.
- Typing still filters; `×` still clears; every tool still does what its tooltip says.
- At the narrowest useful width (about 260px) the text area is still wide enough for
  several characters and no button is clipped.
- The row has one background and one border, not two.
