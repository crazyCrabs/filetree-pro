# The recipe is a brief; 64 KB is the crawler's limit

`herdr.dev/mods` builds its index from the GitHub topic, and it skips a repository whose
`RECIPE.md` it cannot read. The index said why:

```
crazyCrabs/filetree-pro:RECIPE.md skipped: RECIPE.md exceeds 64 KB or has an unknown size.
```

Measured: `RECIPE.md` was 101,911 bytes, of which `Watch out` was 62,363 across 140 bullets.
Everything else the crawler asks for — public repo, topic `herdr-mod`, `preview.png`,
`mods/filetree-pro/mod.json` — was already there.

**Decision.** `RECIPE.md` is the brief another agent rebuilds from, and it stays under the
crawler's 64 KB. The long trap record lives in `docs/GOTCHAS.md`. A trap goes in `RECIPE.md`
only if a rebuild would fail without it; everything else goes in GOTCHAS.

**Why not compress the prose.** The traps are measured numbers — 2.4 columns for a tab, ~20 ms
before `git` does anything, 344 px of viewport. Tightening adjectives is safe; the risk is
deleting the measurement that makes a trap reproducible. Moving the bullets verbatim keeps the
record intact and shrinks only the brief.

**Why not split the recipe into parts.** The crawler reads `RECIPE.md`. A table of contents
pointing at parts would leave the gallery's copy incomplete, and a reader would have to know
which part matters before knowing what is in it.

**Why not ask for a bigger limit.** The limit belongs to the gallery. The change on our side is
cheap and touches no behaviour of the mod; arguing about the threshold would leave the project
invisible for longer than the fix took.

**Consequences.** The split is a publishing constraint, not a code boundary: a new trap belongs
in `docs/GOTCHAS.md` by default, and the footnote at the end of `RECIPE.md`'s `Watch out` says
so. We did not probe whether "64 KB" means 65,536 or 64,000 bytes; 53,755 passes both, and the
margin is deliberate — the next round of traps has room before this decision has to be revisited.
