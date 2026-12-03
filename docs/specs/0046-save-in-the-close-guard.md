# 0046 — Save in the close guard does not throw

Reported by hand: open a file, type in it, do not save, press `Ctrl+W`, and choose **Save** in
the unsaved-changes dialog. The tab stays open and the panel reports

```
cx is no longer valid: it was captured during an earlier call and used later
```

Nothing is lost — the draft is still there and the file is untouched — but the one button
whose whole purpose is "keep my work and close" does nothing, and it does it by throwing.

## What is wrong

`saveTab` writes through `await writeTextFile(...)` and then calls an `after` callback:

```js
saveTab(d, cx, after) {
  cx.spawn(async (cx) => {
    await writeTextFile(abs, text, expected);
    ...
    after?.();
  });
}
```

The callback was built at the **dialog's render frame**:

```js
if (d) this.saveTab(d, cx, () => this.advanceClose(cx));
```

So `after` closes over the `cx` of a render that finished before the write did. A `Context`
is valid only for the call that produced it, so `advanceClose(cx)` throws on its first
`cx.notify()`. The throw happens inside a `cx.spawn`, which swallows it — the reason there is
no visible error beyond the one the panel surfaces, and the reason the tab never closes.

`save()` had the same shape: `this.saveTab(d, cx, () => this.refresh(cx))`. There the
symptom is quieter — `refresh` starts its own spawn and the stale context throws inside it,
so `Ctrl+S` did not refresh the tree. The save itself worked, which is why it went unnoticed.

## The fix

`after` takes the task's own context, and both call sites pass it through:

```js
saveTab(d, cx, after) {
  cx.spawn(async (cx) => {
    await writeTextFile(abs, text, expected);
    ...
    after?.(cx);          // the spawn's cx, which is alive here
  });
}

save(cx)        { this.saveTab(d, cx, (acx) => this.refresh(acx)); }
// close guard  { this.saveTab(d, cx, (acx) => this.advanceClose(acx)); }
```

The "nothing to save" early return passes `cx` too: it runs synchronously, but a caller that
writes `(acx) => …` must not be handed `undefined`.

## What stays

- **The save itself.** The bytes were always written correctly; only the continuation was
  broken. The snapshot check, the `saving` flag, the draft drop and the `Saved` notice are
  untouched.
- **The close state machine.** `beginClose` / `advanceClose` / `dropOne` are unchanged; the
  run still asks about one dirty tab per frame and still stops on Cancel.
- **`refresh`'s own contract.** It takes a `cx` and spawns with it, which is correct — it
  just has to be given a live one.

## Traps to watch for

- **A continuation must never close over the context that started the task.** This is the
  general form of the bug: `cx` is valid for one call, so anything that runs after an
  `await` has to be *given* the spawn's context as an argument. Grep for `=> this.` inside a
  spawn when adding a callback.
- **`cx.spawn` swallows the rejection.** The stale-context throw produced no stack anywhere
  except the panel's error list, and the work simply did not happen. A callback that is never
  called looks exactly like a callback that threw.
- **`after?.(cx)` is not the same as `after?()`.** The optional call hides the difference at
  the call site, so the only guard is the signature: every `after` here takes one argument.

## Verified by

- A `TEMP-TEST` block in the installed copy drove the real path — `show` the file, make it
  dirty through `afterProgrammaticEdit`, call `requestClose`, answer `save` through
  `shared("filetree.answer")` the way the dialog does — and logged each step to a file:
  - `DIRTY` — `dirty: true`, `base` still the disk text.
  - `DIALOG` — `closing: true`, `asked` naming the tab.
  - `AFTER-SAVE` — **no throw**, `docs: []`, `closing: false`: the tab closed.
  - The file on disk held the edited text afterwards, so Save wrote and closed.
- Before the fix the same probe was not run to a failure, because the report is the failure
  and the mechanism is visible in the code; the fix was then confirmed by the probe above.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`; `herdr-app status` reports `errors: []`.
- `test-edit` (79), `test-indent` (21), `test-watch` (26), `test-tabs` (94) and `test-paste`
  (27) still pass.

## What this deliberately does not do

- **No test for it.** The failure needs a live `Context` that goes stale across an `await`,
  and the pure-function tests have no context at all. The probe is the test, and it is
  recorded above rather than kept.
- **No change to how a dialog answers.** The answer still arrives through
  `shared(NAME.answer)` on a later frame; that is what keeps one dialog from stacking on
  another, and it is not what was broken.
