# 三次面板没说真话

上一轮（0074）修的是三条**写操作**错误。这一轮修的是三条**读操作/状态**错误，共同点是
面板知道出了事，但一个字也不说。三条都在真实仓库里复现过，不是推测。

## 一、报错条永远不会画出来

`treePane()` 里那段提示只有一个入口（`main.js:7958`）：

```js
const note = this.error || (!this.root ? "No folder"
  : chg ? (rows.length ? null : q ? "No matches" : this.chg.error ?? (this.loading ? "Reading the working tree…" : "Clean · nothing to commit"))
  : …);
```

`this.chg.error` 在全文件只有这一处读，写的地方有三处（`gitAct` 失败、`commit` 失败、
`readChanges` 失败）。而它的读取被 `rows.length ? null` 挡住：**只要工作区有变更行，
提示条就是 `null`**。工作区有变更行，正是你会在 Changes 视图里按 stage / commit 的时候。

失败路径也不发通知：

```js
// main.js:3596  commit 失败
catch (e) {
  if (this.current(ctx)) this.chg = { ...this.chg, busy: null, error: String(e?.message ?? e) };
}
```

`gitAct` 同样只在成功时 `notify`（`main.js:3548`）。于是：

| 场景 | 现在 | 应该 |
|---|---|---|
| 有 3 个改动文件，stage 失败 | 什么都不显示，按钮变回原样 | 说出 git 的那句话 |
| 有 3 个改动文件，commit 失败 | 同上，`Committing…` 变回 `Commit` | 同上 |
| 工作区干净（0 行），commit 失败 | 显示 | 显示 |

**改法：** 错误条独立于 `rows.length`。`chg.error` 有自己的位置，不跟「列表为空」的占位
文案抢同一个 `note`。

## 二、merge / rebase / cherry-pick 进行中，面板照样提交，并换掉准备好的信息

`commit()`（`main.js:3573`）只看两件事：消息非空、索引非空。

```js
const staged = await g(["diff", "--cached", "--name-only"]);
const anyStaged = staged.code === 0 && staged.stdout.trim().length > 0;
if (!anyStaged) { const add = await g(["add", "-A"]); … }
const r = await g(["commit", "-m", msg]);
```

实测三种进行中的操作：

**干净的 merge（`--no-commit`，索引里有内容）：**

```
$ git commit -m "my own message"
[master 20fbec7] my own message
20fbec7 parents=d8f2fe4 832b8fd
```

commit 成了 merge commit，但 git 本来准备好的 `Merge branch 'feat'` 被换成了
`my own message`。面板没有任何提示。

**rebase 停在冲突，用户解完冲突后在面板里提交：**

```
$ git commit -m "my message"
[detached HEAD c277cb6] my message
$ git rebase --continue
Successfully rebased and updated refs/heads/side.
```

rebase 说成功，但**被 rebase 的那个提交的原信息丢了**——它变成了 `my message`。
`git log` 上看到的是：

```
c277cb6 my message          ← 原本是 "side original message"
b215507 second commit message
9454ed0 init
```

**cherry-pick 停在冲突：** 面板的 `git commit -m` 直接报
`fatal: Exiting because of an unresolved conflict.`（exit 128），而这句话**因为有
变更行，用户看不到**（就是第一条）。于是表现为「按了回车，什么都没发生」。

另外，detached HEAD 时面板静默提交到游离头，用户不知道这个 commit 没有分支指着它。

**改法：** 提交前问一次状态，三种情况分别处理：

| 状态 | 探测 | 行为 |
|---|---|---|
| detached HEAD | `symbolic-ref -q HEAD` 退出码 1 | 拒绝，说明「没有分支指着这个提交」 |
| merge 中 | `MERGE_HEAD` 存在 | 拒绝，说明「用 `git merge --continue`」 |
| rebase 中 | `rebase-merge/` 或 `rebase-apply/` 存在 | 拒绝，说明「用 `git rebase --continue`」 |
| cherry-pick 中 | `CHERRY_PICK_HEAD` 存在 | 拒绝，说明「用 `git cherry-pick --continue`」 |
| revert 中 | `REVERT_HEAD` 存在 | 拒绝，说明「用 `git revert --continue`」 |

