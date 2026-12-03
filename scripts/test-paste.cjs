// Unit tests for the paste planning helpers in main.js, plus a real end-to-end run of
// `copyPaths` / `movePaths` against a scratch folder on this machine.
//
// The helpers are read out of the shipped file, not copied, so a change there breaks these.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");

const SRC = "mods/filetree-pro/main.js";
const source = fs.readFileSync(SRC, "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__pasteTests = { freeName, planPaste, topMost, copyPaths, movePaths };\n";

// The helpers call `join`, `dirOf`, `baseOf`, `relTo`, `windows`, `exec`, `psQuote` — supply
// the real ones by evaluating the whole file, with the host imports stripped.
const sandbox = {
  View: class View {},
  // `windows(on)` asks the host's `window()` for the platform; this machine is Windows.
  window: () => ({ platform: "windows" }),
  // `exec` must spawn for real: the point of the batch is the process count.
  exec: async (cmd, args) => {
    const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true });
    return { code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  },
};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { freeName, planPaste, topMost, copyPaths, movePaths } = sandbox.__pasteTests;

const B = String.fromCharCode(92);
const DIR = "C:" + B + ["Users", "ltj", "AppData", "Local", "Temp", "opencode", "pastetest"].join(B);
const rel = (p) => p.split(B).join("/");
const abs = (r) => DIR + B + r.split("/").join(B);

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};

function reset() {
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(DIR + B + "src", { recursive: true });
  fs.mkdirSync(DIR + B + "dst", { recursive: true });
}

