// Unit and integration tests for the three network commands (spec 0078).
//
// Two measured facts drive the whole file:
//
// 1. `git push` writes **success** to stderr, and `git fetch` with no remote exits 0 and prints
//    nothing. So the exit code is the only success test — a test that checks "stderr is empty"
//    would pass on a failed push and fail on a good one.
// 2. A 401 with Git Credential Manager configured **hangs**: 20 seconds was not enough. The
//    `-c credential.interactive=false` flag turns that into exit 128 in about a second. The last
//    section runs that against a real HTTP server, because it is the one failure mode that has
//    no visible symptom except a button that never comes back.
//
// The real-repository tests drive `net()` itself with `exec` wired to `spawnSync`, so the
// arguments, the remote choice, the error sentence and the re-read are all exercised rather than
// re-implemented here.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const vm = require("node:vm");
const { spawn, spawnSync } = require("node:child_process");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__netTests = { FileTree, netArgs, remoteOf, pullWords, pushWords, netWords, netDone, netHelp, netTaken, NET, NET_TIMEOUT, NET_LOCK_FOR };\n";

const sandbox = {
  View: class View {}, console,
  notify() {}, setShared() {}, shared() { return null; }, closeOverlay() {}, props() { return {}; },
  exec: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  readTextFile: () => Promise.resolve(null), writeTextFile: () => Promise.resolve(null),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  theme: () => ({}), settings: () => ({}), appHome: () => "/home", home: () => "/home",
  exists: () => Promise.resolve(false),
};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, netArgs, remoteOf, pullWords, pushWords, netWords, netDone, netHelp, netTaken, NET, NET_TIMEOUT, NET_LOCK_FOR } = sandbox.__netTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

// ── the arguments ────────────────────────────────────────────────────────────────────
console.log("── the credential guard is on all three (spec 0078) ──");
{
  check("NET is the config pair, not an env var", NET.join(" ") === "-c credential.interactive=false", NET.join(" "));
  for (const kind of ["fetch", "pull", "push"]) {
    const args = netArgs(kind, { remote: "origin", branch: "main", upstream: "origin/main" });
    check(`${kind} carries the guard`, args.join(" ").startsWith(NET.join(" ")), args.join(" "));
    check(`${kind} carries nothing before it`, args[0] === "-c" && args[1] === "credential.interactive=false", args.slice(0, 2).join(" "));
  }
}

console.log("── fetch: prune, no tags, one remote ──");
{
  const args = netArgs("fetch", { remote: "origin", branch: "main", upstream: "" });
  check("it is a fetch", args.includes("fetch"));
  check("`--prune` is there", args.includes("--prune"), args.join(" "));
  check("`--no-tags` is there", args.includes("--no-tags"), args.join(" "));
  check("no `--all`, which would fetch every remote", !args.includes("--all"), args.join(" "));
  check("the remote is last", args[args.length - 1] === "origin", args.join(" "));
  check("no branch argument: fetch has none", !args.includes("main"), args.join(" "));
}

console.log("── pull: --ff-only, and it never merges ──");
{
  const args = netArgs("pull", { remote: "origin", branch: "main", upstream: "origin/main" });
  check("it is a pull", args.includes("pull"));
  check("`--ff-only` is there", args.includes("--ff-only"), args.join(" "));
  check("no `--rebase`", !args.includes("--rebase"), args.join(" "));
  check("no `--no-ff`", !args.includes("--no-ff"), args.join(" "));
  check("remote then branch", args.slice(-2).join(" ") === "origin main", args.slice(-2).join(" "));
}

console.log("── push: --set-upstream only when there is none ──");
{
  const withUp = netArgs("push", { remote: "origin", branch: "main", upstream: "origin/main" });
  check("an existing upstream is left alone", !withUp.includes("--set-upstream"), withUp.join(" "));
  check("it still pushes to the remote and branch", withUp.slice(-2).join(" ") === "origin main", withUp.join(" "));

  const noUp = netArgs("push", { remote: "origin", branch: "main", upstream: "" });
  check("no upstream adds `--set-upstream`", noUp.includes("--set-upstream"), noUp.join(" "));
  check("the flag comes before the remote", noUp.indexOf("--set-upstream") < noUp.indexOf("origin"), noUp.join(" "));

  // A force push is a decision, not a side effect: nothing here may add it.
  for (const args of [withUp, noUp]) {
    check("no `--force`", !args.includes("--force") && !args.includes("-f") && !args.includes("--force-with-lease"), args.join(" "));
  }
}

