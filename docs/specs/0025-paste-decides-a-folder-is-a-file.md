# 0025 — Paste decides a folder is a file, and then `copy` corrupts it

Reported: "on another machine, copy and paste fails — it says a file of that name already
exists, so it won't paste." Everything below was reproduced on this machine by running the
real `paste()` against a real folder; none of it is inferred from reading the code.

## What was measured

Four defects, in descending order of how much damage they do.

### 1. A collapsed folder is copied as a file, and the result is corrupt

`paste()` asks `dirOfRel(src)` whether the thing being copied is a folder. That method is
`this.rows().find(...)` — and `rows()` only contains folders that are **open**. Copy a
folder that is collapsed in the tree and it answers `false`, so `copyPath` runs `copy`
instead of `xcopy`.

Measured what `copy` does when handed a directory:

```
cmd /c copy /y <dir> <new name>
  exit code: 0
  <new name> exists: yes
  is a directory:    no
  is a file:         yes
  content:           b'world\n\x1a'
```

It **succeeds**, and writes a single file containing the first file it found inside the
folder, plus a `\x1a` (Ctrl-Z) terminator. The folder is gone, replaced by a corrupt file,
and the exit code says it worked. This is the worst of the four: silent data damage.

### 2. A clipboard path that Windows reports in long form is rejected

Windows reports some paths as `\\?\C:\...`. `relTo()` strips that prefix — there is a
comment saying so, because the folder watch used to send them. But the clipboard's paths do
not go through that path in every case, and when one arrives in long form the filter

```
const inside = clip.paths.filter((p) => relTo(root, p) !== null);
```

drops it, and the paste is refused with "Not from this folder". Measured: `relTo` on
`\\?\C:\Users\ltj\Desktop\exam\ZZPASTE\a.txt` returned **null** while the same path without
the prefix returned `"ZZPASTE/a.txt"`.

### 3. `relTo` is case-sensitive, and Windows is not

Measured on the same root:

| clipboard path | `relTo` |
|---|---|
| `C:\Users\ltj\Desktop\exam\a.txt` | `"a.txt"` |
| `c:\users\ltj\desktop\exam\a.txt` | **null** |
| `C:\USERS\LTJ\DESKTOP\EXAM\a.txt` | **null** |

A path that differs only in case is the same file on Windows, but it is refused as "not
from this folder". A drive letter arriving lowercase — which happens when a path is
composed by a different tool — is enough.

### 4. `dirOfRel` also drives `copy` vs `xcopy` for a *file* inside a collapsed folder

The same `rows()` dependency decides nothing else, but the failure is worth stating: any
paste whose source row is not currently on screen gets the wrong answer, not just folders.

## Why the reported message was "already exists"

`paste()` computes a free name from a listing of the **target** folder:

```
const taken = new Set();
for (const e of (await listDir(join(root, into), null)).entries) taken.add(e.name);
```

When that listing comes back empty — the folder was unreadable, or `readdir` was refused and
the PowerShell fallback was too slow to finish before the move — `freeName` returns the
original name, the destination collides with what is already there, and `copy`/`move` fail.
`move` refuses a collision outright (measured: exit 1, "another program is using this
file"), which is what surfaces as a failure to paste.

The listing is also read **once**, before the loop. Two items of the same name pasted
together therefore both compute the same free name; the second overwrites or fails. The loop
does `taken.add(name)` after each success, but `freeName` was already called for the second
item before that line could help.

## What changes

1. **`dirOfRel` stops trusting `rows()`.** It stats the path instead — the answer is a fact
   about the filesystem, not about what is on screen. One `stat`, on the paste gesture only.
2. **`relTo` compares case-insensitively** on Windows, and strips the `\\?\` prefix from
   both sides. Case is folded only for the comparison; the returned relative path keeps the
   clipboard's own spelling, so the move still names the real file.
3. **The target listing is re-read before each item**, not once for the batch, so two items
   of the same name get `(2)` and `(3)` rather than colliding.
4. **A failed listing no longer silently produces a colliding name.** If the target cannot
   be listed, the paste says so and stops, instead of overwriting.

## What this deliberately does not do

- **No `robocopy`.** `xcopy` is already the right verb once the folder question is answered
  correctly; the bug was the answer, not the tool.
- **No copy through the `fs` module.** It stays gated by `capabilities.fs`, which this mod
  does not declare, and the panel's folder is not known ahead of time.
- **No change to what a cut does.** A cut is still consumed by pasting (0022).

## Verified by

- Reproducing each defect above with the real `paste()` on a real folder, and re-running the
  same probe afterwards to show the corrected result.
- `cmd /c copy` on a directory, and on a name that already exists, to establish what the
  silent failure looks like.
- `node --check`; `herdr-app check`; the install script's `check passed`.
