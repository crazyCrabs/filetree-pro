# 0072 — A one-second timer in front of a menu, and a focus helper used where it did not apply

`docs/specs/0072-select-all-arrives-late.md` describes the fix. This records the two mistakes
and the measurement that separates them.

## The two causes, and why they looked like one

Right-click → `Select all` did three visible things in the wrong order: the tree half flashed,
then a pause, then the text was selected. One gesture, so it read as one bug.

The probe showed two independent numbers:

```
   513ms  tick.consume     the answer was read
   514ms  focus.soon       handle.is_focused() === false
   569ms  editor.focus     the Editor got the keyboard
```

**The 513ms is `tick`.** `shared(NAME.textmenu)` was read in a `cx.timer.every(1000, …)`
callback. `setShared` re-renders every mod, so the panel is awake within ~6ms of the press — it
just does not look at the answer until the next tick. Three runs measured 108ms, 513ms and
967ms: the delay is a uniform draw from 0–1000ms, which is why it sometimes felt instant and
sometimes felt broken.

**The flash is `focusEditorSoon`'s first step.** That helper is two calls on purpose: it does
`handle.focus()` for the panel, then `code.focus()` 40ms later. It was written for the case a
*dialog* overlay closes, where the window is left with no focus owner and a bare `code.focus()`
is silently dropped (measured: `handle.is_focused()` stayed false). `handle.focus()` is the
panel, and the panel's keyboard belongs to the tree — hence the filter box's focus ring and the
lit cursor row, before the text.

## The decisions

**Read the answer in `render`, act one frame later.** `render` already runs on the `setShared`
wake-up, so the read costs nothing new. The *action* cannot run there — `set_selected_range`,
`focus()` and `cx.notify()` are all refused during a draw (spec 0060; the first attempt at this
fix failed with "This view could not be re-rendered"). `cx.timer.after(0, …)` is the deferral:
measured, range set and editor focused 10ms after the press.

`tick` keeps its copy as a fallback, and `seenTextMenu` makes whichever path arrives first the
only one that acts. Both paths call `textMenuAct`, so the three acts are written once.

**Rejected: reading the answer only in `render` and dropping the `tick` copy.** A frame is
requested by `setShared` today, but the `tick` copy is one line of insurance and costs nothing;
the alternative is a control that silently stops working if that stops being true.

**`selectAll` focuses the editor directly, falling back to the two-step.** A popup does not
leave the window ownerless — measured, `code.focus()` called straight from the menu answer
focused the editor in 14ms with no `handle.focus()` at all. The direct call is tried first; if
`editing` is still false 60ms later, `focusEditorSoon` runs, which is the dialog case.

**Rejected: changing `focusEditorSoon` itself.** It is correct where it is used — after a dialog
closes — and rewriting it to try-then-fallback would put the popup's needs into every caller.
The caller that knows which overlay just closed is the one that should choose.

**Rejected: a shorter `tick` interval.** A 100ms tick would still be up to 100ms late, and it
would run the whole highlight/commit-baseline body ten times a second for a menu that is pressed
rarely. The wake-up was already there; the answer was being read in the wrong place.

## What a future reader should not "fix"

- **`timer.after(0)` is not a no-op.** It is the only legal way to act from a render pass.
  Removing it restores the "This view could not be re-rendered" failure.
- **The direct `focus()` is not the two-step with a step missing.** A popup and a dialog leave
  the window in different states, and the 60ms fallback is what keeps the dialog case working.
- **`selectAll` must not call `handle.focus()` first.** That call is what lit the tree up; it is
  the reported bug, not a safety step.
