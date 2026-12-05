# 0071 — The filter box that never filtered

Found while measuring spec 0070's search speed. Not a regression from it: the bug is in
`8390cbd` and earlier.

## What is wrong

`main.js` declares **two methods named `search`**:

```js
search(query, cx) { … }        // the tree's filter box, line 3188
search(cx, keep = true) { … }  // find-in-the-open-file, line 6808
```

The second definition replaces the first on the class. So `this.search("spec", cx)` from the
filter box's `change` handler runs the **find-in-file** method with `cx = "spec"` and
`keep` undefined — and returns early, because there is no open document to search.

Measured, on a real panel: typing `spec` into the filter box puts `spec` in the box and the
list does not change. The `change` handler fires (confirmed with a probe written to
`shared.json`), the call goes out, and nothing happens.

## Why it was never seen

The filter box has two paths, and only one of them was ever exercised by hand:

- **Typing** goes through `input.on("change", …)` → `this.search(query, cx)` → the *find*
  method → nothing. This is the broken one.
- **Pressing `Enter`** (`input.on("submit", …)`) calls `jump(cx)`, which reads `this.hits` —
  always `null` — and clears the search. Also broken, but it *looks* like "no matches".

And the tests did not catch it: `search` was never unit-tested, because it needs a folder and
a process. The bug is invisible to `node --check` — both methods are valid, the class just has
one name for two jobs.

## The fix

Rename the find-in-file method to `searchFile`. It is the one that reads a document's text, so
the name says what it searches:

- `search(cx, keep)` → `searchFile(cx, keep)` at its definition and all seven call sites
  (`findInput`'s change, the toggles, `openFind`, `stepFind`, `setFind`, `closeFind`,
  `editCommand`'s find path).
- The tree's `search(query, cx)` keeps its name: it is the one the filter box, `setView` and
  `clearSearch` call, and it is the public one.

A second, cheaper guard is added as well: the tree's `search` starts with
`if (!this.root) return;` — today it would run `buildIndex(null)` on a panel with no folder.

## Verification

- `scripts/test-search.cjs`, new: both methods exist and are distinct, and the tree's
  `search("x", cx)` actually reaches `buildIndex` / sets `hits` — the assertion that would
  have failed before this spec.
- On a real panel: type `spec` in the filter box and the list narrows to the matching paths.
- All 713 existing assertions still pass; the rename touches no behaviour other than the bug.

## What this deliberately does not do

- **No rename of the tree's `search`.** It is the name the filter box, `setView` and
  `clearSearch` already call, and renaming the *correct* method to fix a shadowing bug would
  move the confusion rather than end it.
- **No other deduplication.** A scan for other shadowed method names found none: this was the
  only pair.
