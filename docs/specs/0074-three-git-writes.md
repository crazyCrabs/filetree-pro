# 0074 — Three ways a git write goes wrong, and what to do about them

Found while comparing our Changes view with
[herdr-powertools/git-panel](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/git-panel)
(`docs/specs/0073-git-panel-comparison.md`). All three are in `main.js` today and all three were
reproduced with real `git` on this machine before this spec was written. Nothing here is a
guess.

Three fixes, one spec, because they are one class of bug: **a write is addressed by a string
we assumed git would read the way we meant.** Each section states the current code, the
measured failure, and the change.

---

## 1. `restore --staged` fails in a repository with no commit

**Current** (`gitAct`, ~line 3446):

```js
const args = kind === "stage" ? ["add", "--", r.rel] : ["restore", "--staged", "--", r.rel];
```

**Measured**, in a `git init`'d folder with `a.txt` staged and no commit yet:

```
$ git restore --staged -- a.txt
fatal: could not resolve 'HEAD'        # exit 128
$ git reset -q -- a.txt
                                       # exit 0
```

So the Unstage button is dead in exactly the state a new project is in for its first few
minutes. `gitAct` reports the failure as an error strip, so it looks like git refused rather
than like we sent the wrong command.

**Change:** `["reset", "-q", "--", r.rel]`. Measured on an `MM` file, `reset -q -- f.txt`
takes only the index half (`MM` → ` M`) and keeps the working-tree text — which is what
Unstage means. It also works before the first commit, and after one.

---

## 2. Every write is a pathspec, not a path

**Current:** `stage` / `unstage` / `discard` pass the relative path straight to `git add`,
`git reset`, `git checkout`. Git reads that as a **pathspec**: `[`, `*`, `?` are patterns.

**Measured**, with `a[1].txt` and `a1.txt` both modified, staging only `a[1].txt`:

```
$ git add -- 'a[1].txt'
$ git status --porcelain
M  a1.txt          ← staged too, and nobody asked
M  a[1].txt

$ git --literal-pathspecs add -- 'a[1].txt'
$ git status --porcelain
 M a1.txt          ← untouched
M  a[1].txt
```

`star*.txt` stages `star1.txt` the same way.

This is not exotic: **Next.js puts dynamic routes in folders named `[slug]`**, and template
and test fixtures use `[` constantly. Staging `app/blog/[slug]/page.tsx` today stages every
sibling whose name matches the character class.

**Change:** `--literal-pathspecs` on the git invocations that take a path we did not write:

- `gitAct`: `add`, `reset`
- the discard path in `remove()`
- `showDiff`'s `git diff … -- rel` and `git show … -- rel` are **reads** — a wrong pattern
  there shows the wrong file's diff rather than changing anything, but the same flag makes
  them right, and it is one word. Include them.

Put it in the existing `READ` prefix? **No.** `READ` is `--no-optional-locks` and two `-c`
flags; it is applied to reads where paths are already trusted from `parseStatus`. A flag that
changes how *every* argument is read belongs only on the calls that take a user path, so it
is added per call site, spelled out. This also keeps `git diff HEAD --numstat -- .` (a
deliberate pathspec — the whole tree) from becoming a literal `.`.

---

## 3. A tracked discard cannot be undone

**Current** (`remove()`, ~line 6193): tracked files go through
`git checkout HEAD -- <rel>`, with `git rm --cached --force` as a fallback.

**Measured**, on an `MM` file (`f.txt` staged *and* modified):

```
status before: [MM f.txt]
$ git checkout HEAD -- f.txt
status after:  []          # index and worktree both reset, text gone
```

Nothing holds the text: no stash, no Recycle Bin (only untracked goes there), and the undo
slot only records `kind: "trash" | "move"` — there is no `"git"` kind. **README says
"there is always a way back"; for a tracked discard that is false.**

**Change:** discard becomes a stash:

```js
git --literal-pathspecs stash push --include-untracked -m "Discarded: <paths>" -- <paths…>
```

Measured, each of these:

