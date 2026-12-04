// Unit tests for specs 0062–0065, against the real functions in main.js. Each of these is a
// decision that shows on screen and would be hard to notice was wrong:
//
//   0062  a duplicate's name — `a copy.txt`, then `a copy 2.txt`
//   0063  which Changes row a file's Open Diff lands on
//   0064  the project menu's rows, and that it has no per-entry actions
//   0065  which folders a reveal has to open
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__t = { copyName, duplicateName, changeRows, ancestors, emptyGit, parseStatus, FileTree };\n";

const sandbox = { View: class View {}, window: () => ({ platform: "windows" }) };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { copyName, duplicateName, changeRows, ancestors, emptyGit, parseStatus, FileTree } = sandbox.__t;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};
// `copyName` answers the pieces; this spells the name it means.
const named = (name, dir) => {
  const { stem, ext, n } = copyName(name, dir);
  return n === 1 ? `${stem} copy${ext}` : `${stem} copy ${n}${ext}`;
};

console.log("── 0062: a duplicate's name ──");
{
  check("a plain file says copy", named("a.txt", false) === "a copy.txt", named("a.txt", false));
  check("several dots keep the last as the extension", named("a.b.c.txt", false) === "a.b.c copy.txt", named("a.b.c.txt", false));
  check("a file with no extension", named("Makefile", false) === "Makefile copy", named("Makefile", false));
  // `dot > 0` is what makes a leading dot not an extension separator.
  check("a dotfile is not split", named(".gitignore", false) === ".gitignore copy", named(".gitignore", false));
  check("a dotted dotfile splits at the real dot", named(".env.local", false) === ".env copy.local", named(".env.local", false));
  check("a folder has no extension", named("docs", true) === "docs copy", named("docs", true));
  check("a folder with a dot keeps it whole", named("my.docs", true) === "my.docs copy", named("my.docs", true));
  // The `copy` is stripped and re-counted, so names do not grow.
  check("a copy is counted, not nested", named("a copy.txt", false) === "a copy 2.txt", named("a copy.txt", false));
  check("a counted copy goes on", named("a copy 2.txt", false) === "a copy 3.txt", named("a copy 2.txt", false));
  check("a folder copy is counted too", named("docs copy", true) === "docs copy 2", named("docs copy", true));
}
{
  // The walk against a real listing: three duplicates of one file are three names, not three
  // attempts at the same one.
  const taken = new Set(["a.txt"]);
  const got = [];
  for (let i = 0; i < 3; i++) { const n = duplicateName("a.txt", false, taken); taken.add(n); got.push(n); }
  check("three duplicates get three names", got.join(",") === "a copy.txt,a copy 2.txt,a copy 3.txt", got.join(","));
  // A name already present is skipped rather than reused.
  const pre = new Set(["a.txt", "a copy.txt", "a copy 2.txt"]);
  check("a taken name is skipped", duplicateName("a.txt", false, pre) === "a copy 3.txt", duplicateName("a.txt", false, pre));
  // Case folding on Windows: `A COPY.TXT` is the same name as `a copy.txt`.
  const fold = new Set(["a.txt", "a copy.txt"]);
  check("case folding skips a differently-cased name", duplicateName("a.txt", false, fold, true) === "a copy 2.txt", duplicateName("a.txt", false, fold, true));
}

console.log("── 0063: which Changes row Open Diff lands on ──");
{
  const marks = (s) => { const g = emptyGit(); parseStatus(s, g); return g; };
  // One modified file, unstaged.
  const one = changeRows(marks("## main\0 M a.txt\0"));
  check("a modified file has one row", one.length === 1, String(one.length));
  check("that row is the working tree", one[0].section === "changed", one[0].section);
  check("its key names the section and path", one[0].key === "changed:a.txt", one[0].key);
  // `MM` is two rows for one path, and the working tree is the one "what did I change" means.
  const both = changeRows(marks("## main\0MM a.txt\0"));
  check("MM is two rows", both.length === 2, both.map((r) => r.section).join(","));
  const pick = both.find((r) => r.section !== "staged") ?? both[0];
  check("the working-tree row wins", pick.section === "changed", pick.section);
  // A clean file has no row, which is what makes the menu row conditional.
  check("a clean file has no row", changeRows(marks("## main\0")).length === 0);
  // A deleted file still has a row — it has a diff.
  const del = changeRows(marks("## main\0 D gone.txt\0"));
  check("a deleted file has a row", del.length === 1 && del[0].rel === "gone.txt", del.map((r) => r.rel).join(","));
}

console.log("── 0064: the project menu ──");
{
  const view = () => Object.create(FileTree.prototype);
  const base = { root: "C:/x", rel: "a/b.txt", abs: "C:/x/a/b.txt", dir: false, link: false, local: true, on: null, many: 0 };
  const ids = (m) => view().menuRows({ ...base, ...m }).map((r) => r.id);
  const project = ids({ project: true, rel: null, dir: true });
  check("the project menu offers a new file", project.includes("m-newfile"), project.join(","));
  check("the project menu offers a new folder", project.includes("m-newdir"), project.join(","));
  check("the project menu offers paste", project.includes("m-paste"), project.join(","));
  check("the project menu offers add files", project.includes("m-addfiles"), project.join(","));
  // Nothing was clicked, so nothing may act on an entry.
  for (const bad of ["m-rename", "m-cut", "m-copy", "m-delete", "m-open", "m-reveal", "m-preview", "m-diff", "m-duplicate"]) {
    check(`the project menu has no ${bad}`, !project.includes(bad), project.join(","));
  }
  // A remote project cannot take files from this machine.
  const remote = ids({ project: true, rel: null, dir: true, local: false });
  check("a remote project has no add files", !remote.includes("m-addfiles"), remote.join(","));
  check("a remote project still offers a new file", remote.includes("m-newfile"), remote.join(","));
}

console.log("── 0065: which folders a reveal opens ──");
{
  check("a top-level file has no ancestors", ancestors("a.txt").join(",") === "", ancestors("a.txt").join(","));
  check("a nested file has one", ancestors("a/b.txt").join(",") === "a", ancestors("a/b.txt").join(","));
  check("a deep file has every level", ancestors("a/b/c/d.txt").join(",") === "a/b/c,a/b,a", ancestors("a/b/c/d.txt").join(","));
  // The reveal opens only the folders that are closed, and it needs all of them, outermost
  // first — a closed grandparent hides the row no matter what the parent is.
  const missing = (rel, open) => ancestors(rel).filter((d) => !open.has(d));
  check("a visible file needs nothing opened", missing("a/b/c.txt", new Set(["a/b", "a"])).length === 0);
  check("a file in a closed folder needs that folder", missing("a/b/c.txt", new Set(["a"])).join(",") === "a/b");
  check("a file under a closed parent needs both", missing("a/b/c.txt", new Set()).join(",") === "a/b,a");
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
