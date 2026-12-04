// Unit tests for the editing commands (spec 0044), against the real functions in main.js.
// The host imports are removed before evaluation; nothing of the view is needed, because
// every command is a pure function of (text, selection).
//
// What they decide: what `Ctrl+/`, `Ctrl+Shift+D`, `Ctrl+B`/`Ctrl+I`/`` Ctrl+` ``, `(` over a
// selection, and `Enter` in a Markdown list do to the text. Get one wrong and the command
// silently edits the wrong span — which is a file corrupted by a keystroke.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__editTests = { commentOf, linesOf, wordAt, wrapMark, surroundPair, pairTyped, commentLines, duplicateLines, continuedItem, nextSame, position, FileTree };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { commentOf, linesOf, wordAt, wrapMark, surroundPair, pairTyped, commentLines, duplicateLines, continuedItem, nextSame, position, FileTree } =
  sandbox.__editTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};
// Field by field, not `deepStrictEqual`: the object was made inside the vm context, so its
// prototype is that realm's `Object.prototype` and a strict deep compare rejects it.
const range = (r) => (r ? `${r.start}-${r.end}` : String(r));
const edit = (e) => (e ? `${range(e.range)}|${JSON.stringify(e.insert)}|${range(e.select)}` : "null");

// ── commentOf: the token by extension ────────────────────────────────────────────────────
check("a .ts file comments with //", commentOf("a.ts") === "//");
check("a .py file comments with #", commentOf("a.py") === "#");
check("a .sql file comments with --", commentOf("a.sql") === "--");
check("a .css file uses a pair", JSON.stringify(commentOf("a.css")) === '["/*","*/"]');
check("an .html file uses a pair", JSON.stringify(commentOf("a.html")) === '["<!--","-->"]');
check("a Dockerfile comments with #", commentOf("Dockerfile") === "#");
check("a Makefile comments with #", commentOf("Makefile") === "#");
// The deliberate refusal: `<!-- -->` inside Markdown renders as nothing, so commenting there
// would change what the document says.
check("Markdown has no comment token", commentOf("README.md") === null);
check("a .txt file has no comment token", commentOf("notes.txt") === null);
check("an unknown extension has no token", commentOf("a.zzz") === null);
check("a name with no dot has no token", commentOf("LICENSE") === null);
check("the extension match is case-insensitive", commentOf("A.TS") === "//");

// ── linesOf: the lines a selection touches ───────────────────────────────────────────────
{
  const text = "one\ntwo\nthree";
  check("a cursor on the first line takes it", range(linesOf(text, { start: 1, end: 1 })) === "0-3");
  check("a cursor on the second line takes it", range(linesOf(text, { start: 5, end: 5 })) === "4-7");
  // A selection that ends at the start of a line does not take that line.
  check("a selection ending at a line start stops before it",
    range(linesOf(text, { start: 0, end: 4 })) === "0-3");
  check("a selection across two lines takes both", range(linesOf(text, { start: 1, end: 6 })) === "0-7");
  check("the last line has no trailing newline to take", range(linesOf(text, { start: 9, end: 9 })) === "8-13");
}

// ── wordAt: the word under the cursor ────────────────────────────────────────────────────
{
  const text = "foo bar_baz 42";
  check("a word is found from inside it", range(wordAt(text, 1)) === "0-3");
  check("a word with an underscore is one word", range(wordAt(text, 5)) === "4-11");
  check("a number is a word", range(wordAt(text, 13)) === "12-14");
  // The cursor just after a word still belongs to it — that is what makes `Ctrl+B` work with
  // the caret at the end of a word rather than only inside it.
  check("a cursor just after a word takes that word", range(wordAt(text, 3)) === "0-3");
  check("a space between two words has no word of its own", wordAt("a  b", 2) === null);
  check("the end of the text takes the word before it", range(wordAt("ab", 2)) === "0-2");
}