| case | result |
|---|---|
| `MM` file | both halves in the stash; `status` empty; `stash pop` restores both |
| staged-only (`M `) | in the stash; `status` empty |
| new file, staged (`A `) | in the stash; `pop` restores it as `A ` |
| untracked alone (`??`) | **needs `--include-untracked`** — without it git says "did not match any file(s) known to git" |
| deleted (` D`) | in the stash; `pop` puts the file back |
| `a[1].txt` next to `a1.txt` | only `a[1].txt` goes, with `--literal-pathspecs` |
| four files, mixed | one stash holding all four |

Two traps found while measuring:

- **`stash push` in a repository with no commit fails** with "You do not have the initial
  commit yet" (exit 1). A discard there must fall back to the current behaviour: an untracked
  or never-committed file goes to the Recycle Bin, a staged-only file gets
  `git rm --cached --force` and is then removed. This is the *only* case where discard is not
  recoverable, and it is a file that has no committed version to recover *to*.
- **`git stash pop <sha>` does not work** — "'<sha>' is not a stash reference". Only
  `stash@{n}` is accepted, and `n` shifts whenever a newer stash is pushed. The undo slot
  must therefore store the **sha**, and the undo path resolves it at use time:
  `git stash list --format='%H %gd'`, find the line, take its `stash@{n}`. Measured: this
  resolved index 1 for a stash two deep and popped it correctly.

**What the undo slot holds:** `{ kind: "git", root, on, at, items: [{ rel, sha }] }` — one
stash may hold several paths, so the entries share a sha. Undo pops each distinct sha once,
and reports what it could not restore (the stash may have been dropped by hand).

**Undo pops with `--index`.** Found while implementing, not while writing this spec: plain
`stash pop` on a discarded `MM` file brings the text back as ` M` — the staged half is gone,
so the file does not look the way it did before the discard. `pop --index` restores `MM`.
Measured both ways on a scratch repository. This is the difference between "the text is back"
and "the change is back", and undo has to mean the second.

---

## 4. Commit message survives leaving the view

Small, and the same class of bug: the message is in `this.chg.msg`, and `reset()` (folder
change) and `setView()` both rebuild state. Measured: typing a message, pressing `2` twice to
leave and come back, leaves an empty box.

**Change:** store the message under
`ft.msg` + `JSON.stringify([root, on ?? null])` — the same shape as `draftKey`, one per
folder, not per file. Written on every `change` (it is a few hundred bytes), cleared after a
successful commit, and read in `reset()`/`setView()` when the box is built. A message is not
a draft of a file, so it does **not** go in the draft table or its 40-entry cap.

---

## Verification

- `scripts/test-gitwrite.cjs`, new, against the real class:
  - unstage builds `reset -q --`, never `restore --staged`;
  - stage/unstage/discard invocations carry `--literal-pathspecs`;
  - discard builds `stash push --include-untracked -m "Discarded: …" -- <paths>`;
  - the empty-repository fallback is chosen when there is no HEAD;
  - the undo record for a discard is `kind: "git"` with a sha, and `stashRef` resolves a sha
    to `stash@{n}`.
- A shell check, not a unit test: a scratch repo with `a[1].txt` + `a1.txt`, stage one, assert
  the other is still ` M`. This is the assertion that fails today.
- On a real panel: `git init` a folder, stage a file, press `u` — it unstages. Then discard a
  tracked change and confirm the toast says it was kept, and that `git stash list` has it.
- All 735 existing assertions still pass.

## What this deliberately does not do

- **No fetch / pull / push.** That is a new capability with network, timeouts, auth failure
  and non-fast-forward refusal; it gets its own spec.
- **No `expect` / re-check-before-write.** Worth having (the other panel refuses a write when
  HEAD moved), but it needs the panel to carry "what I showed you" through the menu, and that
  is a design of its own. Listed next in `0073`.
- **No change to `discardCollision`-style protection.** The other panel refuses to discard a
  deleted tracked file when an untracked or ignored file now occupies the path, because the
  stash pop would overwrite it. We do not need that check yet: our discard for an untracked
  file is a Recycle Bin move, not a stash, so the collision it guards against cannot arise
  from our own path. Revisit if discard ever stashes untracked files.
- **No multi-line commit message.** One line is a deliberate earlier decision (a body belongs
  in `git commit -v`); this spec only stops losing the line.
