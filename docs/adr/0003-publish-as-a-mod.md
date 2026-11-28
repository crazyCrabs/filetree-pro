# Publish as a `herdr-mod`, keeping `filetree`'s shared keys

Two separate decisions, both about what other people's code sees.

**Publishing.** The repo follows upstream's own sharing instructions: one folder per
mod, `mods/filetree-pro/`, a `RECIPE.md` brief, `preview.png`, and the GitHub topic
`herdr-mod` so herdr.dev/mods picks it up. The folder name is the published name —
`herdr-app do pane.split --mod filetree-pro` is what people will type — so renaming
later means a breaking change for every layout that references it.

**Shared keys.** Inside the code, `NAME` stays `"filetree"` while `MOD` is
`"filetree-pro"`. That looks like a mistake and is not:

- `NAME` is the prefix of the **shared** keys other mods read and write —
  `filetree.view` (`{view, n}`) and `filetree.preview` (`{root, rel, n}`) — and of
  the `localStorage` entries `prefs` and `history`. A mod that switches this tree's
  tab, or asks it to preview a file, does so through those keys. Renaming them would
  break every such mod and orphan the person's saved preferences.
- `MOD` is this mod's own folder, so overlays (`openOverlay({mod: MOD})`) and the
  `config.json` path point at `filetree-pro` and cannot collide with upstream's.

**Consequences.** The two can run side by side: separate folders, separate configs,
separate overlays, shared view/preview keys and shared activity log. A person who
installs both gets two panels that stay in sync, which is reasonable behaviour
rather than a bug.

**Watch out.** `NAME` must never be used for a file path or an overlay name, and
`MOD` must never be used for a shared key. The one exception is `ICON_DIR`, which
reads `mods/file-icons/icons/` on purpose — that mod is the icon store both trees
draw from.
