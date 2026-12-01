# 0027 — Drafts survive the panel, and an outside edit asks before it wins

First of the four features that herdr-powertools' `file-editor` has and this mod does not,
in the order the comparison in 0026 recommended.

**The problem.** Everything the editor holds lives on the view: `this.file`, `this.code`,
`this.base`, `this.dirty`. `closePreview()` throws all of it away, and so does the panel
being unmounted, the window being closed, or the mod being reloaded after an edit. A person
who types three lines and then presses `Esc` loses them with no warning beyond a notice they
may not read in time. `file-editor` keeps a draft per file and brings it back.

**The second half.** If the file changes on disk while a draft is open, the current code
notices only at save time, by refusing the write (`writeTextFile(path, text, expected)`
rejects when the bytes moved). That refusal is correct but arrives late, after the work. The
other mod asks, at that moment, how to reconcile.

## What changes

### A draft is what the editor holds that the disk does not

A draft is `{ rel, on, text, base }` — the path, the machine (null for local), the editor's
text, and the text it began from. It is written to `localStorage` under one key per path, so
a draft for `src/a.ts` and one for `src/b.ts` do not overwrite each other, and reading the
whole set is a key scan rather than one growing JSON blob that has to be rewritten on every
keystroke.

It is stored **only while `dirty`** — text equal to `base` is not a draft, it is the file.
`closePreview()` therefore loses nothing that was worth keeping, and a draft that is
discarded is removed rather than left to reappear.

Writes are debounced: `setItem` is a disk write behind a background thread, and one per
keystroke would be one per keystroke. 400 ms after typing stops, plus immediately on blur,
on save, and on close.

### A draft comes back when the file is reopened

`show(rel)` checks for a draft before it reads the disk. If one exists and its `base` still
matches what is on disk, the editor opens with the **draft's** text, `dirty` set, and a notice
saying the draft was restored — no dialog, because the common case is "I pressed Esc by
mistake" and a dialog there is a second interruption.

If the draft's `base` no longer matches the disk, the file changed underneath the draft. That
is the one case that asks, and it asks with three answers:

| Answer | What happens |
|---|---|
| **Keep mine** | the draft's text stays, `base` becomes the new disk text, so the next save replaces it |
| **Use theirs** | the disk text wins, the draft is dropped, the editor is clean |
| **Show both** | the disk text is opened read-only beside the draft, and the draft keeps the keyboard |

"Show both" is a second editor pane in the diff area rather than a new concept: the diff
already draws two sides, so a conflict is a two-sided read of one path.

### The unsaved-change warning becomes a real guard

`Esc` on a dirty file currently notifies and closes on the second press. It now asks once —
`Save`, `Discard`, `Cancel` — and the answer is remembered for that file until it is clean
again, so a person who chose Discard is not asked again in the same editing session. `Ctrl+S`
saves and clears the draft in one step.

## What this deliberately does not do

- **No draft for a file that cannot be saved.** A commit's version, a truncated read and a
  remote folder all have `base === null`; there is nothing to write back, so nothing to keep.
- **No draft across a rename.** A rename re-keys the path (`rekey`), and the draft moves with
  it. A file that is deleted has its draft dropped, because restoring a draft for a path that
  no longer exists is a way to resurrect a file nobody asked for.
- **No encryption.** Drafts are plain text in Herdr's own storage, exactly as `prefs` is.
  A secret typed into a file and not saved is a secret in a file on disk; that is stated in
  `README.md` rather than hidden.
- **No merging.** "Show both" is a read, not a merge tool. A three-way merge belongs to git,
  which is already in the panel.
- **No draft for the Changes view or the tree.** They hold no text.

## Traps found while building it

- **`cx.timer.after` cannot be cancelled.** The debounce is a one-shot that compares a
  sequence number instead: every keystroke bumps `draftSeq`, and a timer whose number no
  longer matches returns without writing. The first attempt called `this.draftTimer()` as if
  it were a cancel handle; it is not one, and nothing says so until the draft never lands.
- **`reset()` changes `this.root` before closing the editor.** A draft is keyed by root, so
  writing it after the swap files the text under the *new* folder. `reset()` now flushes
  before the swap, and the close after it does not discard — `discard` there would delete a
  draft under the new root that belongs to a different file with the same path.
- **`EditorState.set_value()` raises no `change` event.** Measured: the whole text was
  replaced, `dirty` stayed false and no draft was written. Restoring a draft does not depend
  on it (the state is built around the draft's text and `dirty` is set explicitly), but
  anything that rewrites the text programmatically must use `set_selected_range` +
  `replace` instead. That is recorded in `RECIPE.md` and it changes 0029.
- **A stale draft is the normal case after a test run.** The probe's first open came up
  `dirty=true` because the previous run had left a draft behind — which is the feature
  working, but it makes a "first open is clean" assertion wrong.

## Verified by

- Type into a new file, press `Esc`, reopen it: the text is there and the title shows the
  dirty dot.
- Type, then change the file on disk from a shell, then reopen: the three-answer prompt
  appears, and each answer produces the state its row in the table above promises.
- Type, then save: the draft key is gone from `localStorage` afterwards.
- Type, then delete the file from the tree: no draft is left behind.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`.
