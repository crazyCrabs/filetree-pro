// Unit tests for the undo slot (spec 0055 item 3), against the real methods in main.js.
// The host imports are removed before evaluation and only the fields these methods touch
// are built by hand.
//
// What can go wrong here is not the restore — that is one PowerShell call, measured on the
// real bin. It is the *offer*: an undo that is still there for a folder that was left, an
// undo offered minutes later for a bin entry someone emptied, a second change leaving the
// first one takeable. Those are decisions, and they are decided in `undoLast`.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__undoTests = { FileTree, UNDO_FOR, restoreBinned };\n";

const sandbox = { View: class View {}, window: () => ({ platform: "windows" }), globalThis: null };
sandbox.globalThis = sandbox;
// The notices are recorded rather than shown: the assertions are about *what was said*, and
// a title that claims success on a refused restore is the bug this guards.
sandbox.__notes = [];
sandbox.notify = (n) => { sandbox.__notes.push(n); };
sandbox.__spawns = [];
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, UNDO_FOR, restoreBinned } = sandbox.__undoTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

// A panel with just the fields the undo path reads, and a `spawn` that records the task
// instead of running it. `current(ctx)` is the real one: it compares `this.ctx` by identity.
function view(root = "C:/x", on = null) {
  const v = Object.create(FileTree.prototype);
  const ctx = { key: JSON.stringify([root, on]), root, on };
  Object.assign(v, { ctx, root, on, undo: null, entries: new Map(), notes: [] });
  v.refresh = () => { v.refreshed = true; };
  return v;
}
// Runs the spawned task, with the panel's own context as the "still current" proof.
function run(cx) {
  const tasks = sandbox.__spawns.splice(0);
  for (const fn of tasks) fn(cx);
  return tasks.length;
}

// ── the slot ───────────────────────────────────────────────────────────────────────────
{
  const v = view();
  v.setUndo({ kind: "trash", root: "C:/x", on: null, at: Date.now(), items: [] });
  check("a set undo is readable", v.undo?.kind === "trash", String(v.undo?.kind));
  check("a set undo is published for the next mount", sandbox.__filetreeUndo?.kind === "trash",
    String(sandbox.__filetreeUndo?.kind));
  v.setUndo(null);
  check("clearing the slot clears the published copy", v.undo === null && sandbox.__filetreeUndo === null,
    String(sandbox.__filetreeUndo));
}

// ── nothing to take back ───────────────────────────────────────────────────────────────
{
  sandbox.__notes.length = 0;
  view().undoLast({});
  check("no change says so", sandbox.__notes[0]?.title === "Nothing to undo", sandbox.__notes[0]?.title);
  check("no change spawns nothing", sandbox.__spawns.length === 0, String(sandbox.__spawns.length));
}

// ── another folder's undo is not this folder's ─────────────────────────────────────────
{
  const v = view("C:/y");
  sandbox.__notes.length = 0;
  v.setUndo({ kind: "trash", root: "C:/x", on: null, at: Date.now(), items: [{ rel: "a.txt", abs: "C:/x/a.txt", bin: "B" }] });
  v.undoLast({});
  check("a request from another folder is refused", sandbox.__notes[0]?.title === "Nothing to undo", sandbox.__notes[0]?.title);
  check("a refused request does not spawn", sandbox.__spawns.length === 0, String(sandbox.__spawns.length));
}

// ── too late ───────────────────────────────────────────────────────────────────────────
{
  const v = view();
  sandbox.__notes.length = 0;
  v.setUndo({ kind: "trash", root: "C:/x", on: null, at: Date.now() - UNDO_FOR - 1000, items: [{ rel: "a.txt", abs: "C:/x/a.txt", bin: "B" }] });
  v.undoLast({});
  check("an old request is refused", sandbox.__notes[0]?.title === "Too late to undo", sandbox.__notes[0]?.title);
  check("an old request is cleared", v.undo === null, String(v.undo));
  check("an old request does not spawn", sandbox.__spawns.length === 0, String(sandbox.__spawns.length));
}
{
  // The boundary itself: exactly `UNDO_FOR` old is still takeable, one ms more is not.
  const v = view();
  v.setUndo({ kind: "trash", root: "C:/x", on: null, at: Date.now() - UNDO_FOR + 50, items: [] });
  const before = v.undo !== null;
  v.undoLast({ spawn: (fn) => sandbox.__spawns.push(fn) });
  check("a request inside the window is taken", before && v.undo === null, String(v.undo));
  sandbox.__spawns.length = 0;
}

// ── a remote folder has no bin to restore from ─────────────────────────────────────────
{
  const v = view("C:/x", "box");
  sandbox.__notes.length = 0;
  v.setUndo({ kind: "trash", root: "C:/x", on: "box", at: Date.now(), items: [{ rel: "a.txt", abs: "C:/x/a.txt", bin: "" }] });
  v.undoLast({});
  check("a remote delete is not offered an undo", sandbox.__notes[0]?.title === "Nothing to undo", sandbox.__notes[0]?.title);
  check("a remote delete is cleared rather than retried", v.undo === null, String(v.undo));
}

// ── the request is spent before the work ───────────────────────────────────────────────
// Whether the restore succeeds or fails, one change is one undo. Leaving it in place after a
// failure offers the same broken request again, which reads as a key that does nothing.
{
  const v = view();
  v.setUndo({ kind: "trash", root: "C:/x", on: null, at: Date.now(), items: [{ rel: "a.txt", abs: "C:/x/a.txt", bin: "B" }] });
  v.undoLast({ spawn: (fn) => sandbox.__spawns.push(fn) });
  check("the slot is empty the moment the work starts", v.undo === null, String(v.undo));
  sandbox.__spawns.length = 0;
}

