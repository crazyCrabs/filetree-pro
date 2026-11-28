# Take gitview's shape, not its code

The request was to move `gitview`'s features into `filetree-pro`. Reading both, that
turned out to be two different questions: which features, and whose code.

**gitview is two things.** `herdr-app/mods/gitview/` is 4,066 lines of JavaScript —
the panels, the list, the modes, the diff renderer. Underneath it is a Rust binary,
`herdr-gitview`, and every git operation goes through it:

```js
const r = await exec("/usr/bin/env", [...hostEnv(cfg), cfg.bin, "json", ...args]);
```

That binary is the git engine (status, diffs, staging, commits, history, notes) and
also the syntax highlighter (`syntect`). Its manifest says
`platforms = ["macos", "linux"]`, `src/` has no `cfg(windows)` anywhere, and the call
hard-codes `/usr/bin/env`. On this machine the JS would load and then fail on the
first `gv()` call. Porting it means writing a Rust engine for Windows, which is a
different project, not a merge.

So the decision was to keep gitview's **shape** and write the git in plain JavaScript:
`exec("git", …)`, the same way the stock `changes` mod and this mod's own `readGit()`
already work. What carries over:

| gitview | here |
|---|---|
| grouped changes (conflicts / staged / unstaged) | yes — `changeRows()` |
| per-file `+A −D` | yes — `--numstat` |
| flat list | yes (a tree is a second pass; not done) |
| per-file diff, line numbers, tinted sides | yes — `diffRows()` + a virtual list |
| stage / unstage / discard | yes — `git add`, `restore --staged`, `checkout HEAD --` |
| inline commit | yes — one-line box, Enter commits |
| commit history and one commit's files | yes — `git log`, `show` |
| the lane graph | yes — ours; gitview has none, Git Graph is the reference |
| syntax-highlighted diff | **no** — see below |
| `Enter` opens real nvim at the line | **no** — needs the engine and herdr-nvim |
| review notes to an agent | **no** — needs the engine's `notes` op |
| remote spaces | yes for free — `exec(…, { on })` is already how this mod works |

**Why no syntax highlighting.** gitview colours each token because `syntect` gives it
tokens. JavaScript here has no tokenizer, and shipping one would mean a grammar table
per language and a regex pass over every visible line on every frame. The alternative
— colouring the whole line by its file extension — is worse than nothing: it makes
`-` and `+` harder to see, and a diff's job is to show the sides. So the tint carries
the meaning (`+` green, `−` red, hunk headers on `raised`) and the text stays in the
theme's foreground. At 12px that is what people read anyway.

**What this costs.** There is no "vs base" scope and no branch-scope diff, because both
need the engine's merge-base logic. A commit body cannot be written in the box — one
line is a subject, and `git commit -v` exists.

**The lane graph is ours.** gitview has no graph; VS Code's Git Graph is the reference.
The lanes are computed from the log's parents (`buildGraph()`), in `git log`'s order
rather than `--graph`'s topological order — so a merge sits where its date puts it, and
the list stays sortable. Drawing it needed one detour: `paint_path` is rejected inside a
virtual list's renderer, silently, so the graph is boxes and short segments instead of
paths. That is a limitation worth knowing about, not a compromise: ten 1.5 px boxes make
a curve that reads the same at this size.

**Consequences.** The Changes view is a third `VIEWS` entry, not a separate mod, so it
shares the branch summary, the theme, the keys and the folder the panel follows. Its
rows carry a `key` (`section:path`) rather than a bare path, because one path can be
two rows; that is the one place the tree's row shape had to grow, and `keyOf()` keeps
it invisible everywhere else. The panel reads the working tree twice — the tree's cheap
read for colours, this one for the letters — only while the Changes tab is on screen.

**Considered.** Requiring gitview and reading its shared state. Rejected: it needs the
binary, and a mod that silently does nothing without a second install is worse than one
that does less.
