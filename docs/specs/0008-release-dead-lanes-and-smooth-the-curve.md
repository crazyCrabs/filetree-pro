# 0008 — The lane graph stops lying, and its curve stops looking like stairs

Reported against `C:\Users\ltj\Desktop\test\agent_cli_settings`, whose history has one
merge (`0354f26`) and two branches. Beside VS Code's Git Graph the picture reads wrong in
two ways, and one of them is a bug rather than a matter of taste.

## 1. A lane is never released, so a dead branch draws forever

`buildGraph()` walks the log and keeps `lanes`, where each slot holds the sha that lane is
waiting for. When a commit arrives it does:

```js
let lane = at(c.sha);                    // indexOf — the FIRST lane waiting for it
if (lane < 0) lane = claim(c.sha);
...
lanes[lane] = parents[0];
```

`at()` is `lanes.indexOf(sha)`, so it finds **one** lane. Any *other* lane still waiting
for the same sha is left holding it, and since that sha has now been drawn, nothing will
ever arrive to clear it. The lane is stuck for the rest of the list.

That is exactly what `agent_cli_settings` shows. The log is:

```
0354f26  parents 4fe85f1 5d963c2     ← the merge
4fe85f1  parent  d85612b
5d963c2  parent  d85612b             ← both branches land on the same parent
d85612b  parent  2da488d
```

Both branches converge on `d85612b`, so after `4fe85f1` and `5d963c2` the array is
`[d85612b, d85612b]`. `d85612b` is drawn on lane 0; **lane 1 keeps `d85612b` forever**.

Measured on the rendered panel: a second vertical line runs beside the main one from the
merge at the top all the way to the bottom row `2c5f19c`, seven rows past the commit where
that branch ended. Sampled at `5d8c42b`, the line is still drawn (`x = 353..354`).

`herdr-git-graph` clears them explicitly, in `lanes.js`:

```js
if (j !== lane) { lanes[j] = null; dashed[j] = false; }   // branches that end here
```

### The change

In `buildGraph()`, after a commit takes its lane and before the parents are assigned, free
every other lane whose value is that commit:

```js
for (let j = 0; j < lanes.length; j++) if (j !== lane && lanes[j] === c.sha) lanes[j] = null;
```

`through` is computed after this, so the dead lane stops being drawn on the commit's own
row — which is what the picture means: the branch ended *here*.

The array is not truncated when trailing slots free up (upstream pops them, and its
`width` shrinks with it). Not truncating costs one unused slot at worst and keeps a lane's
index stable, which matters because `laneColor()` cycles a six-colour palette by index —
a lane that kept its index keeps its colour.

## 2. The merge curve is a staircase with gaps

A curve is approximated by `STEPS = 10` short vertical boxes, each
`(ROW - mid) / STEPS + 0.6` tall, whose x follows `t²(3-2t)`. Over the 13px the curve
falls, that is a box every 1.3px, 1.5px wide, 1.9px tall. On the rendered panel the steps
read as **separated squares** — the diagonal is dotted rather than drawn.

`paint_path` would draw it as one cubic bezier, and it is the obvious fix. It cannot be
used: tried here, inside the virtual list's renderer, and the **whole list went blank**
with `rows.length` correct — the failure RECIPE already documents. `PathBuilder` is legal
in `render`, but `v_virtual_list` calls its renderer twice per frame and the second call
drops every row. Reverted.

So the staircase stays and is made to read as a line:

- `STEPS` 10 → 24, so a box every 0.54px.
- Box height `+ 0.6` → `+ 1.2`, so consecutive boxes overlap by more than a pixel and
  anti-aliasing cannot open a gap between them.
- Box width stays 1.5px, the same as a straight segment, so a curve and a line have the
  same weight.

The ease `t²(3-2t)` is unchanged: it is what keeps the join with the straight parts flat.

## What stays

- `laneGraph()`'s shape: plain boxes, no `paint_path`.
- `laneX()` / `gwOf()` / `laneColor()` / `LANE_W` / `NODE_R` / `ROW`.
- The node: filled dot, ring for a merge.
- `parseRefs()` / `refPills()` / `refPill()`.

## What this does not do

- **No author column.** VS Code's graph has one; this panel is ~477px and the subject
  already truncates on Chinese messages. The author is in the commit header strip instead
  (spec 0006). Adding a column is a separate decision about what the subject loses.
- **No change to row height.** `ROW` stays 26; the complaint was the drawing, not the
  density.
- **No dashed lines.** Uncommitted rows still draw solid, as decided before.

## Verified by

- On `agent_cli_settings`, the row `2c5f19c` has **one** vertical line, not two, and no
  line is drawn past `d85612b` on the branch that ended there.
- The merge row still shows a ring, and its curve still bends into the second lane.
- The curve reads as a continuous diagonal at normal zoom, not as separated squares.
- A history with no merge draws exactly one line down every row.
- A history where two branches end on different commits still draws both lanes until their
  own ends — the fix frees a lane at the commit it was waiting for, not earlier.
- Confirmed on a screenshot of a rendered panel.
