# 0060 — Three things the panel does to itself

Three reports from using it, and each one is the panel breaking its own rules rather than a
missing feature:

1. **Discard or Cancel in the unsaved-changes dialog** puts "This view could not be
   re-rendered" on screen. **Save** does not.
2. **An image preview** is drawn larger than the panel and covers the tab strip, so the `×`
   is unreachable. The box is right for one frame, then the picture grows over it.
3. **Deleting beside a bracket** in a Markdown file, near an inline code span or a task box,
   leaves `[[[[[ ]]]]]` behind.

## 1. The dialog's answer runs inside the frame

`takeAnswer` is reached from the `shared()` dispatch at the top of `render()`, and two of its
three answers call `cx.notify()`:

```js
if (ans.answer === "discard") {
  if (d) { this.dropOne(d, true); if (run) this.advanceClose(cx, d); }
  ...
  cx.notify();          // refused: "not allowed during the `render` phase"
}
this.closing = null;
this.warned = true;
cx.notify();            // same, for Cancel
```

**Save never showed it** because `saveTab` answers through `cx.spawn`: the write is an `await`,
so its `notify()` runs in a task where it is legal. That is the whole asymmetry.

Discard has a second problem on the same line: `dropOne` → `closeDoc` → `d.code?.release()`
releases an `EditorState` **the frame is still drawing**. Spec 0049 recorded exactly this for
a bulk close, and the fix there was the same shape.

**The fix is one line at the dispatch**: defer the answer to a task, which is what 0049 did
for `beginClose`.

```js
if (ans.root === this.root) cx.spawn(async (acx) => { this.takeAnswer(ans, acx); });
```

`takeAnswer` keeps its shape. Everything it does — notify, release, open the next dialog,
`show()` for a draft conflict — is legal in a task and illegal in a frame. `cx.spawn` inside
`render` is what 0049 already relies on.

## 2. An image is drawn at its own size, and nothing clips it

The pane is a centred box with the image inside it, constrained by percentages:

```js
.child(image(img.src).max_w_full().max_h_full())
```

Measured on screen: the empty box is right, then the texture arrives and the picture is
**larger than its box** — big enough to cover the tab strip above it, `×` included. So
`max_w_full`/`max_h_full` clamp the element's box but not the drawn texture, and
`overflow_hidden()` on the parent does not clip it either.

`file-editor` never draws an image this way. It measures the viewport, works out a scale, and
sets **explicit pixel sizes**:

```js
const scale = Math.min((viewport.width - 24) / width, (viewport.height - 24) / height);
.child(shown.w(width * scale).h(height * scale))
```

That is a shipped mod on this host doing the only thing that works, so this panel does the
same. Two numbers are needed:

- **The viewport**, from `on_size_change` on the frame element. It runs after layout, so the
  first frame draws the pane without a picture and the second has both numbers.
- **The image's own size.** `stageImage` already runs one PowerShell process per image for
  its byte count; asking the same process for `Width`/`Height` through `System.Drawing` costs
  **34 ms** on top (measured: 105 ms for `Get-Item` alone, 139 ms with the image opened).

`stageImage` answers `{ src, bytes, w, h }`, and `imagePane` draws
`.w(w * scale).h(h * scale)` with `scale = min((vw - 24) / w, (vh - 24) / h, 1)`.

**The cap at 1 is deliberate.** A 16px favicon blown up to 600px is not "fitting the panel",
it is a blurry square; VS Code does not upscale either.

### What the first build got wrong, measured

Three things had to be right together, and the first attempt got two of them wrong. All three
are in the shipped code with the reason next to them:

1. **`self_stretch()` on both the pane and the frame.** `imagePane` is laid out inside
   `textRow`, which is an `h_flex`. A child's `flex_1` there means *width*, so the pane's
   height was its content's natural height — measured on screen, `on_size_change` reported
   `vh = 24.67`, which is the padding and nothing else. `scale` was then 0.0007 and the
   picture drew one pixel wide: the pane looked empty while the footer said `229 KB`.
2. **`min_w(0)` on the pane and the frame.** Without it the picture widened its own row, the
   wider row reported a wider viewport, the wider viewport raised the scale, and the picture
   grew again — a **visible feedback loop**. This is what "the image shakes" was.
