# 0019 — The branch name in the Changes view

Found while building the preview screenshot: the Changes view's summary row shows the
branch icon and `…` where the branch name should be, on every repository.

## The cause

The Changes view reads its own copy of the working tree. Two functions do it:

| | command | parses the branch? |
|---|---|---|
| `readGit()` (the Files view) | `status --porcelain=v1 -z -b …` | yes |
| `readChanges()` (the Changes view) | `status --porcelain=v1 -z …` | **no** |

`parseStatus()` fills `git.branch` from a `## branch` record, and that record only exists
when `git status` is given `-b`. `readChanges()` omits `-b`, so its `emptyGit()` keeps
`branch: null`, and `summary()` falls back to the placeholder it uses while a read is
still in flight:

```js
.child(div()….child(b?.head ?? "…"))
```

The placeholder is right for a read that has not finished. It was wrong as a permanent
state, and nothing distinguished the two — the `…` looked like the panel was still
loading, forever.

Measured: `this.git.branch` was `null` while `this.git.top` and `prefix` were correct, and
`git status -b` on the same folder returned `## main\0…` as expected.

## What changes

`readChanges()` asks for `-b` as well, so both reads produce the same shape. One flag.

## What this does not do

- **The two reads are not merged.** They issue the same `git status` with slightly
  different flags (`--untracked-files=all` here, `normal` there) because they answer
  different questions. Merging them is a larger change and not needed to fix this.
- **No new placeholder text.** `…` stays as the "not read yet" state; the difference is
  that it now stops being shown once the read lands.

## Verified by

- `node --check mods/filetree-pro/main.js` passes.
- `herdr-app check mods/filetree-pro` passes.
- Open the Changes view in a repository on a branch: the summary reads the branch name
  (`main`), not `…`. Measured `this.git.branch` as `{"head":"main","upstream":"","ahead":0,"behind":0}`.
- The Files view still reads its branch as before.
