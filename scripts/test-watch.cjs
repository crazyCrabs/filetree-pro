// Unit tests for the disk-change decision (spec 0043), against the real functions in main.js.
// The host imports are removed before evaluation; nothing of the view is needed, because both
// functions are pure.
//
// What it decides: whether an open document should take the disk's text, ask the person, or do
// nothing. Get it wrong and either an agent's rewrite is silently overwritten by the panel's
// stale copy, or the panel raises a notice about its own save.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__watchTests = { noticeFor, docsInBatch, relTo };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { noticeFor, docsInBatch, relTo } = sandbox.__watchTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

// A document shaped like the ones `show()` builds. Only the fields the two functions read.
const doc = (over = {}) => ({
  id: "x", rel: "a.ts", fileRev: null, base: "one", text: "one",
  dirty: false, saving: false, img: null, md: null, ...over,
});

// ── noticeFor: the decision ──────────────────────────────────────────────────────────────
check("same text is nothing to do", noticeFor(doc(), "one") === null);
check("a missing read is nothing to do", noticeFor(doc(), null) === null);
check("a clean document reloads", noticeFor(doc(), "two") === "reload");
check("a dirty document asks", noticeFor(doc({ dirty: true }), "two") === "changed");
// A save writes the file and the watch reports it. `base` already equals the new text by then,
// so the read matches — but a batch that lands mid-write must not raise a notice either.
check("a document being saved is skipped", noticeFor(doc({ dirty: true, saving: true }), "two") === null);
check("a commit's version is skipped", noticeFor(doc({ fileRev: "abc123", dirty: true }), "two") === null);
check("a truncated read is skipped", noticeFor(doc({ base: null }), "two") === null);
check("a remote folder is skipped", noticeFor(doc({ base: null, dirty: true }), "two") === null);
check("no document is fine", noticeFor(null, "two") === null);
// The dirty flag is what separates the two, so a document that went clean by saving must reload
// rather than ask.
check("a document saved since is clean again", noticeFor(doc({ dirty: false, base: "two" }), "two") === null);
check("dirty with the same base still asks", noticeFor(doc({ dirty: true, base: "one" }), "two") === "changed");

// ── docsInBatch: which documents a batch is about ────────────────────────────────────────
const root = "C:/proj";
const docs = [
  doc({ id: "a", rel: "a.ts" }),
  doc({ id: "b", rel: "src/b.ts" }),
  doc({ id: "c", rel: "src/c.ts" }),
  doc({ id: "d", rel: "rev.ts", fileRev: "abc123" }),
  doc({ id: "e", rel: "big.ts", base: null }),
  doc({ id: "f", rel: "pic.png", base: null, img: { src: "x" } }),
];
const ids = (list) => list.map((d) => d.id).join(",");
const abs = (rel) => `${root}/${rel}`;

check("one path picks one document", ids(docsInBatch(docs, root, [abs("a.ts")])) === "a");
check("several paths pick several", ids(docsInBatch(docs, root, [abs("a.ts"), abs("src/b.ts")])) === "a,b");
check("a path with no open document picks nothing", docsInBatch(docs, root, [abs("nope.ts")]).length === 0);
check("a commit's version is skipped", ids(docsInBatch(docs, root, [abs("rev.ts")])) === "");
check("a truncated read is skipped", ids(docsInBatch(docs, root, [abs("big.ts")])) === "");
// An image has no `base` because it never went through the text read; it still has to be
// re-staged, or a changed picture is never noticed.
check("an image is picked despite having no base", ids(docsInBatch(docs, root, [abs("pic.png")])) === "f");
check("a .git path is skipped", docsInBatch(docs, root, [`${root}/.git/index`]).length === 0);
check("a path outside the folder is skipped", docsInBatch(docs, root, ["C:/elsewhere/a.ts"]).length === 0);
check("an empty batch is empty", docsInBatch(docs, root, []).length === 0);
check("the root itself is not a document", docsInBatch(docs, root, [root]).length === 0);
check("a batch keeps the strip's order", ids(docsInBatch(docs, root, [abs("src/c.ts"), abs("a.ts")])) === "a,c");

// ── the path matching is `relTo`'s, so its folding applies ───────────────────────────────
// The watch reports Windows paths in their long form and the clipboard reports another case.
// Both are the same file, and `relTo` is what makes them one — this checks the two functions
// agree rather than re-testing `relTo`.
check("a long-form watch path matches", relTo(root, "\\\\?\\C:\\proj\\a.ts") === "a.ts");
check("a differently-cased path matches", ids(docsInBatch(docs, root, ["C:/PROJ/A.TS"])) === "a",
  ids(docsInBatch(docs, root, ["C:/PROJ/A.TS"])));
check("a backslash path matches", ids(docsInBatch(docs, root, ["C:\\proj\\src\\b.ts"])) === "b",
  ids(docsInBatch(docs, root, ["C:\\proj\\src\\b.ts"])));

// A POSIX folder must not fold case: `A.ts` and `a.ts` are two files there.
{
  const posix = [doc({ id: "up", rel: "A.ts" }), doc({ id: "low", rel: "a.ts" })];
  check("a POSIX folder keeps case apart", ids(docsInBatch(posix, "/home/u/p", ["/home/u/p/a.ts"])) === "low",
    ids(docsInBatch(posix, "/home/u/p", ["/home/u/p/a.ts"])));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
