# 0043 — A file that changed on disk, while it was open here

`file-editor` re-reads the file it shows every five seconds (`LOOK_EVERY`, fe main.js:57) and
says something when it moved: a notice bar with **Load the file** and **Keep my text** for a
dirty document, and a silent re-read for a clean one. This mod does not, and it has a better
signal available to do it with.

**What happens today.** Open a file, let an agent rewrite it, switch back: the panel shows the
old text, and the next `Ctrl+S` overwrites the agent's work. `writeTextFile` takes the snapshot
it read as `expected` and *does* refuse a stale write — so the save fails with a message rather
than destroying anything. That is the safety net, and it is why this is a papercut rather than
data loss. But the panel is now showing text that is not on disk, and nothing says so.

**The signal is already there.** `watch()` has been running `watchFolder(root)` since spec
0004 and `changed(paths, cx)` receives absolute paths in batches. It re-lists the folders those
paths are in and does not look at `this.docs` at all. So the expensive part — a recursive
watch, shared by every mod, batched by the host — is already paid for. This spec makes
`changed()` read the open documents.

## What changes

### 1. A clean document is re-read silently

If the document on disk differs from `doc.base` and the document is **not dirty**, the new
text replaces the old one with no prompt. There is nothing to lose: `doc.base === doc.text`
and the editor's text is what was read. A clean file changing on disk is the common case —
an agent writes a file the person is only reading, `git checkout` moves a branch — and asking
about it would be a dialog on every `git pull`.

The re-read keeps the caret and the selection where they were, clamped to the new length, and
only if the document is still the active one. This is the same rule `file-editor` uses: a
clean document is not someone's work in progress.

### 2. A dirty document gets a notice bar, not a dialog

If the document is **dirty**, the panel must not decide. Its text is unsaved work and the disk
has something else, so both are real and neither is obviously right. A modal dialog would
interrupt whatever the person is typing, possibly in a different tab.

So: a bar above the editor, in the same slot and shape as the find bar (spec 0029), saying
`This file changed on disk.` with two buttons:

| Button | What |
|---|---|
| `Load the file` | take the disk's text, dropping the draft for that path |
| `Keep my text` | keep the editor's text and take the disk's bytes as the new `base`, so the next `Ctrl+S` replaces what is there instead of failing |

The second is what makes the bar safe to ignore: without it, a save after a change is refused
forever with no way out except reloading by hand.

The bar is per document, not per panel: `doc.notice = "changed"` and `doc.disk` hold it, so
switching tabs shows the right one and a background tab keeps its state. It is drawn only for
the active document, because it describes the file on screen.

### 3. A document whose file is gone says so

`readTextFile` answers `null` for a missing file. Today `openDoc` turns that into
`doc.error = "This file is no longer available"` — but only on a fresh open, never on a watch
event. After this spec, a watched delete sets the same thing on an already-open document:
`doc.error = "This file is no longer on disk"`, the editor goes read-only, and saving is
refused with that reason. It is not silently recreated: a file that was deleted should stay
deleted unless the person asks.

### 4. `changed()` gains one pass over `docs`

The whole change is a loop at the end of `changed()`, after the folder re-list it already
does. It walks `this.docs`, keeps the ones whose `rel` is in the changed batch (via the same
`relTo` the folder pass uses, so `\\?\C:\…` and case differences are already handled), and
acts per document:

- `doc.fileRev !== null` — a commit's version. Skip: it was read from git, not from disk, and
  a working-tree change does not touch it.
- `doc.base === null` — a truncated read or a remote folder. Skip: there is nothing to compare
  against, and `writeTextFile` would refuse anyway.
- `doc.img` — an image. Re-stage it through `stageImage`, because the file's bytes changed and
  the texture is cached under a hash of the path (spec 0030).
- `doc.md !== null` — a rendered Markdown page. Re-read the same way a text document is, and
  only replace `doc.md` when clean.
- otherwise a text document: read it, compare with `doc.base`, and take one of the two paths
  above.

**One read per document per batch, not one per path.** A save writes one file, and the watch
reports it; without a guard the panel would re-read the file it just wrote. So a document
whose `base` already equals what was read is left alone, which is exactly what happens after
`save()` sets `d.base = text`.

