# 0049 — A tab menu action does not break the frame

Reported: "The View could not be re-rendered" when pinning or unpinning a tab, and again on
**Close to the Right**.

Both are one bug: the tab menu's answer is acted on **inside `render()`**, and everything that
does there has to obey the render phase's rules. Two things did not.

## What actually happens

The tab menu is a second copy of this mod — a popup that cannot touch the panel's state. Its
answer arrives as data, and the panel picks it up at the top of `render()`:

```js
const tabPick = shared(`${NAME}.tabmenu`);
if (tabPick && tabPick.n !== this.seenTabMenu) {
  this.seenTabMenu = tabPick.n;
  if (tabPick.root === this.root && tabPick.on === this.on) this.tabAction(tabPick, cx);
}
```

Three things were wrong, and the first two hid the third.

**1. `cx.notify()` is refused during the render phase.** This is the actual throw:

```
cx.notify() is not allowed during the `render` phase; request a re-render from an event handler instead
    at tabAction (main.js:6032)
    at renderBody (main.js:6280)
    at render (main.js:6187)
```

The host reports it to the person as "This view could not be re-rendered", which names neither
the action nor the call. `tabAction` ended both of its branches with `cx.notify()`.

**2. Pin replaced the array.** `this.docs = pinOrder(this.docs)` hands the frame a different
array from the one it started drawing. `pinOrder` answers a new array by design (it sorts a
copy), so this was the one place `docs` was swapped rather than changed in place — spec 0035
already called that out as a hazard for the global, and it is a hazard for the frame too.

**3. A bulk close released an editor the frame still held.** `beginClose` → `advanceClose` →
`dropOne` → `closeDoc` → `d.code?.release()`, all synchronous, all still inside `render()`.
The frame then built `Editor.new(this.code)` for a state that had just been released.

"Close to the Right" failed and "Close" did not: a single close of a **background** tab goes
through `closeTab`, which runs from a click, not from a frame. Only the menu's bulk closes ran
inside the frame.

## What changes

**Pin: reorder in place, and no `notify()`.**

```js
this.docs.splice(0, this.docs.length, ...pinOrder(this.docs));
this.tabScrollTo = d.id;
// no cx.notify(): this runs from `render`, where it is refused
```

The array identity is what `globalThis.__filetreeDocs` holds (0035) and what the current frame
is drawing. And the splice already changed the list this frame reads, so the strip is correct
without asking for another frame — the `notify()` was not only illegal, it was unnecessary.

**Bulk close: deferred to a task.**

```js
if (targets.length) { cx.spawn(async (acx) => { this.beginClose(targets, acx); }); return; }
```

The targets are worked out in the frame — cheap, no state change — and the closing runs after
it. The spawn takes **its own** `cx` (`acx`); the frame's is dead by then, and a `notify()`
from it would be refused anyway (spec 0046 recorded the same trap).

**No `notify()` at all in `tabAction`.** Both branches either change data the frame is already
drawing or defer to a task that does its own notifying through `beginClose`.

## What stays

- **The menu itself.** Still a popup that knows nothing about the documents, still answering
  through `shared(NAME.tabmenu)`. The fix is about what the answer may do, not how it arrives.
- **What each action means.** Pin still moves a tab to the front of its group; a bulk close
  still skips pinned tabs and still asks about dirty ones one at a time.
- **`closeTab` and `closePreview`.** The click-driven paths already ran outside a frame and are
  not changed. They are the reason "Close" never showed this bug.
- **The dirty-tab guard.** A deferred close still opens its dialog, because `beginClose` runs
  in the task and the dialog is not part of the frame that asked.

## Traps to watch for

- **`cx.notify()` is illegal inside `render`.** Not a no-op — it throws, and the message the
  person sees is "This view could not be re-rendered", which points at the view, not the call.
  Anything reachable from `render` must not call it. A change the frame already reads needs no
  notify at all; a change it cannot survive must be deferred to a task with its own `cx`.
- **`this.docs` is never replaced.** `splice(0, len, ...next)` keeps the identity that both
  `globalThis.__filetreeDocs` and the running frame rely on. `pinOrder` returning a new array
  is fine; assigning it to `this.docs` is not.
- **`render()` must not release a state it is drawing.** Anything reachable from the
  `shared()` dispatch at the top of `render` either changes data in place or defers. This is
  the general form of the bug; pin and close were two instances.
- **A mock that accepts everything proves nothing.** The first version of these tests used a
  `cx.notify()` that did nothing, so they passed while the panel was broken. The mock now
  throws exactly what the host throws, which is what makes the test worth having.

## Verified by

- `scripts/test-tabs.cjs` — **126 assertions, 14 new**, against the real `tabAction`:
  - a context whose `notify()` throws the host's message: **pin and unpin both complete
    without throwing**;
  - pin reorders **the same array** (`v.docs === same`), puts the tab first, marks it, and
    releases nothing;
  - unpin reorders in place and clears the mark;
  - a bulk close **spawns a task** and releases/closes nothing during the frame;
  - when that task runs, the tabs on the right are gone and their editors released;
  - a pinned tab is still skipped by the deferred close.
- **Two of the new tests fail on the old code**, with the host's exact message:
  ```
  FAIL pin does not notify during render   -> cx.notify() is not allowed during the `render` phase
  FAIL unpin does not notify during render -> cx.notify() is not allowed during the `render` phase
  ```
- A real-panel pass, on screenshots: right-click a tab → **Pin** shows the `⚲` mark on it, with
  `herdr-app status` reporting `errors: []`; right-click again → **Unpin** removes the mark, no
  error; right-click → **Close to the Right** closes the tab to its right, no error.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-marks` (46), `test-edit` (79), `test-indent` (21), `test-watch` (26), `test-paste`
  (27) still pass.

## What this deliberately does not do

- **No change to when the menu is read.** The dispatch stays at the top of `render`, because
  that is where every other `shared()` answer is read; moving one of them would make the
  panel's input arrive in a different order than its other inputs.
- **No general "defer everything from render" pass.** Pin needed the opposite fix — change in
  place, do not defer — because a reorder has no async work and a spawn would only add a frame
  where the strip is stale. The rule is per action: change in place if the frame can draw it,
  defer if it cannot.
- **No new API.** `cx.spawn` and `splice` are what the host and the language already give; the
  bug was using neither where it mattered, plus one call the host forbids.
