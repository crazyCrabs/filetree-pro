# Keep the New file / New folder entry points available while a file is open

The panel shows either the tree or an open file, never both: `render()` returns early
with the editor once `this.file` is set, and `key()` did the same. That is fine for
the tree's navigation keys, which have no meaning in an editor, but it silently took
`n` and `Shift+n` with it. Opening a file to look at it and then wanting a new file
beside it is a normal thing to do, and the only way back was `Esc`, which nothing on
screen suggested.

We kept both entry points instead of documenting the `Esc`:

- the file-open header gains a `+` button next to `Source` / `Save`, so the feature is
  discoverable without knowing a key;
- `n` and `Shift+n` are handled in the file-open branch of `key()`, before the branch
  that returns early.

Both call the same `newThing()`, which now decides the target folder from `this.file`
when a file is open — the new thing goes beside it, which is what the tree would have
done with that file selected. `revealCreated()` closes the preview before revealing
the new path, so the panel returns to the tree rather than staying in an editor for a
file that is gone.

**Consequences.** `newThing()` refuses while the open file is dirty. Creating opens
the new file and replaces the current one, and the editor's unsaved text would go
without a word; the toast names `Ctrl+S` instead. That check lives in `newThing()`,
not in the key handler, so the header button and the key cannot drift apart.

**Considered.** Drawing the filter row above the editor as well would have kept one
entry point instead of three, but it costs vertical space on every file and implies
the tree is still there behind the editor, which it is not.

**Superseded in one respect.** Both dialogs shipped with `.on_click(act)` where `act`
takes `(cx)`. `on_click` passes `(event, cx)`, so the handler received a `ClickEvent`
as `cx` and `cx.spawn` threw, uncaught — every button in both dialogs was dead while
`Enter` worked, because `on_key_down` passes a real context. The key-only tests missed
it. Fixed by `.on_click((_e, cx) => act(cx))`; see
[RECIPE.md](../../RECIPE.md#watch-out) for the rule.

