# 提交 guard 挡错了东西：merge 是被提交完成的

0075 发布后立刻发现的问题。同一批 guard 把四种「进行中的操作」当成一类，但它们的行为并不
一样，而其中最常用的那个被挡错了。

## 一、实测四种操作，行为分三类

每种都跑同一条路径：制造冲突 → 解决 → `git add` → 在面板里提交（等价于
`git commit -m "面板消息"`）。

**merge（冲突已解、已 stage，`MERGE_HEAD` 还在）：**

```
$ git status --porcelain
M  f.txt
$ git rev-parse MERGE_HEAD
7822e95…                     ← 还在
$ git commit -m "custom merge msg"
[master a682722] custom merge msg
$ git rev-list --parents -n1 HEAD | wc -w
3                            ← 两个父提交，是真 merge commit
$ git rev-parse MERGE_HEAD   ← 已清掉
```

`git merge --continue` 的文档写的就是「相当于 `git commit`」。所以**合并里提交不是绕过，
而是标准收尾方式**。0075 的 guard 把它挡住了，等于面板没法完成一次合并。

**rebase（冲突已解、已 stage，`rebase-merge/` 还在）：**

```
$ git commit -m "PANEL MSG"
[detached HEAD 098a93f] PANEL MSG
$ git rebase --continue
Successfully rebased and updated refs/heads/side.
$ git log --format='%s' -3
PANEL MSG
two
init
```

原提交 `ORIGINAL SIDE MESSAGE` **永久消失**，而 `rebase --continue` 报成功。这是唯一
「报成功、历史已被改写」的情况，也是唯一真正危险的。

**cherry-pick / revert（冲突已解、已 stage）：**

```
$ git commit -m "PANEL MSG"
$ git cherry-pick --continue
error: no cherry-pick or revert in progress     ← 已经完成，continue 无事可做
```

操作完成了，但 `ORIGINAL CHERRY MESSAGE` / `Revert "…"` 被换成了面板里输的那句。

## 二、改法：merge 放行，其余三个仍然拒绝

`busyState` 仍然认得出 `merge`（分支行需要它说「merging」），但 `commit` 只对
`REFUSED = { rebase, cherry-pick, revert }` 抛错。

`BUSY_WORDS` 里删掉 `merge` 条目：一个不需要拒绝的状态，也就不该有拒绝文案。

为什么 cherry-pick 和 revert 仍然拒绝，尽管它们「提交也能完成」：`--continue` 会恢复
git 准备好的那条信息（`Revert "commit subject"`、被 pick 的提交的 subject），而面板里的
`git commit -m` 会把它换掉。面板不知道用户是不是想保留那条信息——而 `--continue` 之后
用户还能改，提交之后就不能了。**能退回来的那个选择应该留给用户。**

## 三、这个错误是怎么漏过去的

0075 写 spec 时，我测的是「干净的 `merge --no-commit`」——那时索引里有内容、没有冲突，
提交会换掉 `Merge branch '…'`。那个观察是对的，但结论下错了：`Merge branch '…'` 被换掉
不是 bug，是**允许用户自己写合并信息**，`git merge -m "…"` 也做同样的事。

漏掉的是「冲突已解、已 stage」这个状态，而它才是合并的常态——大多数合并会冲突。我在
spec 里写的是「merge 中」，实际测的是「merge 准备好了、只差一条信息」。

## Verification

- `scripts/test-gitguard.cjs` 从 47 项加到 48 项：
  - `merge` 不在 `REFUSED` 里，`BUSY_WORDS.merge` 是 `undefined`；
  - 三个仍被拒绝的状态各自命中 `BUSY_WORDS` 且 `git commit` 没跑；
  - **merge 状态下 `git commit` 照常运行**，`chg.error` 为 `null`。
- 真实仓库：冲突 → 解决 → stage → 面板提交，结果
  - `git rev-list --parents -n1 HEAD` 有 3 个词（两个父提交）；
  - `MERGE_HEAD` 被清掉；
  - `git status` 干净。
- rebase / cherry-pick / revert 三个场景仍按 0075 拒绝（那三条断言没动，仍然通过）。
- 811 个断言全过（810 + 1 净增）；`node --check`；`install.ps1` 报 `check passed`；
  两份副本字节一致（md5 `3b3a9af6915555030c4deee5cf58b307`）；无 `TEMP-TEST`。

## What this deliberately does not do

- **不把 `--continue` 自动化。** 面板可以跑 `git rebase --continue`，但它在没有冲突要解决时
  会开编辑器等输入，而面板没有终端可给。让用户去终端，比一个会卡住的面板好。
- **不检测 `sequencer/`。** 一次 cherry-pick 多个提交时 git 会写 `.git/sequencer/`，
  但 `CHERRY_PICK_HEAD` 在每次冲突时都会重建，所以已经够了。多问一个目录没有新信息。
- **不改分支行显示。** 它现在仍会显示 `↑n`，不显示「merging」。那是另一件事。
