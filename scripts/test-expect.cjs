// Tests for the staleness check (spec 0080): "is this list still describing the repository?"
//
// The bug: every write trusted that the rows on screen were current. Between two 10-second
// reads a `git checkout` or a `git reset` in a terminal makes that false, and a stage then acts
// on a same-named file in another history — a commit lands on a branch nobody was looking at.
//
// Two measured facts shape the code, and the assertions here:
//
// 1. `rev-parse --show-toplevel --show-prefix --verify -q HEAD` already answers HEAD's sha on
//    its third line. It was only used to decide "is there a commit yet", so keeping it costs
//    no process.
// 2. `--verify` refuses any argument that is not a revision — `--verify -q HEAD
//    --symbolic-full-name HEAD` exits 1 even with a valid HEAD — so the branch name is a
//    separate question, and `staleReason` asks it separately.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__exTests = { FileTree, headMoved, branchMoved, emptyGit };\n";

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
const { FileTree, headMoved, branchMoved, emptyGit } = sandbox.__exTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

// ── the two sentences ────────────────────────────────────────────────────────────────
console.log("── the same sha is not a move (spec 0080) ──");
{
  const sha = "a1b2c3d4e5f6a7b8c9d0";
  check("identical shas answer nothing", headMoved(sha, sha) === "", headMoved(sha, sha));
  check("a different sha answers", headMoved(sha, "ffffffffffffffff") !== "", headMoved(sha, "ffffffffffffffff"));
  check("the sentence says `HEAD moved`", /HEAD moved/.test(headMoved(sha, "ffffffff")), headMoved(sha, "ffffffff"));
  // The short sha in the sentence is the one the list was read at, not the new one — the point
  // is "what you were looking at", which is what a person can compare against the history.
  check("it names the sha the list was read at", headMoved(sha, "ffffffff").includes("a1b2c3d"), headMoved(sha, "ffffffff"));
  check("it says how to recover", /refresh/.test(headMoved(sha, "ffffffff")), headMoved(sha, "ffffffff"));
  check("it stays one line", headMoved(sha, "ffffffff").split("\n").length === 1, headMoved(sha, "ffffffff"));
}

console.log("── an empty repository is not a moved one (spec 0080) ──");
{
  // `git init` then `git add` is legal and common. Both sides are "" until the first commit, so
  // the check must pass — a rule that says "HEAD must exist" would block the first stage.
  check("both empty is not a move", headMoved("", "") === "", headMoved("", ""));
  check("undefined on both sides is not a move", headMoved(undefined, undefined) === "", headMoved(undefined, undefined));
  check("null on both sides is not a move", headMoved(null, null) === "", headMoved(null, null));
  // A commit appearing *is* a move: the list was read before it existed.
  const born = headMoved("", "a1b2c3d4e5f6");
  check("a first commit is a move", born !== "", born);
  check("it names `(no commit)` as where the list was read", born.includes("(no commit)"), born);
  // And a reset back to nothing is a move in the other direction.
  check("losing HEAD is a move", headMoved("a1b2c3d4e5f6", "") !== "", headMoved("a1b2c3d4e5f6", ""));
}

console.log("── a different branch is a different sentence (spec 0080) ──");
{
  check("the same branch answers nothing", branchMoved("master", "master") === "", branchMoved("master", "master"));
  const moved = branchMoved("master", "main");
  check("a different branch answers", moved !== "", moved);
  check("it says `different branch`", /different branch/.test(moved), moved);
  check("it names the old branch", moved.includes("master"), moved);
  check("it says how to recover", /refresh/.test(moved), moved);
  // An unknown old name is not a move: a read that failed did not see a branch to compare, and
  // refusing every write after one failed read would make the panel unusable.
  check("an empty old name is not a move", branchMoved("", "main") === "", branchMoved("", "main"));
  check("a missing old name is not a move", branchMoved(undefined, "main") === "", branchMoved(undefined, "main"));
  // The new name being empty (detached) is a move — but 0075 already refuses that with a better
  // sentence, so this only has to not crash.
  check("a detached now is still a difference", branchMoved("master", "") !== "", branchMoved("master", ""));
}

