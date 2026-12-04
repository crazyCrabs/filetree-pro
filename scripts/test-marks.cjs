// Unit tests for the change marks (spec 0047), against the real functions in main.js. The
// host imports are removed before evaluation; nothing of the view is needed, because the
// comparison is a pure function of two texts.
//
// What it decides: the `+N −N · N changes` line under the editor, and where `‹` `›` put the
// caret. Get the line numbers wrong and a click lands on the wrong line — which is worse than
// no line at all, because it looks like it worked.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("mods/filetree-pro/main.js", "utf8")
  .replace(/^import .*$/gm, "")
  .replace("export default class FileTree", "class FileTree")
  + "\nglobalThis.__markTests = { diffMarks, markRange, nextMark, markSay, markLineStart, FileTree };\n";

const sandbox = { View: class View {} };
vm.runInNewContext(source, sandbox, { filename: "main.js" });
const { diffMarks, markRange, nextMark, markSay, markLineStart, FileTree } = sandbox.__markTests;

let pass = 0, fail = 0;
const check = (name, cond, extra) => {
  if (cond) { pass++; console.log("ok   " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? "  -> " + extra : "")); }
};
// The marks as "kind@line+count-gone", so a failure prints something readable.
const shape = (r) => r.marks.map((m) => `${m.kind}@${m.line}+${m.count}-${m.gone}`).join(" ");
const marks = (before, after) => shape(diffMarks(before, after));

// ── nothing changed ─────────────────────────────────────────────────────────────────────
check("identical texts have no marks", marks("a\nb\nc", "a\nb\nc") === "");
check("identical texts still report the line count", diffMarks("a\nb\nc", "a\nb\nc").lines === 3);
check("an empty file has one empty line", diffMarks("", "").lines === 1);
check("a trailing newline adds no line", diffMarks("a\n", "a\n").lines === 2);

// ── added ───────────────────────────────────────────────────────────────────────────────
// A block inserted in the middle: one mark, at the first new line, covering only it.
check("an inserted block is one added mark", marks("a\nb", "a\nx\nb") === "added@1+1-0",
  marks("a\nb", "a\nx\nb"));
check("a two-line insert covers both", marks("a\nb", "a\nx\ny\nb") === "added@1+2-0",
  marks("a\nb", "a\nx\ny\nb"));
check("an insert at the top lands on line 0", marks("a", "x\na") === "added@0+1-0",
  marks("a", "x\na"));
check("an insert at the end lands on the last line", marks("a", "a\nx") === "added@1+1-0",
  marks("a", "a\nx"));
// A new file against an empty baseline. `""` splits to one empty line, so this is a one-line
// replacement rather than an insert — the same thing `git diff` says about a file that went
// from empty to having content. The line under the editor reads `+1 −1`, not `+2 −0`.
check("an empty old text is one changed line", marks("", "a\nb") === "changed@0+2-1",
  marks("", "a\nb"));
check("an empty old text against one line", marks("", "a") === "changed@0+1-1",
  marks("", "a"));

// ── deleted ─────────────────────────────────────────────────────────────────────────────
check("a removed block is one deleted mark", marks("a\nx\nb", "a\nb") === "deleted@1+0-1",
  marks("a\nx\nb", "a\nb"));
check("a two-line removal counts both", marks("a\nx\ny\nb", "a\nb") === "deleted@1+0-2",
  marks("a\nx\ny\nb", "a\nb"));
// Everything removed: `""` is one empty line, so the last real line survives as context and
// what is left is a change to that one line.
check("everything removed is one changed mark", marks("a\nb", "") === "changed@0+1-2",
  marks("a\nb", ""));
check("one line removed to empty", marks("a", "") === "changed@0+1-1", marks("a", ""));

// ── changed ─────────────────────────────────────────────────────────────────────────────
check("one line replaced is one changed mark", marks("a\nb\nc", "a\nB\nc") === "changed@1+1-1",
  marks("a\nb\nc", "a\nB\nc"));
check("a line replaced at the top lands on line 0", marks("a\nb", "A\nb") === "changed@0+1-1",
  marks("a\nb", "A\nb"));
check("two of three lines changed is one mark", marks("a\nb\nc", "a\nX\nY") === "changed@1+2-2",
  marks("a\nb\nc", "a\nX\nY"));

// ── two separate changes stay two ───────────────────────────────────────────────────────
{
  const before = "a\nb\nc\nd\ne\nf\ng";
  const after = "a\nB\nc\nd\ne\nF\ng";
  check("two changes apart are two marks", marks(before, after) === "changed@1+1-1 changed@5+1-1",
    marks(before, after));
}

