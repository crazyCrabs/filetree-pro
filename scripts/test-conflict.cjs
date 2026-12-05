// Unit tests for the conflict diff (spec 0077), against the real class.
//
// The bug: `git diff -- <path>` on an unmerged file answers a **combined** diff —
//
//   diff --cc f.txt
//   @@@ -1,1 -1,1 +1,5 @@@
//   ++<<<<<<< HEAD
//    +mine
//   ++=======
//   + theirs
//   ++>>>>>>> side
//
// Our `diffRows` reads `@@` and one status character. `@@@` does not match, so the hunk
// header fell through as plain text; `++<<<<<<< HEAD` became a `+` row whose text is
// `+<<<<<<< HEAD` (one `+` eaten as the marker, one left as content). Line numbers were wrong
// and the conflict markers were doubled. Measured before the spec.
//
// The fix is to diff stage 2 against stage 3 (`:2:<path>` `:3:<path>`) — or the base against
// whichever side survived — which is an ordinary two-way diff `diffRows` already understands.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__cdTests = { FileTree, conflictPair, stagesOf, diffRows };\n";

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
const { FileTree, conflictPair, stagesOf, diffRows } = sandbox.__cdTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

// `git ls-files --unmerged -- f.txt` as git 2.55.0.windows.2 prints it (tabs shown as \t).
const UNMERGED_UU = [
  "100644 df967b96a579e45a18b8251732d16804b2e56a55 1\tf.txt",
  "100644 351be5bf6e17c59ea560546d69654115ecb2fd8d 2\tf.txt",
  "100644 950b81b7eee953d050aa05a641f8e056c85dd1bd 3\tf.txt",
  "",
].join("\n");

// The combined diff the old code fed to `diffRows`.
const COMBINED = [
  "@@@ -1,1 -1,1 +1,5 @@@",
  "++<<<<<<< HEAD",
  " +mine",
  "++=======",
  "+ theirs",
  "++>>>>>>> side",
];

// The two-way diff `:2:f.txt` `:3:f.txt` answers.
const TWO_WAY = [
  "@@ -1 +1 @@",
  "-mine",
  "+theirs",
];

