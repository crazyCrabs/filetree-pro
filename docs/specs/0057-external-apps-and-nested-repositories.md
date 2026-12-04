# 0057 — External apps, and nested repositories

Two features `file-explorer` has that this mod does not, each large enough to be its own spec
and each deferred from 0055 for that reason. Written now so the next reader knows both were
seen, sized and put in an order rather than missed.

## 1. External apps

### What upstream does

`external-apps.js` (188 lines) plus `app-config.js` (44) and an optional
`external-apps.json` beside `keys.json`.

A launcher is one of four shapes, and each is **probed before it is offered**:

| Shape | Probe | Example |
|---|---|---|
| `bundle` | `NSWorkspace.URLForApplicationWithBundleIdentifier` via `osascript`, then three fixed `/Applications` paths | VS Code |
| `command` | `Get-Command -CommandType Application` on Windows, `command -v` elsewhere | `code`, `subl` |
| `protocol` | a registry key on Windows, `xdg-mime query default` elsewhere | `obsidian://` |
| `default` | nothing — always available | the OS's own handler |

Probes are cached for 30 s (`probeCache`), so opening the menu does not shell out per row. The
menu then lists whatever answered yes, above the standard actions, each with its own icon. On
macOS it also reads Obsidian's vault list from `obsidian.json` so the menu can say "Open in
Vault X" rather than just "Obsidian".

### Why this mod should have it

"Open in default app" is one option; a person with VS Code and a person with Obsidian want two
different ones, and neither is the OS default. This is the difference between a file tree that
is a viewer and one that is where you start work.

### Why it is not in 0055

Because the Windows half has to be written from nothing. Upstream's probes are macOS-shaped
(`osascript`, `NSWorkspace`, `/Applications`); the Windows equivalents are `Get-Command`,
`HKCU\Software\Classes\<scheme>\shell\open\command`, and `%LOCALAPPDATA%\Programs`. That is a
spec's worth of probing and testing on its own, and none of it can be copied.

### The shape it would take here

- A `config.json` key (`externalApps: [{ label, kind, … }]`), because this mod already owns a
  `config.json` (ADR 0003) and adding a second file beside `keys.json` would split the settings
  in two.
- One probe per launcher, cached, run once when the menu opens — not per render.
- The menu grows a section, above the standard actions, exactly where upstream puts it.
- **Local only**, like every other file action here: a launcher path on another machine is not
  a path this one can run.

### Traps worth writing down before starting

- **A probe is a process.** Four launchers × one probe each is four processes on the frame the
  menu opens, unless the answers are cached. Upstream caches 30 s; this mod's `RECIPE.md` has
  the number for a PowerShell start (~200 ms) and it is not a number to spend per menu.
- **`Get-Command` finds `code` only if it is on `PATH`.** VS Code's installer adds it only when
  the person ticked the box. The registry and `%LOCALAPPDATA%\Programs\Microsoft VS Code\`
  are the fallbacks, and the probe has to try all three or it will claim VS Code is missing on
  machines that have it.
- **A protocol handler is not proof the app is installed.** The registry key can outlive an
  uninstall. Upstream accepts this; so should we, but the tooltip should not promise.

## 2. Nested repositories

### What upstream does

When a folder inside the tree is itself a repository, upstream asks git for it
(`gitRoot(..., atRoot = true)`), keeps its status separately (`nestedGit`, by tree path), and
uses that for the folder's children once it is expanded. A nested checkout that the enclosing
repository *ignores* is drawn with a faded name and icon but a **full-colour git badge**, so it
is visibly a repository rather than visibly ignored.

### Why this mod should have it

`node_modules` is not the only place a repository hides. Vendored packages, worktrees, and the
common "this folder is its own project" layout all mean the tree currently shows one repository
when there are several, and marks the inner one's files by the outer one's rules — which is
wrong, not merely incomplete.

### Why it is not in 0055

It is larger than everything in 0055 combined. It needs:

- a `gitRoot` call per expanded folder that carries a `.git` marker, on the frame it expands;
- a second status map, keyed by tree path, refreshed on the same watch;
- the row renderer to pick which map applies to a row (the nearest ancestor that is a
  repository), which is a walk up the path per row — or a precomputed map;
- the ignored-nested-checkout treatment, which needs the outer repository's ignored set and the
  inner one's root to agree about the same folder.

Each is small; together they touch the scan, the cache, the row and the marker at once.

### The one piece that is cheap, and is in 0055

`--ignored=traditional` → `--ignored=matching` (0055 item 5). It is the same argument upstream
passes, it makes an ignored folder arrive as one entry instead of thousands, and it is a
prerequisite for the nested-repository work rather than a substitute for it: with `traditional`,
an ignored nested checkout is indistinguishable from the ten thousand files inside it.

## Order

Neither is urgent. Between them:

1. **`--ignored=matching`** first, as 0055 item 5 — it is one argument and it unblocks the rest.
2. **External apps** next: self-contained, no change to the tree, and the payoff is visible the
   first time someone opens the menu.
3. **Nested repositories** last: it changes what every row means, so it wants the tree to be
   settled.

## What this deliberately does not do

- **No "Open in…" submenu.** Upstream flattens the launchers into the menu, and a submenu is one
  more hover to reach the thing that was one click. If the list grows past five, revisit.
- **No remote launchers.** A path on another machine is not runnable here, and pretending
  otherwise produces a menu item that always fails.
- **No nested *worktree* handling as a separate case.** A linked worktree is a repository with a
  `.git` file rather than a folder; the `gitRoot` probe already answers for it. Special-casing it
  would be a second code path for the same answer.
- **No per-nested-repository Changes view.** The Changes view is the outermost repository's, and
  making it follow the tree's selection is a different feature with its own questions (which
  repository does "stage all" mean?).

## Verified by

Nothing yet — this spec sizes two features and orders them. When external apps is implemented,
it is done when:

- the menu lists exactly the launchers whose probe succeeded, and none that are absent;
- opening the menu twice within 30 s runs no probe the second time;
- a launcher that is not installed is absent, not present-and-failing;
- picking one opens the file in that app, on a local folder;
- a remote folder's menu does not offer them at all.

When nested repositories is implemented, it is done when:

- a folder that is its own repository shows that repository's marks for its children, not the
  outer one's;
- an ignored nested checkout shows a faded name and icon with a bright badge while folded;
- expanding it shows its tracked files at full brightness and its own ignored files faded;
- the outer repository's marks are unchanged everywhere outside that folder.