// ── CRLF ────────────────────────────────────────────────────────────────────────────────
// A checkout that converts line endings must not read as "every line changed".
check("CRLF against LF is not a change", marks("a\nb\nc", "a\r\nb\r\nc") === "",
  marks("a\nb\nc", "a\r\nb\r\nc"));
check("CRLF against CRLF is not a change", marks("a\r\nb", "a\r\nb") === "",
  marks("a\r\nb", "a\r\nb"));
check("a real change in CRLF is still found", marks("a\r\nb", "a\r\nB") === "changed@1+1-1",
  marks("a\r\nb", "a\r\nB"));

// ── markRange: a mark to a selection ────────────────────────────────────────────────────
{
  const text = "one\ntwo\nthree\nfour";
  const r = markRange(text, { kind: "changed", line: 1, count: 1, gone: 1 });
  check("a one-line mark selects that line", r.start === 4 && r.end === 7, JSON.stringify(r));
  check("the selection is the line's text, not its newline", text.slice(r.start, r.end) === "two");
  const two = markRange(text, { kind: "changed", line: 1, count: 2, gone: 2 });
  check("a two-line mark spans both", text.slice(two.start, two.end) === "two\nthree",
    JSON.stringify(two));
  // A deletion has no line of its own: it answers a collapsed caret where it was removed.
  const gone = markRange(text, { kind: "deleted", line: 1, count: 0, gone: 2 });
  check("a deleted mark is a collapsed caret", gone.start === 4 && gone.end === 4, JSON.stringify(gone));
  // A mark on the last line has no trailing newline to run into.
  const last = markRange(text, { kind: "changed", line: 3, count: 1, gone: 1 });
  check("the last line stops at the end", text.slice(last.start, last.end) === "four", JSON.stringify(last));
  // A line past the end clamps instead of throwing.
  const past = markRange("a", { kind: "changed", line: 9, count: 1, gone: 0 });
  check("a line past the end clamps to the text length", past.start === 1 && past.end === 1);
}

// ── nextMark: the arrows ────────────────────────────────────────────────────────────────
{
  const ms = [{ line: 2 }, { line: 10 }, { line: 20 }];
  check("down finds the next mark", nextMark(ms, 5, 1).line === 10);
  check("down from the last wraps to the first", nextMark(ms, 20, 1).line === 2);
  check("down from before the first finds it", nextMark(ms, 0, 1).line === 2);
  check("up finds the previous mark", nextMark(ms, 15, -1).line === 10);
  check("up from the first wraps to the last", nextMark(ms, 2, -1).line === 20);
  check("up from after the last finds it", nextMark(ms, 99, -1).line === 20);
  check("no marks answers null", nextMark([], 5, 1) === null);
  check("no marks answers null going up", nextMark([], 5, -1) === null);
  // A cursor sitting on a mark steps past it rather than to it, so the arrow always moves.
  check("down from a mark steps to the next one", nextMark(ms, 10, 1).line === 20);
  check("up from a mark steps to the previous one", nextMark(ms, 10, -1).line === 2);
}

// ── markSay: the tooltip ────────────────────────────────────────────────────────────────
check("a one-line change is named by its line", markSay({ kind: "changed", line: 11, count: 1, gone: 1 }) === "Line 12 changed");
check("a range is named by both ends", markSay({ kind: "added", line: 11, count: 3, gone: 0 }) === "Lines 12–14 added");
check("a deletion says how many went", markSay({ kind: "deleted", line: 0, count: 0, gone: 2 }) === "2 lines deleted here");
check("one deleted line is singular", markSay({ kind: "deleted", line: 0, count: 0, gone: 1 }) === "1 line deleted here");

// ── a large edit falls back to one mark rather than lying ───────────────────────────────
{
  // More single-line edits than MOST_EDITS: the search gives up and the whole span is one
  // mark. It is less precise and still true, which is the point of the fallback.
  const before = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join("\n");
  const after = Array.from({ length: 1000 }, (_, i) => `LINE ${i}`).join("\n");
  const r = diffMarks(before, after);
  check("a whole-file rewrite is one mark", r.marks.length === 1, String(r.marks.length));
  check("that mark is 'changed' and covers every line",
    r.marks[0].kind === "changed" && r.marks[0].count === 1000, JSON.stringify(r.marks[0]));
}