// ── wrapMark: the toggle ─────────────────────────────────────────────────────────────────
{
  const text = "hello world";
  const sel = { start: 0, end: 5 };
  const on = wrapMark(text, sel, "**");
  check("a selection gets the mark on both sides", edit(on) === '0-5|"**hello**"|2-7');
  // Applying it and wrapping again takes it off.
  const applied = text.slice(0, on.range.start) + on.insert + text.slice(on.range.end);
  const off = wrapMark(applied, on.select, "**");
  check("pressing it again unwraps", edit(off) === '0-9|"hello"|0-5', edit(off));

  // With nothing selected, the word under the cursor.
  const word = wrapMark(text, { start: 2, end: 2 }, "*");
  check("a cursor wraps the word under it", edit(word) === '0-5|"*hello*"|1-6');
  // With no word, an empty pair with the cursor between.
  const empty = wrapMark("a  b", { start: 2, end: 2 }, "`");
  check("a cursor with no word inserts an empty pair", edit(empty) === '2-2|"``"|3-3');

  // A mark that is already inside the selection comes off.
  const inside = wrapMark("**hi**", { start: 0, end: 6 }, "**");
  check("a mark inside the selection is removed", edit(inside) === '0-6|"hi"|0-2');

  // A single character mark around a selection already wrapped on the outside.
  const outside = wrapMark("x*hi*x", { start: 2, end: 4 }, "*");
  check("a mark just outside the selection is removed", edit(outside) === '1-5|"hi"|1-3');
}

// ── surroundPair: a typed bracket over a selection ───────────────────────────────────────
{
  const text = "foo bar";
  check("a selection in ( becomes (sel)", edit(surroundPair(text, { start: 0, end: 3 }, "(", false)) === '0-3|"(foo)"|1-4');
  check("a selection in [ becomes [sel]", edit(surroundPair(text, { start: 4, end: 7 }, "[", false)) === '4-7|"[bar]"|5-8');
  check("a selection in \" becomes \"sel\"", edit(surroundPair(text, { start: 0, end: 3 }, "\"", false)) === '0-3|"\\"foo\\""|1-4');
  // With no selection there is nothing to wrap: the character types as itself.
  check("no selection means no pair", surroundPair(text, { start: 0, end: 0 }, "(", false) === null);
  // `*` is a pair only in Markdown.
  check("* is not a pair outside Markdown", surroundPair(text, { start: 0, end: 3 }, "*", false) === null);
  check("* is a pair in Markdown", edit(surroundPair(text, { start: 0, end: 3 }, "*", true)) === '0-3|"*foo*"|1-4');
  // A character that opens nothing.
  check("a letter opens no pair", surroundPair(text, { start: 0, end: 3 }, "a", false) === null);
}

// ── pairTyped: the same, inferred from the change ────────────────────────────────────────
// The editor consumes the keystroke, so the mod only sees the text on both sides. These are
// the shapes that must be recognised, and the ones that must not.
{
  // `foo` selected, `(` typed: before "xfoo y", after "x( y", caret at 2.
  const before = "xfoo y", after = "x( y";
  const e = pairTyped(before, after, 2, false);
  check("a typed ( over a selection wraps it", edit(e) === '1-2|"(foo)"|2-5', edit(e));
  // Applying it gives the text the person meant.
  const applied = after.slice(0, e.range.start) + e.insert + after.slice(e.range.end);
  check("applying it gives the wrapped text", applied === "x(foo) y", applied);
  // A plain keystroke with no selection: one char in, nothing out.
  check("a plain ( with no selection does nothing", pairTyped("x y", "x( y", 2, false) === null);
  // A paste is more than one character.
  check("a paste does nothing", pairTyped("x y", "x(pasted) y", 9, false) === null);
  // A deletion shortens the text.
  check("a deletion does nothing", pairTyped("xfoo y", "x y", 2, false) === null);
  // A character that opens nothing.
  check("a typed letter does nothing", pairTyped("xfoo y", "xa y", 2, false) === null);
  // `*` only in Markdown.
  check("* over a selection outside Markdown does nothing", pairTyped("xfoo y", "x* y", 2, false) === null);
  check("* over a selection in Markdown wraps", edit(pairTyped("xfoo y", "x* y", 2, true)) === '1-2|"*foo*"|2-5');
  // The two texts disagreeing outside the span means this was not one keystroke.
  check("an unrelated change does nothing", pairTyped("xfoo y", "z( y", 2, false) === null);
}

