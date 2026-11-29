# 0010 — The loop closes, and Rmt goes away

Two reports against the graph, both correct.

## 1. A merge has no loop

`buildGraph()` produces edges only for **parents** — lines leaving a commit downward. A
branch that merges back is handled by freeing its lane and nothing else:

```js
for (let j = 0; j < lanes.length; j++) if (j !== lane && lanes[j] === c.sha) lanes[j] = null;
```

So the line arrives at the row where the branch rejoins and **stops**. Zoomed in on
`agent_cli_settings` at `d85612b`, the second lane's magenta line ends dead at the row
instead of bending into the node. What reads as a closed loop in Git Graph is missing
because no element is drawn for it.

`herdr-git-graph` emits that segment explicitly (`lanes.js`):

```js
before.forEach((hash, j) => {
  if (hash === commit.hash) {
    segments.push([j, 0, lane, 0.5, j, ...]);   // from lane j at the top, to the dot
    if (j !== lane) { lanes[j] = null; }
  } else segments.push([j, 0, j, 1, ...]);
});
```

`[j, 0, lane, 0.5]` is a segment from lane `j` at **y = 0** (top of the row) to the
commit's lane at **y = 0.5** (the dot). That is the loop's lower half; the upper half is
the previous row's `through` vertical.

### The change

`buildGraph()` records a `converge` edge for each lane freed this way:

```js
if (j !== lane && lanes[j] === c.sha) { converge.push({ from: j, to: lane, kind: "converge" }); lanes[j] = null; }
```

These are pushed **before** the parent edges, and before `through` is read, so the freed
lane is not also drawn as a vertical through the row.

`laneGraph()` gains a direction per edge:

| kind | from y | to y | colour |
|---|---|---|---|
| `down` (first parent) | `mid` | `ROW` | target lane |
| `merge` (other parents) | `mid` | `ROW` | target lane |
| `converge` (branch rejoins) | `0` | `mid` | **source lane** |

The colour rule follows Git Graph: a converge segment keeps the colour of the lane it
comes from (`segments.push([j, 0, lane, 0.5, j, …])` — the fifth element is `j`), so the
branch is one colour from tip to the point it joins.

The curve code is the same ease and the same step count, with `y0`/`y1` instead of
`mid`/`ROW`.

## 2. `Rmt` is a button that usually does nothing

Measured on all three repositories on this machine:

| repo | `--branches --tags` | `+ --remotes` | added |
|---|---|---|---|
| `cute_pet` | 24 | 24 | **0** |
| `agent_cli_settings` | 16 | 16 | **0** |
| `exam` | 22 | 22 | **0** |

`--remotes` only adds commits reachable **solely** from a remote-tracking ref — someone
pushed and you have not pulled, or a local branch was deleted while `origin/…` remains.
A synced repository has none, so pressing `Rmt` redraws the same list. It looks broken
because it is a no-op.

The other half of its job is already done: `%D` decorates a commit with `origin/master`
whether or not `--remotes` was passed, so the pills already show remotes. Verified —
`git log --branches --tags -1 --format=%D` on `cute_pet` prints
`HEAD -> master, origin/master`.

### The change

- **`Rmt` button removed.** The scope row is one button (`All`).
- **`--remotes` is always passed with `All`.** Adding it is strictly additive: `git log`
  lists each commit once however many refs reach it, so a synced repository gets the same
  rows, and an unsynced one gets the commits it was hiding. There is no case where the
  user wants the narrower list.
- **`Shift+A` removed**; `a` still toggles `All`.
- `prefs.logRemotes` is no longer read or written. An existing value is ignored, not
  migrated — it described a distinction that no longer exists.
- The fold's note reads `all` instead of `all +remotes`.

This is a behaviour change, not a cosmetic one: a repository whose remote is ahead now
shows those commits where it used to show a button that did nothing.

## What stays

- `All` and `a`.
- The lane release from spec 0008 — this builds on it, it does not replace it.
- `parseRefs()` / `refPills()` / `refPill()`, including the remote half reading the
  remote's name (spec 0007).
- `LOG_PAGE` pagination.

## What this does not do

- **No separate remote-branch filter.** Git Graph has a branches dropdown; this panel is
  453px and `All` is the only question it needs to answer.
- **No `--all`.** That would include `refs/stash` and every other ref; branches, tags and
  remotes are the three that belong in a history view.
- **No change to `ROW`, the colours, or the geometry** from spec 0009.

## Verified by

- On `agent_cli_settings`, `d85612b` shows the second lane's line bending **into** the
  node — a closed loop — instead of stopping at the row's top edge.
- The loop keeps the merging branch's colour, not the main line's.
- A linear history (no merge) draws exactly as before: one vertical per row.
- A merge whose two parents are on lanes 0 and 2 draws two loops, one into each.
- The filter box has one scope button; `Shift+A` does nothing; `a` still toggles `All`.
- A repository whose `origin/master` is ahead of `master` shows those commits with `All`
  on, without pressing anything.
- Confirmed on a screenshot of a rendered panel.
