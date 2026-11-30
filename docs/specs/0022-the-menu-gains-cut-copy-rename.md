# 0022 — Cut, copy and rename; a new file opens in the editor; actions stop waiting on PowerShell

Three complaints from issue #1, all about the Files view's right-click menu:

1. "The right-click menu needs cut, copy and rename."
2. "Creating a file jumps to something that looks like a preview showing *Loading file*; it
   should go straight to the editor."
3. "Delete and new both still lag; they need to be faster."

They are one piece of work because 2 and 3 are the same plumbing: what happens between the
click and the row appearing.

## What the runtime actually allows

Measured, not assumed — a probe in the installed copy, since the repository copy cannot
report. The findings decide the design, so they come first:

| Route | Available |
|---|---|
| `import "fs"` / `"path"` / `"os"` / `"node:fs"` | **No.** "this runtime's built-in modules are `gpui-kit`, `gpui`, `gpui-base`, `gpui-shell`, `gpui-fps`, `gpui-component`" |
| `fs/promises` | **Seven functions only**: `exists`, `mkdir`, `readFile`, `readdir`, `rmdir`, `unlink`, `writeFile` |
| `rename`, `copyFile`, `cp`, `stat` | **Not present.** Named imports fail the whole module with `undefined export 'rename'` |
| `gpui-fps` | A frame-rate monitor (`show_fps_monitor`), nothing to do with files |
| Clipboard | `Context.write_to_clipboard(text)` / `read_from_clipboard()` — **text only**, no CF_HDROP, and gated by `capabilities.clipboard.read` / `.write` |

The `fs` functions are also **gated by the manifest**: every path must sit inside a root
declared in `capabilities.fs.read` / `.write`, and a panel's folder is whatever the space
was opened on, which a manifest cannot know in advance. So the fs module is not usable for
this feature at all — the herdr APIs (`readTextFile`, `writeTextFile`) have no such gate,
and the file verbs go through `exec`.

So a rename cannot be a `rename(2)`. It has to be an external process, and the only question
is which one.

### Why the lag is the process, not the work

Measured on this machine, warm:

| Call | Time |
|---|---|
| `powershell -NoProfile -Command ""` (empty) | **202–220 ms** |
| `powershell` + `Microsoft.VisualBasic…DeleteFile(…SendToRecycleBin)` | **388–410 ms** |
| `cmd /c move` | **15–22 ms** |
| `cmd /c copy` | **16–30 ms** |
| `cmd /c del` | **14–22 ms** |
| `xcopy /e /i /q /y` (a small tree) | **73 ms** |
| 5 MB `readFile` + `writeFile` in the host | **4 ms** |

The Recycle Bin call is not slow: PowerShell's start-up is, and it is 200 ms of the 400.
`cmd` starts in 16 ms — an order of magnitude less — and does the same three verbs.

`execFile("cmd", ["/c", "move", "/y", src, dst])` passes spaces and CJK names correctly
without any quoting of our own (verified on `a b.txt`, `中文 名.txt`, `目录 一`); `xcopy`
copies a directory tree with the same call shape. Hand-written quoting inside a single
`/c` string is what breaks these names, so the array form is the one to use.

## What changes

### 1. Rename

A menu item and `F2`, for a file or a folder. It opens a dialog with the current name
selected, so typing replaces it. The rename is `cmd /c move /y <abs> <abs-parent/new>`,
or `mv` when the folder is remote.

The path is re-keyed in `entries`, `folders`, `sizes` and `marks`, and an open editor
follows the new path rather than closing. Git sees a rename by content, so no `git mv` is
needed — and `git mv` would fail on an untracked file anyway.

### 2. Cut and copy

The clipboard is the **system** one, as asked, and it carries two things at once:

- `write_to_clipboard(paths.join("\n"))` — text, so pasting into a terminal or an editor
  gives the paths, which is what the text clipboard is for.
- A CF_HDROP file list with `Preferred DropEffect` 2 (move) or 1 (copy), written by a
  PowerShell one-liner, so Explorer's Paste actually moves or copies the files. Text alone
  cannot express "these files, and this is a cut".