// ── the real repository ──────────────────────────────────────────────────────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ftexpect-"));
const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
const must = (cwd, args) => {
  const r = git(cwd, args);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} in ${cwd}: ${r.stderr}`);
  return r.stdout;
};
const repo = (name) => {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir, { recursive: true });
  must(dir, ["init", "-q"]);
  must(dir, ["config", "user.email", "t@t.t"]);
  must(dir, ["config", "user.name", "t"]);
  return dir;
};
// The panel's own read: toplevel, prefix, and HEAD's sha on the third line.
const readHead = (dir) => {
  const r = git(dir, ["rev-parse", "--show-toplevel", "--show-prefix", "--verify", "-q", "HEAD"]);
  const lines = String(r.stdout ?? "").split("\n");
  return { top: lines[0]?.trim() ?? "", prefix: lines[1]?.trim() ?? "", head: (lines[2] ?? "").trim(), code: r.status };
};
const branchOf = (dir) => {
  const r = git(dir, ["symbolic-ref", "-q", "HEAD"]);
  return r.status === 0 ? String(r.stdout).trim().replace(/^refs\/heads\//, "") : "";
};

const view = (root, head, branch) => {
  const v = Object.create(FileTree.prototype);
  Object.assign(v, {
    root, on: null, ctx: { root, on: null, key: JSON.stringify([root, null]) },
    git: { ...emptyGit(), top: root, head, branch: { head: branch, upstream: "", ahead: 0, behind: 0 } },
    current: () => true,
  });
  return v;
};
const wire = () => {
  sandbox.exec = (cmd, args, opts) => {
    const r = spawnSync(cmd, args, { cwd: opts?.cwd, encoding: "utf8", windowsHide: true });
    return Promise.resolve({ code: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" });
  };
};

(async () => {
  console.log("── the read already carries HEAD's sha (spec 0080) ──");
  {
    const a = repo("sha");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    const seen = readHead(a);
    check("the third line is the sha", /^[0-9a-f]{40}$/.test(seen.head), seen.head);
    check("it equals `rev-parse HEAD`", seen.head === must(a, ["rev-parse", "HEAD"]).trim(), seen.head);
    // An empty repository answers only two lines — that is why the third being missing means
    // "no commit yet", not "the command failed".
    const b = repo("empty");
    const empty = readHead(b);
    check("an empty repository has no sha", empty.head === "", JSON.stringify(empty));
    check("but it still names the toplevel", empty.top.length > 0, JSON.stringify(empty));
  }

  console.log("── an unchanged list passes the check (regression) ──");
  {
    const a = repo("same");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    wire();
    const seen = readHead(a);
    const v = view(a, seen.head, branchOf(a));
    check("nothing moved, so no sentence", (await v.staleReason(v.ctx, true)) === "", await v.staleReason(v.ctx, true));
  }

  console.log("── a reset makes the list stale (spec 0080) ──");
  {
    const a = repo("reset");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    fs.writeFileSync(path.join(a, "f.txt"), "two\n");
    must(a, ["commit", "-qam", "second"]);
    const seen = readHead(a);
    must(a, ["reset", "-q", "--hard", "HEAD~1"]);
    wire();
    const v = view(a, seen.head, branchOf(a));
    const said = await v.staleReason(v.ctx, false);
    check("the reset is noticed", said !== "", said);
    check("it says `HEAD moved`", /HEAD moved/.test(said), said);
    check("it names the sha the list was read at", said.includes(seen.head.slice(0, 7)), said);
    // The branch did not change, so the branch half must stay quiet.
    check("the branch half stays quiet", !/different branch/.test(said), said);
  }

  console.log("── a checkout to another branch is noticed by `commit` ──");
  {
    const a = repo("checkout");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    const base = branchOf(a);
    must(a, ["checkout", "-q", "-b", "other"]);
    fs.writeFileSync(path.join(a, "g.txt"), "x\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "on other"]);
    // Go back so the two branches differ in sha as well; then point both at one commit, which is
    // the case the branch check exists for.
    must(a, ["checkout", "-q", base]);
    const seen = readHead(a);
    must(a, ["checkout", "-q", "other"]);
    wire();
    const v = view(a, seen.head, base);
    const said = await v.staleReason(v.ctx, true);
    check("the checkout is noticed", said !== "", said);
    // Both the sha and the branch changed here, and the sha is checked first — either sentence
    // is correct, but it must be one of them and never empty.
    check("it is one of the two sentences", /HEAD moved|different branch/.test(said), said);
  }

  console.log("── two branches on one commit: the branch check is what saves it ──");
  {
    const a = repo("twobranch");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    const base = branchOf(a);
    must(a, ["branch", "twin"]);
    must(a, ["checkout", "-q", "twin"]);
    const seen = readHead(a);
    check("both branches point at the same sha", seen.head === must(a, [ "rev-parse", base ]).trim(), seen.head);
    wire();
    // Stage and discard only compare the sha: nothing moved, so they are allowed.
    const loose = view(a, seen.head, base);
    check("stage allows it — the history is the same", (await loose.staleReason(loose.ctx, false)) === "", await loose.staleReason(loose.ctx, false));
    // Commit compares the branch too: the commit would land on `twin`, not `base`.
    const strict = view(a, seen.head, base);
    const said = await strict.staleReason(strict.ctx, true);
    check("commit refuses it", said !== "", said);
    check("it names the branch the list was read on", said.includes(base), said);
    check("it says `different branch`", /different branch/.test(said), said);
  }

  console.log("── an empty repository can be staged into (spec 0080) ──");
  {
    const a = repo("born");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    const seen = readHead(a);
    check("the list was read with no HEAD", seen.head === "", seen.head);
    wire();
    const v = view(a, seen.head, branchOf(a));
    check("nothing moved, so staging is allowed", (await v.staleReason(v.ctx, false)) === "", await v.staleReason(v.ctx, false));
    // And once the first commit exists, the same list is stale.
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    const said = await v.staleReason(v.ctx, false);
    check("the first commit makes it stale", said !== "", said);
    check("it says the list was read with no commit", /\(no commit\)/.test(said), said);
  }

  console.log("── a fetch is not refused for being on another branch (spec 0080) ──");
  {
    // Measured: `git fetch --prune --no-tags origin` exits 0 on a branch with no upstream, and
    // it names only a remote — so a branch switch cannot make it do the wrong thing. Comparing
    // the branch there would refuse the one network command that cannot go wrong.
    const a = repo("fetchbranch");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    const base = branchOf(a);
    const seen = readHead(a);
    must(a, ["checkout", "-q", "-b", "side"]);
    wire();
    const v = view(a, seen.head, base);
    // `net` passes `kind !== "fetch"`, which is what these two lines model.
    check("fetch does not ask about the branch", (await v.staleReason(v.ctx, false)) === "", await v.staleReason(v.ctx, false));
    check("pull and push do", (await v.staleReason(v.ctx, true)) !== "", await v.staleReason(v.ctx, true));
  }

  console.log("── a detached HEAD is reported as a branch move, not a crash ──");
  {
    const a = repo("detached");
    fs.writeFileSync(path.join(a, "f.txt"), "one\n");
    must(a, ["add", "-A"]);
    must(a, ["commit", "-qm", "first"]);
    const base = branchOf(a);
    const seen = readHead(a);
    must(a, ["checkout", "-q", "--detach"]);
    wire();
    const v = view(a, seen.head, base);
    const said = await v.staleReason(v.ctx, true);
    // The sha is the same (a detach does not move HEAD), so only the branch half can notice.
    check("the detach is noticed", said !== "", said);
    check("it says the branch changed", /different branch/.test(said), said);
    // 0075's own refusal is still what a detached HEAD gets before this runs; this is only the
    // second line of defence, and it must not answer "".
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
