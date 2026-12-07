# AGENTS.md — filetree-pro

## Workflow

**Write a spec before writing code.** No implementation starts until the spec for that
piece of work exists as a file under `docs/specs/` and has been agreed. The spec states
what changes, what stays, how it is verified, and what it deliberately does not do.

Order of work:

1. Spec in `docs/specs/NNNN-<slug>.md`.
2. Agree on it.
3. Implement.
4. ADR in `docs/adr/NNNN-<slug>.md` **only if** a decision was made that a future reader
   would otherwise re-litigate (a rejected alternative, a trade-off, a trap). A spec
   describes intent; an ADR records a decision. Not every change needs both.

## Documents

| File | Holds |
|---|---|
| `README.md` | what the mod does, its keys, its limits — for users |
| `RECIPE.md` | how it is built, and the traps a rebuild must know — kept under 64 KB for the gallery |
| `docs/GOTCHAS.md` | the long trap record, moved out of `RECIPE.md` |
| `UPSTREAM.md` | the base commit and every divergence, for merges |
| `docs/specs/` | what the next change is meant to do, before it is built |
| `docs/adr/` | why a decision was made, once it is built |

## Verification

A change is done when all of these hold:

- `node --check mods/filetree-pro/main.js` passes.
- `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install.ps1` reports `check passed`.
- The repo copy and `~/.config/herdr-app/mods/filetree-pro/main.js` are byte-identical.
- No `TEMP-TEST` block is left in either copy.
- Anything visual was confirmed on a screenshot, and any number quoted in a comment or
  doc was measured on a rendered panel rather than estimated.

Test code that drives the running app goes in a `// TEMP-TEST` … `// END TEMP-TEST`
block in the **installed** copy only, never in the repo copy, and is removed before the
commit.

## Style

- Plain JavaScript, no build step, no dependencies.
- Comments explain *why* — the constraint, the trap, the alternative rejected. The code
  already says what.
- Keep changes traceable to upstream: `UPSTREAM.md` lists every divergence by name.
