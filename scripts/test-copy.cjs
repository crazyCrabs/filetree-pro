// Unit tests for copying text out of the preview (spec 0068), against the real functions in
// main.js. The host imports are removed before evaluation; the view is not rendered, because
// what can go wrong here is the *geometry* and the *selection source*, not the drawing.
//
// Two bugs these exist for. The first: every press in the panel moved the keyboard to the
// panel root, which blurred the editor and ended the drag — so a selection could be made by
// double-click and then not copied, and a drag selected nothing at all. The second: the
// region that counts as "the text" is arithmetic over two layouts, and getting it wrong in
// the narrow one means a press on the tree half leaves the tree's keys dead.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__copyTests = { FileTree, inTextArea, SPLIT_MIN, TREE_SHARE };\n";

const sandbox = { View: class View {}, window: () => ({ platform: "windows" }), settings: () => ({ zoom: 1 }), frameLook: () => ({ header: 40, radius: 8 }) };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, inTextArea, SPLIT_MIN, TREE_SHARE } = sandbox.__copyTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

const view = () => Object.create(FileTree.prototype);

console.log("── inTextArea: the wide layout ──");
{
  // 800px wide, two columns: the tree takes 40%, the file the rest. `split` is where the
  // file half starts.
  const split = Math.round((800 - 1) * TREE_SHARE);
  const box = { x: 0, y: 0, w: 800, h: 600, wide: true, split };
  check("a point in the file half is text", inTextArea(split + 20, 300, box));
  check("a point just inside the split is text", inTextArea(split, 300, box));
  check("a point just left of the split is not", !inTextArea(split - 1, 300, box));
  check("the tree half is not text", !inTextArea(20, 300, box));
  check("above the panel is not text", !inTextArea(split + 20, -1, box));
  check("below the panel is not text", !inTextArea(split + 20, 600, box));
  check("past the right edge is not text", !inTextArea(800, 300, box));
  check("the last column is text", inTextArea(799, 300, box));
}

console.log("── inTextArea: the narrow layout ──");
{
  // The tree is on top and the file below it, so the split is a *height*.
  const box = { x: 0, y: 0, w: 320, h: 800, wide: false, split: 300 };
  check("below the split is text", inTextArea(160, 320, box));
  check("just below the split is text", inTextArea(160, 300, box));
  check("just above the split is not", !inTextArea(160, 299, box));
  check("the tree on top is not text", !inTextArea(160, 100, box));
  check("the whole width is text once below it", inTextArea(2, 400, box) && inTextArea(318, 400, box));
}

console.log("── inTextArea: degenerate boxes ──");
{
  check("a zero-width box is never text", !inTextArea(0, 0, { x: 0, y: 0, w: 0, h: 600, wide: true, split: 0 }));
  check("a zero-height box is never text", !inTextArea(0, 0, { x: 0, y: 0, w: 800, h: 0, wide: true, split: 0 }));
  check("a missing box is never text", !inTextArea(0, 0, null));
  check("a missing box is not text either (undefined)", !inTextArea(0, 0, undefined));
}

console.log("── textRegion: which half the press was in ──");
{
  // `file` is a getter over `docs`/`active`, so a view with a file is set up the way the
  // panel sets it up rather than by assigning the getter.
  const withFile = () => {
    const v = view();
    v.active = "d1";
    v.docs = [{ id: "d1", rel: "a.txt", code: null }];
    v.treeH = 0;
    return v;
  };

  // With no file open there is no text to be in, whatever the coordinates say: the tree is
  // the whole body, and a press on it must keep putting the keyboard on the panel.
  const v = view();
  v.active = null; v.docs = []; v.width = 800; v.height = 600; v.treeH = 0;
  check("no file, no text region", !v.textRegion({ x: 700, y: 300 }));

  // A file open, wide: the right-hand column is the text.
  const w = withFile();
  w.width = 800; w.height = 600;
  check("wide: the right half is text", w.textRegion({ x: 700, y: 300 }));
  check("wide: the left half is not", !w.textRegion({ x: 20, y: 300 }));

  // A file open, narrow: the lower half is the text. `treePxAt` is the split.
  const n = withFile();
  n.width = 320; n.height = 800;
  const split = n.treePxAt(0);
  check("narrow: below the split is text", n.textRegion({ x: 160, y: split + 40 }));
  check("narrow: above the split is not", !n.textRegion({ x: 160, y: split - 40 }));
}

