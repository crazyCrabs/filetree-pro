// Unit tests for the find bar's keyboard guard (spec 0069), against the real `key()` in
// main.js. The host imports are removed before evaluation; nothing is rendered.
//
// The bug these exist for: `key()` only knew about the tree's filter box (`typing`). The find
// bar has its own flag (`findTyping`) and only `Escape` read it, so every other letter fell
// through to the tree — typing `d` in the query ran `deleteSelected()` and opened the delete
// dialog for the file being searched.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__findTests = { FileTree };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree } = sandbox.__findTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

// A panel with a file open and the find bar up. Every method `key()` might call is replaced
// by a recorder, so "did the tree act on this key?" is a list of names rather than a guess.
function view(over = {}) {
  const v = Object.create(FileTree.prototype);
  const calls = [];
  Object.assign(v, {
    view: "tree",
    query: "",
    marks: new Set(),
    cursor: "a.txt",
    file: "a.txt",
    findOpen: true,
    findTyping: true,
    // The open document, as the accessors read it: `this.code` is a *getter* over `docs`, so
    // assigning `code` directly goes through the prototype's setter and lands nowhere. The
    // find branch asks for `this.code`, so the panel needs a real document to have a bar.
    docs: [{ id: "d1", rel: "a.txt", code: { value: () => "a.txt", selected_range: () => ({ start: 0, end: 0 }) } }],
    active: "d1",
    typing: false,
    commitTyping: false,
    editing: false,
    chg: {},
    rows: () => [],
    targets: () => [{ rel: "a.txt", dir: false }],
    deleteSelected: () => calls.push("delete"),
    newThing: () => calls.push("new"),
    move: () => calls.push("move"),
    save: () => calls.push("save"),
    requestClose: () => calls.push("closeTab"),
    closeFind: () => calls.push("closeFind"),
    openFind: () => calls.push("openFind"),
    undoLast: () => calls.push("undo"),
    putClipboard: () => calls.push("putClipboard"),
    paste: () => calls.push("paste"),
    clearSearch: () => calls.push("clearSearch"),
    setView: () => calls.push("setView"),
    show: () => calls.push("show"),
    toggle: () => calls.push("toggle"),
    openFile: () => calls.push("openFile"),
    handle: { focus: () => calls.push("panelFocus") },
    input: { focus: () => calls.push("treeInputFocus") },
    ...over,
  });
  const cx = {
    stop: false,
    stop_propagation() { this.stop = true; },
    notify() {},
    timer: { after() {} },
    spawn() {},
  };
  const press = (key, mods = {}) => {
    cx.stop = false;
    calls.length = 0;
    v.key({ key, modifiers: mods }, cx);
    return { calls, stopped: cx.stop };
  };
  return { v, press };
}

console.log("── while the find bar's input has the keyboard ──");
{
  const { press } = view();

  // The report itself: `d` must be a letter, not a delete.
  const d = press("d");
  check("`d` does not delete", !d.calls.includes("delete"), d.calls.join(","));
  check("`d` does nothing to the tree", d.calls.length === 0, d.calls.join(","));
  check("`d` is left for the input", d.stopped === false);

  for (const [key, what] of [["n", "new file"], ["j", "cursor down"], ["k", "cursor up"], ["/", "tree filter"], ["y", "copy path"], ["a", "send to agent"]]) {
    const r = press(key);
    check(`\`${key}\` does not run ${what}`, r.calls.length === 0, r.calls.join(","));
  }

  // The chords that act on the tree rather than on the query.
  check("`Ctrl+Z` is the text undo, not the panel's", !press("z", { control: true }).calls.includes("undo"));
  check("`Ctrl+C` does not copy the file's path", !press("c", { control: true }).calls.includes("putClipboard"));
  check("`Ctrl+X` does not cut the file", !press("x", { control: true }).calls.includes("putClipboard"));
  check("`Ctrl+V` does not paste into the folder", !press("v", { control: true }).calls.includes("paste"));
}

console.log("── the keys that keep their meaning with the bar open ──");
{
  check("`Ctrl+F` closes the bar", view().press("f", { control: true }).calls.includes("closeFind"));
  check("`Ctrl+W` still closes the tab", view().press("w", { control: true }).calls.includes("closeTab"));
  check("`Esc` closes the bar", view().press("escape").calls.includes("closeFind"));
  check("`Ctrl+S` still saves", view().press("s", { control: true }).calls.includes("save"));
}

console.log("── with the bar open but the input blurred ──");
{
  // A click on the tree leaves the bar drawn and `findTyping` false. The tree's keys are the
  // tree's again — the guard is the *input* having the keyboard, not the bar being open.
  const { press } = view({ findTyping: false });
  check("a blurred bar does not swallow `d`", press("d").calls.includes("delete"));
  check("a blurred bar does not swallow `n`", press("n").calls.includes("new"));
  // ...and a closed bar is not the guard either, even with a stale flag.
  const closed = view({ findOpen: false });
  check("a closed bar does not swallow `n`", closed.press("n").calls.includes("new"));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
