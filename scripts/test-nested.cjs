// Unit tests for nested repositories (spec 0059), against the real methods in main.js.
//
// The bug these exist for: the panel read one repository and marked every row by its rules, so
// a folder that was its own checkout showed the outer repository's `?? inner/` and every
// tracked file inside it looked untracked. The fix is "the nearest ancestor that is a
// checkout", and the things that can go wrong are all about *which* answer wins.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__nestedTests = { FileTree, emptyGit, parseStatus, rekeyMarks };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, emptyGit, parseStatus, rekeyMarks } = sandbox.__nestedTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

// A marks object from a porcelain record, through the shipped parser.
const marks = (records) => { const g = emptyGit(); parseStatus(records, g); return g; };

function view() {
  const v = Object.create(FileTree.prototype);
  Object.assign(v, { git: emptyGit(), nested: new Map(), repos: new Map() });
  return v;
}

// ── marksFor: the nearest checkout wins ───────────────────────────────────────────────
{
  const v = view();
  const inner = marks("## master\0 M in.txt\0");
  v.nested.set("inner", inner);
  check("a row inside a nested checkout uses it", v.marksFor("inner/in.txt") === inner);
  check("the checkout's own row uses it", v.marksFor("inner") === inner);
}
{
  const v = view();
  v.nested.set("vendor/pkg", marks("## main\0 M a.js\0"));
  check("a deeper checkout is found by the walk", v.marksFor("vendor/pkg/a.js") === v.nested.get("vendor/pkg"));
  check("a sibling outside it falls back to the outer marks", v.marksFor("vendor/other.js") === v.git);
}
{
  // The nested one is nearer, so it must win over a shallower nested one too.
  const v = view();
  v.nested.set("a", marks("## a\0"));
  v.nested.set("a/b", marks("## b\0"));
  check("the nearer of two checkouts wins", v.marksFor("a/b/x.txt") === v.nested.get("a/b"),
    v.marksFor("a/b/x.txt") === v.nested.get("a/b") ? "ok" : "wrong");
  check("a row directly in the outer one uses the outer marks", v.marksFor("a/x.txt") === v.nested.get("a"));
}
{
  // No repositories known: every row is the outer one, which is the behaviour before 0059.
  const v = view();
  check("with no nested checkouts everything is the outer marks", v.marksFor("a/b/c.txt") === v.git);
  check("the empty path is the outer marks", v.marksFor("") === v.git);
}

// ── repoFor: the negative answer ──────────────────────────────────────────────────────
{
  const v = view();
  v.repos.set("inner", { root: "C:/x/inner", on: null });
  v.repos.set("plain", null);
  check("a known checkout is found", v.repoFor("inner")?.root === "C:/x/inner");
  check("a row inside it finds it", v.repoFor("inner/deep/a.txt")?.root === "C:/x/inner");
  check("a folder git said no about answers null", v.repoFor("plain") === null);
  check("a folder inside a non-repository answers null", v.repoFor("plain/x") === null);
  check("a path with nothing known answers null", v.repoFor("nothing") === null);
}

// ── isIgnored stops at a repository boundary ──────────────────────────────────────────
// The outer repository's `node_modules` rule must not reach inside a vendored checkout that
// was probed, because that checkout has its own rules — and its own truth about its files.
{
  const v = view();
  v.git = marks("## master\0!! node_modules/\0");
  v.repos.set("node_modules/pkg", { root: "C:/x/node_modules/pkg", on: null });
  check("the outer rule still marks the checkout folder itself", v.isIgnored("node_modules/pkg", v.git));
  check("the outer rule does not reach inside the checkout", !v.isIgnored("node_modules/pkg/src/a.js", v.git),
    "still ignored inside the nested checkout");
}
{
  const v = view();
  v.git = marks("## master\0!! build/\0");
  v.repos.set("vendor/lib", { root: "C:/x/vendor/lib", on: null });
  check("an outer ignore above a checkout still applies to it", v.isIgnored("build/vendor/lib/a.js", v.git),
    "the boundary must not swallow an outer rule that is higher up");
}
{
  // Without a boundary the walk is unchanged, so nothing regresses for a normal tree.
  const v = view();
  v.git = marks("## master\0!! dist/\0");
  check("a plain ignored file is still ignored", v.isIgnored("dist/a.js", v.git));
  check("a plain file is not", !v.isIgnored("src/a.js", v.git));
}

