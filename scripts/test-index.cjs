// Unit tests for the native project walk behind search (spec 0070), against the real
// `walkNative` in main.js.
//
// The bug these exist for: `buildIndex` used to start a PowerShell process that walked the
// whole project — 531 ms, paid on the first keystroke of every query. The native walk is 0.8 ms.
// But it is only faster if it prunes and limits exactly as the process branch did, so that is
// what is asserted here: the same paths, the same ceilings, and null on failure so the caller
// can fall back rather than show an empty result.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__idxTests = { walkNative, PRUNE, HOME_PRUNE };\n";

// A fake filesystem: `readdir` answers from a map, so a tree of any shape costs no disk.
function fakeFs(tree) {
  return {
    readdir: async (p) => {
      const key = p.replace(/\\/g, "/");
      if (!(key in tree)) throw new Error("ENOENT " + key);
      return tree[key].map(([name, dir]) => ({ name, isDirectory: () => dir }));
    },
  };
}

function run(tree, root, opts = {}) {
  const sandbox = { View: class View {}, readdir: fakeFs(tree).readdir, home: () => opts.home ?? "/nope" };
  vm.runInNewContext(source, sandbox, { filename: "main.js" });
  return sandbox.__idxTests.walkNative(root, opts.prune ?? sandbox.__idxTests.PRUNE, opts.depth ?? 12);
}

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

async function main() {
  // ── the shape the search reads ──────────────────────────────────────────────────────
  console.log("── what the walk answers ──");
  {
    const tree = {
      "/p": [["src", true], ["readme.md", false], ["a.ts", false]],
      "/p/src": [["lib", true], ["main.ts", false]],
      "/p/src/lib": [["deep.ts", false]],
    };
    const r = await run(tree, "/p");
    check("directories are in `dirs`", r.dirs.has("src") && r.dirs.has("src/lib"), [...r.dirs].join(","));
    check("files are not in `dirs`", !r.dirs.has("readme.md") && !r.dirs.has("src/main.ts"));
    check("every path is in `all`, files and folders", r.all.length === 6, r.all.join(","));
    check("paths are relative and slash-separated", r.all.includes("src/lib/deep.ts"), r.all.join(","));
    check("no leading ./", !r.all.some((p) => p.startsWith("./")), r.all.join(","));
  }

  // ── pruning ─────────────────────────────────────────────────────────────────────────
  console.log("── pruning is by name, at any depth ──");
  {
    const tree = {
      "/p": [["node_modules", true], ["src", true]],
      "/p/node_modules": [["pkg", true]],
      "/p/node_modules/pkg": [["i.js", false]],
      "/p/src": [["node_modules", true], ["a.ts", false]],
      "/p/src/node_modules": [["nested", true]],
      "/p/src/node_modules/nested": [["j.js", false]],
    };
    const r = await run(tree, "/p");
    check("a top-level node_modules is pruned", !r.all.some((p) => p.startsWith("node_modules")), r.all.join(","));
    check("a nested node_modules is pruned too", !r.all.some((p) => p.includes("node_modules")), r.all.join(","));
    check("its siblings survive", r.all.includes("src/a.ts"), r.all.join(","));
    check("the pruned folder is not listed either", !r.dirs.has("node_modules"));
  }

  console.log("── .git is pruned like any other name ──");
  {
    const tree = { "/p": [[".git", true], ["a.ts", false]], "/p/.git": [["config", false]] };
    const r = await run(tree, "/p");
    check("`.git` is absent", !r.all.some((p) => p === ".git" || p.startsWith(".git/")), r.all.join(","));
  }

  console.log("── the home prune applies only at home ──");
  {
    const tree = {
      "/h": [["Library", true], ["proj", true]],
      "/h/Library": [["x", false]],
      "/h/proj": [["Library", true]],
      "/h/proj/Library": [["y", false]],
    };
    const atHome = await run(tree, "/h", { home: "/h", prune: ["Library"] });
    check("at home, Library is skipped", !atHome.all.some((p) => p.startsWith("Library")), atHome.all.join(","));
    check("at home, a nested Library is skipped too", !atHome.all.some((p) => p === "proj/Library"), atHome.all.join(","));
  }

  // ── ceilings ───────────────────────────────────────────────────────────────────────
  console.log("── the depth limit ──");
  {
    const tree = { "/p": [] };
    for (let i = 0; i < 20; i++) {
      const parent = i === 0 ? "/p" : "/p/" + Array.from({ length: i }, (_, k) => "d" + k).join("/");
      tree[parent] = [["d" + i, true]];
    }
    const r = await run(tree, "/p", { depth: 3 });
    const deepest = Math.max(...r.all.map((p) => p.split("/").length));
    check("no path is deeper than the limit + 1", deepest <= 4, "deepest " + deepest);
  }

  console.log("── the 40,000 ceiling ──");
  {
    const tree = { "/p": [] };
    for (let i = 0; i < 45000; i++) tree["/p"].push(["f" + i, false]);
    const r = await run(tree, "/p");
    check("stops at 40,000 paths", r.all.length === 40000, String(r.all.length));
  }

  // ── the fallback contract ──────────────────────────────────────────────────────────
  console.log("── a refused read answers null, not an empty tree ──");
  {
    const sandbox = {
      View: class View {},
      readdir: async () => { throw new Error("outside every granted read root"); },
      home: () => "/nope",
    };
    vm.runInNewContext(source, sandbox, { filename: "main.js" });
    const r = await sandbox.__idxTests.walkNative("/p", sandbox.__idxTests.PRUNE, 12);
    check("null, so `buildIndex` falls back to a process", r === null, String(r));
  }

  console.log("── an empty folder is a valid answer, not a failure ──");
  {
    const r = await run({ "/p": [] }, "/p");
    check("empty, not null", r !== null && r.all.length === 0 && r.dirs.size === 0, JSON.stringify(r && r.all.length));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main();
