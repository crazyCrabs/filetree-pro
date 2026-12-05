# 0071 — Two methods, one name, and the filter box that never filtered

`docs/specs/0071-the-filter-box-that-never-filtered.md` describes the fix. This records why it
survived so long and what a future reader should not undo.

## The bug

`main.js` declared two methods with the same name:

```js
search(query, cx) { … }        // the tree's filter box
search(cx, keep = true) { … }  // find-in-the-open-file
```

JavaScript classes keep the last definition, so the filter box's handler —

```js
this.input.on("change", (_e, cx) => this.search(this.input.value(), cx));
```

— ran the **find-in-file** method with the query string where `cx` belongs. That method opens
with `const f = this.find`, which is `undefined` on a panel with no document, and threw. In the
running app the throw was swallowed by the host, so the visible result was not an error: the
text stayed in the box and the list did not move.

## Why nothing caught it

- **`node --check` is happy with both.** Two valid methods, one name. The parser has no opinion
  about which one the class should keep.
- **The two are never called in the same context.** The filter box has no open document; the
  find bar does. So the bug only shows in a state nobody unit-tested.
- **`Enter` in the filter box looked like "no matches"** rather than a failure: `jump()` reads
  `this.hits`, which stayed `null`, cleared the query, and did nothing. A person who typed and
  pressed Enter saw the box empty itself — which reads as "searched, found nothing".
- **It predates every spec in this repo.** Measured with `git show 8390cbd` (and it is the same
  in `8390cbd`'s parent): the shadowing was there from the first version that had both a filter
  box and a find bar.

## The decision

**Rename the file-search method, keep the tree's.** `search(cx, keep)` became
`searchFile(cx, keep)`: it searches one file's text, and the name says so. The tree's
`search(query, cx)` keeps its name because it is the one the filter box, `setView` and
`clearSearch` already call, and it is the public one.

**Rejected: renaming the tree's method.** It would fix the shadowing and leave the confusing
name on the method that actually filters. The bug is "two things called search", so the method
that is *not* the tree's search should be the one that moves.

**Rejected: a `// eslint-disable`-style comment or a runtime check.** The class cannot be told
which definition wins; there is nothing to check at runtime. The only fix is different names.

A second guard went in with it: the tree's `search` now returns early when `!this.root`. Before
this it would call `buildIndex(null)` on a panel that had not been given a folder yet — a second
latent crash on the same path, which the filter box could reach by being typed into early.

## What a future reader should not "fix"

- **`searchFile` is not a style choice.** It is the fix. Renaming it back to `search` restores a
  bug that made a visible control do nothing for the life of the project.
- **The `!this.root` guard is not redundant** with `!q`: an empty query and "no folder yet" are
  different states, and only one of them was handled.
- **`scripts/test-search.cjs` asserts the class has both names and that they are different
  functions.** That is the assertion that would have failed, and it costs two lines. A rename
  that reintroduces the collision fails there rather than in a screenshot.
