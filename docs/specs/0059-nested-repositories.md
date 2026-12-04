# 0059 — Nested repositories

Spec 0057 sized this and put it last: "it changes what every row means, so it wants the tree to
be settled." The tree is settled now, so this is the spec that builds it.

## What is wrong today

The panel reads **one** repository — the outermost one that contains the folder shown — and
marks every row by its rules. When a folder inside the tree is its own repository, that is not
merely incomplete, it is **wrong**:

| What the outer repository says | What is true |
|---|---|
| `?? inner/` — one untracked entry | `inner/` is a clean checkout with its own branch |
| every file under it inherits `?` | they are tracked, and their real status is "unchanged" |
| an ignored `vendor/pkg` is `!! vendor/pkg/` | it may be a working repository with its own changes |

Measured on a two-repository fixture:

```
outer/  (its own commit)
  top.txt
  inner/   (its own repository, its own commit)
    in.txt
```

`git status` in `outer` answers `?? inner/` and nothing about `in.txt`. `git rev-parse
--show-toplevel` inside `inner` answers `.../inner`. So the outer answer is not a coarser
version of the truth — it is a different question's answer.

**The case that matters most** is the vendored or ignored checkout: `node_modules` is not the
only place a repository hides. A vendored package, a worktree, or the common "this folder is
its own project" layout all produce it, and today the panel dims the whole thing as ignored.

## What upstream does

`file-explorer` records a repository marker per directory entry while listing
(`entry.gitMarker`), asks `gitRoot(dir, on, atRoot = true)` for each one **as its folder is
loaded**, and keeps a second status map:

```js
this.nestedGit = new Map();   // status for expanded checkouts, by their tree path
…
if (path) nestedGit.set(path, gitMarks(status, under(cwd, path), repo));
else git = gitMarks(status, root);
```

The row then picks which map applies — the nearest ancestor that is a repository — and an
ignored nested checkout is drawn with a faded name and icon but a **full-colour badge**, so it
reads as "a repository that happens to be ignored" rather than as "ignored".

## The cost, measured before designing

A `git rev-parse --show-toplevel` costs **71 ms** here (20 in a row: 1.43 s). A folder with 20
candidate subdirectories would therefore spend 1.4 s per listing if every directory were
probed. That is the constraint that shapes the whole design:

**Only a directory that holds a `.git` entry is a candidate, and only an *expanded* one is
asked.** A `.git` entry is already in the listing `listDir` walks, so the candidate set is free
(`maybeRepo` on the entry, measured to cost no extra process). Probing happens on expansion,
not on listing — a folded folder is a candidate that has not been asked yet, and it needs no
status because its children are not drawn.

## What this builds

### 1. `listDir` reports the folder's own `.git`

Done already, as the first step of this spec: all three branches (native `readdir`, the
Windows `Get-ChildItem`, the POSIX `stat`) now keep `.git` in the raw listing long enough to
answer two questions, then drop it:

- `repo` on the returned object — this folder is a checkout;
- `maybeRepo` on each child directory — a `.git` may be inside it (the name is in the same
  listing, so this is a `Set` membership test, not a process).

### 2. A per-path repository map

`this.repos` — `Map<treePath, { root, on }>` — filled when a folder with `maybeRepo` is
expanded. Keyed by the **tree path** (`inner`, `vendor/pkg`), not the absolute path, so it
survives a re-listing of the same folder and reads the same way as `entries`.

A folder whose probe answers "not a repository" is recorded as `null` so it is not asked again
on the next expansion. `null` and "absent" must be distinguishable: absent means "not asked",
`null` means "asked, no".

### 3. A second status map

`this.nested` — `Map<treePath, gitMarks>` — read for each repository in `this.repos` on the
same refresh that reads the outer one. Same `parseStatus`, same `parseNumstat`, same batching
shape as `readGit`; the only difference is the `cwd` and the prefix.

**Re-keyed to the tree, and this is the trap.** `parseStatus` answers in paths relative to the
checkout's own root (`in.txt`), while a row is addressed from the panel's root
(`inner/in.txt`). The first build stored the nested marks under their own keys, so no row ever
found them and the nested files drew **no marks at all** — measured: a probe showed
`nested.get("inner").status.get("in.txt") === "M"` while the row on screen showed nothing.
`rekeyMarks(g, base)` prefixes every map (`status`, `files`, `diff`, `counts`, `xy`) and both
sets (`ignored`, `untracked`), with the empty key — the checkout's own row — becoming `base`
rather than `base/`.

