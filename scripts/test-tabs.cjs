// Unit tests for closing tabs, against the real methods in main.js. The host imports are
// removed before evaluation, and the view is built by hand with only the fields these
// methods touch — the point is to exercise the shipped code, not a copy of it.
//
// The bug these exist for (spec 0038): closing a **background** tab left `active = null`
// while its siblings were still open, so `doc()` answered null and the panel drew nothing.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__tabTests = { FileTree };\n";

const sandbox = { View: class View {} };
// `buildEditor` (spec 0041) needs the three host pieces it reads. They are recorded rather
// than faked: the assertions are about *what the constructor was asked for*, so the stub
// keeps the last options object and the test reads it.
sandbox.__calls = [];
sandbox.theme = () => ({ ansi1: "a1", ansi2: "a2", ansi3: "a3", ansi4: "a4", ansi5: "a5", ansi6: "a6", dim: "d" });
sandbox.settings = () => ({ font_family: "Mono", font_size: 13 });
sandbox.EditorState = { new: (o) => { sandbox.__calls.push(o); return { on() {}, value: () => o.value, release() {} }; } };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree } = sandbox.__tabTests;

// A view with the strip and the two accessors the close path reads. `FileTree.prototype`
// supplies `closeDoc`, `closePreview` and `closeTab` themselves.
function view(rels, activeRel) {
  const docs = rels.map((rel) => ({
    id: FileTree.idOf(null, rel), rel, code: null, dirty: false, temporary: false, pinned: false,
  }));
  const v = Object.create(FileTree.prototype);
  Object.assign(v, {
    docs,
    active: activeRel === null ? null : FileTree.idOf(null, activeRel),
    draftAt: null, draftSeq: 0,
    findOpen: false,
    find: { matches: [], at: -1, error: null, count: 0 },
    released: [], notified: 0, closed: 0,
    // The draft is not what is under test; only that it is asked for.
    flushDraft() {},
    draftFor() { return null; },
    afterClose() { this.closed++; FileTree.prototype.afterClose.call(this); },
    notify() { this.notified++; },
  });
  // Every document gets a stub editor so `release` can be observed.
  for (const d of docs) d.code = { release: () => v.released.push(d.rel) };
  return v;
}

const relOf = (v) => v.docs.find((d) => d.id === v.active)?.rel ?? null;
const cx = { notify() {} };
let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

// 1. Closing a background tab keeps the active document and its editor.
{
  const v = view(["a", "b", "c"], "b");
  v.closeTab(v.docs[0].id, cx);
  check("background close keeps active", relOf(v) === "b", "got " + relOf(v));
  check("background close removes exactly one", v.docs.length === 2);
  check("background close releases only the closed tab", v.released.join(",") === "a", v.released.join(","));
  check("background close never leaves a doc with no active one", !(v.docs.length && v.active === null));
}

// 2. Closing the active tab picks the one that took its place.
{
  const v = view(["a", "b", "c"], "b");
  v.closeTab(v.active, cx);
  check("active close takes the tab that moved in", relOf(v) === "c", "got " + relOf(v));
}

// 3. Closing the active last tab falls back to the new last.
{
  const v = view(["a", "b"], "b");
  v.closeTab(v.active, cx);
  check("closing the last tab picks the one before it", relOf(v) === "a", "got " + relOf(v));
}

// 4. Closing the only tab empties the strip and returns to the tree.
{
  const v = view(["a"], "a");
  v.closeTab(v.active, cx);
  check("closing the only tab leaves nothing active", v.active === null);
  check("closing the only tab empties docs", v.docs.length === 0);
  check("closing the only tab calls afterClose", v.closed === 1);
}

// 5. Closing every tab ends empty, and no editor is released twice.
{
  const v = view(["a", "b", "c"], "a");
  let guard = 0;
  while (v.docs.length && guard++ < 10) {
    check(`step ${guard}: docs and active agree`, (v.docs.length === 0) === (v.active === null),
      `docs=${v.docs.length} active=${v.active}`);
    v.closeTab(v.active, cx);
  }
  check("all tabs closed", v.docs.length === 0);
  check("no editor released twice", new Set(v.released).size === v.released.length, v.released.join(","));
  check("every editor released exactly once", v.released.length === 3, v.released.join(","));
}

