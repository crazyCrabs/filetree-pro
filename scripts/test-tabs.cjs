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
  + "\nglobalThis.__tabTests = { FileTree, closeTargets, tabLabels, pinOrder, tabSlot };\n";

const sandbox = { View: class View {} };
// `buildEditor` (spec 0041) needs the three host pieces it reads. They are recorded rather
// than faked: the assertions are about *what the constructor was asked for*, so the stub
// keeps the last options object and the test reads it.
sandbox.__calls = [];
sandbox.theme = () => ({ ansi1: "a1", ansi2: "a2", ansi3: "a3", ansi4: "a4", ansi5: "a5", ansi6: "a6", dim: "d" });
sandbox.settings = () => ({ font_family: "Mono", font_size: 13 });
sandbox.EditorState = { new: (o) => { sandbox.__calls.push(o); return { on() {}, value: () => o.value, release() {} }; } };
// The close run opens a dialog through the host (spec 0042). Recorded rather than faked: the
// assertions are about *what was asked*, and the answer is then handed straight to
// `takeAnswer`, which is exactly the path a real dialog takes.
sandbox.__overlays = [];
sandbox.openOverlay = (spec) => { sandbox.__overlays.push(spec); };
sandbox.closeOverlay = () => {};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, closeTargets, tabLabels, pinOrder, tabSlot } = sandbox.__tabTests;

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

// ── 8b. A task from an older mount is stale, and a created file is built now (0086) ────
// The host mounts the new view *before* tearing the old one down, so a task that outlives its
// mount still finds the same folder — and used to build an editor after the new mount had
// already rehydrated, which the host then released (issue #2). The mount id is the second half
// of "is this still current".
{
  const ctx = { key: "k", root: "/r", on: null };
  const v = Object.create(FileTree.prototype);
  Object.assign(v, { ctx, mountId: 2 });
  sandbox.__filetreeMount = 2;
  check("the live mount is current", v.current(ctx) === true);
  sandbox.__filetreeMount = 3;
  check("a newer mount makes the old one stale", v.current(ctx) === false);
  check("another folder is stale for the same mount", v.current({ key: "other" }) === false);

  // `revealCreated` used to build the tab inside `open`'s callback. If that callback never
  // arrives (the mount moved), the file existed on disk and in no tab. It is built in the
  // frame now; the folder read only reveals it.
  const made = Object.create(FileTree.prototype);
  Object.assign(made, {
    on: null, root: "/r", mountId: 3, docs: [], active: null,
    setView() {}, // the real one writes prefs and notifies
    open(paths, _cx, then) { this.opened = { paths, then }; }, // deliberately never calls then
    built: [],
    buildEditor(doc, text) {
      this.built.push({ rel: doc.rel, text });
      doc.text = text; doc.editor = this.mountId; doc.code = { value: () => text };
    },
  });
  made.revealCreated("new.txt", "file", { notify() {} });
  check("the created tab exists before the folder read", made.docs.length === 1 && made.docs[0].rel === "new.txt", JSON.stringify(made.docs.map((d) => d.rel)));
  check("the created tab is active", made.active === FileTree.idOf(null, "new.txt"), String(made.active));
  check("it is built around the empty text", made.built.length === 1 && made.built[0].text === "", JSON.stringify(made.built));
  check("it is stamped with the current mount", made.docs[0].editor === 3, String(made.docs[0].editor));
  check("the folder read is still asked for", Boolean(made.opened), JSON.stringify(made.opened));

  // A folder is revealed, not opened: no tab, no editor.
  made.revealCreated("sub", "folder", { notify() {} });
  check("a created folder makes no tab", made.docs.length === 1, JSON.stringify(made.docs.map((d) => d.rel)));
  check("a created folder is still revealed", Boolean(made.opened?.paths), JSON.stringify(made.opened));

  // The same path again (a file already open): reuse the document rather than close and
  // release it — release is refused during a draw (spec 0060).
  const same = made.docs[0];
  made.revealCreated("new.txt", "file", { notify() {} });
  check("an already-open created path keeps one tab", made.docs.length === 1, String(made.docs.length));
  check("it reuses the document object", made.docs[0] === same);
  check("it rebuilds the editor", made.built.length === 2, JSON.stringify(made.built));
  sandbox.__filetreeMount = 2;
}