// ── which remote ─────────────────────────────────────────────────────────────────────
console.log("── remoteOf picks the branch's own remote (spec 0078) ──");
{
  check("no remotes is the empty string", remoteOf([], "") === "", remoteOf([], ""));
  check("a single remote is used whatever the upstream says", remoteOf(["upstream"], "origin/main") === "upstream", remoteOf(["upstream"], "origin/main"));
  check("origin wins when there is one", remoteOf(["fork", "origin"], "") === "origin", remoteOf(["fork", "origin"], ""));
  check("otherwise the first in config order", remoteOf(["fork", "mirror"], "") === "fork", remoteOf(["fork", "mirror"], ""));
  check("the upstream's remote beats origin", remoteOf(["origin", "upstream"], "upstream/main") === "upstream", remoteOf(["origin", "upstream"], "upstream/main"));
  // A remote name may contain a slash, so a prefix match has to be the longest one.
  check("`team/fork` is not shadowed by `team`", remoteOf(["team", "team/fork"], "team/fork/main") === "team/fork", remoteOf(["team", "team/fork"], "team/fork/main"));
  check("an upstream naming no known remote falls back to origin", remoteOf(["origin"], "gone/main") === "origin", remoteOf(["origin"], "gone/main"));
  // Blank lines from a trailing newline must not become a remote called "".
  check("blank lines are ignored", remoteOf(["", "origin", ""], "") === "origin", remoteOf(["", "origin", ""], ""));
}

// ── the failure sentences ────────────────────────────────────────────────────────────
// Captured with `cat -A` from git 2.55.0.windows.2.
const DIRTY_PULL = [
  "From C:/tmp/r1",
  "   8e43feb..3e5913b  master     -> origin/master",
  "error: Your local changes to the following files would be overwritten by merge:",
  "\tf.txt",
  "\tg.txt",
  "Please commit your changes or stash them before you merge.",
  "Aborting",
  "",
].join("\n");
const DIVERGED_PULL = [
  "From C:/tmp/q1",
  "   12e19d4..6dc9c8b  master     -> origin/master",
  "hint: Diverging branches can't be fast-forwarded, you need to either:",
  "hint:",
  "hint: \tgit merge --no-ff",
  "hint:",
  "hint: or:",
  "hint:",
  "hint: \tgit rebase",
  "hint:",
  'hint: Disable this message with "git config set advice.diverging false"',
  "fatal: Not possible to fast-forward, aborting.",
  "",
].join("\n");
const REJECTED_PUSH = [
  "To C:/tmp/n4",
  " ! [rejected]        master -> master (fetch first)",
  "error: failed to push some refs to 'C:/tmp/n4'",
  "hint: Updates were rejected because the remote contains work that you do not",
  "hint: have locally. This is usually caused by another repository pushing to",
  "hint: the same ref. If you want to integrate the remote changes, use",
  "hint: 'git pull' before pushing again.",
  "hint: See the 'Note about fast-forwards' in 'git push --help' for details.",
  "",
].join("\n");
const NO_CREDENTIALS = "fatal: Cannot prompt because user interactivity has been disabled.\nfatal: unable to get password from user\n";

console.log("── a dirty pull names the files (spec 0078) ──");
{
  const said = pullWords(DIRTY_PULL, "Updating 8e43feb..3e5913b\n");
  check("it keeps git's verdict", said.includes("would be overwritten"), said);
  check("it names the first file", said.includes("f.txt"), said);
  check("it names the second", said.includes("g.txt"), said);
  check("`Please commit…` is not mistaken for a file", !said.includes("Please commit"), said);
  check("it stays one line", said.split("\n").length === 1, said);
  check("no `hint:`", !said.includes("hint:"), said);
}

