# 0004 — Opening a folder in the tree, without the wait

## The measurement first

Every number below was taken on this machine (Windows, 144 DPI), not estimated.

| What | Time |
|---|---|
| PowerShell, empty (`-NoProfile -Command "exit 0"`) | **270 ms** |
| `listDir` via PowerShell, one folder | **425 ms** |
| `fs/promises.readdir(dir, { withFileTypes: true })` inside Herdr | **0–2 ms** |
| `cmd /c dir` | 76 ms |
| `node -e` startup | 101 ms |
| Expanding a folder | **325–850 ms** |
| Collapsing a folder | **0 ms** |

So the wait is not the filesystem. It is **one PowerShell process per folder**, and 270 of
its 425 ms is the process starting, not the listing.

### Why "every click" feels slow

Four operations were timed directly in the running panel:

```
firstExpand = 2008ms   (measured inside a 2000ms window, so ≥ the real cost)
collapse    =    0ms
reExpand    = 2006ms
newDir      = 2014ms
```

Collapsing is genuinely instant. But **every expansion** costs a process, and `toggle()`
deletes `entries` on collapse, so re-expanding a folder pays again. Day to day, most
clicks are expansions.

Two multipliers on top:

- **Ancestors are expanded serially.** `open()` walks `ancestors(p)` then `p`, awaiting
  each. Opening `docs/specs` lists `docs` and then `docs/specs`: 2 × 425 ms. Three levels
  deep is 1275 ms.
- **`refresh()` reloads every open folder every 10 seconds.**

  ```js
  for (const path of ["", ...this.folders]) await this.loadFolder(path, ctx);
  ```

  Five open folders is 5 × 425 ms ≈ 2.1 s, serially, every 10 s. `changed()` calls
  `refresh()` unconditionally, so any file change triggers a full reload. That is the
  "it randomly stutters" half of the complaint.

## What `readdir` can and cannot give

`Dirent` carries `name` and `isDirectory()` only. Measured in this runtime:

```
Dirent keys: [ 'name', 'parentPath' ]
有 size? false   有 mtime? false
```

Herdr exposes no `stat` (`fs/promises` has `readFile`, `writeFile`, `readdir`, `exists`,
`unlink`, `rmdir`, `mkdir` — and nothing else). So:

| Data | Source |
|---|---|
| name | `readdir` — 0–2 ms |
| is a directory | `readdir` — 0–2 ms |
| **size** | needs a process |
| **mtime** | needs a process |

**The user does not want the date column.** That removes mtime entirely. Only size still
needs a process, and only when the `Σ` toggle is on.

## The change

### 1. List names natively

`listDir()` gains a fast path that runs first on every platform:

```js
const dirents = await readdir(abs, { withFileTypes: true });
const entries = dirents
  .filter((d) => d.name !== ".git")
  .map((d) => ({ name: d.name, dir: d.isDirectory(), link: false, size: null, mtime: 0 }));
```

- 0–2 ms, so a folder is on screen in the same frame the click lands.
- `link` is false here: `Dirent` does not report reparse points. The `↪` marker on
  symlinks therefore only appears after the size pass (which does report it) — a rare
  case, and the row is still openable.
- Sorting and the `PER_FOLDER` cap are applied as today.

The existing PowerShell / `sh` paths stay, but become the **fallback** for when the fast
path throws (a permissions error, a path the runtime refuses).

### 2. Size arrives after, and only when asked

`e.size` is `null` from the fast path, and `formatSize(null)` already returns `""`, so a
row simply has no size until one arrives.

`pumpSizes()` currently returns immediately on Windows, so directory sizes are never
computed there at all. It gains a **file-size** pass:

- Runs only when `showSize` is on and the view is the tree — the existing condition.
- Batched: one process per **folder with visible rows**, not per row. It lists that
  folder's files and fills `size` on the entries already in `this.entries`.
- Still 370 ms, but off the critical path: the names are already on screen, and the
  sizes appear when they land.

The date column goes away with `mtime`:

- `row()`'s `meta` keeps the `showSize` branch and drops the `stamp(e.mtime)` branch.
- The `Σ` button's tooltip becomes "Show sizes" / "Hide sizes" (it no longer toggles to
  dates).
