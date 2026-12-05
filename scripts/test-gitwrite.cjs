// Unit tests for the three git writes that were wrong (spec 0074), against the real class.
//
// The bugs these exist for, each reproduced with real `git` before the spec was written:
//
// 1. `git restore --staged` fails in a repository with no commit yet ("fatal: could not
//    resolve 'HEAD'", exit 128), so Unstage was dead in every brand-new project.
// 2. Paths were passed as pathspecs: staging `a[1].txt` also staged `a1.txt`, because `[1]`
//    is a character class. Next.js dynamic routes (`app/blog/[slug]/page.tsx`) hit this.
// 3. A tracked discard ran `git checkout HEAD -- <path>`, which clears the index and the
//    worktree with nothing holding the text — while the README said there is always a way
//    back.
//
// The assertions are about the *arguments* the panel builds, because that is where the bug
// was. `exec` is recorded rather than run.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__gwTests = { FileTree, stashRef, stashArgs, LITERAL, msgKey };\n";

// `console` is handed in so the module can log if it wants; `exec` is replaced per test.
// The `herdr` imports the write paths touch are stubbed: these tests are about the arguments,
// not about the host.
const sandbox = {
  View: class View {}, console,
  notify() {}, setShared() {}, shared() { return null; }, closeOverlay() {}, props() { return {}; },
  exec: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  readTextFile: () => Promise.resolve(null), writeTextFile: () => Promise.resolve(null),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  theme: () => ({}), settings: () => ({}), appHome: () => "/home", home: () => "/home",
};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, stashRef, stashArgs, LITERAL, msgKey } = sandbox.__gwTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

// A view with just enough to run `gitAct`: the rows it filters and a context. Everything that
// would run a process goes through the sandbox's `exec`, which each test replaces.
const view = () => {
  const v = Object.create(FileTree.prototype);
  Object.assign(v, {
    root: "/repo", on: null, ctx: { root: "/repo", on: null, key: '["/repo",null]' },
    cursor: "", marks: new Set(), chg: { busy: null, error: null },
    rows: () => [], notify() {}, readChanges() {}, current: () => true, refresh() {},
    entries: new Map(),
  });
  return v;
};

// `gitAct` spawns; this context runs the body at once so the calls are recorded by the time
// the assertion runs.
const cx = () => ({ notify() {}, spawn: (fn) => fn({ notify() {}, write_to_clipboard() {} }) });

const row = (section, rel, xy) => ({ key: `${section}:${rel}`, rel, section, xy, e: { name: rel, dir: false } });

// Runs `gitAct` and answers every `git` call it made.
async function act(kind, rows, cursor) {
  const calls = [];
  sandbox.exec = (cmd, args) => { calls.push([cmd, ...args]); return Promise.resolve({ code: 0, stdout: "", stderr: "" }); };
  const v = view();
  v.rows = () => rows;
  v.cursor = cursor ?? rows[0]?.key ?? "";
  v.gitAct(kind, cx());
  // `readChanges` is stubbed, but `gitAct` awaits inside its spawn; let the microtasks run.
  await new Promise((r) => setImmediate(r));
  return calls;
}

