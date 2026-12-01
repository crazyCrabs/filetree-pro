# 0030 — An image opens as an image, not as "Cannot preview this file"

Fourth of the four. `file-editor` previews images, PDF, SVG, CSV and HTML. This spec takes
the one that costs least and is wanted most: **images**. PDF, CSV and HTML snapshots are
explicitly out of scope — each is its own project, and the comparison in 0026 ranked them
last.

**The problem.** `show()` reads every file as text. A PNG fails the `\0` test and the panel
says `Binary file · no text preview`. For a file panel that is a dead end: the file is right
there and cannot be looked at.

## The constraint that shapes the whole design

`image(path)` resolves against the **application root**, not the filesystem — "a full-color
image from the application's own directory". So a PNG in `D:\work\proj\shot.png` cannot be
handed to it directly. `file-editor` solves this with `preview.js`, which copies the file
into `data/` under a fresh name per version, because GPUI would otherwise reuse a texture
from an earlier render of the same path.

This mod has the same lever: `writeTextFile` and `mkdir` are on the `fs` whitelist, and
`appHome()` is the application's own directory. But `writeTextFile` writes **text** — it
cannot copy bytes. So the copy goes through `exec`:

- Windows: `cmd /c copy /y <src> <dst>`
- POSIX: `cp -f -- <src> <dst>`

which is the same `copyPath` this mod already has, minus the free-name logic.

## What changes

### Which files are images

An extension list, not a content sniff: `png jpg jpeg gif webp bmp ico avif`. SVG is
**not** in it — `image()` would tint an SVG as a mask in some paths and it is text, so it
already previews correctly as source. A file with one of these extensions is copied to
`<appHome>/mods/filetree-pro/data/preview/<hash>-<mtime>.<ext>` and drawn with `image()`.

The `<hash>-<mtime>` in the name is what makes a re-render after the file changes show the
new bytes: the path differs, so the loader cannot serve a stale texture. It is
`file-editor`'s trick and there is no other way to invalidate a texture.

### The panel

The image is drawn centred, scaled to fit, on a checkerboard so a transparent PNG reads as
transparent rather than as the panel's background. Under it, one line: the pixel dimensions,
the file size, and the path — the same information `file-editor`'s footer carries, minus
what it gets from `sips` and ImageMagick. Dimensions are read by the copy step itself:
`cmd`'s output does not carry them, so they are **not** shown on Windows in this version
rather than guessed. On POSIX `stat` is not enough either, so they are read from the file
header for PNG and GIF only — the two formats where the header is a fixed offset. Anything
else shows size and path, and no dimensions.

Stating that plainly is the point: a number in a panel that was guessed is worse than no
number.

### What does not become a preview

A **remote** folder: the copy would have to come back over `exec`, and `image()` reads local
files only. It keeps the current message, now saying why: `Images from another machine cannot
be shown here`.

A file over **50 MB**: refused before the copy, with the size named. `file-editor` uses the
same ceiling.

## What this deliberately does not do

- **No PDF.** Rendering needs Poppler or a browser; neither is something a mod can assume.
- **No CSV table, no HTML snapshot.** Both are `file-editor`'s largest pieces
  (`preview.js`, `html-preview.py`) and neither is a file-tree feature.
- **No zoom or pan.** Fit-to-pane only. A zoomable image viewer is a viewer, not a panel.
- **No texture cache.** Every open copies again. The files are small by the 50 MB ceiling and
  the copy is one process; a cache would need eviction and is not worth the state.
- **No cleanup of `data/preview`.** A stale copy is inert. Pruning it would need a policy
  about when a name might still be on screen; the folder is small and is the mod's own.

## Traps found while building it

- **`NativeElement` has no `object_fit`.** `image()` returns a `NativeElement`, and the
  builder chain it carries has `max_w_full`/`max_h_full` but nothing that says "contain".
  So the image is given a clipping box and kept inside it; a very tall image shows at its
  natural height and is cropped. That is the honest result of the API rather than a fit
  mode this spec promised and could not deliver.
- **`cmd`'s `%~zI` does not survive `exec`'s argument form.** A `for %I in (...)` loop needs
  `%I` to reach `cmd` unexpanded, and the array form does not guarantee that — measured: the
  size came back `null` and the mtime fell back to `Date.now()`, which meant every open
  produced a new staged name. Size and mtime now come from one PowerShell `Get-Item`.
- **A probe that reads state too early sees `null`.** The staging task finishes after
  `show()` returns, so `this.img` was still null when the probe looked. Two diagnostics
  said the guard blocked the assignment; the guard was fine and the read was early. The
  same shape as the 0026 lesson: measure the thing that runs, not the thing that returned.

## Verified by

- Open a PNG from the tree: the image is drawn, the line under it names its size and path.
  Confirmed on a screenshot of `preview.png`: drawn centred in the panel, the footer reading
  `preview.png  229 KB`.
- The staged copy lands in `mods/filetree-pro/data/preview/<hash>-<mtime>.png`, and its name
  changes when the file does — measured across two runs of the same file.
- Overwrite that PNG from a shell, press `r`: the new bytes are shown (the name changed).
- Open a 60 MB file: refused with the size named, and no copy is made.
- Open a file with no extension that is really a PNG: it stays "no text preview", because the
  decision is by extension.
- A folder on another machine: the message says images cannot be shown there.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`.
