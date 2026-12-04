# 0062 — Duplicate: a copy beside the original, named the way a file manager names it

Upstream's menu has a **Duplicate** row that copies an entry next to itself. This panel has
Copy → Paste, which is two gestures and, worse, leaves the person guessing where the copy
landed. This spec adds the one-step version.

## What it does

Right-click a file or a folder → **Duplicate**. A copy appears beside the original, named
`a copy.txt`, `a copy 2.txt`, `a copy 3.txt`. The copy is selected and scrolled into view, so
the person can rename it immediately — which is the reason they duplicated it.

## The naming rule

Upstream's `copyName()` is the rule, and it is better than what this panel does for a paste:

```js
function copyName(name, dir) {
  const dot = dir ? -1 : name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
  const again = /^(.+) copy(?: (\d+))?$/.exec(stem);
  return again ? { stem: again[1], ext, n: Number(again[2] ?? 1) + 1 } : { stem, ext, n: 1 };
}
```

Three decisions are in those four lines, and each one is worth keeping:

- **`a (2).txt` is what a paste does; `a copy.txt` is what a duplicate says.** They are
  different words for different acts. A paste is "another file of this name"; a duplicate is
  "this file, again". The panel already has `freeName()` for pastes and it stays that way.
- **`copy` is stripped and re-counted**, so duplicating `a copy.txt` gives `a copy 2.txt`,
  not `a copy copy.txt`. Without the regex the names grow without bound.
- **A folder has no extension**, so `dir` skips the dot entirely: `docs copy`, not
  `docs co.py`-style nonsense on a name that happens to contain a dot.

**`.gitignore` becomes `.gitignore copy`, not ` copy.gitignore`.** `dot > 0` is what does
this — a leading dot is not an extension separator. A name that is *only* a dot (`.`) is
excluded by the same test.

## How the copy is made

`copyPaths()` already exists (spec 0039) and copies a batch as one process. A duplicate is a
batch of one:

```js
duplicate(rel, dir, cx) {
  // Read the folder from disk, not from `rows()`: the cached listing may be a tick behind,
  // and the name has to be decided on what is actually there.
  const taken = await namesIn(dirOf(rel));
  const name = copyName(baseOf(rel), dir);
  // Walk n upward until a free name is found, then copy.
}
```

The name is walked upward (`n = 1, 2, 3…`) against the real listing, so three duplicates of
one file give `a copy.txt`, `a copy 2.txt`, `a copy 3.txt` — not three attempts at the same
name that only the last one wins.

`copyPaths` copies a folder recursively, so a folder duplicates without a second code path.

## What it refuses

- **Another machine.** `copyPaths` runs a local process. The menu row is absent there, the
  same way Cut/Copy already are — a row that always fails is worse than no row.
- **The Changes view.** Its rows are git statuses; duplicating one would need a destination
  the view does not name.

## After the copy

`this.entries.delete(dirOf(rel))` then `refresh(cx)`, which is what `paste` does: the cached
listing for that folder is stale, and patching it by hand is how the row and the disk drift
apart.

**No undo.** `setUndo` holds a move or a trash, and a duplicate is neither — "take back the
copy" is a delete, which has its own key. Adding a third kind to the undo slot would make the
single slot mean three things.

## What this deliberately does not do

- **No multi-duplicate.** The menu acts on one entry; "duplicate these five" would need a
  naming scheme per item and is not what the row is for.
- **No paste-style numbering.** See above — the two acts keep their own words.
- **No change to `freeName`.** Pastes keep `a (2).txt`.

## Verified by

- `scripts/test-copy.cjs` against the real `copyName`: a plain file, a file with several
  dots, a leading-dot file, a folder with a dot in its name, `a copy.txt` → `a copy 2.txt`,
  `a copy 2.txt` → `a copy 3.txt`, and a name that is only a dot.
- On the running panel: right-click `README.md` → Duplicate makes `README copy.md`, selected;
  a second Duplicate makes `README copy 2.md`.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