// 6. A background close followed by the active one still ends empty.
{
  const v = view(["a", "b"], "a");
  v.closeTab(v.docs[1].id, cx);
  check("after background close one doc remains", v.docs.length === 1);
  check("after background close active survives", relOf(v) === "a", "got " + relOf(v));
  v.closeTab(v.active, cx);
  check("then closing it empties the strip", v.docs.length === 0 && v.active === null);
}

// 7. The active id is the one `doc()` resolves, at every step — the invariant the host
//    error was really about.
{
  const v = view(["a", "b"], "b");
  v.closeTab(v.docs[0].id, cx);
  check("doc() resolves the survivor", v.doc()?.rel === "b", String(v.doc()?.rel));
  check("the survivor's editor is not the released one", v.released.join(",") === "a");
}

// ── 8. A re-mount rebuilds the editors (spec 0040) ───────────────────────────────────────
// The host releases every state the previous script instance made, so a carried document
// arrives holding a state this mount did not build. Rendering it is exactly the reported
// crash. These use the real `rehydrate` / `buildEditor`.
//
// **A liveness check is not the test.** The host mounts the new view *before* it tears the
// old one down, so at `init` the old states still answer; measured, they all went dead
// between `init` and the first `render` (3 ms). What decides is `doc.editor !== mountId`.
{
  // A view whose editor factory records what it was asked to build.
  const remount = (docs, mountId = 2) => {
    const v = Object.create(FileTree.prototype);
    Object.assign(v, {
      docs, active: docs[0]?.id ?? null, on: null, root: "/r", mountId,
      ctx: { key: "k", root: "/r", on: null },
      editing: false, draftAt: null, draftSeq: 0,
      find: { matches: [], at: -1, error: null, count: 0 },
      flushDraft() {}, queueDraft() {}, draftFor() { return null; },
      notified: 0,
      built: [], reopened: [],
      buildEditor(doc, text) { this.built.push({ rel: doc.rel, text }); doc.text = text; doc.editor = this.mountId; doc.code = liveState(text); return doc.code; },
      openDoc(doc) { this.reopened.push(doc.rel); },
    });
    return v;
  };
  // A state that answers like a live one.
  const liveState = (text) => ({ _v: text, released: false, value() { if (this.released) throw new Error("this editor state has been released and can no longer be rendered"); return this._v; }, release() { this.released = true; return true; } });

  check("alive() says no to a released state", FileTree.alive(liveState("x")) === true);
  const dead = liveState("x"); dead.release();
  check("alive() says no to a released one", FileTree.alive(dead) === false);
  check("alive() says no to no state", FileTree.alive(null) === false);

  // The reported case: three tabs carried over from mount 1, all stamped `editor: 1`.
  {
    const docs = ["a.txt", "b.txt", "c.txt"].map((rel) => ({
      id: FileTree.idOf(null, rel), rel, code: liveState("text of " + rel), text: "text of " + rel,
      editor: 1, md: null, img: null, error: null, base: "x", dirty: false, temporary: false, pinned: false,
    }));
    const v = remount(docs);
    v.rehydrate(cx);
    check("every carried tab is rebuilt", v.built.length === 3, JSON.stringify(v.built.map((b) => b.rel)));
    check("the rebuilt editor keeps the text that was typed", v.built.every((b, i) => b.text === docs[i].text), JSON.stringify(v.built.map((b) => b.text)));
    check("each rebuilt tab is stamped with this mount", docs.every((d) => d.editor === 2));
    check("nothing was re-read from disk", v.reopened.length === 0, v.reopened.join(","));
  }

  // The trap this replaced: a state that still *answers* at `init` is rebuilt anyway,
  // because it belongs to an earlier mount and the host frees it before the first frame.
  {
    const docs = [{ id: FileTree.idOf(null, "a.txt"), rel: "a.txt", code: liveState("still answers"), text: "still answers",
      editor: 1, md: null, img: null, error: null, base: "x", dirty: false, temporary: false, pinned: false }];
    const v = remount(docs);
    check("the carried state answers before the rebuild", FileTree.alive(docs[0].code) === true);
    v.rehydrate(cx);
    check("a live state from an earlier mount is still rebuilt", v.built.length === 1, String(v.built.length));
    check("its text is kept", v.built[0].text === "still answers");
  }

  // A state this mount already built is left alone: rebuilding it would throw away the undo
  // history for nothing.
  {
    const s = liveState("kept");
    const docs = [{ id: FileTree.idOf(null, "a.txt"), rel: "a.txt", code: s, text: "kept",
      editor: 2, md: null, img: null, error: null, base: "kept", dirty: false, temporary: false, pinned: false }];
    const v = remount(docs);
    v.rehydrate(cx);
    check("an editor this mount built is not rebuilt", v.built.length === 0);
    check("an editor this mount built is the same object", docs[0].code === s);
  }

  // A document whose read was still in flight has no text, and the task that would have
  // filled it belonged to the mount that went away, so it has to be read again.
  {
    const docs = [{ id: FileTree.idOf(null, "a.txt"), rel: "a.txt", code: liveState(""), text: null,
      editor: 1, md: null, img: null, error: null, base: null, dirty: false, temporary: false, pinned: false }];
    const v = remount(docs);
    v.rehydrate(cx);
    check("a tab with no text is read again", v.reopened.join(",") === "a.txt", v.reopened.join(","));
    check("a tab with no text is not rebuilt from nothing", v.built.length === 0);
  }

  // An image and a rendered Markdown document never had an editor, so there is nothing to
  // rebuild and asking for one would draw a text pane over the picture.
  {
    const docs = [
      { id: FileTree.idOf(null, "a.png"), rel: "a.png", code: null, text: null, editor: 0, md: null, img: { src: "x" }, error: null, base: null, dirty: false, temporary: false, pinned: false },
      { id: FileTree.idOf(null, "b.md"), rel: "b.md", code: null, text: null, editor: 0, md: "# hi", img: null, error: null, base: null, dirty: false, temporary: false, pinned: false },
    ];
    const v = remount(docs);
    v.rehydrate(cx);
    check("an image is not rebuilt as text", v.built.length === 0);
    check("a rendered Markdown page is not rebuilt as text", v.built.length === 0);
  }
}

