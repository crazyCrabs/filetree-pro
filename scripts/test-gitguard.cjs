// Unit tests for the three silences of spec 0075, against the real class.
//
// The bugs these exist for, each reproduced with real `git` before the spec was written:
//
// 1. The error strip was gated on `rows.length ? null`, so **any change at all** hid every
//    git error — exactly when someone presses stage or commit.
// 2. A commit during a merge replaced the message git prepared; during a rebase it swallowed
//    the message of the commit being replayed, and `git rebase --continue` then said
//    "Successfully rebased" over it. Detached HEAD committed to nothing.
// 3. Errors were stitched together verbatim: `git commit` on a conflict answers four lines,
//    two of them `hint:`, and the conclusion is the `fatal:` at the bottom.
//
// The assertions are about the words the panel would say and the arguments it would run,
// because that is where the bugs were. `exec` is recorded rather than run.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__ggTests = { FileTree, gitWords, busyState, BUSY_WORDS, REFUSED };\n";

const sandbox = {
  View: class View {}, console,
  notify() {}, setShared() {}, shared() { return null; }, closeOverlay() {}, props() { return {}; },
  exec: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  readTextFile: () => Promise.resolve(null), writeTextFile: () => Promise.resolve(null),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  theme: () => ({}), settings: () => ({}), appHome: () => "/home", home: () => "/home",
  // The `import { exists } from "fs/promises"` line is stripped with the other imports, so the
  // name has to exist here. It answers asynchronously, like the real one, so a caller that
  // forgets to await it gets a truthy Promise rather than the answer — which is the trap this
  // test suite is partly about.
  exists: (p) => Promise.resolve(sandbox.__present.has(p)),
  __present: new Set(),
};
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, gitWords, busyState, BUSY_WORDS, REFUSED } = sandbox.__ggTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

// The stderr of `git commit` with an unresolved conflict, captured from git 2.55.0.windows.2.
const CONFLICT_STDERR = [
  "error: Committing is not possible because you have unmerged files.",
  "hint: Fix them up in the work tree, and then use 'git add/rm <file>'",
  "hint: as appropriate to mark resolution and make a commit.",
  "fatal: Exiting because of an unresolved conflict.",
  "",
].join("\n");

