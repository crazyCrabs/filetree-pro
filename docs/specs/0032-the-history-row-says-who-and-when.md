# 0032 — The history row says who and when, not a sha

`stefanoginella/herdr-powertools`'s `git-panel` draws a nicer history than ours. Asked to look
at it and take what is better, keeping our speed.

I read it rather than guessing: `packages/git-panel/mods/git-panel/lanes.js` (71 lines) and the
row code in `main.js`. Two claims worth checking against ours, and one that turned out to be
wrong.

## What is actually better, and what is not

**Better: the row's second column is the author, not the sha.** Their `graphRow` puts a
16px circle with the author's initials, coloured by a hash of the name, then the date in a
column of its own width (`min_w(AGO)` with `justify_end`). The sha appears nowhere.

Ours puts the 7-character sha there. A sha is an identifier, not information: nobody scans a
history to read `4dec461`, and the one time it matters — copying it — is a right-click menu,
not a column that every row pays for. The author is the question the row is actually asked
("whose work is this?"), and the initials make one person's commits findable without reading.

**Better: the ref labels are capped by share, not by count alone.** Theirs limits the whole
label group to `max_w("52%")` and shows two pills then `+n`; ours shows three then `+n` and
caps each pill's text at 22 characters. On a 320px panel three pills of 22 characters is most
of the row, so the subject — the reason the row exists — gets what is left. Their share cap
is the right shape: the labels and the subject negotiate over one width.

**Not better, and I am not copying it: `paint_path` for the curves.** Their curve is a real
cubic bezier (`cubic_bezier_to`), ours is 24 stacked 1.7px boxes. A path is obviously the
better drawing. It is also **not reachable from a mod**: `paint_path` lives on GPUI's
`Window`, and a mod's `render(cx)` receives a `Context`. Measured, not assumed: a probe that
called `window.paint_path(...)` from inside the virtual list logged
`typeof window.paint_path === "undefined"` and `ok=0` over 12 attempts, while
`typeof PathBuilder === "object"` — the builder exists, the thing that paints it does not.
Their line `window.paint_path(...)` resolves to the global `window`, which in a mod is the
`herdr` function, not the GPUI window; on this host it is simply undefined. So their curve
is likely not drawing either, and ours is the one that works. Our 24-step stack stays, and
the comment that says why now cites the measurement.

## What changes

One row of the history, in the Files view's History fold and in the Changes view's log — the
same `logRow` draws both.

| Column | Before | After |
|---|---|---|
| lanes | 16px per lane | unchanged |
| sha | 7 hex characters, mono | **author's initials in a 16px circle**, colour from a hash of the name |
| refs | up to 3 pills, each 22 chars | up to 2 pills, the group capped at 52% of the row |
| subject | `flex_1` | `flex_1` |
| date | `t.when` | unchanged, right-aligned in a fixed column so the dates line up |

The sha is not lost: it is already in the commit's detail — the meta block when a commit is
opened, and the row's tooltip gains it too, because a right-click menu is not the only way
someone might want it.

### The author's colour

`hash(name) % 12` over a fixed list of theme tones, the same list for every repository, so
one person is the same colour in every project. The circle is the tone at 19% opacity with
the initials in the tone itself, which is what keeps a pale theme readable — a solid fill
would need a second colour decision per theme.

Twelve is the length of `LANE_TONES`; reusing that count is not a coincidence but it is also
not a coupling: the two palettes answer different questions (which branch, which person) and
are allowed to differ later.

### What the initials cost

`hash` and `initials` are pure functions, added next to the graph code with unit tests, since
this file's only tested logic is the pure part. A name of one word gives its first two
letters; `A B` gives `AB`; a name with no letters at all gives `?` rather than an empty
circle.

## What this deliberately does not do

- **No avatar images.** Initials in a circle is what fits a 26px row and needs no network, no
  cache and no failure mode.
- **No "open the commit on GitHub" from the circle.** The circle is a label, not a button.
- **No change to the lane geometry.** `LANE_W`, `NODE_R`, `LINE_W`, `HALO_W` and the twelve
  lane tones are 0021's and stay.
- **No path-based curves.** See above: not reachable from a mod. The measurement is recorded
  in `RECIPE.md` so this is not re-litigated.

## Verified by

- Open the Changes view's History on this repository: three authors in the log (`ltj`,
  `Liu Tingjiang`, `dev`) give `LT`, `LT`, `DE`, and the hash puts them on `ansi2`,
  `ansi12` and `ansi13` — three different colours. The two that read `LT` are different
  people, which is exactly why the colour is there.
  Confirmed on a screenshot: `LT` in a pale-green circle, the `main origin` pills, the
  subject, and the dates in one right-aligned column; no sha column.
- A commit with many refs: two pills and `+n`, the group capped at 52%, subject still
  readable at the narrow width.
- `hash` and `initials`: 22 unit tests in `test_author.js` — stable across calls, different
  names spread, unsigned 32-bit, one word / two words / three words / one letter / no
  letters / punctuation first / CJK / null and undefined.
- `node --check`; `herdr-app check`; `install.ps1` reports `check passed`.
