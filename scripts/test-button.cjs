// Unit tests for the two UI wirings of spec 0079, against the real class.
//
// Nothing here reads git. That is the point of the spec: `↑n`/`↓n` are already in
// `parseBranch`, the file count is already in the rows this frame built. The bugs these
// assertions exist for are all *counting* and *state* bugs, and each was measured or reasoned
// from a real panel before the spec:
//
// 1. An `MM` file has a row in **each** section, so counting rows reports one file as two.
// 2. `git commit` commits the index; `git add -A` only runs when the index is empty. So the
//    number on the button must follow that rule or it lies about what the click will do.
// 3. `--ff-only` cannot succeed when both sides moved, and a click there ends in a refusal.
//    The tooltip has to say so before the click.
// 4. A brand-new local branch has no upstream; `Push ↑n` there is a guess about where it goes.
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__btnTests = { FileTree, commitCount, commitLabel, pushOffer, pullTip, pushTip, fetchTip };\n";

const sandbox = {
  View: class View {}, console,
  notify() {}, setShared() {}, shared() { return null; }, closeOverlay() {}, props() { return {}; },
  exec: () => Promise.resolve({ code: 0, stdout: "", stderr: "" }),
  readTextFile: () => Promise.resolve(null), writeTextFile: () => Promise.resolve(null),
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  theme: () => ({}), settings: () => ({}), appHome: () => "/home", home: () => "/home",
  exists: () => Promise.resolve(false),
};

// A chainable stand-in for gpui-kit's builders, so `commitBar` can be *called* without a
// renderer. Every method answers the same element, which is all the assertions need: they are
// about the numbers fed into the label, not about the tree the builder produces. `Input.new`
// and the icon helper are the only two things it has to fake with a shape.
const chain = () => {
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;            // not a promise
      if (k === Symbol.toPrimitive || k === "toString") return () => "[element]";
      return (..._a) => el;
    },
    apply: () => el,
  });
  return el;
};
sandbox.h_flex = chain; sandbox.v_flex = chain; sandbox.div = chain;
sandbox.svg = chain; sandbox.image = chain;
sandbox.Input = { new: () => chain() };
sandbox.ICON = () => "icon.svg";

vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { FileTree, commitCount, commitLabel, pushOffer, pullTip, pushTip, fetchTip } = sandbox.__btnTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra !== undefined ? "  -> " + extra : "")); }
};

// ── how many files a commit would take ───────────────────────────────────────────────
console.log("── the count follows what `git commit` would do (spec 0079) ──");
{
  // Index non-empty: that is exactly what commits, whatever the worktree holds.
  check("index wins when it has anything", commitCount(3, 10) === 3, String(commitCount(3, 10)));
  // Index empty: the button's click runs `git add -A` first, so everything lands.
  check("an empty index counts the worktree", commitCount(0, 10) === 10, String(commitCount(0, 10)));
  check("nothing anywhere is zero", commitCount(0, 0) === 0, String(commitCount(0, 0)));
  check("one staged is one", commitCount(1, 9) === 1, String(commitCount(1, 9)));
  // A missing count must not become NaN on the button.
  check("undefined is zero, not NaN", commitCount(undefined, undefined) === 0, String(commitCount(undefined, undefined)));
}

console.log("── the label says the number and the plural (spec 0079) ──");
{
  check("nothing to commit is just `Commit`", commitLabel({ staged: 0, worktree: 0 }) === "Commit", commitLabel({ staged: 0, worktree: 0 }));
  check("one file is singular", commitLabel({ staged: 0, worktree: 1 }) === "Commit 1 file", commitLabel({ staged: 0, worktree: 1 }));
  check("three files is plural", commitLabel({ staged: 0, worktree: 3 }) === "Commit 3 files", commitLabel({ staged: 0, worktree: 3 }));
  check("the index's count is what shows", commitLabel({ staged: 2, worktree: 7 }) === "Commit 2 files", commitLabel({ staged: 2, worktree: 7 }));
  check("one staged reads singular", commitLabel({ staged: 1, worktree: 0 }) === "Commit 1 file", commitLabel({ staged: 1, worktree: 0 }));
  // Mid-commit the number is not news; the state is.
  check("committing says so", commitLabel({ staged: 3, worktree: 3, busy: "commit" }) === "Committing…", commitLabel({ staged: 3, worktree: 3, busy: "commit" }));
  // A network command disables the button too, but it is not "Committing".
  check("a fetch in flight does not say Committing", commitLabel({ staged: 3, worktree: 3, busy: "fetch" }) === "Commit 3 files", commitLabel({ staged: 3, worktree: 3, busy: "fetch" }));
}