`rev-parse --git-path` 一次问全，`--path-format=absolute` 直接给绝对路径：

```
$ git rev-parse --path-format=absolute --git-path MERGE_HEAD --git-path rebase-merge --git-path CHERRY_PICK_HEAD
C:/…/exam/.git/MERGE_HEAD
C:/…/exam/.git/rebase-merge
C:/…/exam/.git/CHERRY_PICK_HEAD
```

在 linked worktree 里也正确（实测给的是 `.git/worktrees/<name>/…`，不是主仓库的
`.git/`）。`exists()` 对这个路径可用，已实测：三个不存在的都返回 `false`，同一个目录下
`.git/HEAD` 返回 `true`（探针记在验证一节）。

**为什么是拒绝而不是替用户完成：** `git merge --continue` 和 `git commit` 做的是两件
不同的事——前者保留 `Merge branch '…'` 并写 `MERGE_HEAD` 的第二父提交，后者把
`MERGE_HEAD` 也当成一次普通提交。面板不知道用户想不想要那条自动信息，猜错就是改写历史。
rebase 更严重：替它提交会吞掉被重放的提交信息。**这种情况必须让用户自己选**，面板只负责
不让它悄悄发生。

## 三、git 的报错原样拼上去，六行里只有一行是结论

`git commit` 在冲突里的 stderr（实测，`git version 2.55.0.windows.2`）：

```
error: Committing is not possible because you have unmerged files.
hint: Fix them up in the work tree, and then use 'git add/rm <file>'
hint: as appropriate to mark resolution and make a commit.
fatal: Exiting because of an unresolved conflict.
```

`hint:` 是给终端里的人的教程，不是这条命令的结论。面板的报错条只有一行高，拼上去就是
`error: Committing is not possible… hint: Fix them up… hint: as appropriate… fatal: …`，
读的人要在一堆话里找 `fatal:`。

**改法：** 一个纯函数 `gitWords(stderr, stdout)`：

1. 丢掉 `hint: ` 开头的行（实测上面 4 行 → 2 行）；
2. 优先返回 `fatal:` / `error:` 开头的行，没有才用剩下的第一行；
3. 全空时退回调用方给的默认文案。

`hint:` 只在 `stderr` 里出现，`stdout` 里没有（实测分开重定向确认过）。

## 四、面板不可见时，10 秒定时器照跑

```js
cx.timer.every(10000, (cx) => this.refresh(cx));   // main.js:2654
```

`refresh()` 一次是 1 个 `git status` + 每个展开文件夹一个 `list`，最省也是几十毫秒的
子进程。窗口最小化、切到别的 space、面板被别的 tab 盖住时，这些进程照跑。

`window()?.visible` 现成可用（`herdr.d.ts:337`：Windows 上最小化或隐藏时为 false），
文档里写的用法就是「从定时器里检查它，false 时暂停」。

**改法：** 定时器回调第一行 `if (window()?.visible === false) return;`。一秒的 `tick`
不停——它是纯 JS，而且面板回来时要立刻接上。

## 五、不做的事

- **不替用户完成 merge / rebase / cherry-pick。** 理由见第二条。面板的职责是「不让它
  悄悄发生」，不是「猜你想说什么」。
- **不改 `git add -A` 的语义。** 索引为空时它把整个工作区加进去，这是 0074 之前就有的
  行为，也是「一个输入框提交所有改动」的约定。第二条只挡进行中的操作，不挡这个。
- **不动 `hint:` 之外的内容。** git 的多行报错里有时第二行才有用（比如 push 的
  `fatal: No configured push destination.` 后面 15 行都在教怎么配 remote）。丢掉的只有
  `hint:` 前缀的行，其余原样保留到第二行。
