# 0023 — Focus is an event, not a flag; and closing a copy cancels its own work

Two regressions from 0022, both reported after it shipped:

1. "A new file still can't be typed into — I have to leave and press Edit."
2. "Multi-select delete doesn't work: the menu says *Delete 3 items*, the confirm dialog
   appears, and exactly one is deleted."

Neither is a logic error in what the code computes. Both are the runtime's own rules
working as documented, and both were read as something else.

## 1. `editing` was a claim, not a fact

`editing` gates `key()`: while it is true, every keystroke is treated as text for the
editor and the tree's shortcuts are skipped. So setting it means "the editor has the
keyboard". `revealCreated()` set it and called `code.focus()` in the same tick.

`focus()` does nothing there. The `Editor` element has not been placed in the render tree
yet — and in the real flow a dialog overlay has just closed, which hands the keyboard back
to the panel. No error is raised, so the only way to notice is that typing does nothing
while `editing` is `true`, which is precisely the report.

Measured on the panel, using `blur()` as the oracle: `blur()` clears `editing` only if the
editor really had focus, so a `true` after `blur()` proves the flag was a lie.

| When `focus()` was called | `editing` after `blur()` |
|---|---|
| same tick as `EditorState.new` | **true** — never had it |
| +300 ms | **true** — still not in the tree |
| +1100 ms | false — really focused |
| +2600 ms, +5100 ms | false — really focused |

A fixed delay would be a guess that fails on a slower frame. The fix uses the editor's
**own** `focus` event as the signal: clear `editing`, call `focus()`, and if the event has
not fired, try again. `focusEditorSoon(cx)` does that, and `revealCreated()`, `show()`'s
`focusEditor` path and `edit()` all go through it.

- `editing` is never set optimistically now. It is only ever set by the editor's event.
- The retry is bounded so a file that cannot be focused does not loop.

### The real cause, found afterwards

The retry above still failed on the first attempt, every time, and the reason is that
closing a dialog overlay leaves the **window** with no focus owner at all. Measured with the
panel's own focus handle, watching for 2.5 seconds after the overlay closed:

| When | `handle.is_focused()` | `editing` |
|---|---|---|
| the overlay is open | false | false |
| 0 → 2550 ms after it closes | **false** | false |

`code.focus()` in that state does nothing. `handle.focus()` restores the panel — the very
next probe read `true` — and the editor takes the keyboard only after that. But the two
cannot share a tick: called one after the other, the editor stayed unfocused and `editing`
stayed false; with one frame between them it worked on the first try.

So `focusEditorSoon` is now: focus the panel, wait one frame, focus the editor, and retry
the editor alone if its `focus` event has not fired. Verified on all three entry points —
a newly created file, the pencil button, and a Markdown file reopened as source — each by
calling `blur()` afterwards, which clears `editing` only when the editor really had it.

## 2. Closing the confirm overlay cancelled the delete

`herdr.d.ts`, on `watchFolder` and the mod copy's lifetime: *"Closing a mod copy cancels
its pending calls."* A confirm dialog **is** a copy of this mod, and `remove()` ran its
`cx.spawn` from inside that copy.

0022 moved `closeOverlay()` to *before* the spawn, so the dialog would vanish the moment
the answer was given instead of after ~400 ms of Recycle Bin. That closed the copy — and
cancelled the very task that was about to do the work. Only the first entry survived,
because its `powershell` process had already been launched before the cancellation landed.
Hence "exactly one deleted".

The fix is ordering: the overlay is closed **inside** the spawn, after the loop. The rows
still leave the tree immediately, because each success is published to `shared()` as it
happens — the panel drops a row when it hears about it, not when the batch ends. So the
responsiveness 0022 wanted is kept and the cancellation is gone.

## What this does not do

- **No undo for the ordering.** A failure now has to be a notification rather than a line
  in the dialog, because the dialog is gone by then. That was already true in 0022.
- **Delete is still ~400 ms of process.** ADR 0005 keeps the Recycle Bin; nothing here
  changes the cost, only whether the UI waits for it.
- **No general "focus an editor" helper for other mods.** This is filetree-pro's own.

## Verified by

- `node --check mods/filetree-pro/main.js`; `herdr-app check mods/filetree-pro`.
- New file through the **real** flow (dialog overlay opens, closes, file announced):
  `blur()` clears `editing`, so the editor really had the keyboard.
- The same for `edit()` and for `show()` with `focusEditor`.
- Multi-select delete through the **confirm overlay's own** button, not the panel's copy:
  three marked files, all three gone.
- A screenshot: a new file opens with the caret on line 1 and no "Loading file…".
