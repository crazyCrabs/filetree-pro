# 0009 — The graph's numbers come from Git Graph's source, not from a screenshot

Reported twice: "still a gap, can't it be replicated exactly?" The first pass (spec 0008)
fixed a real bug — a lane that never released — and smoothed the curve. That was not the
gap being seen. This is: the **geometry** is different, and one **meaning** is different.

Up to now these numbers were eyeballed from a screenshot. They do not have to be.
`mhutchie/vscode-git-graph` is the extension the picture is compared against, and its
constants are in the repository:

`src/config.ts` line 279 —

```ts
grid: { x: 16, y: 24, offsetX: 16, offsetY: 12, expandY: 250 },
```

`web/graph.ts` — the node is `circle.setAttribute('r', '4')`, and `isCurrent` decides
between a ring and a fill:

```ts
if (this.isCurrent) { circle.setAttribute('class', 'current'); circle.setAttribute('stroke', colour); }
else { circle.setAttribute('fill', colour); }
```

`web/styles/main.css` — `path.line { stroke-width: 2 }`, `path.shadow { stroke-width: 4;
stroke: editor-background; stroke-opacity: 0.75 }`, `circle.current { fill:
editor-background; stroke-width: 2 }`.

`src/config.ts` line 274 — twelve colours, blue first:
`#0085d9 #d9008f #00d90a #d98500 #a300d9 #ff0000 #00d9cc #e138e8 #85d900 #dc5b23 #6f24d6 #ffcc00`.

Measured against our own render (2560×1528 at 1.5×, so divide by 1.5): lane pitch 11.7,
node diameter 6.67, line 1.33. The table above is the whole difference.

## 1. Geometry

| | Git Graph | ours now | becomes |
|---|---|---|---|
| `LANE_W` | 16 | 12 | **16** |
| first lane centre | `offsetX` 16 | 6 | **16** |
| `NODE_R` | 4 | 3.4 | **4** |
| line width | 2 | 1.5 | **2** |
| graph column width | `2*offsetX + (n-1)*x` | `n*12 + 4` | `(n+1)*LANE_W` |

`laneX()` becomes `lane * LANE_W + LANE_W` — the first lane sits a full pitch in, which is
what `offsetX: 16` means and why their graph does not touch the panel edge.

`ROW` stays **26**, not their 24. `ROW` is shared with every file row in the list; 24 would
re-densify the whole panel for one column's sake. Two pixels per commit is not what reads
as different.

## 2. The ring means HEAD, not merge

Ours draws a ring for `(row.edges?.length ?? 0) > 1` — a merge. Git Graph draws it for
`isCurrent` and fills everything else, merges included.

So: `laneGraph()` takes a `here` flag, and the node is a ring when `here`, filled
otherwise. A merge is then read from its curve, not from its dot, which is how Git Graph
does it.

The ring also gets a **2px** stroke, and its fill is the panel background — the node reads
as an outline with the line running through it, which is the look being asked for. A
filled node gets a 1px background-coloured stroke at 0.75 opacity, which is Git Graph's
halo; it separates a node from the line it sits on.

`here` already exists in `logRow()` (spec 0006 computed it for the row tint), so this is a
parameter, not a new calculation.

## 3. The twelve colours

`LANE_TONES` becomes the twelve hex values above, in that order, so lane 0 is the same
blue Git Graph starts with. The theme's `ansi5` purple is why our first lane reads
lavender where theirs reads blue.

`laneColor()` keeps its `lane % length` shape. The values are literals rather than theme
keys because the point is to match a picture that does not follow our theme; a light theme
would still get them, and they are picked to survive both.

## 4. The shadow under a line

Git Graph paints each path twice: a 4px background-coloured stroke, then the 2px colour on
top. Where two lines cross, the background one cuts a gap, so the upper line reads as
passing over rather than merging into the lower one.

Our boxes get the same treatment: for each segment, a background box 4px wide, then the
colour box 2px wide. Two divs per segment instead of one. Verticals are cheap; a curve is
48 (24 steps × 2), which is still less than the element count of a page of rows.

## What stays

- `buildGraph()` and the lane-release fix from spec 0008.
- The 24-step curve and its ease — only the step's width and the added shadow change.
- `ROW = 26`, the row tint, the medium subject, the ref pills.
- No `paint_path` (still blanks the list — re-confirmed on 0.1.18).

## What this does not do

- **No author column, no avatars.** Git Graph's row has `author` and an avatar; this panel
  is ~453px and the subject already truncates. The author is in the commit header strip.
- **No `expandY`.** Git Graph stretches the graph to 250px when a commit's details are
  expanded inline. Our details are a separate strip above the list, not inside it.
- **No angular style.** `GraphStyle.Angular` is a Git Graph setting; we draw rounded only.
- **No dashed uncommitted line.** Git Graph dashes the line to the uncommitted row in one
  of its two modes; we draw solid, as decided earlier.

## Verified by

- Measured on a rendered panel at the same zoom as before: lane pitch 24px on screen
  (16 × 1.5), node diameter 12px (8 × 1.5), line 3px (2 × 1.5).
- Lane 0 is blue, not lavender.
- The HEAD commit is a ring with a 2px stroke and the panel background inside; a merge
  that is not HEAD is a filled dot.
- Two lines crossing show a background-coloured gap in the lower one.
- The graph does not touch the panel's left edge; the first lane is one pitch in.
- Confirmed on a screenshot beside the Git Graph reference.
