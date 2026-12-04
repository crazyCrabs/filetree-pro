// Unit tests for dragging a row onto a folder (spec 0061), against the real `rowAt` and
// `dropTarget` in main.js. Both are pure functions of numbers and the drawn rows, which is the
// point: the gesture could not live on a row, so the row under the pointer is arithmetic and
// the arithmetic is what this file checks.
//
// Get `rowAt` wrong and a drop lands in a folder the person was not pointing at — a file moved
// somewhere they did not mean, with no way to see it happened until they look.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__moveTests = { rowAt, dropTarget, keyOf, dirOf, ROW, DRAG_FROM };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { rowAt, dropTarget, keyOf, dirOf, ROW, DRAG_FROM } = sandbox.__moveTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

// A row as the list draws it: `{ rel, e: { dir } }`. `keyOf` reads `rel`, so this is the same
// shape `rows()` produces for a plain entry.
const row = (rel, dir = false) => ({ rel, e: { name: rel.split("/").pop(), dir } });

console.log("── rowAt: which row is under the pointer ──");
{
  // 26px rows, no scroll: y=0 is the first row, y=25 still is, y=26 is the second.
  check("the top of the list is row 0", rowAt(0, 0, 1, 10) === 0, String(rowAt(0, 0, 1, 10)));
  check("25px into row 0 is still row 0", rowAt(25, 0, 1, 10) === 0, String(rowAt(25, 0, 1, 10)));
  check("26px is row 1", rowAt(26, 0, 1, 10) === 1, String(rowAt(26, 0, 1, 10)));
  check("ROW is the 26 the list is told", ROW === 26, String(ROW));
  // A scroll offset moves the content up, so the same y is a later row.
  check("a scroll offset of one row shifts by one", rowAt(0, 26, 1, 10) === 1, String(rowAt(0, 26, 1, 10)));
  check("half a row of scroll rounds down", rowAt(0, 12, 1, 10) === 0, String(rowAt(0, 12, 1, 10)));
  // Zoom: events arrive in window px, rows are written in layout px.
  check("at zoom 2, 52 window px is row 1", rowAt(52, 0, 2, 10) === 1, String(rowAt(52, 0, 2, 10)));
  check("at zoom 2, 26 window px is still row 0", rowAt(26, 0, 2, 10) === 0, String(rowAt(26, 0, 2, 10)));
  // Past the last row is the empty room, not a row.
  check("past the last row is null", rowAt(26 * 10, 0, 1, 10) === null, String(rowAt(26 * 10, 0, 1, 10)));
  check("above the top is null", rowAt(-1, 0, 1, 10) === null, String(rowAt(-1, 0, 1, 10)));
  check("an empty list has no row", rowAt(0, 0, 1, 0) === null, String(rowAt(0, 0, 1, 0)));
}

console.log("── dropTarget: where a release would put it ──");
{
  const rows = [row("dist", true), row("dist/test.txt"), row("docs", true), row("README.md")];
  // Row 0 is `dist/`, row 1 `dist/test.txt`, row 2 `docs/`, row 3 `README.md`.
  check("a file onto a folder row aims at that folder", dropTarget(rows, 2, "dist/test.txt") === "docs", String(dropTarget(rows, 2, "dist/test.txt")));
  check("a folder onto another folder aims at it", dropTarget(rows, 2, "dist") === "docs", String(dropTarget(rows, 2, "dist")));
  // A file's own row means the folder it is in — which is where it already is.
  check("a file onto its own row is nothing", dropTarget(rows, 1, "dist/test.txt") === null, String(dropTarget(rows, 1, "dist/test.txt")));
  check("a file onto another file's row aims at that file's folder", dropTarget(rows, 3, "dist/test.txt") === "", String(dropTarget(rows, 3, "dist/test.txt")));
  // The empty room under the list is the root.
  check("the empty room is the root", dropTarget(rows, null, "dist/test.txt") === "", String(dropTarget(rows, null, "dist/test.txt")));
  // A folder into itself, or into its own subtree, is refused.
  check("a folder onto itself is nothing", dropTarget(rows, 0, "dist") === null, String(dropTarget(rows, 0, "dist")));
  const deep = [row("docs", true), row("docs/sub", true)];
  check("a folder into its own subtree is nothing", dropTarget(deep, 1, "docs") === null, String(dropTarget(deep, 1, "docs")));
  // A control row is not a drop target: its `rel` is not a path.
  const control = [{ header: true, rel: "" }, { fold: "staged", rel: "" }, { commit: { sha: "abc" }, rel: "abc" }];
  check("a header is not a target", dropTarget(control, 0, "a.txt") === null, String(dropTarget(control, 0, "a.txt")));
  check("a fold is not a target", dropTarget(control, 1, "a.txt") === null, String(dropTarget(control, 1, "a.txt")));
  check("a commit is not a target", dropTarget(control, 2, "a.txt") === null, String(dropTarget(control, 2, "a.txt")));
  // A folder dropped on its own parent is where it already is.
  check("a folder onto its parent is nothing", dropTarget([row("a", true), row("a/b", true)], 0, "a/b") === null, String(dropTarget([row("a", true), row("a/b", true)], 0, "a/b")));
}

console.log("── the press threshold ──");
{
  // 2px is the same threshold upstream uses: below it, a shaky hand is still a click.
  check("DRAG_FROM is 2", DRAG_FROM === 2, String(DRAG_FROM));
  check("a 1px wobble is not a drag", Math.hypot(1, 0) < DRAG_FROM, String(Math.hypot(1, 0)));
  check("a 2px move is a drag", Math.hypot(2, 0) >= DRAG_FROM, String(Math.hypot(2, 0)));
  check("a diagonal 1.5px wobble is not a drag", Math.hypot(1, 1) < DRAG_FROM, String(Math.hypot(1, 1)));
}

console.log("── keyOf and dirOf agree with the rows ──");
{
  check("keyOf reads rel", keyOf({ rel: "a/b.txt" }) === "a/b.txt", keyOf({ rel: "a/b.txt" }));
  check("keyOf prefers key", keyOf({ key: "k", rel: "r" }) === "k", keyOf({ key: "k", rel: "r" }));
  check("dirOf of a nested path", dirOf("a/b.txt") === "a", dirOf("a/b.txt"));
  check("dirOf of a top-level path is empty", dirOf("a.txt") === "", dirOf("a.txt"));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