### 5. A pending notice survives a re-mount

`doc.notice` and `doc.disk` live on the document, and the documents live on `globalThis`
(spec 0035). Nothing new is needed — but `rehydrate` must not clear them, and the notice bar
must be drawn from `doc`, not from a field on the view. A re-mount in the middle of an agent's
write is exactly when the bar matters.

**One thing `rehydrate` does have to change.** It currently skips any document with
`doc.error` set (`main.js:2947`), on the theory that a document that failed to open has
nothing to rebuild. A document whose file was **deleted while it was open** now has an error
and *does* have an editor and text, so after a re-mount it would be skipped and its
`doc.code` left pointing at a released state — the crash spec 0040 exists to prevent. The skip
has to be narrowed to a document with **no text and no editor**, which is the case it was
written for: an open that failed before reading anything.

`doc.saving` is the one new field on a document, added for the trap below and cleared in a
`finally`, so a failed write does not leave it set.

## What stays

- **`watchFolder`, not a timer.** `file-editor` polls every five seconds because it has no
  watch. This mod has one, so a change is noticed in the host's own batch and no process is
  started to ask. The 10-second `refresh` timer is unrelated and unchanged.
- **`writeTextFile`'s `expected` check.** The refusal on a stale write is the real safety net
  and is not replaced by the notice. The notice exists so the person does not have to discover
  the refusal.
- **The three-answer draft conflict on open (spec 0027).** A draft whose `base` moved while
  the panel was closed is still asked about on reopen; this spec is about a document that is
  open *now*.
- **`r` / `↺`.** Reloading by hand stays, and now agrees with what the watch would have done.
- **The tab strip, the find bar, the split.** No layout change beyond one bar.

## Traps to watch for

- **The watch reports the panel's own writes.** `save()` writes the file, the watch sees it,
  and a naive re-read would either fight the editor or show a spurious notice. The `base`
  comparison is what stops it: after a save, `base === text`, so the read matches and nothing
  happens. Do not "fix" this by ignoring events within N ms of a save — a clock is a worse
  test than the content.
- **A save in flight is not a disk change.** `saveTab` writes asynchronously and there is
  **no `saving` flag on a document today** (checked: `doc` has no such field). If a watch
  batch lands between the write and `d.base = text`, the re-read sees text that differs from
  `base` and would raise a notice about the person's own save. So this spec adds
  `doc.saving`, set around the write in `saveTab` and cleared in its `finally`, and the
  document pass skips a document that has it. A flag beats a time window: the write's own
  duration is the thing to test, not a guess about how long it takes.
- **`changed()` runs for every batch, including `.git` churn.** It already filters `.git`
  paths for the folder pass; the document pass must filter the same way, or a `git status`
  refresh re-reads every open file.
- **A dirty document's notice must not be replaced by a second one.** If the disk changes
  twice, the second read overwrites `doc.disk` with the newer text — that is right — but it
  must not re-open a bar the person already dismissed for the same change. Clearing
  `doc.notice` is what `Keep my text` and `Load the file` do; the flag is the state.
- **An image's staged name carries the mtime, and that is what makes a re-stage work.** The
  copy is `${pathHash(root/rel)}-${floor(mtime/1000)}.${ext}` (checked: `stageImage`). So a
  changed image lands under a **new** name, and `image()` draws a new texture because the
  path changed — there is no other way to invalidate one (spec 0030). Do not "simplify" the
  name to a path hash alone: the old texture would be shown forever. The cost is that each
  change leaves the previous copy in `data/preview/`; that is the existing behaviour for
  every image opened twice, and cleaning it up is not this spec.
- **`set_value` raises no `change` event.** This is already in RECIPE and it bites here: a
  silent re-read that only calls `set_value` leaves `doc.text` and `doc.dirty` describing the
  old text, and the next save writes from a stale copy. The re-read sets `doc.text`, `doc.base`
  and `doc.dirty` itself, the way `afterProgrammaticEdit` does — but **without** its
  `queueDraft` call, because a clean document that just took the disk's text has nothing to
  draft. Reusing `afterProgrammaticEdit` unchanged would write a draft for the disk's own
  content.