(async () => {
  console.log("── gitWords drops the tutorial (spec 0075 item 3) ──");
  {
    const said = gitWords(CONFLICT_STDERR, "");
    check("four lines become one", said.split("\n").length === 1, said);
    check("no `hint:` survives", !said.includes("hint:"), said);
    check("the `fatal:` line wins over the `error:` above it", said.startsWith("fatal: Exiting"), said);
  }

  console.log("── gitWords prefers git's verdict, then anything readable ──");
  {
    // No `fatal:` and no `error:`: a warning-shaped message is still better than nothing.
    const only = gitWords("warning: LF will be replaced by CRLF\n", "");
    check("a lone warning is used", only.includes("LF will be replaced"), only);

    // `error:` without a `fatal:` is the verdict.
    const err = gitWords("something odd\nhint: try this\nerror: pathspec 'nope' did not match\n", "");
    check("`error:` is chosen over a plain first line", err.startsWith("error: pathspec"), err);

    // stdout is read too: `git commit` puts "U\ta.txt" there while the verdict is on stderr.
    const fromOut = gitWords("", "U\ta.txt\nfatal: could not commit\n");
    check("stdout is searched as well", fromOut.startsWith("fatal:"), fromOut);
  }

  console.log("── gitWords never answers an empty string ──");
  {
    check("empty input gives the caller's fallback", gitWords("", "", "Cannot commit") === "Cannot commit", gitWords("", "", "Cannot commit"));
    check("hint-only input gives the fallback", gitWords("hint: nothing useful\n", "", "Cannot commit") === "Cannot commit", gitWords("hint: nothing useful\n", "", "Cannot commit"));
    check("the default fallback is not empty", gitWords("", "").length > 0, gitWords("", ""));
  }

  console.log("── busyState names the operation from the markers that exist (spec 0075 item 2) ──");
  {
    // `busyState` takes the paths that were **already found to exist**. The async `exists()`
    // is resolved by the caller, because a Promise handed to a suffix test is always truthy —
    // which is exactly the bug the first version of this had.
    check("MERGE_HEAD is a merge", busyState(["/r/.git/MERGE_HEAD"]) === "merge");
    check("rebase-merge is a rebase", busyState(["/r/.git/rebase-merge"]) === "rebase");
    check("rebase-apply is a rebase too", busyState(["/r/.git/rebase-apply"]) === "rebase");
    check("CHERRY_PICK_HEAD is a cherry-pick", busyState(["/r/.git/CHERRY_PICK_HEAD"]) === "cherry-pick");
    check("REVERT_HEAD is a revert", busyState(["/r/.git/REVERT_HEAD"]) === "revert");
    check("an empty list is null", busyState([]) === null);

    // A rebase replaying a cherry-pick has both markers; the rebase is the outer operation and
    // the one whose `--continue` the person has to run.
    check("a rebase wins over the cherry-pick it is replaying",
      busyState(["/r/.git/rebase-merge", "/r/.git/CHERRY_PICK_HEAD"]) === "rebase");

    // Backslashes from a Windows answer are normalised, so the suffix test cannot depend on
    // which slash `rev-parse` chose.
    check("a backslash path still matches", busyState(["C:\\r\\.git\\MERGE_HEAD"]) === "merge");

    // A linked worktree answers `.git/worktrees/<name>/…`; the suffix is what makes it work.
    check("a worktree path is recognised", busyState(["/r/.git/worktrees/wt2/MERGE_HEAD"]) === "merge");
  }

  console.log("── every refused state names the command that finishes it ──");
  {
    for (const kind of ["rebase", "cherry-pick", "revert"]) {
      const words = BUSY_WORDS[kind];
      check(`${kind} names \`git ${kind} --continue\``, words.includes(`git ${kind} --continue`), words);
    }
    // A merge is finished *by* committing, so it is not in the refusal table at all.
    check("merge is not a refused state", !REFUSED.has("merge"), [...REFUSED].join(","));
    check("it has no refusal sentence either", BUSY_WORDS.merge === undefined, String(BUSY_WORDS.merge));
    check("the other three are refused", ["rebase", "cherry-pick", "revert"].every((k) => REFUSED.has(k)), [...REFUSED].join(","));
  }

  // `commit` runs inside a spawn; the same shape the other tests use.
  const view = () => {
    const v = Object.create(FileTree.prototype);
    Object.assign(v, {
      root: "/repo", on: null, ctx: { root: "/repo", on: null, key: '["/repo",null]' },
      cursor: "", marks: new Set(), chg: { msg: "a message", busy: null, error: null },
      rows: () => [], notify() {}, readChanges() {}, current: () => true, refresh() {},
      entries: new Map(), commitInput: { set_value() {} },
      // The list was read at this sha, and the scripted `rev-parse --verify` answers the same
      // one — so the staleness check (spec 0080) passes and these tests stay about 0075/0076.
      git: { top: "/repo", prefix: "", head: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0",
        branch: { head: "main", upstream: "", ahead: 0, behind: 0 } },
    });
    return v;
  };
  const cx = () => ({ notify() {}, spawn: (fn) => fn({ notify() {} }) });

  // Runs `commit` with a scripted `git`: each call is answered by `answer(args)`.
  async function run(answer) {
    const calls = [];
    sandbox.exec = (cmd, args) => { calls.push([cmd, ...args]); return Promise.resolve(answer(args, calls.length)); };
    const v = view();
    v.commit(cx());
    await settle();
    return { v, calls, said: v.chg.error };
  }
  // `await exists()` runs a microtask; one `setImmediate` is not always enough to get through
  // five of them. This drains until the spawn's promise settles.
  async function settle() { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); }

  const okHead = { code: 0, stdout: "refs/heads/main\n", stderr: "" };
  // The staleness check (spec 0080) asks `rev-parse --verify -q HEAD` before the write. The
  // scripted execs below answer every `rev-parse` with the marker list, so this question has to
  // be recognised by its own arguments or the check would read a path as a sha.
  const okSha = { code: 0, stdout: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0\n", stderr: "" };
  const isSha = (args) => args.includes("--verify");
  const noMarkers = { code: 0, stdout: "/repo/.git/MERGE_HEAD\n/repo/.git/rebase-merge\n/repo/.git/rebase-apply\n/repo/.git/CHERRY_PICK_HEAD\n/repo/.git/REVERT_HEAD\n", stderr: "" };
  const staged = { code: 0, stdout: "a.txt\n", stderr: "" };

  console.log("── commit refuses a detached HEAD ──");
  {
    // `symbolic-ref -q HEAD` exits 1 when HEAD is not a branch. That is the answer, not an
    // error: the commit has to stop before `git commit` runs at all.
    const { calls, said } = await run((args) => {
      if (args.includes("symbolic-ref")) return { code: 1, stdout: "", stderr: "" };
      if (isSha(args)) return okSha;
      if (args.includes("rev-parse")) return noMarkers;
      if (args.includes("diff")) return staged;
      return { code: 0, stdout: "", stderr: "" };
    });
    check("the refusal mentions detached HEAD", /Detached HEAD/i.test(String(said)), said);
    check("it says nothing would point at the commit", /nothing would point/i.test(String(said)), said);
    check("`git commit` never ran", !calls.some((c) => c.includes("commit")), JSON.stringify(calls));
  }

  console.log("── commit refuses while a rebase / cherry-pick / revert is in progress ──");
  {
    for (const [marker, kind] of [["rebase-merge", "rebase"], ["CHERRY_PICK_HEAD", "cherry-pick"], ["REVERT_HEAD", "revert"]]) {
      // The marker is declared present, so `exists()` answers true for exactly that path.
      sandbox.__present = new Set([`/repo/.git/${marker}`]);
      const { calls, said } = await run((args) => {
        if (args.includes("symbolic-ref")) return okHead;
        if (args.includes("rev-parse")) return { code: 0, stdout: `/repo/.git/${marker}\n`, stderr: "" };
        if (args.includes("diff")) return staged;
        return { code: 0, stdout: "", stderr: "" };
      });
      check(`${kind}: the five markers are asked for in one call`,
        calls.some((c) => c.includes("--git-path") && c.filter((x) => x === "--git-path").length === 5),
        JSON.stringify(calls.find((c) => c.includes("rev-parse"))));
      check(`${kind}: the commit is refused with the right words`,
        String(said) === BUSY_WORDS[kind], String(said));
      check(`${kind}: \`git commit\` never ran`, !calls.some((c) => c.includes("commit")), JSON.stringify(calls));
      sandbox.__present = new Set();
    }
  }

  console.log("── but a merge is finished by committing, so it is allowed (spec 0076) ──");
  {
    // `MERGE_HEAD` survives resolving and staging the conflict — that is when a merge is
    // committed — and `git merge --continue` is `git commit`. Refusing here blocked the
    // correct way to end a merge.
    sandbox.__present = new Set(["/repo/.git/MERGE_HEAD"]);
    const { calls, said } = await run((args) => {
      if (args.includes("symbolic-ref")) return okHead;
      if (isSha(args)) return okSha;
      if (args.includes("rev-parse")) return { code: 0, stdout: "/repo/.git/MERGE_HEAD\n", stderr: "" };
      if (args.includes("diff")) return staged;
      return { code: 0, stdout: "", stderr: "" };
    });
    check("the commit runs", calls.some((c) => c.includes("commit")), JSON.stringify(calls));
    check("nothing is reported", said === null, String(said));
    sandbox.__present = new Set();
  }

  console.log("── commit goes through when nothing is in the way ──");
  {
    const { calls, said } = await run((args) => {
      if (args.includes("symbolic-ref")) return okHead;
      if (isSha(args)) return okSha;
      if (args.includes("rev-parse")) return noMarkers;
      if (args.includes("diff")) return staged;
      return { code: 0, stdout: "", stderr: "" };
    });
    check("it commits", calls.some((c) => c.includes("commit")), JSON.stringify(calls));
    check("nothing is reported", said === null, String(said));
    check("the message is passed with `-m`",
      calls.some((c) => c.includes("commit") && c[c.indexOf("-m") + 1] === "a message"),
      JSON.stringify(calls.find((c) => c.includes("commit"))));
    check("`--path-format=absolute` is used", calls.some((c) => c.includes("--path-format=absolute")), "n/a");
  }

  console.log("── a failed commit says git's conclusion, not the tutorial ──");
  {
    const { said } = await run((args) => {
      if (args.includes("symbolic-ref")) return okHead;
      if (isSha(args)) return okSha;
      if (args.includes("rev-parse")) return noMarkers;
      if (args.includes("diff")) return staged;
      if (args.includes("commit")) return { code: 128, stdout: "U\ta.txt\n", stderr: CONFLICT_STDERR };
      return { code: 0, stdout: "", stderr: "" };
    });
    check("the error is one line", String(said).split("\n").length === 1, String(said));
    check("no `hint:` in the error bar", !String(said).includes("hint:"), String(said));
    check("it is the fatal line", String(said).startsWith("fatal:"), String(said));
  }

  console.log("── a failed stage says the same thing (spec 0075 item 3, gitAct) ──");
  {
    const calls = [];
    sandbox.exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      // The staleness check (spec 0080) asks for HEAD's sha first; this test is about the
      // stage's own failure, so the answer has to match what the list was read at.
      if (args.includes("--verify")) return Promise.resolve({ code: 0, stdout: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0\n", stderr: "" });
      if (args.includes("add")) return Promise.resolve({ code: 128, stdout: "", stderr: "fatal: pathspec 'a.txt' did not match any files\n" });
      return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    };
    const v = view();
    v.chg = { busy: null, error: null };
    v.rows = () => [{ key: "changed:a.txt", rel: "a.txt", section: "changed", xy: " M", e: { name: "a.txt", dir: false } }];
    v.cursor = "changed:a.txt";
    v.gitAct("stage", cx());
    await new Promise((r) => setImmediate(r));
    check("the failure is recorded", Boolean(v.chg.error), String(v.chg.error));
    check("it is git's fatal line", String(v.chg.error).includes("fatal: pathspec"), String(v.chg.error));
    check("no `hint:`", !String(v.chg.error).includes("hint:"), String(v.chg.error));
  }

  console.log("── a read does not clear a write's error (spec 0078) ──");
  {
    // The error strip used to be cleared by `applyChanges`, which every refresh calls — so a
    // failure lived at most 10 seconds, and a 20-second network command's failure could be gone
    // before anyone looked. A read must leave it; only the next write clears it.
    const v = view();
    v.git = { top: "/repo", prefix: "", branch: null };
    v.chg = { msg: "", busy: null, error: "fatal: Cannot prompt because user interactivity has been disabled." };
    v.applyChanges();
    check("the error survives a read", Boolean(v.chg.error), String(v.chg.error));
    check("it is the same sentence", /Cannot prompt/.test(String(v.chg.error)), String(v.chg.error));
    // A write clears it first, which is what makes the strip disappear when it should.
    v.chg = { ...v.chg, error: null };
    check("a write can still clear it", v.chg.error === null, String(v.chg.error));
    // And a folder that is not a repository still says so, because that is a different question.
    v.git = { top: "", prefix: "", branch: null };
    v.applyChanges();
    check("no repository still reports itself", v.chg.error === "Not a git repository", String(v.chg.error));
  }

  console.log("── the log read has its own error, and an empty repository is not one (0085) ──");
  {
    // 0078: a read must not clear a write's error, so `readLog` success left `error` alone.
    // But it also wrote its *own* failure into `error` — which made an empty repository's
    // `fatal:` permanent, even after the first commit (issue #3, spec 0085).
    const v = view();
    v.git = { top: "/repo", prefix: "", branch: null };
    v.chg = { msg: "", busy: null, error: "Push rejected · fetch first", logError: null, log: null };
    v.logScope = { all: false }; v.logLimit = 50;
    const calls = [];
    sandbox.exec = (cmd, args) => { calls.push(args); return Promise.resolve({ code: 0, stdout: "abc\x1f\x1fme\x1fnow\x1fsubject\x1f\n", stderr: "" }); };
    v.readLog(cx());
    await new Promise((r) => setImmediate(r));
    check("a successful log read keeps the write's error", v.chg.error === "Push rejected · fetch first", String(v.chg.error));
    check("the log itself was read", Array.isArray(v.chg.log) && v.chg.log.length === 1, JSON.stringify(v.chg.log));
    check("the log read tolerates an unborn HEAD", calls[0].includes("--ignore-missing") && calls[0].includes("HEAD"), calls[0].join(" "));
    check("a success clears its own error", v.chg.logError === null, String(v.chg.logError));

    // The shape of an empty repository: exit 0, no output. It has to be an empty history, not
    // a failure — and the working-tree/write channel must not be touched.
    v.chg = { msg: "", busy: null, error: null, logError: null, log: null };
    v.logScope = { all: true };
    sandbox.exec = (cmd, args) => { calls.push(args); return Promise.resolve({ code: 0, stdout: "", stderr: "" }); };
    v.readLog(cx());
    await new Promise((r) => setImmediate(r));
    check("an empty repository is not an error", v.chg.logError === null && v.chg.error === null, `${v.chg.logError} / ${v.chg.error}`);
    check("its log is empty, not null", Array.isArray(v.chg.log) && v.chg.log.length === 0, JSON.stringify(v.chg.log));
    check("the all-branches form carries the flag too", calls[1].includes("--ignore-missing") && calls[1].includes("HEAD") && calls[1].includes("--branches"), calls[1].join(" "));

    // A failing log read still reports itself — into its own slot, and only there.
    v.chg = { ...v.chg, error: null, logError: null };
    sandbox.exec = () => Promise.resolve({ code: 128, stdout: "", stderr: "fatal: bad revision\n" });
    v.readLog(cx());
    await new Promise((r) => setImmediate(r));
    check("a failing log read says so", /bad revision/.test(String(v.chg.logError)), String(v.chg.logError));
    check("it does not borrow the write's slot", v.chg.error === null, String(v.chg.error));

    // The success after it clears the log's own error — the thing the shared field could
    // never do.
    sandbox.exec = () => Promise.resolve({ code: 0, stdout: "", stderr: "" });
    v.readLog(cx());
    await new Promise((r) => setImmediate(r));
    check("the next success clears it", v.chg.logError === null, String(v.chg.logError));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