Reading it back is the same one-liner in reverse: `Get-Clipboard -Format FileDropList` for
the paths, `GetData("Preferred DropEffect")` for cut-vs-copy. Both are ~260–310 ms, paid
once per paste — not per file.

Because the clipboard is shared with the rest of the desktop, **our own paste must not
depend on our own state**: whether something is on the clipboard, and whether it was a cut,
is read from the clipboard at paste time. A cut is consumed by pasting — the file list is
replaced with the copy form, so a second paste copies instead of moving what is no longer
there.

Scope: **local folders only**. A remote folder's paths go on the clipboard as text and
nothing else, because CF_HDROP is a local path list — Explorer would be handed paths that
do not exist on this machine. Cut/copy from a remote folder is refused with a notice
saying so, rather than writing a file list that cannot work.

### 3. Paste

`Ctrl+V` and a menu item, into the folder under the cursor (or beside the file). Each
source keeps its basename; a name already taken becomes `name (2).ext`, then `(3)`. A
paste is `cmd /c move` or `cmd /c copy` / `xcopy` per entry, run in parallel, with the
failures collected the way `remove()` already does — one name clash must not stop the
rest.

### 4. A new file opens in the editor, not in a loading pane

`revealCreated()` ends with `show(rel, cx)`, and `show()` renders a `.md` as Markdown and
everything else through an async read, so an empty new file has neither and falls through
to `this.fileError || "Loading file…"`.

The fix is to make the created file's empty text the starting state: build the
`EditorState` with `value: ""`, `base: ""`, `readonly: false`, set `editing = true` and
focus it — no read, no frame with a placeholder. The file is empty because this code just
created it, so there is nothing to read.

### 5. Less waiting on delete and new

- Delete keeps the Recycle Bin (ADR 0005 — a mis-aimed delete must be recoverable) and
  therefore keeps PowerShell. What it stops doing is **making the UI wait for it**: the
  rows go from the tree the moment the confirmation is accepted, and the notification
  arrives when the process does. The cost is unchanged at ~400 ms; what changes is that
  nothing on screen is blocked by it. Chosen over a permanent-delete switch: an option
  whose whole purpose is to be faster than the safe default is an option people will
  learn to leave on.
- New file/folder: the existence check is `exists()` from the whitelist, not a read of
  the whole file, and the write is `writeFile` directly. `makeDir` keeps PowerShell only
  when the folder is remote, and uses `mkdir` otherwise.

## What this does not do

- **No undo for rename.** The Recycle Bin covers delete; a rename that was meant for
  another row is not recoverable from here. Renaming back is one `F2`.
- **No drag and drop.** Cut/copy/paste is the only way to move a file between folders.
- **Delete stays at ~400 ms.** Recoverability was chosen over speed in ADR 0005, and this
  spec does not reopen it — the confirmation's answer dismisses the rows immediately, so
  the wait is invisible rather than removed.
- **A remote folder can be deleted but not cut, copied or pasted into.** The system file
  clipboard is a local path list; a remote path in it would be a dead entry.
- **No `git mv`.** A rename is a filesystem move; git infers it. Staging a rename as a
  rename (`git add -A` vs `git mv`) is a Changes-view question, not this one.
- **The text clipboard is not the file clipboard.** Pasting our paths into an editor
  gives text; pasting into Explorer gives files. Both are written on every copy.

## Verified by

- `node --check mods/filetree-pro/main.js`; `herdr-app check mods/filetree-pro`.
- Rename on a name with a space, a CJK name, and a folder — all three through the real
  panel, with the editor following the file it had open.
- Copy a file, paste it into another folder: the new name appears, the old one stays.
  Paste the same thing again: `name (2).ext`.
- Cut a file, paste it: it moves. Paste again: nothing is moved twice, because the
  clipboard is now the copy form.
- Explorer interop, both directions: our Cut → Explorer Paste moves the file; Explorer's
  Copy → our Paste copies it.
- New file: the editor is on screen with a caret, no "Loading file…" frame.
- Delete: the row leaves the tree before the notification, on a folder with 200 entries.
