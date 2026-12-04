# 0056 — Dragging a file onto a folder, and what it would cost

Spec 0055 takes the parts of `file-explorer` this mod's list can carry. This one is the part it
cannot, written down so the decision is on record rather than implied by silence.

## What upstream does, and why it works there

`file-explorer`'s tree is built every frame:

```js
.children(list)          // every row, every frame, from `rows("", 0, [], …)`
```

Each row carries four registrations:

```js
.drag_paths([absolute], { on })
.on_mouse_down("left", (e, cx) => { … this.drag = { path, name, dir, x, y }; this.over = null; cx.notify(); })
.on_mouse_move((e, cx) => { if (this.drag) { this.stir(e, cx); this.aim(into, cx); } })
.on_mouse_up("left", (e, cx) => { this.aim(into, cx); this.release(cx, path, e.click_count); })
```

and the panel root carries two more:

```js
.on_window_mouse_move((e, cx) => this.follow(e, cx))   // only while `this.drag`
.on_window_mouse_up("left", (_e, cx) => this.ended(cx))
```

plus `on_mouse_down_out` and a root `on_mouse_down` that ends a drag whose release was never
seen. About 120 lines, and every one of them is load-bearing: the drag has to survive the
pointer leaving the panel, has to know when the button came up somewhere the app never saw, and
has to distinguish a click from a drag (`DRAG_FROM = 2` px).

## Why it cannot live in this mod's list

`v_virtual_list`'s renderer is called for the visible range only, and its contract is stated in
the host's own types:

> The rules of a virtual list's renderer apply unchanged: **no handlers and no retained state
> inside it**, and `cx.notify()` is refused there.

Three of the four row registrations are handlers, the drag state is retained state, and
`stir()` calls `cx.notify()` on the frame the drag begins. All four are refused.

**Measured, not assumed.** Spec 0052 hit this four times in a row while building the change
ruler — `h_flex` children cannot read a sibling's height, `absolute` + `top("4.5%")` draws one
bar, `flex_grow` draws one bar, `h(0)+flex_grow(1)` draws one bar — and 0054 confirmed the
neighbouring fact that `drag_paths` is *not* a handler and therefore does survive inside the
renderer. The line is where the host's doc draws it: attributes yes, handlers no.

## The three ways out, and why each is refused for now

### A. Build every row (`.children(list)`)

What upstream does. Correct, proven, and it gives up the thing this list was chosen for.

The tree draws up to 2000 entries per folder (`PER_FOLDER`), expanded across a path that can be
dozens deep. 0052's lesson applies in reverse: a frame that builds thousands of row elements is
a frame that stutters, and the stutter lands on scrolling — the gesture a file tree is used for
most.

**Refused because:** it trades a feature nobody has asked for against the responsiveness of the
one thing the panel does constantly.

### B. Switch to `list()` (GPUI's own lazy list)

It measures rows instead of being told their height, which would let a row size itself. But its
doc is explicit:

> `render(index, cx)` is called for each item that is on screen, from inside layout as a virtual
> list's renderer is … **The rules of a virtual list's renderer apply unchanged: no handlers and
> no retained state inside it.**

**Refused because:** it buys nothing for this problem. Same constraint, different name.

### C. Keep the drag in `globalThis`, drive it from the list's own click

`on_item_click(key, cx)` already exists and is the list's supported way in. A press is not a
click, though — a click is the release — so "did the pointer move between press and release"
has no answer from there, and that is the entire distinction between opening a file and moving
it.

**Refused because:** it is fighting the framework, and the failure mode is the one 0052 spent a
whole spec learning: a gesture that mostly works and then does not, with nothing in the log.

## What would make this possible

A list whose rows can register a press. That is a host change, not a mod change. If a future
Herdr adds, say, `on_item_drag` to `v_virtual_list` — reporting `(key, phase, position)` — the
whole gesture becomes implementable in this panel, because the list would own the state the
renderer cannot.

**Until then, the honest position is the asymmetry:**

- **drag out, yes** — `drag_paths` on a row (spec 0055 item 1). A terminal takes the path; the
  tree does not have to know anything happened.
- **drag within, no** — moving a file onto a folder stays Cut → Paste.

That must be said in the README, or "the tree does not drag files around" reads as an oversight
rather than a constraint.

## What this deliberately does not do

- **No half-built drag.** A row that starts a native drag and also tries to track an internal
  move would do both on the same gesture: Herdr's drag source fires on the press, so a drop on
  a folder would move the file *and* leave a path in whatever terminal was underneath. One or
  the other, not both.
- **No drop target without a source.** Making folders accept a drop (for `on_drop` from
  Explorer) is spec 0058 item 1 and is independent: it copies files *in*, and needs no press
  tracking.
- **No layout change to chase this.** Switching the tree to a non-virtual list is a decision
  about performance, not about dragging, and it would need its own measurements before any code
  moved.

## Verified by

Nothing yet — this spec records a decision, not a change. When it is implemented, it is done
when:

- a row can be pressed, moved past 2 px, and released on a folder, and the file moves;
- a press that does not move still opens the file, exactly as today;
- the pointer can leave the panel mid-drag and come back, and the drop still lands;
- a release outside the window ends the drag with no move;
- scrolling a 2000-entry folder still holds its frame rate — measured, not eyeballed.
