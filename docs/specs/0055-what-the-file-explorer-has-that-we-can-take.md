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

## 5. `--ignored=matching`

One argument: `--ignored=traditional` → `--ignored=matching`. Traditional lists every ignored
file under an ignored folder; matching lists the folder once (`!! node_modules/`), which is what
keeps a large repository's status cheap.

**This changes what the tree draws, so it is not a one-word change.** `gitMarks` currently puts
each ignored path in a `Set`; with matching, a folder arrives with a trailing slash and stands
for its whole subtree. `isIgnored` walks parents and would still work, but the folder itself
must be recognised — and the row's `⊘` marker currently only shows for a file. A folder that is
ignored needs one too, or the change makes the tree say less than it does now.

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

- `scripts/test-edit.cjs` and the other five suites still pass (406 tests before this work).
- The probe itself, written down so it need not be repeated:
  - `drag_paths` inside `v_virtual_list`'s renderer → no throw, row logged;
  - `pickFiles` → the system dialog appeared with `Add`, Esc → `null`;
  - Recycle Bin → `GetDetailsOf(1)` gives the original folder, `Verbs().Item(0).DoIt()`
    restores, and a taken name fails **silently**.
- A real-panel pass, on screenshots:
  - drag a file from the tree onto a terminal: the quoted path appears in the terminal, and the
    file has not moved;
  - `Add Files…` copies two files into the right-clicked folder, and a cancelled dialog says
    nothing;
  - drop a file from Explorer onto the tree: it appears in the folder shown;
  - `Ctrl+Z` after a rename, a move and a delete: each is taken back; after two changes only the
    last is; a delete whose name is taken again refuses with a message and leaves the entry in
    the bin;
  - the Files menu moves with ↑/↓, Enter runs the highlighted row, Esc closes it.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.

## Order

1. **Drag to a terminal** — one line, measured, immediate.
2. **`--ignored=matching`** — one argument plus the folder marker it requires.
3. **The menu's keyboard** — copy an existing shape.
4. **`Add Files…`** — the copier exists; the picker is measured.
5. **Undo** — the largest, and the only one with a measured trap. Its chord is checked first.

`on_drop` is **not** in this list: its existence in this panel is unverified, so it lives in
0058 on its own, to be tried before it is built around.
