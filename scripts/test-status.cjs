// Unit tests for the merged status read (spec 0070), against the real `parseStatus`,
// `sectionsOf`, `changeRows` and `letterOf` in main.js.
//
// The change these exist for: `readGit` (Files view) and `readChanges` (Changes view) each ran
// their own `git status`, so a refresh in the Changes view asked git the same question twice —
// ~35 ms each, seven processes instead of four. One call, `-uall --ignored=matching`, answers
// both. The risk is that the two views stop agreeing, so that is what is asserted: the same
// bytes parsed must give the tree the marks it drew before, and the list the rows it drew
// before.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__stTests = { parseStatus, emptyGit, sectionsOf, changeRows, letterOf, statusTally };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { parseStatus, emptyGit, changeRows, letterOf } = sandbox.__stTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

// Records are NUL-separated, as `-z` emits them.
const recs = (...lines) => lines.join("\0") + "\0";

function parse(...lines) {
  const g = emptyGit();
  g.top = "/repo"; g.prefix = "";
  parseStatus(recs(...lines), g);
  return g;
}

console.log("── the tree's marks, from the merged read ──");
{
  const g = parse("## main", " M src/a.ts", "M  src/b.ts", "?? new.txt", "A  added.ts");
  check("a modified file is marked M", g.status.get("src/a.ts") === "M", g.status.get("src/a.ts"));
  check("a staged file is marked too", g.status.get("src/b.ts") === "M");
  check("an untracked file is ?", g.status.get("new.txt") === "?");
  check("its folder is marked", g.status.get("src") === "M", g.status.get("src"));
  check("both status letters are kept", g.xy.get("src/b.ts") === "M ", JSON.stringify(g.xy.get("src/b.ts")));
}

console.log("── the list's rows, from the same read ──");
{
  const g = parse("## main", " M src/a.ts", "M  src/b.ts", "?? new.txt");
  const rows = changeRows(g);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  check("a working-tree change is in `changed`", byKey.has("changed:src/a.ts"), [...byKey.keys()].join(","));
  check("a staged change is in `staged`", byKey.has("staged:src/b.ts"), [...byKey.keys()].join(","));
  check("an untracked file is `changed`", byKey.has("changed:new.txt"), [...byKey.keys()].join(","));
  check("MM gives both sections", byKey.has("staged:src/a.ts") === false && byKey.has("changed:src/a.ts"));
  const mm = parse("## main", "MM both.ts");
  const keys = changeRows(mm).map((r) => r.key).sort();
  check("`MM` is one file in two sections", keys.join(",") === "changed:both.ts,staged:both.ts", keys.join(","));
}

console.log("── `-uall` untracked files land in the list ──");
{
  // The reason the merged read uses `-uall`: the Changes list needs one row per file, not one
  // per folder. A folder row would stage and discard the folder, which git refuses.
  const g = parse("## main", "?? src/new1.ts", "?? src/new2.ts", "?? deep/a/b/c.ts");
  const rows = changeRows(g);
  check("two files under one folder are two rows", rows.filter((r) => r.rel.startsWith("src/")).length === 2, rows.map((r) => r.rel).join(","));
  check("a file three levels down is its own row", rows.some((r) => r.rel === "deep/a/b/c.ts"), rows.map((r) => r.rel).join(","));
}

console.log("── `--ignored=matching` keeps the folder entry `isIgnored` walks to ──");
{
  // `-uall --ignored=traditional` lists every file inside `node_modules` (measured: 4,301
  // lines) and no folder entry. `isIgnored` walks up the ancestors, so it needs the folder.
  const g = parse("## main", "!! node_modules/", "!! build/");
  check("the folder is in `ignored`", g.ignored.has("node_modules"), [...g.ignored].join(","));
  check("the trailing slash is stripped", !g.ignored.has("node_modules/"));
  check("nothing under it is listed", [...g.ignored].every((p) => !p.startsWith("node_modules/")), [...g.ignored].join(","));
}

console.log("── ignored is not a change ──");
{
  const g = parse("## main", "!! node_modules/", " M a.ts");
  const rows = changeRows(g);
  check("an ignored folder has no row", !rows.some((r) => r.rel === "node_modules"), rows.map((r) => r.rel).join(","));
  check("it has no status mark either", !g.status.has("node_modules"), [...g.status.keys()].join(","));
}

console.log("── conflicts ──");
{
  const g = parse("## main", "UU both.ts", "AA added.ts", "DD gone.ts");
  check("UU is a conflict", g.status.get("both.ts") === "U", g.status.get("both.ts"));
  const rows = changeRows(g);
  check("a conflict is one row, in `conflict`", rows.filter((r) => r.rel === "both.ts").length === 1 && rows.find((r) => r.rel === "both.ts").section === "conflict", JSON.stringify(rows.find((r) => r.rel === "both.ts")));
}

console.log("── the branch line is read, not treated as a file ──");
{
  const g = parse("## main...origin/main [ahead 2, behind 1]", " M a.ts");
  check("the branch is parsed", g.branch?.head === "main", JSON.stringify(g.branch));
  check("ahead/behind are numbers", g.branch?.ahead === 2 && g.branch?.behind === 1, JSON.stringify(g.branch));
  check("the branch line is not a row", !g.status.has("main"));
}

console.log("── renames, with --no-renames ──");
{
  // The read passes `--no-renames`, so a rename arrives as a delete plus an add. That is what
  // the two views already drew, and the merge must not change it.
  const g = parse("## main", "D  old.ts", "A  new.ts");
  check("the delete is D", g.status.get("old.ts") === "D", g.status.get("old.ts"));
  check("the add is A", g.status.get("new.ts") === "A", g.status.get("new.ts"));
}

console.log("── an empty read is not a crash ──");
{
  const g = parse();
  check("no branch, no files", g.branch === null && g.status.size === 0, JSON.stringify(g.branch));
  check("changeRows is empty", changeRows(g).length === 0);
}

console.log("── letterOf still answers per side ──");
{
  check("a staged M is M on the staged side", letterOf("M ", "staged") === "M", letterOf("M ", "staged"));
  check("a staged M is empty on the working side", letterOf("M ", "changed") === "", JSON.stringify(letterOf("M ", "changed")));
  check("?? is ? on both sides", letterOf("??", "staged") === "?" && letterOf("??", "changed") === "?");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