- `stamp()` and `MONTHS` become unused and are deleted.

### 3. Ancestors in parallel

`open()` becomes:

```js
const todo = [...new Set(paths.flatMap((p) => [...ancestors(p).reverse(), p]))].filter((d) => d && !this.folders.has(d));
await Promise.all(todo.map(async (d) => { … loadFolder(d) … }));
```

Order does not matter: `loadFolder` writes into `this.entries` keyed by path, and the rows
are derived from `folders` + `entries`, not from load order. A failure on one folder must
not drop the others, so each catch deletes only its own path.

With the native path this is 2 ms × depth rather than 425 ms × depth, so the parallelism
matters less — but it still removes a serial chain when the fallback is in use.

### 4. Refresh only what changed

`changed(paths)` already receives the changed absolute paths and throws them away:

```js
this.recent.push({ at: now, paths });
…
this.refresh(cx);          // reloads everything
```

It becomes: map the paths to their parent folders (relative, within the root), keep the
ones that are open (`""` always counts), and reload **those**:

```js
const dirs = new Set([""]);
for (const abs of paths) {
  const rel = relTo(this.root, abs);
  if (rel === null || rel === ".git" || rel.startsWith(".git/")) continue;
  const dir = dirOf(rel);
  if (this.folders.has(dir) || dir === "") dirs.add(dir);
}
this.refreshSome(dirs, cx);
```

`refreshSome(dirs, cx)` is `refresh()` with the folder loop replaced by `dirs`; git and the
Changes view's read still happen, because a file change can change either.

`refresh()` itself keeps its whole-tree behaviour and stays the caller for the 10-second
tick — but that tick now costs one `readdir` per open folder (2 ms each) instead of one
PowerShell per open folder.

### 5. The 10-second tick

Unchanged in interval, changed in cost. After this, a tick with 10 open folders is ~20 ms
of listing plus the existing `git status`. If it still shows up in profiling, the next
step would be to skip the tick when `watchFolder` has reported nothing since the last one;
that is not part of this spec.

## What stays

- `entries` / `folders` / `pending` as the state, and `rows()` deriving from them.
- The `PER_FOLDER` cap and `limited` notice.
- The PowerShell and `sh` listing paths, as fallbacks.
- `buildIndex()` (search) and its own `find` / PowerShell calls. Search is a separate
  action and not part of the click path.
- The `Σ` toggle's existence; only its second meaning (dates) goes.

## What this deliberately does not do

- **No `stat` polyfill.** There is none to be had; sizes need a process, and the spec
  accepts that by keeping it off the critical path.
- **No `cmd /c dir`.** It is 76 ms — better than PowerShell's 370, worse than `readdir`'s
  2, and its output is localised and column-aligned, which is a parser waiting to break.
- **No background pre-listing of sibling folders.** Tempting, but it guesses which folder
  is next and pays the cost whether or not it is right.
- **No date column anywhere.** Removed, as agreed.
- **No change to `watchFolder`.** It is the event source and it works.

## Verification

1. `node --check mods/filetree-pro/main.js`; `pwsh -File scripts/install.ps1` → `check passed`;
   repo and installed copy byte-identical; no `TEMP-TEST` left.
2. **Opening a folder is ≤ 16 ms** — one frame. Measured by timing `toggle()` from the
   press to the rows being present, not estimated.
3. Expanding three levels deep takes about three times one folder, not the old serial
   chain; timed the same way.
4. A folder of 2,000+ entries still lists, still caps at `PER_FOLDER`, and still shows the
   `limited` notice.
5. `Σ` on: names appear at once, sizes fill in within ~1 s, directory rows still show `…`
   until their own size arrives (unchanged behaviour).
6. `Σ` off: no size column, no date column, and no process is started by expanding a
   folder.
7. A symlinked file shows `↪` once sizes have landed, and still opens.
8. Create a file in a terminal with the panel open: only the affected folder reloads (the
   others keep their entries — check by counting `loadFolder` calls in a temporary probe).
9. The 10-second tick with five folders open: no visible stutter, and the log shows five
   `readdir` calls rather than five process spawns.
10. Any number quoted in a comment is one measured here.