// ── commentLines: the toggle ────────────────────────────────────────────────────────────
{
  const text = "a\n  b\nc";
  const sel = { start: 0, end: text.length };
  const on = commentLines(text, sel, "//");
  check("three lines get the token", edit(on) === '0-7|"// a\\n//   b\\n// c"|0-16', edit(on));
  // The token goes at the shallowest indentation, so the comment column is not ragged; the
  // line's own indent stays after it.
  check("the token is placed at the shallowest indent",
    on.insert === "// a\n//   b\n// c", JSON.stringify(on.insert));
  // Applying it and commenting again takes it all off.
  const applied = text.slice(0, on.range.start) + on.insert + text.slice(on.range.end);
  const off = commentLines(applied, { start: 0, end: applied.length }, "//");
  check("commenting again removes the token", off.insert === text, JSON.stringify(off.insert));

  // A half-commented span gets the token on every line, not taken off.
  const half = "// a\nb";
  const again = commentLines(half, { start: 0, end: half.length }, "//");
  check("a half-commented span is commented fully", again.insert === "// // a\n// b", JSON.stringify(again.insert));

  // Blank lines are left alone.
  const blank = "a\n\nb";
  const withBlank = commentLines(blank, { start: 0, end: blank.length }, "//");
  check("a blank line is left alone", withBlank.insert === "// a\n\n// b", JSON.stringify(withBlank.insert));

  // A block comment pair is put around each line.
  const css = "a\nb";
  const block = commentLines(css, { start: 0, end: css.length }, ["/*", "*/"]);
  check("a pair wraps each line", block.insert === "/* a */\n/* b */", JSON.stringify(block.insert));

  // CRLF survives.
  const crlf = "a\r\nb";
  const kept = commentLines(crlf, { start: 0, end: crlf.length }, "//");
  check("CRLF is preserved", kept.insert === "// a\r\n// b", JSON.stringify(kept.insert));

  // No token, or nothing to comment.
  check("no token does nothing", commentLines(text, sel, null) === null);
  check("an all-blank span does nothing", commentLines("\n\n", { start: 0, end: 2 }, "//") === null);
}

// ── duplicateLines ──────────────────────────────────────────────────────────────────────
{
  const text = "one\ntwo\nthree";
  const e = duplicateLines(text, { start: 4, end: 7 });
  check("the copy lands under the line", edit(e) === '7-7|"\\ntwo"|8-11', edit(e));
  const applied = text.slice(0, e.range.start) + e.insert + text.slice(e.range.end);
  check("applying it duplicates the line", applied === "one\ntwo\ntwo\nthree", JSON.stringify(applied));
  check("the selection is in the copy", e.select.start === 8 && e.select.end === 11);

  // Two lines at once.
  const multi = duplicateLines(text, { start: 0, end: 7 });
  const multiApplied = text.slice(0, multi.range.start) + multi.insert + text.slice(multi.range.end);
  check("a two-line selection duplicates as a block", multiApplied === "one\ntwo\none\ntwo\nthree", JSON.stringify(multiApplied));

  // The last line has no trailing newline: the copy still goes under it.
  const last = duplicateLines(text, { start: 8, end: 13 });
  const lastApplied = text.slice(0, last.range.start) + last.insert + text.slice(last.range.end);
  check("the last line duplicates without a trailing newline", lastApplied === "one\ntwo\nthree\nthree", JSON.stringify(lastApplied));

  // An empty file has one empty line, and duplicating it is still a real edit.
  check("an empty file duplicates to one newline", duplicateLines("", { start: 0, end: 0 }).insert === "\n");
}

// ── continuedItem: Enter in a Markdown list ─────────────────────────────────────────────
// `before` is the text as it was, `text` the text after the Enter, `cursor` where the caret
// is. Each case builds the "after" by inserting the newline at the cursor.
const cont = (before, at, nl = "\n") => {
  const text = before.slice(0, at) + nl + before.slice(at);
  return { text, edit: continuedItem(before, text, at + nl.length) };
};
// A continuation edit is against the text **after** the Enter, so that is what it applies to.
const applied = ({ text, edit: e }) => {
  if (!e) return null;
  return text.slice(0, e.range.start) + e.insert + text.slice(e.range.end);
};