- **不给 `chg.error` 加关闭按钮。** 下一次成功的读写会清它（`applyChanges` 里
  `error: null`），这就是关闭。

## Verification

- `scripts/test-gitguard.cjs`，新增，47 项，纯函数 + 真实类：
  - `gitWords` 丢掉 `hint:` 行、`fatal:` 优先于 `error:`、stdout 也读、全空时用默认；
  - `busyState(present)` 从已确认存在的路径认出 `merge` / `rebase` / `cherry-pick` /
    `revert`，反斜杠路径和 linked worktree 路径都能认，空列表返回 `null`；
  - `commit` 在 detached HEAD 和四种进行中状态下都**不跑 `git commit`**，说的是
    `BUSY_WORDS` 里那句；
  - 失败时错误条是一行、没有 `hint:`、是 `fatal:` 那句；
  - `gitAct` 的 stage 失败同样过滤。
- 真实仓库，三个场景各跑一次（面板命令通道触发 `commit()`）：

  | 场景 | 面板说的 | git 状态 |
  |---|---|---|
  | 干净的 `merge --no-commit` | `A merge is in progress · run `git merge --continue`` | `git log` 不变，`MERGE_HEAD` 还在 |
  | rebase 停在冲突 | `A rebase is in progress · run `git rebase --continue`` | `rebase-merge/` 还在，原提交未被重放 |
  | cherry-pick 停在冲突 | `A cherry-pick is in progress · run `git cherry-pick --continue`` | `CHERRY_PICK_HEAD` 还在，`UU` 不变 |

  三份 `git log` 都停在拒绝前的那一条——这是「没有静默改写历史」的证据。
- 真实面板：g3（cherry-pick 中，工作区有 1 个改动文件 `f.txt`）按 Commit，**错误条显示在
  列表上方**，文案就是上表那句。改动前这条永远是 `null`。
- 真实面板，第四条：`probe` 计数挂在定时器回调里。可见时 25 秒跑了 2 次；最小化后 27 秒
  保持 0，`window()?.visible` 报 `false`；恢复后 12 秒涨到 1。**`ShowWindow(SW_HIDE)`
  不行**——窗口隐藏了但 `window()?.visible` 仍报 `true`，计数从 3 涨到 6；只有最小化
  （`SW_MINIMIZE`，`IsIconic` 为真）才让宿主报 `false`。这条记进了 RECIPE。
- 810 个断言全过（763 + 47）；`node --check`；`install.ps1` 报 `check passed`；两份副本
  字节一致（md5 `809f055b031d1235ca6f380a7fa89bfe`）；无 `TEMP-TEST`；
  `herdr-app status` 报 `errors: []`。

### 实施中改掉的一个写法

`busyState` 第一版接收 `(paths, existsFn)`，在函数里调 `existsFn(p)` 做同步判断。但
`fs/promises` 的 `exists()` 返回 Promise——**Promise 永远为真**，于是每个仓库都会被判成
「有操作在进行中」。测试第一次跑就撞上了（`existsFn is not a function` 之外，更隐蔽的是
不报错但结论全错）。改成调用方先 `await`，`busyState` 只接收已确认存在的路径。这个函数
现在没有任何异步，也因此可以用真实路径列表做单元测试。

## What this deliberately does not do

- **No fetch / pull / push.** 仍是 0073 第 8 项，单独 spec。
- **No `expect` 机制**（0073 第 6 项的另一半）：本 spec 只挡「进行中的操作」和
  「detached HEAD」，不挡「HEAD 在你看到列表之后移动了」。后者需要面板带着「我给你看的是
  哪个 HEAD」穿过菜单，是另一个设计。
- **No Commit 按钮的文件数 / 变 Push**（0073 第 5 项）：依赖 push，跟着 push 一起做。
- **No 多行提交信息。** `TextareaState` 现在可用，但那是「提交信息能写几行」，与本 spec 的
  「提交前先看清状态」是两件事。