// ── underUntracked has the same boundary ──────────────────────────────────────────────
{
  const v = view();
  v.git = marks("## master\0?? vendor/\0");
  v.repos.set("vendor/lib", { root: "C:/x/vendor/lib", on: null });
  check("an untracked folder still answers for itself", v.underUntracked("vendor/lib", v.git));
  check("it does not answer for a probed checkout inside it", !v.underUntracked("vendor/lib/a.js", v.git),
    "a tracked file inside a checkout must not read as untracked");
}

// ── rekeyMarks: a checkout's own paths become tree paths ──────────────────────────────
// The bug this guards, measured on the running panel: `parseStatus` answers in paths relative
// to the checkout's own root (`in.txt`), but a row asks from the panel's root
// (`inner/in.txt`). Without the re-key the nested status was stored under a key no row ever
// looked up, so the rows drew **no marks at all** — the probe showed
// `nested.get("inner").status.get("in.txt") === "M"` while the row showed nothing.
{
  // `untracked` only holds a *folder* form (`?? dir/`); a plain untracked file goes to
  // `status` as `?`. Asserted with the folder form, which is what the set is for.
  const g = marks("## master\0 M in.txt\0?? newdir/\0!! build/\0");
  const r = rekeyMarks(g, "inner");
  check("status is re-keyed to the tree path", r.status.get("inner/in.txt") === "M", String(r.status.get("inner/in.txt")));
  check("the old key is gone", !r.status.has("in.txt"));
  check("an untracked folder is re-keyed", r.untracked.has("inner/newdir"), [...r.untracked].join(","));
  check("ignored is re-keyed", r.ignored.has("inner/build"), [...r.ignored].join(","));
}
{
  // Every map, not just `status`: a half-re-keyed object shows a badge but no line counts.
  const g = emptyGit();
  g.counts.set("src", [1, 0, 0]);
  g.diff.set("src/a.js", [3, 1]);
  g.xy.set("src/a.js", " M");
  g.files.set("src/a.js", 1);
  const r = rekeyMarks(g, "vendor/lib");
  check("counts is re-keyed", r.counts.get("vendor/lib/src")?.[0] === 1, JSON.stringify([...r.counts]));
  check("diff is re-keyed", r.diff.get("vendor/lib/src/a.js")?.[0] === 3, JSON.stringify([...r.diff]));
  check("xy is re-keyed", r.xy.get("vendor/lib/src/a.js") === " M");
  check("files is re-keyed", r.files.get("vendor/lib/src/a.js") === 1);
}
{
  // The root of the checkout itself is a key of its own: `counts` and `status` are looked up
  // for the folder row, and an empty key must become the folder's tree path, not `base/`.
  const g = emptyGit();
  g.counts.set("", [2, 0, 0]);
  g.status.set("", "M");
  const r = rekeyMarks(g, "inner");
  check("the checkout's own row is re-keyed to its path", r.counts.get("inner")?.[0] === 2, JSON.stringify([...r.counts]));
  check("the checkout's own status is re-keyed", r.status.get("inner") === "M");
  check("no key is left as base plus a slash", !r.counts.has("inner/") && !r.status.has("inner/"));
}
{
  // And the whole point: a re-keyed object answers the row's question.
  const v = view();
  v.nested.set("inner", rekeyMarks(marks("## master\0 M in.txt\0"), "inner"));
  check("a re-keyed checkout marks its own rows", v.marksFor("inner/in.txt").status.get("inner/in.txt") === "M",
    "the row still found nothing");
}

// ── the marks a nested read produces ──────────────────────────────────────────────────
// What `readGit` stores per checkout: the same shape as the outer one, so every reader
// (`status`, `counts`, `diff`, `ignored`) works on it unchanged.
{
  const g = marks("## master\0 M in.txt\0?? new.txt\0!! build/\0");
  check("a nested read carries status", g.status.get("in.txt") === "M", String(g.status.get("in.txt")));
  check("a nested read carries untracked", g.untracked.has("new.txt") || g.status.get("new.txt") === "?",
    [...g.untracked].join(","));
  check("a nested read carries ignored", g.ignored.has("build"), [...g.ignored].join(","));
  check("a nested read has the same keys as the outer one",
    Object.keys(g).sort().join(",") === Object.keys(emptyGit()).sort().join(","), Object.keys(g).join(","));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
