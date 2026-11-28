# Edit with `EditorState`, save with a snapshot-checked `writeTextFile`

The app exposes two pieces that together make in-place editing safe: `EditorState`
with `readonly: false` (and `on("change")`), and `writeTextFile(path, text, expected)`,
which refuses the write when the file on disk no longer matches `expected`.

We keep the exact text we read in `this.base` and pass it as `expected`. A file
changed by another program — a formatter, a build, the agent in the next pane — is
then refused rather than silently overwritten, and the toast says so.

Three states are deliberately **not** editable, each for a reason that shows in the
code rather than in a comment alone:

- **Over 400 KB** — the read is truncated at 400,000 characters, so `base` is not
  the file's real content and saving would destroy the tail. `base` stays `null`
  and the editor is created read-only.
- **A folder on another machine** — `writeTextFile` is local-only. Remote browsing
  and preview still work.
- **A file with a NUL byte** — reported as binary and never handed to the editor.

**Consequences.** Editing is confined to what the runtime can do safely. There is no
"save anyway" override for the stale case; the header's `↺` reloads and the person
retries. That is intentional: an override would reintroduce the data loss the
snapshot check exists to prevent.

**Considered.** Calling `exec` to write the file would have worked around the
snapshot check and the 400 KB limit, but it puts a path through a shell and gives up
the only concurrency protection available. Not worth it.