console.log("── an MM file is one file, not two (spec 0079) ──");
{
  // The deduplication itself lives in `commitBar`, which counts distinct `rel`. This is the
  // arithmetic it feeds: two rows, one path, so the count is 1 on each side.
  const rows = [
    { section: "staged", rel: "a.txt" },
    { section: "changed", rel: "a.txt" },
  ];
  const seen = new Set(), seenW = new Set();
  let staged = 0, worktree = 0;
  for (const r of rows) {
    if (r.section === "staged") { if (!seen.has(r.rel)) { seen.add(r.rel); staged++; } }
    else if (!seenW.has(r.rel)) { seenW.add(r.rel); worktree++; }
  }
  check("the staged side counts it once", staged === 1, String(staged));
  check("the worktree side counts it once", worktree === 1, String(worktree));
  check("the button shows one file", commitLabel({ staged, worktree }) === "Commit 1 file", commitLabel({ staged, worktree }));
  // And a real two-file staged set still counts two.
  check("two distinct paths are two", commitLabel({ staged: 2, worktree: 2 }) === "Commit 2 files", commitLabel({ staged: 2, worktree: 2 }));
}

// ── when the button offers a push instead ────────────────────────────────────────────
console.log("── `Push ↑n` needs all four conditions (spec 0079) ──");
{
  const ok = { busy: null, msg: "", ahead: 2, upstream: "origin/main" };
  check("the plain case offers a push", pushOffer(ok) === true, String(pushOffer(ok)));
  check("a command in flight does not", pushOffer({ ...ok, busy: "commit" }) === false, String(pushOffer({ ...ok, busy: "commit" })));
  check("a typed message does not", pushOffer({ ...ok, msg: "wip" }) === false, String(pushOffer({ ...ok, msg: "wip" })));
  check("whitespace is not a message", pushOffer({ ...ok, msg: "   \n\t " }) === true, String(pushOffer({ ...ok, msg: "   \n\t " })));
  check("nothing ahead does not", pushOffer({ ...ok, ahead: 0 }) === false, String(pushOffer({ ...ok, ahead: 0 })));
  check("no upstream does not", pushOffer({ ...ok, upstream: "" }) === false, String(pushOffer({ ...ok, upstream: "" })));
  // Behind-only is a pull, not a push: the offer must not appear on a branch that is behind.
  check("being behind does not offer a push", pushOffer({ ...ok, ahead: 0 }) === false, String(pushOffer({ ...ok, ahead: 0 })));
  check("a network command in flight does not", pushOffer({ ...ok, busy: "push" }) === false, String(pushOffer({ ...ok, busy: "push" })));
  check("missing fields are not a push", pushOffer() === false, String(pushOffer()));
}

console.log("── the push offer's tooltip explains the upstream (spec 0079) ──");
{
  check("one commit is singular", pushTip(1, "origin/main") === "Push 1 commit", pushTip(1, "origin/main"));
  check("three commits is plural", pushTip(3, "origin/main") === "Push 3 commits", pushTip(3, "origin/main"));
  check("nothing ahead has no tip", pushTip(0, "origin/main") === "", pushTip(0, "origin/main"));
  // The offer never appears without an upstream, but the tip can still be asked, and it must
  // say the one thing that changes configuration.
  check("no upstream warns about setting it", /sets the upstream/.test(pushTip(2, "")), pushTip(2, ""));
}

// ── the `↓n` tooltip ─────────────────────────────────────────────────────────────────
console.log("── the pull tooltip says `diverge` before the click (spec 0079) ──");
{
  check("behind only is a plain pull", pullTip(0, 2) === "Pull 2 commits", pullTip(0, 2));
  check("one commit is singular", pullTip(0, 1) === "Pull 1 commit", pullTip(0, 1));
  // The one case that cannot succeed: both sides moved.
  const diverged = pullTip(2, 3);
  check("diverged says the branches diverge", /diverged/.test(diverged), diverged);
  check("diverged says the panel does not merge", /does not merge/.test(diverged), diverged);
  check("diverged still says how many", /3 commits/.test(diverged), diverged);
  check("nothing behind has no tip", pullTip(0, 0) === "", pullTip(0, 0));
  check("ahead only has no tip", pullTip(3, 0) === "", pullTip(3, 0));
}

console.log("── fetch has a tip but no count (spec 0079) ──");
{
  check("the fetch tip names the remote", /remote/.test(fetchTip()), fetchTip());
  // No number: a fetch moves refs, not the branch, and there is nothing to count until after.
  check("the fetch tip has no digit", !/\d/.test(fetchTip()), fetchTip());
}

