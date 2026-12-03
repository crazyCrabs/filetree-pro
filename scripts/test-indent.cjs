// Unit tests for `indentOf` (spec 0041), against the real function in main.js. The host
// imports are removed before evaluation; nothing of the view is needed, because this is a
// pure function over (name, text).
//
// What it decides: the editor's `tab_size` and `hard_tabs`. Get it wrong and a Makefile is
// drawn as if it were indented with spaces, which is a file that does not run.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__indentTests = { indentOf };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { indentOf } = sandbox.__indentTests;

let passed = 0, failed = 0;
function check(label, fn) {
  try { fn(); passed++; console.log(`ok   ${label}`); }
  catch (e) { failed++; console.log(`FAIL ${label}\n     ${e.message}`); }
}
// Field by field, not `deepStrictEqual`: the object was made inside the vm context, so its
// prototype is that realm's `Object.prototype` and a strict deep compare rejects it for
// that alone.
const shape = (r) => `${r.size}/${r.hard}`;
const eqAs = (label, name, text, size, hard) =>
  check(`${label} → ${size}${hard ? " tab" : " space"}`, () => {
    assert.equal(shape(indentOf(name, text)), `${size}/${hard}`);
  });
const eq = (name, text, size, hard) => eqAs(name, name, text, size, hard);

// ── a Makefile is a tab, whatever its text says ──────────────────────────────────────────
eq("Makefile", "all:\n\techo hi\n", 8, true);
eq("GNUmakefile", "all:\n\techo hi\n", 8, true);
eq("a.mk", "all:\n\techo hi\n", 8, true);
eq("a.make", "all:\n\techo hi\n", 8, true);
// The name wins over text that is plainly space-indented: a Makefile written with four
// spaces is already broken, and drawing it as 4 spaces would hide that.
eqAs("Makefile indented with spaces", "Makefile", "all:\n    echo hi\n    echo again\n", 8, true);
// …but a file merely *named* like one, with the word inside it, is not a Makefile.
eq("Makefile.ts", "const a = 1;\n    const b = 2;\n", 4, false);

// ── tab-indented text ────────────────────────────────────────────────────────────────────
eq("tab-indented .py", "def a():\n\tif x:\n\t\treturn 1\n", 8, true);
// Two tab lines and one space line: tabs win.
eq("mostly tabs", "a\n\tb\n\tc\n  d\n", 8, true);

// ── spaces: the common step, not the first one ───────────────────────────────────────────
eq("2-space", "function a() {\n  if (x) {\n    return 1;\n  }\n}\n", 2, false);
eq("4-space", "function a() {\n    if (x) {\n        return 1;\n    }\n}\n", 4, false);
eq("8-space", "if a:\n        b\n        c\n", 8, false);
// Three 4-space steps and one 2-space step: 4 is the file's style.
eq("4-space with one 2-space line", "a\n    b\n        c\n    d\n        e\n  f\n", 4, false);

// ── nothing to go on ─────────────────────────────────────────────────────────────────────
// 2 is the constructor's own default, so an unknown file behaves as it did before 0041.
eq("empty", "", 2, false);
eq("one line", "const a = 1;\n", 2, false);
eq("all at one level", "a\n  b\n  c\n", 2, false);
eq("blank lines only", "\n\n   \n\n", 2, false);

// ── the first 2000 lines decide ──────────────────────────────────────────────────────────
check("the head decides, not the tail", () => {
  const head = Array.from({ length: 2000 }, (_, i) => (i % 2 ? "    x" : "x")).join("\n");
  const tail = Array.from({ length: 500 }, (_, i) => (i % 2 ? "  y" : "y")).join("\n");
  assert.equal(shape(indentOf("a.ts", head + "\n" + tail)), "4/false");
});
check("a tab file after line 2000 is still a space file", () => {
  const head = Array.from({ length: 2000 }, (_, i) => (i % 2 ? "    x" : "x")).join("\n");
  const tail = Array.from({ length: 10 }, () => "\tz").join("\n");
  assert.equal(shape(indentOf("a.ts", head + "\n" + tail)), "4/false");
});

// ── a name that is not a string, and no name at all ──────────────────────────────────────
check("no name", () => assert.equal(shape(indentOf(undefined, "a\n    b\n")), "4/false"));
check("null name", () => assert.equal(shape(indentOf(null, "a\n    b\n")), "4/false"));

// ── CRLF is the same file ────────────────────────────────────────────────────────────────
check("CRLF indents the same as LF", () => {
  assert.equal(shape(indentOf("a.ts", "a\r\n    b\r\n        c\r\n")), "4/false");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
