# 0020 — The lane graph's curves were drawn as a dotted staircase

Reported as "I'm not sure the shape is right" while looking at the preview. Two separate
questions were hiding in it, and they have opposite answers.

## The topology was right

`buildGraph()` was checked against git itself rather than by eye. A ten-commit repository
was built with two merges, a side branch, and a branch whose tip is older than its parent
(`graphtest`), then the same commit list was fed to `buildGraph()` and printed as ASCII.
Every row agreed with `git log --graph --date-order`:

| commit | git | ours |
|---|---|---|
| `H` | `* ` | `* ` lane 0 |
| `G` | `\| *` | `\| *` lane 1 |
| `N merge other` | `*   ` then `\|\ ` | `*` lane 0, arrive 1→0, merge 0→1 |
| `M merge feat` | `* \  ` | `*` lane 0, merge 0→2 |
| `F` | `\| \| *` | lane 2 |
| `E` | `* \|` | lane 0, arrive 1→0 |
| `B` | `*` with a loop back from lane 2 | arrive 2→0 |

Lane assignment, `through` lanes, and every `arrive` / `down` / `merge` edge matched. The
first-parent-stays-on-its-lane rule holds, and a lane is freed only when a root commit or a
converging branch releases it.

## The drawing was not

`laneGraph()` draws a curve as 24 short segments, each one a 4px background halo and a 2px
colour box. That is Git Graph's model — the halo is what cuts a gap where two lines cross —
but Git Graph draws a path, so it pushes one halo and one stroke. Here each segment pushed
*its own* halo immediately before its own ink, and the next segment's halo then painted over
most of the previous segment's ink.

Measured on a real panel (`gt0.png`, the `graphtest` repository, magenta curve from lane 1
into lane 0): the 24 segments left 24 slivers about 0.5px tall, each at a different x,
because the ink box is only `1.74px` tall and the next halo started `0.54px` below it. The
curve read as a dotted staircase, and where x moved fast it read as a gap. Green merge
curves were worst: at 2px on a dark panel they were nearly invisible.

Reproduced offline by re-implementing the same geometry in Python (`render4.py`): the
`current` variant showed the comb, and a two-pass variant did not.

## What changes

Inside one curve, every halo is pushed before any ink:

```js
const halo = [], ink = [];
// … build both lists for this edge …
for (const box of halo) out.push(box);
for (const box of ink) out.push(box);
```

Order *between* edges is untouched: a later edge still paints its halo over an earlier
edge's ink, which is the crossing gap. Straight segments (`through`, `down`, and an
`arrive` on the same lane) keep the single `seg()` call — they have no self-overlap.

## What this does not do

- **No change to the geometry.** `LANE_W`, `NODE_R`, `ROW`, the 24 steps and the
  `t²(3-2t)` easing are unchanged; only the paint order inside a curve moves.
- **No change to the model.** `buildGraph()` is not touched. The report was about shape,
  and the shape it computes was already correct.
- **The halo stays 4px.** Narrowing it would hide the comb but also shrink the crossing gap
  that makes two lanes readable where they meet.

## Verified by

- `node --check mods/filetree-pro/main.js` passes; `herdr-app check mods/filetree-pro`
  passes.
- `graphtest` (two merges, three lanes) on the panel: the magenta and green curves are
  continuous from tip to join, with no comb, and the crossing gap at `E` is still there.
- The same repository through the offline re-implementation: `fixed2.png` has no gaps.
- The real repository's one merge (`c150de7` into `cee7650`) draws as a continuous magenta
  bend into the blue main line.