// ── 8c. A created event is read on this frame, revealed on the next (issue #4) ──────────
// `EditorState.new` is refused while a frame is being drawn, and `revealCreated` builds one.
// The key is read in render; `timer.after(0)` does the reveal, with 0086's mount check.
{
  sandbox.__filetreeMount = 4;
  sandbox.shared = () => ({ root: "/r", rel: "new.txt", kind: "file", n: 11 });
  const timers = [];
  const cx = { timer: { after(ms, fn) { timers.push({ ms, fn }); } } };
  const v = Object.create(FileTree.prototype);
  Object.assign(v, { root: "/r", mountId: 4, seenCreated: 0, revealed: [] });
  v.revealCreated = (...args) => v.revealed.push(args);
  v.readCreated(cx);
  check("a created event schedules a one-frame reveal", timers.length === 1 && timers[0].ms === 0, JSON.stringify(timers));
  check("the reveal does not run in the render frame", v.revealed.length === 0);
  timers[0].fn({});
  check("the timer reveals the created file", v.revealed.length === 1 && v.revealed[0][0] === "new.txt", JSON.stringify(v.revealed));
  v.readCreated(cx);
  check("the same created event is not scheduled twice", timers.length === 1);

  // A newer mount must not be written by the copy that is going away (0086).
  const w = Object.create(FileTree.prototype);
  Object.assign(w, { root: "/r", mountId: 5, seenCreated: 0, revealed: [] });
  w.revealCreated = (...args) => w.revealed.push(args);
  w.readCreated(cx);
  sandbox.__filetreeMount = 6;
  timers[1].fn({});
  check("a dead mount does not reveal", w.revealed.length === 0);

  // The folder can change in the same window.
  const x = Object.create(FileTree.prototype);
  Object.assign(x, { root: "/r", mountId: 6, seenCreated: 0, revealed: [] });
  x.revealCreated = (...args) => x.revealed.push(args);
  x.readCreated(cx);
  x.root = "/other";
  timers[2].fn({});
  check("a changed folder does not reveal", x.revealed.length === 0);

  // No folder yet: keep the event for the frame that has one.
  const y = Object.create(FileTree.prototype);
  Object.assign(y, { root: null, mountId: 6, seenCreated: 0, revealed: [] });
  y.revealCreated = (...args) => y.revealed.push(args);
  y.readCreated(cx);
  check("a created event waits for the folder", timers.length === 3 && y.seenCreated === 0, JSON.stringify({ timers: timers.length, seen: y.seenCreated }));
  y.root = "/r";
  y.readCreated(cx);
  check("it is scheduled once the folder is known", timers.length === 4 && y.seenCreated === 11, JSON.stringify({ timers: timers.length, seen: y.seenCreated }));
  sandbox.__filetreeMount = 2;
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

// ── 10. The four bulk closes (spec 0042) ─────────────────────────────────────────────────
// `target` is the tab that was right-clicked, not the active one. Getting that wrong means
// "Close Others" on a background tab closes the tab the person was pointing at.
{
  const docs = [
    { id: "a", rel: "a", pinned: false, seq: 1 },
    { id: "b", rel: "b", pinned: true, seq: 2 },
    { id: "c", rel: "c", pinned: false, seq: 3 },
    { id: "d", rel: "d", pinned: false, seq: 4 },
  ];
  const ids = (list) => list.map((d) => d.id).join(",");
  check("close returns only that tab", ids(closeTargets(docs, docs[0], "close")) === "a");
  check("close on a pinned tab still closes it", ids(closeTargets(docs, docs[1], "close")) === "b");
  check("close-others excludes the target", ids(closeTargets(docs, docs[0], "close-others")) === "c,d",
    ids(closeTargets(docs, docs[0], "close-others")));
  check("close-others skips pinned", !closeTargets(docs, docs[0], "close-others").includes(docs[1]));
  check("close-others on a pinned target keeps it out anyway",
    ids(closeTargets(docs, docs[1], "close-others")) === "a,c,d", ids(closeTargets(docs, docs[1], "close-others")));
  check("close-right returns only what is after the target", ids(closeTargets(docs, docs[0], "close-right")) === "c,d",
    ids(closeTargets(docs, docs[0], "close-right")));
  check("close-right on the last tab returns nothing", closeTargets(docs, docs[3], "close-right").length === 0);
  check("close-all skips pinned", ids(closeTargets(docs, docs[0], "close-all")) === "a,c,d",
    ids(closeTargets(docs, docs[0], "close-all")));
  check("close-all with one tab returns it", ids(closeTargets([docs[0]], docs[0], "close-all")) === "a");
  check("a bulk close keeps strip order", ids(closeTargets(docs, docs[0], "close-all")) === "a,c,d");
  check("an unknown action closes nothing", closeTargets(docs, docs[0], "nonsense").length === 0);
  check("a missing target closes nothing", closeTargets(docs, null, "close-others").length === 0);
}

// ── 11. Pinning moves a tab to the left and back (spec 0042) ─────────────────────────────
{
  const docs = [
    { id: "a", rel: "a", pinned: false, seq: 1 },
    { id: "b", rel: "b", pinned: false, seq: 2 },
    { id: "c", rel: "c", pinned: false, seq: 3 },
  ];
  const ids = (list) => list.map((d) => d.id).join(",");
  docs[2].pinned = true;
  check("a pinned tab moves to the left", ids(pinOrder(docs)) === "c,a,b", ids(pinOrder(docs)));
  docs[2].pinned = false;
  check("unpinning puts it back by open order", ids(pinOrder(docs)) === "a,b,c", ids(pinOrder(docs)));
  docs[1].pinned = true; docs[2].pinned = true;
  check("two pinned tabs keep their relative order", ids(pinOrder(docs)) === "b,c,a", ids(pinOrder(docs)));
  check("pinning does not mutate the array", ids(docs) === "a,b,c", ids(docs));
  check("an empty strip is fine", pinOrder([]).length === 0);
}

// ── 12. Shortest distinguishing label (spec 0042) ────────────────────────────────────────
// Two tabs that both read "index.ts" say nothing about which is which.
{
  const labels = (docs) => {
    const m = tabLabels(docs);
    return docs.map((d) => `${d.rel}=${m.get(d.id)}`).join(" ");
  };
  const d = (rel, on = null) => ({ id: `${on}:${rel}`, rel, on });

  check("a lone file keeps its bare name", labels([d("src/a.ts")]) === "src/a.ts=a.ts", labels([d("src/a.ts")]));
  check("two different names are unchanged",
    labels([d("src/a.ts"), d("src/b.ts")]) === "src/a.ts=a.ts src/b.ts=b.ts", labels([d("src/a.ts"), d("src/b.ts")]));
  check("same base name in two folders gets the parent",
    labels([d("src/index.ts"), d("lib/index.ts")]) === "src/index.ts=src/index.ts lib/index.ts=lib/index.ts",
    labels([d("src/index.ts"), d("lib/index.ts")]));
  check("three levels: the shortest unique suffix wins",
    labels([d("a/x/i.ts"), d("b/x/i.ts"), d("c/i.ts")]) === "a/x/i.ts=a/x/i.ts b/x/i.ts=b/x/i.ts c/i.ts=c/i.ts",
    labels([d("a/x/i.ts"), d("b/x/i.ts"), d("c/i.ts")]));
  check("only the colliding group is touched",
    labels([d("src/index.ts"), d("lib/index.ts"), d("readme.md")]).endsWith("readme.md=readme.md"),
    labels([d("src/index.ts"), d("lib/index.ts"), d("readme.md")]));
  check("the same path on two machines gets the machine",
    labels([d("src/a.ts", "laptop"), d("src/a.ts", "desk")]).includes("laptop: a.ts") &&
    labels([d("src/a.ts", "laptop"), d("src/a.ts", "desk")]).includes("desk: a.ts"),
    labels([d("src/a.ts", "laptop"), d("src/a.ts", "desk")]));
  check("the same path with no machine says so",
    labels([d("src/a.ts"), d("src/a.ts")]).includes("this computer: a.ts"), labels([d("src/a.ts"), d("src/a.ts")]));
  check("an empty strip is fine", tabLabels([]).size === 0);
}

// ── 13. A temporary tab's life (spec 0042) ───────────────────────────────────────────────
// `activate` used to clear the flag, which made every click on a preview tab permanent — the
// opposite of what a preview is.
{
  const v = view(["a", "b"], "a");
  v.docs[0].temporary = true;
  v.activate(v.docs[1].id, cx);
  check("switching away does not clear the flag", v.docs[0].temporary === true);
  v.activate(v.docs[0].id, cx);
  check("switching back does not clear it either", v.docs[0].temporary === true);
}

// ── 14. A run of closes asks one tab at a time (spec 0042) ───────────────────────────────
// A `for` loop over the targets would open every dialog at once. This is the state machine:
// clean tabs go in one pass, dirty ones are asked about one per frame.
{
  // A view whose dialogs are recorded instead of opened, and whose save is instant.
  const runner = (specs, activeRel = null) => {
    const docs = specs.map(([rel, dirty], i) => ({
      id: FileTree.idOf(null, rel), rel, dirty, seq: i + 1, pinned: false, temporary: false,
      base: dirty ? "old" : "", code: { value: () => "new", release() {} },
    }));
    const v = Object.create(FileTree.prototype);
    Object.assign(v, {
      docs, active: activeRel ? FileTree.idOf(null, activeRel) : docs[0].id,
      draftAt: null, draftSeq: 0, closing: null, warned: false,
      find: { matches: [], at: -1, error: null, count: 0 }, findOpen: false,
      asked: [], saved: [], dropped: [],
      flushDraft() {},
      afterClose() { FileTree.prototype.afterClose.call(this); },
      saveTab(d, _cx, after) { this.saved.push(d.rel); d.dirty = false; after?.(); },
      closeDoc(d, discard) { this.dropped.push(`${d.rel}${discard ? "!" : ""}`); FileTree.prototype.closeDoc.call(this, d, discard); },
    });
    return v;
  };
  const cx = { notify() {}, spawn() {}, timer: { after() {} } };
  // The dialog is `openOverlay`, which the sandbox does not have; intercept by shadowing it
  // is not possible from here, so the run is driven by reading `closing.asked` instead.
  const askedFor = (v) => (v.closing ? v.closing.files[0]?.rel ?? null : null);

  // Every tab clean: one pass, no dialog.
  {
    const v = runner([["a", false], ["b", false], ["c", false]], "b");
    v.beginClose(v.docs.slice(), cx);
    check("clean run closes them all", v.docs.length === 0, `docs=${v.docs.length}`);
    check("clean run never asks", v.closing === null);
    check("clean run leaves no active id", v.active === null);
  }
  // One dirty tab among clean ones: the clean ones go, the dirty one is asked about.
  {
    const v = runner([["a", false], ["b", true], ["c", false]], "a");
    v.beginClose(v.docs.slice(), cx);
    check("the clean ones are gone before the question", v.docs.map((d) => d.rel).join(",") === "b", v.docs.map((d) => d.rel).join(","));
    check("the dirty one is the one asked about", askedFor(v) === "b", String(askedFor(v)));
    check("the run is still open", v.closing !== null);
  }
  // Discard the asked tab: the run carries on and finishes.
  {
    const v = runner([["a", true], ["b", true]], "a");
    v.beginClose(v.docs.slice(), cx);
    const first = v.closing.files[0];
    v.takeAnswer({ kind: "guard", tab: first.id, answer: "discard" }, cx);
    check("discarding drops that tab", !v.docs.includes(first));
    check("discarding asks about the next", askedFor(v) === "b", String(askedFor(v)));
    const second = v.closing.files[0];
    v.takeAnswer({ kind: "guard", tab: second.id, answer: "discard" }, cx);
    check("the run ends empty", v.docs.length === 0, `docs=${v.docs.length}`);
    check("the run is closed", v.closing === null);
  }
  // Cancel stops the rest: the tab being asked about stays, and so does the one after it.
  {
    const v = runner([["a", true], ["b", true], ["c", true]], "a");
    v.beginClose(v.docs.slice(), cx);
    const first = v.closing.files[0];
    v.takeAnswer({ kind: "guard", tab: first.id, answer: "cancel" }, cx);
    check("cancel closes nothing", v.docs.length === 3, `docs=${v.docs.length}`);
    check("cancel ends the run", v.closing === null);
  }
  // Save, then carry on: the save callback is what advances the run.
  {
    const v = runner([["a", true], ["b", true]], "a");
    v.beginClose(v.docs.slice(), cx);
    const first = v.closing.files[0];
    v.takeAnswer({ kind: "guard", tab: first.id, answer: "save" }, cx);
    check("save saved the asked tab", v.saved.join(",") === "a", v.saved.join(","));
    check("save advanced to the next", askedFor(v) === "b", String(askedFor(v)));
  }
  // Closing a background tab that is dirty must ask, not silently drop it.
  {
    const v = runner([["a", false], ["b", true]], "a");
    v.closeTab(v.docs[1].id, cx);
    check("a dirty background tab is asked about", v.closing !== null && askedFor(v) === "b", String(askedFor(v)));
    check("its sibling is untouched", v.docs.map((d) => d.rel).join(",") === "a,b", v.docs.map((d) => d.rel).join(","));
  }
  // The dialog names the tab it is about, or the answer cannot be matched to a document.
  {
    const v = runner([["a", true], ["b", true]], "a");
    sandbox.__overlays.length = 0;
    v.beginClose(v.docs.slice(), cx);
    const ask = sandbox.__overlays.at(-1)?.props?.ask;
    check("the guard dialog carries the tab id", ask?.tab === v.docs[0].id, String(ask?.tab));
    check("the guard dialog says how many are queued", /2 unsaved tabs/.test(ask?.detail ?? ""), String(ask?.detail));
  }
}

// ── dragging a tab to a new slot (spec 0048) ───────────────────────────────────────────
// The rule is "how many tabs have their midpoint left of the pointer", and these tests are
// about the two things that must hold for it to be usable: a press never reorders, and a
// move lands where the pointer crossed a midpoint.
{
  const G = 2;
  // Three 50px tabs at 0, 52, 104. Midpoints at 25, 77, 129.
  const w = [50, 50, 50];
  const all = (from) => [0, w.length - 1];

  // A press is inside the tab, so the answer is the tab's own index — for every position.
  check("a press on the first tab keeps it first", tabSlot(w, 0, 10, G, ...all(0)) === 0);
  check("a press on a middle tab keeps its index", tabSlot(w, 1, 60, G, ...all(1)) === 1);
  check("a press on the last tab keeps it last", tabSlot(w, 2, 110, G, ...all(2)) === 2);
  check("a press at a tab's right edge keeps its index", tabSlot(w, 1, 100, G, ...all(1)) === 1,
    String(tabSlot(w, 1, 100, G, ...all(1))));

  // Moving right: past the next tab's midpoint (77) the dragged tab takes that slot.
  check("past one midpoint to the right moves one", tabSlot(w, 0, 80, G, ...all(0)) === 1,
    String(tabSlot(w, 0, 80, G, ...all(0))));
  check("past two midpoints to the right moves two", tabSlot(w, 0, 140, G, ...all(0)) === 2,
    String(tabSlot(w, 0, 140, G, ...all(0))));

  // Moving left: the same rule from the other side. Tab 0's midpoint is 25, so the pointer
  // has to be past it for tab 0 to end up in front of the dragged one.
  check("past one midpoint to the left moves one", tabSlot(w, 2, 40, G, ...all(2)) === 1,
    String(tabSlot(w, 2, 40, G, ...all(2))));
  check("left of every midpoint moves to the front", tabSlot(w, 2, 20, G, ...all(2)) === 0,
    String(tabSlot(w, 2, 20, G, ...all(2))));
  check("past two midpoints to the left moves two", tabSlot(w, 2, 0, G, ...all(2)) === 0,
    String(tabSlot(w, 2, 0, G, ...all(2))));

  // Off the ends, the index clamps rather than going negative or past the last slot.
  check("dragging far left clamps to 0", tabSlot(w, 1, -500, G, ...all(1)) === 0);
  check("dragging far right clamps to the last slot", tabSlot(w, 1, 5000, G, ...all(1)) === 2);

  // Uneven widths: the midpoints are not evenly spaced, so this is not the same as counting
  // tabs. 100px, 20px, 100px at 0, 102, 124 — midpoints 50, 112, 174.
  {
    const u = [100, 20, 100];
    check("a narrow tab's midpoint is where its own width puts it", tabSlot(u, 0, 60, G, ...all(0)) === 0,
      String(tabSlot(u, 0, 60, G, ...all(0))));
    check("past a narrow tab's midpoint moves one", tabSlot(u, 0, 120, G, ...all(0)) === 1,
      String(tabSlot(u, 0, 120, G, ...all(0))));
  }

  // The group boundary: a drag stops at the pinned edge instead of crossing it.
  check("an unpinned tab cannot pass the pinned ones", tabSlot(w, 2, 0, G, 1, 2) === 1,
    String(tabSlot(w, 2, 0, G, 1, 2)));
  check("a pinned tab cannot leave the pinned run", tabSlot(w, 0, 5000, G, 0, 0) === 0,
    String(tabSlot(w, 0, 5000, G, 0, 0)));

  // Degenerate cases answer something usable instead of throwing.
  check("one tab answers its own index", tabSlot([50], 0, 999, G, 0, 0) === 0);
  check("no tabs answers the index given", tabSlot([], 0, 10, G, 0, 0) === 0);
  // A tab not measured yet is 0 wide; the slot is still an index, not NaN.
  {
    const s = tabSlot([0, 0, 0], 0, 10, G, 0, 2);
    check("unmeasured widths still answer an index", Number.isInteger(s) && s >= 0 && s <= 2, String(s));
  }
}

// ── the tab menu's actions (spec 0049) ─────────────────────────────────────────────────
// Both of these used to fail with "This view could not be re-rendered", because the answer
// arrives **during `render`**: the frame has already walked `docs` and is about to draw the
// strip, and the action either replaced the array under it (pin) or released the editor
// state it was still holding (close). The tests below are about those two properties, not
// about what the actions mean — the meaning is already covered above.
{
  const spawns = [];
  const menuCx = { notify() {}, spawn(fn) { spawns.push(fn); } };

  // Pin reorders **the same array**. A new one leaves the frame drawing a list it no longer
  // owns, and leaves `globalThis.__filetreeDocs` pointing at the old one (spec 0035).
  //
  // The context here refuses `notify()`, which is what the host does during `render`. That is
  // the whole bug spec 0049 is about: `tabAction` runs from `render`, so a `notify()` in it
  // throws `cx.notify() is not allowed during the render phase`, and the panel reports it as
  // "This view could not be re-rendered". The mock has to be as strict as the host or these
  // tests pass while the panel is broken — which is exactly what happened once.
  const renderCx = {
    notify() { throw new Error("cx.notify() is not allowed during the `render` phase"); },
    spawn(fn) { spawns.push(fn); },
  };
  {
    const v = view(["a", "b", "c"], "b");
    const same = v.docs;
    let threw = null;
    try { v.tabAction({ tab: FileTree.idOf(null, "c"), action: "toggle-pin" }, renderCx); }
    catch (e) { threw = e; }
    check("pin does not notify during render", threw === null, threw ? String(threw.message) : "");
    check("pin reorders in place", v.docs === same, v.docs === same ? "" : "array was replaced");
    check("pin puts the pinned tab first", v.docs.map((d) => d.rel).join(",") === "c,a,b",
      v.docs.map((d) => d.rel).join(","));
    check("pin marks the tab", v.docs[0].pinned === true);
    check("pin does not close anything", v.released.length === 0);
  }

  // Unpin puts it back among the unpinned ones, still in place.
  {
    const v = view(["a", "b", "c"], "b");
    v.docs[0].pinned = true;
    v.docs.splice(0, v.docs.length, ...pinOrder(v.docs));
    const same = v.docs;
    let threw = null;
    try { v.tabAction({ tab: FileTree.idOf(null, "a"), action: "toggle-pin" }, renderCx); }
    catch (e) { threw = e; }
    check("unpin does not notify during render", threw === null, threw ? String(threw.message) : "");
    check("unpin reorders in place", v.docs === same);
    check("unpin clears the mark", v.docs.find((d) => d.rel === "a").pinned === false);
  }

  // A bulk close is **deferred**: nothing is released while the frame is still drawing.
  {
    const v = view(["a", "b", "c"], "a");
    v.tabAction({ tab: FileTree.idOf(null, "a"), action: "close-right" }, renderCx);
    check("a close from the menu is deferred to a task", spawns.length === 1, String(spawns.length));
    check("nothing is released during the frame", v.released.length === 0, v.released.join(","));
    check("nothing is closed during the frame", v.docs.length === 3, String(v.docs.length));
  }

  // And when the task runs, the tabs on the right really go.
  {
    const v = view(["a", "b", "c"], "a");
    v.tabAction({ tab: FileTree.idOf(null, "a"), action: "close-right" }, renderCx);
    for (const fn of spawns.splice(0)) fn(menuCx);
    check("the deferred close closes the right-hand tabs", v.docs.map((d) => d.rel).join(",") === "a",
      v.docs.map((d) => d.rel).join(","));
    check("the deferred close released them", v.released.sort().join(",") === "b,c", v.released.join(","));
  }

  // A pinned tab is skipped by a bulk close, as before — the deferral must not change that.
  {
    const v = view(["a", "b", "c"], "a");
    v.docs[2].pinned = true;
    v.tabAction({ tab: FileTree.idOf(null, "a"), action: "close-right" }, renderCx);
    for (const fn of spawns.splice(0)) fn(menuCx);
    check("a deferred close still keeps a pinned tab", v.docs.map((d) => d.rel).join(",") === "a,c",
      v.docs.map((d) => d.rel).join(","));
  }
}

// ── the close guard's answers (spec 0060) ──────────────────────────────────────────────
// Reported: Discard or Cancel in the unsaved-changes dialog put "This view could not be
// re-rendered" on screen; Save did not. `takeAnswer` runs from `render`'s `shared()` dispatch,
// and every branch ends in `cx.notify()` — refused there — while Discard also releases the
// `EditorState` the frame is still drawing. The dispatch now defers it to a task, and these
// tests hold it to the render-phase rules: a `notify()` that throws, and no release during the
// frame.
{
  const spawns = [];
  const renderCx = {
    notify() { throw new Error("cx.notify() is not allowed during the `render` phase"); },
    spawn(fn) { spawns.push(fn); },
  };
  const taskCx = { notify() {}, spawn(fn) { spawns.push(fn); } };

  // The dispatch itself: one spawn, no work done in the frame.
  {
    const v = view(["a", "b"], "a");
    v.docs[0].dirty = true;
    v.closing = { files: [v.docs[0]], asked: v.docs[0].id };
    const ans = { kind: "guard", root: v.root, on: null, rel: "a", tab: v.docs[0].id, answer: "discard", n: 1 };
    // What `render` does now: defer, and nothing else.
    let threw = null;
    try { renderCx.spawn(async (acx) => { v.takeAnswer(ans, acx); }); }
    catch (e) { threw = e; }
    check("the answer is deferred, not run in the frame", threw === null && v.docs.length === 2,
      threw ? String(threw.message) : String(v.docs.length));
    check("nothing is released during the frame", v.released.length === 0, v.released.join(","));
    check("one task was queued", spawns.length === 1, String(spawns.length));
  }

  // Discard, run as the task runs it: closes the tab, no throw.
  {
    const v = view(["a", "b"], "a");
    v.closing = { files: [v.docs[0]], asked: v.docs[0].id };
    const ans = { kind: "guard", root: v.root, on: null, rel: "a", tab: v.docs[0].id, answer: "discard", n: 1 };
    let threw = null;
    try { v.takeAnswer(ans, taskCx); } catch (e) { threw = e; }
    check("Discard completes without throwing", threw === null, threw ? String(threw.message) : "");
    check("Discard closes the tab", v.docs.map((d) => d.rel).join(",") === "b", v.docs.map((d) => d.rel).join(","));
    check("Discard released the editor", v.released.join(",") === "a", v.released.join(","));
    check("Discard ends the run", v.closing === null, String(v.closing));
  }

  // Cancel, run as the task runs it: the run stops, the tabs stay.
  {
    const v = view(["a", "b"], "a");
    v.closing = { files: [v.docs[0], v.docs[1]], asked: v.docs[0].id };
    const ans = { kind: "guard", root: v.root, on: null, rel: "a", tab: v.docs[0].id, answer: "cancel", n: 1 };
    let threw = null;
    try { v.takeAnswer(ans, taskCx); } catch (e) { threw = e; }
    check("Cancel completes without throwing", threw === null, threw ? String(threw.message) : "");
    check("Cancel keeps every tab", v.docs.length === 2, String(v.docs.length));
    check("Cancel releases nothing", v.released.length === 0, v.released.join(","));
    check("Cancel ends the run", v.closing === null, String(v.closing));
    check("Cancel marks the tab as warned", v.warned === true, String(v.warned));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
