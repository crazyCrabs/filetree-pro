# 0049 — A tab menu action does not break the frame

Reported: "The View could not be re-rendered" when pinning or unpinning a tab, and again on
**Close to the Right**.

Both are one bug, and it is not in the actions themselves: it is in **where they run**.

## What actually happens

The tab menu is a second copy of this mod — a popup that cannot touch the panel's state. Its
answer arrives as data, and the panel picks it up **inside `render()`**, at the point where
the frame reads `shared(NAME.tabmenu)`:

```js
const tabPick = shared(`${NAME}.tabmenu`);
if (tabPick && tabPick.n !== this.seenTabMenu) {
  this.seenTabMenu = tabPick.n;
  if (tabPick.root === this.root && tabPick.on === this.on) this.tabAction(tabPick, cx);
}
```

By then the frame has already walked `docs` and is a few lines away from building the strip
and the editor. Two things then went wrong:

- **Pin replaced the array.** `this.docs = pinOrder(this.docs)` hands the frame a different
  array from the one it started drawing. `pinOrder` answers a new array by design (it sorts a
  copy), so this was the one place `docs` was swapped rather than changed in place — spec 0035
  already called that out as a hazard for the global, and it turns out to be a hazard for the
  frame too.
- **A bulk close released an editor the frame still held.** `beginClose` → `advanceClose` →
  `dropOne` → `closeDoc` → `d.code?.release()`, all synchronous, all still inside `render()`.
  The frame then built `Editor.new(this.code)` — or drew a strip entry — for a state that had
  just been released. That is the throw: the host cannot re-render a released state.

So "Close to the Right" failed and "Close" did not: a single close of a **background** tab
goes through `closeTab`, which runs from a click, not from `render`. The menu's bulk closes
are the ones that ran inside the frame.

## What changes

**Pin reorders in place.** `pinOrder` still answers a sorted copy, but it is spliced into the
same array:

```js
this.docs.splice(0, this.docs.length, ...pinOrder(this.docs));
```

The array identity is what `globalThis.__filetreeDocs` holds (0035), and now also what the
current frame is drawing. One array, both readers.

**A bulk close is deferred to a task.** The targets are worked out in the frame — that is
cheap and needs no state change — but the closing itself runs after it:

```js
if (targets.length) { cx.spawn(async (acx) => { this.beginClose(targets, acx); }); return; }
cx.notify();
```

The spawn takes **its own** `cx` (`acx`). The frame's `cx` is dead by the time the task runs —
this is the trap spec 0046 recorded, and passing the captured one would trade a render error
for a `cx is no longer valid`.

`beginClose` is untouched. It already handles a document that was closed between the frame and
the task (`dropOne` checks `docs.includes`), so a deferred run cannot close something twice.

## What stays

- **The menu itself.** Still a popup that knows nothing about the documents, still answering
  through `shared(NAME.tabmenu)`. The fix is about when the answer is acted on, not how it
  arrives.
- **What each action means.** Pin still moves a tab to the front of its group; a bulk close
  still skips pinned tabs and still asks about dirty ones one at a time.
- **`closeTab` and `closePreview`.** The click-driven paths already ran outside a frame and are
  not changed. They are the reason "Close" never showed this bug.
- **The dirty-tab guard.** A deferred close still opens its dialog, because `beginClose` runs
  in the task and the dialog is not part of the frame that asked.

## Traps to watch for

- **`render()` must not release a state it is drawing.** Anything reachable from the
  `shared()` dispatch at the top of `render` either changes data in place or defers. This is
  the general form of the bug; pin and close were two instances.
- **`this.docs` is never replaced.** `splice(0, len, ...next)` keeps the identity that both
  `globalThis.__filetreeDocs` and the running frame rely on. `pinOrder` returning a new array
  is fine; assigning it to `this.docs` is not.
- **A deferred action needs the task's `cx`, never the frame's.** `cx.spawn(async (acx) => …)`,
  and pass `acx` down. A `Context` is valid only for the call that produced it.
- **`beginClose` may be handed documents that are already gone.** It is safe (`dropOne`
  guards), but a future change to `advanceClose` must keep that guard, because the deferral
  opens a window where the strip can change under it.

## Verified by

- `scripts/test-tabs.cjs` — **124 assertions, 12 new**, against the real `tabAction`:
  - pin reorders **the same array** (`v.docs === same`), puts the tab first, marks it, and
    releases nothing;
  - unpin reorders in place and clears the mark;
  - a bulk close **spawns a task** and releases/closes nothing during the frame;
  - when that task runs, the tabs on the right are gone and their editors released;
  - a pinned tab is still skipped by the deferred close.
- **The new tests fail on the old code**, which is what makes them worth having: five of them
  (`pin reorders in place`, `unpin reorders in place`, `a close from the menu is deferred to a
  task`, `nothing is released during the frame`, `nothing is closed during the frame`) fail
  against `HEAD` before the fix and pass after.
- A real-panel pass, on a screenshot: right-click a tab, choose **Close to the Right**, and
  the tab to its right disappears with `herdr-app status` reporting `errors: []`; right-click
  again, choose **Pin**, and the tab loses its preview italics with no error.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-marks` (46), `test-edit` (79), `test-indent` (21), `test-watch` (26), `test-paste`
  (27) still pass.

## What this deliberately does not do

- **No change to when the menu is read.** The dispatch stays at the top of `render`, because
  that is where every other `shared()` answer is read and moving one of them would make the
  panel's input arrive in a different order than its other inputs.
- **No general "defer everything from render" pass.** Only the two actions that change state
  in a way a frame cannot survive are deferred. Pin needed the opposite fix — change in place,
  do not defer — because a reorder has no async work and a spawn would only add a frame where
  the strip is stale.
- **No new API.** `cx.spawn` and `splice` are what the host and the language already give;
  the bug was using neither where it mattered.
