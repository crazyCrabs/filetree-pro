# 0055 — What `file-explorer` has that this mod can take, probed first

`file-explorer` (stefanoginella, 1677 lines in 9 files) is the other half of the pair this mod
forked: a pure file tree, with `file-editor` beside it. Spec 0054 closed the editor gap. This
is the tree gap.

**Everything here was probed in the running app before it was written down.** Three APIs the
upstream relies on were in doubt; all three exist. What differs is whether they can be used
*from this mod's list*, which is a different question and the one that shapes the work.

## The probe, and what it settled

| API | In `gpui-kit.d.ts` | Probed in the running panel | Verdict |
|---|---|---|---|
| `drag_paths(paths, { on })` | line 818 | wrapped a row inside `v_virtual_list`'s renderer — no throw, logged `drag_paths ok for a.svg` | **usable, in the list** |
| `pickFiles({ prompt, multiple })` | line 22410 | called it: the Windows "Open" dialog appeared with the button reading `Add`; Esc answered `null` | **usable** |
| `on_drop(handler)` | line 820 | registered on the tree's container — renders, no throw. Not driven with a real OLE drop | **likely usable, unproven — 0058** |

No installed mod uses any of them: `grep -rn 'drag_paths\|on_drop\|pickFiles' --include=*.js
mods/` is empty. `frame/feedback/main.js` is the one live `on_drop` in the app (it takes dropped
screenshots), which is why the third verdict is "likely" rather than "unknown" — and why that
one item is in 0058 rather than here.

**The list is the constraint, not the API.** `v_virtual_list`'s renderer may register no
handlers and hold no state (its own doc says so, and 0052 measured it four times). Upstream can
put `on_mouse_down`/`on_mouse_move`/`on_mouse_up` on every row because its tree is
`.children(list)` — every row built every frame, nothing virtualised. `drag_paths` is not a
handler, so it survives inside the renderer. A drag that *follows the pointer* does not.

That splits the work in two: things the current list can do, and one thing it cannot.

---

## 1. A file can be dragged to a terminal

`drag_paths` on a row makes it a native drag source. Dropping it on a terminal pastes the
path — Herdr's own behaviour, not something this mod implements.

```js
// in the row builder, for a file (a folder too: a terminal takes its path as well)
.drag_paths([join(this.root, rel)], { on: this.on ?? null })
```

`on: null` is this computer; a remote folder passes its machine name, and the payload keeps it.

**Measured: the row still clicks.** `drag_paths` adds a drag source; it does not swallow the
press. The row's existing `on_item_click` is untouched — that is why this is one line rather
than a gesture rewrite.

**Cost: one line per row.** This is the cheapest item in this spec and the one with the
clearest payoff: "get this file's path into that terminal" is a thing people do all day.

**What it does not do:** it does not move anything, and it does not need to. Upstream's tree
drag *moves* because it also implements the drop half; ours would only be a source.

## 2. `Add Files…` copies files in from the system picker

`pickFiles` opens the system dialog and answers absolute paths, or `null` when cancelled.
Measured: the dialog appeared, the button said `Add`, Esc answered `null`.

The flow, in the panel (a dialog that closed could not wait for a picker):

```js
const got = await pickFiles({ prompt: "Add", multiple: true });
if (!got?.length) return;                    // cancelled, say nothing
for (const source of got) copy into the folder the menu named, refusing a name already taken
```

**Local only.** A remote folder gets a notice instead: `pickFiles` answers paths on *this*
machine, and copying them to another one is a different feature. Upstream refuses it the same
way (`canShare`).

**The destination** is the folder that was right-clicked, or the one holding the file that was —
the same rule the menu's New File already uses (`m.dir ? m.rel : dirOf(m.rel)`).

**Where it goes in the menu:** next to Paste, because it is the same act with a different
source. Paste reads the clipboard, Add reads a dialog.

**Reuse, not a second copier.** `copyPaths(entries, on)` already copies a batch in one
PowerShell process and reports per path (spec 0039). The only new work is turning picked
absolute paths into `{ abs, dest }` entries with a free name — `freeName` already exists.

## 3. `Ctrl+Z` takes back the last move, rename or delete

This is the one item that is **not** a port — upstream does it on macOS with `trash -v` and
`osascript`; the Windows path had to be found from scratch.

**Measured on this machine:**

- `Shell.Application.NameSpace(10)` lists the Recycle Bin.
- `GetDetailsOf(item, 1)` is the **original folder**; `item.Name` is the **original name**.
- `item.Path` is the real location inside the bin (`C:\$Recycle.Bin\<SID>\$RWHMEGE.txt`).
- `item.Verbs().Item(0).DoIt()` **restores it** — the file came back.
- The verb's *name* is localised (`还原(&E)`), so it must be reached **by index 0**, never by
  name.