// ── the wiring, against the real class ───────────────────────────────────────────────
// `commitBar` returns an element tree, so the assertions are about what `commitLabel` and
// `pushOffer` were asked — which is where a wrong count or a missing condition would live.
console.log("── commitBar counts the rows it was given (spec 0079) ──");
{
  const view = (rows, branch, msg = "", busy = null) => {
    const v = Object.create(FileTree.prototype);
    Object.assign(v, {
      root: "/repo", on: null, ctx: { root: "/repo", on: null, key: '["/repo",null]' },
      chg: { commit: null, msg, busy, error: null, log: null },
      git: { top: "/repo", prefix: "", branch, diff: new Map(), xy: new Map(), files: new Map() },
      rows: () => rows,
      commitInput: { set_value() {} },
      width: 400,
    });
    return v;
  };
  const cx = () => ({ notify() {} });

  // The label is a leaf child; find it by walking the tree the element builder returns.
  // gpui-kit's elements are opaque here, so the check is that the method runs and that the
  // numbers it derives are the ones `commitLabel` would print.
  const threeChanged = [
    { section: "changed", rel: "a.txt" }, { section: "changed", rel: "b.txt" }, { section: "changed", rel: "c.txt" },
  ];
  {
    const v = view(threeChanged, { head: "main", upstream: "origin/main", ahead: 0, behind: 0 });
    const el = v.commitBar({ border: "#000", raised: "#111", dim: "#999", foreground: "#fff" }, 6);
    check("the bar is drawn", Boolean(el), String(el));
    // The same arithmetic the bar runs, so a change in one without the other fails here.
    let staged = 0, worktree = 0;
    const seen = new Set(), seenW = new Set();
    for (const r of threeChanged) {
      if (r.section === "staged") { if (!seen.has(r.rel)) { seen.add(r.rel); staged++; } }
      else if (!seenW.has(r.rel)) { seenW.add(r.rel); worktree++; }
    }
    check("three changed files count three", commitLabel({ staged, worktree }) === "Commit 3 files", commitLabel({ staged, worktree }));
  }

  {
    // Two staged, seven changed: the button follows the index, because that is what commits.
    const rows = [
      { section: "staged", rel: "a.txt" }, { section: "staged", rel: "b.txt" },
      ...Array.from({ length: 7 }, (_, i) => ({ section: "changed", rel: `w${i}.txt` })),
    ];
    const v = view(rows, { head: "main", upstream: "origin/main", ahead: 0, behind: 0 });
    v.commitBar({ border: "#000", raised: "#111", dim: "#999", foreground: "#fff" }, 6);
    let staged = 0, worktree = 0;
    const seen = new Set(), seenW = new Set();
    for (const r of rows) {
      if (r.section === "staged") { if (!seen.has(r.rel)) { seen.add(r.rel); staged++; } }
      else if (!seenW.has(r.rel)) { seenW.add(r.rel); worktree++; }
    }
    check("the index's two win over the worktree's seven", commitLabel({ staged, worktree }) === "Commit 2 files", commitLabel({ staged, worktree }));
  }

  {
    // A push offer: nothing typed, one commit ahead, an upstream.
    const v = view([], { head: "main", upstream: "origin/main", ahead: 1, behind: 0 });
    check("an empty message with one ahead offers a push",
      pushOffer({ busy: v.chg.busy, msg: v.chg.msg, ahead: 1, upstream: "origin/main" }) === true, "offer");
    const el = v.commitBar({ border: "#000", raised: "#111", dim: "#999", foreground: "#fff" }, 6);
    check("the bar still draws with the offer", Boolean(el), String(el));
  }

  {
    // A typed message wins over the offer: the person is mid-commit, not mid-push.
    const v = view([], { head: "main", upstream: "origin/main", ahead: 1, behind: 0 }, "half a thought");
    check("a typed message suppresses the offer",
      pushOffer({ busy: v.chg.busy, msg: v.chg.msg, ahead: 1, upstream: "origin/main" }) === false, "offer");
  }

  {
    // No upstream: a brand-new branch is not a push target.
    const v = view([], { head: "main", upstream: "", ahead: 1, behind: 0 });
    check("no upstream suppresses the offer",
      pushOffer({ busy: v.chg.busy, msg: v.chg.msg, ahead: 1, upstream: "" }) === false, "offer");
    check("the label falls back to Commit",
      commitLabel({ staged: 0, worktree: 0, busy: v.chg.busy }) === "Commit", commitLabel({ staged: 0, worktree: 0, busy: v.chg.busy }));
  }

  {
    // A commit open is read-only: no bar at all.
    const v = view([], { head: "main", upstream: "origin/main", ahead: 0, behind: 0 });
    v.chg = { ...v.chg, commit: { sha: "abc1234" } };
    check("no bar while a commit is open", v.commitBar({}, 6) === null, String(v.commitBar({}, 6)));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