**Refreshed together, not separately.** A single `readGit` pass already issues one `status` and
one `rev-parse` in parallel; this extends it to one pair per known repository, still in
parallel. Serial would be 71 ms × the number of checkouts on every 10-second refresh.

### 4. The row picks its nearest repository

One walk up the path per row, against `this.repos`:

```js
marksFor(rel) {
  for (let r = rel; r; r = dirOf(r)) { const n = this.nested.get(r); if (n) return n; }
  return this.git;   // the outermost, which is what every row uses today
}
```

A walk up a path of depth 5 is five `Map` lookups — cheaper than the string work `isIgnored`
already does per row. The alternative, precomputing a map of every path to its repository,
costs a pass over the whole tree per refresh for the same answer.

### 5. An ignored checkout is faded but its badge is not

Today `isIgnored` wins over everything: the row dims and shows `⊘`. For a nested repository
that is the wrong signal. The rule becomes:

- the **name and icon** stay faded (the outer repository does ignore it — that is true and
  worth knowing);
- the **badge** is the nested repository's own status, at full colour;
- `⊘` is **not** drawn, because "ignored" is no longer the whole story.

## What this deliberately does not do

- **No per-repository Changes view.** The Changes tab stays the outermost repository's. Making
  it follow the tree's selection raises a question this spec cannot answer ("what does *stage
  all* mean when the selection spans two repositories?"), and it is a different feature.
- **No probing of a folded folder.** A folded nested repository shows the outer marks until it
  is expanded. That is the cost decision above, stated so it is not read as a bug: one process
  per folded candidate would be paid on every listing of every folder in the tree.
- **No `.git` file special case.** A linked worktree has a `.git` *file* rather than a folder.
  The candidate test is "a `.git` entry exists", which covers both; `git rev-parse` then answers
  for each. Special-casing the file form would be a second code path for the same answer.
- **No nested-repository support in the Changes tab's diff.** A file inside a nested checkout
  still diffs against the outer repository's `HEAD`, which for such a file is the wrong
  baseline. Fixing it means the diff has to know which repository a path belongs to — the same
  map this spec builds, but the diff is a different reader. Left, and said so.
- **No re-listing of the outer tree when a nested repository changes.** The folder watch already
  reports the changed paths; the refresh re-reads the status of every known repository, which
  covers it.

## Verified by

- `scripts/test-nested.cjs` (36), against the real functions: `marksFor` picks the nearest
  repository, falls back to the outer one, and is unaffected by a `null` (asked, not a repo)
  entry; `repoFor` caches a negative answer; `isIgnored` and `underUntracked` stop at a
  repository boundary but still see an outer rule that is higher up; and `rekeyMarks` re-keys
  every map and both sets, with the checkout's own row becoming `base` rather than `base/`.
- **On the running panel, with screenshots**, on a two-repository fixture
  (`nestfix/inner` its own checkout, `in.txt` modified):
  - `inner/` shows **`M:1`**, not the outer repository's `??`;
  - expanding it shows **`in.txt` → `+1 M`**, its own status;
  - after the outer repository ignores `inner/` (`!! inner/`), the folder's name and icon are
    **faded** while the badge stays **full colour**, and **no `⊘`** is drawn;
  - the files inside still show their own marks once expanded.
- The cost: `listDir` reports `repo`/`maybeRepo` from the `.git` entry it already walks, so the
  candidate set costs no process; only an expanded candidate is asked, one `git rev-parse`
  (71 ms) per candidate, in parallel.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.

**What the first build got wrong, recorded because it is the trap of this feature:** the nested
marks were stored under the checkout's own paths, so the rows found nothing and drew no marks.
The panel looked exactly like the feature had not been built. `rekeyMarks` is the fix, and its
tests are written from that measurement.

## Order

1. `listDir` reports `repo` / `maybeRepo`. **Done** — it is the prerequisite and it costs
   nothing.
2. `this.repos` + the probe on expansion, with the negative cache. **Done.**
3. `this.nested` + the second status read, batched with the outer one. **Done**, with the
   re-key that makes it visible.
4. `marksFor` in the row, and the badge rules for an ignored checkout. **Done.**
