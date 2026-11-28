# Drop Recent, and show the branch row in Changes only

Two tabs came into question together: upstream's **Recent**, and the branch summary
that every view drew at the top.

## The branch row

`summary()` was called once, unconditionally, in `render()`:

```js
return root
  .child(this.summary(t))
```

It draws three lines — the branch name with `↑↓`, a modified/new/deleted bar, and its
legend — about 60px in all. In **Changes** that is the view's context: which branch,
how far from upstream, what the working tree totals, and the legend names the colours
the list below uses. In **Tree** it was decoration above a list whose job is opening
files, and the rows already carry their own git colour and `M:1`-style counts.

So the call became conditional:

```js
.when(chg, (el) => el.child(this.summary(t)))
```

Nothing was lost — the same element, in the one view that reads it as information.

## Recent

Upstream's Recent tab listed the files Claude had read, written or committed. Three
things were wrong with it here.

**It needed an optional hook to show anything.** The data comes from
`bridge.ts`, a Claude Code hook that appends to
`~/.local/state/herdr-filetree/activity.jsonl`. Without it registered the tab opened
on a sentence explaining that. On this machine it was not registered and the file was
empty.

**It only ever worked for one agent.** `bridge.ts` parses Claude Code's hook JSON
(`hook_event_name`, `tool_name`, `tool_input`). Herdr knows *which* agent runs — `agents()`
reports `app: "opencode"`, `"claude-code"`, `"pi"` — but nothing about which files it
touched. Every other agent has its own extension API (OpenCode's
`ctx.tool.hook("execute.before")`, pi's `pi.on("tool_call")`), so covering them means
one adapter each, kept in step with each agent's hook format forever.

**Its list outlived its meaning.** `history` was persisted in `localStorage` with no
expiry — 120 entries, trimmed to 80 — so it showed files from days ago, and
`localStorage` is one store per mod, not per space, so every Herdr space shared the
same list. `activity.jsonl` itself was never the problem: `seenAt = Date.now() - 2000`
discards everything older at startup. The stale data was the persisted copy.

Against that, **Changes already answers "what changed here"** — grouped, with diffs,
and read from git rather than from a hook. The two tabs overlapped, and Recent was the
weaker of them.

## What went, and what stayed

Removed: the `recent` entry in `VIEWS`, `recentRows()`, `flatRow()`, `pill()`, `ago()`,
`KIND`, `revealInTree()`, the `history` read/write and its `localStorage` key, the `⊘`
Clear-the-list button, and the `r.flat` branches in `row()`, `press()` and `keys()`.

Kept: `flash()` / `flashOf()` / `tick()` and the `bridge.ts` hook. Those drive the
**flash highlight in the tree** — a file Claude touches briefly glows purple or orange
— which is a different feature that never needed the Recent tab. `this.recent` also
stayed: that is the folder watch's 15-second cache of changed paths, used to infer
what a Bash command wrote.

A stored `prefs.view` of `"recent"` needs no migration: `init()` already whitelists it
against `VIEWS`, so an old value falls back to `"tree"`.

## The cost

The activity hook now has no view of its own. Its remaining visible effect is the
flash in the tree and the git chip in the footer — worth keeping, but if it were never
registered a user would not notice. That is the honest trade: one tab fewer to
maintain, and no dependency on a hook that only one agent writes.
