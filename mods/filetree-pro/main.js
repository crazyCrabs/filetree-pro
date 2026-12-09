// filetree: an IDE-style file tree for any Herdr layout. A port of claude-code-filetree (MIT,
// Kurt Buhler): git status with line and file counts, a branch row, search across unopened
// folders, keyboard navigation, previews, and Claude's reads and writes shimmering in the tree
// (fed by mods/filetree-pro/bridge.ts). Layout-neutral: colours from theme(), corners and
// header height from the shown layout's pane frame, fonts from settings().
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, Scrollbar, ScrollHandle, v_virtual_list, VirtualListScrollHandle, TextView } from "gpui-base";
// Listing a folder natively: `readdir` answers in 0-2 ms where a PowerShell process costs 425,
// 270 of it starting. It gives names and nothing else, so sizes still need a process.
import { readdir, mkdir, exists } from "fs/promises";
import ICONS from "./icons.js"; // copied from the file-icons mod (mods cannot import across folders)
import { spaces, panes, agents, focused, exec, readTextFile, writeTextFile, watchFolder, theme, settings, window, layout, home, appHome, props, run, notify, openOverlay, closeOverlay, shared, setShared, nextCommand, keys, pickFiles } from "herdr";

const NAME = "filetree"; // shared keys and localStorage stay "filetree", so other mods keep working
const MOD = "filetree-pro"; // this mod's own folder, overlays and config
const ICON = (name) => `mods/${MOD}/${name}.svg`;
const ROW = 26;
// How far the pointer has to move before a press becomes a drag (spec 0061). The same 2px
// upstream uses: below it a shaky hand is still a click, and a click on a file still opens it.
const DRAG_FROM = 2;
// How long a change can be taken back (spec 0055 item 3). A Recycle Bin entry can be emptied
// or restored by someone else, and a key that fails a minute later reads as broken.
const UNDO_FOR = 5 * 60 * 1000;
// The Changes view's diff: its height before any drag, and the chrome above it that the list
// and the diff share out. Measured on a rendered panel: at 932.7px tall the list's viewport
// came to 340.7 and the diff to 392.7, leaving 199.3 for the chrome. An earlier 150 was taken
// while a bug hid the commit box, and the two rows it cost showed as a list cut off mid-row.
const DIFF_DEFAULT = 320, CHROME_H = 200;
// A scrollbar's thickness, and the strip each of the diff's two bars gets. Each bar needs a box
// that is only its own strip: a `Scrollbar` fills whatever element it is put in, so two sharing
// one box measure their thumbs against each other's space and one drifts when the other moves.
const BAR = 8;
// One pane of the wide diff: the body minus the vertical bar's strip, minus the 1px divider,
// halved. Exported as a function because it is arithmetic with an 8px in it that is easy to
// get wrong — spec 0081 found the right pane had been sized against the whole panel and its
// last 8px sat under the vertical bar. The 80px floor is for a panel just over `SPLIT_MIN`
// at a high zoom, where two panes would otherwise be too narrow to read.
const splitPaneW = (panelW) => Math.max(80, (panelW - BAR - 1) / 2);
// The change line under the editor (spec 0047): how long after the last keystroke the marks
// are recomputed, and how often the baseline is re-read at most. A commit landing under an open
// tab is rare, and a `git show` per keystroke would be a process per keystroke.
const MARK_AFTER = 200, HEAD_EVERY = 2000;
// Going to a change (spec 0050): lines of context brought into sight with it, and the delay
// between two caret moves. `set_selected_range` scrolls only as far as the selection needs, so
// a move from above leaves the change on the last row; the walk overshoots both ways.
const AROUND = 3, MOVE_AFTER = 40;
// Its height, and the two arrow buttons' width.
const CHANGE_H = 20, CHANGE_ARROW = 16;
// The change ruler on the right edge (spec 0052): its width, and the narrowest a mark is drawn.
// A one-line change in a 3000-line file is 0.03% of the height — invisible and unclickable — so
// every mark gets at least MARK px.
const RULER = 8, MARK = 4;
// The strip's own height. The arithmetic is done here rather than asked of the layout:
// `on_size_change` on a non-root element does not fire (RECIPE), and every percentage-based
// placement drew one bar out of three. A fixed height is slightly wrong on an extreme pane and
// right on every ordinary one.
const RULER_H = 200;
// The space between tabs, matching the strip row's `gap(2)` (spec 0048). `tabSlot` walks the
// widths it is given, and the gaps are part of where a midpoint is.
const TAB_GAP = 2;
const PER_FOLDER = 2000;
const FIND_LIMIT = 200;
const FLASH_MS = 2700, TINT_MS = 45000, RUNNING_MS = 600000, CHIP_MS = 45000;
const READ_REVEAL = 12, SEARCH_REVEAL = 60;
const PRUNE = [".git", "node_modules", "target", ".venv", "__pycache__", "dist", ".next"];
const HOME_PRUNE = ["Library", "AppData", ".Trash"];
const DEFAULTS = { activity: "reads and writes", follow: true, column: "date", open: "preview" };
// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie): the folder
// watch would see it, and every refresh would start the next one.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
// A path we did not write is a **path**, not a pattern (spec 0074). Git reads an argument as
// a pathspec by default, where `[` is a character class: staging `a[1].txt` also staged
// `a1.txt` (measured), and Next.js dynamic routes live in folders named `[slug]`.
//
// Kept out of `READ` on purpose: that prefix is for reads whose paths come from `parseStatus`,
// and a flag that changes how *every* argument is read would also turn the deliberate
// whole-tree pathspec `.` in `diff HEAD --numstat -- .` into a literal. It goes on the calls
// that take a user path.
const LITERAL = "--literal-pathspecs";

const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", cjs: "js", toml: "yaml", yml: "yaml", jsonc: "json", svelte: "html", vue: "html", htm: "html", sh: "bash", zsh: "bash" };
const RANK = { "?": 1, A: 2, C: 2, R: 3, T: 3, M: 3, D: 4, U: 5 };
// Natural order, case-insensitive ("file2" before "file10"); this runtime has no Intl.
const collator = {
  compare(a, b) {
    const x = a.toLowerCase().match(/\d+|\D+/g) ?? [], y = b.toLowerCase().match(/\d+|\D+/g) ?? [];
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      if (x[i] === y[i]) continue;
      const nx = /^\d/.test(x[i]), ny = /^\d/.test(y[i]);
      if (nx && ny) return Number(x[i]) - Number(y[i]) || x[i].length - y[i].length;
      return x[i] < y[i] ? -1 : 1;
    }
    return x.length - y.length || (a < b ? -1 : a > b ? 1 : 0);
  },
};

// ── paths ──────────────────────────────────────────────────────────────────────────────
const dirOf = (rel) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
const baseOf = (path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
const join = (root, rel) => (rel ? (/[\\/]$/.test(root) ? root + rel : `${root}/${rel}`) : root);
function ancestors(rel) {
  const out = [];
  for (let d = dirOf(rel); d; d = dirOf(d)) out.push(d);
  return out;
}

// Which row is under the pointer (spec 0061). Every row is `ROW` high, so this is arithmetic —
// and it has to be, because the gesture cannot live on a row: the virtual list's renderer
// refuses handlers and retained state.
//
// `y` is window px and the rows layout px, so the zoom divides first; `offset` is
// `scroll.offset().y`, the same pixels as the rows. Past the last row is `null` — the empty
// room, which is the root.
function rowAt(y, offset, zoom, count) {
  if (!(count > 0)) return null;
  const at = Math.floor((y / (zoom || 1) + offset) / ROW);
  return at < 0 || at >= count ? null : at;
}

// Where a release at row `at` would put `from` (spec 0061). A folder row is the target; a file
// row means its folder. `null` means "nowhere" and the release does nothing, so the click
// underneath still happens.
//
// `at === null` is the empty room under the last row — the root, the one place a file must be
// draggable to. A folder cannot go into itself or its own subtree.
function dropTarget(rows, at, from) {
  const home = dirOf(from);
  if (at === null) return home === "" ? null : "";
  const r = rows[at];
  if (!r || r.header || r.fold || r.commit) return null;
  const into = r.e?.dir ? r.rel : dirOf(r.rel);
  if (into === home) return null;
  if (from && (into === from || into.startsWith(from + "/"))) return null;
  return into;
}
function relTo(root, abs) {
  if (!root || !abs) return null;
    // The watch reports Windows paths in long form (`\\?\C:\...`), which shares no prefix with
    // the root as the panel holds it: every changed path resolved to null and the refresh fell
    // back to reloading every open folder. The clipboard reports them that way too.
  const clean = (p) => p.replace(/^\\\\\?\\/, "").replace(/\\/g, "/");
  const a = clean(abs), r = clean(root).replace(/\/+$/, "");
    // Windows paths are case-insensitive, so a clipboard path differing only in case is the same
    // file. Both sides fold for the comparison only, which makes `c:\users\...` and
    // `C:\Users\...` one folder; the returned path keeps the clipboard's spelling, so the move
    // names the file as it really is.
    //
    // Decided from the path, not `window().platform`: a remote folder is a POSIX tree even when
    // the panel runs on Windows, and folding case there would merge `A` with `a`.
  const win = /^[a-zA-Z]:[\\/]/.test(abs) || /^[a-zA-Z]:[\\/]/.test(root);
  const fold = (p) => (win ? p.toLowerCase() : p);
  if (fold(a) === fold(r)) return "";
  return fold(a).startsWith(fold(r) + "/") ? a.slice(r.length + 1) : null;
}
const stronger = (a, b) => (!a ? b : (RANK[b] ?? 0) > (RANK[a] ?? 0) ? b : a);

// ── formatting ─────────────────────────────────────────────────────────────────────────
function formatSize(bytes) {
  if (bytes == null || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["K", "M", "G", "T"];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 100 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
function words(command) {
  const out = [];
  let word = null, quote = "";
  for (const ch of command) {
    if (quote) { if (ch === quote) quote = ""; else word = (word ?? "") + ch; }
    else if (ch === '"' || ch === "'") { quote = ch; word ??= ""; }
    else if (/\s/.test(ch)) { if (word !== null) out.push(word); word = null; }
    else word = (word ?? "") + ch;
  }
  if (word !== null) out.push(word);
  return out;
}

// ── the active setup's look ────────────────────────────────────────────────────────────
// Corners and header height follow the shown layout's pane frame, so the tree sits in whatever
// layout it is put in: square in a flush one, rounded in a card one.
function frameLook() {
  let pane = null;
  const walk = (n) => {
    if (!n || pane) return;
    if (n.content?.tab && n.content.pane) pane = n.content.pane;
    for (const c of n.children ?? []) walk(c);
  };
  try { walk(layout()); } catch {}
  const radius = Number(pane?.radius ?? 6);
  return { radius: Math.max(0, Math.min(6, Number.isFinite(radius) ? radius : 6)), header: Math.max(26, Math.min(40, Number(pane?.header?.height) || 30)) };
}
// A theme color at some opacity, for tinted backgrounds. Themes may give #rgb, #rrggbb or
// #rrggbbaa; anything else is returned as is.
function alpha(color, a) {
  const hex = /^#([0-9a-f]{3})$/i.test(color ?? "") ? "#" + [...color.slice(1)].map((c) => c + c).join("") : color;
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex ?? "")) return color;
  return hex.slice(0, 7) + Math.round(a * 255).toString(16).padStart(2, "0");
}
// Writes are orange (ansi 3), modified is yellow (ansi 11), so the two never read alike.
const tones = (t) => ({ purple: t.ansi5, orange: t.ansi3, green: t.ansi2, teal: t.ansi6, blue: t.ansi4, red: t.ansi1, cyan: t.ansi14 ?? t.ansi6, yellow: t.ansi11 ?? t.ansi3 });
const gitColor = (t, s) => (!s ? null : s === "D" || s === "U" ? t.ansi1 : s === "?" || s === "A" || s === "C" ? t.ansi2 : s === "R" ? t.ansi4 : t.ansi11 ?? t.ansi3);
// The id stays "tree": it is the key in `localStorage` and `shared(NAME.view)`, so renaming it
// would reset every existing panel's view on the next start. Only the label changed — "Tree"
// names the shape of the list.
const VIEWS = [["tree", "Files", "folder"], ["changes", "Changes", "git-compare"]];
// A row's identity: in the Changes view a file can sit under two sections (`MM` is staged and
// unstaged), so a row is keyed by section + path there and by path in the tree. Everything that
// remembers a row — cursor, marks — stores this.
const keyOf = (r) => r?.key ?? r?.rel ?? "";
// File and folder icons: Material Icon Theme, from the file-icons mod (icons.js copied here).
// Matched the way VS Code does, names in lower case: a path rule (".github/workflows") beats a
// name, a name beats an extension, the longest extension wins ("spec.ts" over "ts"), and a
// light theme checks the light table first.
const ICON_DIR = "mods/file-icons/icons";
const bare = (name) => name.replace(/^__(.+)__$/, "$1").replace(/^[._-]/, "");
const opened = (id) => (id.endsWith("_light") ? `${id.slice(0, -6)}-open_light` : `${id}-open`);
const lookup = (table, key, dark) => (dark ? undefined : ICONS.light[table][key]) ?? ICONS[table][key];
function fileIcon(path, dir, open, dark) {
  const parts = path.toLowerCase().split("/"), name = parts[parts.length - 1];
  const table = dir ? "folderNames" : "fileNames", find = (key) => lookup(table, key, dark) ?? (dir ? lookup(table, bare(key), dark) : undefined);
  let id;
  for (let i = 0; !id && i < parts.length - 1; i++) id = find(parts.slice(i).join("/"));
  if (dir) {
    id ??= find(name) ?? ICONS.folder;
    return `${ICON_DIR}/${open ? opened(id) : id}.svg`;
  }
  id ??= lookup(table, name, dark);
  for (let dot = name.indexOf("."); !id && dot !== -1; dot = name.indexOf(".", dot + 1)) id = lookup("fileExtensions", name.slice(dot + 1), dark);
  return `${ICON_DIR}/${id ?? ICONS.file}.svg`;
}

// ── where to look ──────────────────────────────────────────────────────────────────────
// The focused pane's folder; when that pane is a mod (this tree as a pane), the first terminal
// beside it.
function location() {
  const space = spaces().find((s) => s.active), f = focused();
  let pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  if (pane && !pane.terminal) pane = panes().find((p) => p.tab === pane.tab && p.terminal && p.cwd) ?? null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on };
}
const windows = (on) => !on && window()?.platform === "windows";
const psQuote = (s) => "'" + s.replaceAll("'", "''") + "'";

// Creates a folder. `force` makes missing parents too; without it an existing
// folder is an error, which is how "already exists" reaches the person.
async function makeDir(abs, on, force) {
  if (windows(on)) {
        // `New-Item` has no `-LiteralPath` (only `-Path`, which globs); the .NET call takes the
        // string as-is. `CreateDirectory` is idempotent, so "already exists" is checked first when
        // `force` is off.
    const check = force ? "" : `if ([System.IO.Directory]::Exists($p)) { [Console]::Error.WriteLine('already exists'); exit 2 }; `;
    const r = await exec("powershell", ["-NoProfile", "-Command", `& { param($p) ${check}[void][System.IO.Directory]::CreateDirectory($p) } ${psQuote(abs)}`]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot create this folder");
    return;
  }
  const r = await exec("mkdir", [...(force ? ["-p"] : []), "--", abs], { on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot create this folder");
}

// A name typed into the New file / New folder dialog: "/" nests, so
// "src/lib/x.ts" makes the folders it needs.
function splitName(raw) {
  const clean = String(raw).trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const segs = clean.split("/").filter(Boolean);
  if (!segs.length) return { error: "A name is needed" };
  if (segs.some((s) => s === "." || s === ".." || /[<>:"|?*\u0000-\u001f]/.test(s))) return { error: "That name can't be used here" };
  return { segs };
}

// ── drafts ────────────────────────────────────────────────────────────────────────────
// What the editor holds that the disk does not, in `localStorage` so a closed, reloaded or
// unmounted panel does not take three typed lines with it.
//
// One key per path rather than one blob: a keystroke rewrites one small string, and reading
// the set is a key scan. The key carries folder and machine, so `src/a.ts` in two folders is
// two drafts — they are two different files.
const DRAFT = "draft:";
// A larger draft is not kept: `localStorage` is a file the host writes, and 400 KB per file
// would fill it. The ceiling is in the README rather than discovered when a save fails.
const DRAFT_MAX = 256 * 1024;
// Oldest go first past this many. A cap rather than an age: an age would drop the one
// draft a person cared about after a week away, which is exactly the wrong one.
const DRAFT_KEEP = 40;

// How many files can be open at once (spec 0028). Past it the least recently used unpinned tab
// is evicted, through the close guard when it is dirty. Named like every other ceiling here so
// the README's number and the code's cannot drift apart unnoticed.
const TAB_KEEP = 20;

// ── images ────────────────────────────────────────────────────────────────────────────
// `image(path)` resolves against the **application root**, not the filesystem, so a PNG in
// the user's project is copied under `data/preview/` first. The copy's name carries the
// file's mtime, so a re-read after a change gets a new path and the loader cannot serve a
// stale texture — there is no other way to invalidate one.
//
// `svg` is here because the host decodes it (spec 0053, measured: a 120x80 SVG drew as a
// picture). It is text on disk, and that does not matter — the image path never reads it as
// text.
const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "svg"];
// `file-editor`'s ceiling, and a sane one: a 50 MB PNG is a texture the GPU will refuse
// anyway, and the copy is a whole extra file on disk.
const IMAGE_MAX = 50 * 1024 * 1024;

const imageExt = (rel) => {
  const dot = rel.lastIndexOf(".");
  return dot < 0 ? null : rel.slice(dot + 1).toLowerCase();
};
const isImage = (rel) => IMAGE_EXT.includes(imageExt(rel) ?? "");
// One place for "does this file take Markdown editing rules" (spec 0060 item 3). The regex was
// written out three times — pair fallback, Enter handler, key handler — and three copies is
// how one drifts.
const isMarkdown = (rel) => /\.(md|markdown|mdx)$/i.test(rel ?? "");

// How much to scale an image to fit a box (spec 0060). `max_w_full`/`max_h_full` clamp the box
// but not the texture, so a large picture covered the tab strip and its `×`. Explicit pixel
// sizes are the only thing that works on this host (`file-editor` does the same).
//
// The cap at 1 is deliberate: a 16px favicon blown up to 600 is a blurry square, and VS Code
// does not upscale either. 0 means "not known yet" and the pane falls back to the percentage
// constraints — what every image had before this fix.
function fitScale(w, h, vw, vh, pad = 24) {
  if (!(w > 0) || !(h > 0) || !(vw > 0) || !(vh > 0)) return 0;
  // A viewport smaller than the padding would make the available box zero or negative. One
  // pixel keeps the answer a usable scale instead of a division by zero.
  const aw = Math.max(1, vw - pad), ah = Math.max(1, vh - pad);
  return Math.min(aw / w, ah / h, 1);
}

// A cheap, stable name for a path. Not a security boundary — the folder is the mod's own —
// so a simple hash is enough to keep two files with the same base name apart.
function pathHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// ── indentation ───────────────────────────────────────────────────────────────────────
// A file's own indentation, so the editor draws guides where the file puts them and `Tab`
// continues the style already there (spec 0041). `file-editor`'s `edit.indent()`: same
// thresholds and order of questions, rewritten because a mod may import only from its own
// folder.
//
// A Makefile is not a preference — its indentation **must** be a tab or the recipe does not
// run — so the name decides before the text is looked at.
const INDENT_TAB = /\b(makefile|gnumakefile|.*\.(mk|make))$/i;
const INDENT_STEPS = [2, 4, 8];
// Only the head of the file decides: a file whose first 2,000 lines are 4 spaces and last 200
// are 2 is a 4-space file, and reading all of 200 KB on every open costs more than the answer
// is worth.
const INDENT_LINES = 2000;
const INDENT_SIZE = 8;

function indentOf(name, text) {
  if (INDENT_TAB.test(String(name ?? ""))) return { size: INDENT_SIZE, hard: true };
  let tabs = 0, spaces = 0, prev = 0;
  const count = { 2: 0, 4: 0, 8: 0 };
  for (let i = 0, n = 0; i < text.length && n < INDENT_LINES; n++) {
    let end = text.indexOf("\n", i);
    if (end < 0) end = text.length;
    if (text[i] === "\t") tabs++;
    else {
      let w = 0;
      while (text[i + w] === " ") w++;
      // A blank line has no indentation of its own: counting its zero would make every
      // indented line look like a step away from nothing.
      const blank = i + w >= end || text[i + w] === "\r" || text[i + w] === "\t";
      if (!blank) {
        if (w >= 2) spaces++;
        const step = Math.abs(w - prev);
        if (step in count) count[step]++;
        prev = w;
      }
    }
    i = end + 1;
  }
  // More tab-indented lines than space-indented ones: the file is tab-indented, and the
  // number is the renderer's default width since the text itself does not say.
  if (tabs > spaces) return { size: INDENT_SIZE, hard: true };
  let best = 0;
  for (const s of INDENT_STEPS) if (count[s] > (count[best] ?? 0)) best = s;
  // Nothing to go on — an empty file, or every line at one level. 2 is the constructor's
  // own default, so an unknown file behaves exactly as it did before this existed.
  return best ? { size: best, hard: false } : { size: 2, hard: false };
}

// ── editing commands (spec 0044) ──────────────────────────────────────────────────────
// `EditorState` gives `value`, `set_value`, `selected_range`, `set_selected_range` and
// `replace` — no `undo`, no `move_cursor`, no `select_line`. So every command is a pure
// function of (text, selection) answering `{ range, insert, select }` or `null`, and
// `applyEdit` turns it into one `set_value` — one undo step per command.
//
// `file-editor`'s algorithms (MIT), kept pure so `node` can test them: this file has no way
// to fake a keystroke.

const WORD_CHAR = /[\p{L}\p{N}_]/u;

// The line comment of a language, by extension; a pair is wrapped around each line.
//
// Markdown is deliberately absent (spec 0044): `<!-- -->` is valid there and renders as
// nothing, so commenting *changes what the document says*. A refusal is the honest answer.
const COMMENT_SLASH = "c h cc cpp hpp cs dart go java js jsx mjs cjs ts tsx mts cts json jsonc json5 kt kts php rs scala scss less swift zig m mm proto groovy gradle";
const COMMENT_HASH = "py rb sh bash zsh fish yaml yml toml conf cfg ini env r pl pm tcl nix tf hcl ex exs jl ps1 graphql gql properties gitignore dockerignore editorconfig";
const COMMENT_DASH = "sql lua hs elm ada";
const COMMENT_EXT = {};
for (const ext of COMMENT_SLASH.split(" ")) COMMENT_EXT[ext] = "//";
for (const ext of COMMENT_HASH.split(" ")) COMMENT_EXT[ext] = "#";
for (const ext of COMMENT_DASH.split(" ")) COMMENT_EXT[ext] = "--";
Object.assign(COMMENT_EXT, { css: ["/*", "*/"], html: ["<!--", "-->"], htm: ["<!--", "-->"],
  xml: ["<!--", "-->"], svg: ["<!--", "-->"], vue: ["<!--", "-->"], svelte: ["<!--", "-->"],
  tex: "%", erl: "%", vim: '"', clj: ";", lisp: ";", el: ";", scm: ";", bat: "REM" });
const COMMENT_NAMED = { dockerfile: "#", makefile: "#", gemfile: "#", rakefile: "#",
  justfile: "#", brewfile: "#" };

// The token for a file, or null when the extension does not name one. `.txt` gets nothing
// rather than a guessed `#` (spec 0044).
function commentOf(name) {
  const lower = String(name ?? "").toLowerCase(), dot = lower.lastIndexOf(".");
  if (COMMENT_NAMED[lower]) return COMMENT_NAMED[lower];
  if (dot < 0) return null;
  return COMMENT_EXT[lower.slice(dot + 1)] ?? null;
}

// The lines a selection touches: from the first one's start to the last one's end, without
// its line break. A selection that ends at the start of a line does not take that line.
function linesOf(text, sel) {
  const start = text.lastIndexOf("\n", sel.start - 1) + 1;
  const last = sel.end > sel.start && text[sel.end - 1] === "\n" ? sel.end - 1 : sel.end;
  let end = text.indexOf("\n", last);
  if (end < 0) end = text.length;
  return { start, end };
}

// The word the cursor is in or beside, or null.
function wordAt(text, at) {
  let start = at, end = at;
  while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
  while (end < text.length && WORD_CHAR.test(text[end])) end++;
  return end > start ? { start, end } : null;
}

// The next place the selection's text appears, wrapping — `Ctrl+D` (spec 0053). A collapsed
// caret selects the word under it, so the chord works without selecting first. `null` when
// there is nowhere to go, rather than re-selecting what is already selected.
function nextSame(text, sel) {
  if (sel.start === sel.end) {
    const word = wordAt(text, sel.start);
    return word ? { select: word } : null;
  }
  const needle = text.slice(sel.start, sel.end);
  let at = text.indexOf(needle, sel.end);
  if (at < 0) at = text.indexOf(needle);
  return at < 0 || at === sel.start ? null : { select: { start: at, end: at + needle.length } };
}

// Where an offset is, as 1-based line and column (spec 0053's `12:5`). The host exposes no
// line/column, so it is counted from the text. `at` is clamped: a selection can name an offset
// past the end after a truncating read, and `1:100` for a two-character file is a visible lie.
function position(text, at) {
  const end = Math.max(0, Math.min(text.length, at));
  let line = 1, from = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < end; i = text.indexOf("\n", i + 1)) { line++; from = i + 1; }
  return { line, column: end - from + 1 };
}

// A chord as a person reads it: `alt-f3` → `Alt+F3`, `ctrl-shift-g` → `Ctrl+Shift+G` (spec
// 0054).
//
// **Not `file-editor`'s `formatShortcut`**: 51 lines because it covers three platforms'
// modifier glyphs, key sequences and a modifier-only stroke. This panel shows one chord in one
// tooltip on one platform, and it must not print `⌘` on a machine without that key.
//
// The order is how people say them, not how they are written: `Ctrl+Alt+X`.
function chordLabel(chord) {
  const text = String(chord ?? "");
  if (!text) return "";
  const mods = { ctrl: "Ctrl", control: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Cmd", super: "Super", win: "Win", platform: "Cmd" };
  const held = [], rest = [];
  for (const part of text.split("-")) {
    const lower = part.toLowerCase();
    if (mods[lower]) held.push(mods[lower]);
    else rest.push(part);
  }
  // `ctrl--` is Ctrl and the minus key: the split leaves an empty part at the end.
  const key = rest.length === 1 && rest[0] === "" ? "-"
    : rest.map((part) => (part.length === 1 ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1))).join("-");
  return [...held, key].filter(Boolean).join("+");
}

// The chords `key()` handles itself, with no `keys.json` entry. `hint` consults these second or
// a tooltip would show nothing — and since they cannot be rebound, this table cannot drift
// from the binding: it **is** the binding.
const OWN = {
  find: "ctrl-f", close: "ctrl-w", save: "ctrl-s", comment: "ctrl-/", duplicate: "ctrl-shift-d",
  bold: "ctrl-b", italic: "ctrl-i", code: "ctrl-`", strike: "ctrl-alt-x", link: "ctrl-k",
  bullets: "ctrl-shift-7", numbers: "ctrl-shift-8", tasks: "ctrl-shift-9", "open-link": "ctrl-alt-l",
  "next-change": "alt-f3", "prev-change": "alt-shift-f3", undo: "ctrl-z",
};

// A tooltip that names its chord, looked up rather than typed out (spec 0054): a hard-coded
// map drifts the first time someone rebinds. `keys()` is what is bound and `OWN` covers the
// chords this file binds itself; a command with neither gets no suffix, which is right — a
// button whose action has no chord should not claim one. A value with a space is a chord
// *sequence* (`ctrl-k ctrl-s`), which one tooltip line cannot show, so it is skipped.
function hint(text, command) {
  let bound = null;
  try { bound = keys().find((k) => k.action === `${MOD}.${command}` && !k.keys.includes(" ")); } catch {}
  const chord = bound?.keys ?? OWN[command];
  return chord ? `${text} (${chordLabel(chord)})` : text;
}

// Puts `mark` on both sides of the selection, or takes it off when already there — around the
// selection or just inside it. With nothing selected it is the word under the cursor, and with
// no word an empty pair with the cursor in it. The toggle is what makes `Ctrl+B` a door both
// ways.
function wrapMark(text, sel, mark) {
  const n = mark.length;
  let { start, end } = sel;
  const around = (s, e) => s >= n && text.slice(s - n, s) === mark && text.slice(e, e + n) === mark;
  if (start === end) {
    if (around(start, end)) {
      return { range: { start: start - n, end: end + n }, insert: "",
        select: { start: start - n, end: start - n } };
    }
    const word = wordAt(text, start);
    if (!word) return { range: sel, insert: mark + mark, select: { start: start + n, end: start + n } };
    ({ start, end } = word);
  }
  const inner = text.slice(start, end);
  if (around(start, end)) {
    return { range: { start: start - n, end: end + n }, insert: inner,
      select: { start: start - n, end: end - n } };
  }
  if (inner.length >= 2 * n && inner.startsWith(mark) && inner.endsWith(mark)) {
    return { range: { start, end }, insert: inner.slice(n, -n), select: { start, end: end - 2 * n } };
  }
  return { range: { start, end }, insert: mark + inner + mark,
    select: { start: start + n, end: end + n } };
}

// The characters that open a pair, and what closes it. `<` and `~` are here because
// `file-editor` has them and a person typing `<` over a selection in JSX means the same thing.
const PAIRS = { '"': '"', "'": "'", "`": "`", "(": ")", "[": "]", "{": "}", "<": ">", "~": "~" };
// In Markdown also the two that make emphasis: typed twice, bold.
const MD_PAIRS = { "*": "*", _: "_" };

// The edit for `typed` over a selection: the selection goes between the pair and stays
// selected, so typing the character again wraps it once more. Null when it opens no pair or
// nothing is selected.
function surroundPair(text, sel, typed, markdown) {
  const close = PAIRS[typed] ?? (markdown ? MD_PAIRS[typed] : undefined);
  if (close === undefined || sel.start === sel.end) return null;
  return { range: sel, insert: typed + text.slice(sel.start, sel.end) + close,
    select: { start: sel.start + 1, end: sel.end + 1 } };
}

// The same thing after the fact. The editor consumes the keystroke, so by the time the mod
// hears about it the selection is already replaced; the only way back is arithmetic on the
// two texts.
//
// `before`/`after` are the text either side of one change and `cursor` where the editor left
// the caret. Exactly one character was inserted at `cursor - 1`, so the number that vanished
// is `before.length - after.length + 1` — the selection the typing replaced.
//
// Answers the edit against `after`, or null when the change was not that shape (a paste, a
// deletion, an auto-indent) — the guard that keeps it from corrupting a file it misread.
function pairTyped(before, after, cursor, markdown) {
  if (!before || !after) return null;
  const at = cursor - 1;
  if (at < 0 || at >= after.length) return null;
  const typed = after[at];
  const close = PAIRS[typed] ?? (markdown ? MD_PAIRS[typed] : undefined);
  if (close === undefined) return null;
  const len = before.length - after.length + 1;
  if (len < 1) return null;
    // **A deletion is not a replacement** (spec 0060). Removing `n` characters also gives `len
    // = n + 1`, which reads as "one character typed over an `n`-character selection": deleting
    // the `]` of a task box saw the `[` before it and wrapped, every further delete wrapped
    // again (`[[[[[ ]]]]]`). A deletion leaves `after` equal to `before` with one contiguous
    // span cut out, so that is the test — and it is exact.
  {
    let s = 0;
    while (s < after.length && before[s] === after[s]) s++;
    let tail = 0;
    while (tail < after.length - s && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    if (before.slice(0, s) + before.slice(before.length - tail) === after) return null;
  }
  // The two texts have to agree everywhere except the replaced span. If they do not, this was
  // not a single keystroke over a selection and there is nothing safe to do.
  if (before.slice(0, at) !== after.slice(0, at)) return null;
  if (before.slice(at + len) !== after.slice(at + 1)) return null;
  const inner = before.slice(at, at + len);
  return { range: { start: at, end: at + 1 }, insert: typed + inner + close,
    select: { start: at + 1, end: at + 1 + len } };
}

// Comments the selected lines out, or back in when every non-blank one is a comment. `token`
// is the language's line comment, or a pair put around each line. Blank lines are left alone.
function commentLines(text, sel, token) {
  if (!token) return null;
  const [open, close] = Array.isArray(token) ? token : [token, null];
  const span = linesOf(text, sel), rows = text.slice(span.start, span.end).split("\n");
  const body = rows.map((row) => (row.endsWith("\r") ? row.slice(0, -1) : row));
  const used = body.filter((row) => row.trim());
  if (!used.length) return null;
  const commented = (row) => row.trimStart().startsWith(open) && (!close || row.trimEnd().endsWith(close));
  const all = used.every(commented);
  // The shallowest indentation in the span, so a block that is half-indented does not get a
  // ragged comment column.
  const depth = Math.min(...used.map((row) => row.length - row.trimStart().length));
  const out = rows.map((row, i) => {
    const b = body[i], cr = row.length > b.length ? "\r" : "";
    if (!b.trim()) return row;
    if (!all) return b.slice(0, depth) + open + " " + b.slice(depth) + (close ? " " + close : "") + cr;
    const lead = b.length - b.trimStart().length;
    let rest = b.slice(lead + open.length);
    if (rest.startsWith(" ")) rest = rest.slice(1);
    if (close) { rest = rest.trimEnd().slice(0, -close.length); if (rest.endsWith(" ")) rest = rest.slice(0, -1); }
    return b.slice(0, lead) + rest + cr;
  }).join("\n");
  const grew = out.length - (span.end - span.start);
  const select = rows.length > 1 || sel.start !== sel.end
    ? { start: span.start, end: span.start + out.length }
    : { start: Math.max(span.start, sel.start + (all ? grew : open.length + 1)),
        end: Math.max(span.start, sel.start + (all ? grew : open.length + 1)) };
  return { range: span, insert: out, select };
}

// A Markdown link from the selection (spec 0054): a selected address becomes the target and
// the cursor waits for the text; anything else becomes the text and `url` is selected, ready
// to type over.
function linkAt(text, sel) {
  let { start, end } = sel;
  if (start === end) ({ start, end } = wordAt(text, start) ?? sel);
  const inner = text.slice(start, end);
  // A whole selection that is an address: `[](https://…)` with the caret in the brackets.
  if (/^(https?:\/\/|www\.)\S+$/.test(inner)) {
    return { range: { start, end }, insert: `[](${inner})`, select: { start: start + 1, end: start + 1 } };
  }
  const at = start + inner.length + 3;
  return { range: { start, end }, insert: `[${inner}](url)`, select: { start: at, end: at + 3 } };
}

// One list item's shape: indentation, marker, task box, and the text after it. The marker and
// the box are optional, which is what lets a plain line be read by the same expression.
const ITEM = /^([ \t]*)(?:([-*+]|\d+[.)])[ \t]+(?:(\[[ xX]\])[ \t]+)?)?(.*)$/;

// Makes the selected lines a list of `kind` — "bullet", "number" or "task" — or takes them
// back out when every non-blank line already is one (spec 0054). Tasks are the exception: a
// second press ticks, a third un-ticks, because "make it a task" and "do it" are two things
// wanted from one chord.
//
// A mixed selection is made uniform rather than toggled — one bullet and one plain line become
// two bullets, which is what the selection asked for. Blank lines are left alone unless the
// whole span is blank.
function list(text, sel, kind) {
  const span = linesOf(text, sel), rows = text.slice(span.start, span.end).split("\n");
  const parsed = rows.map((row) => {
    const cr = row.endsWith("\r"), m = ITEM.exec(cr ? row.slice(0, -1) : row);
    return { indent: m[1], marker: m[2] ?? null, box: m[3] ?? null, rest: m[4], cr, blank: !m[2] && !m[4].trim() };
  });
  const used = parsed.filter((p) => !p.blank), on = used.length ? used : parsed;
  const is = (p) => (kind === "task" ? Boolean(p.box)
    : kind === "number" ? /^\d/.test(p.marker ?? "") && !p.box
    : /^[-*+]$/.test(p.marker ?? "") && !p.box);
  const all = on.every(is), ticked = on.every((p) => p.box && p.box !== "[ ]");
  let count = 0;
  const out = parsed.map((p) => {
    if (!on.includes(p)) return p.indent + p.rest + (p.cr ? "\r" : "");
    let lead = "";
    if (kind === "task") lead = all ? `${p.marker} ${ticked ? "[ ]" : "[x]"} ` : `${/^[-*+]$/.test(p.marker ?? "") ? p.marker : "-"} [ ] `;
    else if (!all) lead = kind === "number" ? `${++count}. ` : "- ";
    return p.indent + lead + p.rest + (p.cr ? "\r" : "");
  }).join("\n");
  const grew = out.length - (span.end - span.start);
  const select = rows.length > 1 ? { start: span.start, end: span.start + out.length }
    : { start: Math.max(span.start, sel.start + grew), end: Math.max(span.start, sel.end + grew) };
  return { range: span, insert: out, select };
}

// Every `http`/`https` address in the text, with its offsets (spec 0054).
//
// The edge cases are why this is a generator and not one regex: a trailing `.` or `,` is
// punctuation, a balanced `)` belongs to the address and an unbalanced one does not, and
// `http://` with no host is not an address. **Only `http`/`https`** — handing a `file://` from
// file content to the system opener is a different feature with a different risk.
function* urls(text) {
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
    let url = match[0].replace(/[.,:;!?*]+$/, "");
    const balance = { ")": 0, "]": 0, "}": 0 };
    const closes = { "(": ")", "[": "]", "{": "}" };
    if (/[)\]}]/.test(url)) {
      for (const ch of url) {
        if (Object.hasOwn(balance, ch)) balance[ch]--;
        else if (Object.hasOwn(closes, ch)) balance[closes[ch]]++;
      }
      while (balance[url.at(-1)] < 0) {
        balance[url.at(-1)]++;
        url = url.slice(0, -1).replace(/[.,:;!?*]+$/, "");
      }
    }
    // A host is required: `http://` in prose is not something to open.
    if (!/^https?:\/\/(?:\[[0-9a-f:.]+\]|[^/?#()[\]{}\\]+)/i.test(url)) continue;
    yield { url, start: match.index, end: match.index + url.length };
  }
}

// The address the selection touches, or null (spec 0054). Only the caret's line is scanned: a
// selection spanning lines has no single address, and a neighbour's would open something the
// person was not pointing at.
function urlAt(text, sel) {
  const { start, end } = sel;
  const before = start > 0 ? Math.max(text.lastIndexOf("\n", start - 1), text.lastIndexOf("\r", start - 1)) + 1 : 0;
  const line = text.slice(before, Math.min(...["\n", "\r"].map((ch) => {
    const at = text.indexOf(ch, start);
    return at < 0 ? text.length : at;
  })));
  for (const found of urls(line)) {
    if (start >= before + found.start && end <= before + found.end) return found.url;
  }
  return null;
}

// A copy of the selected lines under them, with the selection in the copy.
//
// **Not a move**: every arrow chord is consumed by the editor before a mod sees it (measured,
// spec 0044), so cut and paste is the answer there.
function duplicateLines(text, sel) {
  const span = linesOf(text, sel), block = text.slice(span.start, span.end);
  const shift = block.length + 1;
  return { range: { start: span.end, end: span.end }, insert: "\n" + block,
    select: { start: sel.start + shift, end: sel.end + shift } };
}

// The edit that continues a Markdown list on Enter: `before` is the text up to the cursor,
// `text` the whole text, `cursor` the offset. The `typed` slice must be the newline and
// nothing else — that is what tells Enter from a paste.
//
// Numbered lists count on, and the items under the new one renumber, so "1. 1. 1." becomes
// "1. 2. 3.". A list already numbered that way is left alone.
function continuedItem(before, text, cursor) {
  const typed = text.length - before.length;
  if (typed < 1 || cursor < typed) return null;
  const at = cursor - typed;
  const broke = /^(\r?\n)([ \t]*)$/.exec(text.slice(at, cursor));
  if (!broke || text.slice(cursor) !== before.slice(at)) return null;
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const m = /^([ \t]*)([-*+]|\d+[.)])( \[[ xX]\])?(?: (.*)|)$/.exec(text.slice(start, at));
  if (!m) return null;
  const [, indent, marker, box, rest = ""] = m;
  const after = text[cursor];
  // Enter on an item with no text removes the marker instead of adding another one: that is
  // how a list is ended.
  if (!rest.trim() && (after === undefined || after === "\n" || after === "\r")) {
    return { range: { start, end: cursor }, insert: "", select: { start, end: start } };
  }
  const number = /^(\d+)([.)])$/.exec(marker);
  const from = at + broke[1].length;
  const item = (label, rest) => `${indent}${label}${box ? " [ ]" : ""} ${rest}`;
  const done = (label, end, tail) => {
    const lead = item(label, "");
    return { range: { start: from, end }, insert: lead + tail,
      select: { start: from + lead.length, end: from + lead.length } };
  };
  if (!number) return done(marker, cursor, "");
    // A numbered list counts on: the items under the new one each get the next number — the lines
    // that follow with the same indent and a number, plus what belongs to them. A list numbered
    // "1." all the way down is left alone.
  const n = Number(number[1]), sibling = /^(\d+)([.)])( .*|)$/;
  const lineEnd = (i) => { const e = text.indexOf("\n", i); return e < 0 ? text.length : e; };
  const body = (i) => { const row = text.slice(i, lineEnd(i)); return row.endsWith("\r") ? row.slice(0, -1) : row; };
  const own = (row) => (row.startsWith(indent) ? row.slice(indent.length) : null);
  const first = lineEnd(cursor);
  let out = "", kept = "", upTo = first, count = n + 1, same = false;
  for (let i = first + 1, seen = 0; i <= text.length; i = lineEnd(i) + 1) {
    const row = body(i), rest = own(row), sm = rest === null ? null : sibling.exec(rest);
    if (sm) {
      if (!seen++ && Number(sm[1]) === n) { same = true; break; }
      kept += `\n${indent}${++count}${sm[2]}${sm[3]}${text[lineEnd(i) - 1] === "\r" ? "\r" : ""}`;
      out += kept; kept = ""; upTo = lineEnd(i);
    } else if (!row.trim() || (rest !== null && /^[ \t]/.test(rest))) kept += "\n" + text.slice(i, lineEnd(i));
    else break;
  }
  return done(`${same ? n : n + 1}${number[2]}`, upTo, text.slice(cursor, first) + out);
}

// ── what changed against HEAD (spec 0047) ─────────────────────────────────────────────
// The lines of the open file that differ from the last commit, as marks:
//
//   { kind: "added" | "changed" | "deleted", line, count, gone }
//
// `line` is 0-based in the **current** text, `count` how many lines it covers there, `gone`
// how many old lines it replaced. Marks come in text order and no two touch.
//
// `file-editor`'s `diff.compare` (MIT). It does not parse `git diff`: the baseline comes from
// `git show HEAD:<rel>` and the comparison happens here, so a dirty buffer reports the marks
// it will have once saved — the useful answer while typing, with no process per keystroke.

// A line ending of Windows is not part of its line, so a checkout that converts them is not
// "every line changed".
const diffSplit = (text) => text.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));

// Past this many single-line edits the search gives up and everything from the first
// difference to the last is one mark. The search costs the square of it, and 800 is where a
// 400 KB file stops being worth the precision.
const MOST_EDITS = 800;

// Myers' shortest edit script from `a` to `b`. For `b`: which items are new (`added[y]`) and
// how many of `a` are gone before each (`gone[y]`); null past `MOST_EDITS`.
function diffScript(a, b) {
  const n = a.length, m = b.length, cap = Math.min(n + m, MOST_EDITS), off = cap + 1;
  const v = new Int32Array(2 * cap + 3), trace = [];
  let found = -1;
  search: for (let d = 0; d <= cap; d++) {
    // What the round reads: the furthest x on each diagonal after d - 1 edits.
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { found = d; break search; }
    }
  }
  if (found < 0) return null;
  const added = new Uint8Array(m), gone = new Int32Array(m + 1);
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const was = trace[d], k = x - y, at = k + d + 1; // was[at]: diagonal k
    const from = k === -d || (k !== d && was[at - 1] < was[at + 1]) ? k + 1 : k - 1;
    const px = was[from + d + 1], py = px - from;
    while (x > px && y > py) { x--; y--; }
    if (x === px) added[--y] = 1; else { x--; gone[y]++; }
  }
  return { added, gone };
}

// The marks of `after` against `before`, and how many lines `after` has. The common prefix and
// suffix are trimmed first — the usual case is a few edited lines in a big file, which is what
// makes it cheap enough to run 200 ms after a keystroke.
function diffMarks(before, after) {
  const a = diffSplit(before), b = diffSplit(after), lines = b.length;
  let lo = 0, ea = a.length, eb = b.length;
  while (lo < ea && lo < eb && a[lo] === b[lo]) lo++;
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const n = ea - lo, m = eb - lo;
  if (!n && !m) return { marks: [], lines };
  const whole = [{ kind: !n ? "added" : !m ? "deleted" : "changed", line: lo, count: m, gone: n }];
  if (!n || !m) return { marks: whole, lines };
  // Every different line is a number, so two lines are compared as two numbers.
  const ids = new Map();
  const id = (line) => { let i = ids.get(line); if (i === undefined) ids.set(line, i = ids.size); return i; };
  const an = new Int32Array(n), bn = new Int32Array(m);
  for (let i = 0; i < n; i++) an[i] = id(a[lo + i]);
  for (let i = 0; i < m; i++) bn[i] = id(b[lo + i]);
  const s = diffScript(an, bn);
  if (!s) return { marks: whole, lines };
  const marks = [];
  for (let y = 0; y <= m; y++) {
    if (!s.gone[y] && !(y < m && s.added[y])) continue;
    // One mark: what is gone and what is new, as far as no line between them was kept.
    const start = y;
    let gone = s.gone[y];
    while (y < m && s.added[y]) { y++; gone += s.gone[y]; }
    const count = y - start;
    marks.push({ kind: !gone ? "added" : !count ? "deleted" : "changed", line: lo + start, count, gone });
  }
  return { marks, lines };
}

// The offset of a line's first character, clamped: line 0 is 0, a line past the end answers
// `text.length`, and CRLF answers after the `\n`. Shared by `markRange` and the jump overshoots
// (spec 0050), so "where a line starts" has one definition.
function markLineStart(text, line) {
  let at = 0;
  for (let i = 0; i < line; i++) {
    const br = text.indexOf("\n", at);
    if (br < 0) return text.length;
    at = br + 1;
  }
  return at;
}

// Where a mark's lines are, as `{start, end}` UTF-16 offsets — first line's start to last
// line's end, without the break. A `deleted` mark has no line of its own, so it answers a
// collapsed caret where it was removed, which is where a person would look for it.
function markRange(text, mark) {
  const start = markLineStart(text, mark.line);
  let end = start;
  for (let i = 0; i < mark.count; i++) {
    const br = text.indexOf("\n", end + (i ? 1 : 0));
    if (br < 0) { end = text.length; break; }
    end = br;
  }
  return { start, end };
}

// The mark to go to from `line` (0-based): the next one down (`by` 1) or up (`-1`), going
// round. null when there are none.
function nextMark(marks, line, by) {
  if (!marks.length) return null;
  if (by > 0) return marks.find((m) => m.line > line) ?? marks[0];
  for (let i = marks.length - 1; i >= 0; i--) if (marks[i].line < line) return marks[i];
  return marks[marks.length - 1];
}

// What a mark is, in words, for the tooltip: "Lines 12–15 changed".
function markSay(mark) {
  const lines = (n) => `${n} ${n === 1 ? "line" : "lines"}`;
  if (mark.kind === "deleted") return `${lines(mark.gone)} deleted here`;
  const where = mark.count === 1
    ? `Line ${mark.line + 1}`
    : `Lines ${mark.line + 1}–${mark.line + mark.count}`;
  return `${where} ${mark.kind}`;
}

// ── tabs ──────────────────────────────────────────────────────────────────────────────
// The four bulk closes, in menu order. The first is also what `Ctrl+W` does, which is why it
// is a name rather than a special case at the call site.
const TAB_ACTIONS = [
  // Reveal first: it is the one action that does not end in a close, so it belongs above the
  // destructive ones rather than between them (spec 0065).
  ["reveal", "Reveal in tree"],
  ["close", "Close"],
  ["toggle-pin", "Pin"],
  ["close-others", "Close Others"],
  ["close-right", "Close to the Right"],
  ["close-all", "Close All"],
];

// What a close acts on (spec 0042). `target` is the tab that was right-clicked, **not** the
// active one: "Close Others" on a background tab has to keep that tab.
//
// A pinned tab is skipped by every bulk close and kept by `close` — the whole point of
// pinning: an explicit close still works, a sweep does not take it by surprise.
function closeTargets(docs, target, action) {
  if (!target) return [];
  if (action === "close") return [target];
  if (action === "close-all") return docs.filter((d) => !d.pinned);
  if (action === "close-others") return docs.filter((d) => !d.pinned && d !== target);
  if (action === "close-right") {
    const at = docs.indexOf(target);
    return at < 0 ? [] : docs.slice(at + 1).filter((d) => !d.pinned);
  }
  return [];
}

// Pinned tabs first, each group in opening order. Sorting by `seq` rather than array position
// is what makes a second toggle put a tab back where it was. `true` sorts first, so pinned is
// `b - a`.
function pinOrder(docs) {
  return docs.slice().sort((a, b) =>
    (Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))) || ((a.seq ?? 0) - (b.seq ?? 0)));
}

// Where a dragged tab lands (spec 0048). `widths` is every tab's width in strip order, `from`
// the dragged one's index, `at` the pointer in content coordinates. The answer is the number
// of tabs whose **midpoint** is left of the pointer, not counting the dragged one — also the
// index to insert at, left or right alike.
//
// A press answers `from` with no threshold, because the pointer is inside the tab: that is why
// a click cannot reorder, and why no "did it move 3px" flag is needed.
//
// `lo`/`hi` are the slots the drag may land in: pinned tabs are first and a drag does not pin,
// so an unpinned tab stops at the boundary.
function tabSlot(widths, from, at, gap, lo, hi) {
  const n = widths.length;
  if (!n) return from;
  let x = 0, count = 0;
  for (let i = 0; i < n; i++) {
    // An unmeasured tab is `0` wide, which still answers a slot: refusing to move because a
    // measurement has not arrived yet would make the first drag of a session dead.
    if (i !== from && x + (widths[i] ?? 0) / 2 < at) count++;
    x += (widths[i] ?? 0) + gap;
  }
  return Math.max(lo, Math.min(hi, count));
}

  // The shortest label that tells two open files apart (spec 0042), from `file-editor`'s
  // `edit.tabLabels()`. Grouped by base name, because that is what a tab shows: two
  // `index.ts` in different folders both read "index.ts". A group of one keeps its bare name,
  // so nothing changes in the common case.
function tabLabels(docs) {
  const out = new Map(), groups = new Map();
  const nameOf = (rel) => rel.slice(rel.lastIndexOf("/") + 1);
  for (const d of docs) {
    const name = nameOf(d.rel);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(d);
  }
  for (const [name, group] of groups) {
    if (group.length < 2) { for (const d of group) out.set(d.id, name); continue; }
    // Count each *distinct* path once. The same file open twice is not two candidates for a
    // name — it is one name and a machine prefix, further down.
    const paths = [...new Set(group.map((d) => d.rel))];
    const seen = new Map();
    for (const path of paths) {
      const parts = path.split("/").filter(Boolean);
      parts.pop();
      let suffix = name;
      seen.set(suffix, (seen.get(suffix) ?? 0) + 1);
      while (parts.length) {
        suffix = parts.pop() + "/" + suffix;
        seen.set(suffix, (seen.get(suffix) ?? 0) + 1);
      }
    }
    for (const d of group) {
      const short = paths.length === 1 ? name : shortestUnique(d.rel, name, seen);
      // The same path on two machines is two documents and two different files, so the
      // machine is the only thing that tells them apart.
      const twice = group.filter((x) => x.rel === d.rel).length > 1;
      out.set(d.id, twice ? `${d.on ?? "this computer"}: ${short}` : short);
    }
  }
  return out;
}

// The first suffix of `rel`, walking outward, that no other path in the group shares.
// `seen` counts how many distinct paths end with each suffix.
function shortestUnique(rel, name, seen) {
  if (seen.get(name) === 1) return name;
  const parts = rel.split("/").filter(Boolean);
  parts.pop();
  let suffix = name;
  while (parts.length) {
    suffix = parts.pop() + "/" + suffix;
    if (seen.get(suffix) === 1) return suffix;
  }
  // Every suffix collides, which means the paths are the same file. The whole path is the
  // only honest answer left.
  return rel;
}

// What to do about a document whose file changed on disk (spec 0043). Pure, so it is testable
// without a panel: `null` nothing to do, `"reload"` the editor can take the new text,
// `"changed"` the person has to choose.
//
// The three skips are all "nothing to compare against": a commit's version was read from git;
// `base === null` is a truncated read or a remote folder, where saving is refused anyway; and
// a document being written right now is about to set `base` to what the read would find.
function noticeFor(doc, text) {
  if (!doc || doc.fileRev !== null) return null;
  if (doc.base === null) return null;
  if (doc.saving) return null;
    // The same text the panel already has — the usual case, since `save()` writes the file and
    // the watch reports it. Answering null is what keeps a save from raising a notice about
    // itself.
  if (text === null || text === doc.base) return null;
  return doc.dirty ? "changed" : "reload";
}

// The open documents a watch batch is about (spec 0043). `relTo` strips the `\\?\` prefix and
// folds Windows case for its own comparison but returns the spelling it was given (measured:
// `relTo("C:/proj", "C:/PROJ/A.TS")` answers `"A.TS"` while the document's `rel` is `"a.ts"`),
// so the match folds too, or a path differing only in case finds nothing.
//
// Two kinds are left out: a **commit's version** was read from git, which a working-tree write
// does not touch, and a document with **no `base`** has nothing to compare against (a save is
// refused anyway). An image is the exception to the second — it never went through the text
// read, and re-staging it is the whole point.
function docsInBatch(docs, root, paths) {
  // Windows paths are case-insensitive and POSIX ones are not. Read from the root, the same way
  // `relTo` decides, so the two agree about which file this is.
  const win = /^[a-zA-Z]:[\\/]/.test(root);
  const fold = (p) => (win ? p.toLowerCase() : p);
  const rels = new Set();
  for (const abs of paths) {
    const rel = relTo(root, abs);
    if (rel === null || rel === "" || rel === ".git" || rel.startsWith(".git/")) continue;
    rels.add(fold(rel));
  }
  if (!rels.size) return [];
  return docs.filter((d) => rels.has(fold(d.rel)) && d.fileRev === null && (Boolean(d.img) || d.base !== null));
}

const draftKey = (root, on, rel) => DRAFT + JSON.stringify([root, on ?? null, rel]);

// A commit message is about the folder, not a file, so it gets its own key shape (spec 0074).
// One per folder: `root` and `on` are what `reset` uses to decide the panel moved.
const msgKey = (root, on) => "ft.msg" + JSON.stringify([root, on ?? null]);

function msgRead(root, on) {
  if (!root) return "";
  try { return localStorage.getItem(msgKey(root, on)) ?? ""; } catch { return ""; }
}

function msgDrop(root, on) {
  try { localStorage.removeItem(msgKey(root, on)); } catch {}
}

function draftRead(root, on, rel) {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(root, on, rel)) ?? "null");
    return d && typeof d.text === "string" && typeof d.base === "string" ? d : null;
  } catch { return null; }
}

function draftWrite(root, on, rel, text, base) {
  if (text.length > DRAFT_MAX) return false;
  try {
    localStorage.setItem(draftKey(root, on, rel), JSON.stringify({ text, base, at: Date.now() }));
    return true;
  } catch { return false; }
}

function draftDrop(root, on, rel) {
  try { localStorage.removeItem(draftKey(root, on, rel)); } catch {}
}

// Every draft, newest first. `localStorage` has no prefix scan, so this walks the keys —
// a few dozen at most, by the cap.
function draftAll() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(DRAFT)) continue;
      try {
        const d = JSON.parse(localStorage.getItem(key) ?? "null");
        const [root, on, rel] = JSON.parse(key.slice(DRAFT.length));
        if (d && typeof d.text === "string") out.push({ key, root, on, rel, at: d.at ?? 0 });
      } catch {}
    }
  } catch {}
  return out.sort((a, b) => b.at - a.at);
}

// Keeps the newest `DRAFT_KEEP`. Runs right after a write, so the cap costs one key walk
// on a keystroke that already wrote, and never during a frame.
function draftPrune() {
  for (const d of draftAll().slice(DRAFT_KEEP)) { try { localStorage.removeItem(d.key); } catch {} }
}

// Deletes several paths at once, as **one** PowerShell process (spec 0036): start-up is
// 202–220 ms (`RECIPE.md`), so ten files was two seconds of launches before any work.
// Measured: two paths in one process 642 ms, against 2 × ~400 ms serial.
//
// `entries` is `{ abs, dir, link }`; the answer is a `Map` from `abs` to the failure message,
// so one locked file leaves the other nine deleted and says which one stayed. Paths come back
// as `OK<TAB>path` / `FAIL<TAB>path<TAB>message` rather than an exit code, which is one number
// for the whole batch.
async function removePaths(entries, on) {
  const failed = new Map();
  // Where each entry went, by absolute path. Only Windows has a bin to point at; the other
  // branches leave this empty and an undo then refuses instead of guessing (spec 0055 item 3).
  const binned = new Map();
  if (!entries.length) return { failed, binned };
  if (!windows(on)) {
    // POSIX and remote folders: one `rm` per path, for the same per-path reporting. The
    // measured problem is Windows; this keeps the code one shape rather than two.
    for (const e of entries) {
      try { await removePath(e.abs, on, e.dir, e.link); }
      catch (err) { failed.set(e.abs, String(err?.message ?? err)); }
    }
    return { failed, binned };
  }
    // `DeleteDirectory` and `DeleteFile` are different calls, so each entry carries `d` or `f`;
    // a symlink is unlinked, never followed. The bin path is answered per entry because an undo
    // needs it and `DeleteFile` does not return one — it has to be looked up afterwards, so the
    // entry is found by (folder, name) **before and after**, and the one path that is new is
    // the one this call made. Comparing the lists, rather than taking the newest match, is what
    // makes a second `a.txt` land on the right entry.
  const spec = entries.map((e) => `@{p=${psQuote(e.abs)};d=${e.dir && !e.link ? "$true" : "$false"}}`).join(",");
  const script = `& { [Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Continue'; Add-Type -AssemblyName Microsoft.VisualBasic; ` +
    `$shell = New-Object -ComObject Shell.Application; $bin = $shell.NameSpace(10); ` +
    `function Binned($dir, $name) { $o = @(); foreach ($it in $bin.Items()) { if ($bin.GetDetailsOf($it,1) -eq $dir -and $it.Name -eq $name) { $o += $it.Path } }; return $o }; ` +
    `$spec=@(${spec}); foreach ($s in $spec) { try { ` +
    `$parent = Split-Path -Parent $s.p; $leaf = Split-Path -Leaf $s.p; $before = Binned $parent $leaf; ` +
    `if ($s.d) { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($s.p,'OnlyErrorDialogs','SendToRecycleBin') } ` +
    `else { [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($s.p,'OnlyErrorDialogs','SendToRecycleBin') }; ` +
    `$new = @(Binned $parent $leaf | Where-Object { $before -notcontains $_ }); ` +
    `$where = if ($new.Count -eq 1) { $new[0] } else { '' }; ` +
    `Write-Output ('OK' + [char]9 + $s.p + [char]9 + $where) } ` +
    `catch { Write-Output ('FAIL' + [char]9 + $s.p + [char]9 + $_.Exception.Message) } } }`;
  const r = await exec("powershell", ["-NoProfile", "-Command", script]);
  // Every path the script did not report OK counts as failed, so a script that died before
  // reaching an entry cannot look like success.
  const ok = new Set();
  for (const line of String(r.stdout ?? "").split("\n")) {
    const at = line.indexOf("\t");
    if (at < 0) continue;
    const tag = line.slice(0, at), rest = line.slice(at + 1);
    if (tag === "OK") {
      const tab = rest.indexOf("\t");
      const p = (tab < 0 ? rest : rest.slice(0, tab)).trim();
      ok.add(p);
      const where = tab < 0 ? "" : rest.slice(tab + 1).trim();
      if (where) binned.set(p, where);
    } else if (tag === "FAIL") {
      const tab = rest.indexOf("\t");
      const p = tab < 0 ? rest : rest.slice(0, tab);
      failed.set(p.trim(), (tab < 0 ? "" : rest.slice(tab + 1)).trim() || "Cannot delete this");
    }
  }
  for (const e of entries) {
    if (ok.has(e.abs)) { failed.delete(e.abs); continue; }
    if (!failed.has(e.abs)) failed.set(e.abs, r.code !== 0 ? (r.stderr.trim() || "Cannot delete this") : "Cannot delete this");
  }
  return { failed, binned };
}

// Deletes a file or a folder, recoverable by default: Windows uses the Recycle Bin and macOS
// the Trash, so a mis-aimed Delete is not the end of the file. Only Linux falls back to a
// plain unlink, since a trash CLI is not something to depend on.
//
// A symlink is unlinked, never followed — removing a link must not take the folder it points
// at with it. `dir` comes from the tree, which has the entry already.
async function removePath(abs, on, dir, link) {
  if (windows(on)) {
        // `DeleteFile` / `DeleteDirectory` with `SendToRecycleBin`. A param block takes the path as
        // a literal string (no globbing), and `-ErrorAction Stop` makes a failure set the exit
        // code — a .NET call alone would report success.
    const call = dir && !link ? "DeleteDirectory" : "DeleteFile";
    const r = await exec("powershell", ["-NoProfile", "-Command",
      `& { param($p) $ErrorActionPreference='Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${call}($p,'OnlyErrorDialogs','SendToRecycleBin') } ${psQuote(abs)}`]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot delete this");
    return;
  }
  if (on) {
    // A folder on another machine: no trash to rely on, so it is gone for good.
    const r = await exec("rm", ["-rf", "--", abs], { on });
    if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot delete this");
    return;
  }
  if (window()?.platform === "macos") {
    // `open -a Trash` is not a thing; osascript is the documented way to move to Trash.
    const r = await exec("osascript", ["-e", `tell application "Finder" to delete POSIX file ${JSON.stringify(abs)}`]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot move this to the Trash");
    return;
  }
  const r = await exec("rm", [dir && !link ? "-rf" : "-f", "--", abs]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot delete this");
}

// Puts an entry back from the Recycle Bin: `bin` is its path inside the bin, `abs` where it
// came from. Two measured traps (spec 0055 item 3):
//
//  - The verb's **name is localised** (`还原(&E)` on a Chinese Windows), so it is reached by
//    index 0, never by name — `InvokeVerb("ESTORE")` silently does nothing.
//  - Restoring onto a taken name **fails silently**: the file stays in the bin, nothing
//    reports an error. So the conflict is checked here and refused with a reason.
//
// The answer is the failure message, or null when the entry came back.
async function restoreBinned(bin, abs, on) {
  if (!windows(on)) return "Only the Recycle Bin can take this back";
  const r = await exec("powershell", ["-NoProfile", "-Command",
    `& { param($want,$target) [Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; ` +
    `if (Test-Path -LiteralPath $target) { Write-Output 'TAKEN'; exit 0 }; ` +
    `$shell = New-Object -ComObject Shell.Application; $ns = $shell.NameSpace(10); ` +
    `foreach ($it in $ns.Items()) { if ($it.Path -eq $want) { $it.Verbs().Item(0).DoIt(); Write-Output 'DONE'; exit 0 } }; ` +
    `Write-Output 'GONE' } ${psQuote(bin)} ${psQuote(abs)}`]);
  const out = String(r.stdout ?? "").trim();
  if (r.code !== 0) return r.stderr.trim() || "Cannot put this back";
  if (out === "TAKEN") return "a file of that name is there again";
  if (out === "GONE") return "it is no longer in the Recycle Bin";
  if (out !== "DONE") return "Cannot put this back";
  return null;
}

// `cmd` reads a forward slash as a switch, so `C:/a/b` parses as `C:` plus switches and the
// move fails with "the system cannot find the path". Every path given to `cmd` goes through
// this; `exec`'s array form then quotes spaces and CJK correctly.
const winPath = (p) => String(p).replace(/\//g, "\\");

// Moves or copies one path with `cmd`: the verbs cost 15–22 ms against PowerShell's 202–220 ms
// just to start. Arguments go to `exec` as an array, never one quoted `/c` string — hand
// quoting is what broke `a b.txt` and `中文 名.txt`.
async function movePath(from, to, on) {
  if (windows(on)) {
    const r = await exec("cmd", ["/c", "move", "/y", winPath(from), winPath(to)], { cwd: home() });
    if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || "Cannot move this");
    return;
  }
  const r = await exec("mv", ["-f", "--", from, to], { on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot move this");
}

async function copyPath(from, to, on, dir) {
  if (windows(on)) {
    // `copy` refuses a directory; `xcopy /e /i /q` copies a tree quietly and creates the
    // destination. Both take the array form for the same reason as `movePath`.
    const argv = dir
      ? ["/c", "xcopy", "/e", "/i", "/q", "/y", winPath(from), winPath(to)]
      : ["/c", "copy", "/y", winPath(from), winPath(to)];
    const r = await exec("cmd", argv, { cwd: home() });
    if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || "Cannot copy this");
    return;
  }
  const argv = dir ? ["-R", "--", from, to] : ["-f", "--", from, to];
  const r = await exec("cp", argv, { on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot copy this");
}

// The system clipboard as a file list. The runtime's `write_to_clipboard` is text only
// (measured: no CF_HDROP), so the file form goes through PowerShell. `effect` 2 is a cut, 1 a
// copy — the Preferred DropEffect Explorer reads on Paste. One process per copy, ~300 ms,
// paid on the gesture rather than per file.
//
// Our text goes on the text clipboard too, so pasting into an editor gives the paths. The two
// formats are different clipboard entries and do not conflict.
function psList(paths) {
  return paths.map((p) => psQuote(winPath(p))).join(",");
}

async function writeFileClipboard(paths, cut) {
  const r = await exec("powershell", ["-NoProfile", "-Command",
    `& { param($ps,$eff) Add-Type -AssemblyName System.Windows.Forms;` +
    `$d = New-Object System.Windows.Forms.DataObject;` +
    `$c = New-Object System.Collections.Specialized.StringCollection;` +
    `foreach ($p in $ps) { [void]$c.Add($p) };` +
    `$d.SetFileDropList($c);` +
    `$ms = New-Object System.IO.MemoryStream;` +
    `$bw = New-Object System.IO.BinaryWriter($ms); $bw.Write([int]$eff); $bw.Flush();` +
    `$d.SetData('Preferred DropEffect', $ms);` +
    `[System.Windows.Forms.Clipboard]::SetDataObject($d, $true) } ` +
    `@(${psList(paths)}) ${cut ? 2 : 1}`]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot use the clipboard");
}

// What is on the clipboard, and whether it is a cut. Empty when it holds no file list —
// text from somewhere else, or a picture, is not ours to paste as files.
async function readFileClipboard() {
  const r = await exec("powershell", ["-NoProfile", "-Command",
    `& { Add-Type -AssemblyName System.Windows.Forms;` +
    `$d = [System.Windows.Forms.Clipboard]::GetDataObject();` +
    `if ($d -eq $null) { exit 0 };` +
    `$f = $d.GetData('FileDrop'); if ($f -eq $null) { exit 0 };` +
    `foreach ($p in $f) { [Console]::Out.WriteLine($p) };` +
    `$ms = $d.GetData('Preferred DropEffect');` +
    `if ($ms -ne $null) { [Console]::Out.WriteLine('EFFECT:' + (New-Object System.IO.BinaryReader($ms)).ReadInt32()) } }`]);
  if (r.code !== 0) return { paths: [], cut: false };
  const lines = r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  let cut = false;
  const paths = [];
  for (const line of lines) {
    if (line.startsWith("EFFECT:")) cut = line.slice(7) === "2";
    else paths.push(line);
  }
  return { paths, cut };
}

// A name that is free in `dir`, given a listing of it. `a.txt` becomes `a (2).txt` and
// then `a (3).txt`; a folder has no extension to keep apart, so it is `a (2)`.
function freeName(name, taken, dir, foldCase = false) {
  const key = (value) => foldCase ? value.toLowerCase() : value;
  const has = (n) => taken.has(key(dir ? `${dir}/${n}` : n));
  if (!has(name)) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 2; i < 1000; i++) {
    const candidate = `${stem} (${i})${ext}`;
    if (!has(candidate)) return candidate;
  }
  return `${stem} (${Date.now()})${ext}`;
}

// The name a **duplicate** gets (spec 0062): `a copy.txt`, then `a copy 2.txt`. Upstream's
// rule, and better than `freeName` here — a paste says "another file of this name"
// (`a (2).txt`), a duplicate says "this file, again".
//
// `copy` is stripped and re-counted so names do not grow: `a copy.txt` duplicates to `a copy
// 2.txt`. `dot > 0` keeps a leading dot from being an extension separator (`.gitignore`
// becomes `.gitignore copy`), and a folder passes `dir` so a dotted name stays whole.
function copyName(name, dir) {
  const dot = dir ? -1 : name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  const again = /^(.+) copy(?: (\d+))?$/.exec(stem);
  return again ? { stem: again[1], ext, n: Number(again[2] ?? 1) + 1 } : { stem, ext, n: 1 };
}

// The first free name in that series, walked upward against the **real** listing: without the
// walk, three duplicates are three attempts at `a copy.txt` and only the last wins. `taken`
// holds plain names so the caller decides how a folder keys them; `foldCase` for Windows.
function duplicateName(name, dir, taken, foldCase = false) {
  const { stem, ext, n } = copyName(name, dir);
  const has = (candidate) => taken.has(foldCase ? candidate.toLowerCase() : candidate);
  for (let i = n; i < 1000; i++) {
    const candidate = i === 1 ? `${stem} copy${ext}` : `${stem} copy ${i}${ext}`;
    if (!has(candidate)) return candidate;
  }
  return `${stem} copy ${Date.now()}${ext}`;
}

// A batch of copies or moves, as **one** process (spec 0039). Measured on 24 × 2 KB files:
// one process per file 1291 ms, four at once 1306 ms, one process for the batch 531 ms.
// Concurrency bought nothing — the processes only queued for the same CPU.
//
// `entries` is `{ abs, dest, dir }`; the answer is a `Map` from `abs` to the failure message,
// so one locked file leaves the other nine copied and says which one stayed.
//
// Two `Test-Path` checks run in the script, because both are races JS cannot win from here:
// on the source (`Copy-Item` treats a missing path as a wildcard and reports success —
// measured), and on the destination (`Copy-Item` into an existing folder **merges** it, so a
// taken name would silently mix two folders; `freeName` already picks one, this guards the
// gap between the listing and the copy).
async function copyPaths(entries, on) {
  const failed = new Map();
  if (!entries.length) return failed;
  // A folder on another machine, or a POSIX host: one `cp` / `mv` per path. The measured
  // problem is Windows, and the shell there has no equivalent of a batched `Copy-Item`.
  if (!windows(on)) {
    for (const e of entries) {
      try {
        const argv = e.dir ? ["-R", "--", e.abs, e.dest] : ["--", e.abs, e.dest];
        const r = await exec("cp", argv, { on });
        if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot copy this");
      } catch (err) { failed.set(e.abs, String(err?.message ?? err)); }
    }
    return failed;
  }
  const spec = entries.map((e) => `@{s=${psQuote(e.abs)};d=${psQuote(e.dest)}}`).join(",");
  const script = `& { [Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; $spec=@(${spec}); foreach ($e in $spec) { try { ` +
    `if (-not (Test-Path -LiteralPath $e.s)) { throw 'no such path' }; ` +
    `if (Test-Path -LiteralPath $e.d) { throw 'destination exists' }; ` +
    `Copy-Item -LiteralPath $e.s -Destination $e.d -Recurse -Force; ` +
    `Write-Output ('OK' + [char]9 + $e.s) } ` +
    `catch { Write-Output ('FAIL' + [char]9 + $e.s + [char]9 + $_.Exception.Message) } } }`;
  const r = await exec("powershell", ["-NoProfile", "-Command", script]);
  // Every path the script did not report OK counts as failed, so a script that died before
  // reaching an entry cannot look like success.
  const ok = new Set();
  for (const line of String(r.stdout ?? "").split("\n")) {
    const at = line.indexOf("\t");
    if (at < 0) continue;
    const tag = line.slice(0, at), rest = line.slice(at + 1);
    if (tag === "OK") ok.add(rest.trim());
    else if (tag === "FAIL") {
      const tab = rest.indexOf("\t");
      const p = tab < 0 ? rest : rest.slice(0, tab);
      failed.set(p.trim(), (tab < 0 ? "" : rest.slice(tab + 1)).trim() || "Cannot copy this");
    }
  }
  for (const e of entries) {
    if (ok.has(e.abs)) { failed.delete(e.abs); continue; }
    if (!failed.has(e.abs)) failed.set(e.abs, r.stderr.trim() || "Cannot copy this");
  }
  return failed;
}

// A cut, as one process: copy every entry, then remove the sources that arrived. Removing only
// after the copy reports OK is what keeps a failed move from losing the file — `cmd move` is a
// rename and fails across volumes, and `robocopy /MOVE` left a folder's source in place while
// reporting success (measured).
async function movePaths(entries, on) {
  const failed = new Map();
  if (!entries.length) return failed;
  if (!windows(on)) {
    for (const e of entries) {
      try {
        const r = await exec("mv", ["-f", "--", e.abs, e.dest], { on });
        if (r.code !== 0) throw new Error(r.stderr.trim() || "Cannot move this");
      } catch (err) { failed.set(e.abs, String(err?.message ?? err)); }
    }
    return failed;
  }
  const spec = entries.map((e) => `@{s=${psQuote(e.abs)};d=${psQuote(e.dest)}}`).join(",");
  const script = `& { [Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'; $spec=@(${spec}); foreach ($e in $spec) { try { ` +
    `if (-not (Test-Path -LiteralPath $e.s)) { throw 'no such path' }; ` +
    `if (Test-Path -LiteralPath $e.d) { throw 'destination exists' }; ` +
    `Copy-Item -LiteralPath $e.s -Destination $e.d -Recurse -Force; ` +
    `Remove-Item -LiteralPath $e.s -Recurse -Force; ` +
    `Write-Output ('OK' + [char]9 + $e.s) } ` +
    `catch { Write-Output ('FAIL' + [char]9 + $e.s + [char]9 + $_.Exception.Message) } } }`;
  const r = await exec("powershell", ["-NoProfile", "-Command", script]);
  const ok = new Set();
  for (const line of String(r.stdout ?? "").split("\n")) {
    const at = line.indexOf("\t");
    if (at < 0) continue;
    const tag = line.slice(0, at), rest = line.slice(at + 1);
    if (tag === "OK") ok.add(rest.trim());
    else if (tag === "FAIL") {
      const tab = rest.indexOf("\t");
      const p = tab < 0 ? rest : rest.slice(0, tab);
      failed.set(p.trim(), (tab < 0 ? "" : rest.slice(tab + 1)).trim() || "Cannot move this");
    }
  }
  for (const e of entries) {
    if (ok.has(e.abs)) { failed.delete(e.abs); continue; }
    if (!failed.has(e.abs)) failed.set(e.abs, r.stderr.trim() || "Cannot move this");
  }
  return failed;
}

// Reserves a free name per clipboard item, in order, before the copy: a name cannot be handed
// out twice, so two `a.txt` from different folders land as `a.txt` and `a (2).txt`, and the
// second is not planned before the first claims its name.
function planPaste(paths, root, into, cut, taken, foldCase = false) {
  const jobs = [];
  for (const abs of paths) {
    const src = relTo(root, abs);
    if (src === null || (cut && dirOf(src) === into)) continue;
    const name = freeName(baseOf(src), taken, "", foldCase);
    taken.add(foldCase ? name.toLowerCase() : name);
    const rel = into ? `${into}/${name}` : name;
    jobs.push({ abs, src, rel, dest: join(root, rel) });
  }
  return jobs;
}

// Drops paths whose parent is in the batch too: moving `dir` and `dir/file` would leave the
// second's source gone with the first. The old code ran one at a time and reported it as an
// error.
function topMost(jobs) {
  return jobs.filter((job) => !jobs.some((other) => other !== job &&
    job.src.startsWith(other.src + "/")));
}


async function listDir(path, on) {
    // The fast path: names and "is a directory" in a millisecond or two. `size` is null for the
    // size pass, and `link` false because `Dirent` does not report reparse points — a symlink
    // shows its `↪` once that pass runs.
    //
    // `repo` marks a folder holding a `.git`, which spec 0059 needs before it asks git anything.
    // The name is already in the listing being walked, so the flag is free here — and it saves a
    // `git rev-parse` per candidate later, which is why it is recorded rather than guessed.
  try {
    const dirents = await readdir(path, { withFileTypes: true });
    const list = [], repos = new Set();
    for (const d of dirents) {
      if (d.name === ".git") { repos.add(path); continue; }
      if (list.length >= PER_FOLDER) return { entries: sortEntries(list), more: true, repo: repos.has(path) };
      list.push({ name: d.name, dir: d.isDirectory(), link: false, size: null });
    }
    const repo = repos.has(path);
    if (repo) for (const e of list) if (e.dir) e.maybeRepo = true;
    return { entries: sortEntries(list), more: false, repo };
  } catch { /* fall through to the process paths below */ }
  if (windows(on)) {
        // `.git` is listed rather than filtered, so the folder's own repository state comes from
        // the same call; it is dropped from `entries` below. A child's `gitMarker` is its own
        // `.git` — spec 0059's candidate list, with no extra process.
    const r = await exec("powershell", ["-NoProfile", "-Command", `& { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Select-Object -First ${PER_FOLDER + 2} | ForEach-Object { $rp = [bool]($_.Attributes -band [IO.FileAttributes]::ReparsePoint); @{ name=$_.Name; dir=($_.PSIsContainer -and -not $rp); link=$rp; size=$(if ($_.PSIsContainer) {0} else {$_.Length}) } }) | ConvertTo-Json -Compress } ${psQuote(path)}`]);
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const raw = JSON.parse(r.stdout || "[]"), all = Array.isArray(raw) ? raw : [raw];
    const repo = all.some((e) => e.name === ".git");
    const list = all.filter((e) => e.name !== ".git").slice(0, PER_FOLDER);
    if (repo) for (const e of list) if (e.dir) e.maybeRepo = true;
    return { entries: sortEntries(list), more: all.filter((e) => e.name !== ".git").length > PER_FOLDER, repo };
  }
    // One stat call for the folder: GNU's `-c`, else BSD's `-f`. "/" cannot be in a name, so it
    // splits. `.git` is kept for the same reason as the Windows branch — it is the folder's own
    // repository marker — and dropped from `entries` after being read.
  const script = `cd "$1" 2>/dev/null || exit 3; set --; for p in * .[!.]* ..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; set -- "$@" "$p"; [ $# -gt ${PER_FOLDER + 2} ] && break; done; [ $# -eq 0 ] && exit 0; if stat -c %s . >/dev/null 2>&1; then stat -c '%F/%s/%n' -- "$@"; else stat -f '%HT/%z/%N' -- "$@"; fi; exit 0`;
  const r = await exec("sh", ["-c", script, NAME, path], { on });
  if (r.code === 3) throw new Error("Cannot open this folder");
  const all = [];
  for (const line of r.stdout.split("\n")) {
    const m = /^([^/]*)\/(\d+)\/(.+)$/.exec(line);
    if (!m) continue;
    const kind = m[1].toLowerCase();
    all.push({ name: m[3], dir: kind === "directory", link: kind.includes("link"), size: Number(m[2]) });
  }
  const repo = all.some((e) => e.name === ".git");
  const list = all.filter((e) => e.name !== ".git").slice(0, PER_FOLDER);
  if (repo) for (const e of list) if (e.dir) e.maybeRepo = true;
  return { entries: sortEntries(list), more: all.filter((e) => e.name !== ".git").length > PER_FOLDER, repo };
}
const sortEntries = (list) => list.sort((a, b) => Number(b.dir) - Number(a.dir) || collator.compare(a.name, b.name));

// The project's file list, for search (spec 0029), native first (spec 0070).
//
// `readdir` answers in ~1 ms on a project root and the whole walk in 0.8 ms; the PowerShell
// branch below costs 531 ms on the same tree, paid on the **first keystroke** of every query
// and again whenever `this.index` is dropped — the difference between "type and wait half a
// second" and "type and see".
//
// The two process branches are kept: `readdir` is gated by the host's `capabilities.fs.read`
// (measured: read is granted, `mkdir` is not), and a remote folder has no local filesystem at
// all. If the native walk answers null, the behaviour is exactly what it was before.
async function walkNative(root, prune, depth) {
  // An explicit stack, not recursion, so a deep tree cannot blow the stack. Same ceilings as
  // the process branches (40,000 paths, the depth limit) and pruning **by name at any depth**
  // — `node_modules` three levels down is still `node_modules`.
  const dirs = new Set(), all = [], skip = new Set(prune);
  const stack = [["", 0]];
  try {
    while (stack.length) {
      const [rel, d] = stack.pop();
      const list = await readdir(join(root, rel), { withFileTypes: true });
      for (const e of list) {
        if (skip.has(e.name)) continue;
        if (all.length >= 40000) return { dirs, all };
        const path = rel ? `${rel}/${e.name}` : e.name;
        all.push(path);
        if (e.isDirectory() && d < depth) { dirs.add(path); stack.push([path, d + 1]); }
      }
    }
    return { dirs, all };
  } catch { return null; }
}

async function buildIndex(root, on) {
  const atHome = root === home() || root === "/";
  const depth = atHome ? 5 : 12;
  const native = await walkNative(root, atHome ? [...PRUNE, ...HOME_PRUNE] : PRUNE, depth);
  if (native) return native;
  if (windows(on)) {
    const r = await exec("powershell", ["-NoProfile", "-Command", `& { param($p) $b = (Resolve-Path -LiteralPath $p).Path.TrimEnd('\\'); Get-ChildItem -LiteralPath $b -Recurse -Force -Depth ${depth} -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch '[\\\\/](\\.git|node_modules|target|\\.venv|__pycache__|dist|\\.next)([\\\\/]|$)' } | Select-Object -First 40000 | ForEach-Object { $(if ($_.PSIsContainer) {'d'} else {'f'}) + ($_.FullName.Substring($b.Length + 1) -replace '\\\\', '/') } } ${psQuote(root)}`]);
    const dirs = new Set(), all = [];
    for (const line of r.stdout.split(/\r?\n/)) if (line.length > 1) { const rel = line.slice(1); all.push(rel); if (line[0] === "d") dirs.add(rel); }
    return { dirs, all };
  }
  const names = [...PRUNE, ...(atHome ? HOME_PRUNE : [])].map((n) => `-name '${n}'`).join(" -o ");
  const script = `cd "$1" || exit 3; find . -maxdepth ${depth} \\( ${names} \\) -prune -o -type d -print 2>/dev/null | head -n 20000; echo //; find . -maxdepth ${depth} \\( ${names} \\) -prune -o ! -type d -print 2>/dev/null | head -n 40000`;
  const r = await exec("sh", ["-c", script, NAME, root], { on });
  const dirs = new Set(), all = [];
  let inDirs = true;
  for (const line of r.stdout.split("\n")) {
    if (line === "//") { inDirs = false; continue; }
    if (!line.startsWith("./")) continue;
    const rel = line.slice(2);
    all.push(rel);
    if (inDirs) dirs.add(rel);
  }
  return { dirs, all };
}

// Sizes for several folders in one process (spec 0070). PowerShell start is ~270 ms of the
// ~655 ms a single folder used to cost, so batching is the whole win; the `Get-ChildItem` calls
// inside are the same listings as before.
//
// The output is one line per file, `dir\tname\tsize\tlink`, because a tab cannot appear in a
// file name on any platform this runs on and `ConvertTo-Json` of a nested map would need a
// second parse pass. `link` is the reparse-point flag, which `readdir` cannot report.
async function readSizes(root, dirs, on) {
  const out = new Map();
  if (!dirs.length) return out;
  if (windows(on)) {
    const body = dirs.map((dir) => `& { param($p) Get-ChildItem -LiteralPath $p -File -Force -ErrorAction SilentlyContinue | ForEach-Object { "{0}\`t{1}\`t{2}\`t{3}" -f ${psQuote(dir)}, $_.Name, $_.Length, ([bool]($_.Attributes -band [IO.FileAttributes]::ReparsePoint)) } } ${psQuote(join(root, dir))}`).join("; ");
    const r = await exec("powershell", ["-NoProfile", "-Command", body]);
    for (const line of r.stdout.split(/\r?\n/)) {
      const parts = line.split("\t");
      if (parts.length < 3) continue;
      const [dir, name, size, link] = parts;
      if (!out.has(dir)) out.set(dir, new Map());
      out.get(dir).set(name, { size: Number(size) || 0, link: link === "True" });
    }
    return out;
  }
  // POSIX: one `stat` per folder is still one process total, and `%s/%n` splits on the first
  // slash because a name cannot contain one.
  const script = `for d in "$@"; do echo "@@$d"; cd "$d" 2>/dev/null || continue; stat -c '%s/%n' -- * 2>/dev/null; done`;
  const r = await exec("sh", ["-c", script, NAME, ...dirs.map((dir) => join(root, dir))], { on });
  let cur = null;
  for (const line of r.stdout.split("\n")) {
    if (line.startsWith("@@")) { cur = line.slice(2); out.set(cur, out.get(cur) ?? new Map()); continue; }
    const at = line.indexOf("/");
    if (cur && at > 0) out.get(cur).set(line.slice(at + 1), { size: Number(line.slice(0, at)) || 0, link: false });
  }
  return out;
}

// ── git ────────────────────────────────────────────────────────────────────────────────
const emptyGit = () => ({ top: "", prefix: "", head: "", branch: null, status: new Map(), files: new Map(), ignored: new Set(), untracked: new Set(), diff: new Map(), counts: new Map(), xy: new Map() });

function parseBranch(record) {
  const body = record.replace(/^## /, "");
  if (body.startsWith("HEAD (no branch)")) return { head: "detached", upstream: "", ahead: 0, behind: 0 };
  return {
    head: body.match(/^(?:No commits yet on |Initial commit on )?(.+?)(?:\.\.\.|\s|$)/)?.[1] ?? body,
    upstream: body.match(/\.\.\.(\S+)/)?.[1] ?? "",
    ahead: Number(body.match(/ahead (\d+)/)?.[1] ?? 0),
    behind: Number(body.match(/behind (\d+)/)?.[1] ?? 0),
  };
}

function parseStatus(stdout, git) {
  const map = (p) => (p.startsWith(git.prefix) ? p.slice(git.prefix.length).replace(/\/$/, "") : null);
  const up = (rel, fn) => { for (const d of [...ancestors(rel), ""]) fn(d); };
  for (const rec of stdout.split("\0")) {
    if (rec.startsWith("## ")) { git.branch = parseBranch(rec); continue; }
    if (rec.length < 4) continue;
    const xy = rec.slice(0, 2), raw = rec.slice(3), rel = map(raw);
    if (!rel) continue;
    if (xy === "!!") { if (git.ignored.size < 5000) git.ignored.add(rel); continue; }
    const change = xy === "??" || (xy.includes("A") && !xy.includes("D")) ? 0 : xy.includes("D") && !xy.includes("U") ? 2 : 1;
    if (xy === "??" && raw.endsWith("/")) git.untracked.add(rel);
    else git.files.set(rel, change);
        // No per-folder tally (spec 0067): a folder row no longer draws `?:n M:n`, so counting the
        // subtree on every status read is work nobody reads. The row's letter and the branch
        // summary's totals still come from `status`/`xy`/`diff` below.
    const letter = xy === "??" ? "?" : /U/.test(xy) || xy === "AA" || xy === "DD" ? "U" : ["D", "M", "R", "C", "A", "T"].find((c) => xy.includes(c)) ?? "";
    if (!letter) continue;
    git.xy.set(rel, xy);
    git.status.set(rel, stronger(git.status.get(rel), letter));
    up(rel, (d) => git.status.set(d, stronger(git.status.get(d), letter)));
  }
}

function parseNumstat(stdout, git) {
  for (const rec of stdout.split("\0")) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/s.exec(rec);
    if (!m || !m[3].startsWith(git.prefix)) continue;
    const rel = m[3].slice(git.prefix.length), add = Number(m[1]) || 0, del = Number(m[2]) || 0;
    for (const d of [rel, ...ancestors(rel), ""]) { const v = git.diff.get(d) ?? [0, 0]; git.diff.set(d, [v[0] + add, v[1] + del]); }
  }
}

// ── the writes, as arguments ─────────────────────────────────────────────────────────
// Built here, away from the calls, because the arguments are where the three bugs of spec 0074
// lived: a command git refuses before the first commit, a path read as a pattern, and a
// discard that threw the text away. A pure function is testable without a repository.

// `stash pop` accepts `stash@{n}` and **not** a sha ("'<sha>' is not a stash reference",
// measured), and `n` shifts whenever a newer stash is pushed. So the undo slot keeps the sha
// and this resolves it at use time. Answers null when the stash is gone — dropped by hand, or
// in another checkout — which the caller reports rather than pretending.
function stashRef(sha, list) {
  for (const line of String(list ?? "").split("\n")) {
    const at = line.indexOf(" ");
    if (at < 0) continue;
    if (line.slice(0, at) !== sha) continue;
    const ref = line.slice(at + 1).trim();
    return ref.startsWith("stash@{") ? ref : null;
  }
  return null;
}

// One stash holds every discarded path, so a multi-file discard is one entry to take back and
// one message to explain it.
//
// `--include-untracked` is not optional: without it a file git has never seen is refused with
// "pathspec '…' did not match any file(s) known to git" (measured). It is also what makes the
// stash able to restore the file at all.
//
// No `--keep-index`: that leaves the staged half in the worktree, and the stash it makes
// cannot be applied again over that half without a conflict.
function stashArgs(paths, label) {
  return ["stash", "push", "--include-untracked", "-m", `Discarded: ${label}`, "--", ...paths];
}

// Git's own words, minus the tutorial (spec 0075).
//
// `hint:` lines are for a person at a terminal working through a problem; in a one-line error
// strip they are noise. Measured on `git commit` with an unresolved conflict: four lines, two
// of them `hint:`, and the conclusion is the `fatal:` line at the bottom. So: drop the hints,
// prefer a line that starts with `fatal:` or `error:` (git's own verdict), and fall back to
// whatever is left rather than answering "" for a message someone can read.
function gitWords(stderr, stdout, fallback = "git refused") {
  const all = String(stderr || "").split(/\r?\n/).concat(String(stdout || "").split(/\r?\n/))
    .map((l) => l.trim()).filter((l) => l && !l.startsWith("hint: "));
  if (!all.length) return fallback;
  // `fatal:` before `error:`, because git uses `error:` for a detail and `fatal:` for why it
  // stopped. On the conflict commit it prints "error: … unmerged files" and then
  // "fatal: Exiting because of an unresolved conflict" — the second is the sentence someone
  // needs. Measured on git 2.55.0.windows.2.
  const verdict = all.find((l) => /^fatal:/.test(l)) ?? all.find((l) => /^error:/.test(l));
  // The prefix is git's, not the sentence's: "fatal: not a git repository" reads fine, and
  // stripping it would make every message look like the panel's own words.
  return verdict ?? all[0];
}

// ── the network (spec 0078) ───────────────────────────────────────────────────────────
// Fetch, pull and push are the only things this panel runs that can take seconds and can wait
// on something outside the machine. Two facts from the measurements shape every line below:
//
// 1. **`-c credential.interactive=false` is what stops the hang.** A repository whose helper is
//    Git Credential Manager (the Windows default) and a remote answering 401 makes `git fetch`
//    open a GUI login window and wait — 20 seconds was not enough (measured). `GIT_TERMINAL_PROMPT=0`,
//    the variable every integration sets, does not touch it: GCM is a GUI program and never reads
//    that variable. The config option makes git refuse instead, in about a second, exit 128,
//    `fatal: Cannot prompt because user interactivity has been disabled`.
// 2. **Success is written to stderr.** `git push` says `Everything up-to-date` and
//    `a1b2c3..d4e5f6 master -> master` on stderr, and `git fetch` prints nothing at all when
//    there is no remote and still exits 0. So the exit code is the only success test.
const NET = ["-c", "credential.interactive=false"];

// How long a network command may take before the panel gives up. The host's default is 30 s and
// its ceiling 10 min; 20 s is longer than any of these took here (1.4–2.3 s measured) and short
// enough that a stuck button is a moment rather than a mystery.
const NET_TIMEOUT = 20000;

// Which remote a command talks to. The upstream's remote when there is one, because that is the
// branch the person is actually tracking; otherwise the only remote; otherwise `origin`; otherwise
// whatever is first. `git remote` answers in config order (measured), so "first" is stable.
//
// `upstream` is the full `origin/main` form `parseBranch` keeps, and the remote is its first
// segment — but a remote name may itself contain a slash, so the answer is matched against the
// list rather than cut at the first `/`.
function remoteOf(remotes, upstream) {
  const list = (remotes ?? []).filter(Boolean);
  if (!list.length) return "";
  const up = String(upstream ?? "");
  if (up) {
    // Longest match wins, so a remote called `team/fork` is not shadowed by one called `team`.
    const hit = list.filter((r) => up === r || up.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
    if (hit) return hit;
  }
  return list.includes("origin") ? "origin" : list[0];
}

// The arguments for one of the three, after the shared `NET` prefix.
//
// `push` gets `--set-upstream` **only when there is no upstream**: measured, `git push` with none
// exits 128 and tells the person to run `git push --set-upstream origin master`, which is a dead
// end for someone who pressed a button. Adding `-u` when an upstream already exists would rewrite
// a tracking branch the person may have pointed somewhere on purpose.
function netArgs(kind, { remote, branch, upstream }) {
  if (kind === "fetch") return [...NET, "fetch", "--prune", "--no-tags", remote];
  if (kind === "pull") return [...NET, "pull", "--ff-only", remote, branch];
  const args = [...NET, "push"];
  if (!upstream) args.push("--set-upstream");
  return [...args, remote, branch];
}

// The sentence for a failed **pull**.
//
// `gitWords` picks the `fatal:` line, which is right most of the time and wrong twice here:
//
// - **Dirty worktree** (exit 1): the verdict is `error: Your local changes to the following files
//   would be overwritten by merge:` and the file names are the indented lines under it
//   (`\tf.txt`, `\tg.txt` — measured with `cat -A`). `gitWords` stops at the verdict, so the
//   message says "some file would be overwritten" and names none.
// - **Diverged** (exit 128): git's `fatal:` is `Not possible to fast-forward, aborting.` — true,
//   and it does not say why. The reason is in a `hint:` line, which `gitWords` drops on purpose:
//   `Diverging branches can't be fast-forwarded`.
//
// So this keeps git's verdict and adds back the one line that makes it actionable.
function pullWords(stderr, stdout, fallback = "git refused") {
  const said = gitWords(stderr, stdout, fallback);
  const lines = String(stderr ?? "").split(/\r?\n/);
  if (lines.some((l) => /Diverging branches can't be fast-forwarded/.test(l))) {
    return "Diverging branches can't be fast-forwarded · the panel does not merge";
  }
  const at = lines.findIndex((l) => /^error: .*would be overwritten/.test(l.trim()));
  if (at < 0) return said;
  const files = [];
  for (const line of lines.slice(at + 1)) {
    if (!/^\s+\S/.test(line) || /^\s*hint:/.test(line)) break;
    files.push(line.trim());
  }
  return files.length ? `${said} (${files.join(", ")})` : said;
}

// The sentence for a failed **push**.
//
// `gitWords` prefers an `error:` line, and on a rejected push that is the useless one: git prints
// `! [rejected]  master -> master (fetch first)` and then
// `error: failed to push some refs to 'C:/…'`. The first line is the whole story — the remote has
// commits we do not — and the second only names the remote we already know.
function pushWords(stderr, stdout, fallback = "git refused") {
  const lines = String(stderr ?? "").split(/\r?\n/);
  const rejected = lines.find((l) => /^\s*!\s*\[rejected\]/.test(l));
  if (rejected) {
    const why = rejected.match(/\(([^)]+)\)\s*$/)?.[1] ?? "";
    return why ? `Push rejected · ${why}` : "Push rejected";
  }
  return gitWords(stderr, stdout, fallback);
}

// Which of the three a failure came from, so the caller does not have to remember.
function netWords(kind, stderr, stdout) {
  if (kind === "pull") return pullWords(stderr, stdout, "Cannot pull");
  if (kind === "push") return pushWords(stderr, stdout, "Cannot push");
  return gitWords(stderr, stdout, "Cannot fetch");
}

// What a successful network command says. Silence reads as "the button did nothing", and these
// are the one place the panel makes someone wait, so every success gets a toast.
//
// `moved` is the count **before** the command ran: a fast-forward pull moves exactly the `behind`
// it was behind by, and a push sends exactly the `ahead` it was ahead by. Both are already in
// `parseBranch`, so the number costs no process. `fetch` has no such count — it moves refs, not
// the branch — so it reports where the branch now stands, read after the command.
function netDone(kind, branch, moved = 0) {
  const ahead = Number(branch?.ahead ?? 0), behind = Number(branch?.behind ?? 0);
  if (kind === "fetch") return behind || ahead ? `Fetched · ↓${behind} ↑${ahead}` : "Fetched · already up to date";
  const n = Number(moved ?? 0);
  const many = `${n} ${n === 1 ? "commit" : "commits"}`;
  if (kind === "pull") return n ? `Pulled ${many}` : "Already up to date";
  return n ? `Pushed ${many}` : "Everything up-to-date";
}

// The sentence a failed command ends with, when the panel has something to add. The 401 case is
// the one that matters: `credential.interactive=false` makes git refuse in a second, and the
// refusal is a true sentence that names no next step.
function netHelp(kind, said) {
  const s = String(said ?? "");
  if (/Cannot prompt because user interactivity has been disabled/.test(s)) return "Configure credentials in a terminal, then try again";
  if (kind === "pull" && /Diverging branches can't be fast-forwarded/.test(s)) return "";
  if (kind === "pull" && /would be overwritten/.test(s)) return "Commit or stash those files first";
  return "";
}

// One network command per repository, across **panels** (spec 0078).
//
// `chg.busy` is per panel instance, and a command reaches every copy of the mod: with the panel
// open twice on one folder — the layout's copy and a split, which is how this was found — one
// `pull` runs in both, and two `git pull`s in one repository answer
// `fatal: Cannot fast-forward to multiple branches` (measured; each alone succeeds). The second
// one is not a duplicate to be ignored politely, it is a corrupted fetch.
//
// So the claim lives in `shared()`, which every copy reads, and carries the folder it is about:
// two panels on different repositories are two independent commands and must not block each
// other. The window is longer than the 20-second exec timeout, so a command that is killed still
// holds its claim until it could not possibly still be running.
const NET_LOCK = "filetree.net";
const NET_LOCK_FOR = 60000;

// True when another copy is already running a command against this folder. `on` is compared as
// `null` rather than by identity: `undefined` and `null` are the same machine.
function netTaken(other, root, on, now) {
  if (!other || typeof other !== "object") return false;
  if (other.root !== root) return false;
  if ((other.on ?? null) !== (on ?? null)) return false;
  const at = Number(other.at ?? 0);
  return Number.isFinite(at) && now - at < NET_LOCK_FOR;
}

// ── the numbers as buttons (spec 0079) ────────────────────────────────────────────────
// Three labels, each a pure function of data the panel already has. Nothing here reads git:
// `↑n`/`↓n` come from `parseBranch`, the file count from the rows this frame already built.

// How many files a commit would take, and which side that count is about.
//
// `staged` and `worktree` are counts of **distinct paths**, not of rows: an `MM` file has a row
// in each section, and counting rows would report one file as two. The caller counts from the
// rows it drew, so the deduplication belongs there — but the rule is stated here so a test can
// hold it.
//
// The index wins when it has anything: `git commit` commits the index, and `git add -A` only
// runs when the index is empty. So the number the button shows is the number that will land.
function commitCount(staged, worktree) {
  const s = Number(staged ?? 0), w = Number(worktree ?? 0);
  return s > 0 ? s : w;
}

// What the commit button says. `busy` is `chg.busy`, so any network command in flight disables
// it too — the same rule the button already had, now covering three more states.
function commitLabel({ staged = 0, worktree = 0, busy = null } = {}) {
  if (busy === "commit") return "Committing…";
  const n = commitCount(staged, worktree);
  if (!n) return "Commit";
  return n === 1 ? "Commit 1 file" : `Commit ${n} files`;
}

// Whether the button should offer a push instead of a commit.
//
// Four conditions, and each is a real state rather than a preference: a command in flight must
// not be joined by a second one; a typed message means the person is mid-commit; `ahead > 0`
// is the only thing a push would do; and without an upstream there is no branch to push *to*
// (spec 0078 adds `--set-upstream` when the button is pressed, but the offer only appears once
// a branch is tracked, because otherwise "Push" on a brand-new local branch is a guess).
function pushOffer({ busy = null, msg = "", ahead = 0, upstream = "" } = {}) {
  return !busy && !String(msg ?? "").trim() && Number(ahead ?? 0) > 0 && Boolean(upstream);
}

// The `↓n` tooltip. It says what the click will do, and — when the branches have diverged —
// what it will refuse to do.
//
// `--ff-only` cannot succeed when both sides moved, so a click there ends in git's
// `Diverging branches can't be fast-forwarded`. Saying that **before** the click is the whole
// point of a tooltip; the button stays clickable because the person may want to see git say it.
function pullTip(ahead = 0, behind = 0) {
  const a = Number(ahead ?? 0), b = Number(behind ?? 0);
  if (!b) return "";
  const many = `${b} ${b === 1 ? "commit" : "commits"}`;
  return a > 0
    ? `Pull ${many} · the branches have diverged, and the panel does not merge`
    : `Pull ${many}`;
}

// The `↑n` tooltip. A push with no upstream is the one case that changes configuration, so it
// says so rather than surprising anyone later.
function pushTip(ahead = 0, upstream = "") {
  const a = Number(ahead ?? 0);
  if (!a) return "";
  const many = `${a} ${a === 1 ? "commit" : "commits"}`;
  return upstream ? `Push ${many}` : `Push ${many} · this sets the upstream`;
}

// The `⟳` tooltip. Fetch has no count of its own — that is why it needs a button at all.
function fetchTip() { return "Fetch from the remote"; }

// ── the list is a snapshot (spec 0080) ────────────────────────────────────────────────
// Every write trusts that the rows on screen describe the repository *now*. Between two
// 10-second reads that stops being true: a `git checkout` in a terminal, a `reset`, a rebase.
// A stage then acts on a same-named file in a different history, and a commit lands on a branch
// nobody was looking at.
//
// The answer is already in hand. `readGit` asks `rev-parse --show-toplevel --show-prefix
// --verify -q HEAD` and its **third line is HEAD's sha** — it was only being used to decide
// whether a commit exists. Keeping it costs nothing, and comparing it before a write costs one
// `rev-parse` (spec 0080 measured that `--verify` cannot be combined with `--symbolic-full-name`,
// so the branch name is a separate question).

// "" is a real answer: a repository with no commit yet. It compares equal to itself, so
// `git init` then `git add` is not blocked by a check that HEAD exists.
function headMoved(oldSha, nowSha) {
  if (String(oldSha ?? "") === String(nowSha ?? "")) return "";
  const at = String(oldSha ?? "").slice(0, 7) || "(no commit)";
  return `HEAD moved · the list was read at ${at} · refresh to see the new one`;
}

// A different branch is a different question from a different commit, and only `commit` and
// `push` ask it: two branches can point at the same sha, and committing there puts the commit
// on a branch the person was not looking at.
function branchMoved(oldName, nowName) {
  const was = String(oldName ?? ""), now = String(nowName ?? "");
  // An unknown old name is not a move — a read that failed did not see a branch to compare.
  if (!was || was === now) return "";
  return `On a different branch · the list was read on ${was} · refresh to see this one`;
}

// Which two blobs a conflicted file's diff should compare (spec 0077).
//
// `git diff -- <path>` on an unmerged file answers a **combined** diff: a `@@@ -1,1 -1,1 +1,5 @@@`
// header and lines prefixed `++` / ` +` / `+ `. Our `diffRows` reads `@@` and one status
// character, so every hunk header fell through as plain text and `++<<<<<<< HEAD` became a `+`
// row holding a literal `+` — line numbers wrong, markers doubled (measured).
//
// The two sides the person is choosing between are stage 2 (ours) and stage 3 (theirs), which
// git will diff directly as revisions. Which stages exist depends on the conflict kind:
//
//   UU / AA   both modified or both added   stages 2 and 3
//   UD        deleted by them               stages 1 and 2
//   DU        deleted by us                 stages 1 and 3
//
// So this reads the stages rather than guessing from the `XY` letters: `ls-files --unmerged`
// is the answer, and it also covers `DD` (both deleted, no stages at all).
//
// Answers `null` when there is nothing to show — a both-deleted file has no side to compare.
function conflictPair(stages) {
  const has = (n) => stages.includes(n);
  if (has(2) && has(3)) return [":2:", ":3:"];
  if (has(1) && has(2)) return [":1:", ":2:"];
  if (has(1) && has(3)) return [":1:", ":3:"];
  return null;
}

// The stages `git ls-files --unmerged` reports for one path, as numbers.
// Lines look like `100644 <sha> 2\t<path>`.
function stagesOf(stdout, rel) {
  const out = [];
  for (const line of String(stdout ?? "").split(/\r?\n/)) {
    const m = /^\d+ [0-9a-f]+ ([123])\t(.*)$/.exec(line);
    if (m && m[2] === rel) out.push(Number(m[1]));
  }
  return out;
}

// Which operation is in progress, from the marker paths that **exist** (spec 0075).
//
// The caller resolves `exists()` first: it is async, and a Promise handed to a suffix test is
// always truthy — which would have reported a merge in every repository. So this takes the
// list of paths already known to be there, and only has to name the state.
//
// Ordered by what git itself would call the state: a rebase stopped on a conflict has no
// MERGE_HEAD, but a rebase replaying a cherry-pick has both, and the rebase is the outer
// operation whose `--continue` the person has to run.
//
// **`merge` is named but not refused** (spec 0076). `MERGE_HEAD` survives resolving and staging
// the conflict — that is exactly when a merge is committed — and `git merge --continue` *is*
// `git commit` (it makes the same two-parent commit and clears the marker; measured). So the
// panel committing there is the correct ending, not a shortcut. The other three are refused:
// a `git commit` during a rebase swallows the message of the commit being replayed and
// `git rebase --continue` then reports success over it (measured), and a cherry-pick or revert
// commits but replaces the message git prepared for it.
function busyState(present) {
  const has = (suffix) => present.some((p) => String(p).replace(/\\/g, "/").endsWith(suffix));
  if (has("/rebase-merge") || has("/rebase-apply")) return "rebase";
  if (has("/CHERRY_PICK_HEAD")) return "cherry-pick";
  if (has("/REVERT_HEAD")) return "revert";
  if (has("/MERGE_HEAD")) return "merge";
  return null;
}

// The states a commit has to stop for. A merge is the one that is *finished* by committing, so
// it is not here even though `busyState` can name it (the branch row says "merging").
const REFUSED = new Set(["rebase", "cherry-pick", "revert"]);

// The sentence for a refused commit: what is happening, and the command that finishes it.
// The command is the point — "cannot commit" without a next step is a dead end.
//
// No `merge` entry: a merge is finished *by* committing (`git merge --continue` is
// `git commit`), so there is nothing to refuse and no command to send anyone to.
const BUSY_WORDS = {
  rebase: "A rebase is in progress · run `git rebase --continue`",
  "cherry-pick": "A cherry-pick is in progress · run `git cherry-pick --continue`",
  revert: "A revert is in progress · run `git revert --continue`",
};

// ── the graph in the history ──────────────────────────────────────────────────────────
// Git Graph's left column: commits down the page, each on a lane, a curve where a lane ends
// and a line where it continues. Computed once per log read, not per frame — `laneOf` walks
// newest-first keeping a table of which sha each lane waits for.
//
// The geometry is VS Code Git Graph's, read from its source: `grid: { x: 16, y: 24, offsetX:
// 16, offsetY: 12 }` and `r = 4`. `offsetX` is a whole lane, which is why their graph never
// touches the edge. Row height stays 26 — shared with every file row, and 24 would
// re-densify the panel for one column.
const LANE_W = 16, NODE_R = 4;
const LINE_W = 2, HALO_W = 4;
// How many commits the history reads at a time. `herdr-git-graph` uses 300; the extra commit
// past the page is what says there is another, so no second call is needed.
const LOG_PAGE = 300;
// A ref pill's text is cut here, not at the row's width: three branches on one commit
// should stay three readable pills rather than one eating the subject.
const REF_MAX = 22;

// Git Graph's own twelve, in its order (`src/config.ts:274`), so lane 0 is the same blue.
// Literals rather than theme keys: the point is to match a picture that does not follow our
// theme, and they are picked to survive a light one.
const LANE_TONES = ["#0085d9", "#d9008f", "#00d90a", "#d98500", "#a300d9", "#ff0000",
  "#00d9cc", "#e138e8", "#85d900", "#dc5b23", "#6f24d6", "#ffcc00"];

// The author circle's diameter (spec 0032). 16 fits a 26px row with air above and below.
const CHIP = 16;

// The author circles' colours (spec 0032): theme tones, because a person's colour has to
// survive a theme switch, where the lane palette above is literal on purpose. Twelve like the
// lanes, but the two lists answer different questions and may diverge.
const AUTHOR_TONES = ["ansi4", "ansi2", "ansi5", "ansi3", "ansi6", "ansi1",
  "ansi12", "ansi10", "ansi13", "ansi11", "ansi14", "ansi9"];

// One pass over the log. `parent` lists a commit's parents in order, so the first parent
// stays on the same lane (that is the "main line" Git Graph draws) and the rest branch off.
// The result is per row: the lane it sits on, the lanes passing through, and the edges
// from this row down to the next, each as {from, to, kind}.
function buildGraph(commits) {
  const lanes = [];        // lane index -> sha it is waiting for (null: free)
    // A colour belongs to a *branch*, not a lane (Git Graph's `src/graph.ts`). `colours[lane]`
    // is the colour of the branch riding it; `available[c]` the row where colour `c`'s branch
    // ended, so a colour is reused as soon as it is free. Indexing the palette by lane instead
    // meant several short branches walked up the twelve tones without reuse, and a branch that
    // moved lane changed colour.
  const colours = [];      // lane -> colour index of the branch on it
  const freedAt = [];      // colour index -> row where its branch ended
  const inUse = [];        // colour index -> is a live branch wearing it
  const rows = [];
      // What the previous row's merges put into this row's band (the 26px between the two dots):
      // a lane they claimed, which *replaces* the straight run there, and lanes they joined that
      // were already waiting, which keep theirs and gain a curve crossing it.
  let claimed = {};         // lane -> {from, colour}
  let joined = [];          // [{from, to, colour}]
  const at = (sha) => lanes.indexOf(sha);
    // The lowest colour whose last branch ended strictly above this row. `>` not `>=` (Git
    // Graph's `getAvailableColour()`): a colour freed on a row is not handed to a branch
    // starting on that same row. That matters at a merge, where the branch ending and the
    // second parent starting are adjacent — one colour made two branches read as a single line.
  const freeColour = (row) => {
    for (let i = 0; i < freedAt.length; i++) {
      if (!inUse[i] && row > freedAt[i]) { inUse[i] = true; return i; }
    }
    freedAt.push(-1); inUse.push(true);
    return freedAt.length - 1;
  };
  // A lane going away frees its branch's colour for the next branch to take.
  const release = (lane, row) => {
    const c = colours[lane];
    if (c !== undefined) { inUse[c] = false; freedAt[c] = row; }
    lanes[lane] = null;
  };
  const claim = (sha, row) => {
    let i = lanes.indexOf(null);
    if (i < 0) { lanes.push(sha); i = lanes.length - 1; }
    lanes[i] = sha;
    colours[i] = freeColour(row);
    return i;
  };
  for (const [row, c] of commits.entries()) {
    // What the previous row left waiting, before this row touches anything. `through` is
    // read from this snapshot, not from `lanes`: a lane claimed *by* this commit (a branch
    // tip, or a merge's second parent) has nothing above it, and drawing it from the row's
    // top put a stub above the dot — the line appeared to start out of nowhere.
    const before = lanes.slice(), coloursBefore = colours.slice();
    // The commit is on the lane that was waiting for it. A commit nothing waits for (the
    // tip, or a branch not in the log) takes the first free lane.
    let lane = at(c.sha);
    if (lane < 0) lane = claim(c.sha, row);
        // Edges leaving this row, and the half-lines arriving at it.
        //
        // Git Graph's model, cleaner than a separate "through" pass: a lane the previous row left
        // waiting either *arrives* here — from the top of its lane to the dot, straight when it is
        // the same lane and the loop's upper half when not — or merely passes through. A lane
        // claimed *by* this row (a tip, or a merge's second parent) appears in neither; drawing it
        // put a stub over the dot.
    const edges = [];
    for (let j = 0; j < before.length; j++) {
      const waiting = before[j];
      if (waiting === null || waiting === undefined) continue;
      if (waiting === c.sha) {
        // The colour is the *source* branch's, so a branch is one colour from tip to join.
        edges.push({ from: j, to: lane, kind: "arrive", colour: coloursBefore[j] });
        if (j !== lane) release(j, row);
      }
    }
    const parents = c.parents ?? [];
    if (parents.length) {
      // The first parent stays on this branch, so it keeps this colour.
      lanes[lane] = parents[0];
      edges.push({ from: lane, to: lane, kind: "down", colour: colours[lane] });
      for (let i = 1; i < parents.length; i++) {
        const p = parents[i];
        let to = at(p), fresh = false;
        if (to < 0) { to = claim(p, row); fresh = true; }
        edges.push({ from: lane, to, kind: "merge", colour: colours[to], fresh });
      }
    } else {
      // A root: nothing below it, so the lane and its colour free after this row.
      release(lane, row);
    }
        // Bands: one per lane that was already waiting above this row, spanning the 26px from
        // the previous row's dot to this one's. A lane the previous row's merge claimed is that
        // merge's curve — the lane starts there, so no straight run belongs in that band. A lane
        // arriving here is its arrive curve. Everything else runs straight. Read from `before`,
        // so a lane this row invented has nothing above its dot.
    const bands = [];
    for (let i = 0; i < before.length; i++) {
      const waiting = before[i];
      if (waiting === null || waiting === undefined) continue;
      const made = claimed[i];
      if (made) { bands.push({ from: made.from, to: i, colour: made.colour }); continue; }
      const arrive = edges.find((e) => e.kind === "arrive" && e.from === i);
      bands.push(arrive ? { from: arrive.from, to: arrive.to, colour: arrive.colour }
                        : { from: i, to: i, colour: coloursBefore[i] });
    }
    bands.push(...joined);
        // Hand the next row what this row's merges draw into its band.
    claimed = {};
    joined = [];
    for (const e of edges) {
      if (e.kind !== "merge") continue;
      if (e.fresh) claimed[e.to] = { from: e.from, colour: e.colour };
      else joined.push({ from: e.from, to: e.to, colour: e.colour });
    }
    rows.push({ lane, colour: coloursBefore[lane] ?? colours[lane], edges, bands });
  }
  return { rows, width: lanes.length };
}

// A commit's parents, as a set, from `%p` (space-separated short shas).
const parentsOf = (p) => (p ? p.trim().split(" ").filter(Boolean) : []);

// `%D` as refs: "HEAD -> refs/heads/main, refs/tags/v1, refs/remotes/origin/main".
// Git writes full ref names with `--decorate=full`, which is what makes the prefixes
// unambiguous; a plain `%D` gives bare names that cannot be told from each other.
function parseRefs(text) {
  const out = [];
  for (let name of text ? text.split(", ") : []) {
    const head = name.startsWith("HEAD -> ");
    if (head) name = name.slice(8);
    if (name === "HEAD") out.push({ kind: "detached", name: "HEAD" });
    else if (name.startsWith("refs/heads/")) out.push({ kind: "branch", name: name.slice(11), head });
    else if (name.startsWith("tag: refs/tags/")) out.push({ kind: "tag", name: name.slice(15) });
    else if (name.startsWith("refs/remotes/") && !name.endsWith("/HEAD")) out.push({ kind: "remote", name: name.slice(13) });
  }
  return out;
}

// The pills a commit's row draws, in reading order: the checked-out branch first, then
// branches, then tags, then remotes that are not already riding on a branch of the same
// name. A remote whose name ends in a local branch's name is folded into that branch's
// pill, the way Git Graph shows `main origin/main`, so a pushed branch is one pill.
function refPills(refs) {
  const pills = [], paired = new Set();
  for (const r of refs) {
    if (r.kind === "detached") pills.push({ kind: "detached", text: "HEAD", head: true });
    else if (r.kind === "branch") pills.push({ kind: "branch", name: r.name, text: r.name, head: r.head });
  }
  for (const r of refs) {
    if (r.kind !== "remote") continue;
    const slash = r.name.indexOf("/"), short = slash < 0 ? r.name : r.name.slice(slash + 1);
    const host = pills.find((p) => p.kind === "branch" && p.name === short);
    if (host && !paired.has(r.name)) { paired.add(r.name); host.remote = r.name; }
    else pills.push({ kind: "remote", name: r.name, text: r.name, head: false });
  }
  for (const r of refs) if (r.kind === "tag") pills.push({ kind: "tag", name: r.name, text: r.name, head: false });
  // What is checked out comes first, whatever order git printed.
  pills.sort((a, b) => Number(Boolean(b.head)) - Number(Boolean(a.head)));
  return pills;
}

// ── the author circle (spec 0032) ───────────────────────────────────────────────────────
// The second column used to be the 7-character sha, which is an identifier rather than
// information: nobody scans a history to read `4dec461`, and the one time it is wanted is a
// right-click menu. The author is what the row is asked — "whose work is this?" — and
// initials make one person's commits findable without reading the name.

// A stable small integer for a string. FNV-1a: one multiply and one xor per byte, so a
// 300-row history costs nothing, and it spreads names better than summing char codes (which
// makes "Ana" and "Anb" collide, and short names in one alphabet cluster).
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// A name as one or two letters: `Ana Ruiz` → `AR`, `Ana` → `AN`, `A B` → `AB`. No letters at
// all (a name in an alphabet this does not split on, or a broken author line) gives `?`
// rather than an empty circle, which would read as a missing row.
function initials(name) {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) {
    const w = words[0];
    const letters = [...w].filter((c) => /\p{L}/u.test(c));
    if (!letters.length) return "?";
    // One letter stays one letter: `X` is not `XX`.
    return (letters.length === 1 ? letters[0] : letters[0] + letters[1]).toUpperCase();
  }
  const first = [...words[0]].find((c) => /\p{L}/u.test(c));
  const last = [...words[words.length - 1]].find((c) => /\p{L}/u.test(c));
  if (!first && !last) return "?";
  return `${first ?? ""}${last ?? ""}`.toUpperCase() || "?";
}

// The lane a row sits on, in pixels from the graph's left edge. The first lane is a full
// pitch in, matching Git Graph's `offsetX: 16`, which is why its graph clears the edge.
const laneX = (lane) => lane * LANE_W + LANE_W;
// The points one curve is drawn from: a cubic with a vertical tangent at both ends, its
// controls `CURVE_BEND` of the fall below the start and above the end. `1/3` puts x on the
// smoothstep and y on a straight line; `0.8` is Git Graph's own ratio (`d = grid.y * 0.8`) and
// what the panel draws: the line hugs the lane it leaves and the one it joins, and the sideways
// move happens in the middle. That is also the shape that rasterises best — a bend spread evenly
// spends most of its length at a shallow angle, and a shallow angle is where a stroke on a
// device-pixel grid shows the widest steps.
//
// The points are spaced **by arc length**, `CURVE_STEP` apart, not by `t`: a cubic with a large
// bend moves 2.4x faster at its ends than in the middle, so uniform `t` would leave the ends
// sparse exactly where the line has to stay vertical. `CURVE_STEP` is a length in px: at 0.5
// with a 1px radius the union's outline dips `s²/(8r)` ≈ 0.03px between samples, under a device
// pixel. Top-level and pure so `test-graph.cjs` can check the geometry without a panel.
const CURVE_STEP = 0.5;
const CURVE_BEND = 0.8;
const curvePoints = (x1, y1, x2, y2, step = CURVE_STEP, bend = CURVE_BEND) => {
  const dx = x2 - x1, dy = y2 - y1, d = dy * bend;
  const at = (t) => {
    const u = 1 - t;
    return {
      x: x1 + dx * (3 * t * t - 2 * t * t * t),
      y: u * u * u * y1 + 3 * u * u * t * (y1 + d) + 3 * u * t * t * (y2 - d) + t * t * t * y2,
    };
  };
  // A chord table to measure arc length with, then the samples placed at even distances along it.
  const SEG = 64, dense = [], cum = [0];
  for (let i = 0; i <= SEG; i++) dense.push(at(i / SEG));
  for (let i = 1; i <= SEG; i++) cum.push(cum[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y));
  const len = cum[SEG];
  const n = Math.max(8, Math.ceil(len / step));
  const out = [];
  for (let i = 0, j = 0; i <= n; i++) {
    const want = (len * i) / n;
    while (j < SEG - 1 && cum[j + 1] < want) j++;
    const span = cum[j + 1] - cum[j], k = span > 0 ? (want - cum[j]) / span : 0;
    out.push({ x: dense[j].x + (dense[j + 1].x - dense[j].x) * k, y: dense[j].y + (dense[j + 1].y - dense[j].y) * k });
  }
  return out;
};
// The graph column's width: the leading offset, one pitch per lane, and a little air.
const gwOf = (g) => (Math.max(1, g?.width ?? 1) + 1) * LANE_W + 4;
// The colour for a branch, from the index `buildGraph()` assigned it. Lanes beyond the
// palette wrap, which is fine: they are far apart by then. The tones are literals (Git
// Graph's), not theme keys, so no `t` is consulted.
const toneOf = (colour) => LANE_TONES[(colour ?? 0) % LANE_TONES.length];

// ── the Changes view ───────────────────────────────────────────────────────────────────
// A file's two status letters as git writes them: X the index, Y the working tree. `M ` is
// staged, ` M` is not, `MM` both, `??` untracked, `UU` a conflict. There are no group names:
// the letter and the colour say which side a row is on, and a header repeating them was what
// a narrow panel could least spare.

// What the Changes view keeps: the diff of the row it is showing, the commit message
// being typed, the log (or one commit's files), and any error. Kept apart from `git`,
// which is the tree's own cheap status read.
// `error` is the last *write* failure and stays until the next write (spec 0078). `logError`
// is the log read's own failure: a read must not clear someone else's error, but it does own
// this one, so a successful read clears it (issue #3, spec 0085).
const emptyChg = () => ({ diff: [], diffOf: null, diffNote: null, busy: null, error: null, logError: null, msg: "", log: null, graph: null, commit: null });

// Which sections a file belongs to, in the order they are shown. A file can be in two:
// "MM" is both staged and changed, and shows under each, the way git status does.
function sectionsOf(xy) {
  if (!xy) return [];
  if (xy === "??") return ["changed"];
  if (/U/.test(xy) || xy === "AA" || xy === "DD") return ["conflict"];
  const out = [];
  if (xy[0] !== " " && xy[0] !== "?") out.push("staged");
  if (xy[1] !== " " && xy[1] !== "?") out.push("changed");
  if (!out.length) out.push("changed");
  return out;
}

// A status letter for one side: "M" in X is a staged modification, in Y an unstaged one.
// Untracked reads "A" on the staged side would be wrong, so it stays "?" everywhere.
const letterOf = (xy, side) => (xy === "??" ? "?" : xy === "!!" ? "!" : xy[side === "staged" ? 0 : 1] === " " ? "" : xy[side === "staged" ? 0 : 1]);

// Cuts a line into runs, one per tinted span, so the changed characters can carry their
// own background. There is no inline-span API in this runtime — `child()` takes a string
// or an element — so each run is its own element and the caller lays them out in a row.
// Returns strings for the unchanged gaps and `{ text, color }` for the tinted ones.
function spanRuns(text, spans, color) {
  const out = [];
  let at = 0;
  for (const [from, to] of spans) {
    if (from > at) out.push(text.slice(at, from));
    if (to > from) out.push({ text: text.slice(from, to), color });
    at = Math.max(at, to);
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

// Below this width the panel draws one column instead of two: two panes in a 460px panel
// leave ~200px each, and a diff that truncates every line twice is worse than one that
// truncates once. Matches VS Code, which collapses its diff to inline in a narrow window.
const SPLIT_MIN = 560;

// The bar between the tree and the open file when the panel is too narrow for columns
// (spec 0031). Thin enough to read as a divider, tall enough to grab without hunting for it.
const SPLIT_BAR = 7;
// The tree's share of the body when nobody has dragged the bar. 0.4 shows about ten rows at
// the shipped 320×800 panel — enough to pick the next file, small enough that the file still
// gets the larger half, which is the half being read.
const TREE_SHARE = 0.4;
// Neither half may go below this. Four rows of tree is still a tree, four lines of file is
// still a file; past that the bar stops instead of letting one side vanish.
const HALF_MIN = 120;

// Whether a window-space point lands on the text — data rather than a closure, so both
// layouts can be tested without a window (spec 0068).
//
// `box` is `{ x, y, w, h, wide, split }`: the file half's origin and size in window px,
// whether two columns were drawn, and the tree's share when they were not. The strip, find
// bar, notice, Markdown commands and change line are all inside the file half; counting them
// as text is harmless (a press there selects nothing), while counting text as chrome is the
// bug. So the whole file half counts, and the test is only which half it is.
function inTextArea(x, y, box) {
  if (!box || !box.w || !box.h) return false;
  if (x < box.x || x >= box.x + box.w) return false;
  if (y < box.y || y >= box.y + box.h) return false;
  if (box.wide) return x >= box.x + box.split;
  return y >= box.y + box.split;
}

// The diff, line by line, numbered. `git diff` is hunks of context, `-` and `+` lines whose
// numbers restart at each `@@`; the rows the panel draws are these, so a frame only touches
// what is on screen.
//
// Both sides are numbered because a context line exists in both files and a two-column view
// shows each number in its own pane: `o` old, `n` new; a `-` line has only `o`, a `+` only
// `n`.
function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (at) { old = Number(at[1]); next = Number(at[2]); return { kind: "@", text: line }; }
    const kind = line[0];
    // A tab draws as nothing in a text run, so each becomes spaces up to the next stop.
    const text = line.slice(1).replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4)) || " ";
    if (kind === "-") { const o = old++; return { kind, o, number: o, text }; }
    if (kind === "+") { const n = next++; return { kind, n, number: n, text }; }
    if (kind === " ") { const o = old++, n = next++; return { kind, o, n, number: n, text }; }
    return { kind: "", text: line };
  });
}

// What a diff row counts as for display: a hunk header, a side, or a plain line.
const diffTint = (t, kind) => (kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : null);

// The character ranges that differ between two lines of a paired row, as `[[from, to], …]`
// into each text — the tint inside a changed line, as VS Code's diff editor draws it.
//
// A plain LCS, but only over the part that differs: the common prefix and suffix are trimmed
// first, so `f(x, y)` vs `g(x, y)` costs a table over one character, not two hundred. Without
// the trim a 278-row diff measured 14 ms, worst case 29 ms — enough to blow a frame budget in
// `render`, which is what reported "This view could not be re-rendered / interrupted". What
// remains is capped at `INLINE_MAX` a side; past that the row keeps its whole-line tint.
const INLINE_MAX = 400;
// A whole-diff budget, not just a per-line one. Even with the prefix/suffix trim, a diff made
// of many fully-rewritten long lines costs a table each; 100 such pairs measured 35 ms, which
// blows a frame. The first `INLINE_BUDGET` pairs are compared character by character and the
// rest keep only their line tint — which is what a wholesale rewrite shows anyway.
const INLINE_BUDGET = 400;
function inlineDiff(a, b) {
  if (a === b) return null;
  const n = Math.min(a.length, INLINE_MAX), m = Math.min(b.length, INLINE_MAX);
  if (!n || !m) return null;
  if (a.slice(0, n) === b.slice(0, m)) return null;
  // Common prefix, then common suffix of what is left. `head + tail <= n` keeps the two
  // from overlapping on a short line.
  let head = 0;
  while (head < n && head < m && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < n - head && tail < m - head && a[n - 1 - tail] === b[m - 1 - tail]) tail++;
  const aMid = n - head - tail, bMid = m - head - tail;
  if (!aMid && !bMid) return null;
  // One side is wholly contained in the other: a pure insert or delete, no table needed.
  if (!aMid) return { left: [], right: [[head, head + bMid]] };
  if (!bMid) return { left: [[head, head + aMid]], right: [] };
  // A wholesale rewrite of a long line: the middles are both long and share nothing, so the
  // table would be quadratic for a result that reads as "the whole line changed". Past
  // `MID_MAX` a side the row keeps only its line tint — which is what it would look like.
  const MID_MAX = 60;
  if (aMid > MID_MAX && bMid > MID_MAX) return null;
  // LCS over the middles only.
  const table = [new Uint16Array(bMid + 1)];
  for (let i = 1; i <= aMid; i++) {
    const prev = table[i - 1], cur = new Uint16Array(bMid + 1);
    for (let j = 1; j <= bMid; j++) {
      cur[j] = a[head + i - 1] === b[head + j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    table.push(cur);
  }
  const left = [], right = [];
  // Walking back visits indices in descending order, so a run grows *downwards*: it merges
  // when the new index sits immediately before the run's current start.
  const push = (arr, at) => {
    const last = arr[arr.length - 1];
    if (last && last[0] === at + 1) last[0] = at; else arr.push([at, at + 1]);
  };
  let i = aMid, j = bMid;
  while (i > 0 && j > 0) {
    if (a[head + i - 1] === b[head + j - 1]) { i--; j--; }
    else if (table[i - 1][j] >= table[i][j - 1]) { push(left, head + i - 1); i--; }
    else { push(right, head + j - 1); j--; }
  }
  while (i > 0) { push(left, head + --i); }
  while (j > 0) { push(right, head + --j); }
  // The walk collected runs back to front; the renderer wants them in reading order.
  left.reverse(); right.reverse();
  return { left, right };
}

// Pairs the unified rows into two columns. A run of "-" lines followed by a run of "+"
// lines is one block: the runs are zipped index by index so a replaced line sits on one
// row, and whichever side is longer gets blank partners. Everything else goes to both
// sides. Runs once per diff, not per frame.
//
// Each side gets its own longest-line measure, so a long new side does not widen the old.
function diffSides(rows) {
  const left = [], right = [];
  // Pairs still allowed to be compared character by character. Decremented per paired row,
  // so a diff of many fully-rewritten long lines stops tinting instead of stalling a frame.
  let budget = INLINE_BUDGET;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.kind === "-" || r.kind === "+") {
      // A block is a run of "-" lines, then a run of "+" lines, zipped index by index so a
      // replaced line sits on one row. Either run may be empty: a pure deletion leaves the
      // right pane blank on those rows, a pure addition the left.
      const del = [], add = [];
      while (i < rows.length && rows[i].kind === "-") del.push(rows[i++]);
      while (i < rows.length && rows[i].kind === "+") add.push(rows[i++]);
      i--;
      for (let k = 0; k < Math.max(del.length, add.length); k++) {
        const l = del[k], g = add[k];
        const inline = l && g && budget > 0 ? (budget--, inlineDiff(l.text, g.text)) : null;
        left.push(l ? { text: l.text, kind: "-", number: l.o, inline: inline?.left ?? null } : { text: "", kind: "" });
        right.push(g ? { text: g.text, kind: "+", number: g.n, inline: inline?.right ?? null } : { text: "", kind: "" });
      }
      continue;
    }
    // A context line carries both numbers; a header or an unparsed line carries neither.
    left.push({ text: r.text, kind: r.kind, number: r.o ?? r.number, inline: null });
    right.push({ text: r.text, kind: r.kind, number: r.n ?? r.number, inline: null });
  }
  const widest = (side) => side.reduce((n, r) => Math.max(n, r.text.length), 0);
  return { left, right, leftLongest: widest(left), rightLongest: widest(right) };
}

// The Changes view's file rows, one per (file, section). `MM` is two diffs — the index's and
// the working tree's — so it yields two rows, each with its own `section`, which is what
// `showDiff()` and `gitAct()` dispatch on; `key` keeps the `section:path` form for the same
// reason.
//
// No section headers: the colour says which side (green in the index, yellow not), and a
// 24px header repeating what letter and colour already say was the least spareable space.
function changeRows(git) {
  const out = [];
  for (const [rel, xy] of git.xy) for (const id of sectionsOf(xy)) {
    const [add, del] = git.diff.get(rel) ?? [0, 0];
    out.push({ key: `${id}:${rel}`, rel, section: id, xy, letter: letterOf(xy, id), add, del });
  }
  return out;
}

// How many paths are new, modified and deleted, as `[new, modified, deleted]` (spec 0067).
//
// The branch row draws `n modified · n new · n deleted` and used to read it off
// `git.counts.get("")`, the root of a per-folder tally filled for rows that no longer draw
// it. The same numbers come from `files`: each entry is the `change` class `parseStatus`
// assigned — `0` new, `1` modified, `2` deleted.
//
// Pure rather than a loop in `summary()` because the ordering is the contract: swap two and
// the row says "2 new" for two deleted files, which looks like a git problem, not a counting
// one.
function statusTally(git) {
  const out = [0, 0, 0];
  for (const kind of git?.files?.values() ?? []) if (kind >= 0 && kind <= 2) out[kind]++;
  return out;
}

// The working tree as a tree, the way Git Graph's commit details draws its files.
//
// A flat path list splits a folder's files apart and repeats the directory on every row,
// which pushed the file name off a 620px panel. In a tree the directory is the row above, so
// a file row is just its name.
//
// A chain of folders holding one folder and no files collapses into one row (`docs/specs`) —
// Git Graph's `compactFolders` default. `closed` is the set of folded folders; a folder row
// folds by click, Enter or Space.
function workTree(files, closed) {
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.rel.split("/");
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i];
      if (!node.dirs.has(name)) node.dirs.set(name, { dirs: new Map(), files: [] });
      node = node.dirs.get(name);
    }
    node.files.push(f);
  }
  const out = [];
  const total = (node) => {
    let n = 0;
    for (const f of node.files) n++;
    for (const c of node.dirs.values()) n += total(c);
    return n;
  };
  const sum = (node, key) => {
    let n = 0;
    for (const f of node.files) n += f[key] ?? 0;
    for (const c of node.dirs.values()) n += sum(c, key);
    return n;
  };
  const walk = (node, prefix, depth) => {
    // Folders before files, each in `collator` order — the rule the Files view uses, so
    // the two views sort alike.
    const dirs = [...node.dirs.entries()].sort((a, b) => collator.compare(a[0], b[0]));
    for (const [name, child] of dirs) {
      let label = name, cur = child, dir = prefix ? `${prefix}/${name}` : name;
      // Collapse the chain: a folder holding exactly one folder and no files of its own.
      while (!cur.files.length && cur.dirs.size === 1) {
        const [onlyName, onlyChild] = [...cur.dirs.entries()][0];
        label += `/${onlyName}`; dir += `/${onlyName}`; cur = onlyChild;
      }
      const isClosed = closed.has(dir);
      out.push({ key: `d:${dir}`, folder: true, rel: dir, dir, label, depth,
        count: total(cur), add: sum(cur, "add"), del: sum(cur, "del"), closed: isClosed,
        e: { name: label, dir: true } });
      if (!isClosed) walk(cur, dir, depth + 1);
    }
    const here = [...node.files].sort((a, b) => collator.compare(baseOf(a.rel), baseOf(b.rel)));
    for (const f of here) out.push({ ...f, depth, e: { name: baseOf(f.rel), dir: false } });
  };
  walk(root, "", 0);
  return out;
}

// Rewrites a nested checkout's marks from its own paths (`in.txt`) to tree paths
// (`inner/in.txt`), which is what a row asks for (spec 0059).
//
// Every map is re-keyed, not just `status`: `diff` and `xy` are read per row, and
// `ignored`/`untracked` by the ancestor walk, so a half-re-keyed object would show a badge
// with no line counts — an inconsistency that reads as a rendering bug. `counts` has no
// reader since 0067 and is re-keyed anyway: the contract is "every map a row reads", and one
// missing entry is how the next reader gets a map in the other coordinate system.
function rekeyMarks(g, base) {
  const move = (map) => {
    const out = new Map();
    for (const [k, v] of map) out.set(k ? `${base}/${k}` : base, v);
    return out;
  };
  const set = (s) => new Set([...s].map((p) => (p ? `${base}/${p}` : base)));
  return {
    ...g,
    top: g.top, prefix: g.prefix,
    status: move(g.status), files: move(g.files), diff: move(g.diff),
    counts: move(g.counts), xy: move(g.xy),
    ignored: set(g.ignored), untracked: set(g.untracked),
  };
}

// ── opening files ──────────────────────────────────────────────────────────────────────
async function openExternal(abs) {
  const platform = window()?.platform;
  const r = platform === "macos" ? await exec("open", ["--", abs])
    : platform === "windows" ? await exec("powershell", ["-NoProfile", "-Command", `Invoke-Item -LiteralPath ${psQuote(abs)}`])
    : await exec("xdg-open", [abs]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "No app opens this file");
}

// ── external apps (spec 0057) ─────────────────────────────────────────────────────────
// Opens the containing folder with the file selected. Not through `exec`'s array form (spec
// 0036): it quotes each argument as a whole, so `/select,C:\a b\c.txt` becomes one token
// Explorer does not parse and opens nothing (measured with a COM window walk — it fails with
// and without a space). `Start-Process` takes the argument list as one string, so the switch
// and the quoted path can be built separately; it costs a PowerShell start (~200 ms), which
// is invisible next to a window opening.
//
// The PowerShell string is single-quoted, so `$` and a backtick are literal and must **not**
// be escaped — only an apostrophe doubles. Escaping `$` with a backtick turned `cost$5.txt`
// into ``cost`$5.txt`` and Explorer opened nothing (measured).
async function revealExternal(abs) {
  const platform = window()?.platform;
  const win = String(abs).replace(/\//g, "\\");
  if (platform === "macos") await exec("open", ["-R", "--", abs]);
  else if (platform === "windows") {
    const inner = win.replace(/'/g, "''");
    await exec("powershell", ["-NoProfile", "-Command", `Start-Process explorer.exe -ArgumentList '/select,"${inner}"'`]);
  }
  else await exec("xdg-open", [abs.replace(/\/[^/]*$/, "") || "/"]);
}
function copy(cx, text) {
  cx.write_to_clipboard(text);
}
// Where the agent in this tab lives, and the folder its pane is in. Both the "@path"
// mention and the git menu's "add to chat" need this, and neither should re-derive it.
function agentInTab() {
  const f = focused(), fp = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const inTab = agents().filter((a) => a.tab === f?.tab);
  const address = (fp?.status && fp.terminal) || (inTab.find((a) => a.focused) ?? inTab[0])?.address || agents().find((a) => a.focused)?.address;
  if (!address) return null;
  return { address, cwd: panes().find((p) => p.terminal === address)?.cwd };
}
// Types text into that agent through the clipboard, then puts the clipboard back. The
// agent's pane takes the keyboard so the question can follow.
function pasteToAgent(cx, address, text) {
  const before = cx.read_from_clipboard();
  cx.write_to_clipboard(text);
  run("pane.focus", { terminal: address });
  run("terminal.paste");
  cx.timer.after(600, (cx) => { if (before !== undefined) cx.write_to_clipboard(before); });
}
// Types "@path " into the agent of the shown tab. A path outside the agent's folder goes
// in whole, because a relative one would point at nothing.
function sendToAgent(cx, abs) {
  const a = agentInTab();
  if (!a) { notify({ title: "No agent in this tab", body: "Start one, then send the path again", level: "warning", timeout: 3000 }); return; }
  const rel = relTo(a.cwd, abs), path = rel || abs;
  pasteToAgent(cx, a.address, `@${/\s/.test(path) ? `"${path}"` : path} `);
}
// The git menu's "add to chat": a mention plus what the mention is. A commit has no path,
// so it is named by its short sha and subject; a file from a commit says which commit.
function addToChat(cx, text) {
  const a = agentInTab();
  if (!a) { notify({ title: "No agent in this tab", body: "Start one, then try again", level: "warning", timeout: 3000 }); return; }
  pasteToAgent(cx, a.address, text);
}

export default class FileTree extends View {
  // ── documents (spec 0028) ────────────────────────────────────────────────────────────
  // One open file is a document; `this.docs` holds them in strip order and `this.active` is
  // the id of the one shown. Every existing read of `code` / `base` / `dirty` / `file` /
  // `fileRev` / `md` / `img` / `fileError` goes through the accessors below, which is what
  // keeps this from being a 129-site edit with 129 chances to miss one.
  //
  // An id is `[on, rel]` serialised, so the same path on two machines is two documents —
  // they are two different files.
  static idOf(on, rel) { return JSON.stringify([on ?? null, rel]); }

  doc() { return this.docs?.find((d) => d.id === this.active) ?? null; }

  // The text a copy would take, or `""` (spec 0068). Two views, two sources: the source
  // editor holds a selection as a UTF-16 range, and the rendered Markdown view reports its
  // own through `on_selection_change` into `this.mdSel`.
  //
  // Read from the states, not from a cached string: a copy is rare enough that one extra
  // slice costs nothing, and a cache is one more thing that can outlive the document it
  // came from — the trap the drafts and the undo slot both had to be taught about.
  selectedText() {
    const d = this.doc();
    if (!d) return "";
    if (d.code) {
      const r = d.code.selected_range();
      if (!r || r.start === r.end) return "";
      return d.code.value().slice(r.start, r.end);
    }
    // The rendered view: the selection recorded by `on_selection_change` (spec 0068). It
    // survives the popup taking the keyboard, which is why it is not read live.
    return this.mdSel?.text ?? "";
  }

  // Puts the selection on the clipboard and answers whether there was one. The answer is
  // what dims the menu's `Copy` row, so it is not decoration (spec 0068).
  copySelection(cx) {
    const text = this.selectedText();
    if (!text) return false;
    cx.write_to_clipboard(text);
    return true;
  }

  // `Select all` from the text menu (spec 0068). The source view takes a range; the rendered
  // Markdown view has no range to set — its selection belongs to the `TextView` — so it is
  // told to select everything through the same `Ctrl+A` the widget already handles. There is
  // no API for it, so the rendered view falls back to copying the whole document, which is
  // what "select all then copy" would have done anyway.
  selectAll(cx) {
    const d = this.doc();
    if (!d) return;
    if (d.code) {
      const len = d.code.value().length;
      d.code.set_selected_range({ start: 0, end: len });
      // The selection is set, but an `Editor` only **paints** one while it has the keyboard,
      // and the popup just took it (spec 0069). Without this the range exists and the screen
      // shows nothing, which reads as "nothing was selected" — measured: the menu reopened
      // with `Copy` live on a document with no highlight on it.
      //
      // The keyboard is taken **directly** (spec 0072), not through `focusEditorSoon`. That
      // helper is a two-step — `handle.focus()` for the panel, then the editor — because a
      // *dialog* closing leaves the window with no focus owner, where `code.focus()` is
      // silently dropped. A **popup** does not: measured, a direct call focused the editor in
      // 14ms. The two-step still ran in the common case, and its first step is the tree half:
      // the filter box took the focus ring and the cursor row lit up before the text did, which
      // is the "it selects the left box first" report. `focusEditorSoon` stays as the fallback
      // for the dialog case, where `editing` is still false a frame later.
      //
      // `editing` becomes true as a side effect, which is wanted: the person asked for the
      // text, so a letter types into it rather than running a tree key, and `Ctrl+C` is the
      // editor's own chord.
      d.code.focus();
      cx.timer.after(60, (acx) => { if (!this.editing) this.focusEditorSoon(acx); });
    } else if (d.md) {
      // The rendered view keeps its source in `md`, not `text` — `openDoc` returns before
      // building an editor, so `text` is null for a Markdown file shown rendered.
      this.mdSel = { text: d.md, range: { start: 0, end: d.md.length } };
    }
    cx.notify();
  }

    // Whether a point on the panel is in the text (spec 0068). It must be the panel's **local**
    // position, not `e.position`: `this.width` is the panel's own size, and comparing a window
    // coordinate against it is how the first build failed — a right-click at window x=2050
    // measured against a 728px panel never counted as text.
    //
    // Both numbers are window px, so no zoom division is needed. The split is recomputed from
    // the numbers `render` uses rather than calling `treePx()`, which *writes* `this.bodyH` — a
    // press handler has no business changing layout state.
  textRegion(p) {
    if (!this.file) return false;
    const wide = this.width / (settings().zoom ?? 1) >= SPLIT_MIN;
    const split = wide
      ? Math.round((this.width - 1) * TREE_SHARE)
      : this.treePxAt(frameLook().header + SPLIT_BAR);
    return inTextArea(p?.x ?? 0, p?.y ?? 0, { x: 0, y: 0, w: this.width, h: this.height, wide, split });
  }

  // `treePx` without the write (spec 0068). Kept beside it rather than inlined so the two
  // cannot disagree about the share or the minimum: a press that lands on the tree half and
  // one that lands on the file half have to be divided where the renderer divided them.
  treePxAt(used) {
    const room = Math.max(2 * HALF_MIN, Math.round((this.height || 700) - used));
    const want = this.treeH > 0 ? this.treeH : Math.round(room * TREE_SHARE);
    return Math.round(Math.max(HALF_MIN, Math.min(room - HALF_MIN, want)));
  }


  get code() { return this.doc()?.code ?? null; }
  set code(v) { const d = this.doc(); if (d) d.code = v; }
  get base() { return this.doc()?.base ?? null; }
  set base(v) { const d = this.doc(); if (d) d.base = v; }
  get dirty() { return this.doc()?.dirty ?? false; }
  set dirty(v) { const d = this.doc(); if (d) d.dirty = v; }
  get file() { return this.doc()?.rel ?? null; }
  set file(v) { const d = this.doc(); if (d) d.rel = v; }
  get fileRev() { return this.doc()?.fileRev ?? null; }
  set fileRev(v) { const d = this.doc(); if (d) d.fileRev = v; }
  get md() { return this.doc()?.md ?? null; }
  set md(v) { const d = this.doc(); if (d) d.md = v; }
  get img() { return this.doc()?.img ?? null; }
  set img(v) { const d = this.doc(); if (d) d.img = v; }
  get fileError() { return this.doc()?.error ?? null; }
  set fileError(v) { const d = this.doc(); if (d) d.error = v; }

  init(_props, cx) {
    this.menu = props()?.menu ?? null;
    if (this.menu) return this.initMenu(cx);
    this.tabmenu = props()?.tabmenu ?? null;
    if (this.tabmenu) return this.initTabMenu(cx);
    this.dialog = props()?.dialog ?? null;
    if (this.dialog) return this.initDialog(cx);
    this.confirm = props()?.confirm ?? null;
    if (this.confirm) return this.initConfirm(cx);
    this.ask = props()?.ask ?? null;
    if (this.ask) return this.initAsk(cx);
    this.handle = cx.focus_handle();
    this.scroll = VirtualListScrollHandle.new();
    // The tab strip's horizontal position (spec 0042). A plain `ScrollHandle`, because the
    // strip is a scrolling row of children, not a virtual list: `scroll_to_item(index)`
    // reveals the nth direct child, which is exactly one tab.
    this.tabX = ScrollHandle.new();
    // Each tab's width, measured by its own `on_size_change` (spec 0048). A drag needs them
    // to know where a midpoint is, and `on_size_change` is the only way to learn a layout
    // size — `e.bounds` is in window px and would still need the strip's own offset.
    this.tabW = new Map();
    // The tab being dragged: `{ id, from, grab, x }`, or null. `grab` is how far into the tab
    // the press landed, `x` the pointer in window px at the press.
    this.tabDrag = null;
    // Set when a drag actually reordered, so the click that follows it does not also activate
    // whatever tab the pointer happened to end up over (spec 0048).
    this.tabDragged = false;
    // The tab that must be brought into view on the next render, or null. Set by anything
    // that changes `active` from off-screen — the arrows, a new tab, `Ctrl+W`.
    this.tabScrollTo = null;
    // The diff's own position, so a new file starts at its first line rather than wherever
    // the last one was left.
    this.diffScroll = VirtualListScrollHandle.new();
    // The horizontal scroll area's own position, separate from the list's: the list
    // reports its own width, which is not what the scrollbar measures.
    this.diffX = ScrollHandle.new();
    // The wide view's two panes are real scrollers of their own (spec 0081), so they need the
    // same "start at the first column" a new file gets vertically. Without the handles their
    // position is filed by element id and outlives the file that put them there.
    this.diffLX = ScrollHandle.new();
    this.diffRX = ScrollHandle.new();
    this.config = { ...DEFAULTS };
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem("prefs") ?? "{}"); } catch {}
    this.showHidden = prefs.showHidden ?? true;
    this.showSize = prefs.showSize ?? null;
    // Long lines wrap by default (spec 0041): the shipped panel is 320px, and a horizontal
    // scrollbar on every line over ~40 characters is the worst thing about reading a file
    // there. `w` turns it off, and the choice is remembered.
    this.wrap = prefs.wrap ?? true;
    this.follow = true; this.pinned = null;
    this.view = VIEWS.some(([v]) => v === prefs.view) ? prefs.view : "tree";
    this.saved = new Map(); this.flashes = new Map(); this.bashStarts = new Map(); this.recent = [];
    this.sizes = new Map(); this.sizing = new Set(); this.visible = [];
    // Folders whose file sizes have already been read, so the pass runs once each.
    this.sizedDirs = new Set();
    this.chip = null; this.branchFlash = null; this.width = 320; this.query = ""; this.hits = null; this.searchSeq = 0;
    // Drafts (spec 0027). `draftAt` is the path whose text is waiting for the debounce to
    // run out; `draftTimer` is that timer, so typing again resets it instead of queueing a
    // second write. `conflict` holds the three-answer prompt's state: { rel, mine, theirs }.
    this.draftAt = null; this.draftTimer = null; this.conflict = null;
    // A run of closes in progress (spec 0042): { files, asked }. Null when nothing is being
    // closed. Rebuilt per mount rather than carried: it holds document objects and a dialog
    // that belonged to the previous mount.
    this.closing = null;
    // Open files (spec 0028). `docs` is strip order, `active` the id of the one shown; the
    // fields the rest of the view reads (`code`, `base`, `dirty`, `file`, `fileRev`, `md`,
    // `img`, `fileError`) are accessors onto the active document.
    //
    // The host mounts the panel twice at start, ~1.5 s apart (measured), and **a re-mount is a
    // new `this`** (measured: four mounts in one start). So the documents live on `globalThis`,
    // keyed by this mod, and are carried across rather than emptied — an image opened in that
    // window was read, drawn and dropped by the second mount (spec 0035). `EditorState` is not
    // rebuilt, which is the point: the caret, selection and undo history survive. Focus and
    // scroll handles *are* rebuilt below, because they are bound to the mount that made them.
    const carried = globalThis.__filetreeDocs;
    const again = Array.isArray(carried);
    // A fresh id per mount, so `rehydrate` can tell an editor this mount built from one an
    // earlier script instance built. Counted on `globalThis` because a re-mount is a new
    // `this` and this counter has to keep rising across them (spec 0040).
    this.mountId = globalThis.__filetreeMount = (globalThis.__filetreeMount ?? 0) + 1;
    this.docs = again ? carried : [];
    this.active = again ? (globalThis.__filetreeActive ?? null) : null;
    // The next mount reads these back. Assigned here rather than at each mutation so there is
    // one place that decides what survives a mount.
    globalThis.__filetreeDocs = this.docs;
    // One undoable change, kept on `globalThis` because a mount is not a boundary for it —
    // the request is about the folder, and remounting must not lose it (spec 0055 item 3).
    // `null` means there is nothing to take back. Cleared when the folder shown changes.
    this.undo = globalThis.__filetreeUndo ?? null;
    // Find in the open file (spec 0029). `findOpen` is whether the bar is drawn; `find` holds
    // the query, its options, the matches and which one is current.
    //
    // **Always**, not only on a first mount (spec 0036). This used to sit inside the `again`
    // check on the theory that it belongs to the document, but it does not: it holds match
    // offsets into an `EditorState` that is rebuilt on every mount, so carrying it across
    // would be stale. Worse, skipping it left `this.find` **undefined** on every mount after
    // the first, and `afterClose()` opens with `this.find.matches = []` — so closing the last
    // tab threw `cannot set property 'matches' of undefined` *before* `cx.notify()`, and the
    // panel sat on a stale frame until some timer happened to redraw it. Measured: the next
    // frame arrived 8068 ms later.
    this.findOpen = false; this.findReplace = false; this.findTyping = false;
    this.find = { query: "", to: "", cs: false, word: false, regex: false, matches: [], at: -1, error: null, count: 0 };
    this.findInput = null; this.replaceInput = null;
    // The rendered Markdown view's selection, reported by `on_selection_change` (spec 0068).
    // `null` means "nothing selected"; a document switch clears it, because it describes
    // what is on screen and the screen has changed.
    this.mdSel = null;
    // The Changes view's split: which section is folded, and how tall the diff was dragged.
    // The diff's height is a number of pixels the person set; 0 means "automatic", where the
    // list and the diff share what is left.
    this.folded = { history: false, work: false, diff: false };
    // Folders of the working tree's file tree that are collapsed. Separate from `folded`
    // because these are per-folder and there can be any number of them.
    this.closedWork = new Set();
    // `diffH` is 0 until the bar is dragged; the diff's height is then the room the list
    // leaves. `height` is the panel's own height, recorded from layout because a drag has
    // to start from the height on screen rather than a guess.
    this.diffH = 0; this.diffDrag = null; this.height = 0;
    // The tree/file split (spec 0031). `treeH` is 0 until the bar is dragged, meaning "the
    // automatic share"; `bodyH` is the measured height of the split's own box, because the
    // clamp needs a real number and every derivation of it (header + strip + find bar) was
    // one row out on some panel.
    this.treeH = 0; this.treeDrag = null; this.bodyH = 0;
    // The row being dragged onto a folder (spec 0061). `rowDrag` is the press, with the row's
    // key and where the pointer went down; `rowAim` is the folder it would land in, or null.
    // Both live on the panel and not on a row: `v_virtual_list`'s renderer refuses handlers.
    this.rowDrag = null; this.rowAim = null;
    // The history's page size and its scope. `logScope.all` reads every branch and tag,
    // `remotes` adds the remote-tracking branches; both persist, because wanting all
    // branches is not a per-session mood.
    this.logLimit = LOG_PAGE; this.moreAsked = 0;
    this.logScope = { all: Boolean(prefs.logAll) };
    this.seenAt = Date.now() - 2000; this.seenPreview = shared(`${NAME}.preview`)?.n ?? 0; this.seenView = shared(`${NAME}.view`)?.n ?? 0; this.seenCreated = shared(`${NAME}.created`)?.n ?? 0; this.seenDeleted = shared(`${NAME}.deleted`)?.n ?? 0; this.seenDiscarded = shared(`${NAME}.discarded`)?.n ?? 0; this.seenGitMenu = shared(`${NAME}.gitmenu`)?.n ?? 0; this.seenClip = shared(`${NAME}.clip`)?.n ?? 0; this.seenRename = shared(`${NAME}.rename`)?.n ?? 0; this.seenPaste = shared(`${NAME}.paste`)?.n ?? 0; this.seenDuplicate = shared(`${NAME}.duplicate`)?.n ?? 0; this.seenDiff = shared(`${NAME}.diff`)?.n ?? 0; this.seenAdd = shared(`${NAME}.addfiles`)?.n ?? 0; this.seenRenamed = shared(`${NAME}.renamed`)?.n ?? 0; this.seenTabMenu = shared(`${NAME}.tabmenu`)?.n ?? 0; this.seenAnswer = shared(`${NAME}.answer`)?.n ?? 0; this.seenTextMenu = shared(`${NAME}.textmenu`)?.n ?? 0;
    this.input = InputState.new({ placeholder: "Filter files" });
    this.input.on("change", (_e, cx) => this.search(this.input.value(), cx));
    this.input.on("submit", (_e, cx) => this.jump(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    // The Changes view's commit message: Enter in it commits, and it keeps its own value
    // on the state rather than on the input, so a re-render cannot lose a half-typed line.
    this.commitInput = InputState.new({ placeholder: "Commit message" });
    this.commitInput.on("change", (_e, cx) => {
      this.chg.msg = this.commitInput.value();
      // The message outlives the view (spec 0074). `setView` and `reset` rebuild `chg`, so a
      // half-written message was lost by pressing `2` twice — measured. A few hundred bytes
      // per folder, so it is written on every change rather than debounced, and it is not a
      // file draft: it does not go in the draft table or its 40-entry cap.
      if (this.root) { try { localStorage.setItem(msgKey(this.root, this.on), this.chg.msg); } catch {} }
      cx.notify();
    });
    this.commitInput.on("submit", (_e, cx) => { this.commit(cx); this.handle.focus(); cx.notify(); });
    this.commitInput.on("focus", (_e, cx) => { this.commitTyping = true; cx.notify(); });
    this.commitInput.on("blur", (_e, cx) => { this.commitTyping = false; cx.notify(); });
    // A first mount starts with no folder and nothing open. A re-mount already has a folder
    // and may have documents, so it re-reads that folder with `keepDocs` rather than going
    // back to `null` — which is what dropped an image opened during the start (spec 0035).
    if (!again) this.reset(null, null);
    else if (this.root) this.reset(this.root, this.on, true);
    // A carried document's editor died with the mount that made it (spec 0040), so it is
    // rebuilt here — in `init`, which is where `EditorState.new` belongs — rather than on a
    // later frame: the very first `render` must not hand the host a released state.
    if (again) this.rehydrate(cx);
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${appHome()}/mods/${MOD}/config.json`);
        if (text) this.config = { ...DEFAULTS, ...JSON.parse(text) };
      } catch (e) { notify({ title: "filetree: config.json is invalid", body: String(e), level: "warning", timeout: 4000 }); }
      this.showSize ??= this.config.column === "size";
      cx.notify();
    });
    this.watchActivity(cx);
    // keys.json can reach this copy: "save", "edit", "reload", "close", and the four chords
    // spec 0051 added — "next-change"/"prev-change" (Alt+F3 / Alt+Shift+F3) and
    // "find-next"/"find-prev" (Ctrl+G / Ctrl+Shift+G). Those four arrive here rather than at
    // `key()` on purpose: the route does not depend on the focus path at all, so a chord works
    // whether or not the editor has the keyboard. Measured before the binding was written:
    // `ctrl-g` and `alt-f3` both reached this loop.
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "save") this.save(cx);
        else if (c === "edit") this.edit(cx);
        else if (c === "reload") { if (this.file) this.show(this.file, cx, false, false, this.fileRev); }
        else if (c === "close") this.requestClose(cx);
        else if (c === "next-change") this.stepMark(1, cx);
        else if (c === "prev-change") this.stepMark(-1, cx);
        else if (c === "find-next") this.stepFind(1, cx);
        else if (c === "find-prev") this.stepFind(-1, cx);
        else if (c === "next-same") this.selectNextSame(cx);
        // The three network commands (spec 0078). They arrive here rather than at `key()` for the
        // reason every command does: the route does not depend on the focus path. `herdr-app do
        // filetree-pro.fetch` is how they are verified, before any button exists (spec 0079).
        else if (c === "fetch" || c === "pull" || c === "push") this.net(c, cx);
        // Reveal in tree (spec 0065): open the folders and put the cursor on the open file.
        else if (c === "reveal") this.revealFile(null, cx);
        // Spec 0054. `focus` arrives when `pane.go` moves onto this panel, and it is the
        // other half of `"focusable": true` — without it the pane takes the keyboard and
        // hands it to nobody, so every keystroke is swallowed.
        //
        // `editing = false` is deliberate: arriving by keyboard means the tree has the
        // keyboard, not the editor. `e` still puts the caret in the text.
        else if (c === "focus") { this.handle.focus(); this.editing = false; }
        // The two spec 0054 commands that are reachable by name as well as by chord. Both
        // are guarded by the same things their `key()` route is: a Markdown file that is
        // editable for the five commands, any editor for the link.
        else if (c === "strike" || c === "link" || c === "bullets" || c === "numbers" || c === "tasks") this.editCommand(c, cx);
        else if (c === "open-link") this.openLink(cx);
        cx.notify();
      }
    });
    // The 10-second read is a git process plus one per open folder, and it used to run whether
    // or not anyone could see the answer. `window()?.visible` is false when the window is
    // minimised or hidden on Windows (measured; documented as the thing to check from a timer).
    // The one-second `tick` keeps running: it is pure JS and is what makes the panel look alive
    // the moment the window comes back.
    cx.timer.every(10000, (cx) => { if (window()?.visible === false) return; this.refresh(cx); });
    cx.timer.every(1000, (cx) => this.tick(cx));
  }

  savePrefs() {
    try { localStorage.setItem("prefs", JSON.stringify({ showHidden: this.showHidden, showSize: this.showSize, view: this.view, logAll: this.logScope?.all ?? false, wrap: this.wrap })); } catch {}
  }

  setView(view, cx) {
    if (view === this.view) return;
    this.view = view;
    this.savePrefs();
    this.hits = null; this.searchSeq++;
    this.cursor = ""; this.marks = new Set();
    if (view === "tree" && this.query.trim()) this.search(this.query, cx);
    // The Changes view draws from its own read; ask for it the first time it is shown.
    // The log comes with it only when its fold is open: while folded, the open will read it
    // (issue #5), and a `git log` nobody can see is a process launch with no reader.
    if (view === "changes" && this.root) {
      this.readChanges(cx);
      if (!this.folded.history) this.readLog(cx);
    }
    this.scrollTo = this.cursor || null;
    cx.notify();
  }

  // ── the folder shown ─────────────────────────────────────────────────────────────────
  // One undoable change, or none (spec 0055 item 3). It lives on `globalThis` because the
  // request belongs to the folder rather than to a mount: `sync` remounts the panel on a
  // dozen triggers, and an undo that vanished on the next frame would be worse than none.
  //
  // A single slot, not a stack. An undo stack of file moves is a different feature, and the
  // rule that makes one slot honest is the one upstream uses: after a second change, the
  // first is no longer the last and nothing can take it back.
  setUndo(entry) {
    this.undo = entry;
    globalThis.__filetreeUndo = entry;
  }

  // Takes back the last change in this folder: a `trash` restores from the Recycle Bin, a
  // `move` moves back. `UNDO_FOR` bounds how long the offer stands — a bin entry can be
  // emptied, and an undo that fails minutes later is worse than one that is not offered.
  undoLast(cx) {
    const u = this.undo;
    if (!u || u.root !== this.root || u.on !== this.on) {
      notify({ title: "Nothing to undo", body: "The last change in this folder is gone from the list", level: "info", timeout: 1800 });
      return;
    }
    if (Date.now() - u.at > UNDO_FOR) {
      this.setUndo(null);
      notify({ title: "Too late to undo", body: "Undo only reaches back a few minutes", level: "info", timeout: 2200 });
      return;
    }
    if (u.kind === "trash" && !windows(u.on)) {
      // There is no bin to restore from on the other branches, and `removePath` deletes for
      // good on a remote folder, so an undo request is refused rather than faked.
      this.setUndo(null);
      notify({ title: "Nothing to undo", body: "Only the Recycle Bin can take a delete back", level: "info", timeout: 2200 });
      return;
    }
    const ctx = this.ctx;
    // Spent before the work: one change, one undo, whether or not the restore then succeeds.
    // Leaving it in place after a failure would offer the same request again, which reads as
    // a broken key rather than as a refused one.
    this.setUndo(null);
    cx.spawn(async (cx) => {
      const failed = [];
      if (u.kind === "git") {
        // A discarded file is a stash (spec 0074). `stash pop` takes `stash@{n}`, never a sha,
        // so each sha is resolved against the list as it is now — anything stashed since then
        // has shifted the indexes. One pop per stash: a multi-file discard is one entry.
        const list = await exec("git", [...READ, "stash", "list", "--format=%H %gd"], { cwd: u.root, on: u.on });
        for (const sha of [...new Set(u.items.map((it) => it.sha))]) {
          const ref = list.code === 0 ? stashRef(sha, list.stdout) : null;
          const names = u.items.filter((it) => it.sha === sha).map((it) => it.rel);
          if (!ref) { failed.push(`${names.join(", ")}: that stash is gone`); continue; }
          // `--index` restores the staged half too (spec 0074). Without it a discarded `MM`
          // file comes back as ` M`: the text is right but the index is empty, so "undo"
          // leaves the file looking different from before the discard. Measured: plain `pop`
          // gave ` M`, `pop --index` gave `MM`.
          const r = await exec("git", [...READ, "stash", "pop", "--index", ref], { cwd: u.root, on: u.on });
          if (r.code !== 0) failed.push(`${names.join(", ")}: ${(r.stderr || r.stdout).trim()}`);
        }
      } else if (u.kind === "trash") {
        for (const it of u.items) {
          const why = await restoreBinned(it.bin, it.abs, u.on).catch((e) => String(e?.message ?? e));
          if (why) failed.push(`${it.rel}: ${why}`);
        }
      } else {
        // A move is undone by moving each path from where it is **now** back to where it
        // **was**, in one process. `now`/`was` rather than from/to: the first version had the
        // two swapped, so an undo of a rename renamed the file onto itself.
        const back = u.items.map((it) => ({ abs: it.now, dest: it.was }));
        const why = await movePaths(back, u.on).catch((e) => new Map([[u.items[0]?.now, String(e?.message ?? e)]]));
        for (const it of u.items) {
          const error = why.get(it.now);
          if (error !== undefined) failed.push(`${it.rel}: ${error}`);
        }
      }
      if (!this.current(ctx)) return;
      // The tree is re-read from disk rather than patched: a restore puts a whole subtree
      // back, and the listing that came with it is not something this side can invent.
      this.entries.clear();
      this.refresh(cx);
      if (failed.length) {
        notify({ title: "Could not undo", body: failed.slice(0, 3).join(" · "), level: "error", timeout: 5000 });
        return;
      }
      const one = u.items[0];
      notify({
        title: u.items.length === 1 ? `Restored ${one.rel}` : `Restored ${u.items.length} items`,
        body: u.items.length === 1 ? "" : u.items.slice(0, 3).map((it) => it.rel).join(", "),
        level: "info", timeout: 1800,
      });
    });
  }

  wanted() {
    const loc = location();
    if (!this.follow && this.pinned) return { root: this.pinned, on: this.pinnedOn };
    return { root: loc.cwd, on: loc.on };
  }

  // `keepDocs` is for a first folder, not a change of folder (spec 0035): there is no old
  // folder to leave, so there is nothing to release, no draft to file under a path the
  // documents never belonged to, and no find bar to close. Everything else — the entry maps,
  // the git cache, the folder read — is needed either way, which is why this is a flag here
  // rather than a second copy of this method.
  reset(root, on, keepDocs = false) {
    if (!keepDocs) {
      // The draft belongs to the folder being left, and `this.root` is about to change, so it
      // is written before the swap — `flushDraft` reads `this.root`/`this.on` to build its
      // key, and doing it after would file the text under the new folder.
      this.flushDraft();
      // Every open document belongs to the folder being left. They are released here, before
      // `this.root` moves, so their drafts are filed under the right folder (spec 0028).
      for (const d of [...this.docs]) { d.code?.release(); }
      // Emptied in place, not replaced (spec 0035). `globalThis.__filetreeDocs` holds this
      // very array so the next mount can pick the documents up; assigning a new `[]` here
      // left the global pointing at the old array while the panel used the new one, and the
      // next mount then restored documents this mount had already closed.
      this.docs.length = 0; this.active = null;
      // The widths belong to the tabs that just closed; a new folder's tabs start unmeasured
      // and the drag refuses to guess (spec 0048).
      this.tabW.clear(); this.tabDrag = null;
      this.afterClose();
    }
    if (this.ctx?.root) this.saved.set(this.ctx.key, { folders: this.folders, cursor: this.cursor });
    const key = JSON.stringify([root, on]), s = this.saved.get(key);
    this.ctx = { key, root, on }; this.root = root; this.on = on;
    // The undo belongs to the folder that was shown. A different folder's paths cannot be
    // taken back from here, and `removePath` deletes for good on another machine anyway
    // (ADR 0005), so the request goes with the folder.
    if (this.undo && (this.undo.root !== root || this.undo.on !== on)) this.setUndo(null);
    this.entries = new Map(); this.folders = new Set(s?.folders); this.pending = new Set();
    // Nested repositories (spec 0059). `repos` maps a tree path to its checkout, or to `null`
    // when git said "not a repository" — the negative answer is cached too, or every expansion
    // would ask again. `nested` holds their marks, keyed the same way.
    this.repos = new Map(); this.nested = new Map();
    this.cursor = s?.cursor ?? ""; this.marks = new Set(); this.anchor = this.cursor; this.pressMods = {}; this.git = emptyGit(); this.index = null; this.hits = null;
    this.chg = emptyChg(); this.log = null;
    // The folder's own commit message comes back (spec 0074). `chg` was just rebuilt, so this
    // is the one place that can restore it; the box is rebuilt by the next render from
    // `this.chg.msg`, which is why the input's value is set here too rather than in `render`.
    if (root) {
      this.chg.msg = msgRead(root, on);
      if (this.commitInput && this.chg.msg) this.commitInput.set_value(this.chg.msg);
      else if (this.commitInput) this.commitInput.set_value("");
    }
    this.sizes = new Map(); this.sizing = new Set(); this.error = null; this.limited = false;
    this.loading = false; this.again = false; this.watched = null; this.scrollTo = this.cursor || null;
    if (this.query) { this.query = ""; this.input?.set_value(""); }
    // `this.root` has already moved, so the old folder's draft is safely stored above. This
    // close only has to drop the editor: `discard` would delete a draft under the *new*
    // folder's key, which is a different file that happens to share the path. Under
    // `keepDocs` there is no editor to drop, and this would be the one line that undid it.
    if (!keepDocs) this.closePreview();
  }
  // Whether an async task's answer still belongs on this copy of the panel. Two ways it does
  // not: the folder changed underneath it, or **the mount that started it is gone**. The host
  // mounts a new view before it tears the old one down, so a task that outlives its mount can
  // still pass the folder test — and a build it does then writes into the shared documents a
  // state the host releases with that mount, which the next frame hands to `Editor.new`
  // ("this editor state has been released", issue #2). The build is finished before the
  // callback's first `cx` use, so the host's own "stop at the next cx" cannot catch it.
  current(ctx) {
    return this.ctx === ctx && this.mountId === globalThis.__filetreeMount;
  }
  // Which folder the panel shows, and when a change of folder throws the documents away
  // (spec 0035).
  //
  // `null` means "no answer yet", not "nowhere": for the first second or two after a start
  // `focused()` is not ready and `location()` alternates between `null` and the real folder.
  // Treating `null` as a folder made every flip a folder change, and `reset()` empties
  // `this.docs` — measured, five resets in one start, so a file opened in that window was
  // drawn once and dropped. An image made it visible because `stageImage` spans a flip
  // (~400 ms); a text file lands between them, which is why it read as "an image flashes
  // away". A folder that goes away is the same case and keeps what is on screen.
  sync(cx) {
    const { root, on } = this.wanted();
    if (root === this.root && on === this.on) return;
    // No answer yet: keep the folder and every open document.
    if (!root) return;
    // The first real answer: take the folder without disturbing what is open. `ctx` has to
    // move too, because `live()` compares `this.ctx === ctx` and a read that started against
    // the null folder would otherwise decide its folder is gone and drop its result.
    if (!this.root) { this.adopt(root, on); this.refresh(cx); return; }
    this.reset(root, on);
    this.refresh(cx);
  }

  // Takes a folder for the first time, leaving the documents alone (spec 0035). It is
  // `reset()` with `keepDocs`, because everything else `reset()` does — rebuilding the entry
  // maps, dropping the git cache, re-reading the folder — is needed here too; only the part
  // that closes documents is wrong, and only because there was no old folder to leave.
  adopt(root, on) {
    this.reset(root, on, true);
  }

  // `dirs` narrows the folder pass to the ones that changed; everything else — git, the
  // Changes view's own read — still runs, because a file appearing can change either.
  // `null` means every open folder, which is what the 10-second tick asks for.
  refresh(cx, dirs = null) {
    if (!this.root) return;
    // A refresh arriving while one is running is queued, and the queue keeps its scope: a
    // narrowed pass must not turn into a whole-tree reload just because it had to wait.
    // `false` means nothing queued, `null` means everything, a Set means those folders.
    if (this.loading) {
      this.again = this.again === null || dirs === null ? null : new Set([...(this.again || []), ...dirs]);
      return;
    }
    const ctx = this.ctx;
    this.loading = true; this.limited = false;
    cx.spawn(async (cx) => {
      try {
        // The History fold is a process of its own (`git log`) and it needs nothing the
        // folder pass or `status` produce. Started here, beside them, it is no longer the
        // third serial process start a refresh pays — on a Defender-scanned machine each one
        // is 1–4 s (issue #5). A folded History is not started at all: only its count is on
        // screen, and that is kept current below, when HEAD moves.
        const logEarly = this.view === "changes" && !this.folded.history;
        if (logEarly) this.readLog(cx);
        const wanted = dirs ? [...dirs] : ["", ...this.folders];
        await Promise.all(wanted.map(async (path) => {
          if (!this.current(ctx)) return;
          try { await this.loadFolder(path, ctx); }
          catch (e) {
            if (!path) throw e;
            this.folders.delete(path); this.entries.delete(path);
          }
        }));
        if (!this.current(ctx)) return;
        await this.readGit(ctx);
        if (!this.current(ctx)) return;
        this.error = null;
        this.watch(cx);
        // The Changes view reads the `git` this pass just produced (spec 0070) — it used to
        // run its own second `status` here, which is the whole reason a refresh in that view
        // cost seven processes. The log is the one read that is not started with the others
        // here: when the History fold is closed, nothing of it is on screen but its count, so
        // it is read only when HEAD (or the scope) says the count can have changed (issue #5).
        // Reading it every 10 s was a process launch for rows nobody could see.
        if (this.view === "changes") {
          this.applyChanges();
          if (!logEarly && this.logIsStale()) this.readLog(cx);
        }
      } catch (e) { if (this.current(ctx)) this.error = String(e?.message ?? e); }
      finally {
        if (this.current(ctx)) {
          this.loading = false;
          if (this.again !== false) { const next = this.again; this.again = false; this.refresh(cx, next); }
        }
        cx.notify();
      }
    });
  }

  async loadFolder(path, ctx) {
    const { entries, more, repo } = await listDir(join(ctx.root, path), ctx.on);
    if (!this.current(ctx) || (path && !this.folders.has(path))) return;
    this.entries.set(path, entries);
    if (more) this.limited = true;
    // This folder is itself a checkout: record it, so `marksFor` can pick it for its own rows
    // (spec 0059). `repo` is free — it came from the `.git` entry the listing already saw.
    if (repo && path) this.repos.set(path, { root: join(ctx.root, path), on: ctx.on });
    // Children that may hold a `.git` are asked **now**, because they are about to be drawn
    // and one process per candidate on the listing itself would be 71 ms each (measured: 20
    // candidates = 1.4 s). They are asked here, once, and the answer is cached either way —
    // a `null` means "asked, not a repository", which is not the same as "not asked".
    const candidates = entries.filter((e) => e.dir && e.maybeRepo && !this.repos.has(path ? `${path}/${e.name}` : e.name));
    if (!candidates.length) return;
    const acx = this.ctx;
    // One process per candidate, in parallel: they are independent `git` calls in different
    // folders, so queueing them buys nothing (spec 0039 measured the same about copies).
    const found = await Promise.all(candidates.map(async (e) => {
      const rel = path ? `${path}/${e.name}` : e.name;
      try {
        const r = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd: join(ctx.root, rel), on: ctx.on });
        const top = String(r.stdout ?? "").trim();
        return [rel, r.code === 0 && top ? { root: top, on: ctx.on } : null];
      } catch { return [rel, null]; }
    }));
    if (!this.current(acx)) return;
    for (const [rel, hit] of found) this.repos.set(rel, hit);
  }

    // Which marks a row belongs to: the nearest ancestor that is a checkout, else the outermost
    // (spec 0059). A walk up the path against `repos` is a handful of `Map` lookups; the
    // alternative, a map of every path to its repository, is a pass over the whole tree per
    // refresh for the same answer.
    //
    // `null` is a real answer — "asked, not a repository" — and stops the walk, because that
    // ancestor is not a checkout. A missing key means "not asked yet" and is skipped, so a
    // folded candidate shows the outer marks until expanded.
  marksFor(rel) {
    for (let r = rel; r; r = dirOf(r)) {
      const hit = this.nested.get(r);
      if (hit) return hit;
    }
    return this.git;
  }

  // The checkout a tree path belongs to, or null. Used by the row to decide whether the outer
  // repository's ignore rule is the whole story about it.
  repoFor(rel) {
    for (let r = rel; r; r = dirOf(r)) {
      if (this.repos.has(r)) return this.repos.get(r);
    }
    return null;
  }

  async readGit(ctx) {
    const g = (args) => exec("git", [...READ, ...args], { cwd: ctx.root, on: ctx.on });
    const git = emptyGit();
        // Two calls at once, not one after another: `status` does not need the toplevel, and the
        // toplevel does not need `status` — only the order they used to be awaited in. Measured
        // through this mod's own `exec`: 189–323 ms serial against 74–81 ms together.
        //
        // The two `rev-parse`s merge into one because they ask the same binary about the same
        // repository. `--show-toplevel --show-prefix --verify -q HEAD` answers the first two in
        // argument order and HEAD last, so line 0 is the toplevel, line 1 the prefix, and a third
        // line exists only when there is a commit. It exits non-zero when HEAD does not resolve
        // *and still prints the toplevel* (measured on an empty repository), so the exit code
        // cannot be the test — the third line is.
    const [top, status] = await Promise.all([
      g(["rev-parse", "--show-toplevel", "--show-prefix", "--verify", "-q", "HEAD"]).catch(() => null),
      // `-uall --ignored=matching` is the merge (spec 0070): the tree used `-unormal
      // --ignored=traditional` and the Changes view ran a **second** `status` with `-uall`.
      // Measured with 5,000 untracked files and an ignored `node_modules`: 43.6 ms against
      // 48.7 + 41.2, with a cheaper parse.
      //
      // `-uall` because the Changes list needs one row per untracked file; the tree only looks
      // status up for paths in `entries`, so extra records change no row. `--ignored=matching`
      // is 0055's closed argument, reopened by the case 0055 named: the modes differ **only at
      // `-uall`**, where `traditional` lists every file in `node_modules` (measured 4,301
      // lines) and `matching` answers one directory line — which is what `isIgnored` walks to.
      g(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=all", "--ignored=matching", "--", "."]).catch(() => null),
    ]);
    // A missing repository fails both, and `git` says so on the first line of neither — the
    // toplevel is empty when it is not one, which is what `git.top` already meant.
    if (top && top.stdout.trim()) {
      const [dir, prefix = "", head = ""] = top.stdout.split("\n");
      git.top = dir.trim(); git.prefix = prefix.trim();
      // The third line is HEAD's sha (spec 0080). It was only used to decide whether a commit
      // exists; keeping it is what lets a write ask "is this still the list you saw?".
      git.head = head.trim();
      if (status?.code === 0) parseStatus(status.stdout, git);
      // `diff HEAD` has to wait for the answer above: on a repository with no commit it
      // fails with `fatal: bad revision 'HEAD'`, so it cannot go out with the other two.
      if (head.trim()) {
        const numstat = await g(["diff", "HEAD", "--numstat", "-z", "--no-renames", "--", "."]);
        if (numstat.code === 0) parseNumstat(numstat.stdout, git);
      } else {
        // No commit yet: staged and unstaged both count, as the stock panel does. This lived
        // in `readChanges` and had to move here when the two reads merged (spec 0070) — the
        // Changes view on a freshly `git init`'d folder still shows line counts.
        const [cached, plain] = await Promise.all([
          g(["diff", "--cached", "--numstat", "-z", "--no-renames"]),
          g(["diff", "--numstat", "-z", "--no-renames"]),
        ]);
        if (cached.code === 0) parseNumstat(cached.stdout, git);
        if (plain.code === 0) parseNumstat(plain.stdout, git);
      }
    }
    // The nested checkouts, in the same pass and in parallel (spec 0059). One `status` per
    // known repository: a checkout that was asked about and answered is read every refresh so
    // a change inside it shows on its own rows. Serial would be 71 ms × the number of
    // checkouts every 10 seconds, which is why this rides along instead of waiting its turn.
    const known = [...this.repos.entries()].filter(([, v]) => v);
    if (known.length) {
      const reads = await Promise.all(known.map(async ([rel, r]) => {
        const inRepo = (args) => exec("git", [...READ, ...args], { cwd: r.root, on: r.on });
        const [st, tp] = await Promise.all([
          inRepo(["status", "--porcelain=v1", "-z", "-b", "--no-renames", "--untracked-files=normal", "--ignored=traditional", "--", "."]).catch(() => null),
          inRepo(["rev-parse", "--show-prefix", "--verify", "-q", "HEAD"]).catch(() => null),
        ]);
        if (!st || st.code !== 0) return [rel, null];
        const g2 = emptyGit();
        g2.top = r.root;
        // `--show-prefix` is the path from the repository root to the folder asked about; for a
        // nested checkout's own root it is empty, and for one asked from its parent it is not.
        g2.prefix = String(tp?.stdout ?? "").split("\n")[0].trim();
        parseStatus(st.stdout, g2);
        const head = String(tp?.stdout ?? "").split("\n").slice(1).join("").trim();
        if (head) {
          const numstat = await inRepo(["diff", "HEAD", "--numstat", "-z", "--no-renames", "--", "."]).catch(() => null);
          if (numstat?.code === 0) parseNumstat(numstat.stdout, g2);
        }
        // **Re-key to the tree.** `parseStatus` answers in paths relative to the checkout's own
        // root (`in.txt`), but a row is addressed from the panel's root (`inner/in.txt`). Without
        // this every nested status was stored under a key no row ever asks for, so the rows drew
        // no marks at all — measured: `nested.get("inner").status.get("in.txt") === "M"` while
        // the row showed nothing.
        return [rel, rekeyMarks(g2, rel)];
      }));
      if (!this.current(ctx)) return;
      this.nested = new Map(reads.filter(([, v]) => v));
    } else this.nested = new Map();
    if (this.current(ctx)) this.git = git;
  }

  watch(cx) {
    if (this.on || this.watched === this.root) return;
    const ctx = this.ctx, root = this.root;
    this.watched = root;
    cx.spawn(async (cx) => {
      try {
        while (this.current(ctx)) {
          const paths = await watchFolder(root);
          if (!this.current(ctx)) return;
          this.changed(paths, cx);
        }
      } catch { if (this.current(ctx)) this.watched = null; }
    });
  }

  changed(paths, cx) {
    const now = Date.now();
    this.recent = this.recent.filter((r) => now - r.at < 15000);
    this.recent.push({ at: now, paths });
    // Only the folders that actually changed are re-listed. The watch already names the
    // paths, and reloading every open folder because one file appeared was most of the
    // stutter: five folders meant five process launches on every edit.
    const dirs = new Set([""]);
    let structural = false;
    for (const abs of paths) {
      const rel = relTo(this.root, abs);
      if (rel === null || rel === ".git" || rel.startsWith(".git/")) continue;
      structural = true;
      for (const d of [...ancestors(rel), ""]) this.sizes.delete(d);
      // The folder holding the changed path, and the path itself if it is a folder whose
      // listing is open. `dirOf` gives "" for a top-level entry, which is always reloaded.
      const dir = dirOf(rel);
      if (this.folders.has(dir) || dir === "") dirs.add(dir);
      if (this.folders.has(rel)) dirs.add(rel);
      // A size pass already done for that folder is stale now.
      this.sizedDirs.delete(dir);
    }
    if (structural && !this.query) this.index = null;
    this.refresh(cx, dirs);
    // A file that is open here and changed on disk (spec 0043). The folder pass above keeps
    // the tree right; this keeps the *editor* right, which it never did — an agent rewriting
    // an open file left the panel showing the old text with no way to know.
    this.reopenChanged(paths, cx);
  }

  // Re-reads the open documents a watch batch is about. Runs after the folder pass so the
  // tree and the editor agree by the time the frame is drawn.
  reopenChanged(paths, cx) {
    const hits = docsInBatch(this.docs, this.root, paths);
    if (!hits.length) return;
    for (const doc of hits) {
      const rel = doc.rel, ctx = this.ctx;
      // An image is not text: its bytes are re-staged, and the staged name carries the mtime
      // so `image()` draws a new texture (spec 0030, 0043).
      if (doc.img) {
        cx.spawn(async (cx) => {
          try {
            const staged = await this.stageImage(join(ctx.root, rel), rel, ctx);
            if (!this.docs.includes(doc) || this.ctx !== ctx) return;
            doc.img = staged;
          } catch { /* still there but unreadable: the next batch tries again */ }
          cx.notify();
        });
        continue;
      }
      const isMd = doc.md !== null;
      cx.spawn(async (cx) => {
        let text = null;
        try {
          text = await readTextFile(join(ctx.root, rel), { on: ctx.on });
        } catch { return; }
        // The document may have been closed, or the folder changed, while the read was in
        // flight. `cx` after an await is the spawn's own; `this.ctx` is what says "same panel".
        if (!this.docs.includes(doc) || this.ctx !== ctx) return;
        if (text === null) {
          // Deleted: say so and stop. A file that was removed should stay removed unless the
          // person asks for it back.
          if (doc.error === "This file is no longer on disk") return;
          doc.notice = "gone";
          doc.disk = null;
          cx.notify();
          return;
        }
        const verdict = noticeFor(doc, text);
        if (verdict === "reload") this.takeDiskText(doc, text, isMd, cx);
        else if (verdict === "changed") { doc.notice = "changed"; doc.disk = text; cx.notify(); }
        // A document that was "gone" and is back is simply fine again.
        else if (doc.notice === "gone") { doc.notice = null; cx.notify(); }
      });
    }
  }

    // Puts the disk's text into a document without losing more than it has to (spec 0043). A
    // clean document has nothing unsaved, so the text is replaced outright and the caret put
    // back, clamped to the new length. Not `afterProgrammaticEdit`: that writes a draft, and a
    // document that just took the disk's own content has nothing to draft.
  takeDiskText(doc, text, isMd, cx) {
    // The same rules `openDoc` applies, and for the same reasons: a truncated read and a
    // folder on another machine cannot be written back, and `base === null` is how the rest
    // of the panel spells that. A truncated read is also cut short here, or the editor would
    // hold 2 MB of text the file's own read would have refused to show.
    const truncated = text.length > 400000;
    const value = truncated ? text.slice(0, 400000) + "\n… (file truncated)" : text;
    doc.base = truncated || this.on ? null : text;
    doc.dirty = false;
    doc.notice = null;
    doc.disk = null;
    doc.error = null;
    if (isMd) { doc.md = value; cx.notify(); return; }
    if (!doc.code) { doc.text = value; cx.notify(); return; }
    // The caret and the selection survive where they still fit. `set_value` raises no
    // `change` event, so the bookkeeping above is the only record that this happened.
    let range = null;
    try { range = doc.code.selected_range(); } catch { range = null; }
    doc.code.set_value(value);
    doc.text = value;
    if (range) {
      const at = (n) => Math.max(0, Math.min(n, value.length));
      try { doc.code.set_selected_range({ start: at(range.start), end: at(range.end) }); } catch {}
    }
    cx.notify();
  }

  // `Load the file`: the disk wins, and the draft goes with it so reopening does not
  // resurrect it.
  loadDiskText(doc, cx) {
    if (!doc || doc.disk === null) return;
    const text = doc.disk, isMd = doc.md !== null;
    draftDrop(this.root, this.on, doc.rel);
    this.takeDiskText(doc, text, isMd, cx);
    cx.notify();
  }

  // `Keep my text`: the editor's text stays, and the disk's bytes become the new `base`, so
  // the next save replaces what is there instead of being refused as stale. Without this the
  // bar would be a dead end — the file could never be saved again.
  keepMyText(doc, cx) {
    if (!doc || doc.disk === null) return;
    doc.base = doc.disk;
    doc.notice = null;
    doc.disk = null;
    doc.dirty = doc.text !== doc.base;
    // The draft belongs to the active document (`queueDraft` reads `this.file`), and this bar
    // is only ever drawn for the active one — but the document is the source of truth, so the
    // flag is set on it either way and the draft is written only when it is the one on screen.
    if (this.active === doc.id) this.queueDraft(cx);
    cx.notify();
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) { this.folders.delete(folder); this.entries.delete(folder); }
    } else this.open([path], cx);
    cx.notify();
  }

  // Opens folders (and their parents) and loads what they hold.
  open(paths, cx, then) {
    const ctx = this.ctx, todo = [];
    for (const p of paths) for (const d of [...ancestors(p).reverse(), p]) if (d && !this.folders.has(d)) { this.folders.add(d); todo.push(d); }
    cx.spawn(async (cx) => {
      // In parallel, not one after another. Opening `a/b/c` used to wait for `a`, then
      // `a/b`, then `a/b/c` — three process launches in a row. Each load writes into
      // `entries` keyed by its own path and the rows are derived from that map, so the
      // order the loads finish in changes nothing on screen.
      await Promise.all(todo.map(async (d) => {
        if (!this.current(ctx)) return;
        if (this.entries.has(d) || this.pending.has(d)) return;
        this.pending.add(d);
        try { await this.loadFolder(d, ctx); }
        catch { this.folders.delete(d); }
        finally { this.pending.delete(d); }
      }));
            // The task's own `cx`, not the caller's: this callback runs after an `await`, and a
            // `Context` "is valid only for the call that produced it" — anything using the dead one
            // throws "cx is no longer valid". That is why a newly created file opened with its
            // editor never focused: the throw happened inside `focusEditorSoon` and `open`'s spawn
            // swallowed it. So `then` receives the async context, and callers that schedule work
            // must use it.
      if (this.current(ctx)) then?.(cx);
      cx.notify();
    });
  }

  collapseAll(cx) { this.folders = new Set(); for (const k of [...this.entries.keys()]) if (k) this.entries.delete(k); cx.notify(); }

  // ── search ───────────────────────────────────────────────────────────────────────────
  search(query, cx) {
    this.query = query;
    const q = query.trim().toLowerCase();
    // Only the tree searches disk; the Changes list filters its own rows. No folder is a
    // third case: `buildIndex(null)` would walk `null`, and a panel that has not been given
    // one yet is not a panel with no matches.
    if (!q || this.view !== "tree" || !this.root) { this.hits = null; cx.notify(); return; }
    const seq = ++this.searchSeq, ctx = this.ctx;
    this.searching = true;
    cx.spawn(async (cx) => {
      try {
        if (!this.index) {
          const index = await buildIndex(ctx.root, ctx.on);
          if (!this.current(ctx)) return;
          this.index = index;
        }
        if (seq !== this.searchSeq) return;
        const matches = this.index.all.filter((rel) => rel.toLowerCase().includes(q) && (this.showHidden || !rel.split("/").some((s) => s.startsWith("."))));
        const named = matches.filter((rel) => baseOf(rel).toLowerCase().includes(q));
        this.hits = [...new Set([...named, ...matches])].slice(0, FIND_LIMIT);
        this.cursor = this.hits[0] ?? "";
        this.scrollTo = this.cursor;
      } catch (e) { if (seq === this.searchSeq) this.hits = []; this.error = String(e?.message ?? e); }
      finally { if (seq === this.searchSeq) this.searching = false; cx.notify(); }
    });
  }

  clearSearch(cx) {
    this.query = ""; this.hits = null; this.searchSeq++;
    this.input.set_value("");
    cx.notify();
  }

  jump(cx) {
    if (this.view !== "tree") {
      const first = this.rows().find((r) => r.rel === this.cursor) ?? this.rows()[0];
      if (first) { this.cursor = first.rel; this.handle.focus(); this.openFile(first.rel, cx); }
      return;
    }
    const target = this.hits?.includes(this.cursor) ? this.cursor : this.hits?.[0];
    this.clearSearch(cx);
    if (!target) return;
    this.cursor = target;
    this.handle.focus();
    this.open(ancestors(target), cx, () => { this.scrollTo = target; });
  }

  // What Cut / Copy should act on: the marks when there are any, otherwise the row under
  // the cursor. Same rule the right-click menu uses, so the two never disagree.
  targets() {
    const byRel = new Map(this.rows().map((r) => [r.rel, r]));
    const list = this.marks.size
      ? [...this.marks].map((p) => ({ rel: p, dir: Boolean(byRel.get(p)?.e?.dir) }))
      : this.cursor && byRel.has(this.cursor) ? [{ rel: this.cursor, dir: Boolean(byRel.get(this.cursor).e?.dir) }] : [];
    return list;
  }

  // Where a Paste with no file open goes: into the folder under the cursor, or beside the
  // file under it. A paste with the editor open goes into that file's folder, which the
  // caller computes from `this.file`.
  folderForPaste() {
    const row = this.rows().find((r) => r.rel === this.cursor);
    return row ? (row.e.dir ? row.rel : dirOf(row.rel)) : "";
  }

  // ── rows ─────────────────────────────────────────────────────────────────────────────
  rows() {
    const out = [], q = this.query.trim().toLowerCase();
    if (this.view === "changes") return this.changeRowsFiltered(q);
    if (this.hits) {
      const keep = new Set(), kids = new Map(), dirs = this.index?.dirs ?? new Set();
      for (const h of this.hits) { keep.add(h); for (const a of ancestors(h)) keep.add(a); }
      for (const rel of keep) { const p = dirOf(rel); if (!kids.has(p)) kids.set(p, []); kids.get(p).push(rel); }
      const entryOf = (rel) => this.entries.get(dirOf(rel))?.find((e) => e.name === baseOf(rel)) ?? { name: baseOf(rel), dir: dirs.has(rel), size: null };
      const walk = (p, depth) => {
        const list = (kids.get(p) ?? []).sort((a, b) => Number(dirs.has(b)) - Number(dirs.has(a)) || collator.compare(baseOf(a), baseOf(b)));
        for (const rel of list) { const e = entryOf(rel); out.push({ rel, e, depth, open: kids.has(rel) }); if (kids.has(rel)) walk(rel, depth + 1); }
      };
      walk("", 0);
      return out;
    }
    const walk = (prefix, depth) => {
      for (const e of this.entries.get(prefix) ?? []) {
        if (!this.showHidden && e.name.startsWith(".")) continue;
        const rel = prefix ? `${prefix}/${e.name}` : e.name, open = e.dir && this.folders.has(rel);
        out.push({ rel, e, depth, open });
        if (open && depth < 40) walk(rel, depth + 1);
      }
    };
    walk("", 0);
    return out;
  }

  // `g` is the marks to ask — the nearest checkout's, not always the outer one (spec 0059).
  // The walk stops at the first repository boundary, because an outer repository's ignore
  // rules do not apply inside a nested checkout: `node_modules` is ignored by the outer
  // repository, and a vendored package's own `build/` may be ignored by its own.
  isIgnored(rel, g = this.git) {
    if (!g.ignored.size) return false;
    for (let r = rel; r; r = dirOf(r)) {
      if (g.ignored.has(r)) return true;
      if (r !== rel && this.repos.get(r)) return false;
    }
    return false;
  }

  // ── Changes ─────────────────────────────────────────────────────────────────────────
    // The rows the Changes view draws, filtered by the search box.
  changeRowsFiltered(q) {
        // The history and the working tree are two folds of one list, not two modes: a commit is
        // read while the changes stay in sight. A fold's header is always a row, so the list is
        // never empty, and folding filters this array rather than re-rendering.
        //
        // The working tree comes first — it is what the tab is opened for, and the commit box is
        // below it. Git Graph draws it as a row on top of HEAD for the same reason.
    const out = [];
    const log = this.chg.log, commit = this.chg.commit;
    // One commit opened: the History fold holds its files instead of the log, so its own
    // header is the way back, and the working tree stays above it.
    const hist = commit ? (commit.files ?? []).filter((f) => !q || f.rel.toLowerCase().includes(q)) : log;
    // The fold's title carries the scope: a 20px button's on-state is easy to miss, and
    // the header is where the consequence (what these rows are) is read.
    const scopeNote = !commit && this.logScope?.all ? "all" : "";

    // ── the working tree ──
    const all = changeRows(this.git);
    const shown = q ? all.filter((r) => r.rel.toLowerCase().includes(q)) : all;
    out.push({ key: "fold:work", fold: "work", count: shown.length, title: "Working tree", e: { name: "", dir: false } });
    if (!this.folded.work) out.push(...workTree(shown, this.closedWork));

    // ── the history ──
    out.push({
      key: "fold:history", fold: "history", e: { name: "", dir: false },
      count: commit ? (commit.files ? hist.length : null) : log?.length ?? null,
      title: commit ? `Commit ${commit.sha.slice(0, 7)}` : "History",
      scope: scopeNote,
    });
    if (!this.folded.history && hist) {
      if (commit) {
        for (const f of hist) out.push({ key: `cf:${f.rel}`, rel: f.rel, letter: f.letter, add: f.add, del: f.del, commitFile: true, e: { name: baseOf(f.rel), dir: false } });
      } else {
        // The working tree as a pseudo-commit on top of HEAD, the way Git Graph draws it:
        // one dashed row saying the changes hang off this commit, not off nothing.
        const dirty = (this.git.xy?.size ?? 0);
        if (dirty && !q) {
          const head = hist[0]?.sha ?? "";
          out.push({
            key: "c:*", rel: "*", at: -1, dirty: true,
            commit: { sha: "*", parents: head ? [head] : [], uncommitted: true, dashed: true,
              subject: `Uncommitted changes (${dirty})`, author: "", when: "", refs: [] },
            e: { name: "Uncommitted changes", dir: false },
          });
        }
        for (const [i, c] of hist.entries()) {
          if (q && !`${c.subject} ${c.sha} ${c.author}`.toLowerCase().includes(q)) continue;
          out.push({ key: `c:${c.sha}`, rel: c.sha, commit: c, at: i, e: { name: c.subject, dir: false } });
        }
      }
    }
    // More commits, if the last read filled its page. A row rather than a button above the
    // list: it sits where the reading stops, which is where the next page is wanted.
    if (!commit && !this.folded.history && !q && this.chg.hasMore) {
      out.push({ key: "log:more", more: true, e: { name: "", dir: false } });
    }
    return out;
  }

  // Re-reads the working tree's status for the Changes view. The tree's own read is
  // cheap and skips ignored files; this one needs both status letters and the untracked
  // list whole, so it is a second `git status` with the flags that give them.
  // The Changes view's own read. Since spec 0070 it is **not** a second `git status`:
  // `readGit` asks for `-uall --ignored=matching`, which answers both views, so this calls
  // that one read and then only applies the answer. A refresh in this view used to cost seven
  // processes (two of them the same `status`); it now costs four.
  //
  // The `cx.spawn` stays: callers use `then` as "the data is here now" — the stage/unstage
  // path rebuilds the marks in it — and running it synchronously would reorder a notify
  // against a selection rebuild.
  readChanges(cx, then) {
    if (!this.root) return;
    const ctx = this.ctx;
    cx.spawn(async (cx) => {
      try {
        await this.readGit(ctx);
        if (!this.current(ctx)) return;
        this.applyChanges();
        if (then) then();
      } catch (e) {
        if (this.current(ctx)) this.chg = { ...this.chg, error: String(e?.message ?? e) };
      } finally { if (this.current(ctx)) cx.notify(); }
    });
  }

  // Puts `this.git` in front of the Changes view: nothing is read here, so a caller that
  // already holds a fresh `git` (the refresh pass, which reads once for both views) can use
  // it without paying for the read again.
  //
  // **A read does not clear a write's error** (spec 0078). This used to answer `error: null`
  // unconditionally, so every failure — a refused commit, a rejected push — vanished on the next
  // 10-second refresh, which is the one moment it had not been read yet. A network command makes
  // that much worse: it can take 20 seconds, and the person is looking away while it runs. So a
  // *read* leaves the error alone; only the next write (or `chg.error = null` by hand) clears it.
  applyChanges() {
    if (!this.git.top) { this.chg = { ...emptyChg(), error: "Not a git repository" }; return false; }
    return true;
  }

  // Shows one row's diff below the list. A staged row diffs the index, an unstaged one
  // the working tree, so "MM" reads differently under each section, as it should.
  // A new diff starts at its first line and first column (spec 0081). The vertical list
  // needed this from the start; the horizontal scrollers need it for the same reason — their
  // position is filed by element id, so opening a file after scrolling a long line would show
  // the new one already scrolled.
  resetDiffScroll() {
    // `?.` because a test builds a `view` without `init()`: production always has the four
    // handles, and optional chaining keeps this callable on its own (same reason as
    // `this.git?.head` in `staleReason`).
    this.diffScroll?.scroll_to_item(0, "top");
    this.diffX?.scroll_to_item(0);
    this.diffLX?.scroll_to_item(0);
    this.diffRX?.scroll_to_item(0);
  }

  showDiff(row, cx) {
    if (!row || row.header || !this.root || !cx) return;
    const ctx = this.ctx, rel = row.rel, staged = row.section === "staged";
    this.chg = { ...this.chg, diffOf: row.key, diff: [], diffNote: null };
    this.resetDiffScroll();
    cx.spawn(async (cx) => {
      try {
        let lines;
        // The note that goes under the diff. Set by the conflict branch, which has to say which
        // two stages are on screen; every other branch leaves it `null`.
        let note = null;
        if (row.xy === "??") {
          const text = await readTextFile(join(ctx.root, rel), { on: ctx.on }).catch(() => null);
          if (text === null) lines = ["Cannot read this file (binary, too large, or unreadable)"];
          else if (text.includes("\0")) lines = ["Binary file · no text diff"];
          else lines = [`@@ -0,0 +1,${text.split("\n").length} @@`, ...text.slice(0, 400000).replace(/\n$/, "").split("\n").slice(0, 1200).map((l) => `+${l}`)];
        } else if (row.section === "conflict") {
          // A conflicted file has no meaningful `git diff -- <path>`: on an unmerged path git
          // answers a **combined** diff (`@@@ -1,1 -1,1 +1,5 @@@`, lines prefixed `++`), and
          // `diffRows` reads `@@` and one status character — so every hunk header fell through
          // as plain text and `++<<<<<<< HEAD` became a `+` row with a literal `+` in it
          // (measured). The two sides worth comparing are stage 2 (ours) and stage 3 (theirs),
          // or the base against whichever side survived when one was deleted (spec 0077).
          //
          // `:2:` / `:3:` are revision syntax, not pathspecs, so `[1]` in a file name needs no
          // `LITERAL` — measured on `a[1].txt`, same answer with and without the flag.
          const merged = await exec("git", [...READ, "ls-files", "--unmerged", "--", rel], { cwd: ctx.root, on: ctx.on });
          const pair = merged.code === 0 ? conflictPair(stagesOf(merged.stdout, rel)) : null;
          if (!pair) {
            lines = ["Both sides deleted this file · nothing left to compare"];
          } else {
            const r = await exec("git", [...READ, "diff", "--no-ext-diff", "--no-textconv", "--no-color",
              `${pair[0]}${rel}`, `${pair[1]}${rel}`], { cwd: ctx.root, on: ctx.on });
            if (r.code !== 0) throw new Error(gitWords(r.stderr, r.stdout, "Cannot read this conflict"));
            const all = r.stdout.replace(/\n$/, "").split("\n");
            const at = all.findIndex((l) => l.startsWith("@@"));
            // The header names the two blobs, not the file, so it is dropped: what a person
            // wants is "ours on the left, theirs on the right", and the note says which is which.
            lines = at < 0 ? ["Both sides are identical"] : all.slice(at);
            if (at >= 0) note = `ours ${pair[0]} ← → theirs ${pair[1]}`;
          }
        } else {
          const args = [...READ, LITERAL, "diff", ...(staged ? ["--cached"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", rel];
          const r = await exec("git", args, { cwd: ctx.root, on: ctx.on });
          if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim());
          const all = r.stdout.replace(/\n$/, "").split("\n");
          const at = all.findIndex((l) => l.startsWith("@@"));
          lines = at < 0 ? [staged ? "Nothing staged for this file" : "No text diff available"] : all.slice(at);
        }
        if (!this.current(ctx) || this.chg.diffOf !== row.key) return;
        const cut = lines.slice(0, 1500).map((l) => (l.length > 4000 ? l.slice(0, 4000) + "… (line truncated)" : l));
        this.chg = { ...this.chg, diff: diffRows(cut),
          diffNote: lines.length > 1500 ? `First 1,500 of ${lines.length} diff lines` : note };
        // Pair the sides here, off the frame, so the first paint of a wide diff finds them
        // ready. `diffSides()` runs an LCS per changed pair; doing it in `render` stalled the
        // frame badly enough that the view was interrupted.
        if (this.chg.diff.length) this.diffSidesFor(this.chg);
      } catch (e) {
        if (this.current(ctx) && this.chg.diffOf === row.key) this.chg = { ...this.chg, diff: [], diffNote: String(e?.message ?? e) };
      } finally { if (this.current(ctx)) cx.notify(); }
    });
  }

  // What a Changes action acts on: every marked row, else the cursor row.
  changeTargets() {
    // Only a changed file can be staged, unstaged or discarded. A folder row, a commit
    // row and the fold titles are all in the same list, so they are filtered out here
    // rather than at each call site.
    const rows = this.rows().filter((r) => !r.header && !r.fold && !r.folder && !r.commit && !r.commitFile && !r.more && !r.dirty && r.section);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const keys = this.marks.size ? [...this.marks] : this.cursor ? [this.cursor] : [];
    return keys.map((k) => byKey.get(k)).filter(Boolean);
  }

    // The rows a given action can actually act on. The selection is not the plan: an untracked
    // file is a legal mark but `git restore --staged` on it fails with "pathspec did not match
    // any file(s) known to git", so one modification plus one new file lit the error strip for
    // a failure that was not the user's. A fully staged row likewise has nothing to add.
    //
    // A file that is both (`MM`) has two rows with two keys: the index half for `unstage`, the
    // working-tree half for `stage`.
  actTargets(kind) {
    const targets = this.changeTargets();
    if (kind === "stage") return targets.filter((r) => r.section === "changed" || r.section === "conflict");
    if (kind === "unstage") return targets.filter((r) => r.section === "staged");
    return targets;
  }

  // `git add`, `git restore --staged`, or a discard. A discard throws work away, so it
  // is the one that asks first; stage and unstage are one keypress and undoable.
  gitAct(kind, cx) {
    if (this.chg.busy) return;
    const targets = this.actTargets(kind);
    // Nothing this action can reach. Saying so once is better than a button that looks
    // broken: pressing "unstage" on a selection of only untracked files is a real thing
    // to do, and it should answer.
    if (!targets.length) {
      const all = this.changeTargets();
      if (all.length) {
        notify({ title: kind === "unstage" ? "Nothing to unstage" : "Nothing to stage",
          body: kind === "unstage" ? "Those files are not in the index" : "Those files are already staged",
          level: "info", timeout: 1800 });
      }
      return;
    }
    if (kind === "discard") {
      const items = targets.map((r) => ({ rel: r.rel, dir: false, link: false, git: r.xy === "??" ? "untracked" : "tracked" }));
      openOverlay({ mod: MOD, kind: "dialog", width: 440, height: 260, props: { confirm: { root: this.root, on: this.on, items, discard: true } } });
      return;
    }
    const ctx = this.ctx;
    this.chg = { ...this.chg, busy: kind };
    cx.spawn(async (cx) => {
      let failed = [];
      try {
        // The list has to still be this repository's (spec 0080). A `git checkout` in a terminal
        // between two 10-second reads makes `r.rel` a same-named file in another history, and
        // staging it there is a change nobody asked for.
        //
        // Reported on its own rather than pushed into `failed`: a refused action is not one file
        // of several that failed, and counting it there would make the "Staged n" toast wrong.
        const stale = await this.staleReason(ctx, false);
        if (stale) {
          if (this.current(ctx)) this.chg = { ...this.chg, busy: null, error: stale };
          return;
        }
        for (const r of targets) {
          // A file that is both staged and changed has to be addressed on its own side:
          // unstaging it from the Changes section would take the staged half away too.
          //
          // `reset -q`, not `restore --staged` (spec 0074): the latter fails before the first
          // commit with "fatal: could not resolve 'HEAD'" (measured, exit 128), which is the
          // state every new project is in. On an `MM` file `reset -q -- f` takes only the
          // index half and keeps the working-tree text — which is what Unstage means.
          //
          // `LITERAL` because `r.rel` is a path someone else named: `a[1].txt` as a pathspec
          // also matches `a1.txt`, so staging one staged both (measured).
          const args = kind === "stage" ? [LITERAL, "add", "--", r.rel] : [LITERAL, "reset", "-q", "--", r.rel];
          const res = await exec("git", [...READ, ...args], { cwd: ctx.root, on: ctx.on });
          if (res.code !== 0) failed.push(`${r.rel}: ${gitWords(res.stderr, res.stdout, "git refused")}`);
        }
      } catch (e) { failed.push(String(e?.message ?? e)); }
      if (!this.current(ctx)) return;
      this.chg = { ...this.chg, busy: null, error: failed.length ? failed.join(" · ") : null };
      const n = targets.length - failed.length;
      if (n) notify({ title: kind === "stage" ? `Staged ${n}` : `Unstaged ${n}`, body: targets.slice(0, 3).map((r) => r.rel).join(", "), level: "info", timeout: 1600 });
      this.readChanges(cx, () => {
                // A row's key is `section:path`, and staging moves the file from `changed:` to
                // `staged:` — so every marked key goes stale the moment the action lands and the
                // selection reads as lost. The cursor was remapped and `marks` was not, which is why
                // marking three files, staging and committing looked like only some were committed.
                //
                // The set follows the file, not the key, and only the side the action produced is
                // kept: staging a file that was also modified leaves the working-tree row unmarked —
                // it is a different change and was not part of the action.
        const want = new Map(targets.map((r) => [r.rel, kind === "stage" ? "staged" : "changed"]));
        const next = new Set();
        for (const row of this.rows()) {
          if (!row.section || row.commitFile) continue;
          if (want.get(row.rel) === row.section) next.add(row.key);
        }
        this.marks = next;
        if (this.cursor && !this.rows().some((r) => r.key === this.cursor)) this.cursor = this.rows().find((r) => r.section)?.key ?? "";
      });
    });
  }

  // Commits what is staged, or everything when nothing is: the stock panel's rule, and
  // the one people expect from a one-line box.
  //
  // **Refuses while git is mid-rebase, -cherry-pick or -revert** (spec 0075, narrowed by 0076).
  // A `git commit` during a rebase swallows the message of the commit being replayed, and
  // `git rebase --continue` then says "Successfully rebased" over it; during a cherry-pick or
  // revert it commits but replaces the message git prepared. All three measured. The panel
  // cannot know which message the person meant, so it hands the decision back.
  //
  // A **merge is not refused**: `MERGE_HEAD` survives resolving and staging the conflict, which
  // is precisely when a merge gets committed, and `git merge --continue` *is* `git commit` —
  // same two-parent commit, same cleared marker (measured). Refusing there would block the
  // correct way to finish a merge.
  //
  // Detached HEAD is refused for a different reason: nothing would point at the new commit, and
  // this panel has no way to make a branch, so the work would look committed and then be
  // unreachable.
  commit(cx) {
    const msg = this.chg.msg.trim();
    if (!msg || !this.root || this.chg.busy) return;
    const ctx = this.ctx;
    this.chg = { ...this.chg, busy: "commit", error: null };
    cx.spawn(async (cx) => {
      try {
        const g = (args) => exec("git", [...READ, ...args], { cwd: ctx.root, on: ctx.on });
        // One process for both questions: `symbolic-ref` answers whether HEAD is a branch, and
        // `--git-path` names the four markers of an operation in progress. `--path-format=
        // absolute` because the panel is not necessarily at the repository root, and in a
        // linked worktree the answer is under `.git/worktrees/<name>/`, not `.git/` (measured).
        const head = await g(["symbolic-ref", "-q", "HEAD"]);
        const paths = await g(["rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD",
          "--git-path", "rebase-merge", "--git-path", "rebase-apply",
          "--git-path", "CHERRY_PICK_HEAD", "--git-path", "REVERT_HEAD"]);
        // `exists()` is async, so the paths are resolved before `busyState` sees them. Handing
        // it the function would have made every repository look busy: a Promise is truthy.
        const markers = paths.code === 0 ? paths.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
        const present = [];
        for (const p of markers) { if (await exists(p).catch(() => false)) present.push(p); }
        const busy = busyState(present);
        if (busy && REFUSED.has(busy)) throw new Error(BUSY_WORDS[busy]);
        if (head.code !== 0) throw new Error("Detached HEAD · nothing would point at this commit · check out a branch first");
        // The list has to still be this repository's, on this branch (spec 0080). `head` is the
        // answer this method already asked for, so the branch half costs nothing; the sha is one
        // `rev-parse`. Two branches pointing at one commit make the sha equal and the branch
        // different, and a commit there would land on the branch nobody was looking at.
        const stale = await this.staleReason(ctx, true, head);
        if (stale) throw new Error(stale);
        const staged = await g(["diff", "--cached", "--name-only"]);
        const anyStaged = staged.code === 0 && staged.stdout.trim().length > 0;
        if (!anyStaged) {
          const add = await g(["add", "-A"]);
          if (add.code !== 0) throw new Error(gitWords(add.stderr, add.stdout, "Cannot stage the changes"));
        }
        const r = await g(["commit", "-m", msg]);
        if (r.code !== 0) throw new Error(gitWords(r.stderr, r.stdout, "Cannot commit"));
        if (!this.current(ctx)) return;
        this.chg = { ...this.chg, msg: "", busy: null, diffOf: null, diff: [] };
        // The message has been used; the stored copy would otherwise come back on the next
        // visit and offer to commit the same thing again (spec 0074).
        msgDrop(ctx.root, ctx.on);
        this.commitInput?.set_value("");
        notify({ title: "Committed", body: msg.split("\n")[0], level: "info", timeout: 2000 });
        this.readChanges(cx);
        this.refresh(cx);
      } catch (e) {
        if (this.current(ctx)) this.chg = { ...this.chg, busy: null, error: String(e?.message ?? e) };
      } finally { if (this.current(ctx)) cx.notify(); }
    });
  }

  // Fetch, pull or push (spec 0078). One method for the three because everything dangerous about
  // them is shared: the credential guard, the timeout, the busy lock, the failure sentence, and
  // the re-read that makes `↑n`/`↓n` true again. Only the arguments and the success sentence
  // differ, and both are pure functions.
  //
  // **The busy lock is checked before anything else and covers the whole command**, including the
  // re-read: two pushes racing would be two connections to the same remote, and the second one's
  // `↑0` would describe a state the first had already changed.
  //
  // **No remote means no process.** `git fetch` in a repository with no remote exits 0 and prints
  // nothing (measured), so running it would be indistinguishable from success — the panel would
  // say "already up to date" about a repository that cannot reach anything.
  // Is the list still describing this repository? (spec 0080)
  //
  // Answers `""` when it is, and the sentence to show when it is not. Two questions, asked
  // separately because git will not answer them together: `--verify` refuses any argument that
  // is not a revision (measured — `--verify -q HEAD --symbolic-full-name HEAD` exits 1 even
  // with a valid HEAD), so the sha and the branch name are two calls.
  //
  // `branch` is only asked by `commit` and `push`: two branches can share a sha, and a commit
  // there lands on the branch the person was not looking at. Stage and discard only care about
  // the history, because their paths are relative to it.
  //
  // `known` lets a caller that already ran `symbolic-ref` hand the answer over instead of
  // paying for it twice — `commit` asks the same question for the detached-HEAD refusal.
  //
  // `this.git` is optional here only so the helper can be tested on its own; production always
  // has one.
  async staleReason(ctx, branch, known = null) {
    const g = (args) => exec("git", [...READ, ...args], { cwd: ctx.root, on: ctx.on });
    const sha = await g(["rev-parse", "--verify", "-q", "HEAD"]);
    const now = sha.code === 0 ? String(sha.stdout ?? "").trim() : "";
    const moved = headMoved(this.git?.head, now);
    if (moved) return moved;
    if (!branch) return "";
    // A full `refs/heads/master` is cut here so the same helper works for a caller that already
    // has one from its own `symbolic-ref`.
    const raw = known ?? (await g(["symbolic-ref", "-q", "HEAD"]));
    const name = raw.code === 0 ? String(raw.stdout ?? "").trim().replace(/^refs\/heads\//, "") : "";
    return branchMoved(this.git?.branch?.head, name);
  }

  net(kind, cx) {
    if (this.chg.busy || !this.root) return;
    const ctx = this.ctx, g = this.git, b = g.branch;
    if (!g.top) { this.chg = { ...this.chg, error: "Not a git repository" }; cx.notify(); return; }
    // A detached HEAD has no branch to pull into or push from, and `git pull` would answer
    // `You are not currently on a branch` — true, and there is nothing the panel can do about it.
    if (!b?.head || b.head === "detached") {
      this.chg = { ...this.chg, error: "Detached HEAD · check out a branch first" };
      cx.notify();
      return;
    }
    this.chg = { ...this.chg, busy: kind, error: null };
    cx.spawn(async (cx) => {
      let claimed = false;
      try {
        // One command per repository across panels (see `NET_LOCK`). Claimed before the first
        // process, released in `finally`, and refused with a sentence rather than silently.
        const other = shared(NET_LOCK);
        if (netTaken(other, ctx.root, ctx.on, Date.now())) throw new Error(`${kind === "fetch" ? "Fetch" : kind === "pull" ? "Pull" : "Push"} already running in another panel`);
        setShared(NET_LOCK, { root: ctx.root, on: ctx.on ?? null, at: Date.now() });
        claimed = true;
        // The branch this list was read on has to still be the checked-out one (spec 0080) —
        // except for a fetch, which only names a remote and is safe from any branch (measured:
        // `git fetch --prune --no-tags origin` exits 0 on a branch with no upstream). Comparing
        // the branch there would refuse the one command that cannot go wrong.
        const stale = await this.staleReason(ctx, kind !== "fetch");
        if (stale) throw new Error(stale);
        const remotes = await exec("git", [...READ, "remote"], { cwd: ctx.root, on: ctx.on });
        if (!this.current(ctx)) return;
        const remote = remoteOf(String(remotes.stdout ?? "").split(/\r?\n/), b.upstream);
        if (!remote) throw new Error("No remote configured");
        // The count before the command, which is what a fast-forward moves and what a push sends.
        const moved = kind === "pull" ? b.behind : kind === "push" ? b.ahead : 0;
        const r = await exec("git", netArgs(kind, { remote, branch: b.head, upstream: b.upstream }),
          { cwd: ctx.root, on: ctx.on, timeout: NET_TIMEOUT });
        if (!this.current(ctx)) return;
        // The exit code is the only test: push writes success to stderr (measured), and a fetch
        // with nothing to say writes nothing at all.
        if (r.code !== 0) {
          const said = netWords(kind, r.stderr, r.stdout);
          const help = netHelp(kind, said);
          throw new Error(help ? `${said} · ${help}` : said);
        }
        this.chg = { ...this.chg, busy: null, error: null };
        // The toast says where the branch now stands, which for a fetch is the only way to know
        // it did anything — the command itself printed nothing.
        const done = () => notify({ title: netDone(kind, this.git.branch, moved), level: "info", timeout: 2400 });
        this.readChanges(cx, done);
        // A pull rewrites files on disk, so the *tree* has to see them without waiting for the
        // 10-second tick. `readChanges` only refreshes the Changes view's own read; this is the
        // other half. Two reads, because they answer two different questions.
        if (kind === "pull") this.refresh(cx);
      } catch (e) {
        if (this.current(ctx)) this.chg = { ...this.chg, busy: null, error: String(e?.message ?? e) };
      } finally {
        // The claim goes even when the command failed, or one refusal would block the folder for
        // a minute. Only the copy that took it releases it: clearing another panel's claim would
        // let a third one start while that one is still running.
        if (claimed) { try { setShared(NET_LOCK, null); } catch (_) {} }
        if (this.current(ctx)) cx.notify();
      }
    });
  }

    // The history, one page at a time.
    //
    // `--branches --tags` are always read: an unmerged branch is what a graph is for, and HEAD
    // alone is a commit list. Remotes are a toggle because a busy remote can double the list.
    // `--all` is deliberately not used — it walks other tools' private refs
    // (`refs/t3/checkpoints/*`) and those show as orphan rows.
    //
    // `-n limit + 1`: the commit past the page is how `hasMore` is known without a second call.
    // `%D` is NUL-free and comma-space separated, so it survives the unit separator.
  readLog(cx) {
    if (!this.root) return;
    const ctx = this.ctx, limit = this.logLimit ?? LOG_PAGE, scope = this.logScope ?? { all: false };
    // The HEAD this process is about to read. Recorded *now*, not when the answer lands: a
    // commit arriving during the read is exactly the case the next refresh must see as
    // changed, or the new row would never appear (issue #5).
    const headAtRead = this.git?.head ?? "";
    cx.spawn(async (cx) => {
      try {
        const args = ["log", "--date-order", "--decorate=full",
          // `--remotes` always rides with `--branches --tags`: it is additive, so it costs
          // nothing on a synced repository and reveals commits on an unsynced one.
          ...(scope.all ? ["--branches", "--tags", "--remotes"] : []),
          // A repository with no commit yet is not a failure (issue #3, spec 0085). `HEAD` is
          // the revision the plain form defaults to, and `--ignore-missing` turns its absence
          // into an empty answer with exit 0; without it git exits 128 and prints
          // "fatal: your current branch 'master' does not have any commits yet", which the
          // error bar then showed as a permanent failure.
          "--ignore-missing", "HEAD",
          "--pretty=%h%x1f%p%x1f%an%x1f%ar%x1f%s%x1f%D", "-n", String(limit + 1)];
        const r = await exec("git", [...READ, ...args], { cwd: ctx.root, on: ctx.on });
        if (!this.current(ctx)) return;
        const rows = r.code === 0 ? r.stdout.split("\n").filter(Boolean).map((line) => {
          const [sha, parents, author, when, subject, refs] = line.split("\x1f");
          return { sha, parents: parentsOf(parents), author, when, subject, refs: parseRefs(refs) };
        }) : [];
        if (!this.current(ctx)) return;
        const hasMore = rows.length > limit;
        const commits = hasMore ? rows.slice(0, limit) : rows;
        // The log is a **read**, so it may report its own failure but must not clear someone
        // else's (spec 0078). `logError` is that own failure: success clears it, and `error`
        // — the last write's — is left alone. They shared one field before, which is why an
        // empty repository's `fatal:` outlived the first commit (issue #3).
        this.chg = {
          ...this.chg, log: commits, hasMore,
          graph: commits.length ? buildGraph(commits) : null, logAt: Date.now(),
          // What this list describes (issue #5). Only a success records the HEAD: a failure
          // leaves `null`, which matches no head, so the next refresh retries instead of
          // treating an empty list as a read history.
          logHead: r.code === 0 ? headAtRead : null, logScopeAll: Boolean(scope.all),
          logError: r.code === 0 ? null : (r.stderr || "").trim(),
        };
      } catch (e) { if (this.current(ctx)) this.chg = { ...this.chg, logError: String(e?.message ?? e), logHead: null }; }
      finally { if (this.current(ctx)) cx.notify(); }
    });
  }

  // Does the cached log still describe `this.git`? (issue #5)
  //
  // A folded History shows only its count, and a count can change only when HEAD or the scope
  // did. The refresh uses this to skip the `git log` it used to pay every 10 seconds for rows
  // nobody could see. The read records the HEAD it started from, so a commit landing during
  // the read reads as a change next time rather than as fresh.
  logIsStale() {
    if (!this.chg.log) return true;
    if (this.chg.logScopeAll !== Boolean(this.logScope?.all)) return true;
    return this.chg.logHead !== (this.git?.head ?? "");
  }

  // The next page: the limit grows and the log is read again. `moreAsked` is set before the
  // read so a scroll that keeps landing on the last row asks once, not once per frame.
  loadMoreLog(cx) {
    if (!this.chg.hasMore || this.moreAsked === (this.logLimit ?? LOG_PAGE)) return;
    this.moreAsked = this.logLimit ?? LOG_PAGE;
    this.logLimit = (this.logLimit ?? LOG_PAGE) + LOG_PAGE;
    this.readLog(cx);
  }

    // One commit's files, its diff, and who wrote it.
    //
    // Three reads go out together: the names, the line counts, and the header. The header is
    // `-s` (no patch), so it costs an object lookup beside the two that matter. `%B` is the raw
    // message; `%P` the full parent shas, kept though the detail block does not draw them.
  showCommit(sha, cx) {
    if (!sha || !this.root) return;
    const ctx = this.ctx;
    // The log stays: a commit is read inside the History fold, so the list it came from
    // is still there when the commit is closed.
    this.chg = { ...this.chg, commit: { sha, files: null, meta: null, diff: [], diffOf: null, diffNote: null } };
    cx.spawn(async (cx) => {
      try {
        const g = (args) => exec("git", [...READ, ...args], { cwd: ctx.root, on: ctx.on });
        const [name, stat, head] = await Promise.all([
          g(["show", "--name-status", "--format=", "--no-renames", sha]),
          g(["show", "--numstat", "--format=", "--no-renames", sha]),
          // `%ar` is git's own relative date ("3 hours ago"), the same wording the log rows
          // use, so no date formatter is needed here.
          g(["show", "-s", "--format=%an%x1f%ae%x1f%ar%x1f%P%x1f%B", sha]),
        ]);
        if (!this.current(ctx)) return;
        if (name.code !== 0) throw new Error((name.stderr || name.stdout).trim());
        const files = name.stdout.split("\n").filter(Boolean).map((line) => {
          const [code, ...rest] = line.split("\t"), rel = rest.join("\t");
          const letter = code[0] === "A" ? "A" : code[0] === "D" ? "D" : code[0] === "R" ? "R" : "M";
          return { rel, letter, add: 0, del: 0 };
        });
        if (stat.code === 0) {
          const by = new Map();
          for (const rec of stat.stdout.split("\n")) {
            const m = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(rec);
            if (m) by.set(m[3], [Number(m[1]) || 0, Number(m[2]) || 0]);
          }
          for (const f of files) { const v = by.get(f.rel); if (v) { f.add = v[0]; f.del = v[1]; } }
        }
        // The header is a nicety: a failure there leaves the file list intact rather than
        // failing the whole read, because the files are what the panel is for.
        let meta = null;
        if (head.code === 0) {
          const [author, email, when, parents, message] = head.stdout.split("\x1f");
          const text = (message ?? "").replace(/\n$/, "");
          const lines = text.split("\n");
          meta = { author, email, when, parents: parentsOf(parents), subject: lines[0] ?? "", body: lines.slice(1).join("\n").trim() };
        }
        if (!this.current(ctx)) return;
        this.chg = { ...this.chg, commit: { ...this.chg.commit, files, meta } };
      } catch (e) {
        if (this.current(ctx)) this.chg = { ...this.chg, commit: { ...this.chg.commit, files: [], error: String(e?.message ?? e) } };
      } finally { if (this.current(ctx)) cx.notify(); }
    });
  }

  showCommitDiff(rel, cx) {
    const c = this.chg.commit;
    if (!c?.sha || !rel) return;
    const ctx = this.ctx, key = `${c.sha}:${rel}`;
    this.chg = { ...this.chg, commit: { ...c, diffOf: key, diff: [], diffNote: null } };
    this.resetDiffScroll();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("git", [...READ, LITERAL, "show", "--no-ext-diff", "--no-textconv", "--no-color", "--format=", c.sha, "--", rel], { cwd: ctx.root, on: ctx.on });
        if (!this.current(ctx)) return;
        const all = r.code === 0 ? r.stdout.replace(/\n$/, "").split("\n") : [];
        const at = all.findIndex((l) => l.startsWith("@@"));
        const lines = at < 0 ? [r.code === 0 ? "No text diff available" : (r.stderr || "").trim()] : all.slice(at);
        if (this.chg.commit?.diffOf !== key) return;
        this.chg = { ...this.chg, commit: { ...this.chg.commit, diff: diffRows(lines.slice(0, 1500)), diffNote: lines.length > 1500 ? `First 1,500 of ${lines.length} diff lines` : null } };
      } catch (e) {
        if (this.current(ctx) && this.chg.commit?.diffOf === key) this.chg = { ...this.chg, commit: { ...this.chg.commit, diff: [], diffNote: String(e?.message ?? e) } };
      } finally { if (this.current(ctx)) cx.notify(); }
    });
  }
  underUntracked(rel, g = this.git) {
    if (!g.untracked.size) return false;
    for (let r = rel; r; r = dirOf(r)) {
      if (g.untracked.has(r)) return true;
      if (r !== rel && this.repos.get(r)) return false;
    }
    return false;
  }

  // ── Claude activity, from the hook bridge ────────────────────────────────────────────
  watchActivity(cx) {
    const dir = `${home()}/.local/state/herdr-filetree`;
    cx.spawn(async (cx) => {
      try { await exec("mkdir", ["-p", dir]); } catch {}
      try {
        for (;;) {
          await watchFolder(dir);
          await this.readActivity(`${dir}/activity.jsonl`, cx);
        }
      } catch {}
    });
  }

  async readActivity(file, cx) {
    const text = await readTextFile(file).catch(() => null);
    if (!text) return;
    const fresh = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try { const e = JSON.parse(line); if (e.at > this.seenAt) fresh.push(e); } catch {}
    }
    if (!fresh.length) return;
    this.seenAt = Math.max(...fresh.map((e) => e.at));
    const mode = this.config.activity, reads = mode === "reads and writes" || mode === "reads", writes = mode === "reads and writes" || mode === "writes";
    for (const e of fresh) {
      if (e.kind === "read" && reads) this.flash(e.paths ?? [], "purple", cx, e.paths?.length > 1 ? SEARCH_REVEAL : READ_REVEAL);
      else if (e.kind === "write" && writes) this.flash(e.paths ?? [], "orange", cx, READ_REVEAL);
      else if (e.kind === "mention") this.reveal(e.paths ?? [], cx);
      else if (e.kind === "bash-start") this.bashStarts.set(e.id, e.at);
      else if (e.kind === "bash-end" && writes) {
        const start = this.bashStarts.get(e.id) ?? e.at - 5000;
        this.bashStarts.delete(e.id);
        // The folder watch reports Bash's writes a moment later; take what changed while it ran.
        cx.timer.after(1200, (cx) => {
          const paths = new Set();
          for (const r of this.recent) if (r.at >= start - 300 && r.at <= e.at + 1200) for (const p of r.paths) {
            const rel = relTo(this.root, p);
            if (rel && rel !== ".git" && !rel.startsWith(".git/") && !this.isIgnored(rel)) paths.add(p);
          }
          this.flash([...paths].slice(0, 60), "orange", cx, READ_REVEAL);
        });
      } else if (e.kind === "git") this.gitEvent(e, cx);
    }
    cx.notify();
  }

  related(cwd) {
    const base = this.git.top || this.root;
    return Boolean(base && cwd && (relTo(base, cwd) !== null || relTo(cwd, base) !== null));
  }

  gitEvent(e, cx) {
    if (!this.related(e.cwd)) return;
    const a = e.actions?.[e.actions.length - 1];
    if (!a) return;
    this.chip = { label: e.actions.map((x) => x.label).join(" · "), tone: a.tone, state: e.state, detail: e.detail ?? "", at: e.at };
    if (e.state !== "running") {
      this.branchFlash = { tone: a.tone, at: Date.now() };
      if (e.paths?.length) this.flash(e.paths, "green", cx, READ_REVEAL);
      this.refresh(cx);
    }
  }

  flash(paths, tone, cx, limit) {
    const now = Date.now(), inside = [];
    for (const abs of paths) {
      const path = abs.replace(/\\/g, "/");
      this.flashes.set(path, { tone, at: now });
      const rel = relTo(this.root, abs);
      if (rel) inside.push(rel);
    }
    if (!inside.length || !this.config.follow || this.hits || this.view !== "tree") { cx.notify(); return; }
    const shown = inside.slice(0, limit), last = shown[shown.length - 1];
    this.open(shown.flatMap((rel) => ancestors(rel)), cx, () => { this.scrollTo = last; });
  }

  reveal(paths, cx) {
    const rels = paths.map((p) => relTo(this.root, p)).filter(Boolean);
    if (!rels.length) return;
    const last = rels[rels.length - 1];
    this.cursor = last;
    this.open(rels.flatMap((rel) => ancestors(rel)), cx, () => { this.scrollTo = last; });
  }

  flashOf(rel, open, now) {
    const abs = join(this.root, rel).replace(/\\/g, "/");
    const f = this.flashes.get(abs);
    if (f && now - f.at < TINT_MS) return { tone: f.tone, bright: now - f.at < FLASH_MS };
    // A folder that is closed over something lit glows faintly.
    if (!open && this.flashes.size) {
      const prefix = abs + "/";
      let best = null;
      for (const [p, v] of this.flashes) if (now - v.at < FLASH_MS && p.startsWith(prefix) && (!best || v.at > best.at)) best = v;
      if (best) return { tone: best.tone, bright: false };
    }
    return null;
  }

  // What a text menu row means (spec 0068, moved out of `tick` by spec 0072 so `render` can
  // start it on the frame the answer lands). The popup is a second copy of the mod, so this is
  // the only place its press is performed.
  textMenuAct(txt, cx) {
    // `copy` carries the text the menu snapshotted. Reading the selection here instead would
    // read it after the popup stole the keyboard, which is the bug that made `Copy` do nothing
    // in the rendered view.
    if (txt.act === "copy") {
      if (typeof txt.text === "string" && txt.text) cx.write_to_clipboard(txt.text);
    }
    else if (txt.act === "all") this.selectAll(cx);
    else if (txt.act === "find") this.openFind(cx);
    cx.notify();
  }

  // Redraws only when a highlight changes state (bright → tinted → gone), not every second.
  tick(cx) {
    const now = Date.now();
    let dirty = false;
    for (const [p, v] of this.flashes) {
      const age = now - v.at;
      if (age >= TINT_MS) { this.flashes.delete(p); dirty = true; }
      else if (age >= FLASH_MS && age < FLASH_MS + 1000) dirty = true;
    }
    if (this.chip && now - this.chip.at > (this.chip.state === "running" ? RUNNING_MS : CHIP_MS)) { this.chip = null; dirty = true; }
    if (this.branchFlash && now - this.branchFlash.at > FLASH_MS) { this.branchFlash = null; dirty = true; }
    // A commit landing under an open tab is rare, so the baseline is re-read at most every
    // `HEAD_EVERY` ms rather than on a timer per file (spec 0047).
    const open = this.doc();
    if (open?.code && open.head !== null && now - (open.headAt ?? 0) > HEAD_EVERY) {
      open.headAt = now;
      this.readHead(open, cx);
    }
        // A text menu row was pressed (spec 0068). `copy` reads the selection *now*, not when the
        // popup opened, so one path serves the menu and any future chord.
        //
        // Kept alongside the `render` copy (spec 0072) as a fallback, and it is why the act
        // itself lives in `textMenuAct`: `seenTextMenu` makes whichever path gets there first
        // the only one that runs. `render` normally wins by up to a second, since it runs the
        // moment `setShared` re-renders.
    const txt = shared(`${NAME}.textmenu`);
    if (txt && txt.n !== this.seenTextMenu) {
      this.seenTextMenu = txt.n;
      this.textMenuAct(txt, cx);
      dirty = true;
    }
    if (this.showSize && this.view === "tree") this.pumpSizes(cx);
    if (dirty) cx.notify();
  }

    // ── sizes ────────────────────────────────────────────────────────────────────────────
    // Two things share the `Σ` toggle and must not share a pass:
    //
    // * A **file**'s size is what the listing did not carry (`readdir` gives names only). One
    //   process fills it for every file in a folder, since `Get-ChildItem` already iterates them.
    // * A **folder**'s size is a recursive total, a different question, and Windows has no `du`
    //   at all — so that stays Unix-only, as upstream had it.
    //
    // Both run off the click path: the names are on screen before either starts.
  pumpSizes(cx) {
    this.pumpFileSizes(cx);
    this.pumpDirSizes(cx);
  }

  // File sizes, when Σ is on (spec 0070). One process for every folder that needs them, not
  // one per folder: a PowerShell start is ~270 ms of the 655 ms a folder cost, so ten expanded
  // folders was 6.5 s of mostly process startup. The listings themselves are the same work.
  //
  // Only folders not already in `sizedDirs` are asked, so the steady state is zero processes. A
  // folder whose read fails is dropped from `sizedDirs` again, so the next pass retries it
  // rather than leaving its rows blank forever.
  pumpFileSizes(cx) {
    const ctx = this.ctx;
    const wanted = [];
    for (const rel of this.visible) {
      const dir = dirOf(rel);
      const list = this.entries.get(dir);
      if (!list?.some((e) => !e.dir && e.size === null)) continue;
      if (this.sizedDirs.has(dir) || wanted.includes(dir)) continue;
      wanted.push(dir);
    }
    if (!wanted.length) return;
    for (const dir of wanted) this.sizedDirs.add(dir);
    cx.spawn(async (cx) => {
      let byDir;
      try { byDir = await readSizes(ctx.root, wanted, ctx.on); }
      catch {
        for (const dir of wanted) this.sizedDirs.delete(dir);
        return;
      }
      if (!this.current(ctx)) return;
      for (const [dir, byName] of byDir) {
        const list = this.entries.get(dir);
        if (!list) continue;
        for (const e of list) {
          const hit = byName.get(e.name);
          if (hit && e.size === null) { e.size = hit.size; if (hit.link) e.link = true; }
        }
      }
      cx.notify();
    });
  }

  // A folder's own recursive size. Unix only: Windows has no `du`, and the native listing
  // does not compute one either, so there a folder row keeps the `…` placeholder.
  pumpDirSizes(cx) {
    if (windows(this.on)) return;
    const ctx = this.ctx;
    for (const rel of this.visible) {
      if (this.sizing.size >= 2) break;
      if (!this.entries.get(dirOf(rel))?.some((e) => e.dir && e.name === baseOf(rel))) continue;
      if (this.sizes.has(rel) || this.sizing.has(rel)) continue;
      this.sizing.add(rel);
      cx.spawn(async (cx) => {
        try {
          const r = await exec("du", ["-sk", "--", join(ctx.root, rel)], { on: ctx.on });
          const kb = Number(r.stdout.split(/\s/)[0]);
          if (this.current(ctx)) this.sizes.set(rel, Number.isFinite(kb) ? kb * 1024 : -1);
        } catch { if (this.current(ctx)) this.sizes.set(rel, -1); }
        finally { this.sizing.delete(rel); cx.notify(); }
      });
    }
  }

  // ── preview, editing and opening ─────────────────────────────────────────────────────
  // Closing a **tab** (spec 0028). The document leaves the strip; its text is kept as a
  // draft (0027) unless `discard` says otherwise, so closing never loses work. Closing the
  // last one leaves the panel on the tree, which is what `this.file === null` means now.
  closePreview(discard = false) {
    const d = this.doc();
    if (!d) return;
    // `dropOne` owns the fallback to a neighbouring tab. The index it uses is taken
    // **before** the splice: looking the document up after `closeDoc` finds nothing, so it
    // always fell back to the last tab instead of the one to the left of where the closed
    // tab was (spec 0038).
    this.dropOne(d, discard);
  }

  // Everything one document owns, released. `flushDraft` needs the document to still be the
  // active one, so the draft is written before the strip is touched.
  closeDoc(d, discard = false) {
    if (!d) return;
    if (discard) {
      this.draftAt = null;
      this.draftSeq = (this.draftSeq ?? 0) + 1;
      draftDrop(this.root, this.on, d.rel);
    } else {
            // The draft belongs to `d`, so it is written while `d` is still active.
            //
            // The previous `active` is **saved and put back**, not set to `null` (spec 0038):
            // closing a background tab used to leave `active = null` with its siblings still open,
            // so `doc()` answered `null`, the panel drew no editor, and the next close had nothing
            // to pick from. Measured: `active=null docs=1` for five seconds.
      const wasActive = this.active === d.id;
      const prev = this.active;
      if (!wasActive) this.active = d.id;
      this.flushDraft();
      if (!wasActive) this.active = prev;
    }
    d.code?.release();
    // In place, for the same reason `reset` empties in place (spec 0035): the global that
    // carries the documents to the next mount points at this array.
    const at = this.docs.findIndex((x) => x.id === d.id);
    if (at >= 0) this.docs.splice(at, 1);
  }

  // The panel is back on the tree: no editor, no find bar, no conflict prompt.
  afterClose() {
    this.editing = false; this.warned = false; this.conflict = null;
    this.findOpen = false; this.findReplace = false; this.findTyping = false;
    this.find.matches = []; this.find.at = -1; this.find.error = null; this.find.count = 0;
  }

  // A close the person asked for, on a file with unsaved work: ask first, in `file-editor`'s
  // three-answer shape. Clean files close at once — a dialog on every second Esc is a tax.
  //
  // `try` / `catch` / `rethrow`, not a plain sequence (spec 0036): a throw between the close
  // and the notify used to cost a frame — the tab was gone from `docs` but still drawn — so
  // the notify runs first and the throw is re-raised after it, to reach the host's log.
  // **Not `finally`**: a notify inside one that throws would replace the original exception,
  // and the first throw is the one worth reading.
  requestClose(cx) {
    const d = this.doc();
    if (!d) return this.closeAndNotify(cx);
    // One tab is the same run as twenty (spec 0042): `beginClose` asks about the first dirty
    // one and closes the rest, which is exactly what a single close does with one entry.
    this.beginClose([d], cx);
  }

  // Closes the active tab, then asks for a frame. The two are split so the notify always
  // runs — see `requestClose` — while the original exception still surfaces.
  closeAndNotify(cx) {
    try { this.closePreview(); }
    catch (e) { try { cx.notify(); } catch {} throw e; }
    cx.notify();
  }

    // ── a run of closes (spec 0042) ───────────────────────────────────────────────────────
    // A dialog is answered through `shared(NAME.answer)` on a **later frame**, so "close the
    // next one" cannot be a `for` loop — it would ask about every dirty tab at once, stacking
    // dialogs. This closes every clean tab in one pass, then one dirty tab per frame,
    // re-entering from `takeAnswer`.
    //
    // `Cancel` drops the rest: a sweep that kept going would close the files the person just
    // said not to.
  beginClose(docs, cx) {
    const files = docs.filter(Boolean);
    if (!files.length) return;
    this.closing = { files, asked: null };
    this.advanceClose(cx);
  }

  // `discard` is the tab whose "Discard" was just answered, if any: it goes without a second
  // question and without writing a draft.
  advanceClose(cx, discard = null) {
    const run = this.closing;
    if (!run) return;
    if (discard) run.files = run.files.filter((d) => d !== discard);
    // Clean tabs go now, in strip order. A tab that was closed by hand between the answer
    // and this frame is simply no longer in `docs`; `closeDoc` is guarded for that.
    for (const d of run.files.slice()) {
      if (d.dirty) continue;
      this.dropOne(d, false);
      run.files = run.files.filter((x) => x !== d);
    }
    const next = run.files[0];
    if (!next) { this.closing = null; cx.notify(); return; }
    // The next one is dirty (every clean one is gone), so ask and wait.
    run.asked = next.id;
    this.flushDraft();
    openOverlay({ mod: MOD, kind: "dialog", width: 420, height: 210, props: {
      ask: {
        kind: "guard", rel: next.rel, root: this.root, on: this.on, tab: next.id,
        title: "Unsaved changes",
        body: next.rel,
        // With several tabs queued, say so: one dialog that closes only one of five is a
        // surprise, and the count is what tells the person how far the run has got.
        detail: run.files.length > 1
          ? `${run.files.length} unsaved tabs · Cancel stops the rest`
          : "Closing keeps a draft, so nothing is lost either way.",
        acts: [
          { id: "save", label: "Save", primary: true },
          { id: "discard", label: "Discard" },
          { id: "cancel", label: "Cancel" },
        ],
      },
    } });
  }

  // Closes one document and keeps `active` pointing at a document that still exists. The
  // splice is `closeDoc`'s; this only owns the fallback, because a closed *active* tab
  // leaves `active` naming an id that is no longer in `docs` and every accessor then
  // answers null.
  dropOne(d, discard) {
    if (!this.docs.includes(d)) return;
    const at = this.docs.findIndex((x) => x.id === d.id);
    const wasActive = this.active === d.id;
    this.closeDoc(d, discard);
    if (wasActive) {
      const next = this.docs[Math.min(at, this.docs.length - 1)];
      this.active = next?.id ?? null;
      if (!this.active) this.afterClose();
    }
  }

  // Writes the pending draft now. Called on blur, on save, on close and by the debounce.
  flushDraft() {
    const rel = this.draftAt;
    this.draftAt = null;
    this.draftSeq = (this.draftSeq ?? 0) + 1;
    if (!rel || rel !== this.file || !this.code) return;
    // Only a writable editor has a draft: a commit's version, a truncated read and a
    // remote folder all have `base === null`, and there is nothing to write back to.
    if (this.base === null) return;
    const text = this.code.value();
    if (text === this.base) { draftDrop(this.root, this.on, rel); return; }
    if (draftWrite(this.root, this.on, rel, text, this.base)) draftPrune();
  }

    // A keystroke changed the text: remember the path and restart the 400 ms window, so a burst
    // of typing is one `setItem` in `flushDraft`.
    //
    // `cx.timer.after` cannot be cancelled, so each keystroke bumps `draftSeq` and the timer
    // compares it: only the last to fire still matches. A one-shot that re-checks, because there
    // is no cancel to call.
  queueDraft(cx) {
    if (!this.file || !this.code || this.base === null) return;
    this.draftAt = this.file;
    const seq = this.draftSeq = (this.draftSeq ?? 0) + 1;
    cx.timer.after(400, () => {
      if (this.draftSeq !== seq) return;
      this.flushDraft();
    });
  }

  // The draft a freshly opened path should start from, or null. A draft whose `base` still
  // matches the disk is restored silently — the common case is "I pressed Esc by mistake"
  // and a dialog there is a second interruption. A draft whose base moved is a conflict.
  draftFor(rel, disk) {
    const d = draftRead(this.root, this.on, rel);
    if (!d || d.text === disk) { if (d) draftDrop(this.root, this.on, rel); return null; }
    if (d.base === disk) return { text: d.text, conflict: false };
    return { text: d.text, conflict: true, theirs: disk };
  }

    // inRender: called while drawing (a request from another mod), where notify is refused.
    // asText: show a Markdown file's source in the editor instead of rendering it.
    // rev: read the file as it was at that commit — `git show <sha>:<rel>` is the only way to
    //   see a version since renamed or deleted, and there is nothing on disk to write back to,
    //   so the preview stays read-only.
    // temporary: a single click's tab, reused by the next single click (spec 0042).
    //
    // Opening a file already in the strip **switches to it** (spec 0028): a second read would
    // throw away a live `EditorState` and the undo history with it.
  show(rel, cx, inRender = false, asText = false, rev = null, temporary = false) {
    const id = FileTree.idOf(this.on, rel);
    const have = this.docs.find((d) => d.id === id);
        // Reopening a file already in the strip switches to it: a second read would throw away a
        // live `EditorState` and the undo history. The exception is a Markdown file shown as
        // rendered text, where `asText` asks for the editor the rendered view never built.
        //
        // A double-click on an open tab still makes it permanent — the other half of the
        // single-click rule: looking at a file and keeping it are the same gesture on the tab.
    if (have && !rev && (!asText || have.code)) {
      if (!temporary) have.temporary = false;
      this.activate(id, cx);
      return;
    }
    if (have) this.closeDoc(have, false);
    const doc = {
      id, rel, fileRev: rev ? String(rev) : null, code: null, md: null, img: null, error: null,
      base: null, text: null, editor: 0, dirty: false, warned: false, pinned: false,
      // A change on disk while this was open (spec 0043). `notice` is "changed" or "gone";
      // `disk` is the text the disk had, kept so `Load the file` has something to load.
      notice: null, disk: null,
      // A write is in flight: the watch must not mistake the panel's own save for a change.
      saving: false,
      // What differs from `HEAD` (spec 0047). `head` is the last commit's text, or `undefined`
      // while it is being read and `null` when there is none (no git, a remote folder, a
      // truncated read). `marks` is the comparison of `head` with `text`.
      head: undefined, marks: null, markAt: -1,
      // A temporary tab is only ever a single click's doing, and never on something that
      // cannot be re-read: a commit's version is asked for by sha and is not what the next
      // click in the tree would replace (spec 0042).
      temporary: temporary && !rev,
      // Open order, so pinning can put a tab back where it was rather than at the front.
      seq: (globalThis.__filetreeSeq = (globalThis.__filetreeSeq ?? 0) + 1),
    };
    // A temporary tab is what a single click opens: at most one, so browsing the tree does
    // not leave forty tabs behind (spec 0028). It is replaced by the next single click, and
    // only if it is not dirty — a tab being worked in is not a preview any more.
    if (doc.temporary) {
      const temp = this.docs.find((d) => d.temporary && !d.dirty && d.id !== id);
      if (temp) this.closeDoc(temp, false);
    }
    this.docs.push(doc);
    this.active = id;
    // A new tab may open past the right edge of the strip, so the next render brings it into
    // view (spec 0042). `activate` does the same for a switch; a newly opened tab does not go
    // through it, which is why this is here too.
    this.tabScrollTo = id;
    // Past the cap the least recently used unpinned tab goes, through the guard if dirty —
    // the limit is stated in the README, because a silent eviction would be a surprise
    // (spec 0028). `docs` is in strip order, so the front is the least recently opened.
    while (this.docs.length > TAB_KEEP) {
      const victim = this.docs.find((d) => !d.pinned && d.id !== id);
      if (!victim) break;
      this.closeDoc(victim, false);
    }
    this.openDoc(doc, cx, asText, rev);
    if (!inRender) cx.notify();
  }

    // Makes an already-open document the shown one, keeping its editor state — the caret, the
    // selection and the undo history survive a switch.
    //
    // It does **not** clear `temporary` (spec 0042): switching to a tab is not working in it.
    // Only an edit, a pin, or a double-click on the title makes it permanent.
  activate(id, cx) {
    const d = this.docs.find((x) => x.id === id);
    if (!d || this.active === id) return;
    this.flushDraft();
    this.active = id;
    this.editing = false; this.warned = false;
    // A selection belongs to the text that was on screen, so the rendered view's copy goes
    // with it (spec 0068). The source view's selection travels inside its `EditorState`.
    this.mdSel = null;
    // The change line belongs to the file on screen, so stepping starts over for a new one
    // (spec 0047). A stale line number would make the first `›` jump somewhere arbitrary.
    if (d.markLine !== undefined) d.markLine = undefined;
    // Bring it into view: with more tabs than fit, activating one off the right edge used
    // to leave the strip showing the tabs before it (spec 0042).
    this.tabScrollTo = id;
    if (this.findOpen) this.searchFile(cx, false);
    cx.notify();
  }

  // Is this editor still usable? A re-mount releases the states the last mount created, and
  // a released state throws on every read — including the one `Editor.new()` does before it
  // draws. There is no `is_released()`, so the test is the read itself (spec 0040).
  static alive(state) {
    if (!state) return false;
    try { state.value(); return true; } catch { return false; }
  }

    // Builds one document's editor from `text` and remembers the text so a later mount can
    // rebuild it (spec 0040). `base` cannot stand in: the point of a dirty document is that the
    // two differ.
    //
    // Everything deciding how the text *looks* is an argument here rather than a call
    // afterwards, so a re-mount rebuilds with the same options and there is one place to look
    // when a file reads wrong (spec 0041).
  buildEditor(doc, text) {
    const ext = doc.rel.includes(".") ? doc.rel.split(".").pop().toLowerCase() : "txt";
    const t = theme();
    // The same size the terminals and the diff use. The literal 12 that was here made a
    // 13px diff sit directly above a 12px editor in one panel.
    const size = settings().font_size ?? 12;
    // Read from the text being shown, not from the disk: a draft is what is on screen.
    const indent = indentOf(doc.rel, text);
    doc.text = text;
    doc.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: doc.base === null, value: text,
      font_family: settings().font_family, font_size: size,
      soft_wrap: this.wrap, tab_size: indent.size, hard_tabs: indent.hard,
      // Markdown's own keys are only read for a Markdown file; passing them for every file
      // is one object instead of two branches that have to be kept in step. Headings and
      // list marks as keywords, code as strings, quotes as comments, links as functions.
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6,
        heading: t.ansi5, list: t.ansi5, code: t.ansi2, quote: t.dim, link: t.ansi4, strong: t.ansi3, emphasis: t.ansi6 } });
    // Which mount made this editor. A re-mount rebuilds every document whose stamp is not
    // its own — see `rehydrate`, and do not replace this with a liveness check.
    doc.editor = this.mountId;
    // Typing only edits once the editor has the keyboard (a click or Enter); until then the
    // list's keys still work. `editing` keeps those keys out of the text.
    doc.code.on("focus", (_e, cx) => { if (this.active !== doc.id) return; this.editing = true; this.flushDraft(); cx.notify(); });
    doc.code.on("blur", (_e, cx) => { if (this.active !== doc.id) return; this.editing = false; this.flushDraft(); cx.notify(); });
    doc.code.on("change", (_e, cx) => {
      const text = doc.code.value();
      const before = doc.text;
      // The mount that owns this state may be replaced at any time, and the state goes with
      // it. Keeping the text here is what lets the next mount rebuild the editor with what
      // was typed (spec 0040).
      doc.text = text;
      const dirty = text !== doc.base;
      // An edit makes a tab permanent: a temporary tab is one being looked at, not one
      // being worked in (spec 0028).
      doc.temporary = false;
      // `(` over a selection wraps it instead of replacing it (spec 0044). This runs from the
      // change event because the editor consumes the keystroke first, so the text already
      // lost the selection by the time the mod hears about it.
      if (this.active === doc.id && !this.findOpen && typeof before === "string" && before !== text) {
        const pair = pairTyped(before, text, doc.code.selected_range().end,
          isMarkdown(doc.rel));
        if (pair && this.applyEdit(pair, cx)) return;
      }
      if (this.active === doc.id) this.queueDraft(cx);
      if (dirty !== doc.dirty) { doc.dirty = dirty; if (this.active === doc.id) cx.notify(); }
      // The marks are recomputed 200ms after the last keystroke, not on every one: a burst of
      // typing is one comparison, and the line under the editor is not worth a pause per key
      // (spec 0047). A one-shot that re-checks, because `cx.timer.after` cannot be cancelled.
      const seq = doc.markSeq = (doc.markSeq ?? 0) + 1;
      cx.timer.after(MARK_AFTER, (cx) => {
        if (doc.markSeq !== seq || !this.docs.includes(doc)) return;
        this.markDoc(doc);
        if (this.active === doc.id) cx.notify();
      });
    });
    doc.code.on("submit", (_e, cx) => {
      // `Enter` in a Markdown list continues it (spec 0044). Measured: `submit` does fire for
      // a plain Enter, and `InputEvent` carries no field saying so — but nothing else submits
      // in a code editor, so the event itself is the signal.
      if (this.active !== doc.id || this.findOpen || doc.base === null) return;
      if (!isMarkdown(doc.rel)) return;
      const text = doc.code.value(), cursor = doc.code.selected_range().end;
      // `continuedItem` wants the text as it was before the Enter; the editor has already
      // inserted it, so the "before" is the current text with the newline taken out again.
      // The rule re-derives that itself from the difference, so passing the whole text twice
      // would see no insert at all — hence the reconstruction.
      const back = text.slice(0, cursor).replace(/\r?\n[ \t]*$/, "") + text.slice(cursor);
      const edit = continuedItem(back, text, cursor);
      if (edit) this.applyEdit(edit, cx);
    });
    return doc.code;
  }

  // A re-mount is a new `this` and a new set of native states; a carried document's states
  // were made by the previous script instance, so they are gone.
  //
  // **Do not ask whether they are still alive.** The host mounts the new view *before* it
  // tears down the old one, so a liveness check at `init` answers yes for states that die
  // between `init` and the first `render` (measured: `alive` at init, `DEAD` 3 ms later).
  // The sound question is who built the state: `doc.editor` carries the mount id, so every
  // document from an earlier mount is rebuilt unconditionally.
  //
  // The undo history, caret and selection go with the old state (`selected_range()` throws on
  // a released one). The text does not, which is the part that would be work lost.
  rehydrate(cx) {
    for (const doc of this.docs) {
            // An image, a rendered page and a document that failed to open have no editor to
            // rebuild. **But one whose file was deleted while open does** — it has an editor and
            // text and only gained an error (spec 0043); skipping it would leave `doc.code` on a
            // released state, the crash spec 0040 exists to prevent. So the skip narrows to
            // "nothing was ever read".
      const empty = !doc.code && typeof doc.text !== "string";
      if (doc.img || doc.md !== null || (doc.error && empty)) continue;
      if (doc.editor === this.mountId) continue;
      doc.code = null;
      if (typeof doc.text === "string") { this.buildEditor(doc, doc.text); continue; }
      // The read that would have filled `text` belonged to the mount that went away: its
      // `live()` compares `this.ctx` and answers no. Asking again is the only way this tab
      // ever shows anything but "Loading file…".
      this.openDoc(doc, cx, false, doc.fileRev);
    }
  }

    // Reads one document's text and builds its editor, markdown view or image.
    //
    // A document that is not active still gets its editor built: opening three files must leave
    // three usable tabs, and one that never built its state shows "Loading file…" forever when
    // switched to. Only the *notification* is gated on being active.
  openDoc(doc, cx, asText, rev) {
    const rel = doc.rel, ctx = this.ctx;
    const live = () => this.docs.includes(doc) && this.current(ctx);
    // An image never goes through the text read: `readTextFile` would fail on the NUL bytes
    // and the panel would say "Binary file" about a file it can perfectly well draw (spec
    // 0030). Only the working tree is staged — a commit's version has no bytes on disk to
    // copy, and a folder on another machine has none here.
    if (!rev && isImage(rel)) {
      cx.spawn(async (cx) => {
        try {
          const staged = await this.stageImage(join(ctx.root, rel), rel, ctx);
          if (!live()) return;
          doc.img = staged;
        } catch (e) {
          if (live()) doc.error = String(e?.message ?? e);
        } finally { cx.notify(); }
      });
      return;
    }
    cx.spawn(async (cx) => {
      try {
        const text = rev
          ? await exec("git", [...READ, "show", `${rev}:${rel}`], { cwd: ctx.root, on: ctx.on })
            .then((r) => (r.code === 0 ? r.stdout : null))
          : await readTextFile(join(ctx.root, rel), { on: ctx.on });
        if (!live()) return;
        if (text === null) { doc.error = rev ? "Not in that commit" : "This file is no longer available"; return; }
        if (text.includes("\0")) { doc.error = "Binary file · no text preview"; return; }
        const truncated = text.length > 400000;
        const value = truncated ? text.slice(0, 400000) + "\n… (file truncated)" : text;
        // Saving needs the exact text it was read from: a truncated read, a remote folder
        // (writeTextFile is local only) and a commit's version all stay read-only.
        doc.base = truncated || ctx.on || rev ? null : text;
        const ext = rel.includes(".") ? rel.split(".").pop().toLowerCase() : "txt";
        if (!asText && (ext === "md" || ext === "markdown" || ext === "mdx")) { doc.md = value; return; }
        // A draft from an earlier session (spec 0027). `base === null` already covers every
        // case with nowhere to write back to — a commit's version, a truncated read, a
        // remote folder — so those never had a draft and never look for one.
        const draft = doc.base === null ? null : this.draftFor(rel, text);
        const shown = draft ? draft.text : value;
        this.buildEditor(doc, shown);
        // The marks against HEAD are read once the editor exists, so they are there by the
        // time the status line first draws (spec 0047).
        this.readHead(doc, cx);
        if (draft) {
          // The draft is dirty by definition — its text differs from the base it began
          // from. Restored silently unless the disk moved underneath it, which is the one
          // case that has to ask (see `takeAnswer`).
          doc.dirty = true;
          if (draft.conflict) {
            this.conflict = { rel, mine: draft.text, theirs: draft.theirs };
            openOverlay({ mod: MOD, kind: "dialog", width: 460, height: 230, props: {
              ask: {
                kind: "conflict", rel, root: ctx.root, on: ctx.on,
                title: "This file changed on disk",
                body: `${rel} was edited while your draft was open.`,
                detail: "Keep yours, use the disk's version, or see both side by side.",
                acts: [
                  { id: "mine", label: "Keep mine", primary: true },
                  { id: "theirs", label: "Use theirs" },
                  { id: "both", label: "Show both" },
                ],
              },
            } });
          } else notify({ title: "Draft restored", body: `${rel} · Ctrl+S saves it`, level: "info", timeout: 2500 });
        }
        if (this.focusEditor && this.active === doc.id) { this.focusEditor = false; this.focusEditorSoon(cx); }
      } catch { if (live()) doc.error = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

    // Takes the keyboard for the editor, retrying until the editor's **own** focus event fires.
    // `code.focus()` is silent when the Editor is not in the render tree yet (right after an
    // overlay closes, or right after the state was built), so one call fails on a fast machine
    // and works on a slow one — measured: nothing at +300 ms, working at +1100 ms. The retry
    // uses the event as its signal: `editing` is cleared before each try, so only a real focus
    // sets it again.
    //
    // `editing` is never set optimistically — it gates `key()`, so a value the editor did not
    // earn swallows every keystroke (the "new file opens but typing does nothing" report).
  focusEditorSoon(cx, tries = 15) {
    if (!this.code) return;
    // Two steps, not one. Closing a dialog overlay leaves the *window* with no focus owner
    // (measured: `handle.is_focused()` stayed false), and `code.focus()` in that state does
    // nothing. `handle.focus()` puts the keyboard back on the panel; only then can the editor
    // take it. They cannot share a tick — called one after the other the editor stayed
    // unfocused, with one frame between them it took on the first try.
    //
    // `editing` is never set here: only the editor's own `focus` event sets it, because it
    // gates `key()` and a value the editor did not earn swallows every keystroke.
    this.handle.focus();
    this.editing = false;
    cx.timer.after(40, (cx) => {
      if (!this.code) return;
      this.code.focus();
      if (tries <= 0) return;
      cx.timer.after(80, (cx) => { if (this.code && !this.editing) this.focusEditorSoon(cx, tries - 1); });
    });
  }

  // "w": long lines wrap, or scroll sideways. `set_soft_wrap` keeps the text and the
  // selection, so the undo history survives — rebuilding the editor for a display
  // preference would throw it away, which is why this is not a `buildEditor` call
  // (spec 0041).
  toggleWrap(cx) {
    if (!this.code) return;
    this.wrap = !this.wrap;
    this.code.set_soft_wrap(this.wrap);
    this.savePrefs();
    cx.notify();
  }

  // "e" (or the pencil button): put the keyboard in the editor. A Markdown file is
  // rendered by default, so it is reopened as source first.
  edit(cx) {
    if (!this.file || this.base === null) return;
    if (!this.code) { this.focusEditor = true; this.show(this.file, cx, false, true); return; }
    this.focusEditorSoon(cx);
    cx.notify();
  }

  // Writes the editor's text back with the snapshot it was read from, so a file
  // changed on disk by someone else is refused instead of overwritten.
  save(cx) {
    const d = this.doc();
    if (!d) return;
    // `refresh` gets the task's context, not this frame's: the write is an `await`, so the
    // context this call holds is dead by the time the refresh is asked for.
    this.saveTab(d, cx, (acx) => this.refresh(acx));
    cx.notify();
  }

    // Saves one document, active or not, and calls `after` once the write lands. Split from
    // `save` because a close run (spec 0042) saves a tab that is not on screen, and a save that
    // only knew `this.doc()` would write the wrong file.
    //
    // **`after` gets the task's own `cx`.** The write is an `await`, so the caller's context is
    // dead by the time it lands, and using it throws `cx is no longer valid` — which is exactly
    // how Save in the unsaved-changes dialog failed to close its tab.
  saveTab(d, cx, after) {
    if (!d) return;
    if (d.base === null) {
      notify({ title: "Read-only", body: this.on ? "This folder is on another machine" : "This file is too large to edit here", level: "warning", timeout: 3000 });
      return;
    }
    const text = d.code?.value();
    if (text === undefined) return;
    if (text === d.base) { notify({ title: "Nothing to save", body: d.rel, level: "info", timeout: 1500 }); after?.(cx); return; }
    const rel = d.rel, ctx = this.ctx, abs = join(ctx.root, rel), expected = d.base;
    // A write in flight is not a disk change (spec 0043). The watch reports the panel's own
    // save, and without this flag the re-read would find text that differs from `base` and
    // raise a notice about the person's own work. A flag, not a time window: the write's own
    // duration is the thing to test.
    d.saving = true;
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(abs, text, expected);
        // The document may have been closed while the write was in flight, which is not an
        // error: the bytes are on disk either way. Only the bookkeeping is skipped.
        if (!this.docs.includes(d)) { after?.(cx); cx.notify(); return; }
        d.text = text;
        d.base = text; d.dirty = false;
        // The disk has it now, so there is nothing left to restore (spec 0027).
        if (this.active === d.id) {
          this.draftAt = null;
          this.draftSeq = (this.draftSeq ?? 0) + 1;
        }
        draftDrop(ctx.root, ctx.on, rel);
        notify({ title: "Saved", body: rel, level: "info", timeout: 1500 });
        after?.(cx);
      } catch (e) {
        notify({ title: "Could not save", body: `${String(e?.message ?? e)} · ↺ reloads the file`, level: "error", timeout: 6000 });
      } finally {
        // Cleared even on a failed write: a document stuck `saving` would never notice a disk
        // change again, which is worse than one spurious notice.
        d.saving = false;
      }
      cx.notify();
    });
  }

    // Double-click and Enter: config.json's "open". "preview" shows it here; "" the default
    // app; anything else a command with {path} and {dir}, run without a shell.
    //
    // `temporary` comes from a single click (spec 0042) and only applies to the case that opens
    // here: handing a file to another program is not a preview, and a click that silently
    // launched an editor would be a trap in a list you browse with the pointer.
  openFile(rel, cx, temporary = false) {
    const how = String(this.config.open ?? "preview").trim(), abs = join(this.root, rel);
    if (how === "preview" || this.on) { this.show(rel, cx, false, false, null, temporary); return; }
    if (temporary) return;
    cx.spawn(async (cx) => {
      try {
        if (!how) await openExternal(abs);
        else {
          const argv = words(how), dir = abs.replace(/[\\/][^\\/]*$/, "");
          const filled = argv.map((w) => w.replace(/\{(path|dir)\}/g, (_, k) => (k === "path" ? abs : dir)));
          const r = await exec(filled[0], [...filled.slice(1), ...(argv.some((w) => w.includes("{path}")) ? [] : [abs])], { cwd: dir });
          if (r.code !== 0) throw new Error(r.stderr.trim() || `${filled[0]} exited ${r.code}`);
        }
      } catch (e) { notify({ title: "Could not open the file", body: String(e?.message ?? e), level: "error", timeout: 4000 }); this.show(rel, cx); }
      cx.notify();
    });
  }

  // The text menu (spec 0068): a right-click on the preview. Three rows, and the first one
  // dims when there is nothing selected. The popup is a second copy of the mod, so every
  // answer comes back through `shared(NAME.textmenu)` and is performed by the panel.
  openTextMenu() {
    const d = this.doc();
    if (!d) return;
        // Snapshot the selection **now** (spec 0068): opening the popup takes the keyboard, and a
        // `TextView` that loses it reports `on_selection_change(null)`, so a menu reading the live
        // selection would find it gone and `Copy` would be dim on text still visibly highlighted.
        // The snapshot is also what `Copy` acts on.
    const picked = this.selectedText();
    const menu = { text: true, hasSel: Boolean(picked), picked, source: Boolean(d.code) };
    const rows = this.menuRows(menu).length;
    openOverlay({ mod: MOD, kind: "popup", width: 170, height: rows * 28 + 10, props: { menu } });
  }

  openMenu(rel, dir, link) {
    const local = !this.on;
    // Nothing was clicked — the header's title, or the room under the last row (spec 0064).
    // There is no entry to act on, so the menu is the project's: new file, new folder, paste,
    // add files. `join(this.root, null)` would be nonsense, which is why this comes first.
    if (rel === null) {
      const menu = { root: this.root, rel: null, abs: this.root, dir: true, local, on: this.on, items: [], many: 0, apps: [], project: true };
      const rows = this.menuRows(menu).length;
      openOverlay({ mod: MOD, kind: "popup", width: 210, height: rows * 28 + 10, props: { menu } });
      return;
    }
    const abs = join(this.root, rel);
    // Right-clicking inside a multi-selection acts on the whole selection; outside it,
    // on the row under the pointer. That is what a file manager does, and it is the
    // only way to delete several from the menu.
    const inMarks = this.marks.has(rel);
    const byRel = new Map(this.rows().map((r) => [r.rel, r]));
    const items = inMarks
      ? [...this.marks].map((p) => ({ rel: p, dir: Boolean(byRel.get(p)?.e?.dir), link: Boolean(byRel.get(p)?.e?.link) }))
      : [{ rel, dir: Boolean(dir), link: Boolean(link) }];
    // Cut, Copy, Paste are always there; Rename only for a single target. The height has
    // to be exact or the popup clips its last row, so it is counted from the same list the
    // renderer draws rather than guessed in a second place (spec 0055 item 4).
    const menu = { root: this.root, rel, abs, dir, link: Boolean(link), local, on: this.on, items, many: inMarks ? items.length : 0, manyItems: inMarks };
    const rows = this.menuRows(menu).length;
    openOverlay({
      mod: MOD, kind: "popup", width: 210, height: rows * 28 + 10,
      props: { menu },
    });
  }

    // The Changes view's right-click, modelled on Git Graph's commit-details menu. Deliberately
    // *not* the Files menu: on a commit row `rel` is a sha, so "New file here" would make a
    // folder named after a hash. Only reading, staging and the two clipboard items — no
    // checkout, branch, reset or cherry-pick (ADR 0007 scopes this panel).
    //
    // The items are data with an `act` name, not closures: a popup is a second copy of this mod
    // and `props()` carries data, so the press returns through `shared()`.
  openGitMenu(row) {
    if (!row || row.header || row.fold || row.more || row.folder) return;
    const short = (sha) => String(sha ?? "").slice(0, 7);
    let items, title;
    if (row.commit) {
      const c = row.commit;
      // The uncommitted pseudo-row has nothing of its own: pressing it already opens the
      // working tree, so a menu with that one item repeated would be a menu with nothing.
      if (c.uncommitted) return;
      title = short(c.sha);
      // No "Open changes": a click on the row already opens the commit.
      items = [
        { id: "g-chat", label: "Add commit to chat", act: "chat", text: `commit ${short(c.sha)} "${c.subject ?? ""}" ` },
        { id: "g-hash", label: "Copy commit hash", act: "copy", text: c.sha },
        { id: "g-subj", label: "Copy subject", act: "copy", text: c.subject ?? "" },
      ];
    } else if (row.commitFile) {
      const sha = this.chg.commit?.sha;
      title = row.rel;
      // No "View diff": a click on the row already shows it.
      items = [
        // A file the commit deleted has no version to open.
        ...(row.letter === "D" ? [] : [{ id: "g-file", label: "Open file at this commit", act: "showrev", rel: row.rel, sha }]),
        { id: "g-rel", label: "Copy relative path", act: "copy", text: row.rel },
        { id: "g-chat", label: "Add to chat", act: "chat", text: `@${row.rel} at ${short(sha)} ` },
      ];
    } else if (row.rel) {
      const staged = row.section === "staged";
      title = row.rel;
      items = [
        { id: "g-stage", label: staged ? "Unstage" : "Stage", act: staged ? "unstage" : "stage", key: row.key },
        { id: "g-discard", label: "Discard…", act: "discard", key: row.key },
        { id: "g-file", label: "Open file", act: "show", rel: row.rel },
        { id: "g-rel", label: "Copy relative path", act: "copy", text: row.rel },
        { id: "g-chat", label: "Add to chat", act: "chat", text: `@${row.rel} ` },
      ];
    } else return;
    openOverlay({
      mod: MOD, kind: "popup", width: 220, height: items.length * 28 + 16,
      props: { menu: { git: { title, items } } },
    });
  }

  // Runs one item from the git menu. Called from `sync()` when the popup writes the choice
  // to `shared()`; the row's key is put back on the cursor first so the git actions act on
  // exactly the row that was right-clicked, whatever the selection was.
  gitMenuAct(req, cx) {
    if (!req || !this.root) return;
    const row = this.rows().find((r) => keyOf(r) === req.key);
    if (req.key && row) this.cursor = req.key;
    // A right-click is about one row, so the marked set is dropped before a git action:
    // otherwise `gitAct()` would act on the earlier multi-selection instead of the row the
    // menu was opened on.
    if (req.act === "stage" || req.act === "unstage" || req.act === "discard") this.marks = new Set();
    switch (req.act) {
      case "showrev": this.show(req.rel, cx, false, false, req.sha); return;
      case "show": this.show(req.rel, cx); return;
      case "stage": this.gitAct("stage", cx); return;
      case "unstage": this.gitAct("unstage", cx); return;
      case "discard": this.gitAct("discard", cx); return;
      case "copy": copy(cx, req.text ?? ""); return;
      case "chat": addToChat(cx, req.text ?? ""); return;
    }
  }

  // Asks before deleting. `items` is [{rel, dir, link}], so one path and many take the
  // same route. A folder that holds another marked path is dropped: deleting the
  // parent takes the child anyway, and asking twice for the same tree is noise.
  deleteThing(items) {
    if (!this.root || !items.length) return;
    const keep = items.filter((it) => !items.some((o) => o !== it && o.dir && it.rel.startsWith(o.rel + "/")));
    openOverlay({
      mod: MOD, kind: "dialog", width: 420, height: keep.length > 1 ? 260 : 200,
      props: { confirm: { root: this.root, on: this.on, items: keep } },
    });
  }

  // Delete what is marked, or the cursor when nothing is.
  deleteSelected() {
    const items = this.targetRows().map((r) => ({ rel: r.rel, dir: Boolean(r.e?.dir), link: Boolean(r.e?.link) }));
    if (items.length) this.deleteThing(items);
  }

  // Drops a deleted path from what the tree holds in memory, so the row goes at once
  // instead of waiting for the next refresh. A folder takes its whole subtree, and an
  // open preview of it is closed first.
  forget(rels, cx) {
    const list = Array.isArray(rels) ? rels : [rels];
    const under = (p) => list.some((rel) => p === rel || p.startsWith(rel + "/"));
    this.entries.forEach((rows, dir) => {
      if (under(dir)) this.entries.delete(dir);
      else if (rows.some((e) => under(dir ? `${dir}/${e.name}` : e.name))) {
        this.entries.set(dir, rows.filter((e) => !under(dir ? `${dir}/${e.name}` : e.name)));
      }
    });
    for (const d of [...this.folders]) if (under(d)) this.folders.delete(d);
    for (const d of [...this.sizes.keys()]) if (under(d)) this.sizes.delete(d);
    // Marks are keys: "section:path" in the Changes view, the path in the tree.
    const bare = (k) => (k.includes(":") ? k.slice(k.indexOf(":") + 1) : k);
    for (const m of [...this.marks]) if (under(bare(m))) this.marks.delete(m);
    // A draft for a path that is gone would resurrect it the next time something opened
    // that name, which is a file nobody asked for (spec 0027).
    for (const d of draftAll()) if (d.root === this.root && d.on === this.on && under(d.rel)) draftDrop(d.root, d.on, d.rel);
    // Every open document under a deleted path goes too, not just the active one: a tab for
    // a file that no longer exists would fail to save and point at nothing (spec 0028).
    for (const d of [...this.docs]) if (under(d.rel)) this.closeDoc(d, true);
    if (!this.docs.length) { this.active = null; this.afterClose(); }
    else if (!this.docs.some((d) => d.id === this.active)) this.active = this.docs[this.docs.length - 1].id;
    if (this.cursor && under(bare(this.cursor))) this.cursor = dirOf(list[0]);
    this.refresh(cx);
  }

    // Opens the New file / New folder dialog. A folder in the tree puts the new thing inside
    // it; a file (or nothing) beside it, in that folder's parent; with a file open in the
    // editor, in that file's folder.
    //
    // Refused while the open file has unsaved edits: creating opens the new file and replaces
    // this one, dropping the edits without a word.
  newThing(kind, cx) {
    if (!this.root) return;
    // Unsaved text is no longer a reason to refuse: creating a file closes this one, and
    // closing writes a draft (spec 0027), so nothing is lost. It used to notify and stop,
    // which meant "Ctrl+S first" for work the panel was perfectly able to keep.
    if (this.file && this.dirty) this.flushDraft();
    let dir;
    if (this.file) dir = dirOf(this.file);
    else {
      const cur = this.rows().find((r) => r.rel === this.cursor);
      dir = cur ? (cur.e.dir ? cur.rel : dirOf(cur.rel)) : "";
    }
    openOverlay({
      mod: MOD, kind: "dialog", width: 380, height: 200,
      props: { dialog: { kind, root: this.root, on: this.on, dir } },
    });
  }

  // Every fold header goes through here: the mouse, Enter, Space and `l`. The History fold is
  // the one whose contents are a process (issue #5). It is not read while closed, so opening
  // it asks for the log rather than trusting whatever was on screen before it was folded.
  toggleFold(fold, cx) {
    const wasFolded = this.folded[fold];
    this.folded = { ...this.folded, [fold]: !wasFolded };
    if (fold === "history" && wasFolded) this.readLog(cx);
    cx.notify();
  }

    // A virtual list's rows cannot hold handlers, so the list reports the row and a second
    // press on the same row within 450 ms is the double-click.
    //
    // `mods` is the modifiers held when the press landed, captured by the list's own
    // `on_mouse_down` because `on_item_click` does not carry them. Ctrl toggles one row, Shift
    // takes the range from the anchor, a plain press clears the set.
  press(key, cx, mods = {}) {
    const rows = this.rows();
    const r = rows.find((x) => keyOf(x) === key);
    // A fold's header is a control: pressing it folds or unfolds its rows and leaves the
    // selection alone, so the file under the cursor stays the file the keys act on.
    if (r?.fold) { this.toggleFold(r.fold, cx); return; }
    // A folder of the working tree's file tree is a control too: it folds, and it leaves
    // the selection alone so the file under the cursor stays the one the keys act on.
    if (r?.folder) {
      const next = new Set(this.closedWork);
      if (next.has(r.dir)) next.delete(r.dir); else next.add(r.dir);
      this.closedWork = next; cx.notify(); return;
    }
    // The next page is a control, like a fold: pressing it loads, it does not select.
    if (r?.more) { this.loadMoreLog(cx); return; }
    // The uncommitted row is not a commit: it opens the working tree's own fold rather
    // than a second list of the same files.
    if (r?.dirty) {
      this.chg = { ...this.chg, commit: null };
      this.folded = { ...this.folded, work: false };
      const first = this.rows().find((x) => x.section && !x.header && !x.fold && !x.folder && !x.commit && !x.dirty && !x.more);
      if (first) { this.cursor = first.key ?? first.rel; this.scrollTo = first.rel; }
      cx.notify(); return;
    }
    // A section header is a label, not a row: pressing it clears the set instead of
    // selecting something that cannot be staged or deleted.
    if (!r || r.header) { this.marks = new Set(); this.cursor = ""; cx.notify(); return; }
    const rel = key;
    const now = Date.now(), double = this.lastPress?.rel === rel && now - this.lastPress.at < 450;
    this.lastPress = double ? null : { rel, at: now };
    this.handle.focus();

    const toggle = Boolean(mods.control || mods.platform);
    const range = Boolean(mods.shift) && !toggle;
    if (toggle) {
      // Ctrl+Click adds or removes one row and keeps the anchor where it was.
      if (this.marks.has(rel)) this.marks.delete(rel); else this.marks.add(rel);
      this.cursor = rel;
      if (!this.marks.size) this.anchor = rel;
    } else if (range) {
      // Shift+Click takes everything between the anchor and here, in the order the
      // list shows it, so a range across a collapsed folder is exactly what is on screen.
      // Only files are marked: the folder, fold and commit rows in between are controls.
      const all = rows.filter((x) => !x.header && !x.fold && !x.folder && !x.commit && !x.more).map(keyOf);
      const to = all.indexOf(rel);
      const from = all.indexOf(this.anchor ?? rel);
      if (from >= 0 && to >= 0) {
        this.marks = new Set(all.slice(Math.min(from, to), Math.max(from, to) + 1));
        this.cursor = rel;
      }
    } else {
      // A plain click clears the set; the cursor alone is then the selection.
      this.marks = new Set();
      this.anchor = rel;
      this.cursor = rel;
    }

    if (this.view === "changes") {
      // In the Changes view a press picks the file whose diff shows below, rather than
      // opening it: the diff is the point of that view. A commit in the log opens its
      // files; a file in a commit shows its diff.
      if (!toggle && !range) {
        if (r.commit) this.showCommit(r.commit.sha, cx);
        else if (r.commitFile) this.showCommitDiff(r.rel, cx);
        else this.showDiff(r, cx);
      }
      cx.notify();
      return;
    }
    if (r.e.dir) { if (this.hits) this.jump(cx); else if (!double && !toggle && !range) this.toggle(rel, cx); }
        // A single click opens the file as a **temporary** tab, a double click keeps it (spec
        // 0042). A click that is part of a multi-select opens nothing, which is why `!toggle &&
        // !range` is checked first.
        //
        // A single click never hands the file to another program: `openFile` decides whether it
        // opens here at all.
    else if (!toggle && !range) this.openFile(rel, cx, !double);
    cx.notify();
  }

  // What a delete acts on: every marked row, or just the cursor. The cursor alone is
  // the single-selection case, so one code path serves both.
  targets() {
    if (this.marks.size) return [...this.marks];
    return this.cursor ? [this.cursor] : [];
  }

  // The rows behind `targets()`, looked up in the list as it is now. A row's key is its
  // path in the tree and section+path in the Changes view, so this works in both.
  targetRows() {
    const rows = this.rows().filter((r) => !r.header);
    const byKey = new Map(rows.map((r) => [keyOf(r), r]));
    return this.targets().map((k) => byKey.get(k)).filter(Boolean);
  }

  // ── keyboard ─────────────────────────────────────────────────────────────────────────
  // `extend` (Shift) grows the marked set from the anchor instead of moving the cursor
  // alone, so Shift+arrow and Shift+Click mean the same thing.
  move(rows, delta, extend = false, cx = null) {
    if (!rows.length) return;
    // Headers are labels, not rows: stepping over them keeps j/k on things that act.
    const pick = rows.filter((r) => !r.header);
    if (!pick.length) return;
    const at = pick.findIndex((r) => keyOf(r) === this.cursor);
    const next = Math.max(0, Math.min(pick.length - 1, at < 0 ? (delta > 0 ? 0 : pick.length - 1) : at + delta));
    // Shift+arrow ranges from the anchor, which is where the last plain move landed.
    // Without an anchor yet, the row the cursor is on becomes one.
    const anchorRel = this.anchor ?? this.cursor ?? keyOf(pick[next]);
    this.cursor = keyOf(pick[next]);
    if (extend) {
      const all = pick.filter((r) => !r.fold && !r.folder && !r.commit && !r.more).map(keyOf);
      const to = all.indexOf(this.cursor), from = all.indexOf(anchorRel);
      if (from >= 0) this.marks = new Set(all.slice(Math.min(from, to), Math.max(from, to) + 1));
    } else {
      this.marks = new Set();
      this.anchor = this.cursor;
    }
    if (this.view === "changes") {
      const row = pick[next];
      // A folder row is a control: moving onto it selects it (so Enter/Space can fold it)
      // but does not open a diff — it has no file behind it.
      if (row.folder) { this.scroll.scroll_to_item(rows.indexOf(row)); return; }
      if (row.commit) this.showCommit(row.commit.sha, cx);
      else if (row.commitFile) this.showCommitDiff(row.rel, cx);
      else this.showDiff(row, cx);
    }
    this.scroll.scroll_to_item(rows.indexOf(pick[next]));
  }

  // Cut / Copy: put the paths on the system clipboard as a file list, and their text on
  // the text clipboard so pasting into an editor gives the paths. A remote folder has no
  // local paths to give, so it is refused rather than half-written.
  putClipboard(msg, cx) {
    if (this.on) {
      notify({ title: "Not available on another machine", body: "The system file clipboard holds local paths", level: "warning", timeout: 3500 });
      return;
    }
    const paths = msg.rels.map((rel) => join(this.root, rel));
    const ctx = this.ctx;
    cx.spawn(async (cx) => {
      try {
        // Text first: it is synchronous and cannot fail, so a failed file list still
        // leaves the paths somewhere the person can use them.
        cx.write_to_clipboard?.(paths.join("\n"));
        await writeFileClipboard(paths, Boolean(msg.cut));
      } catch (e) {
        notify({ title: "Could not use the clipboard", body: String(e?.message ?? e), level: "error", timeout: 4000 });
      }
    });
  }

  // Rename asks for a new name in the same dialog the New file item uses, prefilled with
  // the current one so typing replaces it. The dialog's `kind: "rename"` is what makes
  // `create()` move instead of write.
  startRename(rel, cx) {
    this.cursor = rel;
    openOverlay({
      mod: MOD, kind: "dialog", width: 380, height: 200,
      props: { dialog: { kind: "rename", root: this.root, on: this.on, dir: dirOf(rel), from: rel } },
    });
  }

  // A copy of one entry, beside itself, named the way a file manager names it (spec 0062).
  // The menu's press arrives as data because the popup is a second copy of this mod, so the
  // work happens here on the panel.
  duplicate(rel, dir, cx) {
    if (this.on) {
      notify({ title: "Not available on another machine", body: "A copy runs on this computer", level: "warning", timeout: 3500 });
      return;
    }
    const ctx = this.ctx, root = this.root;
    cx.spawn(async (cx) => {
      const into = dirOf(rel);
      const foldCase = windows(null);
      // The listing is read from disk, not from `rows()`: the cached listing may be a tick
      // behind, and the name has to be decided on what is actually there.
      const taken = new Set();
      try {
        for (const e of (await listDir(join(root, into), null)).entries) taken.add(foldCase ? e.name.toLowerCase() : e.name);
      } catch (e) {
        notify({ title: "Cannot read that folder", body: `${into || "."}: ${String(e?.message ?? e)}`, level: "error", timeout: 4000 });
        return;
      }
      const name = duplicateName(baseOf(rel), Boolean(dir), taken, foldCase);
      const made = into ? `${into}/${name}` : name;
      const failed = await copyPaths([{ abs: join(root, rel), dest: join(root, made), dir: Boolean(dir) }], null);
      const error = failed.get(join(root, rel));
      if (error !== undefined) {
        notify({ title: "Could not duplicate", body: `${baseOf(rel)}: ${error}`, level: "error", timeout: 4000 });
        return;
      }
      if (!this.current(ctx)) return;
      // The cached listing for that folder is stale now, and patching it by hand is how a row
      // and the disk drift apart. Same as `paste`.
      this.entries.delete(into);
      this.refresh(cx);
      // Select and scroll to the copy, so the person can rename it at once — which is why
      // they duplicated it. Silent otherwise: a success that needs no answer says nothing.
      this.cursor = made;
      this.scrollTo = made;
      cx.notify();
    });
  }

    // Does this path have a change the Changes view would draw a diff for (spec 0063)? The
    // badge comes from the nearest checkout, but the **diff** comes from the outer `git` that
    // `changeRows(this.git)` walks, so the condition is asked of the same object `openDiff`
    // reads. Asking `marksFor` offered the row for a file in a nested checkout and then said
    // "no changes".
  hasChange(rel) {
    if (!rel || !this.git?.xy) return false;
    return this.git.xy.has(rel);
  }

  // A file's diff, in the view that already draws diffs (spec 0063). Not a second renderer
  // and not a pane: the Changes view has the two-column pairing, the character highlights and
  // the ruler, and this only navigates into it with the right row already selected.
  openDiff(rel, cx) {
    const rows = changeRows(this.git).filter((r) => r.rel === rel);
    if (!rows.length) {
      notify({ title: "No changes to show", body: rel, level: "info", timeout: 2500 });
      return;
    }
    // `MM` is two rows for one path. The working tree is the side a person is asking about
    // ("what did I change"), so the row that is not `staged` wins.
    const row = rows.find((r) => r.section !== "staged") ?? rows[0];
    this.setView("changes", cx);
    this.folded = { ...this.folded, work: false };
    this.chg = { ...this.chg, commit: null };
    this.cursor = row.key;
    this.scrollTo = row.rel;
    this.showDiff(row, cx);
    cx.notify();
  }

    // Opens every folder on the way to the open file, puts the cursor on it and scrolls to it
    // (spec 0065) — the other direction of what the left bar shows.
    //
    // A commit's version reveals nothing: `fileRev` means the text came from `git show`, the
    // path may not exist, and there is no row to land on.
  revealFile(rel, cx) {
    const target = rel ?? this.file;
    if (!target || (rel === undefined && this.fileRev)) return;
    // Every folder on the way has to be open: a collapsed grandparent hides the row no matter
    // what the parent is. `open()` already adds every ancestor and takes a callback for
    // exactly this case — scroll once the folders are in.
    const missing = ancestors(target).filter((d) => !this.folders.has(d));
    this.setView("tree", cx);
    this.cursor = target;
    this.scrollTo = target;
    if (missing.length) this.open([target], cx, () => { this.scrollTo = target; });
    else cx.notify();
  }

    // ── what a dialog copy reports (spec 0066) ───────────────────────────────────────────
    // A rename and a delete both run in a **second copy** of this mod, so their `setUndo` filled
    // that copy's `globalThis` and this panel's slot stayed null — `Ctrl+Z` answered "Nothing to
    // undo" every time.
    //
    // The record therefore travels on the message that already reports the change, and these
    // install it in the copy that owns the key. Methods rather than inline in `render`, so the
    // cross-copy shape can be tested: that difference is the whole bug.

  // A rename finished: install its undo, then re-key the path everywhere it is held so the
  // tree, the marks and an open editor all follow it.
  tookRenamed(re, cx) {
    if (re.undo) this.setUndo(re.undo);
    this.rekey(re.from, re.to, cx);
  }

  // A delete finished: install its undo, then drop the path (and a folder's subtree) from the
  // tree at once. An **undo-only** message carries `rels: []` — deletions are published per
  // entry so rows leave as the batch reports back, and the record is only known at the end —
  // and `forget([])` would walk every cached folder to remove nothing.
  tookDeleted(gone, cx) {
    if (gone.undo) this.setUndo(gone.undo);
    const rels = gone.rels ?? gone.rel;
    if (rels && (!Array.isArray(rels) || rels.length)) this.forget(rels, cx);
  }

    // Paste reads the clipboard now, not when Cut was pressed: it belongs to the desktop, so
    // what is in it at this moment is the truth. A cut is consumed by pasting — the list is
    // rewritten as a copy — so a second paste does not move what is gone.
    //
    // `Add Files…` and a drop from Explorer land here too: the same act from a different source
    // (spec 0055 item 2). Local only — the picker answers paths on *this* machine.
  bringIn(paths, into, cx) {
    if (!paths?.length) return; // cancelled: say nothing
    if (this.on) {
      notify({ title: "Not available on another machine", body: "These files are on this computer", level: "warning", timeout: 3500 });
      return;
    }
    const ctx = this.ctx, root = this.root;
    cx.spawn(async (cx) => {
      const foldCase = windows(null);
      // The names already there, read from disk rather than from `rows()`: the cached
      // listing does not yet know about a file a previous copy in this same batch wrote.
      const taken = new Set();
      try {
        for (const e of (await listDir(join(root, into), null)).entries) taken.add(foldCase ? e.name.toLowerCase() : e.name);
      } catch (e) {
        notify({ title: "Cannot read that folder", body: `${into || "."}: ${String(e?.message ?? e)}`, level: "error", timeout: 4000 });
        return;
      }
      // A name already in the folder gets a free one instead of an overwrite — the same
      // rule a paste follows. A file picked from the folder it is already in is skipped:
      if (!jobs.length) return;
      const failedFor = await copyPaths(jobs.map((job) => ({ abs: job.abs, dest: job.dest })), null);
      const failed = [], made = [];
      for (const job of jobs) {
        const error = failedFor.get(job.abs);
        if (error !== undefined) failed.push(`${baseOf(job.abs)}: ${error}`);
        else made.push(job.rel);
      }
      if (!this.current(ctx)) return;
      for (const rel of made) this.entries.delete(dirOf(rel));
      this.refresh(cx);
      if (failed.length) notify({ title: "Some could not be added", body: failed.slice(0, 3).join(" · "), level: "error", timeout: 5000 });
    });
  }

  // `Add Files…`: the system picker, then the same copier. A dialog that closed could not
  // wait for a picker, so this runs from the menu's row on the panel.
  addFiles(into, cx) {
    if (this.on) {
      notify({ title: "Not available on another machine", body: "The picker lists this computer's files", level: "warning", timeout: 3500 });
      return;
    }
    const ctx = this.ctx;
    cx.spawn(async (cx) => {
      let got;
      try { got = await pickFiles({ prompt: "Add", multiple: true }); }
      catch (e) { notify({ title: "Could not open the picker", body: String(e?.message ?? e), level: "error" }); return; }
      if (!got?.length) return;
      if (!this.current(ctx)) return;
      this.bringIn(got, into, cx);
    });
  }

  paste(into, cx) {
    if (this.on) {
      notify({ title: "Not available on another machine", body: "The system file clipboard holds local paths", level: "warning", timeout: 3500 });
      return;
    }
    const ctx = this.ctx, root = this.root;
    cx.spawn(async (cx) => {
      let clip;
      try { clip = await readFileClipboard(); }
      catch (e) { notify({ title: "Could not read the clipboard", body: String(e?.message ?? e), level: "error" }); return; }
      if (!clip.paths.length) {
        notify({ title: "Nothing to paste", body: "The clipboard holds no files", level: "info", timeout: 1800 });
        return;
      }
      // Only what is inside this folder: a paste is a move within one tree, and copying a
      // file in from elsewhere would need a decision about where its folder goes.
      const inside = clip.paths.filter((p) => relTo(root, p) !== null);
      if (!inside.length) {
        notify({ title: "Not from this folder", body: "Paste moves files inside the folder this panel shows", level: "warning", timeout: 4000 });
        return;
      }
            // The names already in the target, read from disk rather than `rows()`: that is built
            // from the cached listing, which does not know about a file the previous paste in this
            // same loop just wrote. `listDir` is the tree's own reader, so a remote folder behaves
            // the same way.
            //
            // A failure is reported and the paste stops. Swallowed, an empty `taken` made `freeName`
            // return the original name, so the paste collided and the failure read as "a file of
            // that name already exists" rather than "the folder could not be read".
      const taken = new Set();
      const foldCase = windows(null);
      try {
        for (const e of (await listDir(join(root, into), null)).entries) taken.add(foldCase ? e.name.toLowerCase() : e.name);
      } catch (e) {
        notify({ title: "Cannot read that folder", body: `${into || "."}: ${String(e?.message ?? e)}`, level: "error", timeout: 4000 });
        return;
      }
      const jobs = topMost(planPaste(inside, root, into, clip.cut, taken, foldCase));
      // A copy and a cut are the same shape now: one process for the batch, the difference
      // being whether the source is removed afterwards (spec 0039). `dir` is not needed —
      // `Copy-Item -Recurse` copies a folder whether or not the caller knew it was one.
      const failedFor = clip.cut
        ? await movePaths(jobs.map((job) => ({ abs: job.abs, dest: job.dest })), null)
        : await copyPaths(jobs.map((job) => ({ abs: job.abs, dest: job.dest })), null);
      const failed = [], moved = [], made = [];
      for (const job of jobs) {
        const error = failedFor.get(job.abs);
        if (error !== undefined) failed.push(`${job.src}: ${error}`);
        else (clip.cut ? moved : made).push(job.rel);
      }
      if (clip.cut && moved.length) {
        // A cut is a move, so it can be taken back (spec 0055 item 3). Recorded per path so
        // an undo moves each one back where it came from, in one process.
        this.setUndo({
          kind: "move", root, on: null, at: Date.now(),
          items: jobs.filter((job) => !failedFor.has(job.abs))
            .map((job) => ({ rel: job.rel, now: job.dest, was: job.abs })),
        });
        // The cut is spent. Rewrite it as a copy of what now sits in the new place, so a
        // second paste duplicates instead of trying to move a path that is no longer there.
        await writeFileClipboard(moved.map((rel) => join(root, rel)), false).catch(() => {});
      }
      if (!this.current(ctx)) return;
      for (const rel of [...moved, ...made]) this.entries.delete(dirOf(rel));
      this.refresh(cx);
      if (failed.length) notify({ title: "Some could not be pasted", body: failed.slice(0, 3).join(" · "), level: "error", timeout: 5000 });
    });
  }

  // Every place a path is a key has to move with the file: the cached listing entry, the
  // open-folder set, the size cache, the marks, the cursor, and the editor. A folder's
  // whole subtree moves too, which is why this is a prefix rewrite and not a rename of one
  // key. Missing one of these left a row pointing at a path that no longer exists.
  rekey(from, to, cx) {
    const map = (p) => (p === from ? to : p.startsWith(from + "/") ? to + p.slice(from.length) : p);
    const remap = (key) => {
      const cut = key.indexOf(":");
      return cut < 0 ? map(key) : key.slice(0, cut + 1) + map(key.slice(cut + 1));
    };
    for (const [dir, rows] of [...this.entries]) {
      const next = map(dir);
      const changed = rows.map((e) => {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        const moved = map(rel);
        if (moved === rel) return e;
        return { ...e, name: baseOf(moved) };
      });
      if (next !== dir) this.entries.delete(dir);
      this.entries.set(next, changed);
    }
    this.folders = new Set([...this.folders].map(map));
    this.sizes = new Map([...this.sizes].map(([k, v]) => [map(k), v]));
    this.marks = new Set([...this.marks].map(remap));
    if (this.cursor) this.cursor = remap(this.cursor);
    if (this.file) this.file = map(this.file);
    // A document's id carries its path, so a rename re-keys it too — otherwise the strip
    // would show the old name and `doc()` would stop finding the active tab (spec 0028).
    for (const d of this.docs) {
      const moved = map(d.rel);
      if (moved === d.rel) continue;
      d.rel = moved;
      d.id = FileTree.idOf(this.on, moved);
    }
    if (this.active && !this.docs.some((d) => d.id === this.active)) {
      this.active = this.docs.find((d) => d.rel === map(from))?.id ?? this.docs[0]?.id ?? null;
    }
    // A draft follows its file: a rename moves the key, so the text is still found under
    // the new name and is not left behind as an orphan under the old one (spec 0027).
    if (!this.on) {
      for (const d of draftAll()) {
        if (d.root !== this.root || d.on !== null || d.rel !== from && !d.rel.startsWith(from + "/")) continue;
        const next = map(d.rel);
        try {
          const raw = localStorage.getItem(d.key);
          if (raw) { localStorage.setItem(draftKey(this.root, null, next), raw); localStorage.removeItem(d.key); }
        } catch {}
      }
    }
    // The editor's `base` was read from the old path; saving writes to the new one, so the
    // snapshot still matches — the bytes did not change, only the name.
    this.refresh(cx);
  }

  // A dialog copy made something (spec 0086). The key is read on this frame — `setShared`
  // re-renders every copy — but the reveal waits one frame: `EditorState.new` is refused
  // while a frame is being drawn (issue #4), and the text menu's `timer.after(0)` is the
  // measured one-frame deferral (spec 0072). The mount check is 0086's: a re-mount must not
  // be written by the copy that is going away.
  readCreated(cx) {
    const made = shared(`${NAME}.created`);
    if (!made || made.n === this.seenCreated) return;
    // No folder yet: keep the event for the frame that has one, rather than consuming it
    // against `null` and losing the tab.
    if (!this.root) return;
    this.seenCreated = made.n;
    if (made.root !== this.root) return;
    cx.timer.after(0, (acx) => {
      if (this.mountId !== globalThis.__filetreeMount) return;
      if (made.root !== this.root) return;
      this.revealCreated(made.rel, made.kind, acx);
    });
  }

  revealCreated(rel, kind, cx) {
    this.setView("tree", cx);
    this.cursor = rel;
    // A file this code just created is empty: build its editor around that empty text.
    // `show()` read it asynchronously and, for a `.md`, rendered Markdown — so an empty file
    // had neither a body nor a code pane and the panel fell through to "Loading file…"
    // (issue #1). `base: ""` makes it immediately editable and savable.
    //
    // The build used to sit in `open()`'s callback below, after the folder read. That callback
    // can land after a re-mount — closing the dialog that created the file is exactly when a
    // re-mount arrives — and a build from the old mount stamps the shared document with an id
    // whose states the host has freed, so the next mount's `Editor.new` throws (issue #2).
    // `readCreated` calls this one frame after render because `EditorState.new` is refused
    // during a draw (issue #4); it checks the mount before calling, so the build still cannot
    // land on a mount that is gone.
    if (kind === "file") {
      const id = FileTree.idOf(this.on, rel);
      let doc = this.docs.find((d) => d.id === id);
      if (doc) {
        // Already open: reuse the object instead of `closeDoc()`. Closing releases its state,
        // and the host refuses release (like notify) while a frame is being drawn (spec 0060);
        // the old code could close here because it ran after the folder read. A file just
        // created on disk is empty, so the stale text goes with the new editor below.
        doc.base = ""; doc.text = null; doc.md = null; doc.img = null; doc.error = null;
        doc.fileRev = null; doc.dirty = false; doc.temporary = false; doc.warned = false; doc.editor = 0;
      } else {
        doc = { id, rel, fileRev: null, code: null, md: null, img: null, error: null,
          base: "", text: null, editor: 0, dirty: false, warned: false, pinned: false, temporary: false };
        this.docs.push(doc);
      }
      this.active = id;
      // A file that was just created is empty, so any draft under its path is from a file
      // that used to be there and is not this one. Dropping it keeps a new file from
      // opening with a stranger's text in it.
      draftDrop(this.root, this.on, rel);
      this.buildEditor(doc, "");
    }
    // `acx` is the task's own context, handed over by `open()`; the `cx` passed to `open()` is
    // the timer's context and is valid for that call. Everything that schedules work from here
    // on uses `acx` — see the note in `open()`. `open` only expands the folder and scrolls now:
    // the tab is already in `docs`, so a stale mount losing this callback costs a scroll, not
    // a tab.
    this.open(ancestors(rel), cx, (acx) => {
      this.scrollTo = rel;
      // Taking the keyboard needs a retry, not one call — see `focusEditorSoon`.
      if (kind === "file") this.focusEditorSoon(acx);
    });
  }

  key(e, cx) {
    const k = e.key, rows = this.rows(), cur = rows.find((r) => keyOf(r) === this.cursor);
    const ctrl = Boolean(e.modifiers?.control || e.modifiers?.platform);
    // Find in the open file (spec 0029). `Ctrl+F` opens it, `Ctrl+Alt+F` also shows the
    // replacement row, and a second `Ctrl+F` closes it. These are checked before anything
    // else so the editor never sees the chord.
    if (ctrl && k === "f" && this.code) {
      const alt = Boolean(e.modifiers?.alt);
      if (this.findOpen && !alt) this.closeFind(cx);
      else this.openFind(cx, alt || this.findReplace);
      cx.stop_propagation();
      return;
    }
        // Tabs (spec 0028). `Ctrl+W` closes the active one; a dirty tab goes through the guard, so
        // it never loses work silently.
        //
        // `Ctrl+Tab` / `Ctrl+PageUp` / `Ctrl+PageDown` are **not** handled here — the app binds
        // all three globally (`tab.next` / `tab.prev`) and they never arrive. Stepping the strip
        // is `filetree-pro.next` / `.prev` in keys.json, through `nextCommand`.
    if (ctrl && k === "w" && this.file) {
      this.requestClose(cx);
      cx.stop_propagation();
      return;
    }
    // The find bar has the keyboard: Esc closes it and gives the text back. `findTyping`
    // is the bar's own flag — `typing` belongs to the tree's search box and is false here,
    // so reusing it would have made this branch unreachable.
    if (this.findOpen && k === "escape" && this.findTyping) {
      this.closeFind(cx);
      cx.stop_propagation();
      return;
    }
    // Ctrl+S saves from the list or from the editor; the editor must not see it.
    if (ctrl && k === "s") { this.save(cx); cx.stop_propagation(); return; }
    // The find bar's input has the keyboard: the query's letters are the input's, not the
    // tree's (spec 0069). Without this bail every key fell through — `d` ran
    // `deleteSelected()` and opened the delete dialog, `n` opened the new-file dialog, `j`/`k`
    // moved the tree's cursor and `Ctrl+C` copied the file's path.
    //
    // `findTyping`, not `typing`: `typing` belongs to the tree's filter box. Placed here, so
    // the chords above keep their meaning while the bar is open (`Ctrl+F` closes it, `Ctrl+W`
    // closes the tab, `Esc` gives the text back, `Ctrl+S` saves) and everything below —
    // `Ctrl+Z`, cut/copy/paste, the tree's keys — is the input's.
    if (this.findOpen && this.findTyping) return;
    // `Ctrl+Z` takes back the last change (spec 0055 item 3) — but **only when the editor is
    // not the one with the keyboard**: inside it, `Ctrl+Z` is the text undo, which is the
    // host's and the more expected meaning. Checked here, above the `editing` bail, because
    // the tree's own `Ctrl+Z` has to be reachable while a file is open beside it.
    if (ctrl && k === "z" && !this.editing && !Boolean(e.modifiers?.shift)) {
      this.undoLast(cx);
      cx.stop_propagation();
      return;
    }
        // Editing commands (spec 0044), **above the `editing` bail** — the editor has the keyboard
        // here and that branch returns before anything below it.
        //
        // `Ctrl+/` comments, `Ctrl+B`/`Ctrl+I`/`` Ctrl+` `` wrap in Markdown, `Ctrl+Shift+D`
        // duplicates. Move-line is absent: every arrow chord is consumed by the editor before a
        // mod sees it (measured — see the spec).
    if (ctrl && this.file && this.editing) {
      const shiftKey = Boolean(e.modifiers?.shift);
      const altKey = Boolean(e.modifiers?.alt);
            // The chords 0054 added match on `keystroke`, not `key`: `Ctrl+Shift+7` reports `&` on a
            // US layout and `7` on a German one, while the chord is the same on both and is the
            // spelling a key binding uses. `cmd` is the host's spelling of the platform modifier, so
            // it folds into `ctrl`.
      const stroke = String(e.keystroke ?? "").replace(/^cmd-/, "ctrl-");
      const name = k === "/" ? "comment"
        : k === "d" && shiftKey ? "duplicate"
        : k === "b" && !shiftKey ? "bold"
        : k === "i" && !shiftKey ? "italic"
        : k === "`" && !shiftKey ? "code"
        : stroke === "ctrl-alt-x" ? "strike"
        : stroke === "ctrl-k" ? "link"
        : stroke === "ctrl-shift-7" ? "bullets"
        : stroke === "ctrl-shift-8" ? "numbers"
        : stroke === "ctrl-shift-9" ? "tasks"
        : null;
      if (name && this.editCommand(name, cx)) { cx.stop_propagation(); return; }
      // The address under the caret, opened in the browser (spec 0054). A command, not a
      // `Ctrl`+click: the editor owns its mouse events, but a chord reaches the mod.
      if (stroke === "ctrl-alt-l" && this.code) {
        this.openLink(cx);
        cx.stop_propagation();
        return;
      }
    }
    // Cut / Copy / Paste. These are the desktop's shortcuts, so they must not reach the
    // editor or the search box while either has the keyboard — the check comes before the
    // `typing` bail only to keep the order readable, and it returns untouched when typing.
    if (ctrl && (k === "x" || k === "c" || k === "v")) {
      if (this.typing || (this.file && this.editing)) return;
      // Both act on the tree only: the Changes view's rows are git statuses, not paths
      // that a move or a copy could use.
      if (this.view === "tree") {
        if (k === "v") this.paste(this.file ? dirOf(this.file) : this.folderForPaste(), cx);
        else {
          const here = this.targets();
          if (here.length) this.putClipboard({ rels: here.map((t) => t.rel), dirs: here.map((t) => Boolean(t.dir)), cut: k === "x" }, cx);
        }
        cx.stop_propagation();
      }
      return;
    }
    if (this.typing) {
      if (k === "escape") { if (this.query) this.clearSearch(cx); else this.handle.focus(); }
      else if (k === "down" || k === "up") this.move(rows, k === "down" ? 1 : -1, false, cx);
      else return;
      cx.stop_propagation(); cx.notify(); return;
    }
    // The commit box has the keyboard: it types, and Enter commits from its own handler.
    if (this.commitTyping) return;
    // The editor has the keyboard: it types, we only watch for leaving it.
    if (this.file && this.editing) {
            // A pair opener typed over a selection wraps it (spec 0060 item 3). Runs on `key_char`
            // **before the editor inserts the character** — `file-editor`'s place — and stops the
            // event so it is not typed twice. Inferring it after the fact could not tell a deletion
            // from a replacement and turned `- [ ]` into `[[[[[ ]]]]]`.
            //
            // The failure is safe: if the host has already collapsed the selection, `surroundPair`
            // answers null and the keystroke falls through — today's behaviour, minus the
            // corruption.
      if (!this.findOpen && this.code) {
        const ch = e.key_char;
        if (typeof ch === "string" && ch.length === 1 && !ctrl && !e.modifiers?.alt && !e.modifiers?.platform) {
          const d = this.doc();
          if (d?.code && this.applyEdit(surroundPair(d.code.value(), d.code.selected_range(), ch, isMarkdown(d.rel)), cx)) {
            cx.stop_propagation();
            return;
          }
        }
      }
      if (k === "escape") { this.code?.blur(); cx.stop_propagation(); cx.notify(); }
      return;
    }
    const shift = e.modifiers?.shift;
    if (this.file) {
      // `Esc` and `←` no longer close the file (spec 0031): the tree is on screen, there is
      // nothing to "go back" to, and throwing the file away put the tab strip out of reach.
      // They fall through to the tree's own `Esc` / `←` below. Closing is `Ctrl+W` or the
      // tab's `×`, both through 0027's guard; the editor, handled above, blurs on `Esc`.
      //
      // A keyboard on neither — `editing` false but the editor focused, the state right after
      // a click in the file half — gets an explicit `handle.focus()`, so `Esc` means "the tree
      // has it now". Everything the tree already binds belongs to the tree, because its
      // cursor is what the next `Enter` opens.
      if (k === "escape") this.handle.focus();
      // Wrapping is about looking at the file, not writing it, so unlike `e` / `r` / `o` it
      // does not ask for `base !== null`: a commit's version and a read-only file wrap too.
      // It is allowed in both views as well — `w` has no meaning in Changes, where the other
      // three do.
      if (k === "w" && this.code) { this.toggleWrap(cx); cx.stop_propagation(); cx.notify(); return; }
      if (this.view === "tree") {
        if (k === "e" && this.base !== null) { this.edit(cx); cx.stop_propagation(); cx.notify(); return; }
        if (k === "r" && this.base !== null) { this.show(this.file, cx, false, false, this.fileRev); cx.stop_propagation(); cx.notify(); return; }
        if (k === "o" && !this.on) { openExternal(join(this.root, this.file)).catch(() => {}); cx.stop_propagation(); cx.notify(); return; }
      }
    }
    if (k === "up" || k === "k") this.move(rows, -1, shift, cx);
    else if (k === "down" || k === "j") this.move(rows, 1, shift, cx);
    else if (k === "pageup") this.move(rows, -10, shift, cx);
    else if (k === "pagedown") this.move(rows, 10, shift, cx);
    else if (k === "home") this.move(rows, -rows.length, shift, cx);
    else if (k === "end") this.move(rows, rows.length, shift, cx);
    else if (k === "/") { this.input.focus(); }
    // F2 renames the row under the cursor, the file manager convention.
    else if (k === "f2" && this.view === "tree") {
      const t = this.targets();
      if (t.length === 1) this.startRename(t[0].rel, cx);
    }
    else if (k === ".") { this.showHidden = !this.showHidden; this.savePrefs(); }
    else if (k === "escape") {
      if (this.query) this.clearSearch(cx);
      else if (this.view === "changes" && this.chg.commit) this.chg = { ...this.chg, commit: null };
      else if (this.marks.size) this.marks = new Set();
      else this.cursor = "";
    }
    // Select all in the list, the way a file manager does. In the Changes view only files
    // are selectable: the folder rows, the fold titles and the commit rows are controls,
    // and marking them would put things in `marks` that no git action can act on.
    else if (k === "a" && ctrl) {
      const sel = this.view === "changes" ? rows.filter((r) => r.section && !r.commitFile) : rows.filter((r) => !r.header);
      this.marks = new Set(sel.map(keyOf));
      if (this.cursor) this.anchor = this.cursor;
    }
    else if (/^[1-9]$/.test(k) && VIEWS[Number(k) - 1]) this.setView(VIEWS[Number(k) - 1][0], cx);
    // ── the Changes view's own keys ──
    else if (this.view === "changes" && k === "s") { this.gitAct("stage", cx); cx.stop_propagation(); return; }
    else if (this.view === "changes" && k === "u") { this.gitAct("unstage", cx); cx.stop_propagation(); return; }
    else if (this.view === "changes" && k === "x") { this.gitAct("discard", cx); cx.stop_propagation(); return; }
    else if (this.view === "changes" && k === "c") { this.commitInput?.focus(); cx.stop_propagation(); return; }
    else if (this.view === "changes" && k === "l") {
      // `l` reads the log the first time and then folds it: the history is a part of this
      // view, not a mode to enter and leave, so the changes stay visible beside it.
      if (this.chg.commit) this.chg = { ...this.chg, commit: null };
      else if (!this.chg.log) this.readLog(cx);
      else this.toggleFold("history", cx);
      cx.stop_propagation(); return;
    }
    else if (this.view === "changes" && k === "r") { this.readChanges(cx); cx.stop_propagation(); return; }
    // The history's scope, the same toggle as the button. Plain `a` is free here;
    // `Ctrl+A` stays select-all.
    else if (this.view === "changes" && k === "a" && !ctrl) {
      this.setLogScope({ all: !this.logScope.all }, cx);
      cx.stop_propagation(); return;
    }
    else if (this.view === "changes" && k === "enter") { if (cur && !cur.header) this.openFile(cur.rel, cx); cx.stop_propagation(); return; }
    else if (k === "n") { this.newThing(shift ? "folder" : "file", cx); cx.stop_propagation(); return; }
    else if (k === "d") { if (this.targets().length) this.deleteSelected(); cx.stop_propagation(); return; }
    else if (!cur || cur.header) return;
    else if ((k === "right" || k === "l") && cur.e.dir && !cur.open) this.toggle(cur.rel, cx);
    else if (k === "left" || k === "h") { if (cur.e.dir && cur.open && !this.hits) this.toggle(cur.rel, cx); else if (dirOf(cur.rel) || cur.depth) { this.cursor = dirOf(cur.rel); this.scrollTo = this.cursor; } }
    else if (k === "enter") {
      if (cur.fold) this.toggleFold(cur.fold, cx);
      else if (cur.folder) this.press(cur.key, cx);
      else if (this.hits) this.jump(cx); else if (cur.e.dir) this.toggle(cur.rel, cx); else this.openFile(cur.rel, cx);
    }
    else if (k === "space") {
      if (cur.fold) this.toggleFold(cur.fold, cx);
      else if (cur.folder) this.press(cur.key, cx);
      else if (cur.e.dir) this.toggle(cur.rel, cx); else this.show(cur.rel, cx);
    }
    else if (k === "p" && !cur.e.dir) this.show(cur.rel, cx);
    else if (k === "y") copy(cx, shift ? join(this.root, cur.rel) : cur.rel);
    else if (k === "a") sendToAgent(cx, join(this.root, cur.rel));
    else return;
    cx.stop_propagation(); cx.notify();
  }

  // ── drawing ──────────────────────────────────────────────────────────────────────────
  // A text toggle for the history's scope. Same box as `button()` but wider, because two
  // words carry meaning that a glyph cannot, and with the on-state filled rather than only
  // recoloured: at 20px a colour change alone is easy to miss.
  scopeBtn(id, label, tip, on, onClick, t, R) {
    return div().id(id).h(20).px(5).flex_none().flex().items_center().justify_center().rounded(R).cursor_pointer()
      .text_size(11).text_color(on ? t.foreground : t.dim).when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { onClick(cx); cx.notify(); })
      .child(label);
  }

  // The scope changed: the page restarts, because page 2 of the old scope means nothing in
  // the new one, and the log is read again.
  setLogScope(next, cx) {
    this.logScope = next; this.logLimit = LOG_PAGE; this.moreAsked = 0;
    this.savePrefs();
    if (this.view === "changes") this.readLog(cx);
    cx.notify();
  }

  button(id, label, tip, on, onClick, t, R) {
    return div().id(id).h(20).min_w(20).px(4).flex_none().flex().items_center().justify_center().rounded(R).cursor_pointer()
      .text_size(12).text_color(on ? t.foreground : t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { onClick(cx); cx.notify(); })
      .child(label);
  }

  // A fold's header inside the list: the history or the working tree, with how many rows
  // it holds. It is a list row rather than a fixed strip so the whole list scrolls as one
  // and the keyboard can land on it — `Enter` or `Space` folds it.
  foldRow(r, t, R) {
    const folded = this.folded[r.fold], color = r.fold === "history" ? t.ansi5 ?? t.accent : t.ansi2 ?? t.accent;
    return h_flex().id(`ft-${r.key}`).h(24).flex_none().px(6).gap(6).items_center().rounded(R).cursor_pointer().text_size(11)
      .hover((s) => s.bg(t.hover))
      .child(svg(ICON(folded ? "chevron-right" : "chevron-down")).size(11).flex_none().text_color(t.dim))
      .child(div().flex_none().font_semibold().text_color(t.foreground).child(r.title ?? (r.fold === "history" ? "History" : "Working tree")))
      .when(r.count !== null, (el) => el.child(div().flex_none().text_color(t.dim).child(String(r.count))))
      .when(Boolean(r.scope), (el) => el.child(div().flex_none().text_size(10).text_color(t.accent).child(r.scope)))
      .child(div().flex_1())
      .when(folded, (el) => el.child(div().flex_none().text_color(t.dim).child("folded")));
  }

    // A commit's header: subject, author, age, the body when there is one, and the totals — a
    // label for the files below it, not selectable.
    //
    // The body is capped by a fixed height, not a line count: there is no `line_clamp`, and
    // `max_h` in pixels is the same promise with a number this file knows (11px, 1.5 line
    // height).
  // A commit's header: subject, author and age, the body when there is one, and the
  // totals. A strip above the list rather than a row inside it: `v_virtual_list` places
  // every row at one height, so a three-line block in the list overlapped the file row
  // under it. Above the list it also stays in sight while the files scroll.
  commitMeta(t) {
    const c = this.chg.commit, m = c?.meta;
    if (!m) return null;
    const files = c.files ?? [];
    const add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
    const body = (m.body ?? "").trim();
    // Capped by a pixel height: the API has no line clamp, and 11px text at 1.5 line
    // height makes 66px four lines. A commit body can be a changelog; four lines is what
    // a 372px panel can give it before the file list is pushed out of sight.
    return v_flex().id("ft-commit-meta").flex_none().px(10).pt(4).pb(6).gap(2).border_b(1).border_color(t.border)
      .child(div().text_size(12).font_medium().text_color(t.foreground).truncate().child(m.subject || "(no subject)"))
      .child(h_flex().gap(6).items_center().text_size(11).text_color(t.dim)
        .child(div().min_w(0).truncate().child(m.author || ""))
        .when(Boolean(m.when), (el) => el.child(div().flex_none().child("·")).child(div().flex_none().child(m.when)))
        .child(div().flex_1())
        .child(div().flex_none().child(`${files.length} file${files.length === 1 ? "" : "s"}`))
        .when(add > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`+${add}`)))
        .when(del > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`−${del}`))))
      .when(Boolean(body), (el) => el.child(div().text_size(11).text_color(t.muted).max_h(66).overflow_hidden().child(body)));
  }

  // The end of a page: pressing it reads the next one. It sits at the bottom of the
  // history, so it is also where a scroll-to-end lands.
  moreRow(t, R) {
    const busy = this.chg.loadingMore;
    return h_flex().id("ft-log-more").h(24).flex_none().px(8).gap(6).items_center().rounded(R).cursor_pointer().text_size(11)
      .text_color(busy ? t.dim : t.accent).hover((s) => s.bg(t.hover))
      .child(svg(ICON("chevron-down")).size(11).flex_none())
      .child(div().child(busy ? "Loading more commits…" : `Load ${LOG_PAGE} more commits`));
  }

  // A section label in the Changes view: the group's name, how many files, and the
  // group's +A −D. It is not selectable, so it carries no cursor or mark.
  // A folder of the working tree's file tree. It carries the whole subtree's count and
  // `+A −D`, so folding it away still says how much is inside. Click, Enter or Space folds.
  workFolderRow(r, t, R) {
    return h_flex().id(`ft-${r.key}`).h(22).flex_none().pl(6 + r.depth * 14).pr(10).gap(5).items_center().rounded(R)
      .cursor_pointer().hover((s) => s.bg(t.hover))
      .child(svg(ICON(r.closed ? "chevron-right" : "chevron-down")).size(10).flex_none().text_color(t.dim))
      .child(image(fileIcon(r.dir, true, !r.closed, settings().dark !== false)).size(14).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.foreground).child(r.label))
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child(String(r.count)))
      .when(r.add > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi2).child(`+${r.add}`)))
      .when(r.del > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi1).child(`−${r.del}`)));
  }

  // One changed file. The letter is the row's own side ("M " staged vs " M" not), the
  // path is shown in full because the tree's indentation means nothing here.
  // One changed file. The folder is the row above it in the working tree's tree, so the row
  // is `<icon> <name> … <letter> +A −D`: the status letter sits on the right, the way
  // VS Code's Source Control and Git Graph's commit details both draw it. On the left it
  // ate the indent and the tree stopped reading as a tree.
  changeRow(r, t, R) {
    const selected = r.key === this.cursor, marked = this.marks.has(r.key);
    // The letter's colour says which side of the index the row is on, because with the
    // section headers gone that is the only thing left to say it — and "MM" produces two
    // rows whose letters are identical. Green is in the index, yellow is not, red is a
    // delete or a conflict, the same tones the header dots used.
    const tone = tones(t);
    const color = r.letter === "D" || r.letter === "U" ? tone.red
      : r.letter === "?" || r.letter === "A" ? tone.green
      : r.section === "staged" ? tone.green : tone.yellow;
    const open = this.chg.diffOf === r.key;
    // A file inside an open commit has no folder rows around it, so it keeps its directory,
    // dimmed and truncating before the name.
    if (r.commitFile) {
      return h_flex().id(`ft-${r.key}`).h(ROW).flex_none().pl(10).pr(10).gap(6).items_center().rounded(R).cursor_pointer()
        .when(marked && !selected, (el) => el.bg(alpha(t.accent, 0.18)))
        .when(selected || open, (el) => el.bg(t.selected)).when(!selected && !marked && !open, (el) => el.hover((s) => s.bg(t.hover)))
        .child(image(fileIcon(r.rel, false, false, settings().dark !== false)).size(14).flex_none())
        .when(Boolean(dirOf(r.rel)), (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(dirOf(r.rel) + "/")))
        .child(div().min_w(0).truncate().text_size(11.5).text_color(t.foreground).when(selected, (el) => el.font_medium()).child(baseOf(r.rel)))
        .child(div().flex_1())
        .when(r.add > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi2).child(`+${r.add}`)))
        .when(r.del > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi1).child(`−${r.del}`)))
        .child(div().w(12).flex_none().text_right().text_size(11).font_semibold().text_color(color).child(r.letter));
    }
        // A file in the working tree's tree. Its indent matches a folder's at the same depth, and
        // it keeps a `chevron`-wide empty slot where a folder draws its arrow, so the icons line
        // up. The staged dot goes *in* that slot: outside it, marking a file would shift its icon
        // and the "MM" pair would no longer be the same row twice.
    return h_flex().id(`ft-${r.key}`).h(22).flex_none().pl(6 + (r.depth ?? 0) * 14).pr(10).gap(5).items_center().rounded(R).cursor_pointer()
      .when(marked && !selected, (el) => el.bg(alpha(t.accent, 0.18)))
      .when(selected || open, (el) => el.bg(t.selected)).when(!selected && !marked && !open, (el) => el.hover((s) => s.bg(t.hover)))
      .child(h_flex().w(10).flex_none().items_center().justify_center()
        .when(r.section === "staged", (el) => el.child(div().size(4).rounded(2).bg(tone.green))))
      .child(image(fileIcon(r.rel, false, false, settings().dark !== false)).size(14).flex_none())
      .child(div().min_w(0).truncate().text_size(11.5).text_color(t.foreground).when(selected, (el) => el.font_medium()).child(baseOf(r.rel)))
      .child(div().flex_1())
      .when(r.add > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi2).child(`+${r.add}`)))
      .when(r.del > 0, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.ansi1).child(`−${r.del}`)))
      .child(div().w(12).flex_none().text_right().text_size(11).font_semibold().text_color(color).child(r.letter));
  }

  // A commit in the log, with the lane graph painted as paths under the text, so the row is
  // a plain h_flex with an absolute layer behind it.
  //
  // A ref is a pill: the checked-out branch filled with its lane colour, a tag `ansi3`, and a
  // remote folded onto its branch as a second segment (Git Graph's `main origin/main`).
  //
  // The author is initials in a circle (spec 0032), tinted from a hash of the name so one
  // person is one colour in every repository and session. The fill is the tone at 19% with
  // the letters in the tone itself, not a solid circle with contrasting text: a solid fill
  // needs a per-theme foreground decision, and at 16px that is the difference between
  // readable and muddy on half the palettes.
  authorChip(name, t) {
    const tone = t[AUTHOR_TONES[hash(String(name ?? "")) % AUTHOR_TONES.length]] ?? t.accent;
    return div().flex_none().w(CHIP).h(CHIP).rounded(CHIP / 2).bg(alpha(tone, 0.19))
      .flex().items_center().justify_center().text_size(8.5).font_semibold().text_color(tone)
      .tooltip(String(name ?? ""))
      .child(initials(name));
  }

  refPill(pill, lane, t) {
    const mono = settings().font_family ?? "JetBrains Mono";
    const current = pill.kind === "branch" && pill.head;
    const edge = pill.kind === "tag" ? t.ansi3 ?? t.accent : pill.kind === "detached" ? t.accent : lane;
    const fg = current || pill.kind === "detached" ? t.background : pill.kind === "tag" ? t.ansi3 ?? t.accent : t.foreground;
    return h_flex().flex_none().h(16).rounded(4).border_1().border_color(edge).overflow_hidden()
      .when(current, (el) => el.bg(lane)).when(pill.kind === "detached", (el) => el.bg(t.accent))
      .child(h_flex().h_full().px(4).gap(3).items_center()
        .when(pill.kind === "branch", (el) => el.child(svg(ICON("git-branch")).size(9).flex_none().text_color(fg)))
        .child(div().max_w(REF_MAX * 6).truncate().font_family(mono).text_size(10).text_color(fg).child(pill.text)))
      .when(Boolean(pill.remote), (el) => el.child(h_flex().h_full().px(4).gap(3).items_center()
        .border_l(1).border_color(edge)
        .when(current, (d) => d.bg(alpha(t.background, 0.25)))
        // The remote's own name, not the branch: the branch is the left half, so repeating
        // it here read as two branches called master. `origin/master` → `origin`, which is
        // the question this half answers — where the branch is.
        .child(div().max_w(REF_MAX * 4).truncate().font_family(mono).text_size(10).text_color(current ? fg : t.muted)
          .child(pill.remote.slice(0, pill.remote.indexOf("/"))))));
  }

  logRow(r, t, R) {
    const c = r.commit, selected = r.key === this.cursor, marked = this.marks.has(r.key);
    const g = this.chg.graph, row = r.at >= 0 ? g?.rows?.[r.at] : null;
    const gw = gwOf(g);
    const pills = c.refs?.length ? refPills(c.refs) : [];
    const lane = toneOf(row?.colour ?? 0);
    const merge = (c.parents?.length ?? 0) > 1;
        // "You are here": the row HEAD sits on is tinted in its own lane colour, so it reads as
        // part of the line. The pill alone was not enough — in 300 rows it is easy to lose, and
        // folding History hid it entirely. Detached HEAD counts: `parseRefs` emits a `detached`
        // ref for a bare `HEAD`, and that is still the commit you are on.
    const here = pills.some((p) => p.head) || c.refs?.some((x) => x.kind === "detached");
    return h_flex().id(`ft-${r.key}`).h(ROW).flex_none().pr(10).gap(6).items_center().rounded(R).cursor_pointer()
      .tooltip(c.sha ? `${c.sha} · ${c.author ?? ""}` : "")
      .when(marked && !selected, (el) => el.bg(alpha(t.accent, 0.18)))
      // The selection wins over the tint: the cursor is what the keys act on.
      .when(here && !selected && !marked, (el) => el.bg(alpha(lane, 0.10)))
      .when(selected, (el) => el.bg(t.selected)).when(!selected && !marked, (el) => el.hover((s) => s.bg(t.hover)))
      .child(div().w(gw).flex_none().h(ROW).relative().when(Boolean(row), (el) => el.child(this.laneGraph(row, g, t, here, r.at))))
      // Who wrote it, not its sha (spec 0032). The sha is in the tooltip and in the commit's
      // own header, which is where someone who wants it looks.
      .when(!c.uncommitted, (el) => el.child(this.authorChip(c.author, t)))
      .when(c.uncommitted, (el) => el.child(div().flex_none().w(CHIP).h(CHIP)))
      // Labels and subject negotiate over one width (spec 0032): the label group may shrink
      // but is capped at 52% of the row, so a commit with many branches cannot eat the
      // subject, which is the reason the row exists.
      .when(pills.length > 0, (el) => el.child(h_flex().flex_shrink(1).min_w(0).max_w("52%").gap(4).items_center().overflow_hidden()
        .children(pills.slice(0, 2).map((p) => this.refPill(p, lane, t)))
        .when(pills.length > 2, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child(`+${pills.length - 2}`)))))
      // Medium on the selected row and on the HEAD row: selection and "you are here" are
      // different questions, so they get different weights rather than sharing one.
      .child(div().flex_1().min_w(0).truncate().text_color(c.uncommitted ? t.muted : merge ? t.dim : t.foreground).when(selected || here, (el) => el.font_medium()).child(c.subject || "(no subject)"))
      .when(this.width > 300, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(c.when ?? "")));
  }

    // The lane picture for one row, in plain boxes: `paint_path` is not legal inside a virtual
    // list's renderer (it is called twice per frame, to measure and to place) and a rejected
    // call there drops every row silently.
    //
    // Every segment is painted twice, as Git Graph does: a background-coloured halo 4px wide,
    // then the 2px colour. Where lines cross the halo cuts a gap, so the upper one reads as
    // passing over. A bend is drawn as a union of 2px discs along `curvePoints()` (spec 0082).
    //
    // A band runs from the **previous** row's dot to this one's, and is drawn here rather than
    // by the row above: this row paints last, and a row cannot paint below its own dot without
    // the next row's background covering it (spec 0083). That is what gives a bend a full row
    // instead of half of one.
    //
    // `here` is HEAD, not "is a merge": Git Graph rings `isCurrent` and fills everything else,
    // so a merge is read from its curve rather than its dot.
  laneGraph(row, g, t, here, idx) {
    const out = [], mid = ROW / 2;
    const prev = idx > 0 ? g.rows[idx - 1] : null;
    const last = !g.rows[idx + 1];
    const PAD = LINE_W / 2;
    const halo = (x, y) => div().absolute().top(y - HALO_W / 2).left(x - HALO_W / 2).w(HALO_W).h(HALO_W).rounded(HALO_W / 2).bg(t.background);
    const ink = (x, y, colour) => div().absolute().top(y - LINE_W / 2).left(x - LINE_W / 2).w(LINE_W).h(LINE_W).rounded(LINE_W / 2).bg(colour);
    // One band, from the previous row's dot (y = -mid) to this row's (y = mid). The dot at the
    // top belongs to the row above, which is already painted, so the band starts one radius
    // past it — otherwise its halo eats the dot's edge. The dot at the bottom is this row's and
    // is painted after, so it covers whatever the band leaves there.
    // `phase`: "both" (a whole band), or "halo" / "ink" for a straight painted in two passes.
    const band = (b, phase = "both") => {
      const x1 = laneX(b.from), x2 = laneX(b.to), colour = toneOf(b.colour);
      const atDot = Boolean(prev && prev.lane === b.from);
      const y0 = atDot ? -mid + NODE_R : -mid, y1 = mid;
      if (b.from === b.to) {
        // A straight run has no self-overlap, so a box each for halo and ink. The ink reaches a
        // pixel past the band so the next band's halo cannot draw a background line across it.
        if (phase !== "ink") out.push(div().absolute().top(y0).left(x1 - HALO_W / 2).w(HALO_W).h(y1 - y0).bg(t.background));
        if (phase !== "halo") out.push(div().absolute().top(y0 - PAD).left(x1 - LINE_W / 2).w(LINE_W).h(y1 - y0 + PAD * 2).bg(colour));
      } else {
        // A curve is a **union of discs**, not a stack of columns: axis-aligned boxes are a
        // staircase however many there are. `rounded()` is antialiased (the nodes prove it) and
        // `CURVE_STEP` keeps the envelope's ripple under a device pixel. All halos go down
        // before any ink, or the next disc's halo paints over the previous disc.
        // The curve starts at `y0`, not above it, so it leaves the dot on its vertical
        // tangent rather than clipped through the middle of the bend.
        const pts = curvePoints(x1, y0, x2, y1);
        const halos = [], inks = [];
        // A halo is 4px wide, so its first disc reaches 2px past the band's start: over the
        // dot above, which the previous row already painted and nothing here can repair. The
        // lone exception — no dot — does not need one: this band's own ink covers the cut.
        const haloTop = atDot ? y0 + HALO_W / 2 : y0;
        for (const p of pts) {
          if (p.y >= haloTop) halos.push(halo(p.x, p.y));
          inks.push(ink(p.x, p.y, colour));
        }
        out.push(...halos, ...inks);
      }
    };
        // Order matters twice over.
        //
        // A curve leaves its lane tangentially, so for its first few pixels it is *inside* the
        // 4px halo of the vertical it branches from — that halo would cut a notch out of the
        // lane right under the dot, and the dot belongs to the row above, so nothing here can
        // cover it. The vertical a curve branches off therefore lays its halo down **before** the
        // curves and only its ink after them: the lane stays whole and the curve starts behind
        // its 2px ink instead of 4px of background.
        //
        // Every other straight is painted last, so a curve crossing a lane is the one cut — that
        // is the gap that makes a crossing readable, and it belongs on the line passing over
        // rather than on the lane passing under.
    const forks = new Set(row.bands.filter((b) => b.from !== b.to).map((b) => b.from));
    for (const b of row.bands) if (b.from === b.to && forks.has(b.from)) band(b, "halo");
    for (const b of row.bands) if (b.from !== b.to) band(b);
    for (const b of row.bands) if (b.from === b.to) band(b, forks.has(b.from) ? "ink" : "both");
    if (last) {
      // Nothing below this row to draw its lanes. A paginated log keeps the lines running to
      // the row's edge instead of ending every branch at its last loaded dot.
      for (const b of row.bands) if (b.from === b.to) {
        out.push(div().absolute().top(mid).left(laneX(b.from) - HALO_W / 2).w(HALO_W).h(mid).bg(t.background));
        out.push(div().absolute().top(mid - PAD).left(laneX(b.from) - LINE_W / 2).w(LINE_W).h(mid + PAD * 2).bg(toneOf(b.colour)));
      }
      for (const e of row.edges) {
        if (e.kind === "arrive") continue;
        const x1 = laneX(e.from), x2 = laneX(e.to), colour = toneOf(e.colour);
        if (e.from === e.to) {
          out.push(div().absolute().top(mid).left(x1 - HALO_W / 2).w(HALO_W).h(mid).bg(t.background));
          out.push(div().absolute().top(mid - PAD).left(x1 - LINE_W / 2).w(LINE_W).h(mid + PAD * 2).bg(colour));
        } else {
          const pts = curvePoints(x1, mid, x2, ROW), halos = [], inks = [];
          for (const p of pts) {
            halos.push(div().absolute().top(p.y - HALO_W / 2).left(p.x - HALO_W / 2).w(HALO_W).h(HALO_W).rounded(HALO_W / 2).bg(t.background));
            inks.push(div().absolute().top(p.y - LINE_W / 2).left(p.x - LINE_W / 2).w(LINE_W).h(LINE_W).rounded(LINE_W / 2).bg(colour));
          }
          out.push(...halos, ...inks);
        }
      }
    }
    // The node. A ring for HEAD with a 2px stroke and the panel showing through; otherwise
    // a filled dot with a 1px background-coloured halo, which is Git Graph's
    // `circle:not(.current) { stroke: background; stroke-width: 1; stroke-opacity: 0.75 }`.
    const nx = laneX(row.lane), d = NODE_R * 2, color = toneOf(row.colour);
    const dot = div().absolute().top(mid - NODE_R).left(nx - NODE_R).w(d).h(d).rounded(d);
    out.push(here
      ? dot.bg(t.background).border_2().border_color(color)
      : dot.bg(color).border_1().border_color(alpha(t.background, 0.75)));
    return div().absolute().top(0).left(0).w(gwOf(g)).h(ROW).children(out);
  }

  // The diff under the list: hunk headers, then the lines, each side tinted. Fixed row height
  // and a virtual list, so a 1,500-line diff costs what a 20-line one does.
  //
  // A wide panel draws two columns, old left and new right, as VS Code's diff editor does; a
  // narrow one stays unified, because two panes in a 460px panel leave ~200px each and truncate
  // every line twice. `this.width` is the panel's own width, tracked by `render`.
  diffPanel(t, R) {
    // Two sources share the panel: the working tree's diff and a commit's.
    const c = this.chg.commit;
    const d = c && (c.diffOf || c.diff.length) ? { diffOf: c.diffOf, diff: c.diff, diffNote: c.diffNote } : this.chg;
    if (!d.diffOf) return null;
    const size = settings().font_size ?? 12, h = Math.ceil(size * 1.65);
    const gutter = Math.max(3, String(Math.max(0, ...d.diff.map((r) => r.number ?? r.o ?? r.n ?? 0))).length);
    const split = this.width >= SPLIT_MIN;
        // Paired **once per diff**, not per frame: the pairing runs an O(n·m) LCS on each changed
        // pair, and doing it inside `render` stalled the frame ("This view could not be
        // re-rendered"). `this.sides` is keyed by the diff's identity, so a repaint reuses it and
        // a new diff replaces it.
    const sides = split ? this.diffSidesFor(d) : null;
    const longest = sides ? Math.max(sides.leftLongest, sides.rightLongest)
      : d.diff.reduce((n, r) => Math.max(n, r.text.length), 0);
    const count = sides ? sides.left.length : d.diff.length;
    // Each pane of the wide view is a real scroller of its own (spec 0081). It is half the
    // body wide, its content is as wide as that side's longest line, and the horizontal bar
    // is the host's `Scrollbar` — the same one the unified view uses, so the look and the
    // drag come for free. The vertical position is shared: the two `v_virtual_list`s are
    // given **one** `VirtualListScrollHandle`, so a wheel over either pane moves both
    // (measured on a rendered panel, both directions).
    const charW = size * 0.62, gutterW = Math.ceil(gutter * charW) + 12;
        // `this.width` is window px from `on_size_change`; `w()` takes layout px, so the zoom
        // is divided out before it is used as a size.
    const zoom = settings().zoom ?? 1;
    const panelW = this.width / zoom;
        // The vertical bar takes the rightmost `BAR` px of the body, so the panes share the
        // rest. Before 0081 they were sized against the whole panel and the right one's last
        // 8px sat under the vertical bar, which made its scroll range slightly shorter.
    const paneW = splitPaneW(panelW);
    const needL = sides ? Math.max(paneW, sides.leftLongest * charW + gutterW) : paneW;
    const needR = sides ? Math.max(paneW, sides.rightLongest * charW + gutterW) : paneW;
    const needW = sides ? panelW - BAR
      : Math.max(260, longest * charW + Math.ceil(gutter * charW) + 24);
    // One pane: a scroller named `name`, its rows (`name-rows`), and a bar of the same name.
    // `on_scroll_wheel` sits **inside** the scroller for the same reason it does in the
    // unified view: otherwise a vertical wheel is taken as a sideways scroll by the scroller
    // itself (measured: one turn moved the right pane ~55px sideways).
    const pane = (side, need, name) => div().flex_1().min_w(0).h_full().relative()
      .child(div().id(name).size_full().overflow_x_scroll()
        .track_scroll(side === "left" ? this.diffLX : this.diffRX)
        .child(div().w(need).h_full()
          .on_scroll_wheel((_e, cx) => cx.stop_propagation())
          .child(v_virtual_list(`${name}-rows`, count, h, (i) => String(i), (range) => (side === "left"
            ? sides.left.slice(range.start, range.end).map((l) => this.splitSideRow(l, t, size, h, gutter, needL, true))
            : sides.right.slice(range.start, range.end).map((r) => this.splitSideRow(r, t, size, h, gutter, needR, false))
          )).track_scroll(this.diffScroll).size_full())))
      .child(Scrollbar.horizontal(name).mode("always").absolute().left(0).right(0).bottom(0).h(BAR));
    const body = split
      ? h_flex().size_full().pr(BAR)
          .child(pane("left", needL, "ft-diff-l"))
          .child(div().w(1).flex_none().h_full().bg(t.border))
          .child(pane("right", needR, "ft-diff-r"))
      // The list is given the width it needs rather than told to fill its parent and be at
      // least `need` wide: `v_virtual_list` takes its width from its content and reports it
      // back as the viewport, so `w_full()` + `min_w()` gave content == viewport and
      // nothing to scroll (measured 814 against a 444px panel).
      : div().id("ft-diff-x").size_full().overflow_x_scroll().track_scroll(this.diffX)
          .child(div().w(needW).h_full()
                // The wheel stops here, before `ft-diff-x`, which owns horizontal wheel scrolling for its
                // children: without this one turn moved both axes. `stop_propagation` only blocks handlers
                // *above* this element, so the list still scrolls vertically; sideways is the bar's job.
            .on_scroll_wheel((_e, cx) => cx.stop_propagation())
            .child(v_virtual_list("ft-diff", count, h, (i) => String(i), (range) =>
              d.diff.slice(range.start, range.end).map((r) => this.unifiedRow(r, t, size, h, gutter))
            ).track_scroll(this.diffScroll).size_full()));
    // `flex_1`, not `h_full`: the parent has a definite height and a 22px grip above, so
    // filling it outright would overflow by exactly the grip.
    return v_flex().flex_1().min_h(0).border_t(1).border_color(t.border).bg(t.canvas ?? t.background)
      .child(h_flex().h(22).flex_none().px(10).gap(6).items_center().text_size(11).text_color(t.dim).border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().child(d.diffOf.slice(d.diffOf.indexOf(":") + 1)))
        .when(Boolean(d.diffNote), (el) => el.child(div().flex_none().child(d.diffNote)))
        .child(div().id("ft-diff-close").flex_none().cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => {
          if (this.chg.commit) this.chg = { ...this.chg, commit: { ...this.chg.commit, diffOf: null, diff: [], diffNote: null } };
          else this.chg = { ...this.chg, diffOf: null, diff: [], diffNote: null };
          cx.notify();
        }).child("×")))
      .child(div().flex_1().min_h(0).relative().font_family(settings().font_family ?? "JetBrains Mono").text_size(size)
        // Both bars must be *siblings* of the scroller, never its children: a `Scrollbar`
        // "fills the element it is put in" (`gpui-kit.d.ts`), so a bar inside `ft-diff-x`
        // becomes scrolled content and translates with it — the vertical bar slid left as the
        // content scrolled right. One missing `)` put them there.
        .child(body)
                // The thumb is measured against `scroll_size`, not its own box: `v_virtual_list`
                // paints only the rows on screen, so a bar that asked it for the content height got
                // the viewport back and drew a thumb covering the whole track. The height here is the
                // row count times the row height — the number the list itself is built from.
                // `inset_0` is right: it sits on the panel, which is what it measures.
        //
        // In split mode it pairs with the **left list**, which is the shared vertical position;
        // a `Scrollbar` pairs with one scroll area by name and there is one position here.
        .child(Scrollbar.vertical(split ? "ft-diff-l-rows" : "ft-diff").viewport_from_layout()
          .scroll_size(1, count * h).absolute().inset_0())
        // The horizontal bar belongs to the unified view: there it is one pane and one
        // scroller, so `ft-diff-x` really does overflow. In split mode each pane has its own
        // `Scrollbar.horizontal` above, inside its own box.
        .when(!split, (el) => el.child(
                    // A bar of its own rather than `overflow_x_scrollbar()`'s: that one follows the
                    // theme and shows only while scrolling, indistinguishable from having none. The two
                    // halves match by name, so the area must be a plain `overflow_x_scroll` — an
                    // `overflow_x_scrollbar` paints its own and shares nothing. Stopping `BAR` short of
                    // the right keeps the two strips from overlapping in the corner.
          Scrollbar.horizontal("ft-diff-x").mode("always")
            .absolute().left(0).right(BAR).bottom(0).h(BAR))));
  }

  // `diffSides()` is expensive — one LCS per changed pair — and `render` runs on every
  // notify, so it is computed once per diff and reused. The key is the diff's own identity:
  // a new file, a new commit, or a re-read replaces `d.diff` with a new array, which misses
  // the cache. Only the last one is kept; a panel shows one diff at a time.
  diffSidesFor(d) {
    const cache = this.sidesCache;
    if (cache && cache.of === d.diff && cache.rows === d.diff.length) return cache.sides;
    const sides = diffSides(d.diff);
    this.sidesCache = { of: d.diff, rows: d.diff.length, sides };
    return sides;
  }

  // One row of the unified view: a gutter, then the text, the whole line tinted by side.
  unifiedRow(r, t, size, h, gutter) {
    if (r.kind === "@") return div().w_full().px(10).h(h).flex_none().truncate().bg(t.raised).text_color(t.dim).child(r.text);
    const tint = diffTint(t, r.kind);
    return h_flex().w_full().h(h).flex_none().gap(8).when(Boolean(tint), (el) => el.bg(alpha(tint, 0.12)))
      .child(div().w(Math.ceil(gutter * size * 0.62) + 8).flex_none().text_right().text_color(t.dim).child(r.number === undefined ? "" : String(r.number)))
      .child(div().flex_1().min_w(0).truncate().text_color(r.kind === "+" ? t.ansi2 : r.kind === "-" ? t.ansi1 : t.foreground).child(r.text));
  }

  // One row of one pane in the two-column view (spec 0081). The pane is a scroller of its
  // own, so a row is simply as wide as that side's longest line and nothing is clipped here:
  // the scroller and its native bar do the clipping. Both panes keep their own gutter and
  // tint, so a removal is red on the left and an addition green on the right — the same row,
  // which is what makes a replaced line read as one change.
  //
  // The hunk header is drawn on the left only, with the bar-tinted row kept on the right so
  // the two read as one line. Drawing it twice would repeat the text twice; this is what
  // VS Code's side-by-side diff does.
  splitSideRow(r, t, size, h, gutter, need, head) {
    if (r.kind === "@") {
      return div().w(need).h(h).flex_none().px(10).truncate().bg(t.raised).text_color(t.dim).child(head ? r.text : "");
    }
    const tint = diffTint(t, r.kind), fg = r.kind === "+" ? t.ansi2 : r.kind === "-" ? t.ansi1 : t.foreground;
    return h_flex().w(need).h(h).flex_none().gap(6)
      .when(Boolean(tint), (el) => el.bg(alpha(tint, 0.12)))
      .child(div().w(Math.ceil(gutter * size * 0.62) + 6).flex_none().text_right().text_color(t.dim)
        .child(r.number !== undefined ? String(r.number) : ""))
      .child(r.inline
        // The changed spans, painted behind the text at a stronger tint than the row.
        // There is no inline-span API here — `child()` takes a string or an element — so
        // the line is cut into runs and each run is its own `div` with a background.
        // No gap, one mono font: the runs read as one line.
        // `truncate()` now only guards against the width estimate being a pixel short: the
        // row's own width is what the scroller reveals, and a wrapped line in a fixed-height
        // row would be the one thing this view cannot show.
        ? h_flex().flex_1().min_w(0).truncate().text_color(fg)
            .children(spanRuns(r.text, r.inline, alpha(tint, 0.34)).map((run) => typeof run === "string" ? run : div().bg(run.color).child(run.text)))
        : div().flex_1().min_w(0).truncate().text_color(fg).child(r.text));
  }

  row(r, t, R, now) {
    if (r.fold) return this.foldRow(r, t, R);
    if (r.more) return this.moreRow(t, R);
    if (r.folder) return this.workFolderRow(r, t, R);
    if (r.commit) return this.logRow(r, t, R);
    if (r.section || r.commitFile) return this.changeRow(r, t, R);
    const { rel, e, depth, open } = r, tone = tones(t);
    // The nearest checkout, not always the outermost one (spec 0059). A row inside a nested
    // repository is marked by *that* repository — the outer one's `?? inner/` is a different
    // question's answer, and using it made every tracked file inside look untracked.
    const g = this.marksFor(rel);
    const status = g.status.get(rel) ?? (this.underUntracked(rel, g) ? "?" : null);
    // A nested checkout the outer repository ignores is a special case: it *is* ignored, and
    // it *is* a repository. Dimming it is right; hiding its badge behind `⊘` is not.
    const own = this.repos.get(rel);
    const isRepo = Boolean(own);
    const ignored = !status && this.isIgnored(rel, g) && !isRepo;
    const fl = this.flashOf(rel, open, now), lit = fl ? tone[fl.tone] : null;
    const gc = gitColor(t, status), hidden = e.name.startsWith(".");
    // An ignored checkout keeps a faded **name and icon** — the outer repository does ignore
    // it, and that is worth seeing — but its badge is its own status at full colour, so the
    // row reads "a repository that happens to be ignored" rather than "ignored" (spec 0059).
    const nameColor = lit ?? (ignored ? t.dim : gc ?? (hidden ? t.muted : t.foreground));
    // For the badge: the nested repository's own marks, even when the outer one ignores the
    // folder. Without this the whole subtree drew `⊘` and said nothing about its own state.
    //
    // `counts` is gone (spec 0067), so the fallback is the row's own status. A folder inside a
    // nested checkout that has changes below it but none on itself shows no letter — which is
    // the same thing the outer row does now.
    const ownMarks = isRepo ? this.nested.get(rel) ?? null : null;
    const ownStatus = ownMarks ? ownMarks.status.get(rel) ?? null : null;
    const badge = isRepo && ownStatus ? ownStatus : status;
    const badgeColor = isRepo && ownStatus ? gitColor(t, ownStatus) : gc;
    const loc = !e.dir ? g.diff.get(rel) : null;
    // Sizes only, and only when asked: the native listing gives no size, so a row shows
    // one once the size pass has filled it in. The date column is gone — it cost a second
    // process per folder and was the only reason `mtime` existed at all.
    const meta = !this.showSize ? "" : e.dir ? (this.sizes.has(rel) ? formatSize(this.sizes.get(rel)) : "…") : formatSize(e.size);
    const selected = rel === this.cursor, marked = this.marks.has(rel);
    // The row whose file the editor is showing (spec 0065). A left bar and not a background:
    // the cursor already owns `t.selected` and a mark owns a tint, so a third background would
    // be a third meaning for the same colour. A folder is marked only when it is **closed** —
    // an open folder shows the file itself, and marking both would mark one file twice.
    const showing = e.dir ? (this.file === rel || (this.file?.startsWith(rel + "/") && !open)) : this.file === rel;
    // Where a dragged row would land (spec 0061): the aimed folder, and its whole subtree, so
    // the person sees the extent of what they are about to move into before letting go.
    // A root aim has no row to tint — the whole tree is its subtree — so nothing lights up.
    const aim = this.rowAim;
    const aimed = aim !== null && aim !== "" && (rel === aim || rel.startsWith(aim + "/"));
    const pulse = (el) => el.loop("opacity", { from: 0.35, to: 1, period: 900 });
    return h_flex().id(`ft-${rel}`).h(ROW).flex_none().pl(6 + depth * 14).pr(10).gap(6).items_center().rounded(R).cursor_pointer()
      // The 2px bar on the left edge says "the editor is showing this file" (spec 0065). It
      // composes with the cursor's background and a mark's tint because it is a different
      // channel, not a third colour for the same one.
      .when(showing, (el) => el.border_l(2).border_color(t.accent))
      // Herdr's own drag: dropping this row on a terminal types its path there. The host
      // owns the gesture, so it costs one line and no state — which is why it survives
      // inside `v_virtual_list`'s renderer while an internal move cannot (spec 0056).
      // A folder is draggable too: a terminal takes a directory path the same way.
      .drag_paths([join(this.root, rel)], { on: this.on ?? null })
      // A marked row keeps a tint even when the cursor is elsewhere, so a multi-selection
      // is visible as a set rather than as one row plus a count in the footer.
      .when(aimed, (el) => el.bg(alpha(t.accent, 0.26)))
      // The row being dragged fades to half, which is the only sign the gesture started.
      .when(this.rowDrag?.rel === rel, (el) => el.opacity(0.5))
      .when(marked && !selected && !aimed, (el) => el.bg(alpha(t.accent, 0.18)))
      .when(selected && !aimed, (el) => el.bg(t.selected)).when(!selected && !marked && !aimed, (el) => el.hover((s) => s.bg(t.hover)))
      .when(Boolean(fl?.bright), (el) => el.bg(alpha(lit, 0.13)))
      .child(e.dir ? svg(ICON(`chevron-${open ? "down" : "right"}`)).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
      .child(image(fileIcon(rel, e.dir, open, settings().dark !== false)).size(16).flex_none().when(Boolean(fl?.bright), pulse))
      .child(div().flex_1().min_w(0).truncate().text_color(nameColor).when(selected, (el) => el.font_medium())
        .when(status === "D" && !e.dir, (el) => el.line_through()).when(Boolean(fl?.bright), pulse).child(e.name + (e.link ? " ↪" : "")))
      .when(Boolean(meta), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(meta)))
      .when(Boolean(loc?.[0]), (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi2).child(`+${loc[0]}`)))
      .when(Boolean(loc?.[1]), (el) => el.child(div().flex_none().text_size(11).text_color(t.ansi1).child(`−${loc[1]}`)))
      // No `?:n M:n` on a folder (spec 0067). The subtree totals are what a git panel is for,
      // and they were the widest thing on a 320px row. A **file** keeps its one status letter:
      // that is the row's own state, and it is what says "modified" before you open it.
      .when(Boolean(badge), (el) => el.child(div().flex_none().w(10).text_size(11).font_semibold().text_color(badgeColor).child(badge)))
      .when(!badge && ignored, (el) => el.child(div().flex_none().w(10).text_size(11).text_color(t.dim).child("⊘")));
  }

  // Branch, totals, a bar of modified / new / deleted, and its legend.
  summary(t, R) {
    const g = this.git, b = g.branch, tone = tones(t);
    if (!g.top) return h_flex().h(28).flex_none().px(10).gap(6).items_center().text_size(11.5).text_color(t.dim).border_b(1).border_color(t.border)
      .child(div().truncate().child(this.root ? "± no git repo · git status starts after git init" : ""));
    const lit = this.branchFlash ? tone[this.branchFlash.tone] : null, totals = g.diff.get("") ?? [0, 0];
    // Counted from `files`, not from a per-folder tally (spec 0067). `counts` is no longer
    // filled — a folder row does not draw subtree totals — but the branch row's own
    // `n modified · n new · n deleted` is the panel's summary and has to keep working.
    const c = statusTally(g), total = c[0] + c[1] + c[2];
    const parts = [[c[1], tone.yellow, "modified"], [c[0], tone.green, "new"], [c[2], tone.red, "deleted"]].filter(([n]) => n > 0);
    const room = Math.max(40, this.width - 20 - 2 * (parts.length - 1));
    // The three network entry points (spec 0079). `↑n` and `↓n` **are** the buttons: the number
    // is already there, the click is the same idea one step further, and it costs no width. The
    // panel can be 320px wide and the toolbar above already carries five controls.
    const busy = this.chg.busy;
    // `h(18)` and `px(3)` rather than a bare `px(2)`: at 12px the glyphs are ~14px wide, and a
    // hit target smaller than the thing it points at is a target people miss. The row is 28px
    // tall and the text is 12, so 18 leaves the digits their line height without growing the row.
    const net = (kind, label, tip) => h_flex().id(`ft-net-${kind}`).flex_none().h(18).px(3).rounded(R).items_center().justify_center().cursor_pointer()
      .text_color(busy ? t.dim : tone.teal).when(!busy, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .tooltip(tip).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { if (!busy) { this.net(kind, cx); cx.notify(); } })
      .child(label);
    return v_flex().flex_none().px(10).pt(9).pb(8).gap(6).border_b(1).border_color(t.border)
      .child(h_flex().gap(6).items_center().text_size(12)
        .child(svg(ICON("git-branch")).size(12).flex_none().text_color(lit ?? t.foreground))
        .child(div().min_w(0).truncate().font_medium().text_color(lit ?? t.foreground).when(Boolean(lit), (el) => el.loop("opacity", { from: 0.4, to: 1, period: 900 })).child(b?.head ?? "…"))
        .when(Boolean(b?.ahead), (el) => el.child(net("push", `↑${b.ahead}`, pushTip(b.ahead, b.upstream))))
        .when(Boolean(b?.behind), (el) => el.child(net("pull", `↓${b.behind}`, pullTip(b.ahead, b.behind))))
        // Fetch has no number to hang off, so it gets a glyph — and it is the only way to find
        // out there is something to pull when `behind` is 0. Hidden on a narrow panel: below
        // 280px the row has no room left, and a control that cannot be hit is worse than none.
        .when(this.width >= 280, (el) => el.child(net("fetch", "⟳", fetchTip())
          .when(Boolean(busy), (d) => d.loop("opacity", { from: 0.35, to: 1, period: 900 }))))
        .child(div().flex_1())
        .when(Boolean(totals[0]), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.ansi2).child(`+${totals[0]}`)))
        .when(Boolean(totals[1]), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.ansi1).child(`−${totals[1]}`))))
      .child(total
        ? h_flex().h(4).gap(2).children(parts.map(([n, color]) => div().h_full().w(Math.max(3, (room * n) / total)).bg(color)))
        : div().h(4).w_full().bg(t.raised))
      .child(h_flex().gap(12).items_center().text_size(11).text_color(t.dim)
        .when(!total, (el) => el.child(div().child("clean · nothing to commit")))
        .children(parts.map(([n, color, label]) => h_flex().flex_none().gap(4).items_center().child(div().size(7).bg(color)).child(`${n} ${label}`)))
        .child(div().flex_1().min_w(0).truncate().text_right().child(b?.upstream ?? "")));
  }

  footer(t) {
    const c = this.chip, tone = tones(t);
    if (!this.cursor && !c && this.view !== "changes") return null;
    const color = c ? (c.state === "failed" ? tone.red : tone[c.tone] ?? t.accent) : null;
    const hash = c?.state === "done" ? c.detail.split(" ")[0] : "";
    const n = this.marks.size;
    // The Changes view has no key hint. Every key it listed — stage, unstage, discard,
    // commit, fold, reload — is a button already visible in the same panel, and the strip
    // cost 24px in the place a narrow panel can least spare. What a row cannot say for
    // itself is how many rows are marked, so that is all that survives.
    if (this.view === "changes" && !c) {
      if (n < 2) return null;
      // The one place someone who has just discovered multi-select will look. `Ctrl` and
      // `Shift` are what make a selection wider; a plain click replaces it, which is why
      // the two rows marked here would otherwise look like all the gesture can do.
      return h_flex().h(24).flex_none().px(10).gap(10).items_center().text_size(11).border_t(1).border_color(t.border)
        .child(div().flex_none().text_color(t.accent).child(`${n} selected`))
        .child(div().flex_1())
        .child(div().flex_none().text_color(t.dim).child("Ctrl+click to add · Shift+click for a range"));
    }
    return h_flex().h(24).flex_none().px(10).gap(8).items_center().text_size(11).border_t(1).border_color(t.border)
      // With several marked, the count is the useful thing; the path alone would hide it.
      .child(div().flex_1().min_w(0).truncate().text_color(n ? t.accent : t.dim).child(n > 1 ? `${n} selected` : this.cursor ? this.cursor : ""))
      .when(Boolean(c), (el) => el.child(h_flex().flex_none().gap(4).items_center().text_color(color)
        .child(div().when(c.state === "running", (d) => d.font_semibold().loop("opacity", { from: 0.4, to: 1, period: 1000 })).child(c.state === "running" ? `${c.label}…` : c.state === "done" ? `✓ ${c.label}` : c.label))
        .when(Boolean(hash), (d) => d.child(div().text_color(t.dim).child(hash)))));
  }

  // ── new file / new folder ────────────────────────────────────────────────────────────
  // A dialog copy of this mod (props().dialog). It takes a name and runs one action:
  // { kind: "file" | "folder", root, on, dir } — `dir` is the folder it goes in, "" for
  // the root. Typing "a/b/c.ts" nests folders. Esc closes it.
  initDialog(cx) {
    const p = props().dialog;
    // Three kinds share this dialog: a new file, a new folder, and a rename. A rename is
    // the same question ("what name?") asked about something that exists, so it reuses the
    // input and differs only in what `create()` does with the answer.
    const kind = p.kind === "folder" ? "folder" : p.kind === "rename" ? "rename" : "file";
    this.dlg = { kind, root: p.root ?? "", on: p.on ?? null, dir: p.dir ?? "", from: p.from ?? null };
    this.dlgHandle = cx.focus_handle();
    this.dlgHandle.focus();
    const initial = kind === "rename" ? baseOf(this.dlg.from) : "";
    this.dlgInput = InputState.new({ placeholder: kind === "folder" ? "New folder" : kind === "rename" ? "New name" : "New file", value: initial });
    this.dlgInput.on("submit", (_e, cx) => this.create(cx));
    this.dlgInput.on("change", (_e, cx) => { this.dlgError = null; cx.notify(); });
    this.dlgError = null;
    this.dlgBusy = false;
    this.dlgInput.focus();
    cx.timer.after(120, () => this.dlgInput.focus());
    // Select the whole name so typing replaces it, which is what a rename dialog is for.
    if (kind === "rename" && this.dlgInput.select_all) this.dlgInput.select_all();
  }

  // Where the new thing goes: the folder the dialog names, then whatever was typed.
  create(cx) {
    if (this.dlgBusy) return;
    const raw = this.dlgInput.value();
    const parts = splitName(raw);
    if (parts.error) { this.dlgError = parts.error; cx.notify(); return; }
    const d = this.dlg;
    // A rename takes one name, not a path: "/" in a new-name field would move the file,
    // which is what Cut and Paste are for.
    if (d.kind === "rename") return this.doRename(raw, cx);
    const segs = parts.segs, name = segs[segs.length - 1];
    const parent = [d.dir, ...segs.slice(0, -1)].filter(Boolean).join("/");
    const rel = parent ? `${parent}/${name}` : name;
    const abs = join(d.root, rel);
    this.dlgBusy = true;
    cx.spawn(async (cx) => {
      try {
        // Checked here rather than left to the write: a stale-snapshot rejection
        // reads as "changed outside Herdr", which is wrong for a new file.
        //
        // `readTextFile` and not `fs.exists`: the fs module is gated by
        // `capabilities.fs` in the manifest, and a folder outside those roots fails even
        // for a read — the herdr API has no such gate, and this panel is pointed at
        // whatever folder the space is, so it cannot know its roots ahead of time.
        if (await readTextFile(abs, { on: d.on }) !== null) throw new Error(`already exists: ${name}`);
        // Parents first, so "src/lib/x.ts" works in one go.
        if (parent) await makeDir(join(d.root, parent), d.on, true);
        if (d.kind === "folder") await makeDir(abs, d.on, false);
        // expected null: create only, never replace what is already there.
        else await writeTextFile(abs, "", null);
        closeOverlay(props().overlay);
        notify({ title: d.kind === "folder" ? "Folder created" : "File created", body: rel, level: "info", timeout: 1800 });
        setShared(`${NAME}.created`, { root: d.root, rel, kind: d.kind, n: Date.now() });
      } catch (e) {
        this.dlgBusy = false;
        const msg = String(e?.message ?? e);
        this.dlgError = /already exists/.test(msg) ? `“${name}” is already there` : msg;
        cx.notify();
      }
    });
  }

  // The rename itself. `cmd /c move /y` on Windows (15–22 ms, versus PowerShell's 200 ms
  // just to start), `mv` elsewhere. Git needs no `git mv`: it detects a rename by content,
  // and `git mv` would refuse an untracked file.
  doRename(raw, cx) {
    const d = this.dlg, name = String(raw).trim();
    if (!name) { this.dlgError = "A name is needed"; cx.notify(); return; }
    if (/[/\\]/.test(name)) { this.dlgError = "A name cannot contain a folder"; cx.notify(); return; }
    if (splitName(name).error) { this.dlgError = splitName(name).error; cx.notify(); return; }
    const from = d.from, parent = dirOf(from);
    const to = parent ? `${parent}/${name}` : name;
    if (to === from) { closeOverlay(props().overlay); return; }
    const root = d.root, on = d.on;
    this.dlgBusy = true;
    cx.spawn(async (cx) => {
      try {
        if (await readTextFile(join(root, to), { on }) !== null) throw new Error(`already exists: ${name}`);
        await movePath(join(root, from), join(root, to), on);
        closeOverlay(props().overlay);
        notify({ title: "Renamed", body: `${from} → ${to}`, level: "info", timeout: 1800 });
        // A rename is undone by renaming back, so it is recorded like a move (spec 0055 item 3).
        // `now` is where the file sits after the change and `was` where it came from; the undo
        // moves `now` back to `was`. Spelling them in this order is what keeps a rename from
        // being undone onto itself, which is a silent no-op.
        //
        // **This copy cannot set it** (spec 0066). The dialog is a second copy of this mod, and
        // `setUndo` writes `this.undo` plus *its own* `globalThis.__filetreeUndo` — the panel's
        // is a different object, so the panel never saw the slot and `Ctrl+Z` after a rename
        // said "Nothing to undo". The record therefore travels with the message and the panel
        // sets it in its `renamed` branch.
        const undo = { kind: "move", root, on, at: Date.now(), items: [{ rel: to, now: join(root, to), was: join(root, from) }] };
        setShared(`${NAME}.renamed`, { root, from, to, n: Date.now(), undo });
      } catch (e) {
        this.dlgBusy = false;
        const msg = String(e?.message ?? e);
        this.dlgError = /already exists/.test(msg) ? `“${name}” is already there` : msg;
        cx.notify();
      }
    });
  }

  renderDialog(cx) {
    const t = theme(), R = frameLook().radius, d = this.dlg;
    const label = (text) => div().pb(7).text_size(11.5).text_color(t.dim).child(text);
    const button = (id, text, primary, act) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click((_e, cx) => act(cx)).child(text);
    return v_flex().id("ft-new").size_full().min_h(0).p(18).gap(0).rounded(R).bg(t.popover).text_color(t.foreground)
      .track_focus(this.dlgHandle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); }
        else if (e.key === "enter") { this.create(cx); cx.stop_propagation(); }
      })
      .child(h_flex().items_center().pb(14)
        .child(div().flex_1().text_size(15).font_semibold().child(d.kind === "folder" ? "New folder" : d.kind === "rename" ? "Rename" : "New file"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(label(d.kind === "rename" ? (d.dir ? `In ${d.dir}` : "In the top folder") : d.dir ? `In ${d.dir}` : "In the top folder"))
      .child(Input.new(this.dlgInput).h(36).px(10).rounded(9).border_1()
        .border_color(this.dlgError ? t.ansi1 : t.accent).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().pt(6).text_size(11.5).text_color(this.dlgError ? t.ansi1 : t.dim)
        .child(this.dlgError ?? (d.kind === "rename" ? "Enter to rename, Esc to cancel" : "Use / to make folders at the same time, like src/lib/x.ts")))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("ft-new-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
        .child(button("ft-new-ok", d.kind === "folder" ? "Create folder" : d.kind === "rename" ? "Rename" : "Create file", true, (cx) => this.create(cx))));
  }

  // ── delete ───────────────────────────────────────────────────────────────────────────
  // A confirm dialog is a second copy of this mod, like the New file one: it takes
  // { root, rel, dir, link, on } and does one thing. Esc cancels; Enter confirms.
  initConfirm(cx) {
    const p = props().confirm;
    // `items` is the list form; a single {rel, dir} is accepted so an old caller still works.
    const items = Array.isArray(p.items) ? p.items : [{ rel: p.rel, dir: p.dir, link: p.link }];
    this.cfd = {
      root: p.root ?? "", on: p.on ?? null, discard: Boolean(p.discard),
      items: items.map((it) => ({ rel: it.rel, dir: Boolean(it.dir), link: Boolean(it.link), git: it.git ?? null })),
    };
    this.cfdHandle = cx.focus_handle();
    this.cfdHandle.focus();
    this.cfdError = null;
    this.cfdBusy = false;
  }

  // Deletes the confirmed path, then tells the panel to drop it from the tree.
  remove(cx) {
    if (this.cfdBusy) return;
    const d = this.cfd;
    this.cfdBusy = true;
    // The rows leave the tree the moment the answer is given, and the notification arrives
    // when the processes do. Recoverability is worth the Recycle Bin's PowerShell process
    // (ADR 0005), but nothing on screen should wait for it.
    //
    // The overlay is closed **inside** the spawn, not before it: "Closing a mod copy
    // cancels its pending calls" (herdr.d.ts), and this copy *is* the overlay. Closing it
    // first cancelled the very task that does the deleting, so only the first entry — the
    // one whose process had already been launched — ever ran. That is why a multi-select
    // delete removed exactly one file (issue #1 follow-up).
    cx.spawn(async (cx) => {
      // Published per entry, as each one finishes, so the panel can drop the row without
      // waiting for the rest of the batch.
      const drop = (rel) => setShared(`${NAME}.deleted`, { root: d.root, rels: [rel], n: Date.now() });
      // One failure must not stop the rest: report what did not go, keep the ones that did.
      const failed = [];
      // Which entries already failed, by rel. A `Set` and not `failed.some(f => f.startsWith(rel + ":"))`
      // — that scan was quadratic in the batch, and it answered "yes" for `a.txt` when only
      // `a.txt.bak` had failed, because the prefix matched.
      const bad = new Set();
      if (d.discard) {
        // Discard keeps the text (spec 0074). It used to be `git checkout HEAD -- <path>`,
        // which on an `MM` file clears the index *and* the worktree with nothing holding the
        // copy — measured, `MM` became empty, and the undo slot only knew `trash` and `move`.
        // README promised "there is always a way back"; for a tracked discard that was false.
        //
        // A stash is the way back: one for the whole batch, `--include-untracked` so a file git
        // has never seen goes in too, `LITERAL` so `a[1].txt` does not take `a1.txt` with it.
        //
        // Two cases cannot be stashed. Git refuses with "You do not have the initial commit
        // yet" before the first commit, and a folder that is not a repository has no stash at
        // all. Both fall back to what the code did before, and the message says so rather than
        // claiming a recoverable discard that is not one.
        const tracked = d.items.filter((it) => it.git !== "untracked");
        const loose = d.items.filter((it) => it.git === "untracked");
        let stashed = null;
        if (tracked.length) {
          const r = await exec("git", [...READ, LITERAL, ...stashArgs(tracked.map((it) => it.rel), tracked.length === 1 ? tracked[0].rel : `${tracked.length} files`)],
            { cwd: d.root, on: d.on });
          if (r.code === 0) {
            // The sha, not `stash@{0}`: the index moves whenever anything else is stashed, and
            // `stash pop` refuses a sha — `stashRef` resolves it back at undo time.
            const head = await exec("git", [...READ, "rev-parse", "refs/stash"], { cwd: d.root, on: d.on });
            if (head.code === 0) stashed = head.stdout.trim();
          }
          // A stash that failed is reported per path: git's own words are more use than a
          // generic "could not discard".
          if (!stashed) {
            for (const it of tracked) {
              try {
                const one = await exec("git", [...READ, "checkout", "HEAD", "--", it.rel], { cwd: d.root, on: d.on });
                if (one.code !== 0) throw new Error((one.stderr || one.stdout).trim());
              } catch (e) { failed.push(`${it.rel}: ${String(e?.message ?? e)}`); bad.add(it.rel); }
            }
          }
        }
        // An untracked file has no earlier version to recover to, so the Recycle Bin is its
        // only way back — and it is a move, not a delete.
        for (const it of loose) {
          try { await removePath(join(d.root, it.rel), d.on, false, false); }
          catch (e) { failed.push(`${it.rel}: ${String(e?.message ?? e)}`); bad.add(it.rel); }
        }
        // **One** message for the batch, not one per path. Each used `Date.now()` for `n`, so
        // two paths finishing in the same millisecond produced two messages with the same
        // stamp and the panel — which only acts when `n` changed — saw the first and dropped
        // the rest. The undo record rode on the last one, so it was lost exactly when a batch
        // discarded more than one file (spec 0074).
        const gone = d.items.filter((it) => !bad.has(it.rel)).map((it) => it.rel);
        if (gone.length) {
          setShared(`${NAME}.discarded`, {
            root: d.root, rels: gone, n: Date.now(),
            // One stash holds the whole batch, so the entries share a sha and `undoLast` pops
            // it once. Absent when the stash failed (the empty-repository case), which is what
            // makes `Ctrl+Z` say there is nothing to take back rather than trying.
            undo: stashed
              ? { kind: "git", root: d.root, on: d.on, at: Date.now(), items: gone.map((rel) => ({ rel, sha: stashed })) }
              : null,
          });
        }
      } else {
        // A delete is one PowerShell process for the whole batch (spec 0036): one process per
        // path meant ten files took ten start-ups of 202–220 ms each before any work. The
        // rows still leave the tree per entry as the batch reports back.
        const { failed: why, binned } = await removePaths(
          d.items.map((it) => ({ abs: join(d.root, it.rel), dir: Boolean(it.dir), link: Boolean(it.link) })), d.on);
        for (const it of d.items) {
          const reason = why.get(join(d.root, it.rel));
          if (reason === undefined) drop(it.rel);
          else failed.push(`${it.rel}: ${reason}`);
        }
        // What can be taken back, in the shape `undoLast` needs: the path it came from and
        // the path inside the bin. Only entries whose bin path was found go in — a restore
        // cannot be attempted without one, and offering an undo that is certain to fail is
        // worse than not offering it (spec 0055 item 3).
        //
        // **The panel has to install it** (spec 0066). This copy is the confirm dialog, and
        // `setUndo` writes `this.undo` plus *its own* `globalThis.__filetreeUndo`; the panel's
        // is a different object, so a delete recorded its undo nowhere and `Ctrl+Z` said
        // "Nothing to undo". The record rides out with the message and the panel sets it in
        // its `deleted` branch.
        const undone = d.items
          .map((it) => ({ rel: it.rel, abs: join(d.root, it.rel), bin: binned.get(join(d.root, it.rel)) }))
          .filter((it) => it.bin && !bad.has(it.rel));
        if (undone.length) {
          setShared(`${NAME}.deleted`, {
            root: d.root, rels: [], n: Date.now(),
            undo: { kind: "trash", root: d.root, on: d.on, at: Date.now(), items: undone },
          });
        }
      }
      // Closed here, after the work: closing it earlier would have cancelled this task.
      closeOverlay(props().overlay);
      const done = d.items.length - failed.length;
      if (failed.length) {
        this.cfdBusy = false;
        this.cfdError = failed.join(" · ");
        // The dialog is gone by now, so a failure has to be a notice.
        notify({ title: d.discard ? "Some could not be discarded" : "Some could not be deleted", body: failed.slice(0, 3).join(" · "), level: "error", timeout: 5000 });
        return;
      }
      const one = d.items[0];
      const what = d.discard ? "Discarded" : "deleted";
      notify({
        title: d.items.length === 1 ? (d.discard ? `Discarded ${one.rel}` : one.dir ? "Folder deleted" : "File deleted") : `${done} ${what}`,
        body: d.items.length === 1 ? "" : d.items.slice(0, 3).map((it) => it.rel).join(", ") + (d.items.length > 3 ? ` and ${d.items.length - 3} more` : ""),
        level: "info", timeout: 1800,
      });
    });
  }

  // A question with N answers (spec 0027). One dialog copy, one shape: the guard on a
  // dirty close and the three-answer draft conflict are the same widget with different
  // rows, because both are "this cannot proceed without you choosing".
  //
  // The answer goes out through `shared()`: this copy is an overlay and cannot touch the
  // panel's state. `act` names which answer, and the panel decides what it means — so the
  // dialog stays a question and never grows an opinion about drafts.
  initAsk(cx) {
    const p = props().ask;
    this.askState = {
      kind: p.kind ?? "guard", rel: p.rel ?? null, root: p.root ?? "", on: p.on ?? null,
      // Which tab a close guard is about (spec 0042). A run asks about one tab at a time, so
      // the answer has to name the tab it is answering for — the active one may have moved.
      tab: p.tab ?? null,
      title: p.title ?? "", body: p.body ?? "", detail: p.detail ?? "",
      acts: Array.isArray(p.acts) ? p.acts.map((a) => ({ id: a.id, label: a.label, primary: Boolean(a.primary) })) : [],
    };
    this.askHandle = cx.focus_handle();
    this.askHandle.focus();
  }

  answer(id) {
    const a = this.askState;
    setShared(`${NAME}.answer`, { root: a.root, on: a.on, rel: a.rel, kind: a.kind, tab: a.tab, answer: id, n: Date.now() });
    closeOverlay(props().overlay);
  }

  renderAsk(cx) {
    const t = theme(), R = frameLook().radius, a = this.askState;
    const button = (id, text, primary) => h_flex().id(`ft-ask-${id}`).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(primary ? t.ansi1 : t.input).bg(primary ? t.ansi1 : t.raised)
      .text_color(primary ? t.background : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click((_e, cx) => { this.answer(id); cx.stop_propagation(); }).child(text);
    return v_flex().id("ft-ask").size_full().min_h(0).p(18).gap(0).rounded(R).bg(t.popover).text_color(t.foreground)
      .track_focus(this.askHandle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.answer("cancel"); cx.stop_propagation(); }
        else if (e.key === "enter") {
          const first = a.acts.find((x) => x.primary) ?? a.acts[0];
          if (first) this.answer(first.id);
          cx.stop_propagation();
        }
      })
      .child(h_flex().items_center().pb(10)
        .child(div().flex_1().text_size(15).font_semibold().child(a.title))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pb(6).text_size(12.5).whitespace_normal().child(a.body))
      .when(Boolean(a.detail), (el) => el.child(div().pb(14).text_size(11.5).text_color(t.dim).whitespace_normal().child(a.detail)))
      .child(h_flex().gap(8).justify_end().children(a.acts.map((x) => button(x.id, x.label, x.primary))));
  }

  // What an answer from the ask dialog means (spec 0027). Two kinds share the widget:
  // "guard" is the close of a dirty file, "conflict" is a draft whose base moved on disk.
  takeAnswer(ans, cx) {
    if (ans.kind === "guard") {
      const run = this.closing;
      const d = run ? this.docs.find((x) => x.id === ans.tab) ?? run.files[0] : null;
      if (ans.answer === "save") {
        // Save, then carry on with the run (spec 0042). `save` is async and answers through
        // `cx.spawn`, so the next tab is asked about on the frame after it finishes; asking
        // now would stack a second dialog over a save that has not written yet.
        //
        // The continuation takes the **task's** context (`acx`), not this render frame's.
        // The write is an `await`, so by the time it lands the context here is dead and
        // `advanceClose` would throw `cx is no longer valid` instead of closing the tab.
        if (d) this.saveTab(d, cx, (acx) => this.advanceClose(acx));
        else this.closing = null;
        cx.notify();
        return;
      }
      if (ans.answer === "discard") {
        if (d) { this.dropOne(d, true); if (run) this.advanceClose(cx, d); }
        else this.closing = null;
        cx.notify();
        return;
      }
      // Cancel: stop the whole run, and stay exactly where the person was.
      this.closing = null;
      this.warned = true;
      cx.notify();
      return;
    }
    if (ans.kind === "conflict") {
      const c = this.conflict;
      if (!c || c.rel !== ans.rel) return;
      if (ans.answer === "mine") {
        // Keep the draft's text, but take the disk's bytes as the new base: the next save
        // then replaces what is on disk instead of being refused as a stale write.
        this.base = c.theirs;
        this.conflict = null;
        this.dirty = true;
        notify({ title: "Kept your draft", body: `${c.rel} · Ctrl+S replaces the file`, level: "info", timeout: 2500 });
      } else if (ans.answer === "theirs") {
        // The disk wins and the draft goes with it, so reopening does not resurrect it.
        draftDrop(this.root, this.on, c.rel);
        this.conflict = null;
        const rel = c.rel, rev = this.fileRev;
        this.show(rel, cx, false, false, rev);
        return;
      } else if (ans.answer === "both") {
        // Both sides in the diff, which already draws two panes of one path.
        this.conflict = null;
        this.showConflict(c.rel, c.mine, c.theirs, cx);
      } else { this.conflict = null; }
      cx.notify();
    }
  }

  // The two sides of a draft conflict, in the panel's own two-column diff. Reuses
  // `diffSides`/`splitSideRow` rather than a second renderer: a conflict is two texts and that
  // is exactly what the diff view already draws.
  showConflict(rel, mine, theirs, cx) {
    const rows = [];
    const a = theirs.split("\n"), b = mine.split("\n");
    // A plain line-by-line pairing is enough here: the two texts are the same file, so
    // their lines mostly line up, and a real LCS would only matter for a rewrite.
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] === b[i]) rows.push({ kind: " ", o: i + 1, n: i + 1, number: i + 1, text: a[i] ?? "" });
      else {
        if (a[i] !== undefined) rows.push({ kind: "-", o: i + 1, number: i + 1, text: a[i] });
        if (b[i] !== undefined) rows.push({ kind: "+", n: i + 1, number: i + 1, text: b[i] });
      }
    }
    this.view = "changes";
    this.chg = { ...emptyChg(), diffOf: `conflict:${rel}`, diff: rows, diffNote: "disk ← → your draft" };
    this.closePreview();
    this.conflict = null;
    cx.notify();
  }

  // Copies an image into the app's own folder and returns what the panel needs to draw it
  // (spec 0030). The copy goes through `exec`: `writeTextFile` writes text and cannot move
  // bytes, and `copyPath` already exists for exactly this shape.
  //
  // Size and mtime come from one `for` loop on Windows and one `stat` on POSIX. The mtime is
  // part of the staged name so a re-read after the file changes gets a different path and
  // the loader cannot serve a stale texture — there is no other way to invalidate one.
  async stageImage(abs, rel, ctx) {
    if (ctx.on) throw new Error("Images from another machine cannot be shown here");
    const win = windows(ctx.on);
    let bytes = null, mtime = Date.now(), w = 0, h = 0;
    if (win) {
      // `cmd`'s `%~zI` does not survive `exec`'s argument form; PowerShell's one-liner is a
      // process either way and has no quoting trap.
      //
      // Width and height ride in the **same** process (spec 0060), because the pane scales the
      // picture itself and a second start would double the wait. Measured: 105 ms for
      // `Get-Item`, 139 ms with `System.Drawing` opening the image — 34 ms for the numbers.
      // `System.Drawing` cannot decode WebP or AVIF and throws; the `try` answers `0 0` and
      // the pane falls back to the percentage constraints those formats always had.
      const r = await exec("powershell", ["-NoProfile", "-Command",
        `& { param($p) $f = Get-Item -LiteralPath $p -Force; $iw = 0; $ih = 0; try { Add-Type -AssemblyName System.Drawing; $im = [System.Drawing.Image]::FromFile($f.FullName); $iw = $im.Width; $ih = $im.Height; $im.Dispose() } catch {}; "$($f.Length) $($f.LastWriteTimeUtc.ToString('o')) $iw $ih" } ${psQuote(winPath(abs))}`],
        { cwd: home() });
      const parts = (r.stdout ?? "").trim().split(" ");
      // The timestamp has no spaces, so the last two fields are the size and the rest is
      // length + time. Slicing from the end keeps the old parse working if a locale ever puts
      // a space in the date.
      bytes = Number(parts[0]);
      mtime = Date.parse(parts[1]) || mtime;
      w = Number(parts[parts.length - 2]) || 0;
      h = Number(parts[parts.length - 1]) || 0;
    } else {
      const r = await exec("stat", ["-Lc", "%s %Y", "--", abs], { on: ctx.on });
      const [z, t] = (r.stdout ?? "").trim().split(/\s+/);
      bytes = Number(z);
      mtime = Number(t) * 1000 || mtime;
      // POSIX has no equivalent one-liner here and `sips`/`identify` are not guaranteed, so
      // the size is left unknown and the pane uses the fallback. PNG/JPEG fit is a Windows
      // fix; a remote image is already a copy with its own constraints.
    }
    if (Number.isFinite(bytes) && bytes > IMAGE_MAX) {
      throw new Error(`Too large to show · ${Math.round(bytes / 1048576)} MB, the limit is 50 MB`);
    }
    const dir = `${appHome()}/mods/${MOD}/data/preview`;
    await mkdir(dir, { recursive: true }).catch(() => {});
    const name = `${pathHash(`${ctx.root}/${rel}`)}-${Math.floor(mtime / 1000)}.${imageExt(rel) ?? "png"}`;
    await copyPath(abs, `${dir}/${name}`, ctx.on, false);
    return { src: `mods/${MOD}/data/preview/${name}`, bytes: Number.isFinite(bytes) ? bytes : null, w, h };
  }

  // An image, centred and scaled to fit, on the panel's own background (spec 0030). Under it
  // one line: the size, the bytes, the path — nothing guessed.
  //
  // **Sized by hand** (spec 0060). `NativeElement` has no `object_fit` (not in
  // `gpui-kit.d.ts`), and `max_w_full`/`max_h_full` clamp the box but not the texture: the
  // empty box was right, then the picture arrived larger and covered the tab strip and its
  // `×`. `file-editor` measures the viewport and sets explicit pixels; so does this.
  //
  // Two numbers come from the host: the viewport, from `on_size_change` on the frame — which
  // **needs a stable `id`** or it never fires (RECIPE) — and the image's own size, from
  // `stageImage`. On the first frame the viewport is not known and the pane draws without a
  // picture; the frame after has both.
  imagePane(img, t) {
    const kb = img.bytes === null ? null : img.bytes < 1024 ? `${img.bytes} B` : `${Math.round(img.bytes / 1024)} KB`;
    const vw = this.imgBox?.w ?? 0, vh = this.imgBox?.h ?? 0;
    const scale = fitScale(img.w ?? 0, img.h ?? 0, vw, vh);
    return v_flex().id("ft-img").flex_1().min_h(0).min_w(0).self_stretch().bg(t.canvas ?? t.background)
      .child(h_flex().id("ft-img-frame").flex_1().min_h(0).min_w(0).self_stretch().items_center().justify_center().p(12).overflow_hidden()
        // The stable id is what makes `on_size_change` fire at all; `imgBox` keeps the last
        // size so the next frame can draw the picture at the right scale.
        //
        // **`min_w(0)` above is what stops the shake** (spec 0060). The picture is drawn at
        // `w * scale`, which used to widen this row; a wider row reported a wider viewport,
        // which raised the scale, which widened the picture again — a visible feedback loop.
        // With a zero minimum the row takes its width from the panel and never from the
        // picture, so the loop has nothing to run on. The 2px dead zone stays: it keeps
        // sub-pixel jitter from repainting.
        .on_size_change((size, cx) => {
          const z = settings().zoom ?? 1;
          const w = size.width / z, h = size.height / z;
          if (Math.abs(w - (this.imgBox?.w ?? 0)) > 2 || Math.abs(h - (this.imgBox?.h ?? 0)) > 2) {
            this.imgBox = { w, h };
            // The first frame draws without a picture (no scale yet); this is what makes the
            // next frame draw it, and what keeps it fitted after a window resize.
            cx.notify();
          }
        })
        .when(scale > 0, (el) => el.child(image(img.src).w(img.w * scale).h(img.h * scale)))
        // Unknown size: the old percentage constraints, which is what every WebP/AVIF and every
        // POSIX image gets. No worse than before this fix.
        .when(scale === 0, (el) => el.child(image(img.src).max_w_full().max_h_full())))
      .child(h_flex().flex_none().h(24).px(10).gap(8).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
        .child(div().flex_none().child(this.file ?? ""))
        .when(kb !== null, (el) => el.child(div().flex_none().child(kb))));
  }

  // ── the change line under the editor (spec 0047) ─────────────────────────────────────
  // `+12 −3 · 2 changes` and two arrows. It answers one question — does this file differ from
  // the last commit, and where — without leaving the text, which the Changes view cannot do.
  //
  // **Not a ruler.** `EditorState` has no scroll position and no `reveal`, so a strip cannot
  // say where the viewport is; this says how many changes there are and steps to them.
  changeLine(t, R) {
    const d = this.doc();
    // Nothing to compare against: no git, a remote folder, a commit's own version, a truncated
    // read, an image, or a rendered Markdown page. Hiding the row is the honest answer —
    // `+0 −0` would say "no differences" when the truth is "no way to know".
    if (!d?.code || d.head === null) return null;
    const marks = d.marks?.marks ?? null;
    const ready = marks !== null;
    const plus = ready ? marks.reduce((n, m) => n + m.count, 0) : 0;
    const minus = ready ? marks.reduce((n, m) => n + m.gone, 0) : 0;
    const count = ready ? marks.length : 0;
    const can = count > 0;
    // `12:5`, from the selection's end (spec 0053). Recomputed here rather than cached: it is
    // one pass over the text and `render` already does more than that. The host reports no
    // selection-change event, so this is right while typing and one move stale after a bare
    // arrow key.
    let where = null;
    try {
      const at = d.code.selected_range().end, p = position(d.code.value(), at);
      where = `${p.line}:${p.column}`;
    } catch { where = null; }
    const arrow = (id, label, by) => div().id(id).w(CHANGE_ARROW).h_full().flex_none().flex().items_center().justify_center()
      .rounded(R).text_size(12).text_color(can ? t.foreground : t.dim)
      .when(can, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { this.stepMark(by, cx); cx.notify(); }))
      .when(!can, (el) => el.opacity(0.4))
      .tooltip(hint(by > 0 ? "Next change" : "Previous change", by > 0 ? "next-change" : "prev-change"))
      .child(label);
    return h_flex().id("ft-change").h(CHANGE_H).flex_none().w_full().px(8).gap(6).items_center()
      .border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
      // While the baseline is being read the line says `…`: a wrong "No changes" is a lie that
      // lasts a second, and it is the second a person is most likely to believe.
      //
      // The counts are one `h_flex`, not three siblings: as siblings in a 300px row they
      // wrapped, and `+2` sat above `−1`.
      .child(h_flex().flex_none().gap(5).items_center()
        .when(!ready, (el) => el.child("…"))
        .when(ready && plus > 0, (el) => el.text_color(t.ansi2).child(`+${plus}`))
        .when(ready && minus > 0, (el) => el.text_color(t.ansi1).child(`−${minus}`)))
      .child(div().flex_1().min_w(0).truncate().child(
        !ready ? "" : count === 0 ? "No changes" : `${count} ${count === 1 ? "change" : "changes"}`))
      .when(Boolean(where), (el) => el.child(div().flex_none().text_color(t.dim).child(where)))
      .child(arrow("ft-change-prev", "‹", -1))
      .child(arrow("ft-change-next", "›", 1));
  }

    // ── the change ruler (spec 0052) ───────────────────────────────────────────────────────
    // A strip on the right edge of the file half, one bar per change, placed by fraction of the
    // file. A **map**, not a margin or a scrollbar: the host gives a mod no scroll position and
    // no way to draw beside a line, so the strip draws the whole file's height and the pane
    // clips it. That still answers "the changes are all in the last third", and every bar is a
    // click target that lands the way the arrows do.
    //
    // Hidden in exactly the cases the change line hides for (`head === null`: no git, remote, a
    // commit's version, an image, a rendered page) plus "marks not worked out yet", so the two
    // never disagree about whether there is a baseline.
  changeRuler(t) {
    const d = this.doc();
    if (!d?.code || d.head === null) return null;
    const marks = d.marks?.marks;
    if (!marks?.length) return null;
    const lines = d.marks.lines;
    const tone = { added: t.ansi2, changed: t.ansi4, deleted: t.ansi1 };
        // A column of fixed pixel rows: a spacer of `gap` px, then a `MARK` px bar, repeated.
        //
        // Three other layouts were tried and all drew one bar out of three (measured):
        // `top("4.5%")` on an `absolute` child, `flex_grow` on a spacer/bar column, and `h(0) +
        // flex_grow(1)` cells. What is left is arithmetic done here — every offset an integer
        // pixel from `RULER_H`, so no percentage resolves and no parent is measured.
    const out = [];
    let at = 0;
    for (const m of marks) {
      const top = Math.max(at, Math.round((m.line / Math.max(1, lines)) * RULER_H));
      const gap = top - at;
      if (gap > 0) out.push(div().w(MARK).h(gap).flex_none());
      out.push(div().w(MARK).h(MARK).flex_none().rounded(2).bg(tone[m.kind] ?? t.ansi4).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { this.gotoMark(m, cx); cx.notify(); })
        .tooltip(markSay(m)));
      at = top + MARK;
    }
    // The tail spacer takes the rest of the strip, so a change near the top does not float in
    // the middle of it.
    out.push(div().w(MARK).flex_1().min_h(0));
    return div().id("ft-ruler").w(RULER).h(RULER_H).flex_none().flex().flex_col().items_center()
      .overflow_hidden().children(out);
  }

  // Jump to one mark, the same way an arrow does (spec 0050's three moves). A bar is a
  // different way to *choose* a mark, not a different way to land on it.
  gotoMark(m, cx) {
    const d = this.doc();
    if (!d?.code) return;
    const text = d.code.value();
    const marks = d.marks?.marks ?? [];
    const at = (n) => { const o = markLineStart(text, Math.max(0, Math.min(d.marks.lines - 1, n))); return { start: o, end: o }; };
    this.travel(d, [at(m.line + Math.max(1, m.count) + AROUND), at(m.line - AROUND), markRange(text, m)], cx);
    d.markLine = m.line;
    d.markAt = marks.indexOf(m);
  }


    // ── find and replace in the open file (spec 0029) ────────────────────────────────────
    // `Ctrl+F` opens the bar; `Ctrl+Alt+F` also shows the replacement row. The bar lives under
    // the file header, where `file-editor` puts it.
  openFind(cx, replace = false) {
    if (!this.code) return;
    this.findOpen = true;
    if (replace) this.findReplace = true;
    this.ensureFindInputs(cx);
    this.searchFile(cx, false);
    this.focusFindSoon(cx);
    cx.notify();
  }

    // Takes the keyboard for the find bar, retrying until the input's **own** focus event sets
    // `findTyping` (spec 0069) — `focusEditorSoon`'s two-step, for the same measured reason:
    // closing an overlay leaves the window with no focus owner and a `focus()` is dropped.
    //
    // Not cosmetic: `findTyping` is both the retry's success signal and the guard in `key()`. A
    // bar whose input never got the keyboard did not merely ignore the typing — the letters
    // reached the panel and ran tree commands, and `d` deleted the file.
  focusFindSoon(cx, tries = 10) {
    if (!this.findOpen || !this.findInput) return;
    // Asked straight away first: from `Ctrl+F` the panel already has the keyboard, so the
    // input takes it in this frame and the first keystroke is not lost to a delay.
    this.findInput.focus();
    if (tries <= 0) return;
    cx.timer.after(40, (cx) => {
      if (!this.findOpen || !this.findInput || this.findTyping) return;
      // Dropped. The window had no focus owner when the bar opened — the right-click menu had
      // just closed — so put the keyboard on the panel now and ask the input again a frame
      // later. They cannot share a tick; `focusEditorSoon` measured exactly this.
      this.handle.focus();
      cx.timer.after(40, (cx) => { if (!this.findTyping) this.focusFindSoon(cx, tries - 1); });
    });
  }

  closeFind(cx) {
    this.findOpen = false; this.findReplace = false; this.findTyping = false;
    this.find.error = null;
    this.code?.focus();
    cx.notify();
  }

  // The inputs are created once, on first use: `InputState.new` needs a live host call, so it
  // cannot be built in `render`.
  ensureFindInputs(cx) {
    if (this.findInput) return;
    this.findInput = InputState.new({ placeholder: "Find in file" });
    this.replaceInput = InputState.new({ placeholder: "Replace with" });
    this.findInput.on("change", (_e, cx) => { this.find.query = this.findInput.value(); this.searchFile(cx, false); cx.notify(); });
    this.findInput.on("focus", (_e, cx) => { this.findTyping = true; cx.notify(); });
    this.findInput.on("blur", (_e, cx) => { this.findTyping = false; cx.notify(); });
    this.findInput.on("submit", (_e, cx) => { this.step(1, cx); });
    this.replaceInput.on("change", (_e, cx) => { this.find.to = this.replaceInput.value(); cx.notify(); });
    this.replaceInput.on("focus", (_e, cx) => { this.findTyping = true; cx.notify(); });
    this.replaceInput.on("blur", (_e, cx) => { this.findTyping = false; cx.notify(); });
    this.replaceInput.on("submit", (_e, cx) => { this.replaceOne(cx); });
  }

  // Every match in the document's text, as `{start, end}`. A literal query is escaped unless
  // regex is on, so `a.b` finds `a.b` and not `axb`. An invalid pattern is not a dialog: the
  // count says `bad pattern` and the arrows do nothing, which is what every editor does.
  //
  // **`searchFile`, not `search`** (spec 0071). This was `search`, and so was the tree's
  // filter box — the second definition replaced the first on the class, so every keystroke in
  // the filter box ran *this* method with a string where `cx` belongs and returned early. The
  // filter box never filtered, on any version up to `8390cbd`. The name now says which text
  // it searches.
  searchFile(cx, keep = true) {
    const f = this.find, text = this.code?.value();
    f.error = null; f.matches = []; f.count = 0;
    if (!text || !f.query) { if (!keep) f.at = -1; cx.notify(); return; }
    let re;
    try {
      const body = f.regex ? f.query : f.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const word = f.word ? "\\b(?:%s)\\b".replace("%s", body) : body;
      re = new RegExp(word, f.cs ? "g" : "gi");
    } catch { f.error = "bad pattern"; f.at = -1; cx.notify(); return; }
    // Capped: a one-letter query on a large file would build an array big enough to stall a
    // frame, and nobody steps through 5000 matches.
    const CAP = 5000;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (!m[0].length) { re.lastIndex++; continue; }
      f.matches.push({ start: m.index, end: m.index + m[0].length });
      if (f.matches.length >= CAP) { f.count = CAP; break; }
    }
    f.count = f.matches.length;
    if (!f.matches.length) { f.at = -1; cx.notify(); return; }
    // Keep the current match if it is still one of them, otherwise take the first at or after
    // the cursor — which is what makes typing a query not jump to the top of the file.
    const sel = keep ? this.code.selected_range() : null;
    let at = sel ? f.matches.findIndex((x) => x.start >= sel.start) : 0;
    if (at < 0) at = 0;
    f.at = at;
    this.selectMatch(cx, false);
  }

    // Selects match `at`. There is no way to scroll an `Editor` to a range — no `reveal`, and
    // `ScrollHandle.scroll_to_item` works only on scroll areas and virtual lists — so the match
    // is selected and the count says where it is. A match far down stays off screen until the
    // person scrolls; the spec says so rather than papering over it.
  selectMatch(cx, notify = true) {
    const f = this.find, m = f.matches[f.at];
    if (!m || !this.code) return;
    this.code.set_selected_range({ start: m.start, end: m.end });
    if (notify) cx.notify();
  }

  // `Ctrl+D` (spec 0053): select the next place the current selection appears. One selection,
  // not several — `EditorState` has no API for adding a cursor, and the chords that would drive
  // multi-cursor are modified arrows, which 0044 measured as never arriving.
  selectNextSame(cx) {
    const d = this.doc();
    if (!d?.code) return;
    const text = d.code.value();
    const sel = d.code.selected_range();
    const next = nextSame(text, sel);
    if (!next) return;
    d.code.set_selected_range(next.select);
    // No `focus()`: same rule as the arrows. The selection is what shows it, and taking the
    // keyboard would stop the next `Ctrl+W` from closing the tab.
    cx.notify();
  }

  step(dir, cx) {
    const f = this.find;
    if (!f.matches.length) return;
    f.at = (f.at + dir + f.matches.length) % f.matches.length;
    this.selectMatch(cx);
  }

  // `Ctrl+G` / `Ctrl+Shift+G` (spec 0051): step the find matches through `keys.json` →
  // `nextCommand`, so it works whether or not the find bar has the keyboard.
  //
  // Bar open: `step`, exactly what the arrows do. Bar closed: `openFind` re-searches (the text
  // may have changed) and selects the first match at or after the cursor — which *is* "the
  // next match". Going back steps once from there, because `search` picked the first match
  // ahead and the one before it is the first behind; stepping unconditionally would skip one
  // going forward, which is what the first attempt did.
  stepFind(dir, cx) {
    if (!this.find.query) return;
    if (this.findOpen) { this.step(dir, cx); return; }
    this.openFind(cx);
    if (dir < 0) this.step(-1, cx);
  }

  // Replaces the current match and moves to the next, one undo step. `replace` is the editor's
  // own, so it is one edit like typing.
  replaceOne(cx) {
    const f = this.find, m = f.matches[f.at];
    if (!m || !this.code) return;
    this.code.set_selected_range({ start: m.start, end: m.end });
    this.code.replace(f.to);
    this.afterProgrammaticEdit(cx);
    // The text moved, so the match list is stale: rebuild around the new cursor.
    const after = m.start + f.to.length;
    this.searchFile(cx, false);
    const next = f.matches.findIndex((x) => x.start >= after);
    f.at = next < 0 ? 0 : next;
    this.selectMatch(cx);
  }

  // `EditorState.replace()` does **not** reliably raise `change`: measured, the text grew
  // and the event count stayed 0, so `dirty` stayed false and no draft was written. A
  // programmatic edit therefore updates the two things the event would have updated, here.
  afterProgrammaticEdit(cx) {
    const d = this.doc();
    if (!d || !d.code) return;
    const text = d.code.value();
    // Same reason as the `change` handler: a programmatic edit raises no event, so this is
    // the only place the document's own copy of its text gets updated (spec 0040).
    d.text = text;
    const dirty = text !== d.base;
    if (dirty !== d.dirty) d.dirty = dirty;
    this.queueDraft(cx);
  }

    // Applies one command's answer (spec 0044). `set_value` is a single replacement, so the
    // command is one undo step; the caret is put back explicitly because `set_value` keeps it.
    //
    // `afterProgrammaticEdit` is not optional: `set_value` raises no `change` event, so without
    // it `doc.text` and `doc.dirty` would describe the old text and the next save would write a
    // stale copy (spec 0040).
  applyEdit(edit, cx) {
    const d = this.doc();
    if (!edit || !d || !d.code) return false;
    // A commit's version, a truncated read and a remote folder all have `base === null`, and
    // `set_value` works even on a read-only state — so the guard has to be here.
    if (d.base === null) return false;
    const text = d.code.value();
    const { range, insert, select } = edit;
    const next = text.slice(0, range.start) + insert + text.slice(range.end);
    if (next === text) return false;
    d.code.set_value(next);
    if (select) {
      const at = (n) => Math.max(0, Math.min(next.length, n));
      d.code.set_selected_range({ start: at(select.start), end: at(select.end) });
    }
    this.afterProgrammaticEdit(cx);
    // A command is working in the tab, not looking at it (spec 0042).
    d.temporary = false;
    cx.notify();
    return true;
  }

    // Opens the web address under the caret (spec 0054) as a command rather than a `Ctrl`+click:
    // the editor owns its mouse events, so a click never reaches a mod, but a chord does.
    // `open_url` refuses anything that is not an absolute `http`/`https` URL with a host — the
    // second guard after `urlAt`'s.
    //
    // No `cx.notify()`: opening a browser changes nothing here, and a re-render would repaint
    // the whole tree to say so.
  openLink(cx) {
    const d = this.doc();
    if (!d?.code) return false;
    const url = urlAt(d.code.value(), d.code.selected_range());
    if (!url) { notify({ title: "No web link here", body: "Put the cursor in an http:// or https:// address", level: "info", timeout: 2000 }); return false; }
    try { cx.open_url(url); } catch (e) { notify({ title: "Could not open the link", body: String(e?.message ?? e), level: "error", timeout: 3000 }); }
    return true;
  }

  // Runs one named command against the active document. The selection and the text come from
  // the live editor, so a command always acts on what is on screen.
  editCommand(name, cx) {
    const d = this.doc();
    if (!d?.code || d.base === null) return false;
    // The find bar owns the selection when it is open: a command there would replace the
    // current match rather than the line (spec 0044).
    if (this.findOpen) return false;
    const text = d.code.value();
    const sel = d.code.selected_range();
    const markdown = isMarkdown(d.rel);
    let edit = null;
    if (name === "comment") edit = commentLines(text, sel, commentOf(d.rel));
    else if (name === "duplicate") edit = duplicateLines(text, sel);
    else if (name === "bold" && markdown) edit = wrapMark(text, sel, "**");
    else if (name === "italic" && markdown) edit = wrapMark(text, sel, "*");
    else if (name === "code" && markdown) edit = wrapMark(text, sel, "`");
    // Spec 0054. `strike`, `link` and the three list toggles are Markdown-only, like the
    // three above: `~~x~~` in a `.ts` file is a bitwise double negation, not emphasis.
    else if (name === "strike" && markdown) edit = wrapMark(text, sel, "~~");
    else if (name === "link" && markdown) edit = linkAt(text, sel);
    else if (name === "bullets" && markdown) edit = list(text, sel, "bullet");
    else if (name === "numbers" && markdown) edit = list(text, sel, "number");
    else if (name === "tasks" && markdown) edit = list(text, sel, "task");
    return this.applyEdit(edit, cx);
  }

  // ── what changed against HEAD (spec 0047) ────────────────────────────────────────────
  // Reads the last commit's text for a document and compares it with what is on screen. The
  // baseline is `git show HEAD:<rel>`: `exec` is local, so a remote folder has none, and a file
  // HEAD does not have answers an empty string — what `git diff` says about it too.
  //
  // Called once when a file opens, then at most every `HEAD_EVERY` ms, and the comparison redone
  // `MARK_AFTER` ms after the last keystroke — which keeps this from being a process per key.
  readHead(doc, cx) {
    const ctx = this.ctx;
    if (!ctx || !doc?.code) return;
    // Nothing to compare against, and `head = null` is how the change line is told so. Leaving
    // it `undefined` would read as "still loading" and the row would show `…` for ever: a
    // commit's version, a folder on another machine, and a truncated read all have
    // `base === null`, and a commit's version is the thing being compared *to* anyway.
    if (doc.base === null || ctx.on !== null || doc.fileRev) { doc.head = null; doc.marks = null; return; }
    if (doc.marking) return;
    doc.marking = true;
    const rel = doc.rel;
    cx.spawn(async (cx) => {
      let head = null;
      try {
        const r = await exec("git", [...READ, "show", `HEAD:${rel}`], { cwd: ctx.root, on: null });
        // A non-zero exit means HEAD does not have the file (a new one) or this is not a
        // repository. Both are "no baseline" rather than an error to show.
        if (r.code === 0) head = r.stdout;
      } catch {}
      if (!this.current(ctx) || !this.docs.includes(doc)) { doc.marking = false; return; }
      doc.head = head;
      doc.marking = false;
      // The baseline changed, so the cached comparison is about the wrong text.
      doc.markText = undefined;
      this.markDoc(doc);
      if (this.active === doc.id) cx.notify();
    });
  }

  // The marks for a document, recomputed from `head` and the text on screen. Cheap enough to
  // run on a debounce: the prefix/suffix trim means a few edited lines in a big file touch
  // almost nothing.
  markDoc(doc) {
    if (!doc?.code || doc.head === null || doc.head === undefined) { if (doc) doc.marks = null; return; }
    const text = doc.code.value();
    // Comparing the same two texts twice is the common case — `stepMark` asks before every
    // jump — and the answer cannot have changed.
    if (doc.markText === text) return;
    doc.markText = text;
    doc.marks = diffMarks(doc.head, text);
    // A step position that no longer exists would make `›` jump to the top on the next press.
    if (doc.markAt >= doc.marks.marks.length) doc.markAt = -1;
  }

  // Steps to the next (`by` 1) or previous (`-1`) change in the open file. The caret is moved
  // with `set_selected_range` — there is no way to scroll an `Editor` to a line, but moving
  // the caret makes it scroll to show it, which is the mechanism `find` already relies on.
  stepMark(by, cx) {
    const d = this.doc();
    if (!d?.code) return;
    this.markDoc(d);
    const marks = d.marks?.marks;
    if (!marks?.length) return;
    const text = d.code.value();
    const line = d.markLine ?? 0;
    const m = nextMark(marks, line, by);
    if (!m) return;
    // Three moves, not one (spec 0050): `set_selected_range` scrolls only as far as the
    // selection needs, so a single jump from above leaves the change on the pane's last row —
    // caret on the change, change off screen. Overshooting below and then above puts context
    // on both sides before the third move lands on the mark itself.
    const at = (n) => { const o = markLineStart(text, Math.max(0, Math.min(d.marks.lines - 1, n))); return { start: o, end: o }; };
    this.travel(d, [at(m.line + Math.max(1, m.count) + AROUND), at(m.line - AROUND), markRange(text, m)], cx);
    // The line the caret is on, so a second press steps past this mark rather than to it.
    d.markLine = m.line;
    d.markAt = marks.indexOf(m);
    // No `focus()`. The arrows are clicked, and taking the keyboard into the editor would
    // stop the next `Ctrl+W` from closing the tab — a mouse control must not steal the
    // keyboard. Moving the selection is enough to make the editor scroll to it.
    cx.notify();
  }

  // The caret goes through `moves` — selections of the text as it is now — a frame or two
  // apart. `cx.timer.after` cannot be cancelled, so `turn` is the cancellation: each jump
  // bumps it, and a move whose turn no longer matches returns without touching the caret.
  // Without that, two quick arrow clicks leave two chains racing for the selection.
  travel(d, moves, cx) {
    const text = d.code.value();
    const turn = this.turn = (this.turn ?? 0) + 1;
    const move = (i, cx) => {
      // Not when another jump began meanwhile, or the document is gone, or the text is no
      // longer the one the offsets were computed from — a keystroke in the 40ms window would
      // make every later move land in the wrong place.
      if (turn !== this.turn || this.doc() !== d || !d.code || d.code.value() !== text) return;
      d.code.set_selected_range(moves[i]);
      if (i + 1 < moves.length) cx.timer.after(MOVE_AFTER, (cx) => move(i + 1, cx));
    };
    move(0, cx);
  }

  // Every match in one edit, so one `Ctrl+Z` undoes the lot. Rebuilt as a string and applied
  // through `replace` over the whole text — `set_value` would raise no `change` event, so
  // `dirty` would stay false and no draft would be written (measured; see RECIPE).
  replaceAll(cx) {
    const f = this.find, text = this.code?.value();
    if (!text || !f.matches.length) return;
    let out = "", from = 0;
    for (const m of f.matches) { out += text.slice(from, m.start) + f.to; from = m.end; }
    out += text.slice(from);
    this.code.set_selected_range({ start: 0, end: text.length });
    this.code.replace(out);
    this.afterProgrammaticEdit(cx);
    this.searchFile(cx, false);
    cx.notify();
  }

    // A row of Markdown commands above the text (spec 0054): `file-editor`'s same nine buttons in
    // the same order, because a chord nobody knows is not a feature — someone who has not read
    // the keys table will not find bold.
    //
    // Shown only for a Markdown file that can be edited; a read-only one gets no row, since
    // every button in it would do nothing.
  mdBar(t, R) {
    const d = this.doc();
    if (!d?.code || d.base === null) return null;
    if (!/\.(md|markdown|mdx)$/i.test(d.rel)) return null;
    const b = (name, label, tip) => this.button(`ft-md-${name}`, label, hint(tip, name), false, (cx) => this.editCommand(name, cx), t, R);
    return h_flex().id("ft-mdb").flex_none().h(30).px(4).gap(2).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(b("bold", "B", "Bold"))
      .child(b("italic", "I", "Italic"))
      .child(b("strike", "S", "Strikethrough"))
      .child(b("code", "</>", "Inline code"))
      .child(div().flex_none().w(1).h(14).bg(t.border))
      .child(b("link", "Link", "Link"))
      .child(div().flex_none().w(1).h(14).bg(t.border))
      .child(b("bullets", "• List", "Bulleted list"))
      .child(b("numbers", "1. List", "Numbered list"))
      .child(b("tasks", "☐ Tasks", "Task list"));
  }

  findBar(t, R) {
    const f = this.find;
    const toggle = (id, label, on, tip, act) => h_flex().id(id).h(20).px(5).items_center().rounded(4).cursor_pointer().text_size(11)
      .when(on, (el) => el.bg(alpha(t.accent, 0.22)).text_color(t.foreground))
      .when(!on, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .tooltip(tip).on_click((_e, cx) => { act(); this.searchFile(cx, false); cx.notify(); }).child(label);
    const arrow = (id, label, tip, act) => h_flex().id(id).h(20).w(20).items_center().justify_center().rounded(4).cursor_pointer().text_size(11)
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { act(cx); cx.stop_propagation(); }).child(label);
    const shown = f.error ?? (f.count ? `${f.at + 1} / ${f.count}${f.count >= 5000 ? "+" : ""}` : f.query ? "no matches" : "");
    return v_flex().id("ft-find").flex_none().gap(2).px(6).py(4).bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().h(26).gap(4).items_center()
        .child(h_flex().flex_1().min_w(0).h(24).px(6).gap(4).items_center().rounded(R).bg(t.background).border_1().border_color(f.error ? t.ansi1 : t.input ?? t.border).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.findInput).flex_1().h_full().text_size(12).text_color(t.foreground))
          .child(div().flex_none().text_size(10.5).text_color(f.error ? t.ansi1 : t.dim).child(shown)))
        .child(toggle("ft-find-cs", "Aa", f.cs, "Match case", () => { f.cs = !f.cs; }))
        .child(toggle("ft-find-word", "ab", f.word, "Whole word", () => { f.word = !f.word; }))
        .child(toggle("ft-find-re", ".*", f.regex, "Regular expression", () => { f.regex = !f.regex; }))
        .child(arrow("ft-find-prev", "↑", "Previous match (Shift+Enter)", (cx) => this.step(-1, cx)))
        .child(arrow("ft-find-next", "↓", "Next match (Enter)", (cx) => this.step(1, cx)))
        .child(arrow("ft-find-close", "×", "Close (Esc)", (cx) => this.closeFind(cx))))
      .when(this.findReplace, (el) => el.child(h_flex().h(26).gap(4).items_center()
        .child(h_flex().flex_1().min_w(0).h(24).px(6).items_center().rounded(R).bg(t.background).border_1().border_color(t.input ?? t.border).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(this.replaceInput).flex_1().h_full().text_size(12).text_color(t.foreground)))
        .child(h_flex().id("ft-find-one").h(22).px(8).items_center().rounded(4).cursor_pointer().text_size(11)
          .text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.replaceOne(cx); cx.stop_propagation(); }).child("Replace"))
        .child(h_flex().id("ft-find-all").h(22).px(8).items_center().rounded(4).cursor_pointer().text_size(11)
          .text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.replaceAll(cx); cx.stop_propagation(); }).child("All"))));
  }

    // A line about the file on screen (spec 0043): it changed on disk, or is gone. The find
    // bar's slot, so it never covers or moves the text.
    //
    // A bar, not a dialog: the text under it is unsaved work, and a modal box would interrupt
    // typing — possibly in another tab.
  noticeBar(t, R) {
    const d = this.doc();
    if (!d || !d.notice) return null;
    const act = (id, label, primary, run) => h_flex().id(id).h(22).px(8).flex_none().items_center().rounded(5).border_1()
      .border_color(primary ? t.ansi1 : t.input ?? t.border).bg(primary ? t.ansi1 : t.raised)
      .text_color(primary ? t.background : t.foreground).text_size(11.5).cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click((_e, cx) => { cx.stop_propagation(); run(cx); }).child(label);
    if (d.notice === "gone") {
      return h_flex().id("ft-notice").flex_none().h(30).px(8).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
          .child("This file is no longer on disk. Saving writes it again."))
        .child(act("ft-notice-ok", "OK", false, (cx) => { d.notice = null; cx.notify(); }));
    }
    return h_flex().id("ft-notice").flex_none().h(30).px(8).gap(8).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.foreground)
        .child("This file changed on disk."))
      .child(act("ft-notice-load", "Load the file", false, (cx) => this.loadDiskText(d, cx)))
      .child(act("ft-notice-keep", "Keep my text", true, (cx) => this.keepMyText(d, cx)));
  }

  // The strip above the file header (spec 0028): one tab per open file, drawn only when
  // there is more than one. The icon, the name, a dot when dirty, a pin when pinned, and a
  // `×` on the active tab. Names truncate in the middle, because a file's extension and the
  // end of its folder are what tell two similar paths apart.
  tabStrip(t, R) {
        // Drawn whenever a document is open, not only when there are two (spec 0033). With one
        // tab it is the only visible way to close the file: 0031 made the header's back arrow put
        // the keyboard on the tree, so `Ctrl+W` was the only route left and it is on no button.
        // It also keeps the file half from shrinking 26px the moment a second tab opens.
    if (!this.docs.length) return null;
    // A tab that just became active has to be in sight. With more tabs than fit, stepping
    // with `›` would otherwise walk off the right edge with nothing visibly changing.
    if (this.tabScrollTo) {
      const at = this.docs.findIndex((d) => d.id === this.tabScrollTo);
      this.tabScrollTo = null;
      if (at >= 0) this.tabX.scroll_to_item(at);
    }
    const mid = (s, n = 18) => (s.length <= n ? s : s.slice(0, Math.ceil(n / 2) - 1) + "…" + s.slice(s.length - Math.floor(n / 2)));
    // Two `index.ts` in different folders would otherwise both read "index.ts" (spec 0042).
    // Computed for the whole strip at once, because the answer depends on the other tabs.
    const labels = tabLabels(this.docs);
    const arrow = (id, label, tip, dir) => h_flex().id(id).h(22).w(16).flex_none().items_center().justify_center().rounded(4).cursor_pointer().text_size(11)
      .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); })
      .on_click((_e, cx) => { cx.stop_propagation(); this.stepTab(dir, cx); }).child(label);
    // The arrows are how the strip is stepped: `Ctrl+Tab` is bound globally to `tab.next`, so
    // a chord here would need a key nobody asked for. With one tab there is nowhere to step,
    // so they are not drawn — a button that cannot act is worse than none.
    //
    // `overflow_x_scroll`, not `overflow_hidden`: tabs are up to 150px, so a 320px panel shows
    // about four and the fifth used to be unreachable. The tabs scroll inside their own row
    // and the arrows sit **outside** it (spec 0042) — in one row the arrows scrolled away too,
    // so the only control that could reach a clipped tab was itself clipped.
    return h_flex().id("ft-tabs").flex_none().h(26).px(4).gap(2).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .child(h_flex().id("ft-tabs-row").flex_1().min_w(0).h_full().gap(2).items_center()
        .overflow_x_scroll().track_scroll(this.tabX)
        .children(this.docs.map((d) => {
          const on = d.id === this.active;
          return h_flex().id(`ft-tab-${d.id}`).h(22).px(6).gap(4).flex_none().max_w(150).items_center().rounded(R).cursor_pointer().text_size(11.5)
            .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
            .when(!on, (el) => el.text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)))
            .tooltip(`${d.pinned ? "Pinned · " : ""}${d.temporary ? "Preview · " : ""}${d.rel}`)
            // Its width, for the drag to know where the midpoints are (spec 0048). No notify:
            // a measurement is not a change, and notifying here would re-render on every
            // layout pass.
            .on_size_change((size) => { this.tabW.set(d.id, size.width / (settings().zoom ?? 1)); })
            .on_mouse_down("left", (e, cx) => {
              cx.stop_propagation();
                    // A drag starts here and may never move; `tabSlot` decides the reorder from the
                    // pointer, so recording the press costs nothing and a plain click still falls through
                    // to `on_click`. `tabDragged` is cleared on every press: the click that may follow a
                    // drag must not also activate whatever ended up under the pointer.
              this.tabDragged = false;
              this.tabDrag = {
                id: d.id,
                from: this.docs.findIndex((x) => x.id === d.id),
                grab: (e.local_position?.x ?? 0) / (settings().zoom ?? 1),
                x: e.position.x,
              };
            })
            // The click, not the press: the press only keeps the event away from the panel,
            // and `click_count` is what tells a second click on an open tab from the first.
            .on_click((e, cx) => {
              cx.stop_propagation();
              // A drag reordered the strip, so the pointer is now over a tab it did not press.
              // Activating that one would look like the drag opened a different file.
              if (this.tabDragged) { this.tabDragged = false; return; }
              // A double-click keeps the tab, which is the other half of the single-click
              // rule: looking at a file and keeping it are the same gesture on the tab
              // (spec 0042).
              if (e.click_count >= 2) d.temporary = false;
              this.activate(d.id, cx);
              cx.notify();
            })
            .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openTabMenu(d); })
            .child(image(fileIcon(d.rel, false, false, settings().dark !== false)).size(12).flex_none())
            // A temporary tab is a preview, and italics are the signal VS Code and
            // `file-editor` both use for one.
            .child(div().flex_none().truncate().when(d.temporary, (el) => el.italic()).child(mid(labels.get(d.id) ?? d.rel)))
            .when(d.dirty, (el) => el.child(div().flex_none().text_size(14).text_color(t.ansi1).child("•")))
            .when(d.pinned, (el) => el.child(div().flex_none().text_size(9).text_color(t.dim).child("⚲")))
            // On **every** tab, not only the active one (spec 0042). A background tab used to
            // have no mouse route to close it at all: the only way was to activate it first.
            .child(div().id(`ft-tab-x-${d.id}`).flex_none().px(3).text_size(12).text_color(t.dim).cursor_pointer()
              .hover((s) => s.text_color(t.ansi1))
              .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); })
              .on_click((_e, cx) => { cx.stop_propagation(); this.closeTab(d.id, cx); }).child("×"));
        })))
      .when(this.docs.length > 1, (el) => el
        .child(div().flex_none().w(1).h(14).bg(t.border))
        .child(arrow("ft-tab-prev", "‹", "Previous tab", -1))
        .child(arrow("ft-tab-next", "›", "Next tab", 1)));
  }

  // Steps the strip by `dir`, wrapping. Driven by the strip's own arrows: `Ctrl+Tab` is
  // bound globally to `tab.next`, so a keyboard step would need a key nobody asked for.
  stepTab(dir, cx) {
    if (this.docs.length < 2) return;
    const at = this.docs.findIndex((d) => d.id === this.active);
    if (at < 0) return;
    const next = this.docs[(at + dir + this.docs.length) % this.docs.length];
    if (next) this.activate(next.id, cx);
  }

  // Closes one tab by id. A dirty one goes through the guard (0027); a clean one closes at
  // once. `closePreview` is the same operation for the active document.
  closeTab(id, cx) {
    const d = this.docs.find((x) => x.id === id);
    if (!d) return;
    // A background tab closes without a guard and without asking; the frame is still
    // requested even if the close throws, for the reason `requestClose` documents.
    if (this.active !== id && !d.dirty) {
      try { this.closeDoc(d, false); }
      catch (e) { try { cx.notify(); } catch {} throw e; }
      cx.notify();
      return;
    }
    this.beginClose([d], cx);
  }

  // The tab's right-click menu (spec 0042). A popup of this mod, opened at the pointer the
  // way the Files menu is; it cannot touch the panel's state, so the choice comes back
  // through `shared(NAME.tabmenu)`.
  openTabMenu(d) {
    const enabled = TAB_ACTIONS
      .map(([id]) => id)
      .filter((id) => id === "toggle-pin" || id === "reveal" || closeTargets(this.docs, d, id).length > 0);
    openOverlay({
      mod: MOD, kind: "popup", width: 200, height: TAB_ACTIONS.length * 28 + 10,
      props: { tabmenu: { root: this.root, on: this.on, tab: d.id, rel: d.rel, pinned: Boolean(d.pinned), enabled } },
    });
  }

  // What the tab menu chose. `target` is the tab that was right-clicked, not the active one:
  // "Close Others" on a background tab has to keep that tab.
  tabAction(req, cx) {
    const d = this.docs.find((x) => x.id === req.tab);
    if (!d) return;
    // Reveal in tree (spec 0065). `rel` comes from the menu's own snapshot, so a tab closed
    // between opening the menu and choosing does nothing — which is the right answer.
    if (req.action === "reveal") {
      // Deferred like the closes below, and for the same reason: this runs during `render`,
      // and `revealFile` notifies.
      cx.spawn(async (acx) => { this.revealFile(req.rel, acx); });
      return;
    }
    if (req.action === "toggle-pin") {
      d.pinned = !d.pinned;
      // Pinning is working on a tab, so a preview stops being a preview (spec 0028).
      d.temporary = false;
      // **Reordered in place, not replaced** (spec 0048). `pinOrder` answers a new array, and
      // swapping `docs` for it left the strip's elements in a different order than the one the
      // layout had already walked. `splice(...docs)` keeps the same array, which is also what
      // spec 0035 requires of the global that carries the documents to the next mount.
      this.docs.splice(0, this.docs.length, ...pinOrder(this.docs));
      this.tabScrollTo = d.id;
      // **No `notify()` here.** This runs from `render`, and `cx.notify()` is refused during
      // the render phase — that is the throw the panel reported as "This view could not be
      // re-rendered" (spec 0049). The splice above already changed the array this frame is
      // drawing from, so the strip is correct without asking for another frame.
      return;
    }
    const targets = closeTargets(this.docs, d, req.action);
    // Deferred, because this runs **during `render`**: the frame has already walked `docs`
    // and is about to draw the strip and the editor, and `closeDoc` releases the editor state
    // the frame is still holding. The spawn runs after the frame, and takes **its own** `cx` —
    // the render's is dead by then, and a `notify()` from it would be refused anyway.
    if (targets.length) { cx.spawn(async (acx) => { this.beginClose(targets, acx); }); return; }
  }

  renderConfirm(cx) {
    const t = theme(), R = frameLook().radius, d = this.cfd;
    const button = (id, text, primary, act) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(primary ? t.ansi1 : t.input).bg(primary ? t.ansi1 : t.raised)
      .text_color(primary ? t.background : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click((_e, cx) => act(cx)).child(text);
    const many = d.items.length > 1;
    const one = d.items[0] ?? { rel: "", dir: false };
    const what = many ? `${d.items.length} items` : one.dir ? "folder" : "file";
    // A discard is the one destructive git action here, so it says what is lost.
    const untracked = d.items.filter((it) => it.git === "untracked").length;
    const where = d.discard
      ? (d.on ? "Their changes will be thrown away for good: this folder is on another machine."
        : untracked === d.items.length ? "Untracked files go to the Recycle Bin, so they can be restored."
        : untracked ? "Tracked files go back to their last commit; the untracked ones go to the Recycle Bin."
        : "They go back to their last commit. Uncommitted work in them is lost.")
      : d.on ? "They will be removed for good: this folder is on another machine." : "They go to the Recycle Bin, so they can be restored.";
    const title = d.discard ? (many ? `Discard changes in ${d.items.length} files?` : `Discard changes in this ${what}?`) : many ? `Delete ${d.items.length} items?` : `Delete this ${what}?`;
    // Three names then a count: enough to see what is about to go without a scroll.
    const list = many
      ? d.items.slice(0, 3).map((it) => it.rel).join("\n") + (d.items.length > 3 ? `\n… and ${d.items.length - 3} more` : "")
      : one.rel;
    const go = d.discard ? (many ? `Discard ${d.items.length} files` : "Discard changes") : many ? `Delete ${d.items.length} items` : `Delete ${what}`;
    return v_flex().id("ft-del").size_full().min_h(0).p(18).gap(0).rounded(R).bg(t.popover).text_color(t.foreground)
      .track_focus(this.cfdHandle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); }
        else if (e.key === "enter") { this.remove(cx); cx.stop_propagation(); }
      })
      .child(h_flex().items_center().pb(14)
        .child(div().flex_1().text_size(15).font_semibold().child(title))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pb(4).text_size(12.5).text_color(t.foreground).whitespace_normal().child(list))
      .child(div().pb(14).text_size(11.5).text_color(t.dim).child(where))
      .child(div().when(Boolean(this.cfdError), (el) => el.pb(10).text_size(11.5).text_color(t.ansi1).child(this.cfdError)))
      .child(h_flex().gap(8).justify_end()
        .child(button("ft-del-cancel", "Cancel", false, () => closeOverlay(props().overlay)))
        .child(button("ft-del-ok", go, true, (cx) => this.remove(cx))));
  }

  renderMenu(cx) {
    const t = theme(), m = this.menu, R = frameLook().radius;
    const close = () => closeOverlay(props().overlay);
    // A git menu carries its items as {id, label, act}; the Files menu builds them from the
    // path it was given. One renderer, two shapes, because both are a popup of rows.
    if (m.git) {
      const head = m.git.title
        ? div().px(10).pb(4).text_size(11).text_color(t.dim).truncate().child(m.git.title)
        : null;
      // The item is data plus a name for the action; the press goes out through `shared()`
      // because this copy of the mod cannot touch the panel's state. Closing first, so the
      // popup is gone before the action can open a dialog of its own.
      return v_flex().id("ft-menu").size_full().p(5).gap(0).bg(t.popover ?? t.surface).text_color(t.foreground)
        .when(Boolean(head), (el) => el.child(head))
        .children(m.git.items.map((it) => div().id(it.id).h(28).px(10).flex().items_center().rounded(R).cursor_pointer().text_size(12.5)
          .hover((s) => s.bg(t.hover))
          .on_click((_e, _cx) => {
            const { id, label, ...rest } = it;
            setShared(`${NAME}.gitmenu`, { ...rest, n: Date.now() });
            closeOverlay(props().overlay);
          }).child(it.label)));
    }
    const rows = this.menuRows(m);
    return v_flex().id("ft-menu").size_full().p(5).gap(0).bg(t.popover ?? t.surface).text_color(t.foreground)
      .track_focus(this.menuHandle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { close(); cx.stop_propagation(); return; }
        if (e.key === "enter") { const r = rows[this.menuAt]; if (r) { close(); r.run(cx); } cx.stop_propagation(); return; }
        if (e.key === "up" || e.key === "down") {
          const by = e.key === "up" ? -1 : 1;
          let at = this.menuAt;
          // Skip a dim row rather than landing on one that does nothing — the same rule the
          // tab menu follows (spec 0042), kept here so the two menus cannot diverge.
          for (let n = 0; n < rows.length; n++) {
            at = (at + by + rows.length) % rows.length;
            if (rows[at].on) break;
          }
          this.menuAt = at;
          cx.notify();
          cx.stop_propagation();
        }
      })
      .children(rows.map((r, i) => div().id(r.id).h(28).px(10).flex().items_center().rounded(R).text_size(12.5)
        .text_color(r.on ? t.foreground : t.dim)
        .when(i === this.menuAt, (el) => el.bg(t.hover))
        .when(r.on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => { close(); r.run(cx); }).child(r.label)));
  }

  // The Files menu's rows, in one place. Three readers need the same list: `openMenu` counts
  // it for the popup's height, the keyboard walks it, and the renderer draws it — three
  // copies would drift the first time a row is added (spec 0055 item 4).
  menuRows(m) {
    const rows = [];
    const add = (id, label, run) => rows.push({ id, label, run, on: true });
        // The text menu (spec 0068): a right-click on the preview. Its rows are about the text,
        // not a file, so it is a branch here rather than a second renderer — the popup already
        // draws rows, walks them and closes first.
        //
        // `Copy` is dim with nothing selected rather than absent: the row is how the gesture is
        // discovered, and a menu whose rows move under the pointer is worse than a dim one.
    if (m.text) {
      // `Copy` sends the snapshot taken when the menu opened, not a live read: by the time
      // the row is pressed the `TextView` has long since lost its keyboard and its
      // selection (spec 0068). The panel writes it; the popup only carries it.
      const copy = () => { if (m.hasSel) setShared(`${NAME}.textmenu`, { act: "copy", text: m.picked, n: Date.now() }); };
      rows.push({ id: "t-copy", label: "Copy", on: Boolean(m.hasSel), run: copy });
            // `Select all` is a source-view row only. `EditorState` has `set_selected_range`, so the
            // file really is selected and drawn; `TextView` has no such call, so the rendered view
            // would have a row that said "select all" and only recorded text for a later copy. Drag
            // a sentence there and press Copy — that is what the row was for.
      if (m.source) {
        add("t-all", "Select all", () => setShared(`${NAME}.textmenu`, { act: "all", n: Date.now() }));
        add("t-find", "Find…", () => setShared(`${NAME}.textmenu`, { act: "find", n: Date.now() }));
      }
      return rows;
    }
    // The project menu (spec 0064): nothing was clicked, so there is no entry to act on —
    // only the folder on screen. `m.rel` is null here, which is why the new-file rows name
    // the root explicitly instead of going through `dirOf(rel)`.
    if (m.project) {
      add("m-newfile", "New file here", () => openOverlay({ mod: MOD, kind: "dialog", width: 380, height: 200, props: { dialog: { kind: "file", root: m.root, on: m.on, dir: "" } } }));
      add("m-newdir", "New folder here", () => openOverlay({ mod: MOD, kind: "dialog", width: 380, height: 200, props: { dialog: { kind: "folder", root: m.root, on: m.on, dir: "" } } }));
      add("m-paste", "Paste", () => setShared(`${NAME}.paste`, { root: m.root, into: "", n: Date.now() }));
      // The picker lists this machine's files, so a remote project cannot take them.
      if (m.local) add("m-addfiles", "Add files…", () => setShared(`${NAME}.addfiles`, { root: m.root, into: "", n: Date.now() }));
      return rows;
    }
    add("m-newfile", "New file here", () => openOverlay({ mod: MOD, kind: "dialog", width: 380, height: 200, props: { dialog: { kind: "file", root: m.root, on: m.on, dir: m.dir ? m.rel : dirOf(m.rel) } } }));
    add("m-newdir", "New folder here", () => openOverlay({ mod: MOD, kind: "dialog", width: 380, height: 200, props: { dialog: { kind: "folder", root: m.root, on: m.on, dir: m.dir ? m.rel : dirOf(m.rel) } } }));
    if (!m.dir) add("m-preview", "Preview", () => setShared(`${NAME}.preview`, { root: m.root, rel: m.rel, n: Date.now() }));
    // No launcher rows (spec 0067). "Open in default app" is the row people reach for, and it
    // needs no probe, no cache and no config. The `externalApps` mechanism is gone with them.
    if (!m.dir && m.local) add("m-open", "Open in default app", () => openExternal(m.abs).catch((e) => notify({ title: "Could not open the file", body: String(e?.message ?? e), level: "error" })));
    if (m.local) add("m-reveal", window()?.platform === "macos" ? "Reveal in Finder" : "Show in folder", () => revealExternal(m.abs).catch(() => {}));
    add("m-rel", "Copy relative path", (cx) => copy(cx, m.rel));
    add("m-abs", "Copy absolute path", (cx) => copy(cx, m.abs));
    // Cut and copy act on the whole selection, like Delete does, and write the system file
    // clipboard (see `writeFileClipboard`). A remote folder gets no file list — the paths
    // would not exist on this machine — so the panel refuses it with a notice instead of
    // writing something Explorer cannot use.
    const targets = m.items ?? [{ rel: m.rel, dir: m.dir, link: m.link }];
    const clipLabel = (verb) => (targets.length > 1 ? `${verb} ${targets.length} items` : verb);
    add("m-cut", clipLabel("Cut"),
      () => setShared(`${NAME}.clip`, { root: m.root, rels: targets.map((it) => it.rel), dirs: targets.map((it) => Boolean(it.dir)), cut: true, n: Date.now() }));
    add("m-copy", clipLabel("Copy"),
      () => setShared(`${NAME}.clip`, { root: m.root, rels: targets.map((it) => it.rel), dirs: targets.map((it) => Boolean(it.dir)), cut: false, n: Date.now() }));
    // Rename needs exactly one thing: "rename these three" has no single new name to ask for.
    if (targets.length === 1) {
      add("m-rename", "Rename…", () => setShared(`${NAME}.rename`, { root: m.root, rel: m.rel, dir: Boolean(m.dir), n: Date.now() }));
      // One step instead of Copy → Paste, and the copy lands *beside* the original (spec 0062).
      // Local only: `copyPaths` runs a process on this machine. The Changes view never gets
      // here — `openGitMenu` builds its own rows.
      if (m.local) add("m-duplicate", "Duplicate", () => setShared(`${NAME}.duplicate`, { root: m.root, rel: m.rel, dir: Boolean(m.dir), n: Date.now() }));
      // Open Diff (spec 0063): the file's working-tree diff, in the view that already draws
      // diffs. Offered only for a file that has a change and only on this machine — the diff
      // is a `git` process here, and the row is conditional so it never fails after a click.
      if (!m.dir && m.local && this.hasChange(m.rel)) {
        add("m-diff", "Open Diff", () => setShared(`${NAME}.diff`, { root: m.root, rel: m.rel, n: Date.now() }));
      }
    }
    add("m-paste", "Paste", () => setShared(`${NAME}.paste`, { root: m.root, into: m.dir ? m.rel : dirOf(m.rel), n: Date.now() }));
    // Next to Paste because it is the same act with a different source: Paste reads the
    // clipboard, this reads a dialog (spec 0055 item 2). Local only — the picker lists this
    // machine's files, and the row says so rather than failing after the dialog closes.
    if (m.local) add("m-addfiles", "Add files…", () => setShared(`${NAME}.addfiles`, { root: m.root, into: m.dir ? m.rel : dirOf(m.rel), n: Date.now() }));
    add("m-send", "Send to agent", (cx) => sendToAgent(cx, m.abs));
    add("m-delete", m.many ? `Delete ${m.many} items…` : "Delete…", () => openOverlay({ mod: MOD, kind: "dialog", width: m.many ? 420 : 400, height: m.many ? 260 : 200, props: { confirm: { root: m.root, on: m.on, items: m.items } } }));
    return rows;
  }

  // The Files menu gets the keyboard the tab menu already has (spec 0055 item 4). A popup is
  // its own mount, so the handle and the highlighted row live here, not on the panel.
  initMenu(cx) {
    this.menuHandle = cx.focus_handle();
    this.menuHandle.focus();
    this.menuAt = 0;
  }

  // A popup copy of this mod, one row per tab action (spec 0042). It knows nothing about the
  // panel's documents — only which tab was right-clicked and which actions would do
  // something — so its answer goes out through `shared(NAME.tabmenu)`.
  initTabMenu(cx) {    this.tabMenuHandle = cx.focus_handle();
    this.tabMenuHandle.focus();
    this.tabMenuAt = 0;
  }

  renderTabMenu(cx) {
    const t = theme(), R = frameLook().radius, m = this.tabmenu;
    const enabled = new Set(m.enabled ?? []);
    const close = () => closeOverlay(props().overlay);
    const choose = (id) => {
      // A row that would close nothing is dim and does nothing, the same rule the Files
      // menu's multi-target items follow.
      if (id !== "toggle-pin" && !enabled.has(id)) return;
      close();
      setShared(`${NAME}.tabmenu`, { root: m.root, on: m.on, tab: m.tab, action: id, n: Date.now() });
    };
    const rows = TAB_ACTIONS.map(([id, label], i) => ({ id, label: id === "toggle-pin" ? (m.pinned ? "Unpin" : "Pin") : label, i }));
    return v_flex().id("ft-tab-menu").size_full().p(5).gap(0).bg(t.popover ?? t.surface).text_color(t.foreground)
      .track_focus(this.tabMenuHandle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { close(); cx.stop_propagation(); return; }
        if (e.key === "enter") { choose(rows[this.tabMenuAt]?.id); cx.stop_propagation(); return; }
        if (e.key === "up" || e.key === "down") {
          const by = e.key === "up" ? -1 : 1;
          let at = this.tabMenuAt;
          // Skip a dim row rather than landing on one that does nothing.
          for (let n = 0; n < rows.length; n++) {
            at = (at + by + rows.length) % rows.length;
            if (rows[at].id === "toggle-pin" || enabled.has(rows[at].id)) break;
          }
          this.tabMenuAt = at;
          cx.notify();
          cx.stop_propagation();
        }
      })
      .children(rows.map((r) => {
        const on = r.id === "toggle-pin" || enabled.has(r.id);
        return div().id(`ft-tabmenu-${r.id}`).h(28).px(10).flex().items_center().rounded(R).text_size(12.5)
          .text_color(on ? t.foreground : t.dim)
          .when(on, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)))
          .on_click((_e, _cx) => choose(r.id)).child(r.label);
      }));
  }

  render(cx) {
    if (this.menu) return this.renderMenu(cx);
    if (this.tabmenu) return this.renderTabMenu(cx);
    if (this.dialog) return this.renderDialog(cx);
    if (this.confirm) return this.renderConfirm(cx);
    if (this.ask) return this.renderAsk(cx);
    // The documents and the active one outlive this mount (spec 0035). Written on every
    // render because `active` changes from a dozen places and a re-mount can arrive at any
    // point between them; two assignments per frame is cheaper than a stale tab.
    globalThis.__filetreeDocs = this.docs;
    globalThis.__filetreeActive = this.active;
    // A text menu row was pressed (spec 0072). Read here, not only in `tick`: `tick` runs
    // once a second, and the answer was measured arriving anywhere in a 0–1000ms window
    // (108, 513 and 967ms seen). `setShared` re-renders every mod, so this frame is the
    // wake-up that already happens — the answer was simply not looked for.
    //
    // The action still cannot run **in** this frame: `set_selected_range`, `focus()` and
    // `cx.notify()` are all refused while the view is being drawn (spec 0060, and the first
    // attempt at this fix failed with "This view could not be re-rendered"). `timer.after(0)`
    // is the one-frame deferral: measured, the range was set and the editor focused 10ms
    // after the press.
    {
      const txt = shared(`${NAME}.textmenu`);
      if (txt && txt.n !== this.seenTextMenu) {
        this.seenTextMenu = txt.n;
        cx.timer.after(0, (acx) => this.textMenuAct(txt, acx));
      }
    }
    this.sync(cx);
    const req = shared(`${NAME}.preview`);
    if (req && req.n !== this.seenPreview) { this.seenPreview = req.n; if (req.root === this.root) this.show(req.rel, cx, true); }
    // Another mod (session-bar's changed chip) asks for a view.
    const want = shared(`${NAME}.view`);
    if (want && want.n !== this.seenView) {
      this.seenView = want.n;
      if (VIEWS.some(([v]) => v === want.view) && want.view !== this.view) { this.view = want.view; this.hits = null; this.closePreview(); this.savePrefs(); }
    }
    // A dialog copy made something: read the key here, reveal it on the next frame (issue #4).
    this.readCreated(cx);
    // An answer from the ask dialog (spec 0027): the close guard, or a draft conflict.
    // It arrives as data because the dialog is a second copy of this mod.
    const ans = shared(`${NAME}.answer`);
    if (ans && ans.n !== this.seenAnswer) {
      this.seenAnswer = ans.n;
      // Deferred to a task (spec 0060). `takeAnswer` notifies and releases editors, and both
      // are refused while `render` is drawing — Discard and Cancel showed "This view could not
      // be re-rendered" while Save did not, because Save already answered through a spawn.
      // `cx.spawn` inside a frame is what 0049's `beginClose` relies on.
      if (ans.root === this.root) cx.spawn(async (acx) => { this.takeAnswer(ans, acx); });
    }
        // A confirm copy deleted something: drop the path (and a folder's subtree) from the tree
        // at once, then re-read so git counts and the summary follow.
        //
        // The undo slot arrives the same way (spec 0066): the dialog is a second copy, so its
        // `setUndo` wrote *that* copy's `globalThis`. One message carries the paths to drop and,
        // once, the record to install.
    const gone = shared(`${NAME}.deleted`);
    if (gone && gone.n !== this.seenDeleted) {
      this.seenDeleted = gone.n;
      if (gone.root === this.root) this.tookDeleted(gone, cx);
    }
    // A discard changed the working tree: the Changes view's own read has to follow.
    const dropped = shared(`${NAME}.discarded`);
    if (dropped && dropped.n !== this.seenDiscarded) {
      this.seenDiscarded = dropped.n;
      // The undo record rides out with the message (spec 0066, spec 0074): this copy is the
      // confirm dialog, and `setUndo` there writes *its* `globalThis`, not the panel's.
      if (dropped.undo) this.setUndo(dropped.undo);
      if (dropped.root === this.root && this.view === "changes") this.readChanges(cx);
    }
    // Cut / Copy from the Files menu. The popup is a second copy of this mod, so the paths
    // arrive as data; this is where the system clipboard is actually written.
    const clip = shared(`${NAME}.clip`);
    if (clip && clip.n !== this.seenClip) {
      this.seenClip = clip.n;
      if (clip.root === this.root) this.putClipboard(clip, cx);
    }
    // Rename: one path, and the dialog is this copy's own overlay.
    const ren = shared(`${NAME}.rename`);
    if (ren && ren.n !== this.seenRename) {
      this.seenRename = ren.n;
      if (ren.root === this.root) this.startRename(ren.rel, cx);
    }
    // Paste: the target folder is all the popup knows; what is on the clipboard is read
    // here, at paste time, because the clipboard belongs to the whole desktop.
    const paste = shared(`${NAME}.paste`);
    if (paste && paste.n !== this.seenPaste) {
      this.seenPaste = paste.n;
      if (paste.root === this.root) this.paste(paste.into, cx);
    }
    // Duplicate (spec 0062): the popup names the entry, the panel makes the copy.
    const dup = shared(`${NAME}.duplicate`);
    if (dup && dup.n !== this.seenDuplicate) {
      this.seenDuplicate = dup.n;
      if (dup.root === this.root) this.duplicate(dup.rel, dup.dir, cx);
    }
    // Open Diff (spec 0063): switch to the Changes view with that file already selected.
    const diffAsk = shared(`${NAME}.diff`);
    if (diffAsk && diffAsk.n !== this.seenDiff) {
      this.seenDiff = diffAsk.n;
      if (diffAsk.root === this.root) this.openDiff(diffAsk.rel, cx);
    }
    // `Add files…`: the menu's press arrives as data, and the picker opens on the panel
    // rather than in the popup, which closed to let the system dialog take focus.
    const add = shared(`${NAME}.addfiles`);
    if (add && add.n !== this.seenAdd) {
      this.seenAdd = add.n;
      if (add.root === this.root) this.addFiles(add.into, cx);
    }
        // A rename finished: re-key the path everywhere it is held, so the tree, the marks and an
        // open editor follow it instead of showing a path that no longer exists.
        //
        // The undo slot comes with it (spec 0066): the dialog is a second copy and `setUndo`
        // writes *that* copy's `globalThis`. The record is made where the move happens and
        // installed here, in the copy that owns the key.
    const re = shared(`${NAME}.renamed`);
    if (re && re.n !== this.seenRenamed) {
      this.seenRenamed = re.n;
      if (re.root === this.root) this.tookRenamed(re, cx);
    }
    // The git menu is a second copy of this mod, so its press arrives as data. This is the
    // only place the panel learns which item was chosen.
    const pick = shared(`${NAME}.gitmenu`);
    if (pick && pick.n !== this.seenGitMenu) {
      this.seenGitMenu = pick.n;
      if (this.view === "changes") this.gitMenuAct(pick, cx);
    }
    // A tab menu chose something (spec 0042). It is a second copy of this mod, so the
    // action arrives as data, exactly like the Files menu's.
    const tabPick = shared(`${NAME}.tabmenu`);
    if (tabPick && tabPick.n !== this.seenTabMenu) {
      this.seenTabMenu = tabPick.n;
      if (tabPick.root === this.root && tabPick.on === this.on) this.tabAction(tabPick, cx);
    }
    const t = theme(), look = frameLook(), R = look.radius, now = Date.now();
    // The tree is built even with a file open, so its rows have to exist then too (spec
    // 0031). It used to be `this.file ? [] : this.rows()`, which made the tree empty
    // exactly when the split needs to show it.
    const rows = this.rows();
    if (this.scrollTo !== null && this.scrollTo !== undefined) {
      const at = rows.findIndex((r) => r.rel === this.scrollTo);
      if (at >= 0) { this.scroll.scroll_to_item(at, "center"); this.scrollTo = null; }
      else if (!this.pending.size && !this.loading) this.scrollTo = null;
    }
    const title = this.file ? (this.fileRev ? `${this.file} @ ${this.fileRev.slice(0, 7)}` : this.file) : (this.root ? baseOf(this.root) : "Files");
    const btn = (id, label, tip, on, fn) => this.button(id, label, tip, on, fn, t, R);
    // Same shape as `btn`: the theme and radius are the render's, not the caller's. Passing
    // them from the array instead left `t` and `R` undefined and `rounded(R)` threw
    // "expected a number, got nil".
    const scopeBtn = (id, label, tip, on, fn) => this.scopeBtn(id, label, tip, on, fn, t, R);
    const header = h_flex().h(look.header).flex_none().px(8).gap(4).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12)
      .when(Boolean(this.file), (el) => el.child(btn("ft-back", svg(ICON("chevron-left")).size(12), "Back to the tree (Esc)", false, (cx) => { this.handle.focus(); cx.notify(); })))
      .when(Boolean(this.file), (el) => el.child(image(fileIcon(this.file, false, false, settings().dark !== false)).size(14).flex_none()))
      .child(div().flex_1().min_w(0).truncate().font_medium().text_color(this.file ? t.foreground : t.muted)
        // The project menu from the title too (spec 0064): the title names the project, so a
        // right-click on it is the same question the empty room under the list answers.
        .when(!this.file && Boolean(this.root), (el) => el
          .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openMenu(null, true, false); cx.notify(); }))
        .child(title))
      .when(Boolean(this.file), (el) => el
        .child(btn("ft-newfile", "+", "New file (n) · Shift+n for a folder", false, (cx) => this.newThing("file", cx)))
        .when(this.md !== null, (el) => el.child(btn("ft-source", "Source", "Edit this Markdown as text (e)", false, (cx) => this.edit(cx))))
        .when(Boolean(this.code), (el) => el.child(btn("ft-save", "Save", this.dirty ? hint("Save", "save") : "No changes to save", this.dirty, (cx) => this.save(cx))))
        .when(Boolean(this.code) && this.base === null, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).tooltip(this.fileRev ? "A commit's version cannot be saved over the working file" : this.on ? "This folder is on another machine" : "Too large to edit here").child("read-only")))
        .when(Boolean(this.code), (el) => el.child(btn("ft-edit", "✎", this.editing ? "Leave the editor (Esc)" : "Edit (e)", this.editing, (cx) => (this.editing ? this.code?.blur() : this.edit(cx)))))
        .when(Boolean(this.code), (el) => el.child(btn("ft-reload", "↺", this.fileRev ? "Read this commit's version again (r)" : "Reload from disk (r)", false, (cx) => this.show(this.file, cx, false, false, this.fileRev))))
        .when(!this.on, (el) => el.child(btn("ft-ext", "↗", "Open in default app (o)", false, () => openExternal(join(this.root, this.file)).catch(() => {}))))
        .child(btn("ft-copy", "⧉", "Copy path", false, (cx) => copy(cx, this.file)))
        .child(btn("ft-send", "@", "Send to agent", false, (cx) => sendToAgent(cx, join(this.root, this.file)))
        .child(btn("ft-del", "⌫", "Delete this file (d)", false, () => this.deleteThing([{ rel: this.file, dir: false, link: false }])))))
      .when(!this.file, (el) => el.child(this.viewTabs(t, R)));

        // Tools sit beside the filter box and change with the view.
        //
        // The Changes view's three git buttons count what they would act on, not what is marked:
        // one modification plus one untracked file gives stage 1 and unstage 0, which is the truth
        // about each. Counted from the `rows` this render already built — `changeTargets()` here
        // would rebuild the tree three times per frame.
    const selKeys = this.marks.size ? this.marks : new Set(this.cursor ? [this.cursor] : []);
    const selFiles = this.view === "changes" ? rows.filter((r) => r.section && !r.commitFile && selKeys.has(r.key)) : [];
    const stageN = selFiles.filter((r) => r.section === "changed" || r.section === "conflict").length;
    const unstageN = selFiles.filter((r) => r.section === "staged").length;
    const discardN = selFiles.length;
    const tools = this.view === "tree" ? [
      btn("ft-newfile", "+", "New file (n) · Shift+n for a folder", false, (cx) => this.newThing("file", cx)),
      btn("ft-up", "↑", "Up a folder", false, () => { if (!this.root) return; this.follow = false; this.pinned = this.root.replace(/[\\/][^\\/]+[\\/]?$/, "") || "/"; this.pinnedOn = this.on; }),
      btn("ft-home", "⌂", this.follow ? "Following the focused pane" : "Back to the focused pane's folder", this.follow, () => { this.follow = true; this.pinned = null; }),
      btn("ft-hidden", this.showHidden ? "◉" : "○", this.showHidden ? "Hide dotfiles (.)" : "Show dotfiles (.)", this.showHidden, () => { this.showHidden = !this.showHidden; this.savePrefs(); }),
      btn("ft-size", "Σ", this.showSize ? "Hide sizes" : "Show sizes", Boolean(this.showSize), () => { this.showSize = !this.showSize; this.savePrefs(); }),
      btn("ft-collapse", "⊟", "Collapse all", false, (cx) => this.collapseAll(cx)),
    ] : this.view === "changes" ? [
      // `✓` and `−`, not `+` and `−`: the Files view's first button is `+` for "new file"
      // and this row's was `+` for "stage" — same place, same glyph, opposite meanings. Only
      // `+` collided; Files has no `−`, so unstage keeps it. `↥` was rejected on a screenshot
      // (at 12px it renders as `↑`, the Files view's "up a folder").
      //
      // The count lives in the tooltip and the button lights up when several rows are marked:
      // the question is "one file or nine?", and colour answers it without spending a pixel of
      // the width the file name needs.
      btn("ft-stage", "✓", `Stage ${stageN === 1 ? "the selection" : `${stageN} files`} (s)`, stageN > 1, (cx) => this.gitAct("stage", cx)),
      btn("ft-unstage", "−", `Unstage ${unstageN === 1 ? "the selection" : `${unstageN} files`} (u)`, unstageN > 1, (cx) => this.gitAct("unstage", cx)),
      btn("ft-discard", "↺", `Discard the changes in ${discardN === 1 ? "the selection" : `${discardN} files`} (x)`, discardN > 1, (cx) => this.gitAct("discard", cx)),
      btn("ft-chg-refresh", "⟳", "Re-read the working tree (r)", false, (cx) => this.readChanges(cx)),
            // The history's scope, as text: "All" says what it does, and there is no icon for
            // "every branch".
            //
            // There is no separate "Rmt" button. `--remotes` only adds commits reachable solely from
            // a remote-tracking ref, and it is additive — `git log` lists each commit once however
            // many refs reach it. So it always rides with `All`: a synced repository gets the same
            // rows, an unsynced one the commits the narrower list hid. A button that is a no-op on
            // every synced repository reads as broken.
      scopeBtn("ft-log-all", "All", "All branches, tags and remotes (a)", Boolean(this.logScope.all), (cx) => this.setLogScope({ all: !this.logScope.all }, cx)),
    ] : [
    ];

    // The footer is built here, once, because `render` needs to know whether it exists:
    // the Changes view has none unless rows are marked, and `child(null)` is a render error.
    this.footerBar = this.footer(t);

    const root = v_flex().id(NAME).size_full().min_h(0).overflow_hidden().bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
            // A click no row claims (the summary, the gaps) still puts the keyboard here, so `d` /
            // `n` work without pressing a row first.
            //
            // **Except in the text** (spec 0068): a press there starts a selection drag and the
            // editor has already taken the keyboard for it; taking it back blurs the editor and ends
            // the drag, which is why nothing could be selected or copied. The test is a region, not
            // `this.editing`, because this handler runs before the editor's `focus` event sets it.
      .on_mouse_down("left", (e, cx) => {
        if (this.textRegion(e.local_position)) return;
        this.handle.focus();
        cx.notify();
      })
      // The text's own right-click (spec 0068). The `Editor` and the `TextView` own their
      // pointer events, so a handler on `textRow` never runs; the panel root does, and the
      // same region test says whether the press was on the text. `stop_propagation` keeps
      // the editor's default menu (which has none) out of the way.
      .on_mouse_down("right", (e, cx) => {
        if (!this.textRegion(e.local_position)) return;
        cx.stop_propagation();
        this.openTextMenu();
        cx.notify();
      })
      // The diff's drag lives here, not on the bar: `on_mouse_move` is delivered only while
      // its own element is hovered, so a bar-mounted handler stops the moment the pointer
      // reaches the diff below it. The root hears every move in the panel.
      .on_mouse_move((e, cx) => { this.moveDiffDrag(e, cx); this.moveTreeDrag(e, cx); this.moveTabDrag(e, cx); })
      .on_mouse_up("left", (_e, cx) => { this.endDiffDrag(cx); this.endTreeDrag(cx); this.endTabDrag(cx); this.endRowDrag(cx); })
      // A pointer that leaves the panel mid-drag ends it, so the height does not keep
      // following once the button is released outside.
      .on_hover((hovered, cx) => { if (!hovered) { this.endDiffDrag(cx); this.endTreeDrag(cx); this.endTabDrag(cx); if (this.rowDrag) { this.rowDrag = null; this.rowAim = null; cx.notify(); } } })
      // Layout sizes are window px; `height` is compared against the heights `h()` takes,
      // so it is divided by the zoom. Width stays as reported — spec 0031 divides it by the
      // zoom where it compares it to `SPLIT_MIN`, because a threshold chosen as logical px
      // needs that, and only the comparison needs it.
      .on_size_change((size, cx) => {
        const hh = size.height / (settings().zoom ?? 1);
        if (Math.abs(size.width - this.width) > 4 || Math.abs(hh - this.height) > 4) {
          this.width = size.width; this.height = hh; cx.notify();
        }
      })
      .child(header);

    // One body, two occupants (spec 0031). With no file the tree is the whole body, exactly
    // as before. With one, the tree stays on screen beside it — the split is what makes a
    // second tab reachable at all, because a tab strip nobody can add to is not tabs.
    const tree = () => this.treePane(t, R, rows, tools, now);
    if (!this.file) return root.child(tree());

    const strip = this.tabStrip(t, R);
        // The strip is the file half's own first row, not the panel's (spec 0034): it names the
        // file, so it has to be next to it. On `root` it sat above the tree describing something
        // two rows below, and in the wide layout it spanned the panel while the file was in one
        // column. Built once — `noticeBar` builds elements, and twice would hand the layout two
        // copies.
    const notice = this.noticeBar(t, R);
    // The change line is built once for the same reason `notice` is (spec 0047).
    const changes = this.changeLine(t, R);
    // The change ruler, beside the text (spec 0052). Built once, like the line: `changeRuler`
    // makes elements and calling it twice would hand the layout two strips.
    const ruler = this.changeRuler(t);
    // The Markdown commands, above the text (spec 0054). Built once for the same reason as
    // `notice` and `changes`.
    const mdBar = this.mdBar(t, R);
      // The text and its ruler share a row. The ruler is a sibling of the editor, not a child of
      // the file half: `max_h("100%")` inside a column that also holds the strip, the find bar and
      // the change line would resolve against the wrong height. It is a fixed-height column (see
      // `RULER_H`), because every attempt to make it fill the text area — `h_full`,
      // `absolute().inset_0()`, `flex_grow` cells — collapsed or drew a single bar.
    const textRow = h_flex().flex_1().min_h(0).min_w(0)
      // `text_size` as well as the state's `font_size`: the state decides the text, the
      // element decides the box it is laid out in, and `file-editor` sets both (spec 0041).
      .child(this.code ? Editor.new(this.code).font_family(settings().font_family).text_size(settings().font_size ?? 12).flex_1().min_h(0)
      : this.img ? this.imagePane(this.img, t)
      // `raw_html(false)`: HTML inside a Markdown file shows as tags rather than being
      // rendered. `file-editor` does the same, and a half-rendered tag is harder to reason
      // about than a visible one (spec 0041).
      : this.md !== null ? div().id("ft-md").flex_1().min_h(0).overflow_y_scrollbar().px(14).py(10).child(TextView.markdown("ft-md-text", this.md).raw_html(false).selectable(true)
        // The rendered view reports its own selection, and this is the only way to hear it
        // (spec 0068). `null` arrives both when it is cleared and when it is whitespace alone
        // — the host's rule, and the right one. Kept on the panel, not the document: a
        // selection is about what is on screen, and a restored document must not carry one
        // from a mount that no longer exists.
        .on_selection_change((sel, cx) => {
          // A **non-empty** selection is recorded; a `null` is ignored (spec 0068). The popup
          // takes the keyboard and a `TextView` that loses it reports `null` *before* the
          // press handler runs, so clearing on `null` made `Copy` dim on a selection still
          // visible on screen. The stale risk is handled where it matters: the record is
          // cleared when the document changes, and `Select all` or a new drag overwrites it.
          if (!sel) return;
          this.mdSel = { text: sel.text, range: sel.range ?? null };
          cx.notify();
        }))
      : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…"))
      .when(Boolean(ruler), (el) => el.child(ruler));
    const fileHalf = v_flex().flex_1().min_h(0).min_w(0)
      .when(Boolean(strip), (el) => el.child(strip))
      .when(this.findOpen, (el) => el.child(this.findBar(t, R)))
      // Above the text, below the strip: it is about the file on screen, so it goes next to
      // it, and it pushes the text down rather than covering a line (spec 0043).
      .when(Boolean(notice), (el) => el.child(notice))
      // The Markdown commands sit with the text they edit (spec 0054): the header describes
      // the folder, this describes the file.
      .when(Boolean(mdBar), (el) => el.child(mdBar))
      .child(textRow)
      // Under the text, where a status bar goes (spec 0047). Last, so it is the row that
      // gives way when the panel is short.
      .when(Boolean(changes), (el) => el.child(changes));

        // Wide enough for two columns, so the tree goes left. Narrow — the shipped 320px panel —
        // and two columns would be 160px each, showing neither a name nor a line of code.
        //
        // The threshold is in **layout** px: `this.width` is scaled by the zoom, so on a 144 DPI
        // screen at zoom 1.54 a 560px panel is 363 logical px and its columns 181px each — the
        // very thing the number exists to prevent. The diff's split compares window px to the same
        // constant and has the same latent error; it is left alone rather than quietly changed.
    const wide = this.width / (settings().zoom ?? 1) >= SPLIT_MIN;
    const bar = h_flex().id("ft-split").h(SPLIT_BAR).flex_none().w_full().items_center().justify_center()
      .bg(t.chrome).border_y(1).border_color(t.border).cursor_row_resize()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        // Recorded from the height on screen: recomputing it from a share makes the bar jump
        // the moment the pointer moves, which is the trap the diff's grip already hit.
        this.treeDrag = { y: e.position.y, from: this.treePx() };
      })
      .child(div().w(28).h(2).rounded(1).bg(t.border));

    return root
      .child(div().id("ft-body").flex_1().min_h(0).min_w(0).flex().when(wide, (el) => el.flex_row()).when(!wide, (el) => el.flex_col())
        .when(wide, (el) => el
          .child(div().flex_1().min_w(0).min_h(0).flex().flex_col().child(tree()))
          .child(div().flex_none().w(1).self_stretch().bg(t.border))
          .child(fileHalf))
        .when(!wide, (el) => el
          // The strip is inside `fileHalf` now, so it no longer takes from the tree's share:
          // the `+ 26` this used to subtract for a strip above the split is gone rather than
          // left as a zero (spec 0034).
          .child(div().flex_none().w_full().h(this.treePx(look.header + SPLIT_BAR)).min_h(HALF_MIN).flex().flex_col().child(tree()))
          .child(bar)
          .child(fileHalf)));
  }

  // The Files / Changes switch. One copy of it, used by the header when no file is open and
  // by the tree half when one is (spec 0031). `this.width >= 300` keeps the labels off a
  // narrow panel where the icons alone have to do.
  viewTabs(t, R) {
    return h_flex().flex_none().gap(2).items_center().children(VIEWS.map(([id, label, icon], i) => {
      const on = this.view === id;
      return h_flex().id(`ft-tab-${id}`).h(22).px(7).gap(5).flex_none().items_center().rounded(R).cursor_pointer().text_size(11.5)
        .text_color(on ? t.foreground : t.dim).when(on, (el) => el.bg(t.selected)).when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .tooltip(`${label} (${i + 1})`).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click((_e, cx) => this.setView(id, cx))
        .child(svg(ICON(icon)).size(12).flex_none())
        .when(on || this.width >= 300, (el) => el.child(label));
    }));
  }

  // The tree half: the list, the filter box, and the Changes view's summary, diff and
  // commit bar. Split out of `render()` by spec 0031, which needs it drawn while a file is
  // open; with no file it is the whole body, exactly as before.
  treePane(t, R, rows, tools, now) {
    const q = this.query.trim();
    const chg = this.view === "changes";
    // Browsing history or one commit replaces the list; say so and offer the way back.
    // The breadcrumb is only for a commit now: the log is a fold in this view, so it no
    // longer needs a way back.
    const crumb = !chg ? null : this.chg.commit ? `commit ${this.chg.commit.sha.slice(0, 7)}` : null;
    // Two different messages that used to share one slot (spec 0075). `note` is the
    // placeholder for an empty list ("Clean", "No matches"); `err` is what git said when a
    // read or a write failed. They shared `chg.error ?? (…)`, and the shared expression was
    // gated on `rows.length ? null`, so **any change at all hid every error** — which is
    // exactly when someone presses stage or commit. The error now has its own bar, drawn
    // above the list whether or not there are rows.
    //
    // The log read reports into `logError` (spec 0085), so a successful read can clear its own
    // failure without touching a write's — 0078's rule, applied to the right field.
    const err = chg ? this.chg.error ?? this.chg.logError : this.error;
    const errTone = tones(t).red;
    const note = (!this.root ? "No folder"
      : chg ? (rows.length ? null : q ? "No matches" : (this.loading ? "Reading the working tree…" : "Clean · nothing to commit"))
      : this.searching && !rows.length ? "Searching…" : this.hits ? (rows.length ? null : "No matches") : this.loading && !rows.length ? "Loading files…" : !rows.length ? "Empty folder" : null);
    return v_flex().flex_1().min_h(0).w_full()
            // With a file open the header describes the file, so the view switch has to live here or
            // it is unreachable: `Esc` no longer closes the file (spec 0031). Drawn only when a file
            // is open, because otherwise the header already shows it and two copies of one control
            // is how they drift apart.
      .when(Boolean(this.file), (el) => el.child(h_flex().flex_none().px(6).pt(5).pb(1).child(this.viewTabs(t, R))))
      // The branch row is the Changes view's context: which branch, how far from its
      // upstream, and what the working tree totals. The tree already colours its rows
      // and its job is opening files, so there it was only eating 60px.
      .when(chg, (el) => el.child(this.summary(t, R)))
      // One box: the field and its tools share a background and a border, so the row is
      // one object. The tools used to sit beside the box and took the width the field
      // needed — on a 372px panel that made the typed-into control the narrowest thing on
      // the row. `Input` is the `flex_1`, so what gives way is the text area.
      .child(h_flex().flex_none().mx(6).mt(6).mb(4).items_center()
        .child(h_flex().flex_1().min_w(0).h(26).pl(8).pr(4).gap(4).items_center().rounded(R).bg(t.canvas ?? t.background).border_1().border_color(this.typing ? t.accent : t.input ?? t.border).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(svg(ICON("search")).size(12).flex_none().text_color(t.dim))
          .child(Input.new(this.input).flex_1().h_full().text_size(12).text_color(t.foreground))
          .when(Boolean(this.query), (el) => el.child(div().id("ft-clear").flex_none().text_size(12).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.clearSearch(cx)).child("×")))
          // The divider says where the text stops and the actions start.
          .when(tools.length > 0, (el) => el.child(div().flex_none().w(1).h(14).bg(t.border)))
          .children(tools)))
      .when(Boolean(crumb), (el) => el.child(h_flex().flex_none().mx(6).mb(2).h(20).px(8).gap(6).items_center().rounded(R).bg(alpha(t.accent, 0.12)).text_size(11)
        // Only the open commit closes. The log stays: it is a fold of this view (ADR 0009),
        // so dropping it left the history empty until the 10-second refresh re-read it.
        .child(div().flex_none().cursor_pointer().text_color(t.accent).hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => { this.chg = { ...this.chg, commit: null }; cx.notify(); }).child("← working tree"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(crumb))
        .child(div().flex_none().text_color(t.dim).child("Esc"))))
      .when(Boolean(this.chg.commit?.meta), (el) => el.child(this.commitMeta(t) ?? div().h(0).flex_none()))
            // The error bar (spec 0075). Its own row, above the list, so a change on screen
            // cannot hide it — the old single `note` was gated on `rows.length ? null` and
            // therefore never appeared in the one view where a write can fail.
      .when(Boolean(err), (el) => el.child(h_flex().flex_none().mx(6).mb(4).px(8).py(4).gap(6).items_center().rounded(R)
        .bg(alpha(errTone, 0.14)).border_1().border_color(alpha(errTone, 0.45))
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.foreground).child(String(err)))))
      .child(div().flex_1().min_h(0).relative().px(4)
                // The room under the last row (spec 0064). `v_virtual_list` is `size_full`, so the
                // empty space belongs to the list and a right-click there bubbles to this wrapper;
                // `rowAt` says whether it really was empty, leaving a press on a row to the row's own
                // handler. Not in the Changes view, where the empty room means nothing.
        .when(!chg, (el) => el.on_mouse_down("right", (e, cx) => {
          const at = rowAt(e.local_position?.y ?? 0, this.scroll.offset().y, settings().zoom ?? 1, this.rows().length);
          if (at !== null) return;
          cx.stop_propagation();
          this.openMenu(null, true, false);
          cx.notify();
        }))
                // `on_item_click` reports only (key, cx) and `on_mouse_down` is not wired on a virtual
                // list, so the modifiers are taken on the wrapper — a press always precedes the click.
                // The click *consumes* them: without the reset, one Ctrl+click turned every later
                // plain click into one, so the selection accumulated when the gesture said replace.
        .on_mouse_down("left", (e, cx) => { this.pressMods = e.modifiers ?? {}; this.pressRow(e, this.rows()); })
        // The other half of the row drag (spec 0061). On the wrapper and not on a row, because
        // `v_virtual_list`'s renderer refuses handlers — the row under the pointer is
        // arithmetic from `ROW` and the scroll offset, and that is `rowAt`.
        .on_mouse_move((e, cx) => this.moveRowDrag(e, this.rows(), cx))
        // Files dropped from Explorer land in the folder shown, through the same copier
        // `Add Files…` uses (spec 0058 item 1). On the container and not on a row: a row
        // would promise a move it cannot perform, and a drop is a release the row's click
        // would also see. Only in the Files view — a commit's `rel` is a sha.
        .when(!chg, (el) => el.on_drop((e, cx) => { if (this.root) this.bringIn(e.paths, "", cx); }))
        .child(v_virtual_list("ft-rows", rows.length, ROW, (i) => keyOf(rows[i]) || String(i), (range) => {
          const shown = rows.slice(range.start, range.end);
          this.visible = shown.filter((r) => r.e?.dir).map((r) => r.rel);
          // Scrolling to the end reads the next page, the way Git Graph does. `loadMoreLog`
          // guards on the limit so a frame that keeps landing here asks once.
          if (this.view === "changes" && !this.folded.history && range.end >= rows.length && this.chg.hasMore) {
            cx.spawn(async (cx) => this.loadMoreLog(cx));
          }
          return shown.map((r) => this.row(r, t, R, now));
        }).track_scroll(this.scroll).size_full()
          .on_item_click((key, cx) => { const mods = this.pressMods; this.pressMods = {}; this.press(key, cx, mods); })
          .on_item_secondary_click((key, _e, cx) => {
            const r = this.rows().find((x) => keyOf(x) === key);
            if (!r || r.header) return;
            this.cursor = key;
                        // Two views, two menus: in Changes a commit row's `rel` is a sha, and "New file
                        // here" on it would be nonsense.
                        //
                        // Opens on the same frame as the click (spec 0067). It used to wait for the
                        // launcher probes, so the first right-click after a reload sat on a process.
            if (this.view === "changes") this.openGitMenu(r);
            else this.openMenu(r.rel, r.e.dir, r.e.link);
            cx.notify();
          }))
        .child(Scrollbar.vertical("ft-rows").viewport_from_layout().absolute().inset_0())
        .when(Boolean(note), (el) => el.child(div().absolute().top(4).left(0).right(0).px(10).text_size(12).text_color(t.dim).child(note))))
      .when(chg, (el) => el.child(this.diffArea(t, R, chg)))
      .when(chg, (el) => el.child(this.commitBar(t, R) ?? div().h(0).flex_none()))
      .when(this.limited, (el) => el.child(div().px(10).py(3).text_size(11).text_color(t.dim).child(`Folders show their first ${PER_FOLDER} entries`)))
      .when(Boolean(this.hits?.length >= FIND_LIMIT), (el) => el.child(div().px(10).py(3).text_size(11).text_color(t.dim).child(`First ${FIND_LIMIT} matches · Enter jumps to the selected one`)))
      // Computed once: `footer()` returns null when the Changes view has nothing marked,
      // and `child(null)` is a render error — the guard has to test the result, not the
      // inputs that used to imply it.
      .when(Boolean(this.footerBar), (el) => el.child(this.footerBar));
  }

    // The tree half's height, in layout px (spec 0031). 0 is "nobody has dragged it" — the
    // automatic share; once dragged it is fixed, which stops the halves moving under the
    // pointer. Both limits are enforced here rather than at the drag site, so a panel resized
    // smaller than the dragged height still leaves the file its half.
    //
    // `used` is the chrome above the split, passed in rather than measured: `on_size_change` on
    // the split's own box never fired (probed: `bodyH` stayed 0 for thirty ticks), so the height
    // comes from what `render` already knows.
  treePx(used = 0) {
    const room = Math.max(2 * HALF_MIN, Math.round((this.height || 700) - used));
    this.bodyH = room;
    return this.treePxAt(used);
  }

  // Dragging the bar. Same shape as `moveDiffDrag`: the delta is divided by the zoom because
  // `e.position` is window px while `h()` takes layout px, and a release outside the window
  // is caught by `pressed_button` going away rather than by an `on_mouse_up` that never comes.
  moveTreeDrag(e, cx) {
    const d = this.treeDrag;
    if (!d) return;
    if (e.pressed_button === undefined) { this.treeDrag = null; cx.notify(); return; }
    const room = Math.max(2 * HALF_MIN, this.bodyH || 600);    const next = Math.round(Math.max(HALF_MIN, Math.min(room - HALF_MIN, d.from + (e.position.y - d.y) / (settings().zoom ?? 1))));
    if (next !== this.treeH) { this.treeH = next; cx.notify(); }
  }

  endTreeDrag(cx) {
    if (!this.treeDrag) return;
    this.treeDrag = null; cx.notify();
  }

  // ── dragging a row onto a folder (spec 0061) ─────────────────────────────────────────
  // A press records where it landed and what it landed on. Nothing repaints: a click that
  // opens a file has to look like a click, and most presses are clicks.
  pressRow(e, rows) {
    // Not in the Changes view: its rows are git statuses and a commit's `rel` is a sha.
    if (this.view !== "tree") return;
    const at = rowAt(e.local_position?.y ?? 0, this.scroll.offset().y, settings().zoom ?? 1, rows.length);
    if (at === null) { this.rowDrag = null; return; }
    const r = rows[at];
    if (!r || r.header || r.fold || r.commit || r.section || r.commitFile || r.more || r.folder) { this.rowDrag = null; return; }
    this.rowDrag = { key: keyOf(r), rel: r.rel, dir: Boolean(r.e?.dir), x: e.position.x, y: e.position.y };
    this.rowAim = null;
  }

  // The first move past `DRAG_FROM` turns it into a drag. Until then this does nothing at
  // all, which is what keeps a shaky hand a click.
  moveRowDrag(e, rows, cx) {
    const d = this.rowDrag;
    if (!d) return;
    if (e.pressed_button === undefined) { this.rowDrag = null; if (this.rowAim !== null) { this.rowAim = null; cx.notify(); } return; }
    if (!this.rowAim && Math.hypot(e.position.x - d.x, e.position.y - d.y) < DRAG_FROM) return;
    const at = rowAt(e.local_position?.y ?? 0, this.scroll.offset().y, settings().zoom ?? 1, rows.length);
    const aim = dropTarget(rows, at, d.rel);
    // An aim inside the dragged folder is not an error, it is simply not a place: dragging
    // over your own subtree leaves nothing lit.
    if (aim !== this.rowAim) { this.rowAim = aim; cx.notify(); }
  }

  // The release. `cx` is the panel's, and the move runs in a task because `movePaths` is a
  // process. A release with no aim does nothing, so the click underneath still opens the row.
  endRowDrag(cx) {
    const d = this.rowDrag, into = this.rowAim;
    this.rowDrag = null; this.rowAim = null;
    if (!d || into === null) { if (d) cx.notify(); return; }
    cx.notify();
    if (this.on) {
      notify({ title: "Not available on another machine", body: "Moving a file runs on this computer", level: "warning", timeout: 3500 });
      return;
    }
    const root = this.root, from = d.rel, ctx = this.ctx;
    const name = baseOf(from);
    const to = into ? `${into}/${name}` : name;
    if (to === from) return;
    cx.spawn(async (cx) => {
      // A move is not a copy: overwriting is the one outcome nobody expects from a drag, and
      // `freeName` would silently make `a (2).txt` — a new file nobody asked for.
      const there = await readTextFile(join(root, to), { on: null }).catch(() => null);
      if (there !== null) {
        notify({ title: "Already there", body: `${to} exists · nothing was moved`, level: "warning", timeout: 4000 });
        return;
      }
      const failed = await movePaths([{ abs: join(root, from), dest: join(root, to) }], null);
      const error = failed.get(join(root, from));
      if (error !== undefined) {
        notify({ title: "Could not move", body: `${name}: ${error}`, level: "error", timeout: 4000 });
        return;
      }
      if (!this.current(ctx)) return;
      this.rekey(from, to, cx);
      // A rename's undo shape, because a drag-move *is* a rename with a destination chosen by
      // the pointer (spec 0055 item 3).
      this.setUndo({ kind: "move", root, on: null, at: Date.now(), items: [{ rel: to, now: join(root, to), was: join(root, from) }] });
      this.cursor = to;
      this.scrollTo = to;
      this.entries.delete(dirOf(from));
      this.entries.delete(into);
      this.refresh(cx);
    });
  }

    // Dragging a tab to a new slot (spec 0048). There is no `transform` on an element, so the
    // tab cannot follow the pointer; what moves is the **order**, redrawn as the pointer crosses
    // a neighbour's midpoint — so the screen is always the real order and releasing has nothing
    // left to do.
    //
    // The pointer's place in the strip is derived, never measured: the press gives the tab's
    // slot and how far into it the pointer went. That cancels the strip's own scroll offset, so
    // a drag in a scrolled strip behaves like one at the start.
  moveTabDrag(e, cx) {
    const d = this.tabDrag;
    if (!d) return;
    // A release outside the window never sends `on_mouse_up`, so the button going away ends
    // the drag. Same guard as the tree, pane and diff drags.
    if (e.pressed_button === undefined) { this.tabDrag = null; cx.notify(); return; }
    const z = settings().zoom ?? 1;
    const from = this.docs.findIndex((x) => x.id === d.id);
    if (from < 0) { this.tabDrag = null; return; }
    const widths = this.docs.map((x) => this.tabW.get(x.id) ?? 0);
    // The dragged tab's left edge, from the widths before it — which is why no element
    // position is needed.
    let left = 0;
    for (let i = 0; i < from; i++) left += widths[i] + TAB_GAP;
    const at = left + d.grab + (e.position.x - d.x) / z;
    // Pinned tabs are the first `pinnedCount` slots and a drag never pins, so a tab stays in
    // its own group (spec 0048). An unpinned tab cannot pass them; a pinned one cannot leave.
    const pinnedCount = this.docs.filter((x) => x.pinned).length;
    const lo = this.docs[from].pinned ? 0 : pinnedCount;
    const hi = this.docs[from].pinned ? Math.max(0, pinnedCount - 1) : this.docs.length - 1;
    const to = tabSlot(widths, from, at, TAB_GAP, lo, hi);
    if (to === from) return;
    // In place, for the reason spec 0035 gives: `globalThis.__filetreeDocs` holds this array.
    const [moved] = this.docs.splice(from, 1);
    this.docs.splice(to, 0, moved);
    // `pinOrder` sorts by `seq`, so a drag that left `seq` alone would be undone by the next
    // pin toggle. After a drag, `seq` is the strip order — which is what a pin should keep.
    this.docs.forEach((x, i) => { x.seq = i; });
    this.tabDragged = true;
    cx.notify();
  }

  endTabDrag(cx) {
    if (!this.tabDrag) return;
    this.tabDrag = null; cx.notify();
  }

    // The diff, with a height the person can drag. `this.diffH` 0 means "automatic": the panel
    // keeps its `flex_1` and shares what the list leaves. Once dragged it is fixed, so the list
    // stops growing under the pointer; a double-click on the header clears it.
  // How tall the diff may be: the panel less the chrome and three list rows, so dragging
  // it tall in a small window leaves a few rows rather than none.
  clampDiffH(h) {
    const room = Math.max(120, (this.height || 800) - CHROME_H - 3 * ROW);
    return Math.round(Math.max(80, Math.min(room, h)));
  }

  // The diff's automatic height: the room the list leaves, with `DIFF_DEFAULT` as its
  // floor. A short history hands the diff everything the list does not use, so three
  // commits do not sit above 400px of empty space; a long one keeps the diff at the floor.
  diffAutoHeight() {
    return this.clampDiffH(Math.max(DIFF_DEFAULT, (this.height || 800) - CHROME_H - this.rows().length * ROW));
  }

  diffArea(t, R, chg) {
    const panel = this.diffPanel(t, R);
    if (!panel) return div().h(0).flex_none();
    const dragged = this.diffH > 0;
    const height = dragged ? this.clampDiffH(this.diffH) : this.diffAutoHeight();
    // The bar is the grip. A press starts a drag from the height on screen, recorded by
    // the layout below rather than recomputed: a recomputed start makes the diff jump the
    // moment the pointer moves.
    const grip = h_flex().id("ft-diff-grip").h(22).flex_none().px(10).gap(6).items_center().text_size(11)
      .bg(t.raised).border_t(1).border_color(t.border).text_color(t.muted).cursor_row_resize()
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        if (e.click_count >= 2) { this.diffH = 0; this.diffDrag = null; cx.notify(); return; }
        this.diffDrag = { y: e.position.y, from: this.diffActual || height };
      })
      .child(svg(ICON("chevron-down")).size(11).flex_none().text_color(t.dim))
      .child(div().flex_none().font_medium().child("Diff"))
      .child(div().flex_1())
      .child(div().flex_none().text_size(10).text_color(t.dim).child(dragged ? `${height}px · double-click to reset` : "drag the bar to resize"));
    // A fixed height either way: the automatic one is what the list leaves, so the list
    // above stays a `flex_1` and simply takes the remainder.
    return v_flex().id("ft-diff-area").flex_none().h(height)
      // What the diff really is, for the next press to start from. Set without notifying:
      // this runs after layout, and a notify here would re-layout for nothing. A stable id
      // is required for `on_size_change` to fire at all.
      .on_size_change((size) => { this.diffActual = size.height / (settings().zoom ?? 1); })
      .child(grip).child(panel);
  }

  // A drag keeps following the pointer once it leaves the bar, so these two live on the
  // panel's root rather than on the bar: `on_mouse_move` is delivered only while its own
  // element is hovered, and the pointer is over the diff the moment the drag begins.
  moveDiffDrag(e, cx) {
    const d = this.diffDrag;
    if (!d) return;
    // A release outside the window never reaches `on_mouse_up`, so the move itself ends
    // the drag once no button is held. Otherwise the height keeps following the pointer
    // long after the press.
    if (e.pressed_button === undefined) { this.diffDrag = null; cx.notify(); return; }
    // Dragging up grows the diff: the bar sits on its top edge. `e.position` is window px
    // while `h()` takes layout px, so the delta is divided by the zoom.
    const next = this.clampDiffH(d.from - (e.position.y - d.y) / (settings().zoom ?? 1));
    if (next !== this.diffH) { this.diffH = next; cx.notify(); }
  }

  endDiffDrag(cx) {
    if (!this.diffDrag) return;
    this.diffDrag = null; cx.notify();
  }

  // The commit box: one line, Enter commits. Shift+Enter would need a textarea; a commit
  // subject is one line, and a body belongs in `git commit -v` or the terminal.
  commitBar(t, R) {
    // No commit box while a commit is open: that is read-only. The log alone no longer
    // hides it — the history is always loaded now, so `chg.log` is not a mode and
    // hiding on it would hide the box from every visit to this view.
    if (this.chg.commit) return null;
    const d = this.chg, b = this.git.branch;
    // Counted from the rows **this frame already built** (spec 0079): no extra `git status`.
    // Distinct paths, because an `MM` file has a row in each section and would otherwise count
    // as two. The index side wins when it has anything, which is the rule `git commit` follows.
    let staged = 0, worktree = 0;
    const seen = new Set(), seenW = new Set();
    for (const r of this.rows()) {
      if (!r.section || r.commitFile) continue;
      if (r.section === "staged") { if (!seen.has(r.rel)) { seen.add(r.rel); staged++; } }
      else if (!seenW.has(r.rel)) { seenW.add(r.rel); worktree++; }
    }
    const offer = pushOffer({ busy: d.busy, msg: d.msg, ahead: b?.ahead, upstream: b?.upstream });
    const label = offer ? `Push ↑${b.ahead}` : commitLabel({ staged, worktree, busy: d.busy });
    // A push offer needs no message; a commit needs one. The same box serves both, so the
    // button's enabled state depends on which of the two it is offering.
    const ok = offer ? !d.busy : Boolean(d.msg.trim()) && !d.busy;
    const act = (cx) => { if (!ok) return; if (offer) this.net("push", cx); else this.commit(cx); };
    return h_flex().flex_none().p(6).gap(6).items_center().border_t(1).border_color(t.border)
      .child(h_flex().flex_1().min_w(0).h(26).px(8).items_center().rounded(R).bg(t.canvas ?? t.background).border_1()
        .border_color(this.commitTyping ? t.accent : t.input ?? t.border).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Input.new(this.commitInput).flex_1().h_full().text_size(12).text_color(t.foreground)))
      .child(h_flex().id("ft-commit").h(26).px(10).flex_none().items_center().rounded(R).text_size(12)
        .bg(ok ? t.solid ?? t.accent : t.raised).text_color(ok ? t.solid_foreground ?? t.background : t.dim)
        .tooltip(offer ? pushTip(b?.ahead, b?.upstream) : "")
        .when(ok, (el) => el.cursor_pointer()).on_click((_e, cx) => { act(cx); cx.notify(); }).child(label));
  }
}
