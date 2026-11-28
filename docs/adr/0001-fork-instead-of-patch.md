# Fork `filetree` instead of patching it in place

`filetree` ships from Herdr's own mod set and is replaced whole on every app start;
`mods/filetree/` is read-only in practice, and an edit there is moved aside to
`filetree-edited` at the next start. Editing it directly was therefore not an
option, and `herdr-app do mod.clone` is the documented way to take a copy that
survives updates.

We cloned it as `filetree-pro` and changed only what the feature needs. The clone
records `forked_from` in `mod.json` so the provenance survives; `cloned_from` would
have been overwritten by nothing but would have lied about which repo the code came
from.

**Consequences.** Upstream's bug fixes do not arrive on their own — `UPSTREAM.md`
and `scripts/sync-upstream.ps1` exist to make that a deliberate chore rather than a
forgotten one. In exchange the diff stays small: two files, and every one of our
additions sits in a contiguous block so a three-way merge has something to grab.
