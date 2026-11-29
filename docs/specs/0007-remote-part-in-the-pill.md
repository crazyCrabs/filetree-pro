# 0007 — The remote half of a pill says the branch, not the remote

Found on `D:\WORK\cute_pet`, where HEAD reads `HEAD -> master, origin/master`.

## What went wrong

A commit that is both a local branch and its remote counterpart gets **one** pill with
two halves: the branch on the left, the remote on the right. That is `refPills()`:

```js
const host = pills.find((p) => p.kind === "branch" && p.name === short);
if (host && !paired.has(r.name)) { paired.add(r.name); host.remote = r.name; }
```

`short` is the part after the slash — `master` for `origin/master` — so the pairing is
correct. The renderer is what is wrong:

```js
.child(pill.remote.slice(pill.remote.indexOf("/") + 1))   // "origin/master" → "master"
```

`slice(indexOf("/") + 1)` takes what comes **after** the slash. The right half therefore
repeats the branch name, and the row reads `master | master`. It looks like two branches
called master, which is what was reported.

`herdr-git-graph` takes the other side:

```js
text: fit(remote.name.slice(0, slash), 12)   // "origin/master" → "origin"
```

The remote half is meant to say **where** the branch is, not **which** branch — the branch
is already in the left half.

## The change

In `refPill()`, the remote part becomes `pill.remote.slice(0, slash)`, the remote's own
name (`origin`, `upstream`). The `REF_MAX * 4` width cap stays: a remote name is short,
and the cap only matters for the pathological case of a long remote alias.

Nothing else changes. `refPills()` already stores the full `origin/master` in
`pill.remote`, which is what the name is derived from, so no shape change is needed.

## A limit this leaves in place

`host.remote = r.name` is a **single** assignment. A commit with both `origin/master` and
`upstream/master` keeps only whichever git printed last, and the other falls through to a
pill of its own (`else pills.push({ kind: "remote", … })`) — so the second remote is not
lost, it is just drawn separately instead of beside the branch.

This is accepted rather than fixed. Two remote halves would take `origin | upstream` of
width out of a 372px row whose subject already truncates, and the separate pill says the
same thing. It is recorded here so the next reader does not treat the single assignment as
an oversight.

## What this does not do

- **No change to `refPills()`.** The pairing and the ordering (checked-out first) are right.
- **No change to tag or detached pills.** They have no remote half.
- **No ellipsis budget rework.** `REF_MAX` still caps the branch half; the remote half keeps
  its own `REF_MAX * 4` cap.

## Verified by

- On `cute_pet` at `98cbf76`, the row reads `master | origin`, not `master | master`.
- A repository with no remote still shows one half only — no empty second segment, because
  the `.when(Boolean(pill.remote), …)` guard is unchanged.
- A remote branch with no local counterpart still gets its own pill reading `origin/some-branch`,
  unchanged.
- Confirmed on a screenshot of a rendered panel.