- **`cx` after an `await` is dead.** The read is async; use the `cx` the spawn gives, and
  re-check `this.docs.includes(doc)` afterwards, the way `openDoc` does.

## Verified by

- `scripts/test-watch.cjs` (new) — **26 assertions, all passing**, against the real
  `noticeFor`, `docsInBatch` and `relTo`:
  - `noticeFor`: same text is nothing; a missing read is nothing; clean reloads; dirty asks;
    a document being saved is skipped; a commit's version is skipped; a truncated read and a
    remote folder are skipped; a document saved since is clean again.
  - `docsInBatch`: one path picks one document; several pick several; a path with no open
    document picks nothing; a commit's version, a truncated read and a `.git` path are
    skipped; an image **is** picked despite having no `base`; a path outside the folder and
    the root itself are skipped; strip order is kept.
  - The matching: a long-form `\\?\` watch path, a differently-cased path and a backslash
    path all resolve; a POSIX folder keeps `A.ts` and `a.ts` apart.
- `scripts/test-tabs.cjs` (94), `test-indent` (21), `test-paste` (27) and the three temp
  tests — diff, `relTo`, author circles — all still pass.
- **On the real panel, measured through a probe that wrote its findings to a file:**
  - A clean file rewritten on disk: `base`, `text` and the editor all became the new text,
    `notice=null`, `dirty=false`. No prompt.
  - A dirty file rewritten on disk: the bar appeared with both buttons, the typed text stayed,
    and the tab's `•` stayed.
  - `Load the file`: `base`, `text` and the editor took the disk's text; `dirty=false`.
  - `Keep my text` followed by `Ctrl+S`: **the disk ended up with the panel's text**, so the
    save replaced what was there instead of being refused as stale. This is the case the whole
    bar exists for.
  - A file deleted underneath the tab: the bar said so, `Save` went read-only, the tree said
    `Empty folder`.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST` left; `herdr-app status` reports `errors: []`.

## Two things found by building it

- **`relTo` returns the path in the spelling it was given.** Measured:
  `relTo("C:/proj", "C:/PROJ/A.TS")` answers `"A.TS"`, while the document's `rel` is `"a.ts"`.
  So `docsInBatch` cannot compare `relTo`'s answer to `doc.rel` directly — it has to fold case
  itself, and it has to decide whether to fold from the **root** (the same test `relTo` uses),
  or a POSIX folder would merge `A.ts` with `a.ts`. The test caught this.
- **`rehydrate` skipped any document with an error.** A file deleted while open has an error
  *and* an editor and text, so after a re-mount it would be skipped and `doc.code` left pointing
  at a released state — the crash spec 0040 exists to prevent. The skip is narrowed to "nothing
  was ever read".

## What this deliberately does not do

- **No merge.** Two texts and no common ancestor is not a merge, and `showConflict` already
  draws them side by side for the draft-conflict case. The bar offers the two choices and the
  diff is one click away through the existing conflict view — but this spec does not add a
  three-way merge, because there is no base to merge against that is not already one of the two.
- **No notice for a file that changed while its tab was closed.** That is the draft path
  (spec 0027) and it already asks.
- **A rename from outside the panel is seen as the old path disappearing.** `rekey` is driven
  by `shared(NAME.renamed)`, which only the panel's own rename dialog sends (`main.js:4521`).
  A `mv` in a terminal reports the old path as deleted and the new one as created, so an open
  tab shows "This file is no longer on disk" rather than following it. Following an external
  rename means guessing which new path is the old one by inode or content, and a wrong guess
  moves someone's editor to the wrong file. The bar's text says what happened; the fix is to
  reopen the file, which is one click.
- **No auto-save, and no auto-reload of a dirty file.** Both would take a decision away from
  the person at the one moment the decision is theirs.
- **No polling fallback.** If `watchFolder` fails, `this.watched` is set to null and the panel
  behaves exactly as it does today. Adding a timer would be a second, worse copy of a signal
  the host already provides, and the failure is rare enough to be reported rather than
  papered over.
- **No notification toast.** The bar is in the panel, next to the text it is about. A toast
  would fire while the person is in a terminal and be gone before they look.
