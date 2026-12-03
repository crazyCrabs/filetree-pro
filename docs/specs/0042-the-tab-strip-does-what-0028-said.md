# 0042 — The tab strip does what spec 0028 said it does

Spec 0028 described a strip with pinning, a temporary tab, a right-click menu and four bulk
closes. The strip that shipped has none of them. Checked against `main.js` at `0af2f16`:

| 0028 promised | In the code |
|---|---|
| Pin / Unpin, pinned tabs first, survive Close All | `pinned` is **read** in four places and **never set to true**. No entry point. |
| A temporary tab a single click reuses | `temporary` is **never set to true**. No entry point. |
| Right-click: Close, Pin, Close Others, Close to the Right, Close All | The tab handles `on_mouse_down("left")` and nothing else. |
| Shortest distinguishing parent for same-named files | `mid()` truncates to 18 characters in the middle. No parent. |

So the README claims "tabs, with pinning" and there is no pin. That is the real defect: a
document that promises what the code does not do.

Three more things the strip gets wrong, found by reading it rather than by using it:

- **`ft-tabs` is `overflow_hidden` with no scroll.** Tabs are `flex_none` and up to 150px
  wide, so a 320px panel shows about four; the fifth is clipped with no way to reach it.
  `file-editor` uses `overflow_x_scroll` (fe main.js:1173).
- **The `×` is drawn only on the active tab** (`.when(on, …)`). A background tab has no
  mouse route to close it at all — the only way is to activate it first.
