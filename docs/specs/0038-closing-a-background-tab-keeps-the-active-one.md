# 0038 — Closing a background tab must not empty the active document

Reported as a host error while using the panel:

```
This view could not be re-rendered
this editor state has been released and can no longer be rendered
    at new (eval_script:1559:56)
    at render (.../filetree-pro/main.js:4900:37)
```

`render` line 4900 is `Editor.new(this.code)`. The host refused it because the state had
already been released. Reproduced with a probe that gave each view an id and logged every
release:

```
26541 === OPEN README.md
26712 RENDER vid=1 owner=true active=[null,"README.md"] docs=1
30576 === OPEN AGENTS.md
30583 RENDER vid=1 owner=true active=[null,"AGENTS.md"] docs=2
34614 === CLOSE one (background)
34614 RELEASE closeDoc vid=1 owner=true rel=README.md
34618 RENDER vid=1 owner=true active=null docs=1     ← active lost
39656 === CLOSE last
45691 RENDER vid=1 owner=true active=null docs=1     ← still 1 doc, nothing active
```

Two documents were open. Closing the **background** one (README.md, not the active
AGENTS.md) released its editor and then left `active = null` while one document remained.
The panel then had a live document with no active one: `doc()` answered `null`, `this.code`
was `null`, and the tab strip showed a tab nothing could select. The next close had no
active document to work from, so the strip never emptied — `docs=1` for the rest of the run.

## Cause

`closeDoc` writes the draft while the document being closed is the active one, because
`flushDraft` reads `this.file` / `this.code` through the active-document accessors:

```js
const wasActive = this.active === d.id;
if (!wasActive) this.active = d.id;   // borrow the active slot
this.flushDraft();
if (!wasActive) this.active = null;   // ← puts back `null`, not the document that had it
```

`null` is only right when there was nothing active before. Closing a background tab is the
opposite case, and it is the common one: the whole point of a tab strip is closing tabs you
are not looking at.

The released state then reaches `Editor.new` on a later frame — the same object the probe
logged as `RELEASE`, still referenced by a document that `docs` had already spliced out of
the strip but whose id was still `active`. That is the host error.

### A second, quieter bug in the same path

`closePreview` picked the next tab with `pickNext(d)` **after** `closeDoc` had removed `d`:

```js
this.closeDoc(d, discard);
this.active = this.docs.length ? this.pickNext(d) : null;
```

`pickNext` finds the document by id, and it is no longer in the strip, so `findIndex`
answered `-1` and the fallback took `docs[docs.length - 1]` — always the rightmost tab,
never the one next to the tab that closed. It looked deliberate because "the last tab"
is a reasonable answer sometimes; it was the fallback every time.

## What changes

**`closeDoc` saves the previous active id and puts it back.**

```js
const wasActive = this.active === d.id;
const prev = this.active;
if (!wasActive) this.active = d.id;
this.flushDraft();
if (!wasActive) this.active = prev;
```

`prev` is `null` when nothing was active, so the "nothing was open" case still ends with
`null` and `afterClose` still runs. The difference is that a background close no longer
throws away the document the person was reading.

**`closePreview` takes the index before the splice** and picks the tab that took the closed
one's place, falling back to the last one when the closed tab was at the end:

```js
const at = this.docs.findIndex((x) => x.id === d.id);
this.closeDoc(d, discard);
this.active = this.docs.length ? this.docs[Math.min(at, this.docs.length - 1)]?.id ?? null : null;
```

`pickNext` had no other caller and is removed rather than left as dead code.

## What this deliberately does not do

- **No change to `release()`.** It is called exactly once per document, in `closeDoc`, after
  the draft is written and before the strip is touched. The bug was the `active` slot, not
  the release.
- **No change to how a re-mount carries documents** (spec 0035). The probe confirmed one
  view instance throughout, so the carried-array mechanism was not involved.
- **No retry around `Editor.new`.** A released state is a bug in who holds it, and papering
  over it would leave the strip pointing at an editor that cannot be drawn.

## Verified by

- Probe: open two files, close the background one. Before: `active=null docs=1`. After:
  `active` stays on the surviving document, and closing it empties the strip and returns to
  the tree.
- The same with the closed tab at the end of the strip, and with the closed tab first, so
  both `Math.min` branches are taken.
- No `DEADCODE` line in the probe log — the check that calls `code.value()` on whatever
  `render` is about to hand to `Editor.new`.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`; the repo copy and
  the installed copy are byte-identical.
