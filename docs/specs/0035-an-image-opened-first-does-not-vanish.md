# 0035 — An image opened first does not vanish

Reported: "the first time I open an image preview it flashes away; opening it again works."

Reproduced. The cause is not the image; an image is only what makes it visible.

## What actually happens

A probe logged the panel's mounts and every change to the open-document list during one
start:

```
mounts=30897/carried=none
open: isImg=true root=C:\Users\ltj\Desktop\exam after=docs=1 file=preview.png img=null
docsLog=30897 CLEAR had=0 ; 30981 CLEAR had=0 ; 31951 PUSH now=1 sameGlobal=true
```

Earlier runs, before the fix, showed the shape of the bug:

```
mounts=87343/NEW/carried=none ; 87375/NEW/carried=0 ; 88803/NEW/carried=0 ; 88805/NEW/carried=0
```

**The panel is mounted several times at start, and each mount is a new object.** The `NEW`
in that trace is `globalThis.__same === this` being false: the host does not re-run `init()`
on the same view, it builds a new one. So `init()` starts from nothing every time, and
`this.docs = []` in it discards whatever the previous mount had open.

An image is what makes it visible because `stageImage` runs a PowerShell process for size and
mtime plus a `copy` — about 400 ms, measured in `RECIPE.md`. That is long enough to span a
mount. A text file is read in milliseconds and usually lands between them, which is why the
same bug looked like "an image flashes away" rather than "files sometimes close".

The second open works because by then the mounts have settled.

## What changes

**Open documents survive a mount.** They are not held on the view, because the view is
replaced; they are held on `globalThis`, keyed to this mod, and each mount picks them up.

```js
const carried = globalThis.__filetreeDocs;
const again = Array.isArray(carried);
this.docs = again ? carried : [];
this.active = again ? (globalThis.__filetreeActive ?? null) : null;
globalThis.__filetreeDocs = this.docs;
```

`render()` writes `docs` and `active` back on every frame, because `active` changes from a
dozen places and a mount can arrive between any two of them. Two assignments per frame is
cheaper than a stale tab.

### The array must never be replaced

The global holds *that array*, so anything that swaps it leaves the global pointing at the old
one. Two places did:

```js
this.docs = [];                            // reset()
this.docs = this.docs.filter(...)          // closeDoc()
```

Both are now in place — `this.docs.length = 0` and `splice(at, 1)`. This is the subtler half
of the bug: with `docs` replaced, the mount after a close restored documents the panel had
already closed, and the mount after a push restored an empty list.

### What a mount still rebuilds

Focus handles, scroll handles, input states and the config read. Those are bound to the mount
that made them, and a stale handle is worse than a new one.

> **Corrected by spec 0040.** This spec assumed an `EditorState` could be carried across a
> mount. It cannot: the host releases every state the previous mount made, so the next mount
> inherited a dead one and threw `this editor state has been released and can no longer be
> rendered` as soon as it drew a tab. The text is now kept on the document and the editor is
> rebuilt on every mount. The undo history, the caret and the selection do not survive — that
> part of the paragraph above was wrong.

The editor's `focus`/`blur` handlers keep working across a mount because they receive the
event's `cx`, not a captured one — the same reason `focusEditorSoon` can retry with a fresh
`cx`.

## What this deliberately does not do

- **No change to `reset()`'s contract.** It still closes documents when the folder really
  changes. Only its emptying is in place now.
- **No debounce or timer** to wait out the mounts. Waiting would fix this start and leave the
  cause: any later re-mount would lose the documents again.
- **No persistence to disk.** Drafts already survive a restart (0027); this is about surviving
  a re-mount within one run. Writing open tabs to disk would change what a start means, which
  is a separate decision.

## Verified by

- Start with `data/preview/` removed, open an image at the first tick: `docs=1`, the staged
  `src` set, `carried=1`, `sameGlobal=true`, and the picture drawn on screen with
  `preview.png 229 KB` under it. Confirmed on a screenshot.
- Before the fix the same probe logged a second mount with `carried=0` after the assignment.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; 28 diff, 16 `relTo`
  and 22 author unit tests still pass.

## The wrong diagnosis, for the record

I first concluded this was `location()` returning `null` and `reset()` treating that as a
folder change, and wrote a guard for it. That guard is still correct — `null` does mean "no
answer yet" — but it was not this bug: the trace showed the wipe came from a *mount*, not from
`sync()`. The mount count is what settled it, and it took four probes to look at the right
number. Recording it because "the folder is unknown" is a plausible story that the evidence
did not support, and the next person deserves the correction rather than the story.
