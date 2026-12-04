# 0058 — The two ends this panel still leaves unattached

Two small things that belong to no larger piece of work: files dropped from Explorer, and a
path handed to a search panel. Both are about *where a file comes from* and *where a question
goes*, which is why neither fits 0055's list work or 0057's feature work.

## 1. `on_drop` — files from Explorer

### What it is

`on_drop(handler)` receives `{ paths }` — absolute paths of files dragged in from outside the
app. Registered on the tree's container:

```js
.on_drop((e, cx) => this.bringIn(e.paths, into, cx))
```

where `bringIn` is the same copier `Add Files…` uses (0055 item 2): pick a free name, copy in
one batch, report what failed.

### What is known and what is not

**Known:** registration does not throw. It was put on the tree's container in the running panel
and the tree drew normally. `frame/feedback/main.js` is a live use of the same API — it takes
dropped screenshots — so the host does deliver the event.

**Not known, and not resolved: that it fires for an OLE drop from Explorer.** An attempt was
made and it could not settle the question. Recorded so the next person does not repeat it:

- Herdr and Explorer were placed side by side, `dropped.txt` visible in Explorer at a known
  screen position.
- A drag was synthesised with `SetCursorPos` in 40 steps plus `mouse_event` press/release — the
  shape that works for clicking. **No drag ghost appeared** during the drag, so the source
  never began an OLE drag at all; Explorer ignores synthetic pointer movement for this
  gesture. A real OLE drag needs `IDropTarget`/`DoDragDrop` participation that cannot be
  faked from here.
- A probe `on_drop` was installed in the installed copy (writing to `shared.json`) and no drop
  arrived — which proves nothing, because the drag never started.

**So the item stays unverified, and it is now the only thing standing between "built" and
"working".** The handler is wired up because it costs nothing and it is the same copier
`Add files…` uses; if it turns out the host does not deliver a drop here, the fix is to
delete those three lines and correct the README, not to work around it.

**How to settle it in five seconds:** drag any file from Explorer onto the tree with a real
mouse. If the file appears in the folder shown, it works. If nothing happens, this item is
closed as "the host does not deliver it here".

### Why it is its own spec rather than a line in 0055

Because of that uncertainty. If it fires, it is three lines and a screenshot. If it does not,
there is nothing to do and the README should not promise it. Putting it beside work that is
certain would make the certain work look uncertain.

### The trap upstream documents

A drop from Explorer arrives as a **release**, and an element's own `on_drop` runs *before* its
`on_mouse_up` — upstream relies on that ordering and stops the release there. Our rows do not
register releases at all (`on_item_click` is the list's own), so the ordering cannot bite us.
It is written down because the handler's placement — container, not row — is the consequence.

### One thing it must not do

**It must not also move.** A drop that lands on a row and a drop that lands on the container are
the same gesture to the person; if one copies in and the other moved something, the same drag
would do two things depending on where it stopped. This handler only ever copies *in* from
outside; internal moves are Cut → Paste (spec 0056 explains why they cannot be drags).

## 2. `project-search` — handing a path to a search panel

### What upstream does

A lens in the header and `Find in Folder…` in a folder's menu. Both write
`{ folder, on, at }` into `project-search`'s shared state and then `run("project-search.open")`.
The search panel reads it and searches that folder.

### Why this mod has not done it

Its own filter searches **file names across folders that are not open** — a different question
from "find in files". That filter works, needs no other mod, and is what a person reaching for
the box at the top of this panel means.

Bridging to `project-search` means depending on a mod that may not be installed, for a question
this panel does not otherwise ask. That is a real trade, not an oversight.

### What it would take

- Check the mod is installed before offering the row (`readTextFile` on its `mod.json`, the way
  upstream's menu does for `git-diff`).
- Write the shared key and `run` its command.
- **Decide what "Find in Folder…" means when the folder is remote.** `project-search` runs on
  the machine it is pointed at; a remote folder may or may not be reachable from there. Upstream
  passes `on` through and lets the other panel refuse; this panel should say so before the click,
  not after.

### The question that has to be answered first

**Does this panel want a second search, or a link to the one that exists?** If the answer is a
link, the filter box's behaviour has to be explained somewhere, because two search affordances
in one panel that do different things is exactly the confusion this mod has avoided so far.

Until that is answered, this stays unbuilt. It is written down so the absence is a decision.

## What this deliberately does not do

- **No drop *target* on rows.** A row that highlighted while a file hovered over it would be
  promising a move it cannot perform (0056). The container's highlight is enough to say "this
  panel will take it".
- **No `project-search` dependency in the panel's own search.** The filter box keeps searching
  names. If the link is ever built, it is a second entry point, not a replacement.
- **No "search this folder in project-search" as a key binding.** It needs a chord nobody asked
  for, and the menu is where a folder-scoped action belongs.

## Verified by

For `on_drop`:

**Built, wired, and still owed a real drop.** The handler is on the tree's container and the
copy path is the one `Add files…` already uses. What is *not* verified is that a drop arrives
at all — see "What is known and what is not": a synthesised drag from Explorer never began an
OLE drag (no drag ghost), so the probe proved nothing either way.

The checklist, unchanged, for the person with a mouse:

- drag one file from Explorer onto the tree: it is copied into the folder shown, and the tree
  shows it within a second;
- drag two: both arrive, and a name already taken gets a free one rather than an overwrite;
- drop on a remote folder: refused with a notice, and nothing is copied.

If the first of those does nothing, this item is closed as "the host does not deliver it here"
and the README is corrected rather than the code worked around.

For `project-search`:

Nothing yet — the question above is unanswered.