console.log("── selectedText: the two views ──");
{
  // The source view answers from its `EditorState`'s range.
  const v = view();
  v.active = "d1";
  v.docs = [{ id: "d1", code: { value: () => "hello world", selected_range: () => ({ start: 6, end: 11 }) } }];
  check("a source selection is the slice", v.selectedText() === "world", v.selectedText());

  // A collapsed caret is not a selection: copying it would put an empty string on the
  // clipboard and silently replace whatever was there.
  const c = view();
  c.active = "d1";
  c.docs = [{ id: "d1", code: { value: () => "hello", selected_range: () => ({ start: 2, end: 2 }) } }];
  check("a caret is not a selection", c.selectedText() === "", c.selectedText());

  // The rendered Markdown view answers from what `on_selection_change` reported.
  const m = view();
  m.active = "d1";
  m.docs = [{ id: "d1", code: null }];
  m.mdSel = { text: "a sentence" };
  check("a rendered selection is its text", m.selectedText() === "a sentence", m.selectedText());
  m.mdSel = null;
  check("a cleared rendered selection is empty", m.selectedText() === "", m.selectedText());

  // No document at all.
  const e = view();
  e.active = null; e.docs = [];
  check("no document means no text", e.selectedText() === "", e.selectedText());
}

console.log("── copySelection: writes only when there is something ──");
{
  const made = [];
  const cx = { write_to_clipboard: (t) => made.push(t) };

  const v = view();
  v.active = "d1";
  v.docs = [{ id: "d1", code: { value: () => "hello world", selected_range: () => ({ start: 0, end: 5 }) } }];
  check("a selection copies and answers true", v.copySelection(cx) === true);
  check("the clipboard got the slice", made.join("|") === "hello", made.join("|"));

  // Nothing selected: the answer is false and the clipboard is untouched. The untouched part
  // matters — an empty write would clear whatever the person had copied before.
  const n = view();
  n.active = "d1";
  n.docs = [{ id: "d1", code: { value: () => "hello", selected_range: () => ({ start: 1, end: 1 }) } }];
  const before = made.length;
  check("no selection answers false", n.copySelection(cx) === false);
  check("no selection writes nothing", made.length === before, String(made.length));
}

console.log("── selectAll ──");
{
  let range = null;
  const v = view();
  v.active = "d1";
  v.docs = [{ id: "d1", code: { value: () => "abcdef", set_selected_range: (r) => { range = r; } } }];
  // The editor paints a selection only while it has the keyboard, and the popup just took it
  // (spec 0069). Since 0072 the direct call is the first move and `focusEditorSoon` is only
  // the fallback; the fallback is recorded rather than run, since it is a timer chain.
  let focused = 0, direct = 0, order = [];
  v.docs[0].code.focus = () => { direct++; order.push("code"); };
  v.focusEditorSoon = () => { focused++; order.push("handle"); };
  // `timer.after` is how the fallback is deferred; run it at once so the test sees the result.
  const cx = { notify() {}, timer: { after: (_ms, fn) => fn(cx) } };
  v.editing = false;
  v.selectAll(cx);
  check("the whole document is selected", range && range.start === 0 && range.end === 6, JSON.stringify(range));
  // Spec 0072: the direct call must come first, or the tree half takes the focus ring before
  // the text does — the "it selects the left box first" report.
  check("the editor is focused directly", direct === 1, String(direct));
  check("the direct focus comes before any handle focus", order[0] === "code", order.join(","));
  // `editing` never became true in this stub, so the fallback ran. That is the dialog case.
  check("an editor that did not take focus falls back", focused === 1, String(focused));

  // The common case: the editor took the keyboard, so the two-step must not run at all. Its
  // first step is `handle.focus()`, which is what lit the tree up.
  const ok = view();
  ok.active = "d1";
  let okRange = null, okFallback = 0;
  ok.docs = [{ id: "d1", code: {
    value: () => "abcdef",
    set_selected_range: (r) => { okRange = r; },
    focus: () => { ok.editing = true; },
  } }];
  ok.editing = false;
  ok.focusEditorSoon = () => { okFallback++; };
  ok.selectAll(cx);
  check("a focused editor selects the document", okRange && okRange.end === 6, JSON.stringify(okRange));
  check("a focused editor never reaches the two-step", okFallback === 0, String(okFallback));

  // The rendered view keeps its source in `md`, not `text` — `openDoc` returns before
  // building an editor, so `text` is null for a Markdown file shown rendered. `selectAll`
  // still answers for it, and it must read the right field.
  const m = view();
  m.active = "d1";
  m.docs = [{ id: "d1", code: null, md: "# heading\n\nbody", text: null }];
  let mdFocused = 0;
  m.focusEditorSoon = () => { mdFocused++; };
  m.selectAll(cx);
  check("the rendered view reads `md`, not `text`", m.mdSel?.text === "# heading\n\nbody", String(m.mdSel?.text));
  // There is no editor there to focus, and the row does not exist in that view.
  check("the rendered view asks for no keyboard", mdFocused === 0, String(mdFocused));
}

