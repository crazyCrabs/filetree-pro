# 0037 — Faster, quiet copy and paste

Reported: copying and pasting in the Files tree feels slow, and the completion pop-ups are
not wanted.

## What changes

### Successful clipboard actions are quiet

Do not show a success notification after any of these clipboard actions:

- Copy or Cut files from the selection, by keyboard or the context menu.
- Paste files into the tree.
- Copy a relative or absolute path to the text clipboard.

Keep warnings and errors for unsupported remote folders, clipboard failures, unreadable
target folders, and partial paste failures. They explain an action that did not complete;
silencing them would make a failed operation look successful.

### A multi-item paste avoids repeated work

Today, Paste reads the system file clipboard and lists the destination once, but asks
`dirOfRel()` to list a source parent separately for every item and then awaits each file
operation in sequence. A batch should instead:

1. Read the clipboard once and list the destination once, as it does now.
2. Resolve whether each source is a file or folder using one listing per distinct source
   parent, reusing that result for other items from the same parent.
3. Reserve collision-free destination names in clipboard order before starting operations.
   Duplicate basenames in one selection must still receive distinct names, and collision
   checks follow the destination filesystem's case rules.
4. Run independent file operations with bounded concurrency. Source paths that overlap by
   ancestry must not race one another during a Cut; retain safe ordering for those paths.
5. Collect each result, refresh the tree after partial or complete success, and keep the
   existing behavior of consuming a Cut by rewriting the clipboard as Copy after the move.

The single-item path must remain correct. The existing system clipboard formats, local-only
scope, same-folder Cut no-op, and collision naming (`name (2).ext`) do not change. Windows
still needs the existing host-supported file-list clipboard route; this change does not add a
native helper or dependency.

## What stays the same

- Cut/Copy continue to place a file list on the system clipboard and paths on the text
  clipboard. Explorer interop continues to work.
- Paste remains limited to paths inside the folder shown by the panel.
- File and folder copies keep their current platform-specific implementations.
- Errors remain visible; successful actions no longer produce toast pop-ups.
- Rename, deletion, new-file behavior, and Git operations are untouched.

## Verification

- `node --check mods/filetree-pro/main.js` and `herdr-app check mods/filetree-pro` pass.
- Exercise a single file and a batch containing files and collapsed folders; verify the
  destination names, contents, and tree refresh.
- Exercise duplicate basenames, case-only collisions on Windows, paths with spaces and CJK
  characters, same-folder Cut, and a partial failure. Independent items should complete
  without waiting serially; overlapping Cut sources must not race or lose data.
- Verify successful file Copy/Cut/Paste and path-copy actions show no toast, while a failed
  clipboard operation or partial paste still explains the failure.
- Verify the clipboard remains usable by Explorer and by pasting path text into an editor.
- Compare single-item and multi-item elapsed times against the current implementation on the
  same local test folder; record measured results rather than estimated numbers.
- Update the user-facing README if its clipboard behavior description needs to mention the
  silent success behavior.

## Deliberately not included

- No change to the clipboard format or support for copying paths outside the shown folder.
- No promise that a single Windows file-list clipboard operation can avoid the host's process
  startup cost.
- No notification preference or new configuration key.
- Installation is not automatic. Updating the app-home copy requires an explicit request;
  the installer preserves host-generated files.
