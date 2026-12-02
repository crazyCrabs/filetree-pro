# 0033 — One open file can be closed

Reported: "the tab strip is useful with several files; with a single file open there is no way
to close it."

That is a contradiction 0031 introduced. Its "what changes" section says:

> closing is `Ctrl+W` or a tab's `×`

But `tabStrip()` opens with:

```js
if (this.docs.length < 2) return null;   // no strip, so no ×
```

and 0031 also changed `ft-back` from "close this file" to "put the keyboard back on the
tree". So with one file open the only way out is `Ctrl+W` — a chord that is on no button and
in no visible place. A feature that can only be reached by remembering a key is a feature the
person does not have.

## What changes

**The strip is drawn whenever a document is open, not only when there are two.** One tab is
a row with its icon, its name and its `×`.

The `‹` `›` arrows stay hidden until there is a second tab, because stepping a list of one
does nothing — a button that cannot act is worse than no button.

### Why the strip rather than a new button in the header

The header already carries ten controls. A close button among them would sit beside `⌫`
("delete this file"), and those two are one pixel of confusion apart with very different
consequences: one drops a view, the other moves a file to the Recycle Bin. The strip already
means "these are open files", so `×` there is where it is looked for.

It also removes a jump: today the file half shrinks by 26px the moment a second tab opens,
because the strip appears then. Drawing it for one tab makes the layout the same whether you
have one file open or five.

## What this deliberately does not do

- **No close button in the header.** See above: `×` next to `⌫` is the one pairing that must
  not happen.
- **No change to `Esc`.** It still puts the keyboard back on the tree (0031). `Esc` closing
  the file again would make the strip unreachable in the other direction — with the file
  gone there is nothing to close.
- **No change to the guard.** A dirty tab still asks Save / Discard / Cancel, whether it is
  closed by `×`, by `Ctrl+W`, or was the last one.
- **No pinning change.** A single tab is still temporary-or-pinned as 0028 defined it; the
  strip showing does not pin anything.

## Verified by

- Open one file: `docs=1`, `tabStrip()` is not null, and the strip shows `README.md ×` under
  the header with no arrows to its right.
  Confirmed on a screenshot.
- Click its `×` (driven through `closeTab`, which is what the `×` calls): `docs=0`,
  `file=null`, and the tree takes the whole body again. Measured with a probe, since no
  click can be injected here.
- Open one file, make it dirty, close it: the Save / Discard / Cancel dialog appears with
  `README.md` as its title, and the tab is still there afterwards.
  Confirmed on a screenshot.
- `Ctrl+W` still closes the active tab.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; 28 diff and 16
  `relTo` unit tests still pass.

## What 0031 got wrong

0031 said closing is "`Ctrl+W` or a tab's `×`" while also making `tabStrip()` return null
below two documents and taking `×` off the back arrow. Each change was right on its own; the
pair left one file with no visible way out. That is the kind of hole a spec review catches
and a test does not — the feature existed, it just had no door.
