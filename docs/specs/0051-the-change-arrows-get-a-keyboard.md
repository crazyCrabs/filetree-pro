# 0051 — The change arrows get a keyboard, through `keys.json`

Spec 0047 gave the change line two arrows and no shortcut, and the reason was measured: no
chord with an **arrow key** reaches a mod while the editor has the keyboard — the editor takes
every modified arrow for its own cursor movement. That reasoning was right and the conclusion
was too wide. It ruled out arrows, not keyboards.

## What was not tried

`herdr-powertools`' `file-editor` binds change stepping to **`Alt+F3`** and **`Alt+Shift+F3`**,
and find stepping to **`Ctrl+G`** and **`Ctrl+Shift+G`**. None of those is an arrow. `F3` is a
function key and `Ctrl`+letter is the shape 0044 measured as **arriving** (`ctrl-/`, `ctrl-b`,
`ctrl-i` all logged).

More importantly, they do not need to arrive at `key()` at all. This mod already has a second
route from a chord to code: **`keys.json` → `nextCommand()`**. `Ctrl+S` uses it today, and
`keys.json` shows `f2 → tab.rename` working as a global binding, so a function key is a
legitimate chord there.

That route is better for this job:

- It works whether or not the editor has the keyboard, which is the case that matters — a
  person stepping changes is looking at the text.
- It cannot be swallowed by the editor, because it never travels the focus path.
- It is visible: `keys.json` is where a person looks to see what a mod can do.

## What changes

Four entries in `keys.json`, under `mod:filetree-pro`:

| Chord | Command | What |
|---|---|---|
| `alt-f3` | `filetree-pro.next-change` | step to the next change against `HEAD` |
| `alt-shift-f3` | `filetree-pro.prev-change` | step to the previous one |
| `ctrl-g` | `filetree-pro.find-next` | step to the next find match |
| `ctrl-shift-g` | `filetree-pro.find-prev` | step to the previous one |

And four branches in the `nextCommand()` loop:

```js
else if (c === "next-change") this.stepMark(1, cx);
else if (c === "prev-change") this.stepMark(-1, cx);
else if (c === "find-next") this.stepFind(1, cx);
else if (c === "find-prev") this.stepFind(-1, cx);
```

`stepMark` is 0047's, with 0050's three-move walk. `stepFind` is new and is the find bar's own
"next": it steps `this.find.at` and selects the match, which is what the bar's arrows already
do — the only difference is that it must work when the find bar is closed, in which case it
re-searches first.

**No chord is taken from anything.** All four are absent from `keys.json`'s global section and
from every mod section. `Alt+F3` and `Alt+Shift+F3` are the two VS Code uses for "next/previous
problem", which is the nearest thing to a change; `Ctrl+G`/`Ctrl+Shift+G` are VS Code's
"next/previous match", which is exactly what they do here.

## Why not the editor's own keys

`Ctrl+G` inside an `EditorState` is not bound by the host — this mod's find is its own (0041),
so there is nothing to take it from. Checked: `gpui-kit.d.ts` has no find binding on
`EditorState`.

The one collision worth naming is that `Ctrl+G` in a **terminal** is the app's, but a terminal
is not this panel; the binding is scoped to `mod:filetree-pro` and only fires when this panel
has the keyboard.

## What stays

- **The two arrows under the editor.** They are still the discoverable route, and a click is
  still the only way to step without the keyboard leaving the text. The chords are for people
  who live on the keyboard; the buttons are for everyone else.
- **`Ctrl+F` and `Ctrl+Alt+F`.** Opening the bar does not change. `Ctrl+G` steps only when
  there is a query.
- **The tab strip's arrows.** They still have no shortcut: `Ctrl+Tab` is the app's, and the
  strip is a row of tabs, not a list with a cursor.

## Traps to watch for

- **`nextCommand` is a queue, not a callback.** The loop is `for (;;) { const c = await
  nextCommand(); … }` — one command per iteration, and anything it calls runs before the next
  is read. A slow handler delays the next chord rather than dropping it. Keep the handlers
  synchronous where they can be; `stepMark` is.
- **A chord that does nothing must still look alive.** `stepFind` with no query does nothing
  rather than opening the bar — but `Alt+F3` on a file with no changes must not be silent in a
  way that reads as broken. The change line already says `No changes`, which is the answer.
- **`keys.json` is the user's file.** These four entries go in the README's key table and in
  the install notes; a person who already has a `keys.json` merges them, and one who does not
  gets them from `install.ps1`. Do not overwrite an existing `keys.json`.

## Verified by

- `keys.json` read before and after: the four chords are absent everywhere before, present
  under `mod:filetree-pro` after, and nothing else in the file changed.
- **The chords arrive, measured before the binding was written.** This was the step that
  decided whether the spec is buildable at all, and it was done first and by hand:
  two temporary `mod:filetree-pro` entries (`ctrl-g` → `filetree-pro.test-g`,
  `alt-f3` → `filetree-pro.test-f3`) were pressed with the panel focused, and the
  `nextCommand` loop logged `CMD "test-g"` and `CMD "test-f3"`. Both arrive. The route does
  not depend on the focus path, exactly as this spec claimed.
  - The measurement needed a working key injector, and that was the hard part: `keybd_event`
    and a `SendInput` with only `wVk` produced nothing at all, and a `SendInput` whose `INPUT`
    struct was the wrong size (`Marshal.SizeOf` without `Size = 40`) produced nothing either.
    What works is `SendInput` with a 40-byte `INPUT`, a real `wScan` from `MapVirtualKey`, and
    `AttachThreadInput` before `SetForegroundWindow` — see RECIPE.
  - A chord added to `keys.json` while the app is running is **not** picked up; `app.restart`
    applies it. `ctrl-s`, which was already there, worked throughout.
- A real-panel pass, with `Alt+F3` injected: on a file with three changes the caret lands on
  the first, then the second, then the third, then wraps — and the editor is scrolled to each.
  `Alt+Shift+F3` walks back. **Measured** on `jumpdemo/big.txt` (200 lines, changes at 10, 100,
  195): `Alt+F3` from line 1 → 195, then `Alt+Shift+F3` → 100 → 10. Each landing had the change
  on screen with lines of context above and below.
- `Ctrl+G` with the find bar closed and a query remembered: the next match is selected and the
  bar opens on it. `Ctrl+Shift+G` goes back. **Measured** with `line 1` (111 matches):
  `Ctrl+G` took `1/111` → `2/111` → `3/111`, and `Ctrl+Shift+G` took `3/111` → `2/111`.
- A real-panel pass on a file with **no** changes: `Alt+F3` does nothing and `herdr-app status`
  reports `errors: []`.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
- `test-marks` (46 + 0050's), `test-tabs` (126), `test-edit` (79), `test-indent` (21),
  `test-watch` (26), `test-paste` (27) still pass.

## What this deliberately does not do

- **No chord for the tab strip.** It has arrows and a `×` on every tab; a chord would need a
  key nobody asked for, and `Ctrl+Tab` is the app's.
- **No chord for the change line's own buttons.** Same buttons, new route: the four chords
  above call the same methods the arrows do.
- **No rebinding of anything existing.** Every chord here was free; nothing was taken.
- **No `key()` branch for any of these.** They go through `nextCommand` on purpose — the point
  is that this route does not depend on the focus path at all.
