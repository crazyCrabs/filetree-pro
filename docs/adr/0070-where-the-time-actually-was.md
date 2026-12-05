# 0070 — Where the time actually was, and why the file is not half its size

`docs/specs/0070-four-things-that-cost-time.md` describes what was built. This records the two
decisions a future reader would otherwise re-litigate: which of the four measurements is a real
speed-up, and why "delete half the code" was answered with −2.6% rather than a feature cut.

## 1. "100× faster" was true of exactly one path

The request was to make the panel 100× faster. Measuring first turned that into a table:

| What | Time | Nature |
|---|---|---|
| `rows()` over 60,300 rows | 4.3 ms | the panel's own JS |
| `collator` sort, 2,000 names | 2.2 ms | the panel's own JS |
| one `git` process | 27–35 ms | process start |
| one PowerShell start | ~270 ms | process start |
| `buildIndex`, the whole walk | **531 ms** | process + a recursive `Get-ChildItem` |
| the same walk with `readdir` | **0.8 ms** | in-process |

So the 100× was real, but it was **one path**: search's first keystroke. It was 531 ms because
`buildIndex` spawned PowerShell to walk the project, and it was paid again whenever `this.index`
was dropped. `readdir` in the same runtime answers in ~1 ms, and the mod already used it for
every folder expansion — `buildIndex` simply never did.

The rest of the panel is 0.1–4 ms and there is no 100× in it. Saying so is the decision: a
rewrite of `render` (369 lines, every frame) would be a readability change sold as a speed-up.
What *was* available everywhere else was fewer processes:

- **One `status` instead of two.** The tree and the Changes list each ran their own, with
  different flags. Measured on a repository with 5,000 untracked files and an ignored
  `node_modules`: `-uall --ignored=matching` is 43.6 ms against 48.7 + 41.2, and it is the pair
  spec 0055 predicted would reopen its closed argument.
- **One size pass instead of one per folder.** A PowerShell start is 270 ms of the 655 ms a
  folder cost, so ten folders was 6.5 s of mostly startup.

**Rejected: a "faster" `rows()`.** It is 4.3 ms at 60,000 rows. Memoising it would add a cache
that can outlive the tree, to save a number smaller than one frame.

## 2. "Delete half the code" was a feature request in disguise

8,353 lines: 5,191 code, 2,835 comment, 327 blank. There was **one** uncalled function
(`imageSize`, removed) and **zero** uncalled constants. The four methods the dead-code scan
flagged (`init`, `render`, `copySelection`, `repoFor`) are called by the host.

So "half" is 2,596 code lines, and the only places they exist are features: the lane graph, the
two-column diff with character-level inline tint, nested checkouts, undo, drafts. Removing all
five is roughly 1,000 lines and about −15%, and it is five features gone to satisfy a number.

The comments were the other candidate, and the spec originally claimed −900 to −1,200 lines
there. **That claim was wrong, and the measurement is in the spec**: compacting the 118 longest
blocks removed 236 lines and no facts. Of the 203 two-line blocks checked as "restates the
code", every one named a measurement (`531 ms`, `4,301 lines`), a rejected alternative (`↥`
renders as `↑` at 12px), or a host trap (`on_size_change` needs a stable `id`). Deleting those
is how the next reader repeats the work.

**Rejected: deleting the comments that "just" explain a trap.** The trap is the content. This
file's comment density is the reason most of its bugs have not come back.

**Accepted:** the file is −2.6%. The speed-up is real and the line count is not, and the spec
says so rather than quoting the number it hoped for.

## What a future reader should not "fix"

- **`walkNative` returning `null` is not defensive padding.** It is the contract that lets a
  remote folder or a refused read root fall through to the process branches, which is the
  behaviour that existed before. An empty `{ dirs, all }` would show "no matches" instead.
- **The `-uall` in the merged status is required, not incidental.** The Changes list needs one
  row per untracked file; the tree only looks status up for paths it has, so the extra records
  cost parse time and change no row.
- **`--ignored=matching` must stay paired with `-uall`.** At `-unormal` the two modes differ in
  the opposite direction (0055 measured this), and `matching` would *expand* an ignored folder.
  The pair is the whole point.
- **The size pass retries a failed folder** by dropping it from `sizedDirs`. Without that, one
  transient failure leaves those rows blank for the session.
