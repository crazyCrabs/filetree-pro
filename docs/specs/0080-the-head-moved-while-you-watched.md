# HEAD 在你看着列表的时候动了

`gitAct`、`commit`、`net` 都信任一个前提：**屏幕上的列表描述的是现在**。它不总成立。

面板每 10 秒重读一次。这中间的十秒里，`git pull` 在终端跑完了、`git checkout` 换了分支、
`git rebase` 重写了历史——而面板上那一行还在，光标还在它上面。此时按下 `s`，stage 的是
**新**工作区里的同名文件；按下 `Commit`，提交到的是**另一个分支**。

这一批加一个校验：写操作前问一次「HEAD 还是我看到列表时那个吗」，不是就拒绝，并说清楚
发生了什么。

## 一、先说实测出来的四个事实

| 问题 | 命令 | 答案 |
|---|---|---|
| HEAD 的 sha | `git rev-parse --verify -q HEAD` | sha，exit 0；无提交时 exit 1 |
| 在哪个分支 | `git symbolic-ref -q HEAD` | `refs/heads/master`；detached 时 exit 1 |
| 能否**一个进程**同时问 | `rev-parse --show-toplevel --show-prefix --verify -q HEAD` | 三行：toplevel、prefix、**sha** |
| `--verify` 能否混用别的参数 | 不能 | 实测 `--verify -q HEAD --symbolic-full-name HEAD` 直接 exit 1，即使 HEAD 有效 |

第三条是关键：**面板已经在跑这个进程了**，第三行就是 HEAD 的 sha，现在被丢掉了
（`readGit` 里 `const [dir, prefix = "", head = ""]` 之后只用它判断「有没有提交」）。所以
拿到「列表是哪次 HEAD 的」不需要任何新进程。

第四条是个陷阱：`--verify` 要求所有参数都是 revision，混进 `--symbolic-full-name` 会让它
连有效的 HEAD 都报失败。所以分支名要单独问。

## 二、校验什么

写操作分两类，校验的内容不同：

| 操作 | 要问的 | 为什么 |
|---|---|---|
| stage / unstage / discard | **HEAD 的 sha** | 路径是相对的，HEAD 一变，同一个 `rel` 就是另一个文件 |
| commit | HEAD 的 sha **+ 分支名** | 提交落在 HEAD 上，而 detached HEAD 我们已经拒绝了（0075） |
| pull / push | **分支名 + upstream** | 网络操作以远端为准，但推错分支是另一回事 |

**只比 sha，不比 mtime、不比 refs。** sha 是 git 自己的「这个历史是什么」的答案；文件
mtime 会因为一次 `touch` 就变，refs 会因为你无关的分支变动就变。

**不比较 stage/unstage 之间的中间态。** 你 stage 一个文件，HEAD 没动，sha 不变，第二次
操作照常通过。这条校验只回答「历史有没有换」，不回答「工作区有没有变」——后者是 10 秒
刷新的事，而且每次写操作后本来就重读。

## 三、不一致时说什么

拒绝，并给下一步。三种情况文案不同：

| 情况 | 文案 |
|---|---|
| HEAD 换了（提交/重置/rebase） | `HEAD moved · the list was read at a1b2c3d · refresh to see the new one` |
| 分支换了（checkout） | `On a different branch · the list was read on master · refresh to see this one` |
| 仓库变了（`.git` 被删/换） | 交给现有的 `Not a git repository` |

**用 toast 还是错误条？** 错误条。这不是「操作失败」，是「你的操作没有开始」，而错误条
（0075/0078 修的）现在会一直留到下一次写——正好是它该待的地方。

**不自动刷新然后继续。** 一个会自动跟上的校验等于没有校验：用户以为自己 stage 了，
其实是 stage 到了刚切换过去的那个分支。拒绝是这里唯一诚实的答案。

## 四、`expect` 怎么传

不新加状态。`this.git.head` 已经是「这次列表是哪次 HEAD 的」，写操作开始时拿它和现在比：