console.log("── a diverged pull says why, not just that it stopped ──");
{
  const said = pullWords(DIVERGED_PULL, "");
  // git's own `fatal:` here is "Not possible to fast-forward, aborting." — true and unhelpful.
  check("it does not answer git's bare fatal line", !said.includes("Not possible to fast-forward"), said);
  check("it says the branches diverge", /Diverging branches can't be fast-forwarded/.test(said), said);
  check("it says the panel will not merge", /does not merge/.test(said), said);
  check("it stays one line", said.split("\n").length === 1, said);
}

console.log("── a rejected push says `rejected`, not `failed to push some refs` ──");
{
  const said = pushWords(REJECTED_PUSH, "");
  check("it says rejected", /^Push rejected/.test(said), said);
  check("it keeps git's reason", said.includes("fetch first"), said);
  check("it does not quote the useless `error:` line", !said.includes("failed to push some refs"), said);
  check("no `hint:`", !said.includes("hint:"), said);
  check("one line", said.split("\n").length === 1, said);
}

console.log("── the 401 refusal gets a next step ──");
{
  const said = netWords("fetch", NO_CREDENTIALS, "");
  check("the fetch path keeps git's sentence", said.includes("Cannot prompt"), said);
  const help = netHelp("fetch", said);
  check("and adds where to fix it", /terminal/.test(help), help);
  check("no help for an unrelated failure", netHelp("fetch", "fatal: repository not found") === "", netHelp("fetch", "fatal: repository not found"));
}

console.log("── netWords dispatches by kind, and never answers empty ──");
{
  check("pull goes to pullWords", netWords("pull", DIRTY_PULL, "").includes("f.txt"), netWords("pull", DIRTY_PULL, ""));
  check("push goes to pushWords", netWords("push", REJECTED_PUSH, "").startsWith("Push rejected"), netWords("push", REJECTED_PUSH, ""));
  check("fetch goes to gitWords", netWords("fetch", "fatal: repository 'x' not found\n", "").startsWith("fatal:"), netWords("fetch", "fatal: repository 'x' not found\n", ""));
  check("nothing at all still says something", netWords("fetch", "", "").length > 0, netWords("fetch", "", ""));
  check("pull has a fallback", netWords("pull", "", "") === "Cannot pull", netWords("pull", "", ""));
  check("push has a fallback", netWords("push", "", "") === "Cannot push", netWords("push", "", ""));
}

// ── the success sentences ────────────────────────────────────────────────────────────
console.log("── success says where the branch stands (spec 0078) ──");
{
  check("fetch behind 2", netDone("fetch", { ahead: 0, behind: 2 }) === "Fetched · ↓2 ↑0", netDone("fetch", { ahead: 0, behind: 2 }));
  check("fetch with nothing new", netDone("fetch", { ahead: 0, behind: 0 }) === "Fetched · already up to date", netDone("fetch", { ahead: 0, behind: 0 }));
  check("pull of one commit is singular", netDone("pull", {}, 1) === "Pulled 1 commit", netDone("pull", {}, 1));
  check("pull of three is plural", netDone("pull", {}, 3) === "Pulled 3 commits", netDone("pull", {}, 3));
  check("a pull that moved nothing", netDone("pull", {}, 0) === "Already up to date", netDone("pull", {}, 0));
  check("push of one is singular", netDone("push", {}, 1) === "Pushed 1 commit", netDone("push", {}, 1));
  check("a push that moved nothing", netDone("push", {}, 0) === "Everything up-to-date", netDone("push", {}, 0));
  check("the timeout is 20 s", NET_TIMEOUT === 20000, String(NET_TIMEOUT));
}

// ── the real repository ──────────────────────────────────────────────────────────────
// `net()` is driven directly, with `exec` wired to `spawnSync` so the real arguments reach the
// real git. A temp folder holds a bare remote and two clones.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ftnet-"));
const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
const must = (cwd, args) => {
  const r = git(cwd, args);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} in ${cwd}: ${r.stderr}`);
  return r.stdout;
};

const bare = path.join(TMP, "remote.git");
fs.mkdirSync(bare, { recursive: true });
must(TMP, ["init", "-q", "--bare", bare]);
const a = path.join(TMP, "a"), b = path.join(TMP, "b");
must(TMP, ["clone", "-q", bare, a]);
must(TMP, ["clone", "-q", bare, b]);
for (const d of [a, b]) {
  must(d, ["config", "user.email", "t@t.t"]);
  must(d, ["config", "user.name", "t"]);
}
fs.writeFileSync(path.join(a, "f.txt"), "one\n");
must(a, ["add", "-A"]);
must(a, ["commit", "-qm", "first"]);
must(a, ["push", "-q", "-u", "origin", "master"]);
must(b, ["pull", "-q", "--ff-only"]);

// A view whose `git` is read from disk, and whose `readChanges` calls back the way the real one
// does — that callback is where the toast lives, so a test that skips it skips the message.
const view = (root) => {
  const v = Object.create(FileTree.prototype);
  Object.assign(v, {
    root, on: null, ctx: { root, on: null, key: JSON.stringify([root, null]) },
    cursor: "", marks: new Set(), busy: null,
    chg: { msg: "", busy: null, error: null },
    current: () => true,
    notify() {},
    refresh() {},
    readChanges(cx, then) { if (then) then(); },
    rows: () => [],
  });
  return v;
};
const cx = () => ({ notify() {}, spawn: (fn) => fn({ notify() {} }) });

// ── one command per repository, across panels ────────────────────────────────────────
// Found on a real panel: the layout's copy and a split both receive every command, so one `pull`
// ran twice in one repository and git answered `Cannot fast-forward to multiple branches`
// (measured — each alone succeeds). The claim lives in `shared()` so both copies see it.
//
// A function because the second half awaits: everything below runs inside the one async block
// that owns the temp repository.
async function lockTests() {
  console.log("── a second panel cannot start the same command (spec 0078) ──");
  {
    const now = 1_000_000;
    check("nothing claimed is not taken", netTaken(null, "/r", null, now) === false);
    check("a claim on this folder is taken", netTaken({ root: "/r", on: null, at: now - 1000 }, "/r", null, now) === true);
    check("a claim on another folder is not", netTaken({ root: "/other", on: null, at: now - 1000 }, "/r", null, now) === false);
    // Two panels on different machines are different repositories, even at the same path.
    check("a claim on another machine is not", netTaken({ root: "/r", on: "m2", at: now - 1000 }, "/r", null, now) === false);
    check("`undefined` and `null` are the same machine", netTaken({ root: "/r", on: null, at: now - 1000 }, "/r", undefined, now) === true);
    // A command killed by the timeout leaves its claim; it must not outlive the longest command.
    check("a claim older than the window is stale", netTaken({ root: "/r", on: null, at: now - NET_LOCK_FOR - 1 }, "/r", null, now) === false);
    check("a claim inside the window holds", netTaken({ root: "/r", on: null, at: now - NET_LOCK_FOR + 1 }, "/r", null, now) === true);
    check("the window outlasts the exec timeout", NET_LOCK_FOR > NET_TIMEOUT, `${NET_LOCK_FOR} vs ${NET_TIMEOUT}`);
    check("a garbage claim is ignored", netTaken({ root: "/r", on: null, at: "soon" }, "/r", null, now) === false);
    check("a non-object claim is ignored", netTaken("x", "/r", null, now) === false);
  }

  console.log("── two panels on one repository: one runs, one refuses ──");
  {
    // The claim is real `shared()` state here, so the second call sees the first one's.
    const store = new Map();
    sandbox.shared = (k) => store.get(k) ?? null;
    sandbox.setShared = (k, v) => { store.set(k, v); return null; };
    const root = path.join(os.tmpdir(), "ftnet-lock");
    const first = view(root), second = view(root);
    // `head` and the sha answer below have to agree, or the staleness check (spec 0080)
    // refuses both panels before the lock is reached — and the lock is what this tests.
    const LOCK_SHA = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0";
    first.git = second.git = { top: root, prefix: "", head: LOCK_SHA, branch: { head: "main", upstream: "origin/main", ahead: 0, behind: 0 } };
    const started = [];
    let release;
    sandbox.exec = (cmd, args) => {
      started.push(args.join(" "));
      if (args.includes("--verify")) return Promise.resolve({ code: 0, stdout: LOCK_SHA + "\n", stderr: "" });
      if (args.includes("symbolic-ref")) return Promise.resolve({ code: 0, stdout: "refs/heads/main\n", stderr: "" });
      if (args.includes("remote")) return Promise.resolve({ code: 0, stdout: "origin\n", stderr: "" });
      // The first command parks until the test lets it go, which is when the second one tries.
      return new Promise((r) => { release = () => r({ code: 0, stdout: "", stderr: "" }); });
    };
    first.net("fetch", cx());
    await new Promise((r) => setTimeout(r, 20));
    check("the first panel claimed the folder", Boolean(store.get("filetree.net")), JSON.stringify(store.get("filetree.net")));
    second.net("fetch", cx());
    await new Promise((r) => setTimeout(r, 20));
    check("the second panel refused", /already running in another panel/.test(String(second.chg.error)), String(second.chg.error));
    check("only one git command reached the repository", started.filter((c) => /\bfetch\b/.test(c)).length === 1, started.join(" | "));
    release();
    for (let i = 0; i < 100 && first.chg.busy; i++) await new Promise((r) => setTimeout(r, 5));
    check("the claim is released when the command ends", store.get("filetree.net") === null, JSON.stringify(store.get("filetree.net")));
    check("the first panel has no error", first.chg.error === null, String(first.chg.error));
    // Put the sandbox back: the real-repository tests read `git` from disk.
    sandbox.shared = () => null;
    sandbox.setShared = () => null;
  }
}

// Reads the branch the way `readGit` does, from `status -b`, so `net` sees a real answer.
const branchOf = (root) => {
  const line = must(root, ["status", "--porcelain=v1", "-b"]).split("\n")[0];
  const up = line.match(/\.\.\.(\S+?)(?:\s|$)/)?.[1] ?? "";
  return {
    head: line.replace(/^## /, "").match(/^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.|\s|$)/)?.[1] ?? "",
    upstream: up,
    ahead: Number(line.match(/ahead (\d+)/)?.[1] ?? 0),
    behind: Number(line.match(/behind (\d+)/)?.[1] ?? 0),
  };
};
const run = async (root, kind) => {
  const v = view(root);
  // `head` is what the staleness check compares against (spec 0080), so this test's list is
  // read at the repository's real HEAD — otherwise every command is refused before it runs.
  v.git = { top: root, prefix: "", head: must(root, ["rev-parse", "HEAD"]).trim(), branch: branchOf(root) };
  sandbox.exec = (cmd, args, opts) => {
    const r = spawnSync(cmd, args, { cwd: opts?.cwd ?? root, encoding: "utf8", windowsHide: true });
    return Promise.resolve({ code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" });
  };
  v.net(kind, cx());
  for (let i = 0; i < 200 && v.chg.busy; i++) await new Promise((r) => setTimeout(r, 10));
  return v;
};

(async () => {
  await lockTests();
  console.log("── a real push moves the branch and the remote ──");
  {
    fs.writeFileSync(path.join(a, "f.txt"), "two\n");
    must(a, ["commit", "-qam", "second"]);
    const before = branchOf(a);
    check("the branch is ahead by one before pushing", before.ahead === 1, JSON.stringify(before));
    const v = await run(a, "push");
    check("no error", v.chg.error === null, String(v.chg.error));
    check("the branch is no longer ahead", branchOf(a).ahead === 0, JSON.stringify(branchOf(a)));
    check("the remote has the commit", must(bare, ["log", "--oneline", "-1"]).includes("second"), must(bare, ["log", "--oneline", "-1"]));
    check("the command is not left busy", v.chg.busy === null, String(v.chg.busy));
  }

  console.log("── a real fetch makes `↓n` appear ──");
  {
    must(b, ["pull", "-q", "--ff-only"]);
    fs.writeFileSync(path.join(b, "f.txt"), "three\n");
    must(b, ["commit", "-qam", "third"]);
    must(b, ["push", "-q"]);
    check("the first clone is behind before fetching", branchOf(a).behind === 0, JSON.stringify(branchOf(a)));
    const v = await run(a, "fetch");
    check("fetch succeeded", v.chg.error === null, String(v.chg.error));
    check("the branch now knows it is behind", branchOf(a).behind === 1, JSON.stringify(branchOf(a)));
  }

  console.log("── a real pull fast-forwards ──");
  {
    const v = await run(a, "pull");
    check("pull succeeded", v.chg.error === null, String(v.chg.error));
    check("behind is back to zero", branchOf(a).behind === 0, JSON.stringify(branchOf(a)));
    check("the file has the remote text", fs.readFileSync(path.join(a, "f.txt"), "utf8").includes("three"), fs.readFileSync(path.join(a, "f.txt"), "utf8"));
  }

  console.log("── a diverged pull is refused and changes nothing ──");
  {
    // Both sides commit; `a` pulls and must refuse rather than merge.
    fs.writeFileSync(path.join(b, "f.txt"), "remote-side\n");
    must(b, ["commit", "-qam", "remote side"]);
    must(b, ["push", "-q"]);
    fs.writeFileSync(path.join(a, "f.txt"), "local-side\n");
    must(a, ["commit", "-qam", "local side"]);
    const headBefore = must(a, ["rev-parse", "HEAD"]).trim();
    const v = await run(a, "pull");
    check("the pull failed", Boolean(v.chg.error), String(v.chg.error));
    check("it says the branches diverge", /Diverging/.test(String(v.chg.error)), String(v.chg.error));
    check("it says the panel does not merge", /does not merge/.test(String(v.chg.error)), String(v.chg.error));
    check("no merge commit was made", must(a, ["rev-parse", "HEAD"]).trim() === headBefore, must(a, ["rev-parse", "HEAD"]).trim());
    check("the worktree still has the local text", fs.readFileSync(path.join(a, "f.txt"), "utf8").includes("local-side"), fs.readFileSync(path.join(a, "f.txt"), "utf8"));
  }

  console.log("── a dirty worktree stops a pull and names the file ──");
  {
    // Back to a fast-forwardable state first.
    must(a, ["reset", "-q", "--hard", "origin/master"]);
    fs.writeFileSync(path.join(b, "f.txt"), "next-remote\n");
    must(b, ["commit", "-qam", "next remote"]);
    must(b, ["push", "-q"]);
    fs.writeFileSync(path.join(a, "f.txt"), "uncommitted\n");
    const v = await run(a, "pull");
    check("the pull failed", Boolean(v.chg.error), String(v.chg.error));
    check("the error names f.txt", /f\.txt/.test(String(v.chg.error)), String(v.chg.error));
    check("the file was not overwritten", fs.readFileSync(path.join(a, "f.txt"), "utf8").includes("uncommitted"), fs.readFileSync(path.join(a, "f.txt"), "utf8"));
    must(a, ["checkout", "--", "f.txt"]);
  }

  console.log("── no remote: no process, and a sentence ──");
  {
    const solo = path.join(TMP, "solo");
    fs.mkdirSync(solo, { recursive: true });
    must(solo, ["init", "-q"]);
    must(solo, ["config", "user.email", "t@t.t"]);
    must(solo, ["config", "user.name", "t"]);
    fs.writeFileSync(path.join(solo, "x.txt"), "x\n");
    must(solo, ["add", "-A"]);
    must(solo, ["commit", "-qm", "solo"]);
    const v = view(solo);
    v.git = { top: solo, prefix: "", head: must(solo, ["rev-parse", "HEAD"]).trim(), branch: branchOf(solo) };
    const ran = [];
    const sha = must(solo, ["rev-parse", "HEAD"]).trim();
    sandbox.exec = (cmd, args) => {
      ran.push(args.join(" "));
      // The staleness check (spec 0080) runs first and must see the sha this list was read at.
      if (args.includes("--verify")) return Promise.resolve({ code: 0, stdout: sha + "\n", stderr: "" });
      // The branch half of the check, which this fake has to answer for the same reason.
      if (args.includes("symbolic-ref")) return Promise.resolve({ code: 0, stdout: "refs/heads/master\n", stderr: "" });
      return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    };
    v.net("fetch", cx());
    for (let i = 0; i < 100 && v.chg.busy; i++) await new Promise((r) => setTimeout(r, 5));
    check("the error is the missing remote", v.chg.error === "No remote configured", String(v.chg.error));
    // `git remote` is how the answer is known, so that one has to run. `git fetch` must not:
    // here it exits 0 and prints nothing, so running it would have looked like success.
    check("`git remote` was asked", ran.some((c) => c.includes(" remote")), ran.join(" | "));
    check("no `git fetch` was started", !ran.some((c) => /\bfetch\b/.test(c)), ran.join(" | "));
  }

  console.log("── a detached HEAD is refused before any process ──");
  {
    must(a, ["checkout", "-q", "--detach"]);
    const v = view(a);
    // Detached: 0075's own refusal fires before the staleness check, so `head` is the real sha.
    v.git = { top: a, prefix: "", head: must(a, ["rev-parse", "HEAD"]).trim(),
      branch: { head: "detached", upstream: "", ahead: 0, behind: 0 } };
    let ran = false;
    sandbox.exec = () => { ran = true; return Promise.resolve({ code: 0, stdout: "", stderr: "" }); };
    v.net("pull", cx());
    for (let i = 0; i < 100 && v.chg.busy; i++) await new Promise((r) => setTimeout(r, 5));
    check("the error says detached", /Detached HEAD/.test(String(v.chg.error)), String(v.chg.error));
    check("no git process was started", ran === false, String(ran));
    must(a, ["checkout", "-q", "master"]);
  }

  // ── the hang ───────────────────────────────────────────────────────────────────────
  console.log("── 401 returns in about a second with the guard (spec 0078) ──");
  {
    const server = http.createServer((req, res) => {
      res.writeHead(401, { "WWW-Authenticate": 'Basic realm="test"' });
      res.end();
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    const hung = path.join(TMP, "hung");
    fs.mkdirSync(hung, { recursive: true });
    must(hung, ["init", "-q"]);
    must(hung, ["config", "user.email", "t@t.t"]);
    must(hung, ["config", "user.name", "t"]);
    fs.writeFileSync(path.join(hung, "x.txt"), "x\n");
    must(hung, ["add", "-A"]);
    must(hung, ["commit", "-qm", "x"]);
    must(hung, ["remote", "add", "origin", `http://127.0.0.1:${port}/x.git`]);
    // The proxy in the user's global config would route this elsewhere; unset it for the probe.
    must(hung, ["config", "http.proxy", ""]);
    must(hung, ["config", "https.proxy", ""]);

    const started = Date.now();
    // **Asynchronous on purpose.** `spawnSync` blocks the event loop, so a server in this same
    // process can never answer and the fetch waits for a connection nobody accepts — the test
    // would report a hang that only its own harness caused (it did, the first time).
    const r = await new Promise((resolve) => {
      const p = spawn("git", [...NET, "fetch", "origin"], { cwd: hung, windowsHide: true });
      let out = "", err = "";
      p.stdout.on("data", (d) => { out += d; });
      p.stderr.on("data", (d) => { err += d; });
      p.on("close", (code) => resolve({ status: code, stdout: out, stderr: err }));
    });
    const took = Date.now() - started;
    server.close();
    check("the fetch failed", r.status !== 0, `status=${r.status} stderr=${r.stderr}`);
    check("it did not hang (under 5 s)", took < 5000, `${took} ms`);
    // Which sentence git chose depends on whether a helper is configured, but every version of
    // "it refused instead of prompting" is a non-zero exit inside the window.
    const text = `${r.stderr}${r.stdout}`;
    check("it refused rather than prompting", /Cannot prompt|interactively has been disabled|Authentication failed|could not read|401/i.test(text), text.slice(0, 300));
    // The flag must be the thing that did it, so the argument list is checked, not the outcome.
    check("the guard was on the command line", NET.join(" ") === "-c credential.interactive=false", NET.join(" "));
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