// ── 9. The editor is built with the settings and the file's own indentation (spec 0041) ────
// `buildEditor` is the only place an `EditorState` is made, so what it passes *is* how every
// file looks. These call the real method with the host stubbed.
{
  const build = (rel, text, wrap) => {
    const v = Object.create(FileTree.prototype);
    Object.assign(v, {
      mountId: 7, wrap, active: "x", docs: [], editing: false,
      flushDraft() {}, queueDraft() {},
    });
    const doc = { id: "x", rel, text: null, base: "b", code: null, editor: 0, dirty: false, temporary: false };
    sandbox.__calls.length = 0;
    v.buildEditor(doc, text);
    return { doc, opts: sandbox.__calls.at(-1) };
  };

  const ts = "function a() {\n    if (x) {\n        return 1;\n    }\n}\n";
  const four = build("a.ts", ts, true);
  check("soft_wrap comes from the preference", four.opts.soft_wrap === true);
  check("tab_size comes from the file", four.opts.tab_size === 4);
  check("hard_tabs is false for spaces", four.opts.hard_tabs === false);
  check("font_size comes from settings, not the literal 12", four.opts.font_size === 13, String(four.opts.font_size));
  check("the font family is settings'", four.opts.font_family === "Mono");
  check("Markdown syntax keys are passed too", four.opts.syntax.heading === "a5" && four.opts.syntax.quote === "d");
  check("the document keeps the text for a re-mount", four.doc.text === ts);
  check("the editor is stamped with this mount", four.doc.editor === 7);

  const off = build("a.ts", ts, false);
  check("wrap off reaches the constructor", off.opts.soft_wrap === false);

  const make = build("Makefile", "all:\n\techo hi\n", true);
  check("a Makefile gets a tab indent", make.opts.tab_size === 8 && make.opts.hard_tabs === true,
    `${make.opts.tab_size}/${make.opts.hard_tabs}`);

  const py = build("a.py", "def a():\n\tif x:\n\t\treturn 1\n", true);
  check("a tab-indented file gets hard tabs", py.opts.hard_tabs === true && py.opts.tab_size === 8,
    `${py.opts.tab_size}/${py.opts.hard_tabs}`);

  const readOnly = build("a.ts", ts, true);
  check("readonly still follows base === null", readOnly.opts.readonly === false);
  const committed = (() => {
    const v = Object.create(FileTree.prototype);
    Object.assign(v, { mountId: 7, wrap: true, active: "x", docs: [], editing: false, flushDraft() {}, queueDraft() {} });
    const doc = { id: "x", rel: "a.ts", text: null, base: null, code: null, editor: 0, dirty: false, temporary: false };
    sandbox.__calls.length = 0;
    v.buildEditor(doc, ts);
    return sandbox.__calls.at(-1);
  })();
  check("a commit's version is still read-only", committed.readonly === true);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
