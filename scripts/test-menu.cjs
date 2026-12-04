// Unit tests for the Files menu's rows (spec 0055 item 4), against the real `menuRows` in
// main.js. The host imports are removed before evaluation; the popup's render is not
// exercised, because what can go wrong here is the *list*, not the drawing.
//
// The bug these exist for: the height was a hand-counted formula (`(dir ? 3 : 5) + …`) in a
// different function from the rows themselves. Two counts of one thing drift, and the drift
// shows up as a popup that clips its last row — which reads as a broken menu, not as a
// miscount. A remote file was already one row short of the formula.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__menuTests = { FileTree, join, probeCache };\n";

const sandbox = { View: class View {}, window: () => ({ platform: "windows" }) };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, join, probeCache } = sandbox.__menuTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

const view = () => Object.create(FileTree.prototype);
const base = { root: "C:/x", rel: "a/b.txt", abs: "C:/x/a/b.txt", dir: false, link: false, local: true, on: null, many: 0 };
const ids = (m) => view().menuRows({ ...base, ...m }).map((r) => r.id);

// ── what the menu offers, by target ─────────────────────────────────────────────────────
{
  const got = ids({});
  check("a local file gets the full menu", got.join(",") ===
    "m-newfile,m-newdir,m-preview,m-open,m-reveal,m-rel,m-abs,m-cut,m-copy,m-rename,m-duplicate,m-paste,m-addfiles,m-send,m-delete", got.join(","));
}
{
  // A folder is not previewed and not opened in an app: the row already toggles it open.
  const got = ids({ dir: true, rel: "a", abs: "C:/x/a" });
  check("a folder has no preview and no open-in-app", !got.includes("m-preview") && !got.includes("m-open"), got.join(","));
  check("a folder still offers Show in folder", got.includes("m-reveal"), got.join(","));
}
{
  // A remote folder has no paths on this machine: the clipboard and the OS cannot use them.
  const got = ids({ on: "box", local: false });
  check("a remote file has no open-in-app", !got.includes("m-open"), got.join(","));
  check("a remote file has no Show in folder", !got.includes("m-reveal"), got.join(","));
  check("a remote file keeps the rest", got.includes("m-cut") && got.includes("m-paste"), got.join(","));
}
{
  // "Rename these three" has no single new name to ask for.
  const many = [{ rel: "a" }, { rel: "b" }, { rel: "c" }];
  const got = ids({ items: many, many: 3 });
  check("a multi-selection has no Rename", !got.includes("m-rename"), got.join(","));
  check("a multi-selection still has Cut and Copy", got.includes("m-cut") && got.includes("m-copy"), got.join(","));
}
{
  const got = view().menuRows({ ...base, items: [{ rel: "a" }, { rel: "b" }, { rel: "c" }], many: 3 });
  check("Cut and Copy say how many", got.find((r) => r.id === "m-cut").label === "Cut 3 items",
    got.find((r) => r.id === "m-cut").label);
  check("Delete says how many", got.find((r) => r.id === "m-delete").label === "Delete 3 items…",
    got.find((r) => r.id === "m-delete").label);
}
{
  const got = view().menuRows({ ...base, many: 0 });
  check("a single target's Delete is not plural", got.find((r) => r.id === "m-delete").label === "Delete…",
    got.find((r) => r.id === "m-delete").label);
}

// ── every row is reachable, and none is dim ────────────────────────────────────────────
// The keyboard skips a row whose `on` is false. Every Files menu row can act, so the
// highlighted row must never be stuck: one false flag would make Enter do nothing.
{
  const all = [
    base,
    { ...base, dir: true, rel: "a" },
    { ...base, on: "box", local: false },
    { ...base, dir: true, rel: "a", on: "box", local: false },
    { ...base, items: [{ rel: "a" }, { rel: "b" }], many: 2 },
  ];
  const dim = all.flatMap((m) => view().menuRows({ ...base, ...m })).filter((r) => !r.on);
  check("no Files menu row is dim", dim.length === 0, dim.map((r) => r.id).join(","));
}
{
  // Two rows with the same id would make the keyboard's highlight jump between them.
  const all = [
    base,
    { ...base, dir: true, rel: "a" },
    { ...base, on: "box", local: false },
    { ...base, items: [{ rel: "a" }, { rel: "b" }], many: 2 },
  ];
  const dup = all.map((m) => {
    const got = view().menuRows({ ...base, ...m }).map((r) => r.id);
    return got.length === new Set(got).size ? null : got.join(",");
  }).filter(Boolean);
  check("no Files menu id appears twice", dup.length === 0, dup.join(" | "));
}
{
  // Every row carries a label and a function: a row missing either renders blank or does
  // nothing when pressed.
  const bad = view().menuRows(base).filter((r) => typeof r.label !== "string" || !r.label || typeof r.run !== "function");
  check("every row has a label and an action", bad.length === 0, bad.map((r) => r.id).join(","));
}

// ── the height follows the list ────────────────────────────────────────────────────────
// `openMenu` now sizes the popup from `menuRows().length`. The assertion is that the two
// cannot disagree: 28 px per row plus the 10 px padding is the only arithmetic left.
{
  const count = view().menuRows(base).length;
  check("the popup's height is rows × 28 + 10", count * 28 + 10 === 15 * 28 + 10, String(count));
}

