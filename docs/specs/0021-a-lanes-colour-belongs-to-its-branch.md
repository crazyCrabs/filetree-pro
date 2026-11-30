# 0021 — A lane's colour belongs to its branch, not to the lane

Reported while looking at the History fold: "the colours of the different branches could
follow VS Code Git Graph". The reference was Git Graph's own picture of a repository with
several branches, where each branch is one colour from tip to join and the palette stays
short instead of drifting through all twelve tones.

## What we do now, and why it is not Git Graph's rule

`laneColor(t, lane)` is `LANE_TONES[lane % 12]` — the colour is a function of the **lane
index**. Two consequences follow, and both are visible:

- **A branch can change colour mid-flight.** Lanes are claimed with `lanes.indexOf(null)`,
  the lowest free lane, so when an earlier lane frees up a later branch slides into it.
  The line keeps its lane, so it keeps its colour — but a branch that *moves* lane (a
  merge whose second parent takes a lower free lane) is drawn in the new lane's colour,
  not the colour it started with.
- **The palette drifts.** Lane 5 is always `#ff0000` whether or not anything is on lane 5
  any more. A repository with many short branches walks up the palette instead of reusing
  the colours of branches that have ended, so the picture gets reds and purples it does
  not need.

## Git Graph's rule, from its source

`src/config.ts` holds the twelve tones. `src/graph.ts` does not index them by lane:

```ts
// determinePath(), for a vertex not yet on a branch
let branch = new Branch(this.getAvailableColour(startAt));

// getAvailableColour()
for (let i = 0; i < this.availableColours.length; i++) {
    if (startAt > this.availableColours[i]) return i;
}
this.availableColours.push(0);
return this.availableColours.length - 1;
```

`availableColours[c]` is the vertex index where colour `c`'s branch stopped. So a colour is
handed out to the **lowest index that has already been freed**, a branch keeps that colour
for its whole walk down first parents, and a merge's second parent starts a new branch with
a colour of its own. That is the behaviour to copy: one colour per branch, freed on
release, reused before a new one is taken.

## What changes

`buildGraph()` gains a colour per lane, claimed and freed with the lane:

```js
const colours = [];      // lane -> colour index of the branch on it
const freedAt = [];      // colour index -> row where its branch ended
const inUse = [];        // colour index -> is a live branch wearing it
const freeColour = (row) => { /* lowest i with !inUse[i] && row > freedAt[i], else a new one */ };
const release = (lane, row) => { inUse[colours[lane]] = false; freedAt[colours[lane]] = row; lanes[lane] = null; };
```

- A lane claimed for a commit nothing was waiting for is a branch tip → `freeColour(row)`.
- `lanes[lane] = parents[0]` keeps the same colour: the first parent stays on the branch.
- A merge's second parent claims a lane → a new branch → `freeColour(row)`.
- A converging branch (`arrive` from another lane) and a root commit both `release`, which
  is what frees the colour for reuse.
- Every row records `colour`, and `through` entries become `{lane, colour}` so a passing
  lane is drawn in its own branch's colour rather than the lane's index.
- Each edge records its `colour` at push time: an `arrive` keeps the colour of the branch
  that is ending, a `merge` takes the colour of the branch it starts.

Two conditions are load-bearing, and both were got wrong first:

- **`!inUse[i]`.** Without it, a colour that had never been freed — `freedAt` still `-1` —
  matched `row > -1` and was handed out again, so main's blue went to the next branch.
- **`>` and not `>=`.** Git Graph's `getAvailableColour()` is `startAt > availableColours[i]`,
  so a colour freed *on* a row is not given to a branch starting on that same row. At a merge
  the ending branch and the second parent start on the same row and are adjacent on screen;
  with `>=` they shared a tone and read as one line.

`laneGraph()` then paints with `toneOf(colour)` instead of `laneColor(t, lane)`, and the
HEAD row's tint in `changeRow()` reads `row.colour`.

## What this does not do

- **The palette is unchanged.** Still Git Graph's twelve literals in its order, so lane 0
  is the same blue.
- **The topology is unchanged.** Lanes are still claimed with `indexOf(null)`; only the
  colour that rides on a lane changes. In a repository whose branches never overtake each
  other the two rules agree, which is why this looked correct on a two-branch repo.
- **No change to what a merge looks like.** A merge is still read from its curve; only the
  curve's colour now comes from the branch it belongs to.

## Verified by

- `node --check mods/filetree-pro/main.js`; `herdr-app check mods/filetree-pro`.
- A transcription of Git Graph's algorithm (`ggcolour.mjs`) is run over the same commit
  lists and the two must agree row for row. On `demo2` (two merges, three branches) both
  give blue for main and magenta for `hotfix/header`, and the colour freed by `hotfix`
  is reused by `feature/search` rather than a third tone being taken.
- A synthetic repository where a branch starts after an earlier one ends: the new branch
  must take the freed tone, not the next unused one.
- On a real panel: a branch keeps one colour from tip to join.
