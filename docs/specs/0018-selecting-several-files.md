# 0018 — Selecting several files actually selects them

Reported after 0017: "I tried to select several files and commit them in one go, over and
over, and it never committed all of them. With three files it worked once." The question
was whether `Ctrl`+click is the right gesture — it is. The gesture was not the problem.

Two defects, both in how a press decides what it is.

## 1. `pressMods` is never cleared, so every click after a Ctrl+click is a Ctrl+click

`on_item_click` reports only `(key, cx)`. The modifiers come from an `on_mouse_down` on the
wrapper around the list, which stores them in `this.pressMods`, and the click reads them
back. That part is sound — a press always precedes the click on the same row.

What was missing is the reset. `pressMods` was assigned on every press and **never
cleared**, so it kept the last press's modifiers forever:

```
Ctrl+click README.md   pressMods = {control:true}   marks = 1
Ctrl+click RECIPE.md   pressMods = {control:true}   marks = 2
plain click u1.md      pressMods = {control:true}   marks = 3   ← should be 1
```

Measured on a rendered panel: after one Ctrl+click, a plain click on a third file *added*
it instead of replacing the selection. So the set never behaved the way the gesture
promised — sometimes it accumulated, sometimes it did not, depending on whether a Ctrl+click
had happened recently. That is exactly the "it worked once out of many tries" report.

**The fix is that the modifiers are consumed by the press they belong to.** The click
handler reads `pressMods` and sets it back to `{}` in the same statement, so a modifier can
never leak into the next press. This is the only place that reads it, so the reset belongs
there rather than in a timer or on the next press.

## 2. Staging moved the row's key and left `marks` pointing at keys that no longer exist

This is the one that actually stopped the commit.

A row's key is `section:path`. Staging a file moves it from `changed:README.md` to
`staged:README.md`, so **every marked key goes stale the moment the action lands**.
`gitAct()`'s re-read remapped the *cursor* and left `marks` alone, so after staging three
files the set still held three keys nothing in the list answered to. `changeTargets()` then
looked those keys up in the current rows, found nothing, and returned an empty list — the
selection was gone, and a commit made after it committed only whatever had been staged
before.

Measured before the fix: marking three files and staging them left
`marks = changed:README.md, changed:RECIPE.md, changed:UPSTREAM.md` while the rows were
`staged:README.md, …` — three keys, zero matches.

**The set follows the file, not the key.** After the action, each marked path is re-found on
the side the action produced: staging keeps `staged:path`, unstaging keeps `changed:path`.
Only that side is kept, so staging a file that was *also* modified leaves its working-tree
row unmarked — that is a different change and was not part of the action.

Measured after the fix: `changed:UPSTREAM.md` → `staged:UPSTREAM.md`, and the end-to-end
run marked three files, staged all three, committed, and left nothing behind.

## 3. A plain click on a file also *opens its diff*, which is a second press away from a selection

Not a bug, but it is why the gesture felt unreliable: in the Changes view a press does two
things — it selects, and it shows the diff below. When several files are being marked, the
diff re-renders under the list on every press, and the list can shift if the diff's height
changes. Nothing is lost, but the panel moving under the pointer while marking reads as the
selection failing.

**Shift+click is the gesture that does not have this problem**, and it was already
implemented and already correct — a range from the anchor, in the order on screen. It was
just undocumented in the panel and unused in practice because nothing suggested it.

## What changes

- `pressMods` is consumed on read. A modifier never survives its own press.
- After a stage or unstage, `marks` is rebuilt from the paths that were acted on, on the
  side the action produced. The selection survives the key change.
- The Changes view's footer, when two or more rows are marked, says how to widen the
  selection: `Ctrl+click to add · Shift+click for a range`. It replaces nothing — the
  footer already appears only when `n >= 2` — and it is the one place a user who has just
  discovered multi-select will look.

## What stays

- `Ctrl`/`Cmd`+click toggles one row; `Shift`+click takes a range from the anchor;
  `Ctrl+A` marks every file; `Shift`+arrow extends from the cursor. All of it already
  worked and all of it is unchanged.
- A plain click clears the set and moves the anchor.
- The diff still shows on a plain click. Selecting and reading are the same gesture in this
  view, and separating them would cost the press that currently does both.

## What this does not do

- **No checkbox column.** A visible checkbox per row would make the gesture obvious, but it
  costs 18px of width in a 620px panel, and the row is already `letter · icon · name ·
  +A −D`. The footer hint is the cheaper fix for the same confusion.
- **No drag-select.** The list has no rubber-band selection and adding one means hit-testing
  against row boxes the render pass does not expose.

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- Ctrl+click three files: `marks` is 3. Then a plain click on a fourth: `marks` is 1, not 4.
- Measured `pressMods` after a Ctrl+click followed by a plain click: `{}` at the second
  press, so the plain click clears.
- Marking three files and staging them: the marks read `staged:README.md, …` afterwards, not
  the stale `changed:` keys. Before the fix the same run left three keys with zero matches.
- End to end: mark three files, stage, commit — all three leave the working tree, none is
  left behind.
- Confirmed on a screenshot of a rendered panel.
