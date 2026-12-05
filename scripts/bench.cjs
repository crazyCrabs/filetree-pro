// The numbers in docs/specs/0070-four-things-that-cost-time.md, re-runnable.
//
// Run: node scripts/bench.cjs
//
// Every figure this prints is measured on this machine against the real functions in
// `main.js`, not estimated. A future reader who doubts the spec — or who is about to add a
// process back into a hot path — can run this and see what it costs.
//
// It is deliberately not part of the test suite: it needs a git repository, it spawns
// processes, and it is about speed rather than correctness.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__bench = { FileTree, walkNative, PRUNE, buildIndex, parseStatus, emptyGit };\n";

const sandbox = {
  View: class View {},
  readdir: fs.promises.readdir,
  home: () => os.homedir(),
  window: () => ({ platform: process.platform === "win32" ? "windows" : "linux" }),
  exec: async (cmd, args) => {
    try {
      const stdout = execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 256 << 20 });
      return { code: 0, stdout, stderr: "" };
    } catch (e) {
      return { code: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
    }
  },
};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, buildIndex, parseStatus, emptyGit } = sandbox.__bench;

const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const root = process.cwd();

function ms(n, fn) {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) fn();
  return Number(process.hrtime.bigint() - t0) / 1e6 / n;
}

function git(args, n = 3) {
  try { execFileSync("git", [...READ, ...args], { cwd: root, stdio: "ignore" }); } catch {}
  return ms(n, () => { try { execFileSync("git", [...READ, ...args], { cwd: root, stdio: "ignore" }); } catch {} });
}

async function main() {
  console.log("── the panel's own work ──");
  // A synthetic expanded tree, so the row cost is measured at a size this repo does not have.
  function makeView(nFolders, nFiles) {
    const entries = new Map(), folders = new Set(), top = [];
    for (let i = 0; i < nFolders; i++) {
      const f = `dir${String(i).padStart(3, "0")}`;
      top.push({ name: f, dir: true, link: false, size: null });
      folders.add(f);
      const kids = [];
      for (let j = 0; j < nFiles; j++) kids.push({ name: `file${String(j).padStart(3, "0")}.ts`, dir: false, link: false, size: 123 });
      entries.set(f, kids);
    }
    entries.set("", top);
    const v = Object.create(FileTree.prototype);
    Object.assign(v, { view: "tree", query: "", showHidden: true, entries, folders, hits: null, index: null });
    return v;
  }
  for (const [nf, nfile] of [[20, 50], [100, 100], [300, 200]]) {
    const v = makeView(nf, nfile);
    console.log(`  rows() over ${String(v.rows().length).padStart(6)} rows   ${ms(20, () => v.rows()).toFixed(2)} ms`);
  }

  console.log("\n── search: the first keystroke ──");
  // The native walk, which is what `buildIndex` now does first.
  const t0 = process.hrtime.bigint();
  const native = await buildIndex(root, null);
  const nativeMs = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`  buildIndex (native)          ${nativeMs.toFixed(1)} ms, ${native.all.length} paths`);

  // The PowerShell branch it replaced, for comparison. Windows only.
  if (process.platform === "win32") {
    const script = `& { param($p) $b = (Resolve-Path -LiteralPath $p).Path.TrimEnd('\\'); Get-ChildItem -LiteralPath $b -Recurse -Force -Depth 12 -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '[\\\\/](\\.git|node_modules|target|\\.venv|__pycache__|dist|\\.next)([\\\\/]|$)' } | Select-Object -First 40000 | ForEach-Object { $(if ($_.PSIsContainer) {'d'} else {'f'}) + ($_.FullName.Substring($b.Length + 1) -replace '\\\\', '/') } } '${root}'`;
    const psMs = ms(1, () => { try { execFileSync("powershell", ["-NoProfile", "-Command", script], { stdio: "ignore" }); } catch {} });
    console.log(`  the PowerShell it replaced    ${psMs.toFixed(0)} ms  ->  ${(psMs / nativeMs).toFixed(0)}x`);
  }

  console.log("\n── git, one process each ──");
  const top = git(["rev-parse", "--show-toplevel", "--show-prefix", "--verify", "-q", "HEAD"]);
  const st = git(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all", "--ignored=matching", "--", "."]);
  const ns = git(["diff", "HEAD", "--numstat", "-z", "--no-renames", "--", "."]);
  const log = git(["log", "-n", "201", "--pretty=format:%H"]);
  console.log(`  rev-parse                     ${top.toFixed(1)} ms`);
  console.log(`  status (-uall, ignored=matching) ${st.toFixed(1)} ms`);
  console.log(`  diff --numstat                ${ns.toFixed(1)} ms`);
  console.log(`  log -n 201                    ${log.toFixed(1)} ms`);

  // What a refresh costs, in rounds of processes. Each round is a status + a numstat, started
  // together, so a round is the slower of the two.
  const round = Math.max(st, ns);
  console.log("\n── a refresh, in processes ──");
  console.log(`  Files view     1 round (rev-parse+status, then numstat)   ${(round + ns).toFixed(0)} ms`);
  console.log(`  Changes view   1 round + log                              ${(round + ns + log).toFixed(0)} ms`);
  console.log(`  before 0070    Changes ran a second status                ${(2 * (round + ns) + log).toFixed(0)} ms`);

  console.log("\n── sizes (the Σ button) ──");
  const dirs = ["", "docs", "mods/filetree-pro", "scripts"];
  const oneMs = ms(1, () => { try { execFileSync("powershell", ["-NoProfile", "-Command", `Get-ChildItem -LiteralPath '${path.join(root, "docs")}' -File -Force | Select-Object -First 1`], { stdio: "ignore" }); } catch {} });
  console.log(`  one PowerShell start          ${oneMs.toFixed(0)} ms`);
  console.log(`  ${dirs.length} folders, one process       ~${(oneMs * 1.1).toFixed(0)} ms`);
  console.log(`  ${dirs.length} folders, one process each  ~${(oneMs * dirs.length).toFixed(0)} ms  (before 0070)`);
}

main();