console.log("── the text menu's rows ──");
{
  const rows = (m) => view().menuRows({ text: true, ...m });
  const copy = rows({ hasSel: true, source: true });
  check("three rows for a source file", copy.length === 3, copy.map((r) => r.id).join(","));
  check("copy is live with a selection", copy.find((r) => r.id === "t-copy").on === true);
  check("the rows are copy, all, find", copy.map((r) => r.id).join(",") === "t-copy,t-all,t-find", copy.map((r) => r.id).join(","));

  // `Copy` sends the snapshot, not a live read: by the time the row is pressed the `TextView`
  // has lost its keyboard and reported `on_selection_change(null)`, so a live read would copy
  // nothing. This is the bug the snapshot exists for.
  const snap = rows({ hasSel: true, source: false, picked: "a sentence" });
  check("copy carries the snapshot text", snap[0].label === "Copy" && snap.length === 1, snap.map((r) => r.id).join(","));

  // Nothing selected: `Copy` is **dim, not absent**. The row is how the gesture is found, and
  // a menu whose rows move under the pointer is worse than a dim one.
  const dim = rows({ hasSel: false, source: true });
  check("copy is dim with no selection", dim.find((r) => r.id === "t-copy").on === false);
  check("the dim menu still has three rows", dim.length === 3, String(dim.length));

  // The rendered Markdown view gets `Copy` alone: `TextView` has no `set_selected_range`, so
  // a "Select all" row there would name something it cannot do. The row is absent, not dead.
  const md = rows({ hasSel: true, source: false });
  check("no find row in the rendered view", !md.some((r) => r.id === "t-find"), md.map((r) => r.id).join(","));
  check("no select-all row in the rendered view", !md.some((r) => r.id === "t-all"), md.map((r) => r.id).join(","));
  check("one row in the rendered view", md.length === 1, String(md.length));
}

console.log("── a menu press is acted on at once, not on the next tick (spec 0072) ──");
{
  // `textMenuAct` is what both paths call, so the assertion is that it does the three acts and
  // redraws — the timer/`render` plumbing around it is what 0072 changed.
  const v = view();
  v.active = "d1";
  let range = null;
  v.docs = [{ id: "d1", code: {
    value: () => "abcdef",
    set_selected_range: (r) => { range = r; },
    focus: () => { v.editing = true; },
  } }];
  let notified = 0;
  const cx = { notify: () => notified++, timer: { after: () => {} } };
  v.textMenuAct({ act: "all", n: 1 }, cx);
  check("`all` selects the whole document", range && range.end === 6, JSON.stringify(range));
  check("`all` redraws", notified >= 1, String(notified));

  // `copy` writes the snapshot and nothing else — it needs no focus, which is why 0072 left it
  // alone while `all` had to take the keyboard.
  const c = view();
  const wrote = [];
  const ccx = { notify() {}, write_to_clipboard: (t) => wrote.push(t), timer: { after: () => {} } };
  c.textMenuAct({ act: "copy", text: "a sentence", n: 2 }, ccx);
  check("`copy` writes the snapshot", wrote.join("|") === "a sentence", wrote.join("|"));

  // An empty snapshot writes nothing: an empty write would clear whatever was copied before.
  const empty = [];
  c.textMenuAct({ act: "copy", text: "", n: 3 }, { notify() {}, write_to_clipboard: (t) => empty.push(t), timer: { after: () => {} } });
  check("an empty snapshot writes nothing", empty.length === 0, String(empty.length));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
