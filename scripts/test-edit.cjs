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
  + "\nglobalThis.__editTests = { commentOf, linesOf, wordAt, wrapMark, surroundPair, pairTyped, commentLines, duplicateLines, continuedItem, nextSame, position, linkAt, list, urlAt, chordLabel, hint, fitScale, FileTree };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { commentOf, linesOf, wordAt, wrapMark, surroundPair, pairTyped, commentLines, duplicateLines, continuedItem, nextSame, position, linkAt, list, urlAt, chordLabel, hint, fitScale, FileTree } =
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

// ── pairTyped: a deletion is not a replacement (spec 0060) ──────────────────────────────
// Measured on the shipped function: deleting the `]` of a task box saw the `[` before it,
// wrapped the whole thing, and every further delete wrapped again — the reported
// `[[[[[ ]]]]]`. Each of these is a real deletion, and every one must answer null.
{
  const cases = [
    ["- [ ] a", "- [ a", 3],   // the `]` of a task box
    ["- [ ]", "- []", 3],      // the space after it
    ["[ ]", "[]", 1],          // the box alone
    ["`x`", "`", 1],           // one backtick of an inline code span
    ["[a](b)", "[a](", 4],     // the `b` of a link's target
    ["a [b] c", "a [ c", 3],   // a bracket mid-line
  ];
  for (const [before, after, cursor] of cases) {
    const got = pairTyped(before, after, cursor, true);
    check(`deleting in ${JSON.stringify(before)} does nothing`, got === null, JSON.stringify(got));
  }
  // A replacement is still a replacement: these are the shapes the command exists for.
  check("a typed ( over a selection still wraps", pairTyped("xfoo y", "x( y", 2, false) !== null);
  check("a typed * over a selection still wraps in Markdown", pairTyped("xfoo y", "x* y", 2, true) !== null);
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
      // `searchFile`, not `search` (spec 0071): the find bar's method was renamed because the
      // tree's filter box had the same name and lost the definition to it.
      searchFile(cx, keep = true) { FileTree.prototype.searchFile.call(this, cx, keep); },
      openFind(cx, replace = false) { this.findOpen = true; this.opened++; this.searchFile(cx, false); },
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
    FileTree.prototype.searchFile.call(t.view, cx, false);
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
    FileTree.prototype.searchFile.call(t.view, cx, false);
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

// ── linkAt (spec 0054) ──────────────────────────────────────────────────────────────────
{
  const l = (text, sel) => {
    const e = linkAt(text, sel);
    return `${range(e.range)}|${JSON.stringify(e.insert)}|${range(e.select)}`;
  };
  check("a selection becomes [text](url) with url selected",
    l("alpha beta", { start: 0, end: 5 }) === '0-5|"[alpha](url)"|8-11');
  check("a selected URL becomes [](url) with the caret in the brackets",
    l("https://example.com", { start: 0, end: 19 }) === '0-19|"[](https://example.com)"|1-1');
  check("a www. address is treated as an address too",
    l("www.example.com", { start: 0, end: 15 }) === '0-15|"[](www.example.com)"|1-1');
  check("a collapsed caret takes the word under it",
    l("alpha beta", { start: 2, end: 2 }) === '0-5|"[alpha](url)"|8-11');
  check("a collapsed caret with no word makes an empty link",
    l("   ", { start: 1, end: 1 }) === '1-1|"[](url)"|4-7');
  check("the selection stays put when the text already ends in a URL",
    l("see https://a.b", { start: 4, end: 17 }) === '4-17|"[](https://a.b)"|5-5');
}

// ── list (spec 0054) ───────────────────────────────────────────────────────────────────
{
  const apply = (text, sel, kind) => {
    const e = list(text, sel, kind);
    return e ? text.slice(0, e.range.start) + e.insert + text.slice(e.range.end) : null;
  };
  const all = (text, kind) => ({ start: 0, end: text.length });
  const plain = "a\nb\nc";
  check("bullets prefixes every line", apply(plain, all(plain), "bullet") === "- a\n- b\n- c");
  check("bullets again takes them out", apply("- a\n- b\n- c", { start: 0, end: 13 }, "bullet") === "a\nb\nc");
  check("numbers count up", apply(plain, all(plain), "number") === "1. a\n2. b\n3. c");
  check("numbers again takes them out", apply("1. a\n2. b\n3. c", { start: 0, end: 16 }, "number") === "a\nb\nc");
  check("tasks make unchecked boxes", apply("- a\n- b", { start: 0, end: 7 }, "task") === "- [ ] a\n- [ ] b");
  check("tasks again ticks them", apply("- [ ] a\n- [ ] b", { start: 0, end: 15 }, "task") === "- [x] a\n- [x] b");
  check("tasks a third time un-ticks them", apply("- [x] a\n- [x] b", { start: 0, end: 15 }, "task") === "- [ ] a\n- [ ] b");
  check("tasks on plain lines adds the bullet as well",
    apply("a\nb", { start: 0, end: 3 }, "task") === "- [ ] a\n- [ ] b");
  // A mixed selection is made uniform, not toggled: one bulleted and one plain line are two
  // bullets after the press, because that is what the selection asked for.
  check("a mixed selection is made uniform", apply("- a\nb", { start: 0, end: 5 }, "bullet") === "- a\n- b");
  // Blank lines are left alone, and do not count towards "all of them are bullets".
  check("a blank line inside the selection stays blank",
    apply("a\n\nb", { start: 0, end: 4 }, "bullet") === "- a\n\n- b");
  check("a blank line does not stop a second press from toggling off",
    apply("- a\n\n- b", { start: 0, end: 8 }, "bullet") === "a\n\nb");
  check("indentation is kept", apply("  a\n  b", { start: 0, end: 7 }, "bullet") === "  - a\n  - b");
  check("CRLF text keeps its carriage returns",
    apply("a\r\nb", { start: 0, end: 4 }, "bullet") === "- a\r\n- b");
  // A single line with the caret on it: the caret moves with the text it was in.
  {
    const text = "alpha";
    const e = list(text, { start: 2, end: 2 }, "bullet");
    check("a single line gets one marker", text.slice(0, e.range.start) + e.insert === "- alpha");
    check("the caret follows the inserted marker", e.select.start === 4, String(e.select.start));
  }
  // `1)` is a numbered marker too, and a task with a box is not a plain bullet.
  check("a 1) list counts as numbered", apply("1) a\n2) b", { start: 0, end: 9 }, "number") === "a\nb");
  // A task line turned into a plain bullet drops its box: the press asked for a bullet, and
  // `- [ ] a` is not one.
  check("a task becomes a plain bullet without its box", apply("- [ ] a", { start: 0, end: 7 }, "bullet") === "- a");
}

// ── urlAt (spec 0054) ──────────────────────────────────────────────────────────────────
{
  const u = (text, sel) => urlAt(text, { start: sel, end: sel });
  check("a caret inside an address answers it", u("see https://example.com/x now", 10) === "https://example.com/x");
  check("a caret before the address answers null", u("see https://example.com/x", 2) === null);
  check("a trailing full stop is not part of it", u("go to https://a.b/c.", 10) === "https://a.b/c");
  check("a trailing comma is not part of it", u("https://a.b/c, then", 4) === "https://a.b/c");
  check("a balanced bracket survives", u("https://a.b/x_(y)", 4) === "https://a.b/x_(y)");
  check("an unbalanced bracket does not", u("(https://a.b/x)", 5) === "https://a.b/x");
  check("http with no host answers null", u("http:// then", 3) === null);
  check("file:// is not a web address", u("file:///C:/x", 4) === null);
  check("a selection covering the address answers it", urlAt("https://a.b", { start: 0, end: 11 }) === "https://a.b");
  check("only the caret's own line is scanned", urlAt("https://a.b\nplain", { start: 12, end: 12 }) === null);
}

// ── chordLabel (spec 0054) ─────────────────────────────────────────────────────────────
check("alt-f3 reads Alt+F3", chordLabel("alt-f3") === "Alt+F3");
check("ctrl-shift-g reads Ctrl+Shift+G", chordLabel("ctrl-shift-g") === "Ctrl+Shift+G");
check("ctrl-/ reads Ctrl+/", chordLabel("ctrl-/") === "Ctrl+/");
check("ctrl-alt-x reads Ctrl+Alt+X", chordLabel("ctrl-alt-x") === "Ctrl+Alt+X");
check("cmd is spelled Cmd, not Cmd-key", chordLabel("cmd-s") === "Cmd+S");
check("an unknown single letter is uppercased rather than dropped", chordLabel("f2") === "F2");
check("a named key keeps its tail", chordLabel("ctrl-pageup") === "Ctrl+Pageup");
check("the minus key survives the split", chordLabel("ctrl--") === "Ctrl+-");
check("nothing is empty", chordLabel("") === "");

// ── hint (spec 0054) ───────────────────────────────────────────────────────────────────
// `keys()` is absent in this sandbox, so every lookup falls back to `OWN` — which is the
// other half of the contract: a tooltip works even when the host answers nothing.
check("hint names a chord this file binds itself", hint("Next change", "next-change") === "Next change (Alt+F3)");
check("hint names a Markdown chord", hint("Bold", "bold") === "Bold (Ctrl+B)");
check("hint names Ctrl+Shift+7 for bullets", hint("Bulleted list", "bullets") === "Bulleted list (Ctrl+Shift+7)");
check("a command with no chord gets no suffix", hint("Something", "nothing-here") === "Something");


// ── fitScale: how big an image is drawn (spec 0060) ─────────────────────────────────────
// The bug: an image opened larger than its pane and covered the tab strip, `×` included.
// The rule is a fit, never an upscale, and never zero — a zero scale is the fallback path,
// which is the one that overflowed.
{
  // A 1600x1000 picture in a 600x400 viewport: width is the binding axis.
  const s = fitScale(1600, 1000, 600, 400);
  check("a wide image is scaled to the width", Math.abs(s - 576 / 1600) < 1e-9, String(s));
  check("the drawn width fits the viewport", 1600 * s <= 600, String(1600 * s));
  check("the drawn height fits the viewport", 1000 * s <= 400, String(1000 * s));
  // A tall image binds on the height.
  const tall = fitScale(400, 2000, 600, 400);
  check("a tall image is scaled to the height", Math.abs(tall - 376 / 2000) < 1e-9, String(tall));
  check("a tall image still fits the width", 400 * tall <= 600, String(400 * tall));
  // A small image is never blown up.
  check("a small image is not upscaled", fitScale(16, 16, 600, 400) === 1, String(fitScale(16, 16, 600, 400)));
  // Exactly-fitting is 1, not more.
  check("an exact fit is 1", fitScale(576, 376, 600, 400) === 1, String(fitScale(576, 376, 600, 400)));
  // Unknown anything answers 0, which the pane reads as "use the fallback".
  check("no viewport yet is 0", fitScale(1600, 1000, 0, 0) === 0, String(fitScale(1600, 1000, 0, 0)));
  check("an unreadable image is 0", fitScale(0, 0, 600, 400) === 0, String(fitScale(0, 0, 600, 400)));
  check("a negative size is 0", fitScale(-1, 100, 600, 400) === 0, String(fitScale(-1, 100, 600, 400)));
  // A viewport smaller than the padding must not divide by zero or go negative.
  const tiny = fitScale(100, 100, 10, 10);
  check("a viewport under the padding still answers a usable scale", tiny > 0 && tiny < 1, String(tiny));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