3. **A stable `id` on the frame.** Without one `on_size_change` never fires (RECIPE).

With all three, the measured frame is `vw=771 vh=472` and the 1600×1000 picture draws at
`scale 0.448` — 717×448, inside the panel, with the tab strip and its `×` clear of it.

**When the size is unknown** — `System.Drawing` cannot decode WebP or AVIF, and the process
reports `0 0` — the pane falls back to the percentage constraints it uses today. Those
formats are no worse off than now, and every PNG, JPEG, GIF, BMP, ICO and TIFF (what people
actually open) is fixed.

## 3. A deletion is read as a character typed over a selection

`pairTyped` infers "a pair opener was typed over a selection" from the two texts:

```js
const len = before.length - after.length + 1;   // the span the typing replaced
```

That arithmetic cannot tell a **replacement** from a **deletion**. Deleting `n` characters
makes `len = n + 1`, which reads as "one character typed over an `n`-character selection".

Measured, against the shipped function:

```
pairTyped("- [ ] a", "- [ a", 3, true)
  → { range: 2..3, insert: "[[ ]]" }        // text becomes "- [[ ]]a"
```

The character before the deleted `]` is `[`, so `after[at]` is a pair opener and every other
guard passes. Each delete wraps again, which is the reported `[[[[[ ]]]]]`. Inline code
(`` `x` ``) and links (`[a](b)`) fail the same way.

Two changes, and the first is the real one:

**Stop inferring it.** `file-editor` does not guess: its `typed()` runs on `on_key_down` with
`e.key_char`, **before the editor inserts the character** ("it is about to be typed"), and
calls `cx.stop_propagation()` so it never is. This panel's `key()` already receives key events
while the editor has the keyboard — that is how `Ctrl+/` and `Ctrl+B` work — and `KeyEvent`
carries `key_char`. So the wrap happens there:

```js
if (this.file && this.editing) {
  if (!this.findOpen && this.code) {
    const ch = e.key_char;
    if (ch?.length === 1 && !ctrl && !e.modifiers?.alt && !e.modifiers?.platform) {
      const d = this.doc();
      if (this.applyEdit(surroundPair(d.code.value(), d.code.selected_range(), ch, isMarkdown(d.rel)), cx)) {
        cx.stop_propagation();
        return;
      }
    }
  }
  ...
}
```

If the host's ordering is not what `file-editor`'s comment says, `selected_range()` is already
collapsed, `surroundPair` answers `null`, and the keystroke falls through to the editor — the
behaviour of today, minus the corruption. **The failure mode is safe.**

**Make the inference refuse a deletion.** The `change` handler keeps `pairTyped` as a
fallback, because it costs one branch and covers the case where the key never reached the
panel. The guard is sound rather than heuristic: a single keystroke that removed text leaves
`after` equal to `before` with one contiguous span cut out, so

```js
const s = commonPrefix(before, after);
const tail = commonSuffix(before, after, s);
if (before.slice(0, s) + before.slice(before.length - tail) === after) return null;
```

answers "this was a deletion" exactly, and the branch is only reached once `after[at]` is
already known to be a pair opener, so it costs nothing on ordinary typing.

## What this deliberately does not do

- **No new dialog.** The three answers keep their meanings; only *where they run* changes.
- **No image zoom, no pan, no fit/fill toggle.** Fitting is the whole feature.
- **No upscaling.** See above.
- **No second guess at the pair table.** `PAIRS` and `MD_PAIRS` stay as they are; only the
  detection moves.
- **No `pairTyped` removal.** It is the fallback for a key that never arrived, and its tests
  stay — with the deletion cases added.

## Verified by

- `scripts/test-tabs.cjs`: `takeAnswer` with a `cx` whose `notify()` **throws** (the mock at
  the top of that file already does this, for 0049) — Discard, Cancel and Save each complete
  without throwing, and Discard still removes the document.
- `scripts/test-edit.cjs`: the three measured deletions return `null`; a genuine typed-over-
  selection still wraps; `surroundPair` from `key()` produces the same edit the change
  handler used to.
- On the running panel: an image opens fitted, with the tab strip and `×` visible; the
  reported task list can be deleted down to nothing without a bracket appearing.
- `node --check`; `install.ps1` reports `check passed`; both copies byte-identical; no
  `TEMP-TEST`.
