// Unit tests for the two methods that were one (spec 0071), against the real class in main.js.
//
// The bug these exist for: `main.js` declared `search(query, cx)` for the tree's filter box
// and `search(cx, keep)` for find-in-the-open-file. The second replaced the first on the
// class, so typing in the filter box ran the find-in-file method with a string where `cx`
// belongs — and the filter box never filtered. Both methods were valid JavaScript, so
// `node --check` was happy and only a panel showed it.
//
// The first assertion is the one that would have failed: the class must have both names.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__sTests = { FileTree };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree } = sandbox.__sTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

console.log("── the class has two methods, not one ──");
{
  check("`search` exists", typeof FileTree.prototype.search === "function");
  check("`searchFile` exists", typeof FileTree.prototype.searchFile === "function");
  check("they are different functions", FileTree.prototype.search !== FileTree.prototype.searchFile);
  // The arity is the giveaway: the tree's takes a query, the file's takes a context.
  check("`search` takes a query first", FileTree.prototype.search.length === 2, String(FileTree.prototype.search.length));
}

console.log("── the tree's search really searches ──");
{
  // A panel with a folder, a view and an index. `buildIndex` is stubbed to the index the walk
  // would have produced, so the assertion is about `search` and not about the filesystem.
  const v = Object.create(FileTree.prototype);
  const calls = [];
  Object.assign(v, {
    query: "", view: "tree", root: "/proj", showHidden: true, index: null, hits: null,
    searchSeq: 0, searching: false, cursor: "", scrollTo: null, ctx: { root: "/proj", on: null },
    current: () => true,
    notify() {},
  });
  const cx = { spawn(fn) { calls.push("spawn"); return fn(cx); }, notify() {} };
  // `buildIndex` is a module-level function, not a method, so it is replaced on the sandbox
  // after the fact by shadowing the name the compiled code closes over.
  sandbox.buildIndex = async () => ({ dirs: new Set(["docs"]), all: ["docs/spec.md", "src/a.ts", "readme.md"] });

  v.search("spec", cx);
  check("it does not answer synchronously with null", v.hits !== null || calls.includes("spawn"), JSON.stringify(v.hits));
  check("it starts the work", calls.includes("spawn"), calls.join(","));
}

console.log("── no folder, no search ──");
{
  const v = Object.create(FileTree.prototype);
  Object.assign(v, { query: "", view: "tree", root: null, hits: ["stale"], index: null, searchSeq: 0, ctx: null, notify() {} });
  const cx = { spawn() { throw new Error("must not spawn"); }, notify() {} };
  v.search("x", cx);
  check("a panel with no folder clears hits instead of walking null", v.hits === null, JSON.stringify(v.hits));
}

console.log("── the Changes view filters its own rows ──");
{
  const v = Object.create(FileTree.prototype);
  Object.assign(v, { query: "", view: "changes", root: "/p", hits: ["stale"], index: null, searchSeq: 0, ctx: {}, notify() {} });
  const cx = { spawn() { throw new Error("must not spawn"); }, notify() {} };
  v.search("x", cx);
  check("it does not walk the disk for a git status list", v.hits === null);
}

console.log("── an empty query is not a search ──");
{
  const v = Object.create(FileTree.prototype);
  Object.assign(v, { query: "", view: "tree", root: "/p", hits: ["stale"], index: null, searchSeq: 0, ctx: {}, notify() {} });
  const cx = { spawn() { throw new Error("must not spawn"); }, notify() {} };
  v.search("   ", cx);
  check("whitespace clears the filter", v.hits === null);
}

console.log("── searchFile still searches the open document ──");
{
  // The rename must not have changed what it does: matches are found in `this.code`'s text.
  const v = Object.create(FileTree.prototype);
  const f = { query: "ab", regex: false, word: false, cs: false, matches: [], count: 0, at: -1, error: null, to: "" };
  // `code` is a *getter* over `docs`/`active`, so it is given a document rather than assigned
  // (the same trap test-find hit). `selectMatch` is the next step; recording it keeps the
  // assertion about the *search*.
  const picked = [];
  const doc = { id: "d1", rel: "a.txt", code: { value: () => "ab ab ab", selected_range: () => null } };
  Object.assign(v, { find: f, docs: [doc], active: "d1", notify() {}, selectMatch: (_cx, _n) => picked.push(f.at) });
  const cx = { notify() {} };
  v.searchFile(cx, false);
  check("three matches in `ab ab ab`", f.count === 3, String(f.count));
  check("the first is at 0", f.matches[0]?.start === 0, JSON.stringify(f.matches[0]));
  check("it selects the first match", picked[0] === 0, JSON.stringify(picked));
  check("no error", f.error === null, String(f.error));
}

console.log("── searchFile keeps a literal query literal ──");
{
  const v = Object.create(FileTree.prototype);
  const f = { query: "a.b", regex: false, word: false, cs: false, matches: [], count: 0, at: -1, error: null, to: "" };
  const doc2 = { id: "d1", rel: "a.txt", code: { value: () => "a.b axb a.b", selected_range: () => null } };
  Object.assign(v, { find: f, docs: [doc2], active: "d1", notify() {}, selectMatch: () => {} });
  v.searchFile({ notify() {} }, false);
  check("`a.b` does not match `axb`", f.count === 2, String(f.count));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
