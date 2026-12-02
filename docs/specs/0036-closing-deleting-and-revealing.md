# 0036 — Closing the last tab, deleting several files, and Show in folder

Three reports in one spec because they share a shape: each is a slow or wrong path that a
probe measured, and each fix is small once the cause is named.

---

## 1. Closing the last tab takes five seconds

Reported: "with several tabs open, closing the **last** one hangs. About 5 s for an image,
2–3 s for a file."

Not a slow close. **The close throws, and the frame is never requested.**

### Measured

A probe wrapped the close path and stamped each step:

```
closeDoc done
+     0   pickNext done
+     0 CLICK THREW cannot set property 'matches' of undefined
+     0 === CLICK returned
+  8068 RENDER file=null docs=0 img=false
+ 10006 RENDER file=null docs=0 img=false
```

The documents are gone in 0 ms. The next frame arrives **8 seconds later**, and that frame is
the 10-second `refresh` timer's — not a redraw. So the panel sat on a stale picture of a tab
that no longer existed, which is what "hangs" means.

### Cause

`afterClose()` is the "no document is open" reset, and it opens with:

```js
this.find.matches = []; this.find.at = -1; this.find.error = null; this.find.count = 0;
```

`this.find` is created in `init()` **only when `again` is false** — the first mount. A re-mount
is a new `this` (spec 0035), so `again` is true, and the `if (!again)` block is skipped:

```js
if (!again) {
  this.findOpen = false; ...
  this.find = { query: "", ... };   // ← skipped on every re-mount
}
```

So on any mount after the first, `this.find` is `undefined`, and the first close of the last
tab throws `cannot set property 'matches' of undefined`.

That throw happens inside `requestClose`, **before `cx.notify()`**:

```js
if (!this.dirty) { this.closePreview(); cx.notify(); return; }
//                                ^ throws, notify never runs
```

No notify, no frame. The panel waits for the next tick that happens to notify — the 10-second
refresh, or the 1-second tick when it has something to draw. That is the 2–3 s for a text file
and the 5–10 s for an image: the number is not the close, it is whichever timer comes next.

### Why only the last tab

`afterClose()` runs only when the strip empties:

```js
this.active = this.docs.length ? this.pickNext(d) : null;
if (!this.active) this.afterClose();     // ← only the last one
```

Closing the second-to-last leaves `active` set, so `afterClose` is not called and nothing
throws. That is exactly the reported condition.

### Why an image looked slower

Nothing to do with the image. An image tab is usually the only tab open (it is opened on its
own, and it is the one the person is looking at), so it is the one whose close hits
`afterClose`. A text file is often closed with another tab still open. Both would be equally
slow on the last close.

### What changes

**`init()` always creates `find`.** The state belongs to the mount, not to the document — it
holds a query, options and match positions, none of which can survive a mount because the
`EditorState` they point into is rebuilt. Carrying it across was never right; the bug was
that `if (!again)` covered it at all.

```js
this.findOpen = false; this.findReplace = false; this.findTyping = false;
this.find = { query: "", to: "", cs: false, word: false, regex: false, matches: [], at: -1, error: null, count: 0 };
```

unconditionally, and only the *documents* stay behind the `again` check.

**And a guard on the ordering, because this class of bug will recur.** `requestClose` closes
first and notifies second, so anything that throws in between costs a frame:

```js
if (!this.dirty) { try { this.closePreview(); } finally { cx.notify(); } return; }
```

`finally` rather than a `catch`: the throw still reaches the host's log (it is a real bug and
should be visible), but the frame is requested either way, so the panel never shows a tab it
has already closed.

---

## 2. Deleting several files is one process per file

Reported: "deleting many files is slow — it deletes them one at a time after I confirm."

True, and by construction: `remove()` loops and awaits `removePath` for each entry, and on
Windows `removePath` is **one `powershell` process per path**. Measured: PowerShell start-up is
202–220 ms (`RECIPE.md`), so ten files is two seconds of process launches before any work.

### What changes

**One PowerShell process for the whole batch, on Windows.** A single `-Command` receives the
list and loops inside it, printing one line per path with its outcome. Measured: four paths in
one process, 675 ms total, against four serial start-ups of 202–220 ms each — and the gap grows
with the count because the start-up is paid once.

The list is passed as a **PowerShell array literal**, not as loose arguments, because paths
contain spaces, CJK and apostrophes and the quoting has to be done once, in one place. Each
path is emitted as `OK<TAB>path` or `FAIL<TAB>path<TAB>message`, so a partial failure still
reports which ones went and which did not — the current per-file loop gets that for free from
`try/catch`, and the batch must not lose it.

