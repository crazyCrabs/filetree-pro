# 0024 — A refresh is four git processes, and they do not have to be in a row

The panel felt slow, and the brief was "make the whole project 100× faster and delete half
the code". This is the honest version of that: measure first, then take what the numbers
actually offer.

## What was measured

On `C:\Users\ltj\Desktop\exam` (11 rows in the tree), through the panel's own `exec`:

| What | Time | Processes |
|---|---|---|
| One `refresh()` | **216–309 ms** | 4, serial |
| `rows()` over the whole tree | **0.13 ms** | 0 |
| An idle 10-second tick | 0 ms | 0 |
| The Changes view's own read | 31 ms | 0 (cached) |

The cost is not JavaScript. Rebuilding every visible row costs a tenth of a millisecond;
one refresh costs a fifth of a second. The 200 ms is four `git` processes started one
after another — `rev-parse --show-toplevel`, `git status`, `rev-parse --verify HEAD`,
`git diff HEAD --numstat` — each about 45–57 ms through the mod runtime.

So the premise "delete half the code and it gets 100× faster" is false here. Deleting code
would remove the comments that record which traps were already paid for, and would not
touch a millisecond of the 200. What follows is what the measurements do support.

## What changes

### 1. The four reads go out together

`readGit()` awaits its four `git` calls in sequence. None of them depends on another: the
toplevel is not needed to run `status`, and `status` is not needed to run `diff`. Started
together they take about as long as the slowest.

Measured through the panel's `exec`, same four calls, same repository:

| | Run 1 | Run 2 |
|---|---|---|
| serial | 189 ms | 323 ms |
| `Promise.all` | **81 ms** | **74 ms** |

**2.3–4.3× on the operation that is actually slow.** This is the whole of the speed-up;
there is no second one hiding behind it.

Measured after the change, same repository, three refreshes in a row:

| | before | after |
|---|---|---|
| `refresh()` | 216–309 ms | **124–126 ms** |

The one dependency that does exist stays: `git diff HEAD` is only asked for once
`rev-parse --verify HEAD` says a commit exists. That answer comes from the same call that
finds the toplevel, so it costs nothing extra — the two `rev-parse`s merge into one.

### 2. Two `rev-parse` become one

`rev-parse --show-toplevel --show-prefix --verify -q HEAD` prints the toplevel, the
prefix, and the resolved HEAD, and exits non-zero when there is no commit yet. Measured
directly: 28 ms merged against 25 + 27 ms apart.

The merge is safe because of how `rev-parse` orders its output: the flags are answered in
the order the *arguments* give, and `--verify` writes its answer last. So the first two
lines are the toplevel and the prefix whatever `HEAD` turns out to be, and a third line is
present only when there is a commit. An empty repository therefore still reports its
toplevel — which is what lets the panel say "no commits yet" instead of "not a repository".

**The exit code is not the test.** On a repository with no commit the merged call exits
**1** while still printing the toplevel. Measured on a fresh `git init`:

| | exit | line 0 | line 2 |
|---|---|---|---|
| empty repository | **1** | the toplevel | empty |
| not a repository | 128 | empty | — |

So a `code === 0` guard would report "not a git repository" for a folder that is one. The
test is whether line 0 is non-empty. This was verified by building both folders and calling
the same reads the panel uses.

### 3. The Changes view does not re-run `git status` from scratch

`readGit()` and `readChanges()` ask nearly the same question with different flags
(`--untracked-files=normal` plus `--ignored=traditional` versus `--untracked-files=all`).
When the Changes view opens right after the tree has refreshed, that is a second full
`git status` for the same folder at the same moment.

It stays two calls — `all` versus `normal` is a real difference, and the tree needs the
ignored list that Changes does not. But it is now *one* of them at a time rather than both
racing, by having the Changes read reuse the tree's in-flight refresh instead of starting
beside it.

## What this deliberately does not do

- **No deletion of comments or structure.** They cost nothing at runtime and are the only
  record of why each trap is avoided. The brief asked for half the code gone; the code is
  not what is slow.
- **No caching of `git status` between refreshes.** A cache keyed on mtime would be wrong
  on the one filesystem that matters (a network share) and stale on the one that does not.
- **No change to the 10-second tick.** It already costs no process when nothing changed.
- **No new dependency, no build step.** Still plain JavaScript.

## Verified by

- The four reads timed serial and in parallel, through the panel's own `exec`, twice each.
- `node --check mods/filetree-pro/main.js`; `herdr-app check mods/filetree-pro`.
- The Files and Changes views both still show the branch, the counts and the diffs on a
  screenshot after the change.
- An empty repository still reports its toplevel rather than "not a git repository".
