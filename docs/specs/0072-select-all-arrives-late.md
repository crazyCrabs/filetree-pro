# 0072 — `Select all` acted late, and took the keyboard through the tree first

## What is wrong

Right-click the preview, press `Select all`. The text is selected a beat later, and before
that the tree half flashes as if it had been clicked: the filter box takes the focus ring and
the cursor row lights up.

Two separate causes, both measured on a real panel with a probe written to
`shared.json`:

```
     0ms  menu.click          the row was pressed
   513ms  tick.consume        the answer was finally read
   513ms  selectAll
   513ms  range.ok            set_selected_range worked
   514ms  focus.soon          handle.is_focused() === false
   559ms  focus.code
   569ms  editor.focus        the Editor finally has the keyboard
```

**1. The answer waits for a one-second timer.** `shared(NAME.textmenu)` is read in `tick`,
which runs on `cx.timer.every(1000, …)`. A menu press therefore lands somewhere in a 0–1000ms
window: 108ms, 513ms and 967ms were all seen. `setShared` re-renders every mod, so the panel
*wakes up* within a few milliseconds of the press and then does nothing with it, because the
answer is only looked for once a second.

**2. `selectAll` takes the keyboard through the panel.** It called `focusEditorSoon`, which is
a two-step: `handle.focus()` (the panel, i.e. the tree half) then, 40ms later, `code.focus()`.
That first step is what lights up the tree. The two-step exists because a *dialog overlay*
closing leaves the window with no focus owner, where `code.focus()` is silently dropped. A
**popup** does not: measured, `code.focus()` called straight from the menu's answer focused the
editor in 14ms with no `handle.focus()` at all.

## The fix

**Read the answer in `render`, act on the next frame.** `render` already runs the moment
`setShared` lands, so the answer is taken in ~6ms instead of up to a second. The action itself
still cannot run inside `render` — `set_selected_range`, `focus()` and `cx.notify()` are all
refused there, which is why spec 0060 moved `cx.notify()` out and why the first attempt at this
fix failed with "This view could not be re-rendered". `cx.timer.after(0, …)` is the one-frame
deferral: measured, the range was set and the editor focused **10ms** after the press.

`tick` keeps its copy of the same block. A `tick` that runs between the render and the timer
would otherwise consume the answer a second time; `seenTextMenu` makes both paths idempotent,
and the `tick` copy is what still works if a render is not requested for some reason.

**`selectAll` focuses the editor directly, and only falls back to the two-step.** The direct
call is tried first; if `editing` is still false 60ms later (the dialog case), `focusEditorSoon`
runs as before. That keeps the one situation the two-step was written for and drops it from the
common one.

## Verification

- A probe on the real panel: press → text selected, `editor.focus` at **+14ms**, and **no
  `focus.soon` / `handle.focus()`** in the log at all.
- A screenshot taken 350ms after the press shows the whole document highlighted and the tree's
  cursor row unchanged.
- `scripts/test-copy.cjs` gains the ordering assertion: `selectAll` must call `code.focus()`
  before anything that touches `this.handle`.
- All existing assertions still pass.

## What this deliberately does not do

- **No `render`-side action without the deferral.** Calling `selectAll` from `render` throws;
  the `timer.after(0)` is not decoration.
- **No removal of `focusEditorSoon`.** It is still the right call after a dialog closes, and
  the fallback in `selectAll` is what reaches it there.
- **No change to `Copy`.** It reads its text from the menu's snapshot and needs no focus at
  all; only `Select all` had to take the keyboard.