(async () => {
  console.log("── the literal-pathspec flag (spec 0074 item 2) ──");
  {
    check("`LITERAL` is `--literal-pathspecs`", LITERAL === "--literal-pathspecs", String(LITERAL));
    check("it is not in the read prefix", !/literal-pathspecs/.test(String(FileTree.prototype.constructor)), "n/a");
  }

  console.log("── stage is a literal path ──");
  {
    const calls = await act("stage", [row("changed", "a[1].txt", " M")]);
    const add = calls.find((c) => c.includes("add"));
    check("stage runs `git add`", Boolean(add), JSON.stringify(calls));
    check("stage is literal", Boolean(add && add.includes(LITERAL)), JSON.stringify(add));
    check("the path is last, after `--`", Boolean(add && add[add.length - 1] === "a[1].txt"), JSON.stringify(add));
  }

  console.log("── unstage works before the first commit ──");
  {
    const calls = await act("unstage", [row("staged", "a.txt", "M ")]);
    const un = calls.find((c) => c.includes("reset") || c.includes("restore"));
    check("unstage runs a git command", Boolean(un), JSON.stringify(calls));
    // The bug: `restore --staged` answers "fatal: could not resolve 'HEAD'" (exit 128) in a
    // repository with no commit, which is every new project's first few minutes.
    check("unstage uses `reset`", Boolean(un && un.includes("reset")), JSON.stringify(un));
    check("unstage never mentions `restore`", !calls.some((c) => c.includes("restore")), JSON.stringify(calls));
    check("unstage is literal", Boolean(un && un.includes(LITERAL)), JSON.stringify(un));
    check("unstage is quiet (`-q`)", Boolean(un && un.includes("-q")), JSON.stringify(un));
  }

  console.log("── a discard is a stash, not a checkout ──");
  {
    check("`stashArgs` is a push with untracked files",
      JSON.stringify(stashArgs(["x.txt"], "x.txt")) ===
      JSON.stringify(["stash", "push", "--include-untracked", "-m", "Discarded: x.txt", "--", "x.txt"]),
      JSON.stringify(stashArgs(["x.txt"], "x.txt")));
    // Without `--include-untracked` git refuses a file it has never seen ("pathspec … did not
    // match any file(s) known to git", measured), and the stash could not restore it either.
    check("untracked files are included", stashArgs(["x"], "x").includes("--include-untracked"));
    // `--keep-index` would leave the staged half in the worktree, and that stash cannot be
    // applied again over it without a conflict.
    check("no `--keep-index`", !stashArgs(["x"], "x").includes("--keep-index"));
    check("a batch names its size", stashArgs(["a", "b"], "2 files").includes("Discarded: 2 files"));
  }

  console.log("── `stash pop` takes a ref, never a sha ──");
  {
    // Measured: `git stash pop <sha>` answers "'<sha>' is not a stash reference", and the
    // index shifts whenever anything else is stashed — so the record keeps the sha and this
    // resolves it at use time.
    const list = "aaa111 stash@{0}\nbbb222 stash@{1}\n";
    check("a sha resolves to its current index", stashRef("bbb222", list) === "stash@{1}", String(stashRef("bbb222", list)));
    check("the newest resolves to zero", stashRef("aaa111", list) === "stash@{0}", String(stashRef("aaa111", list)));
    check("a dropped stash answers null", stashRef("ccc333", list) === null, String(stashRef("ccc333", list)));
    check("an empty list answers null", stashRef("aaa111", "") === null, String(stashRef("aaa111", "")));
    check("a malformed line is skipped", stashRef("aaa111", "nonsense\n") === null, String(stashRef("aaa111", "nonsense\n")));
  }

  console.log("── undo restores the index, not just the text ──");
  {
    // Measured on an `MM` file: plain `stash pop` gives ` M` — the text is back but the
    // staged half is not — while `pop --index` gives `MM`, which is what the file looked
    // like before the discard. "Undo" has to mean the same thing.
    const calls = [];
    sandbox.exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args.includes("list")) return Promise.resolve({ code: 0, stdout: "sha1 stash@{0}\n", stderr: "" });
      return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    };
    const v = view();
    v.undo = { kind: "git", root: "/repo", on: null, at: Date.now(), items: [{ rel: "f.txt", sha: "sha1" }] };
    v.undoLast(cx());
    await new Promise((r) => setImmediate(r));
    const pop = calls.find((c) => c.includes("pop"));
    check("undo runs `stash pop`", Boolean(pop), JSON.stringify(calls));
    check("undo restores the index too (`--index`)", Boolean(pop && pop.includes("--index")), JSON.stringify(pop));
    check("undo pops the resolved ref, not the sha", Boolean(pop && pop.includes("stash@{0}")), JSON.stringify(pop));
  }

  console.log("── the commit message outlives the folder swap ──");
  {
    // The key is per folder, not per file, and `on` is part of it so a remote checkout with
    // the same path is a different message.
    check("the key names the folder", msgKey("/repo", null) === 'ft.msg["/repo",null]', msgKey("/repo", null));
    check("a remote folder is a different key", msgKey("/repo", "srv") !== msgKey("/repo", null));
  }

  console.log("── a discarded batch is one message ──");
  {
    // Two paths finishing in the same millisecond used to publish two messages with the same
    // `n`, and the panel acts only when `n` changes — so it saw the first and dropped the
    // rest, taking the undo record with it. The batch is now one message.
    const seen = [];
    sandbox.setShared = (key, value) => { if (key.endsWith(".discarded")) seen.push(value); };
    sandbox.exec = (cmd, args) => {
      if (args.includes("rev-parse")) return Promise.resolve({ code: 0, stdout: "sha9\n", stderr: "" });
      return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    };
    const v = view();
    v.cfd = { root: "/repo", on: null, discard: true, items: [
      { rel: "a.txt", dir: false, link: false, git: "tracked" },
      { rel: "b.txt", dir: false, link: false, git: "tracked" },
    ] };
    v.remove(cx());
    await new Promise((r) => setImmediate(r));
    check("one message for two files", seen.length === 1, String(seen.length));
    check("it names both paths", seen[0]?.rels?.length === 2, JSON.stringify(seen[0]?.rels));
    check("it carries an undo record", seen[0]?.undo?.kind === "git", JSON.stringify(seen[0]?.undo));
    check("both entries share the stash sha", seen[0]?.undo?.items?.every((it) => it.sha === "sha9"), JSON.stringify(seen[0]?.undo?.items));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