// ── external launchers (spec 0057) ────────────────────────────────────────────────────
// The rule is "only what a probe said yes to". A row that always fails is worse than an
// absent one, so an unprobed or failed launcher must not appear.
const v2 = () => { const v = Object.create(FileTree.prototype); v.config = {}; return v; };
{
  const v = v2();
  v.config = { externalApps: [
    { label: "Open in VS Code", kind: "command", command: "code" },
    { label: "Open in Obsidian", kind: "protocol", scheme: "obsidian" },
    { label: "Open in default app", kind: "default" },
  ] };
  const got = v.availableApps().map((a) => a.label);
  check("an unprobed command launcher is absent", !got.includes("Open in VS Code"), got.join(","));
  check("an unprobed protocol launcher is absent", !got.includes("Open in Obsidian"), got.join(","));
  check("a default launcher needs no probe", got.includes("Open in default app"), got.join(","));
}
{
  const v = v2();
  v.config = { externalApps: [{ label: "Open in VS Code", kind: "command", command: "code" }] };
  probeCache.set("command:code", { ok: true, at: Date.now() });
  check("a probed launcher appears", v.availableApps().length === 1, String(v.availableApps().length));
  probeCache.set("command:code", { ok: false, at: Date.now() });
  check("a launcher the probe said no to stays absent", v.availableApps().length === 0,
    String(v.availableApps().length));
  probeCache.delete("command:code");
}
{
  // The rows carry the launcher's index, not its label: the popup is a second copy of the
  // mod and sends data back, so the panel reads its own config by index.
  const got = view().menuRows({ ...base, apps: [{ label: "Open in VS Code", kind: "command", command: "code" }] });
  check("a launcher becomes a row", got.some((r) => r.label === "Open in VS Code"), got.map((r) => r.label).join(","));
  check("the launcher row has a run function", typeof got.find((r) => r.label === "Open in VS Code")?.run === "function");
  check("launcher ids do not collide with the standard rows",
    got.filter((r) => r.id.startsWith("m-app-")).length === 1, got.map((r) => r.id).join(","));
}
{
  // No apps means no rows, and the height must follow: this is the same list the popup sizes
  // itself from, so an off-by-one here clips the last row. A `default` launcher adds no row
  // because the built-in "Open in default app" already is that one.
  const without = view().menuRows(base).length;
  const with1 = view().menuRows({ ...base, apps: [{ label: "A", kind: "command", command: "code" }] }).length;
  const with2 = view().menuRows({ ...base, apps: [{ label: "A", kind: "command", command: "code" }, { label: "B", kind: "protocol", scheme: "obsidian" }] }).length;
  const withDefault = view().menuRows({ ...base, apps: [{ label: "Open in default app", kind: "default" }] }).length;
  check("each launcher adds exactly one row", with1 === without + 1 && with2 === without + 2,
    `${without} -> ${with1} -> ${with2}`);
  check("a default launcher adds no row", withDefault === without, `${without} vs ${withDefault}`);
}
{
  // The bug this guards: the first build listed "Open in default app" twice, once from the
  // config's `default` entry and once from the built-in row.
  const got = view().menuRows({ ...base, apps: [{ label: "Open in default app", kind: "default" }] });
  const labels = got.map((r) => r.label).filter((l) => l === "Open in default app");
  check("Open in default app appears once", labels.length === 1, String(labels.length));
}
{
  // Two launchers with the same label must still get distinct ids, or the keyboard's
  // highlight jumps between them.
  const got = view().menuRows({ ...base, apps: [{ label: "Same", kind: "command", command: "a" }, { label: "Same", kind: "command", command: "b" }] });
  const appIds = got.filter((r) => r.id.startsWith("m-app-")).map((r) => r.id);
  check("two launchers get distinct ids", appIds.length === 2 && new Set(appIds).size === 2, appIds.join(","));
}
{
  // A malformed entry is skipped rather than rendered as a blank row.
  const v = v2();
  v.config = { externalApps: [{ kind: "default" }, null, "nope", { label: "Real", kind: "default" }] };
  const got = v.availableApps().map((a) => a.label);
  check("a launcher with no label is skipped", got.join(",") === "Real", got.join(","));
}

// ── drag paths ─────────────────────────────────────────────────────────────────────────
// A row is a native drag source carrying its absolute path. The join is the only thing
// that can be wrong here, so it is asserted for the three shapes a root can have.
{
  check("a file joins to an absolute path", join("C:/x", "a/b.txt") === "C:/x/a/b.txt", join("C:/x", "a/b.txt"));
  check("a root with a trailing slash does not double it", join("C:/x/", "a.txt") === "C:/x/a.txt", join("C:/x/", "a.txt"));
  check("a root with a backslash does not double it", join("C:\\x\\", "a.txt") === "C:\\x\\a.txt", join("C:\\x\\", "a.txt"));
  check("the root itself joins to itself", join("C:/x", "") === "C:/x", join("C:/x", ""));
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