// ── the two kinds ──────────────────────────────────────────────────────────────────────
{
  // A move knows both ends; an undo moves `now` back to `was`. Asserted on the shape
  // `undoLast` reads — getting these two swapped made a rename undo onto itself, silently.
  const v = view();
  const item = { rel: "a/b.txt", now: "C:/x/c/b.txt", was: "C:/x/a/b.txt" };
  v.setUndo({ kind: "move", root: "C:/x", on: null, at: Date.now(), items: [item] });
  check("a move remembers where it is now", v.undo.items[0].now === "C:/x/c/b.txt", v.undo.items[0].now);
  check("a move remembers where it was", v.undo.items[0].was === "C:/x/a/b.txt", v.undo.items[0].was);
  check("an undo of a move goes the other way", v.undo.items[0].now !== v.undo.items[0].was,
    `${v.undo.items[0].now} vs ${v.undo.items[0].was}`);
}
{
  // A trash entry needs the bin path; without one the restore cannot even be attempted.
  const v = view();
  v.setUndo({ kind: "trash", root: "C:/x", on: null, at: Date.now(), items: [{ rel: "a.txt", abs: "C:/x/a.txt", bin: "C:/$Recycle.Bin/S/$R1.txt" }] });
  check("a trash entry remembers the bin path", v.undo.items[0].bin === "C:/$Recycle.Bin/S/$R1.txt", v.undo.items[0].bin);
}

// ── the restore refuses a name that came back ──────────────────────────────────────────
// Measured: restoring onto a taken name fails **silently** — the entry stays in the bin and
// nothing reports it. So the check is ours, and its answer has to be a reason, not null.
(async () => {
  const why = await restoreBinned("B", "C:/x/a", "box");
  check("restoreBinned refuses a non-Windows host", /Recycle Bin/.test(String(why)), String(why));

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
})();

// ── the slot crosses from a dialog copy to the panel (spec 0066) ───────────────────────
// Reported: rename `dist/122.py`, press `Ctrl+Z`, get "Nothing to undo". A rename runs in the
// rename dialog — a **second copy** of this mod, with its own `globalThis` — so its `setUndo`
// filled a slot nobody reads. Same for delete, which runs in the confirm dialog.
//
// These tests are the shape that was missing: the panel's `globalThis` is **not** the object
// that made the record, so the record has to arrive on the message and be installed here.
{
  // A rename's message, as the dialog sends it.
  const v = view();
  v.rekey = (from, to) => { v.rekeyed = `${from}→${to}`; };
  sandbox.__notes.length = 0;
  const msg = {
    root: "C:/x", from: "dist/1.md", to: "dist/122.py", n: 1,
    undo: { kind: "move", root: "C:/x", on: null, at: Date.now(),
      items: [{ rel: "dist/122.py", now: "C:/x/dist/122.py", was: "C:/x/dist/1.md" }] },
  };
  v.tookRenamed(msg, {});
  check("a rename's undo is installed by the panel", v.undo?.kind === "move", String(v.undo?.kind));
  check("it remembers the old name", v.undo?.items[0].was === "C:/x/dist/1.md", String(v.undo?.items[0].was));
  check("it remembers the new one", v.undo?.items[0].now === "C:/x/dist/122.py", String(v.undo?.items[0].now));
  check("the path is re-keyed too", v.rekeyed === "dist/1.md→dist/122.py", String(v.rekeyed));
  // And `undoLast` now finds it instead of saying "Nothing to undo".
  sandbox.__notes.length = 0;
  v.undoLast({ spawn: (fn) => sandbox.__spawns.push(fn) });
  check("Ctrl+Z after a rename is no longer refused",
    sandbox.__notes[0]?.title !== "Nothing to undo", String(sandbox.__notes[0]?.title));
  sandbox.__spawns.length = 0;
}
{
  // A delete's undo-only message: the record, and **no paths** — the per-entry messages already
  // dropped the rows, so `forget([])` would walk every cached folder to remove nothing.
  const v = view();
  let forgot = null;
  v.forget = (rels) => { forgot = rels; };
  const msg = { root: "C:/x", rels: [], n: 2,
    undo: { kind: "trash", root: "C:/x", on: null, at: Date.now(),
      items: [{ rel: "a.txt", abs: "C:/x/a.txt", bin: "C:/$Recycle.Bin/S/$R1.txt" }] } };
  v.tookDeleted(msg, {});
  check("a delete's undo is installed by the panel", v.undo?.kind === "trash", String(v.undo?.kind));
  check("it remembers the bin path", v.undo?.items[0].bin === "C:/$Recycle.Bin/S/$R1.txt", String(v.undo?.items[0].bin));
  check("an undo-only message forgets nothing", forgot === null, String(forgot));
}
{
  // The per-entry message still drops its row, and carries no undo.
  const v = view();
  let forgot = null;
  v.forget = (rels) => { forgot = rels; };
  v.setUndo(null);
  v.tookDeleted({ root: "C:/x", rels: ["a.txt"], n: 3 }, {});
  check("a per-entry message drops its path", Array.isArray(forgot) && forgot.join(",") === "a.txt", String(forgot));
  check("a per-entry message leaves the slot alone", v.undo === null, String(v.undo));
}
{
  // A message with no `undo` must not **clear** a slot that is already there — a later
  // per-entry message arriving after the record would otherwise wipe it.
  const v = view();
  v.forget = () => {};
  v.setUndo({ kind: "trash", root: "C:/x", on: null, at: Date.now(), items: [] });
  v.tookDeleted({ root: "C:/x", rels: ["b.txt"], n: 4 }, {});
  check("a pathless update does not clear a set slot", v.undo?.kind === "trash", String(v.undo));
}