(async () => {
  console.log("── stagesOf reads the stages git reports (spec 0077) ──");
  {
    check("UU has three stages", JSON.stringify(stagesOf(UNMERGED_UU, "f.txt")) === "[1,2,3]", JSON.stringify(stagesOf(UNMERGED_UU, "f.txt")));
    check("a different path gets nothing", stagesOf(UNMERGED_UU, "other.txt").length === 0, JSON.stringify(stagesOf(UNMERGED_UU, "other.txt")));
    check("empty output is empty", stagesOf("", "f.txt").length === 0, JSON.stringify(stagesOf("", "f.txt")));
    check("null output is empty", stagesOf(null, "f.txt").length === 0, JSON.stringify(stagesOf(null, "f.txt")));
    // A subfolder path must match exactly, not by suffix: `sub/f.txt` is not `f.txt`.
    const nested = ["100644 abc 2\tsub/f.txt"].join("\n");
    check("a nested path is matched whole", JSON.stringify(stagesOf(nested, "sub/f.txt")) === "[2]", JSON.stringify(stagesOf(nested, "sub/f.txt")));
    check("and not by its base name", stagesOf(nested, "f.txt").length === 0, JSON.stringify(stagesOf(nested, "f.txt")));
  }

  console.log("── conflictPair picks the two sides (spec 0077) ──");
  {
    check("UU: ours vs theirs", JSON.stringify(conflictPair([1, 2, 3])) === '[":2:",":3:"]', JSON.stringify(conflictPair([1, 2, 3])));
    check("AA: both added, ours vs theirs", JSON.stringify(conflictPair([2, 3])) === '[":2:",":3:"]', JSON.stringify(conflictPair([2, 3])));
    // UD (deleted by them): only stages 1 and 2 exist. The comparison that means something is
    // the base against the side that is still here.
    check("UD: base vs ours", JSON.stringify(conflictPair([1, 2])) === '[":1:",":2:"]', JSON.stringify(conflictPair([1, 2])));
    // DU (deleted by us): stages 1 and 3.
    check("DU: base vs theirs", JSON.stringify(conflictPair([1, 3])) === '[":1:",":3:"]', JSON.stringify(conflictPair([1, 3])));
    check("DD: nothing to compare", conflictPair([1]) === null, JSON.stringify(conflictPair([1])));
    check("no stages at all is null", conflictPair([]) === null, JSON.stringify(conflictPair([])));
    check("stage 2 alone is null", conflictPair([2]) === null, JSON.stringify(conflictPair([2])));
  }

  console.log("── the old path really was broken (the bug this spec fixes) ──");
  {
    // This is the assertion that fails on the old code: `diffRows` on the combined diff put
    // `@@@` through as plain text and left a `+` inside a `+` row.
    const bad = diffRows(COMBINED);
    check("the old input had no hunk row", !bad.some((r) => r.kind === "@"), JSON.stringify(bad.map((r) => r.kind)));
    check("the old input doubled the marker", bad.some((r) => r.kind === "+" && r.text.startsWith("+<<<<<<<")), JSON.stringify(bad.find((r) => r.kind === "+")?.text));

    // The new input is an ordinary diff, so it parses: a hunk row and numbered sides.
    const good = diffRows(TWO_WAY);
    check("the new input has a hunk row", good.some((r) => r.kind === "@"), JSON.stringify(good.map((r) => r.kind)));
    const minus = good.find((r) => r.kind === "-"), plus = good.find((r) => r.kind === "+");
    check("the removed line is ours", minus?.text === "mine", JSON.stringify(minus));
    check("the added line is theirs", plus?.text === "theirs", JSON.stringify(plus));
    check("the removed line is numbered", minus?.o === 1, JSON.stringify(minus));
    check("the added line is numbered", plus?.n === 1, JSON.stringify(plus));
    check("no doubled markers survive", !good.some((r) => /^\+\+/.test(r.text)), JSON.stringify(good.map((r) => r.text)));
  }

  // `showDiff` is what builds the arguments; the spawn is run at once like the other suites.
  const view = () => {
    const v = Object.create(FileTree.prototype);
    Object.assign(v, {
      root: "/repo", on: null, ctx: { root: "/repo", on: null, key: '["/repo",null]' },
      cursor: "", marks: new Set(), chg: { diff: [], diffOf: null, diffNote: null, busy: null, error: null, msg: "" },
      rows: () => [], notify() {}, readChanges() {}, current: () => true, refresh() {},
      diffScroll: { scroll_to_item() {} }, diffSidesFor() {},
    });
    return v;
  };
  const cx = () => ({ notify() {}, spawn: (fn) => fn({ notify() {} }) });
  async function settle() { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); }

  const conflictRow = (rel = "f.txt", xy = "UU") =>
    ({ key: `conflict:${rel}`, rel, section: "conflict", xy, letter: "U", e: { name: rel, dir: false } });

  async function diffFor(row, answer) {
    const calls = [];
    sandbox.exec = (cmd, args) => { calls.push([cmd, ...args]); return Promise.resolve(answer(args)); };
    const v = view();
    v.showDiff(row, cx());
    await settle();
    return { v, calls };
  }

  console.log("── showDiff asks for the two stages, not the combined diff ──");
  {
    const { v, calls } = await diffFor(conflictRow(), (args) => {
      if (args.includes("ls-files")) return { code: 0, stdout: UNMERGED_UU, stderr: "" };
      if (args.includes("diff")) return { code: 0, stdout: ["diff --git a/f.txt b/f.txt", "--- a/f.txt", "+++ b/f.txt", ...TWO_WAY].join("\n") + "\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    });
    const diffCall = calls.find((c) => c.includes("diff"));
    check("it asks `ls-files --unmerged`", calls.some((c) => c.includes("ls-files") && c.includes("--unmerged")), JSON.stringify(calls));
    check("the diff is between `:2:f.txt` and `:3:f.txt`",
      Boolean(diffCall && diffCall.includes(":2:f.txt") && diffCall.includes(":3:f.txt")), JSON.stringify(diffCall));
    check("no plain `-- f.txt` pathspec diff is run",
      !calls.some((c) => c.includes("diff") && c[c.length - 1] === "f.txt" && c.includes("--")), JSON.stringify(calls));
    check("the rows parsed", v.chg.diff.some((r) => r.kind === "@"), JSON.stringify(v.chg.diff));
    check("the note says which side is which", String(v.chg.diffNote).includes(":2:"), String(v.chg.diffNote));
  }

  console.log("── a file deleted on one side diffs the base against the survivor ──");
  {
    const ud = ["100644 abc 1\tf.txt", "100644 def 2\tf.txt"].join("\n");
    const { calls } = await diffFor(conflictRow("f.txt", "UD"), (args) => {
      if (args.includes("ls-files")) return { code: 0, stdout: ud, stderr: "" };
      if (args.includes("diff")) return { code: 0, stdout: "@@ -1 +1 @@\n-base\n+ours\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    });
    const diffCall = calls.find((c) => c.includes("diff"));
    check("UD compares `:1:` with `:2:`",
      Boolean(diffCall && diffCall.includes(":1:f.txt") && diffCall.includes(":2:f.txt")), JSON.stringify(diffCall));
  }

  console.log("── both sides deleted says so instead of guessing ──");
  {
    const dd = "100644 abc 1\tf.txt";
    const { v, calls } = await diffFor(conflictRow("f.txt", "DD"), (args) => {
      if (args.includes("ls-files")) return { code: 0, stdout: dd, stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    });
    check("no diff is run", !calls.some((c) => c.includes("diff")), JSON.stringify(calls));
    check("the list says both sides deleted", v.chg.diff.some((r) => /Both sides deleted/.test(r.text)), JSON.stringify(v.chg.diff.map((r) => r.text)));
  }

  console.log("── a non-conflict row still takes the plain path ──");
  {
    const { calls } = await diffFor({ key: "changed:a.txt", rel: "a.txt", section: "changed", xy: " M", letter: "M", e: { name: "a.txt", dir: false } },
      (args) => (args.includes("diff") ? { code: 0, stdout: "@@ -1 +1 @@\n-a\n+b\n", stderr: "" } : { code: 0, stdout: "", stderr: "" }));
    const diffCall = calls.find((c) => c.includes("diff"));
    check("it uses `-- <path>`", Boolean(diffCall && diffCall.includes("--") && diffCall[diffCall.length - 1] === "a.txt"), JSON.stringify(diffCall));
    check("it never asks for stages", !calls.some((c) => c.includes("ls-files")), JSON.stringify(calls));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