async function main() {
  // ── name reservation ───────────────────────────────────────────────────────────
  {
    const taken = new Set(["a.txt", "a (2).txt"]);
    check("freeName skips taken names", freeName("a.txt", taken, "") === "a (3).txt", freeName("a.txt", taken, ""));
    check("freeName leaves a free name alone", freeName("b.txt", taken, "") === "b.txt");
    const folded = new Set(["a.txt"]);
    check("freeName folds case on Windows", freeName("A.TXT", folded, "", true) === "A (2).TXT", freeName("A.TXT", folded, "", true));
    check("freeName keeps case distinct elsewhere", freeName("A.TXT", folded, "", false) === "A.TXT");
  }

  // ── planning: duplicate basenames get distinct destinations ────────────────────
  {
    const taken = new Set();
    const jobs = planPaste(
      [`${rel(DIR)}/one/a.txt`, `${rel(DIR)}/two/a.txt`, `${rel(DIR)}/one/b.txt`],
      rel(DIR), "dst", false, taken, true);
    const names = jobs.map((j) => j.rel);
    check("two a.txt get distinct names", names[0] === "dst/a.txt" && names[1] === "dst/a (2).txt", names.join(", "));
    check("b.txt is untouched", names[2] === "dst/b.txt", names[2]);
  }

  // ── planning: a cut into the same folder is a no-op ────────────────────────────
  {
    const jobs = planPaste([`${rel(DIR)}/src/a.txt`], rel(DIR), "src", true, new Set(), true);
    check("cut into its own folder is skipped", jobs.length === 0);
  }

  // ── topMost: a folder and its child collapse to the folder ────────────────────
  {
    const jobs = [
      { abs: abs("src/dir"), src: "src/dir" },
      { abs: abs("src/dir/file.txt"), src: "src/dir/file.txt" },
      { abs: abs("src/other.txt"), src: "src/other.txt" },
    ];
    const kept = topMost(jobs).map((j) => j.src);
    check("child of a selected folder is dropped", !kept.includes("src/dir/file.txt"), kept.join(", "));
    check("the folder itself is kept", kept.includes("src/dir"));
    check("an unrelated file is kept", kept.includes("src/other.txt"));
  }

  // ── end to end: copy a batch, one process ─────────────────────────────────────
  {
    reset();
    for (let i = 0; i < 8; i++) fs.writeFileSync(abs(`src/f${i}.txt`), "x".repeat(512));
    fs.mkdirSync(abs("src/dir1"));
    fs.writeFileSync(abs("src/dir1/inner.txt"), "i");
    fs.writeFileSync(abs("src/中文 名.txt"), "c");
    fs.writeFileSync(abs("src/it's.txt"), "q");

    const entries = [
      ...Array.from({ length: 8 }, (_, i) => ({ abs: abs(`src/f${i}.txt`), dest: abs(`dst/f${i}.txt`) })),
      { abs: abs("src/dir1"), dest: abs("dst/dir1") },
      { abs: abs("src/中文 名.txt"), dest: abs("dst/中文 名.txt") },
      { abs: abs("src/it's.txt"), dest: abs("dst/it's.txt") },
    ];
    const t0 = Date.now();
    const bad = await copyPaths(entries, null);
    const ms = Date.now() - t0;
    check("batch copy reports no failures", bad.size === 0, [...bad].map(([k, v]) => k + ": " + v).join(" | "));
    check("batch copy moved every file", fs.readdirSync(abs("dst")).length === 11, String(fs.readdirSync(abs("dst")).length));
    check("folder came with its contents", fs.existsSync(abs("dst/dir1/inner.txt")));
    check("CJK name survived", fs.existsSync(abs("dst/中文 名.txt")));
    check("apostrophe name survived", fs.existsSync(abs("dst/it's.txt")));
    console.log(`     batch of ${entries.length} took ${ms} ms (one PowerShell process)`);
  }

  // ── a missing source fails, and the rest still go ─────────────────────────────
  {
    reset();
    fs.writeFileSync(abs("src/here.txt"), "h");
    const bad = await copyPaths([
      { abs: abs("src/here.txt"), dest: abs("dst/here.txt") },
      { abs: abs("src/gone.txt"), dest: abs("dst/gone.txt") },
    ], null);
    check("the good file arrived", fs.existsSync(abs("dst/here.txt")));
    check("the missing one is reported", bad.size === 1 && bad.has(abs("src/gone.txt")), [...bad.keys()].join(","));
    check("a missing source copies nothing", !fs.existsSync(abs("dst/gone.txt")));
  }

  // ── an existing destination is refused, not merged ────────────────────────────
  {
    reset();
    fs.mkdirSync(abs("src/dir1"));
    fs.writeFileSync(abs("src/dir1/new.txt"), "n");
    fs.mkdirSync(abs("dst/dir1"));
    fs.writeFileSync(abs("dst/dir1/old.txt"), "o");
    const bad = await copyPaths([{ abs: abs("src/dir1"), dest: abs("dst/dir1") }], null);
    check("copying onto an existing folder is refused", bad.size === 1, [...bad.values()].join(","));
    check("the existing folder is untouched", fs.readdirSync(abs("dst/dir1")).join(",") === "old.txt",
      fs.readdirSync(abs("dst/dir1")).join(","));
  }

  // ── move: the source is gone and the copy arrived ─────────────────────────────
  {
    reset();
    fs.writeFileSync(abs("src/m.txt"), "m");
    fs.mkdirSync(abs("src/mdir"));
    fs.writeFileSync(abs("src/mdir/deep.txt"), "d");
    const bad = await movePaths([
      { abs: abs("src/m.txt"), dest: abs("dst/m.txt") },
      { abs: abs("src/mdir"), dest: abs("dst/mdir") },
    ], null);
    check("move reports no failures", bad.size === 0, [...bad.values()].join(","));
    check("moved file arrived", fs.existsSync(abs("dst/m.txt")));
    check("moved file left its source", !fs.existsSync(abs("src/m.txt")));
    check("moved folder arrived whole", fs.existsSync(abs("dst/mdir/deep.txt")));
    check("moved folder left its source", !fs.existsSync(abs("src/mdir")));
  }

  // ── a move that cannot copy must not delete the source ────────────────────────
  {
    reset();
    fs.writeFileSync(abs("src/keep.txt"), "k");
    fs.mkdirSync(abs("dst/keep.txt"));           // destination taken, by a folder
    const bad = await movePaths([{ abs: abs("src/keep.txt"), dest: abs("dst/keep.txt") }], null);
    check("blocked move is reported", bad.size === 1, [...bad.values()].join(","));
    check("blocked move keeps the source", fs.existsSync(abs("src/keep.txt")));
  }

  fs.rmSync(DIR, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
