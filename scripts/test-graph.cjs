// Tests for the lane graph: the curve's geometry (spec 0082) and how a row picks the bands it
// draws (spec 0083).
//
// The bug this started from: a merge curve was 24 vertical boxes whose x followed `t²(3-2t)`.
// However dense, the union of axis-aligned columns is a staircase — the outline steps by up to
// a pixel per box, and a rendered panel showed exactly that at 3x. `paint_path` is not reachable
// from a virtual list's renderer and the kit has no rotation, so the stroke is a union of 2px
// discs along the path. Spec 0083 then found the *shape* was wrong too: every bend lived inside
// half a row (13px), so a branch left its lane at 45° and jolted into the next one. A band now
// spans a full row, from one dot to the next, and `buildGraph` decides which lane it comes from.
// This file checks both; the panel check is a screenshot.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__graphTests = { curvePoints, CURVE_STEP, CURVE_BEND, buildGraph, parentsOf };\n";

const sandbox = {
  View: class View {}, console,
  notify() {}, setShared() {}, shared() { return null; }, closeOverlay() {}, props() { return {}; },
  exec: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  readTextFile: () => Promise.resolve(null), writeTextFile: () => Promise.resolve(null),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  theme: () => ({}), settings: () => ({}), appHome: () => "/home", home: () => "/home",
  exists: () => Promise.resolve(false),
};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { curvePoints, CURVE_STEP, CURVE_BEND, buildGraph, parentsOf } = sandbox.__graphTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};
const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

// One lane's fall: 16px across, half a row (13px) down — the shape of every merge edge.
const A = curvePoints(16, 0, 32, 13);

console.log("── the curve starts and ends where the edge does (spec 0082) ──");
{
  check("the first point is the start", A[0].x === 16 && A[0].y === 0, JSON.stringify(A[0]));
  const last = A[A.length - 1];
  check("the last point is the end", last.x === 32 && last.y === 13, JSON.stringify(last));
}

console.log("── the sampling is even enough for a 1px brush (spec 0082) ──");
{
  // `n` is derived from the path length, so the *average* gap is CURVE_STEP; smoothstep's speed
  // peaks at 1.5x the average. A 2px disc at 0.75px spacing still overlaps by 1.25px, so the
  // bound that matters is that no two samples are far enough apart to break the stroke.
  const gaps = A.slice(1).map((p, i) => dist(A[i], p));
  const max = Math.max(...gaps);
  check("no gap exceeds 1.6 sample steps", max <= CURVE_STEP * 1.6, max);
  check("every gap is positive", gaps.every((g) => g > 0), gaps.join(","));
  // The count comes from the length of the *curve*, not of its chord: with the bend at 0.8 the
  // path is ~14% longer than the straight line between its ends, and samples are spaced evenly
  // along that path (spec 0083), so their total length is `(count - 1) * CURVE_STEP`.
  // A chord is a little shorter than the arc it spans, so the total sits a percent or two under
  // `count * step`; what must hold is that no sample is far from its neighbours.
  const walked = A.slice(1).reduce((sum, p, i) => sum + dist(A[i], p), 0);
  const want = (A.length - 1) * CURVE_STEP;
  check("the samples are evenly spaced along the curve", walked > want * 0.97 && walked <= want * 1.001, `${walked} against ${want}`);
}

console.log("── the path is the smoothstep, not a straight line (spec 0082) ──");
{
  // Halfway down is halfway across, for any bend: the control points are symmetric, so
  // `y(0.5) = dy / 2` and `x(0.5) = (x1 + x2) / 2` whatever `CURVE_BEND` is.
  const mid = A[Math.round((A.length - 1) / 2)];
  check("the middle of the curve is halfway across", Math.abs(mid.x - 24) < 0.5, mid.x);
  // The *direction* is what makes it a bend rather than a diagonal: the ends run nearly
  // vertical and the middle nearly horizontal. Samples are evenly spaced now, so this has to
  // be the angle, not the gap between samples.
  const slope = (a, b) => Math.abs(b.x - a.x) / Math.abs(b.y - a.y);
  const head = slope(A[0], A[1]), waist = slope(A[Math.floor(A.length / 2)], A[Math.floor(A.length / 2) + 1]);
  check("it leaves the top vertically", head < 0.2, head);
  check("the middle runs nearly horizontal", waist > 2, waist);
  check("y only ever goes down", A.every((p, i) => i === 0 || p.y > A[i - 1].y), "y is not monotonic");
  check("x only ever goes right", A.every((p, i) => i === 0 || p.x >= A[i - 1].x), "x is not monotonic");
}