// ── the counts the line shows ───────────────────────────────────────────────────────────
{
  // +N is what was added, −N what was removed, across every mark.
  const r = diffMarks("a\nb\nc\nd", "a\nB\nc\nX\nY\nd");
  const plus = r.marks.reduce((n, m) => n + m.count, 0);
  const minus = r.marks.reduce((n, m) => n + m.gone, 0);
  check("the added count sums the marks", plus === 3, String(plus));
  check("the removed count sums the marks", minus === 1, String(minus));
  check("the change count is the number of marks", r.marks.length === 2, String(r.marks.length));
}

// ── markLineStart: where a line begins (spec 0050) ──────────────────────────────────────
{
  const text = "one\ntwo\nthree";
  check("line 0 starts at offset 0", markLineStart(text, 0) === 0);
  check("a middle line starts after its newline", markLineStart(text, 1) === 4);
  check("the last line starts after the second newline", markLineStart(text, 2) === 8);
  check("a line past the end clamps to the text length", markLineStart(text, 9) === text.length);
  // CRLF: the answer is after the whole break, never between `\r` and `\n`.
  const crlf = "a\r\nb";
  check("CRLF answers after the newline", markLineStart(crlf, 1) === 3, String(markLineStart(crlf, 1)));
  check("CRLF line 0 is still 0", markLineStart(crlf, 0) === 0);
  // markRange now shares it, so the two agree by construction rather than by coincidence.
  const r = markRange(text, { kind: "changed", line: 1, count: 1, gone: 1 });
  check("markRange starts where markLineStart says", r.start === markLineStart(text, 1));
}

// ── travel: three moves, a frame apart (spec 0050) ──────────────────────────────────────
{
  // A fake editor and a fake timer, so the walk is driven by hand rather than by 40ms of wall
  // clock. `after` records the callback; `run` fires them in order.
  const make = (text) => {
    const picked = [];
    const doc = { id: 1, code: { value: () => text, set_selected_range: (s) => picked.push(s) } };
    const timers = [];
    const cx = { timer: { after: (ms, fn) => timers.push({ ms, fn }) } };
    const view = { docs: [doc], active: 1, doc: () => doc, turn: undefined };
    return { doc, picked, timers, cx, view };
  };
  const run = (t, until = 10) => { let n = 0; while (t.timers.length && n++ < until) t.timers.shift().fn(t.cx); };

  {
    const text = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj";
    const t = make(text);
    const moves = [
      { start: markLineStart(text, 6), end: markLineStart(text, 6) },
      { start: markLineStart(text, 1), end: markLineStart(text, 1) },
      { start: markLineStart(text, 3), end: markLineStart(text, 3) },
    ];
    FileTree.prototype.travel.call(t.view, t.doc, moves, t.cx);
    check("the first move happens at once", t.picked.length === 1);
    check("it is the first move's range", t.picked[0] === moves[0]);
    check("the next two are queued, not applied", t.timers.length === 1);
    run(t);
    check("three moves arrive in order", t.picked.length === 3 &&
      t.picked[0] === moves[0] && t.picked[1] === moves[1] && t.picked[2] === moves[2]);
    check("each move waits MOVE_AFTER", t.timers.length === 0);
  }
  {
    // A second jump takes over: the first one's queued move must not fire after it.
    const text = "a\nb\nc\nd\ne";
    const t = make(text);
    const first = [{ start: 0, end: 0 }, { start: 2, end: 2 }];
    const second = [{ start: 4, end: 4 }, { start: 6, end: 6 }];
    FileTree.prototype.travel.call(t.view, t.doc, first, t.cx);
    FileTree.prototype.travel.call(t.view, t.doc, second, t.cx);
    run(t);
    check("only the second jump's moves are applied", t.picked.length === 3 &&
      t.picked[1] === second[0] && t.picked[2] === second[1], JSON.stringify(t.picked));
  }
  {
    // The text changed under the jump: every later move stops rather than landing at a stale
    // offset.
    const t = make("a\nb");
    const moves = [{ start: 0, end: 0 }, { start: 2, end: 2 }];
    FileTree.prototype.travel.call(t.view, t.doc, moves, t.cx);
    t.doc.code.value = () => "a\nb\nc";
    run(t);
    check("a move after the text changed does nothing", t.picked.length === 1, String(t.picked.length));
  }
  {
    // The document was closed between moves.
    const t = make("a\nb");
    const moves = [{ start: 0, end: 0 }, { start: 2, end: 2 }];
    FileTree.prototype.travel.call(t.view, t.doc, moves, t.cx);
    t.view.doc = () => null;
    run(t);
    check("a move after the document closed does nothing", t.picked.length === 1);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