- **A restore onto an existing name fails silently**: the file stayed in the bin, the existing
  file was untouched, and nothing reported an error. This is the trap.

**What is kept:** one request, for `UNDO_FOR = 5 minutes`, in the same folder. A `move` reverses
to a `move` back; a `trash` reverses to a `restore` from the path the bin gave. After a second
change the first is no longer the last, and nothing can be taken back — upstream's rule, and the
right one: an undo stack of file moves is a different feature.

**The delete half needs a new piece.** `removePaths` sends every entry to the Recycle Bin in one
PowerShell process and reports only `OK`/`FAIL` per path. To undo it we need the bin path back,
so the script must also answer where each entry went. It cannot know from
`DeleteFile(..., SendToRecycleBin)` alone; it has to look the entry up in the bin afterwards by
original folder and name — which is exactly what the probe did.

**The conflict must be handled, not discovered.** Before restoring, check whether the original
name is taken; if it is, say so and leave the entry in the bin. The silent failure measured
above would otherwise read as "undo did nothing".

**The chord:** `ctrl-z`. `keys.json`'s `global` section already binds `cmd-z` to
`file-explorer.undo` on macOS; on Windows `ctrl-z` must be **checked before adding it** — the
app may bind it, and a chord the app owns never reaches a mod. If it is taken, this item waits
for a free chord rather than taking one.

**Remote folders are out.** There is no Recycle Bin to restore from, and `removePath` already
deletes for good there (ADR 0005). The undo entry is cleared when the folder shown changes.

## 4. The Files menu answers the keyboard

The tab menu already does this (`spec 0042`: ↑/↓ skip a dim row, Enter runs, Esc closes). The
Files menu does not, and it is the longer menu of the two — up to 14 items.

The same three keys, the same "skip what cannot act" rule, and a highlighted row. No new
mechanism: `tabMenuAt` is the shape to copy.

**Why it is here and not in a polish spec:** a menu with 14 rows that only a mouse can reach is
the kind of thing a keyboard-first person hits once and then avoids the menu entirely.

## 5. `--ignored=matching` — **closed: the premise was wrong**

The plan was one argument, `--ignored=traditional` → `--ignored=matching`, on the theory that
traditional lists every ignored file under an ignored folder while matching lists the folder
once.

**Measured, and the theory does not hold for this mod's arguments.** The claim is about
`--untracked-files=all`; this mod passes `--untracked-files=normal`, and at `normal` the two
modes differ in the *opposite* direction:

| Repository | Mode | `-u normal` output |
|---|---|---|
| `onlylogs/` holds only `*.log`, nothing tracked | traditional | `!! onlylogs/` |
| same | matching | `!! onlylogs/a.log`, `!! onlylogs/b.log` |
| `node_modules/` ignored wholesale | traditional | `!! node_modules/` |
| same | matching | `!! node_modules/` |

So at `normal` traditional already folds a directory whose whole contents are ignored, and
matching **expands** it — the opposite of what the argument was supposed to buy. The two modes
only differ at `-uall`, where traditional lists all 204 files inside `node_modules` and matching
answers one line.

**Therefore the change is not made.** Switching would either do nothing (a directory ignored by
name, where both modes fold) or make the tree carry more paths, not fewer. It is recorded here
rather than silently dropped, because "we should pass `--ignored=matching`" is the kind of thing
a future reader would otherwise re-propose.

**What would change the answer:** passing `--untracked-files=all`, which this mod deliberately
does not — `normal` is what keeps a folder with thousands of untracked files from filling the
tree. With `-uall` the argument would matter, and matching would be the right one. That is a
different decision, about how much the tree shows, and it is not this spec's.

**The folder marker is not needed either, for now.** `isIgnored` already answers true for a
directory: `parseStatus` strips the trailing slash, and the walk-up in `isIgnored` finds it, so
a folded `!! build/` dims `build` and everything under it today. The `⊘` glyph is drawn for the
folder row as well — the condition does not exclude `e.dir`. Verified against the parsed set
rather than assumed.

---

## What this deliberately does not do

### Dragging a file onto a folder to move it

The API is there — `drag_paths` was measured working inside the renderer — but **the drop half
cannot live in this list**. Upstream's `aim`/`follow`/`ended`/`release` need, per row, three
pointer handlers and a notify on every frame; `v_virtual_list`'s renderer refuses all of it.

Three ways out, all rejected for now:

- **Build every row** (`.children(list)`, what upstream does). Loses virtualisation: 2000
  entries per folder × 40 levels of depth is a frame that draws thousands of rows.