console.log("── a wider merge is sampled more, not stretched (spec 0082) ──");
{
  // Three lanes across is three times the horizontal travel; the discs must still be one
  // stroke, so the count grows with the length rather than staying at one number.
  const wide = curvePoints(16, 0, 64, 13);
  check("a three-lane merge has more samples", wide.length > A.length, `${wide.length} > ${A.length}`);
  check("it still ends on the target lane", wide[wide.length - 1].x === 64, wide[wide.length - 1].x);
  // A short fall (mid to ROW is shorter than 0..mid only when the row is short) — the floor of
  // 8 samples keeps the smallest curve from degenerating into two dots.
  const tiny = curvePoints(16, 0, 17, 0.2);
  check("a tiny curve keeps the 8-sample floor", tiny.length === 9, tiny.length);
}

console.log("── a zero-length curve is the start point, not a division by zero (spec 0082) ──");
{
  const same = curvePoints(16, 13, 16, 13);
  check("dx = dy = 0 answers finite points", same.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), JSON.stringify(same));
  check("and every one of them is the start", same.every((p) => p.x === 16 && p.y === 13), JSON.stringify(same));
}

console.log("── a bigger bend hugs the lane it leaves (spec 0083) ──");
{
  // Git Graph's control offset is 0.8 of the fall, and that is what makes its curves look like
  // brackets instead of long diagonals: 20% of the way down the line has barely left its lane.
  const soft = curvePoints(16, 0, 32, 26, CURVE_STEP, 1 / 3);
  const taut = curvePoints(16, 0, 32, 26, CURVE_STEP, CURVE_BEND);
  const at20 = (pts) => Math.abs(pts[Math.round((pts.length - 1) * 0.2)].x - 16);
  check("the Git Graph bend is still near its lane at 20%", at20(taut) < at20(soft), `${at20(taut)} < ${at20(soft)}`);
  check("both still arrive on the target lane", soft[soft.length - 1].x === 32 && taut[taut.length - 1].x === 32);
  check("both are still halfway across at the middle", Math.abs(soft[Math.round((soft.length - 1) / 2)].x - 24) < 0.5);
}

console.log("── a band belongs to exactly one row (spec 0083) ──");
{
  // The gdia shape: two branches forked from the same commit, merged one after the other.
  const commits = [
    { sha: "m2", parents: ["m1", "b1"] },
    { sha: "m1", parents: ["c2", "a1"] },
    { sha: "b1", parents: ["c2"] },
    { sha: "a1", parents: ["c2"] },
    { sha: "c2", parents: ["c1"] },
    { sha: "c1", parents: [] },
  ];
  const g = buildGraph(commits);
  check("three lanes are used", g.width === 3, g.width);
  // Nothing is above the newest commit, so nothing may be drawn over its dot.
  check("the top row has no band", g.rows[0].bands.length === 0, JSON.stringify(g.rows[0].bands));
  check("no row invents a lane", g.rows.every((r) => r.bands.every((b) => b.from >= 0 && b.to >= 0 && b.from < g.width && b.to < g.width)));
  // Two segments may end on one lane (a straight run and a curve joining it), but only one of
  // them can be the straight — anything else would draw the same lane twice.
  check("one straight per lane", g.rows.every((r) => {
    const straight = r.bands.filter((b) => b.from === b.to).map((b) => b.to);
    return new Set(straight).size === straight.length;
  }));
  // Every bend is either a lane arriving at this row from another column, or one the row above
  // created with a merge. Nothing else may bend.
  const bends = g.rows.every((r, i) => {
    const arriving = r.edges.filter((e) => e.kind === "arrive" && e.from !== e.to).length;
    const made = i > 0 ? g.rows[i - 1].edges.filter((e) => e.kind === "merge").length : 0;
    return r.bands.filter((b) => b.from !== b.to).length === arriving + made;
  });
  check("every bend is accounted for", bends);
  // A lane a merge created replaces the straight run in that band: the lane did not exist above.
  const claimed = g.rows[0].edges.filter((e) => e.kind === "merge" && e.fresh);
  check("the merge claims a lane", claimed.length === 1, JSON.stringify(claimed));
  const next = g.rows[1].bands.find((b) => b.to === claimed[0].to);
  check("that lane's band is the merge's curve, not a straight", Boolean(next) && next.from === claimed[0].from, JSON.stringify(next));
}

console.log("── a plain history is one lane of straight runs (spec 0083) ──");
{
  const g = buildGraph([
    { sha: "c3", parents: ["c2"] },
    { sha: "c2", parents: ["c1"] },
    { sha: "c1", parents: [] },
  ]);
  check("one lane", g.width === 1, g.width);
  check("the top row is bare", g.rows[0].bands.length === 0);
  check("the rest are straight runs on lane 0", g.rows.slice(1).every((r) => r.bands.length === 1 && r.bands[0].from === 0 && r.bands[0].to === 0));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
