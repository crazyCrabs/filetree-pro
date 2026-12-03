// Unit tests for the pure copy/paste batch helpers in main.js. The host imports are
// removed before evaluation; the tested helpers receive filesystem reads explicitly.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__copyPasteTests = { copy, sourceFolderFlags, planPaste, pasteWaves, runPasteJobs, FileTree };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { copy, sourceFolderFlags, planPaste, pasteWaves, runPasteJobs, FileTree } = sandbox.__copyPasteTests;
const root = "C:/workspace";
const plain = (value) => JSON.parse(JSON.stringify(value));

async function main() {
  const sourceReads = [];
  const flags = await sourceFolderFlags([
    `${root}/a/folder`,
    `${root}/a/file.txt`,
    `${root}/a/other.txt`,
    `${root}/b/folder`,
  ], root, { on: null }, async (path) => {
    sourceReads.push(path);
    return { entries: path.endsWith("/a")
      ? [{ name: "Folder", dir: true }, { name: "file.txt", dir: false }, { name: "other.txt", dir: false }]
      : [{ name: "folder", dir: false }] };
  });
  assert.equal(sourceReads.length, 2, "each distinct source parent is listed once");
  assert.equal(flags.get(`${root}/a/folder`), true);
  assert.equal(flags.get(`${root}/a/file.txt`), false);
  assert.equal(flags.get(`${root}/b/folder`), false);

  const taken = new Set(["same.txt"]);
  const jobs = planPaste([
    `${root}/a/same.txt`,
    `${root}/b/same.txt`,
  ], root, "out", false, taken);
  assert.deepEqual(plain(jobs.map((job) => job.rel)), [
    "out/same (2).txt",
    "out/same (3).txt",
  ], "duplicate basenames reserve distinct names in clipboard order");
  const caseJobs = planPaste([`${root}/src/Item.txt`], root, "out", false, new Set(["item.txt"]), true);
  assert.equal(caseJobs[0].rel, "out/Item (2).txt", "Windows name collisions ignore case");

  assert.equal(planPaste([`${root}/same.txt`], root, "", true, new Set()).length, 0,
    "cutting into the source folder remains a no-op");

  const many = Array.from({ length: 10 }, (_, i) => ({ src: `src-${i}` }));
  assert.deepEqual(plain(pasteWaves(many, false, true, 4).map((wave) => wave.length)), [4, 4, 2],
    "independent copies respect the concurrency cap");

  const overlapping = [
    { src: "Folder" },
    { src: "folder/child.txt" },
    { src: "other.txt" },
    { src: "third.txt" },
  ];
  const waves = pasteWaves(overlapping, true, true, 3);
  assert.deepEqual(plain(waves.map((wave) => wave.map((job) => job.src))), [
    ["Folder", "other.txt", "third.txt"],
    ["folder/child.txt"],
  ], "overlapping Windows Cut paths are ordered, while independent items share a wave");

  const copiedText = [];
  copy({ write_to_clipboard: (text) => copiedText.push(text) }, "relative/path.txt");
  assert.deepEqual(copiedText, ["relative/path.txt"], "path copy only writes to the clipboard");

  let active = 0, maxActive = 0;
  const copyJobs = Array.from({ length: 8 }, (_, i) => ({ src: `file-${i}` }));
  const copyOutcomes = await runPasteJobs(copyJobs, false, false, async (job) => {
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      await new Promise((resolve) => setTimeout(resolve, 8));
      if (job.src === "file-2") throw new Error("simulated failure");
    } finally { active--; }
  }, async () => { throw new Error("a Copy must not call the move operation"); });
  assert.ok(maxActive > 1 && maxActive <= 4, "independent operations overlap but stay bounded");
  assert.equal(copyOutcomes.get(copyJobs[0]), null, "successful item is retained");
  assert.equal(copyOutcomes.get(copyJobs[2]), "simulated failure", "one failed item is reported");
  assert.equal(copyOutcomes.size, copyJobs.length, "one result is collected per item");

  const activeCuts = new Set();
  let cutOverlap = false;
  const cutOutcomes = await runPasteJobs(overlapping, true, true, async () => {
    throw new Error("a Cut must not call the copy operation");
  }, async (job) => {
    const path = job.src.toLowerCase();
    for (const other of activeCuts) {
      if (path === other || path.startsWith(`${other}/`) || other.startsWith(`${path}/`)) cutOverlap = true;
    }
    activeCuts.add(path);
    await new Promise((resolve) => setTimeout(resolve, 8));
    activeCuts.delete(path);
  });
  assert.equal(cutOverlap, false, "overlapping Cut paths never execute at the same time");
  assert.equal(cutOutcomes.size, overlapping.length);

  async function exercisePaste(failPath = null) {
    const io = {
      clipboardPaths: [`${root}/a/first.txt`, `${root}/b/second.txt`],
      cut: false,
      failPath,
      calls: [],
      notices: [],
      textClipboard: [],
      refreshes: 0,
    };
    const parents = new Map();
    for (const abs of io.clipboardPaths) {
      const rel = abs.slice(root.length + 1), slash = rel.lastIndexOf("/");
      const parent = slash < 0 ? "" : rel.slice(0, slash);
      const name = slash < 0 ? rel : rel.slice(slash + 1);
      const path = parent ? `${root}/${parent}` : root;
      if (!parents.has(path)) parents.set(path, []);
      parents.get(path).push({ name, dir: false });
    }
    const sandbox = {
      View: class View {},
      window: () => ({ platform: "linux" }),
      notify: (notice) => io.notices.push(notice),
      readdir: async (path) => (parents.get(path) ?? []).map((entry) => ({
        name: entry.name,
        isDirectory: () => entry.dir,
      })),
      exec: async (program, args) => {
        if (program === "powershell") {
          const command = args.join(" ");
          if (command.includes("GetDataObject")) {
            return { code: 0, stdout: `${io.clipboardPaths.join("\n")}\nEFFECT:${io.cut ? 2 : 1}` };
          }
          io.calls.push({ program, kind: "clipboard-write" });
          return { code: 0, stdout: "" };
        }
        if (program === "cp" || program === "mv") {
          const from = args[args.length - 2];
          io.calls.push({ program, from });
          return from === io.failPath
            ? { code: 1, stderr: "simulated copy failure" }
            : { code: 0, stdout: "" };
        }
        throw new Error(`unexpected command: ${program}`);
      },
    };
    vm.runInNewContext(source, sandbox, { filename: "main.js" });
    const view = Object.create(sandbox.__copyPasteTests.FileTree.prototype);
    view.root = root;
    view.on = null;
    view.ctx = { root, on: null };
    view.entries = new Map();
    view.current = (ctx) => ctx === view.ctx;
    view.refresh = () => { io.refreshes++; };
    const tasks = [];
    const cx = {
      spawn: (task) => { tasks.push(task(cx)); },
      write_to_clipboard: (text) => io.textClipboard.push(text),
    };
    view.putClipboard({ rels: ["a/first.txt"], cut: false }, cx);
    await Promise.all(tasks.splice(0));
    assert.equal(io.notices.length, 0, "successful file Copy is silent");
    assert.equal(io.textClipboard[0], `${root}/a/first.txt`);

    view.paste("out", cx);
    await Promise.all(tasks);
    assert.equal(io.refreshes, 1, "paste refreshes the file tree");
    return io;
  }

  const successfulPaste = await exercisePaste();
  assert.equal(successfulPaste.notices.length, 0, "successful Paste is silent");
  assert.equal(successfulPaste.calls.filter((call) => call.program === "cp").length, 2);

  const partialPaste = await exercisePaste(`${root}/a/first.txt`);
  assert.equal(partialPaste.calls.filter((call) => call.program === "cp").length, 2,
    "one failure does not stop the rest of the batch");
  assert.equal(partialPaste.notices.length, 1, "partial paste still notifies about the failure");
  assert.match(partialPaste.notices[0].title, /could not be pasted/i);

  console.log("copy/paste helper tests passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
