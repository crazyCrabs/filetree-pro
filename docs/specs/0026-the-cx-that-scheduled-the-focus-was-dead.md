# 0026 — The `cx` that scheduled the focus was already dead

Reported, for the third time: "I create a file, it opens in the editor, but the caret is not
there — I still have to click, then press `e` or the pencil."

The two previous fixes (0023) were both wrong about the cause. This one was found by
instrumenting the callback that does the focusing, and the error message says it outright.

## What was measured

A probe created a file the way the dialog does and sampled `editing` and the panel's focus
handle for eight seconds. With the panel focused before the file was announced:

```
after handle.focus(): handle=true
    0ms file=ZZ/n.txt code=true editing=false handle=true
  200ms ... editing=false handle=true
  ...                       (every sample, for 8 seconds)
```

`code=true` — the editor state exists. `handle=true` — the panel holds the keyboard.
`editing=false` — the editor's own `focus` event never fired. And it never would.

A second probe wrapped the callback body in a `try`/`catch` and logged what escaped:

```
CALLBACK THREW: cx is no longer valid: it was captured during an earlier call
and used later. Use cx.spawn or take cx from the callback arguments instead.
```

That is the whole bug. `revealCreated()` receives `cx` from `render()`. It passes a closure
to `open()`, and that closure runs **after an `await`** inside `open()`'s own `cx.spawn`.
A `Context` "is valid only for the call that produced it" — the caller's `cx` is dead by
then. `focusEditorSoon()` starts with `cx.timer.after(...)`, which throws immediately, and
`open()`'s spawn swallows the rejection. So the function never ran at all.

`this.file` was already assigned before that point, which is why the file appeared and
looked fine — the editor was on screen, just never given the keyboard.

## Why the earlier fixes looked right and were not

Both 0023 fixes were tested with probes that called `cx.spawn` themselves. Those probes hold
a valid `AsyncContext`, so `code.focus()` worked when they called it. The shipped path takes
its `cx` from `render()`, where it is not valid — so the same code failed in use and passed
in the test. The lesson is in the probe, not the fix: **a probe must enter through the same
door as the real flow**, or it measures a different program.

## What changes

`open(paths, cx, then)` now calls `then?.(cx)` with the **task's own** `cx`, and
`revealCreated()` uses that one for both `notify()` and `focusEditorSoon()`. Every other
`open(..., then)` caller only assigns `this.scrollTo`, so it needed no change — but the
contract is now explicit in a comment where the next caller will read it.

`focusEditorSoon()` itself is unchanged. It was always correct; it was never reached.

## What this does not do

- **No new retry strategy.** The measured behaviour once the call is reached: the panel is
  focused, one frame later the editor takes the keyboard, and `blur()` clears `editing` —
  a real focus, on `.txt`, `.md` and `.ts` alike.
- **No change to how a dialog opens a file.** The dialog still only publishes
  `shared(NAME.created)`; the panel still does the opening.

## Verified by

- A probe entering through `shared(NAME.created)`, the same door the dialog uses, for
  `.txt`, `.md` and `.ts`: `editing=true`, `handle=false` (the keyboard is in the editor),
  and `blur()` clears `editing` — which only a real focus allows.
- A screenshot: the new file open with the caret on line 1 and the pencil lit.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; the repo copy and
  the installed copy are byte-identical.