- **Switch to `list()`** (GPUI's own lazy list). Its doc says the renderer rules are unchanged —
  no handlers, no retained state — so this buys nothing.
- **Keep the drag state in `globalThis` and drive it from the list's own `on_item_click`.**
  A click is a release, not a press; the "did the pointer move" question has no answer from
  there. This is fighting the framework, and it would be fragile in exactly the way 0052's four
  layout failures were.

**So: drag out (item 1) yes, drag within no.** That asymmetry is worth stating in the README,
because "the tree does not drag files around" will read as an oversight otherwise.

### `Find in Folder…` and the search lens

Upstream hands a path to `project-search` through shared state and runs its `open` command. This
mod's own filter searches *file names across unopened folders* — a different question from
"find in files", and one that already works. Bridging them means depending on a mod that may
not be installed, for a feature this panel does not otherwise need. A spec of its own, if asked.

### External apps

Upstream's `external-apps.js` (188 lines) probes for VS Code, Obsidian and TextEdit, caches the
answers for 30 s, and puts each in the menu. This mod has "Open in default app" and "Show in
folder".

**Worth doing, but not here.** The file format (`external-apps.json`), the per-launcher probes,
and the Windows equivalents (`Get-Command`, registry lookups for protocol handlers) are a spec
each. Listing it here only so the next reader knows it was seen and deferred, not missed.

### Nested git repositories

Upstream tracks a submodule's own status (`gitRoot(..., atRoot=true)` per expanded folder) and
dims an ignored nested checkout while keeping its badge bright. This mod reads one repository,
the outermost. Real, useful, and larger than everything else in this spec together.

### The sheet's borderless header

Upstream walks the layout tree to learn whether it is inside `sheet` and draws itself bare
(32 px, no border) there. This mod has no such notion. Cosmetic, and it needs a walk of
`layout()` on every render to answer a question that changes once.

---

## Verified by

**What was measured, and what is still owed.** The distinction matters: three of the five
items were driven in the running panel and are done; the rest are built and unit-tested but
have not had a real gesture land on them, because the harness here cannot inject a keystroke
into this panel (`Ctrl+B` fails on the 0053 baseline too — see RECIPE).

Done and seen on a screenshot:

- **The Files menu's keyboard.** Right-click a row, press `↓`: the highlight moves from
  `New file here` to `New folder here`, then to `Preview`; `Esc` closes the menu. Measured
  twice, on the same panel.
- **`Add files…` is in the menu**, directly under `Paste`, and pressing it opens the system
  picker — the Windows "Open" dialog, its button reading `Add`, exactly as the probe said.
  The picker was then **not** driven to completion: the harness cannot type into or click a
  native dialog (every injected event was swallowed, and the dialog had to be closed by
  restarting the app). So "two files land in the right folder" is owed.
- **`Ctrl+Z` was checked before it was bound**: `keys.json`'s `global` section binds
  `ctrl-shift-z` to `pane.zoom` and nothing else with `z`. `ctrl-z` is free.

Owed — built, unit-tested, not yet driven:

- dragging a row onto a terminal;
- `Ctrl+Z` after a rename, a move and a delete, and the taken-name refusal;
- a drop from Explorer onto the tree (this is 0058's open question, not this spec's).

Unit tests cover the parts a gesture cannot reach:

- `scripts/test-menu.cjs` (19): the rows the menu offers for a local file, a folder, a remote
  file and a multi-selection; that no row is dim and no id repeats; that the popup's height
  is computed from the same list; and the four `join` shapes a drag path goes through.
- `scripts/test-undo.cjs` (19): the one-slot rule, the five-minute bound at its boundary, a
  request from another folder being refused, a remote delete being refused rather than faked,
  the slot being spent before the work starts, and the `now`/`was` shape an undo reads.

The rest of the record:

- All eight suites pass: `test-edit` 145, `test-tabs` 126, `test-marks` 61, `test-paste` 27,
  `test-watch` 26, `test-indent` 21, `test-menu` 19, `test-undo` 19 — 444 in all.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.

**A correction to the plan, recorded so it is not re-proposed:** item 5's premise was wrong.
See section 5 — at the `--untracked-files=normal` this mod passes, traditional already folds
an ignored directory and matching *expands* it. The change was not made.

## Order

1. **Drag to a terminal** — one line, measured, immediate. **Done.**
2. **The menu's keyboard** — copy an existing shape. **Done**, and it pulled the rows into
   `menuRows` so the popup's height, the keyboard and the drawing read one list instead of
   three counts (a remote file was already one row short of the formula).
3. **`Add Files…`** — the copier exists; the picker is measured. **Done.**
4. **Undo** — the largest, and the only one with a measured trap. Its chord is checked first.
   **Done**: `ctrl-z` was free, the bin path is answered per entry, and a taken name is refused
   with a message rather than failing silently.
5. **`--ignored=matching`** — **closed, not built**: measured, the premise is wrong for the
   arguments this mod passes (section 5).

`on_drop` is **not** in this list: its existence in this panel is unverified, so it lives in
0058 on its own, to be tried before it is built around. It has been wired up on the tree's
container (it costs nothing and the handler is the same copier), but a real Explorer drop still
has to be driven before it can be called working.