{
  // A bullet continues as the same bullet.
  {
    const before = "- alpha";
    const c = cont(before, before.length);
    check("a - list continues", applied(c) === "- alpha\n- ", JSON.stringify(applied(c)));
  }
  {
    const before = "* alpha";
    const c = cont(before, before.length);
    check("a * list continues", applied(c) === "* alpha\n* ", JSON.stringify(applied(c)));
  }
  // Indentation is kept.
  {
    const before = "  - alpha";
    const c = cont(before, before.length);
    check("an indented item keeps its indent", applied(c) === "  - alpha\n  - ", JSON.stringify(applied(c)));
  }
  // A numbered list counts on.
  {
    const before = "1. alpha";
    const c = cont(before, before.length);
    check("1. continues as 2.", applied(c) === "1. alpha\n2. ", JSON.stringify(applied(c)));
  }
  // …and renumbers the items under it — unless the list is numbered "1." all the way down,
  // which is a style Markdown renders as 1, 2, 3 anyway and upstream leaves alone.
  {
    const before = "1. alpha\n1. beta\n1. gamma";
    const c = cont(before, 8);
    check("a list numbered 1. throughout is left that way",
      applied(c) === "1. alpha\n1. \n1. beta\n1. gamma", JSON.stringify(applied(c)));
  }
  {
    const before = "1. alpha\n2. beta\n3. gamma";
    const c = cont(before, 8);
    check("a properly numbered list counts on and renumbers below",
      applied(c) === "1. alpha\n2. \n3. beta\n4. gamma", JSON.stringify(applied(c)));
  }
  // Task lists continue unchecked.
  {
    const before = "- [ ] alpha";
    const c = cont(before, before.length);
    check("a task item continues unchecked", applied(c) === "- [ ] alpha\n- [ ] ", JSON.stringify(applied(c)));
  }
  {
    const before = "- [x] alpha";
    const c = cont(before, before.length);
    check("a done task continues unchecked", applied(c) === "- [x] alpha\n- [ ] ", JSON.stringify(applied(c)));
  }
  // Enter on an empty item removes the marker: that is how a list is ended.
  {
    const before = "- alpha\n- ";
    const c = cont(before, before.length);
    check("Enter on an empty item removes the marker", applied(c) === "- alpha\n", JSON.stringify(applied(c)));
  }
  // A line that is not a list item gives nothing.
  {
    const before = "just text";
    check("a non-list line gives nothing", cont(before, before.length).edit === null);
  }
  // A heading is not a list.
  {
    const before = "# Title";
    check("a heading gives nothing", cont(before, before.length).edit === null);
  }
  // A paste carrying more than a newline gives nothing: that is the whole reason this reads
  // the difference rather than trusting the event.
  {
    const before = "- alpha";
    const text = "- alpha\npasted";
    check("a paste is not a continuation", continuedItem(before, text, text.length) === null);
  }
  // Enter in the middle of an item keeps the tail after the new item.
  {
    const before = "- alpha";
    const c = cont(before, 2);
    check("Enter mid-item splits it", applied(c) === "- \n- alpha", JSON.stringify(applied(c)));
  }
}

// ── applyEdit's contract, as the view would use it ──────────────────────────────────────
// The view's `applyEdit` is not reachable here (it needs a live editor), so this checks the
// shape every command answers — one range, one insert, one selection — because that is what
// makes a command one undo step.
{
  const text = "one\ntwo\nthree";
  for (const [name, e] of [
    ["comment", commentLines(text, { start: 0, end: 3 }, "//")],
    ["duplicate", duplicateLines(text, { start: 0, end: 3 })],
    ["wrap", wrapMark(text, { start: 0, end: 3 }, "**")],
  ]) {
    check(`${name} answers one range, one insert and one selection`,
      e && typeof e.insert === "string" && e.range && typeof e.range.start === "number" &&
      e.select && typeof e.select.start === "number");
    // The edit applied by slicing is exactly what the command describes.
    const next = text.slice(0, e.range.start) + e.insert + text.slice(e.range.end);
    check(`${name} applies to a string without throwing`, typeof next === "string" && next.length > 0);
  }
}

