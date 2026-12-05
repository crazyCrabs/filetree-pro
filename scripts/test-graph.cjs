// Tests for the lane graph's curve geometry (spec 0082).
//
// The bug: a merge curve was 24 vertical boxes whose x followed `t²(3-2t)`. However dense, the
// union of axis-aligned columns is a staircase — the outline steps by up to a pixel per box,
// and a rendered panel showed exactly that at 3x. `paint_path` is not reachable from a virtual
// list's renderer and the kit has no rotation, so the stroke is now a union of 2px discs along
// the same path. This file checks the *geometry* the discs are placed at; the panel check is a
// screenshot.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__graphTests = { curvePoints, CURVE_STEP };\n";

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
const { curvePoints, CURVE_STEP } = sandbox.__graphTests;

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
  const len = Math.hypot(16, 13);
  check("the sample count comes from the path length", A.length === Math.max(8, Math.ceil(len / CURVE_STEP)) + 1, A.length);
}

console.log("── the path is the smoothstep, not a straight line (spec 0082) ──");
{
  // Halfway down is halfway across: the ease is symmetric. A straight diagonal would pass
  // through the same point, so the next assertion is the one that proves the bend.
  const mid = A[Math.floor((A.length - 1) / 2)];
  const even = (A.length - 1) % 2 === 0;
  if (even) check("the middle sample is halfway across", Math.abs(mid.x - 24) < 1e-9, mid.x);
  // Near the ends the curve is vertical (x moves slowly), in the middle it is steepest. That
  // is what makes a branch bend into the commit instead of running there diagonally.
  const first = dist(A[0], A[1]), middle = dist(A[Math.floor(A.length / 2)], A[Math.floor(A.length / 2) + 1]);
  check("it leaves the top vertically", first < middle, `${first} < ${middle}`);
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