```js
// readGit 里已经有这个值，只是丢掉了
git.head = head.trim();          // 空字符串 = 还没有提交

// 写操作前
const now = await exec("git", [...READ, "rev-parse", "--verify", "-q", "HEAD"], …);
const sha = now.code === 0 ? now.stdout.trim() : "";
if (sha !== this.git.head) throw new Error(headMoved(this.git.head, sha));
```

**空仓库也要能比。** 两边都是 `""` 就相等——`git init` 之后 stage 一个文件是合法的，
不该被一个「HEAD 不存在」的校验挡住。

**detached HEAD 是另一个问题。** 它已经由 0075 的 `symbolic-ref` 拒绝了，这里不重复；
但分支名变了（`master` → `main`）而 sha 恰好相同（两个分支指向同一个提交）时，**commit
要拒绝**——提交会落在你没看过的那个分支上。所以 commit 比 `(sha, branch)` 一对，其余
只比 sha。

## 五、不做的事

- **不做自动重读后重试。** 见第三节。
- **不做「忽略一次」按钮。** 一次性的确认框在一个 10 秒就会过期的状态上，只会教人无脑
  点掉。刷新是一个键（`r`），而且是用户自己决定什么时候。
- **不校验工作区内容。** `git status` 的结果随时会变（编辑器保存、`touch`），把它也纳入
  校验会让「我刚保存完就 stage」每次都失败。这条校验只关心历史。
- **不改 `readGit` 的进程数。** 第三行已经在那儿了。

## Verification

- `scripts/test-expect.cjs`，新增，42 项：纯函数 + 真仓库：
  - `headMoved(old, now)` 在两者相同、任一为空、都为空时的文案；
  - `branchMoved(old, now)` 只在真的不同时给文案，旧名为空不算移动；
  - 空仓库（两边都是 `""`）**不算**移动，`git init` 后能直接 stage；
  - 真仓库：reset 后拒绝、checkout 后拒绝、什么都不做时通过、两分支同一提交时
    **stage 放行而 commit 拒绝**。
- 真实面板（`herdr-app do` 探针调 `staleReason`）：
  - 什么都不动 → `loose` 和 `strict` 都返回 `""`；
  - 提交一个空提交后（面板未刷新）→ 两条都给 `HEAD moved · the list was read at 3edfc2f`；
  - 刷新后切到同一提交的另一个分支 → `loose` 为空、`strict` 给
    `On a different branch · the list was read on twin`。
- 既有 1003 个断言全过（1045 总计）；`node --check`；`install.ps1` 报 `check passed`；
  两份副本字节一致；无 `TEMP-TEST`；`herdr-app status` 报 `errors: []`。

### 实测发现的两件事

**① 给写路径加前置检查，会让所有「脚本化 git」的测试都需要知道它。** 三个测试文件同时
变红（`test-gitguard`、`test-net`、`test-gitwrite`）：它们的假 `exec` 对每个 `rev-parse`
都回答同一份数据，而新校验问的是 `rev-parse --verify -q HEAD`——一个**不同的问题**。修法
是按参数识别（`args.includes("--verify")`），不是按命令名。

**② `this.git` 在测试的 view 里可能是 `undefined`。** `staleReason` 直接读 `this.git.head`
会抛。生产代码里它总是存在，但 `?.` 是免费的，而且让这个函数能被单独测。

**③ 一个操作事故**：验证「两分支同一提交」时我跑了 `git reset --hard`，把当时**未提交**
的 `main.js` 改动全抹掉了。教训是改动要先提交再做会 reset 的验证——这一批因此分了两次
提交（WIP 先落地，测试随后）。

## What this deliberately does not do

- **No 自动刷新重试**，理由见第五节。
- **No 「仍然继续」的逃生门。** 想继续就刷新（`r`），那是同一个动作的两步，不是两个决定。
- **No 校验远端。** 网络操作自己会以远端为准（0078），多问一次只会多一个会过期的快照。