// ── stepFind: Ctrl+G from the keyboard (spec 0051) ──────────────────────────────────────
{
  // A fake view with just what `stepFind`/`openFind`/`search`/`step`/`selectMatch` touch.
  // The find state is the real shape from `init`, so the fields are the ones the code reads.
  const make = (text, opts = {}) => {
    const picked = [];
    const doc = { id: 1, code: {
      value: () => text,
      selected_range: () => opts.sel ?? { start: 0, end: 0 },
      set_selected_range: (s) => picked.push(s),
    } };
    const view = {
      docs: [doc], active: 1, code: doc.code, doc: () => doc,
      findOpen: false, findReplace: false, findTyping: false, findInput: null,
      find: { query: opts.query ?? "", to: "", cs: false, word: false, regex: false,
        matches: [], at: -1, error: null, count: 0 },
      opened: 0, notified: 0,
      search(cx, keep = true) { FileTree.prototype.search.call(this, cx, keep); },
      openFind(cx, replace = false) { this.findOpen = true; this.opened++; this.search(cx, false); },
      step(dir, cx) { FileTree.prototype.step.call(this, dir, cx); },
      selectMatch(cx, notify = true) { FileTree.prototype.selectMatch.call(this, cx, notify); },
      ensureFindInputs() {},
    };
    return { view, picked, doc };
  };
  const cx = { notify() {} };

  {
    // No query: nothing happens, and the bar does not open.
    const t = make("alpha beta alpha");
    FileTree.prototype.stepFind.call(t.view, 1, cx);
    check("stepFind with no query does nothing", t.view.opened === 0 && t.picked.length === 0);
  }
  {
    // A query with the bar closed: the bar opens, and `openFind` itself lands on the next
    // match — so one press selects one match, not two steps' worth.
    const t = make("alpha beta alpha", { query: "alpha" });
    FileTree.prototype.stepFind.call(t.view, 1, cx);
    check("stepFind opens the bar when it is closed", t.view.findOpen && t.view.opened === 1);
    check("stepFind searched and found both matches", t.view.find.matches.length === 2,
      String(t.view.find.matches.length));
    check("stepFind selected one of them", t.picked.length === 1);
    check("stepFind lands on the first match ahead", t.view.find.at === 0, String(t.view.find.at));
  }
  {
    // Going back with the bar closed: `openFind` picks the first match ahead, so one more
    // step back is the first match behind. Without that step it would move forward.
    const t = make("alpha beta alpha", { query: "alpha", sel: { start: 16, end: 16 } });
    FileTree.prototype.stepFind.call(t.view, -1, cx);
    check("stepFind going back from the end lands on the last match",
      t.view.find.at === t.view.find.matches.length - 1, String(t.view.find.at));
  }
  {
    // Stepping with the bar open does not re-open it: the count is already there, and
    // rebuilding the list would reset `at` to the cursor's match instead of moving off it.
    const t = make("alpha beta alpha", { query: "alpha" });
    t.view.findOpen = true;
    FileTree.prototype.search.call(t.view, cx, false);
    const first = t.view.find.at;
    FileTree.prototype.stepFind.call(t.view, 1, cx);
    check("stepFind with the bar open does not re-open it", t.view.opened === 0);
    check("stepFind with the bar open steps off the current match", t.view.find.at !== first,
      `${first} -> ${t.view.find.at}`);
  }
  {
    // Backwards wraps rather than stopping.
    const t = make("x y x y x", { query: "x" });
    t.view.findOpen = true;
    FileTree.prototype.search.call(t.view, cx, false);
    t.view.find.at = 0;
    FileTree.prototype.stepFind.call(t.view, -1, cx);
    check("stepFind going back from the first wraps to the last",
      t.view.find.at === t.view.find.matches.length - 1, String(t.view.find.at));
  }
  {
    // A query that matches nothing: the bar still opens (the count says 0), and no selection
    // is made.
    const t = make("alpha", { query: "zzz" });
    FileTree.prototype.stepFind.call(t.view, 1, cx);
    check("stepFind with no matches opens the bar and selects nothing",
      t.view.findOpen && t.picked.length === 0);
  }
}

// ── nextSame / position (spec 0053) ─────────────────────────────────────────────────────
{
  const n = (text, sel) => {
    const r = nextSame(text, sel);
    return r ? `${r.select.start}-${r.select.end}` : "null";
  };
  check("a collapsed caret selects the word under it", n("alpha beta", { start: 2, end: 2 }) === "0-5");
  check("a collapsed caret with no word answers null", n("   ", { start: 1, end: 1 }) === "null");
  check("a selection moves to the next occurrence", n("alpha beta alpha", { start: 0, end: 5 }) === "11-16");
  check("from the last occurrence it wraps to the first", n("alpha beta alpha", { start: 11, end: 16 }) === "0-5");
  check("a needle that appears once answers null", n("alpha beta", { start: 0, end: 5 }) === "null");
}
{
  const p = (text, at) => { const r = position(text, at); return `${r.line}:${r.column}`; };
  check("offset 0 is 1:1", p("abc", 0) === "1:1");
  check("a middle column is counted from the line start", p("abc\ndef", 5) === "2:2");
  check("the first character of a line is column 1", p("abc\ndef", 4) === "2:1");
  check("an offset past the end clamps to the last column", p("ab", 99) === "1:3");
  check("a CRLF text counts the line after the newline", p("a\r\nb", 3) === "2:1");
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