- **`activate()` clears `temporary`.** So even if a temporary tab existed, clicking it would
  make it permanent — the opposite of what 0028 says ("double-click, editing or pinning
  makes it permanent").

## What changes

### 1. A temporary tab, from a single click

**A single click does not open a file today.** In `press()` (main.js:3187) the file branch is
`else if (double && !toggle && !range) this.openFile(rel, cx)` — one click only moves the
cursor and clears the marks. So "a single click opens a temporary tab" is new behaviour, not
a flag on existing behaviour, and it changes what one click on a file row does.

That is the intended change, and it is `file-editor`'s: one click looks at a file, a second
click (or `Enter`) keeps it. It also makes the tree usable as a preview list, which is what a
320px side panel is for.

`show()` takes a `temporary` flag. `press()` passes it when the click is a **single** click
on a file row; `openFile()` (double-click, `Enter`, `p`) does not.

The rule stays 0028's: at most one temporary tab, opening another file by single click
replaces it, and it becomes permanent when it is edited, pinned, or double-clicked. Two
changes to make that true:

- `activate()` **stops** clearing `temporary`. Switching to a tab is not working in it.
- A double-click on the tab title clears it, which is what `file-editor` does.

Italic type marks a temporary tab, as in `file-editor` — the same signal VS Code uses for a
preview tab. `text_size(11.5)` and the existing truncation stay.

### 2. Pin, and the four bulk closes

`pinned` gets a real entry point: the tab's right-click menu. Toggling it re-orders the strip
so pinned tabs sit at the left, preserving relative order inside each group.

The four closes act on **the tab that was right-clicked**, not on the active one. That
matters: right-clicking a background tab and choosing "Close Others" must keep that tab,
not the one showing.

| Action | Closes | Skips |
|---|---|---|
| `Close` | that tab | nothing — an explicit close works on a pinned tab |
| `Close Others` | every other tab | pinned |
| `Close to the Right` | every tab after it | pinned |
| `Close All` | every tab | pinned |

**Dirty tabs are asked about one at a time, and `Cancel` stops the run.** Clean ones close
first, in strip order, then the dirty ones are asked one at a time. This is 0028's stated
ordering and `file-editor`'s, and it is the one that does not lose work to a mis-click.

### 3. The right-click menu

A popup of this mod, the same shape as the Files menu: `openOverlay({ kind: "popup" })`,
which already opens at the pointer, so no coordinates are computed.

Items: `Close`, `Pin` / `Unpin`, `Close Others`, `Close to the Right`, `Close All`. An item
whose action would close nothing (Close Others with one tab open, Close to the Right on the
last tab) is drawn dim and does nothing — the same rule the Files menu's multi-target items
already follow.

The press goes back through `shared()` as `{ editor, tab, action, n }`, because a popup is a
second copy of this mod and cannot touch the panel's state. This is exactly how the Files
menu and the git menu already work.

### 4. Shortest distinguishing parent

Two tabs whose base names collide each get the shortest parent that tells them apart —
`src/comp…ts` vs `lib/comp…ts` — instead of both truncating to the same `comp…ents.ts`.
`file-editor` does this in `edit.tabLabels()` (fe edit.js:404); the algorithm is taken and
rewritten as a pure function so it can be tested under `node`:

- Group by base name. A group of one keeps its bare name.
- For a colliding group, walk each path's parents outward and take the first suffix that is
  unique within the group.
- Two documents with the *same* path on different machines also get the machine's name.

Truncation to 18 characters still applies afterwards, so a long distinguishing parent is
still cut in the middle.

### 5. The strip scrolls, and every tab closes

- `ft-tabs` becomes `overflow_x_scroll`, with a `ScrollHandle` created in `init` and
  `track_scroll`. The arrows stay: they are the keyboard-free way to step, and they now also
  bring the new active tab into view with `scroll_to_item`.
- The `×` is drawn on **every** tab, not only the active one. It stays 14px wide, so a tab
  does not grow; on a background tab it appears at `t.dim` and brightens on hover, which is
  what the active one already does.

## What stays

- **`this.docs` in strip order, `this.active` the id shown.** No second array, no re-sorting
  on every render.
- **`Ctrl+W` closes the active tab**, through the same guard. It is not the right-clicked one
  — a key has no pointer.
- **The strip is drawn for one tab too**, with its `×` (spec 0033). 0031 made `Esc` mean
  "put the keyboard on the tree", so the `×` is the only visible way to close.
- **The 20-document cap**, and "least recently used unpinned is evicted".
- **No keyboard shortcut for stepping.** `Ctrl+Tab` and friends are bound globally; that
  constraint has not changed.
- **`shared(NAME.preview)` still opens a file as a temporary tab.**

## The one change a person will notice immediately

**A single click on a file row starts opening that file.** Today it only moves the cursor,
and `Enter` or a double-click opens. After this spec, one click opens it as a temporary tab
and a second click keeps it.

This is `file-editor`'s behaviour and it is what makes a narrow tree usable as a preview
list. But it is also the kind of change that feels like a bug to someone who used the old
muscle memory — a single click on a folder toggles it, and a single click on a file would
now load it. Two things keep it honest:

- **A click that is part of a multi-select does not open anything.** `Ctrl`-click and
  `Shift`-click are selection gestures; only a plain single click opens. That is checked
  before the open, and it is why `press()`'s existing `!toggle && !range` guard stays.
- **`Space` and the arrow keys still only move.** Nothing opens from the keyboard but
  `Enter` / `p`.

If this turns out to be wrong in use, the fallback is one line: pass `temporary` only from a
double-click, and the strip keeps every other gain. That is recorded here so the decision can
be reversed without re-deriving it.

## Traps to watch for

- **`activate()` clearing `temporary` is load-bearing today.** Removing it is the fix, but
  check that nothing else relies on the tab becoming permanent on switch. `show()` reuses
  the temporary tab only when `!this.docs.some((d) => d.dirty)`, which is a second condition
  worth reading before touching.
- **`closeDoc()` must not be called on a pinned tab by a bulk action.** The skip is at the
  target-list level, not inside `closeDoc`, so a single explicit close still works.
- **The close run is a state machine, not a loop.** A dialog is answered through
  `shared(NAME.answer)` on a later frame, so "close the next one" has to be re-entered from
  `takeAnswer`. A `for` loop over the targets would ask about all of them at once.
- **`pinned` and the folder's `pinned` are two different fields.** `this.pinned` (main.js:1409)
  is the tree's pinned folder; `doc.pinned` is the tab. The names collide; do not merge them.
- **`mid()` is a local arrow inside `tabStrip()`, not a shared helper.** Checked: its only
  call site is the tab title (main.js:4796). So the parent logic can go straight into the
  label function without worrying about the diff or the git rows.

## Verified by

- `scripts/test-tabs.cjs` — **94 assertions, all passing**, 45 of them new. The new ones call
  the real functions with the host stubbed:
  - `closeTargets`: `close` returns the target alone, including a pinned one; `close-others`
    excludes the target and every pinned tab; `close-right` returns only what follows;
    `close-all` skips pinned; strip order is kept; an unknown action and a missing target
    both return nothing.
  - `pinOrder`: a pinned tab moves to the left, unpinning puts it back by open order, two
    pinned tabs keep their relative order, and the input array is not mutated.
  - `tabLabels`: a lone file keeps its bare name; two different names are untouched; two
    `index.ts` get their parents; three levels pick the shortest unique suffix; only the
    colliding group is touched; the same path on two machines gets the machine's name.
  - The close run: every tab clean closes in one pass with no dialog; clean tabs go before
    the question; `discard` advances to the next; `cancel` closes nothing and ends the run;
    `save` saves the asked tab and then advances; a dirty **background** tab is asked about
    rather than dropped. The dialog's props are checked to carry the tab id and the count.
  - `activate` no longer clears `temporary`, in either direction.
- **On screenshots of the real panel** (320px):
  - Three single clicks left **one** italic tab (`file3.ts`), not three — the preview tab was
    reused each time.
  - Pinning the second tab moved it to the left with `⚲`, and every tab had its own `×`.
  - `src/index.ts` and `lib/index.ts` showed their parents instead of two identical names.
  - `Close All` with one pinned tab left only that tab; `Close Others` from a background tab
    left that tab (and the pinned one).
  - The tab menu drew Close / Unpin / Close Others / Close to the Right / Close All.
  - With eight tabs open the strip scrolled and the active one was brought into view:
    measured `tabX` content 718.67 px against a 344 px viewport, offset moved off zero.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST` left; `herdr-app status` reports `errors: []`.

## Two things found by building it, not by reading the spec

- **The arrows scrolled away with the tabs.** Putting `overflow_x_scroll` on the row that
  also held `‹` `›` meant the one control that could reach a clipped tab was itself clipped.
  The strip is now two rows: the tabs scroll inside, the arrows sit outside.
- **A new tab never asked to be brought into view.** Only `activate()` set the reveal, and a
  tab opened from the tree sets `active` directly, so the eighth tab opened off-screen.
  `show()` sets it too now.

## What this deliberately does not do

- **No tab reordering by drag.** Order is open order with pins first, which is predictable;
  drag reordering is a second interaction to maintain for little gain in a 320px panel.
  (This is 0028's own decision, unchanged.)
- **No per-file pinning across restarts.** A pin survives `Close All`, not a restart: the
  documents live on `globalThis` and are gone with the process. Persisting the strip means
  persisting paths *and* their order, which is spec 0043's neighbourhood (what the disk
  says) and not this one.
- **No "Reveal in tree" from the tab menu.** That needs the tree to highlight the open file,
  which is a separate change to `row()`.
- **No change to how the tree row looks.** Highlighting the open file in the tree is worth
  doing and is not this spec; keeping it out keeps this diff about the strip.
- **No mouse back/forward buttons.** `file-editor` binds them to step the strip
  (fe main.js:1579). They would step this strip too, but the panel is a file tree first and
  a browser-style back would be a surprise in a list that already has `←` / `Esc`.