`Recycle Bin` stays: `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile/DeleteDirectory`
with `SendToRecycleBin`, the same call as today (ADR 0005). Only the process count changes.

POSIX already batches naturally — `rm -rf -- a b c` is one call — but it is left alone: it is
one process per path today only because of the loop, and the loop stays for the per-path
error reporting. The measured problem is Windows.

A folder and a file need different calls (`DeleteDirectory` vs `DeleteFile`), so the array
carries a `d`/`f` flag per entry, which the tree already knows.

### What this deliberately does not do

- **No parallelism.** Spawning N PowerShell processes at once would be faster than serial and
  slower than one, and it would put N modal error dialogs on screen when N paths are locked.
- **No change to what is deleted**, to the confirm dialog, or to the "drop the row at once,
  tell me when the processes do" behaviour, which already works.
- **No `git` batching.** A discard is a `git checkout` per path; git has no batch form for
  that, and the count there is usually one or two.

---

## 3. "Show in folder" opens the wrong place

Reported: "right-click a file → Show in folder opens the wrong path; it jumps to Documents."

### Measured

`revealExternal` calls:

```js
await exec("explorer.exe", [`/select,${abs.replace(/\//g, "\\")}`]);
```

`exec`'s array form **quotes each argument that needs it**. For a path with no spaces the
argument still goes through as one token; for a path with spaces it becomes
`"/select,C:\...\a b.png"` — the whole thing quoted as one word.

Explorer does not parse that as `/select` plus a path. Measured with a COM window walk:

| Form | Result |
|---|---|
| `explorer.exe "/select,C:\...\nospace\f.txt"` (whole token quoted) | no window at all |
| `explorer.exe /select,"C:\...\nospace\f.txt"` | opens `...\nospace` |
| `explorer.exe "/select,C:\...\rev test\a b.png"` (whole token quoted) | no window |
| `explorer.exe /select,"C:\...\rev test\a b.png"` | no window in the walk, but the shell opened one |

So the quoted form silently does nothing, and what the person sees is the last Explorer
window that happened to be in front — for most people, Documents. The bug is not "the wrong
path is computed"; `m.abs` is correct. It is that **the argument is quoted in a shape Explorer
does not accept**.

### What changes

**`/select` and the path are two arguments, and only the path is quoted.** `exec` cannot
express that, because it quotes whole arguments. So this goes through PowerShell's
`Start-Process`, which takes the argument list as a string built here:

```js
Start-Process explorer.exe -ArgumentList '/select,"<path>"'
```

The argument string is **single-quoted**, and inside `'...'` PowerShell interprets nothing —
`$` and a backtick are literal, and the only escape is `''` for an apostrophe. That is the
whole quoting rule, and it is what an earlier attempt got wrong: it escaped `$` with a
backtick, so a file named `cost$5.txt` was passed as ``cost`$5.txt`` and Explorer opened
nothing. Measured with that exact name; after the correction, `plain.txt`, `a b.txt` and
`cost$5.txt` all open their folder.

`Start-Process` is a process launch, so it costs the ~200 ms a PowerShell start costs. That is
acceptable for a menu item that opens a window — the window itself takes longer.

The macOS branch (`open -R -- <path>`) and the Linux branch (`xdg-open <dir>`) are unchanged:
neither takes a `/select` flag, so neither has this problem.

### A second, smaller thing

The menu item is built for `m.local`, which is `!this.on`. On a remote folder the item is not
offered at all, which is right — the path does not exist on this machine. That is already
correct and is left alone.

---

## Verified by

- **Close:** open one image, close it, probe the frame. Before: `CLICK THREW cannot set
  property 'matches' of undefined`, next frame 8068 ms later. After: no throw, next frame
  **3 ms** later, tree drawn. Repeated for a text file and for a three-tab strip closed down
  to zero.
- **Delete:** four paths (a file, one with an apostrophe in its name, a folder with a child, and
  one that does not exist) in **one** PowerShell process, 675 ms; the three real ones are in the
  Recycle Bin with the right origin path and the missing one is reported by name. Checked
  through `Shell.Application`'s Recycle Bin namespace, not just by "the file is gone".
- **Show in folder:** `plain.txt`, `a b.txt` and `cost$5.txt` each open the containing folder,
  confirmed by walking the Explorer windows with COM.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; the repo copy and
  the installed copy are byte-identical; the 28 diff, 16 `relTo`, 22 author and the new
  `removePaths` unit tests still pass.
