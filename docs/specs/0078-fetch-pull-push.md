# Fetch / Pull / Push：面板读得到，但同步不了

Changes 视图能告诉你落后几个提交（`↓n`），却没有任何入口能把它拿下来。这一批补上三个
网络命令。

**这一批最危险的不是功能，是挂住。** 实测：仓库配了 credential helper（本机是
`manager`，即 Git Credential Manager），远端返回 401 时 `git fetch` 会**弹出 GUI 登录窗
并一直等**，20 秒超时都杀不掉。面板是 GUI，没有终端可给；用户看到的只是一个转圈的按钮。

按钮怎么摆、Commit 按钮怎么变形，是 spec 0079 的事。**这里只做命令本身**，用
`herdr-app do filetree-pro.fetch` 就能验，不依赖任何新 UI。

## 一、先说实测出来的九个事实

写这份 spec 之前，每一条都在本机跑过，不是推测。

| 场景 | 命令 | exit | 输出在哪 |
|---|---|---|---|
| 没有 remote | `git fetch` | **0** | 什么都不打印 |
| 没有 upstream | `git push` | 128 | stderr，`fatal: The current branch master has no upstream branch` |
| 非 fast-forward | `git push` | **1** | stderr，`! [rejected] master -> master (fetch first)` |
| 已经最新 | `git push` | 0 | **stderr**，`Everything up-to-date` |
| 正常推送 | `git push` | 0 | **stderr**，`To … / a1b2c3..d4e5f6 master -> master` |
| 分叉 | `git pull --ff-only` | 128 | stderr，`hint: Diverging branches can't be fast-forwarded` |
| 脏工作区会覆盖 | `git pull --ff-only` | 1 | stderr，`error: Your local changes … would be overwritten` |
| 已经最新 | `git pull --ff-only` | 0 | **stdout**，`Already up to date.` |
| 401 + GCM | `git fetch` | **挂住** | 20 秒超时都没返回 |

四个结论直接决定实现：

1. **`git fetch` 在没有 remote 时 exit 0 且不输出**。所以「fetch 成功」不等于「有东西可拿」，
   而且一个没有 remote 的仓库按 Fetch 会看起来什么都没发生。必须先问 `git remote`。
2. **`git push` 把成功也写在 stderr**（`Everything up-to-date`、`To …`）。判断成败只能看
   `code`，不能看哪个流有内容——这条和 `git commit` 的惯例相反。
3. **非 fast-forward 是 exit 1，不是 128**。而 `pull --ff-only` 分叉是 128。同一类失败，
   两种退出码，所以不能按码分支，只能按 git 说的话分支。
4. **401 会挂住**，`GIT_TERMINAL_PROMPT=0` 挡不住 GCM。下面单独一节。

## 二、挂住：`credential.interactive=false` 才是答案

实测四种写法，对着一个返回 401 的本地服务器 + 本机真实配置（`credential.helper=manager`）：

| 写法 | 结果 |
|---|---|
| 什么都不加 | **挂住**，20 秒超时，`warning: TLS certificate verification has been disabled` 之后没有下文 |
| `GIT_TERMINAL_PROMPT=0` | **仍然挂住**——那个变量只管终端提示，GCM 是 GUI 程序，不看它 |
| `GIT_ASKPASS=true` | 对连接被拒有效，对 401 没测出差别 |
| **`-c credential.interactive=false`** | **128，约 1 秒**，`fatal: Cannot prompt because user interactivity has been disabled.` |

所以三个网络命令都带 `-c credential.interactive=false`。这是 git 2.40+ 的选项，本机
2.55 支持（`git help -c` 里有）。

**它拦不住的**：已经缓存好的凭据照常使用。这个选项说的是「需要交互时不要弹窗」，不是
「不要认证」——所以正常的、凭据已配置的推送不受影响。

再加两层保险，因为「挂住」是最坏的失败形态：

- `exec(..., { timeout: 20000 })`。宿主默认 30 秒、上限 10 分钟。网络操作给 20 秒：比任何
  一次正常的 fetch/push 都长（实测本机 1.4–2.3 秒），比用户愿意等一个按钮的时间短。
- 一个 `busy` 状态贯穿全程，三个命令在忙时都拒绝再次进入。

**不做重试。** 一次失败就是一次失败；自动重试会让「点一下等 20 秒」变成「点一下等 60 秒」。

## 三、三个命令，各自的语义

三个都是 `net(kind, cx)` 的 `kind`，共用同一个 busy 锁和同一条错误路径。

### Fetch

```
git -c credential.interactive=false fetch --prune --no-tags <remote>
```

- **有 upstream 就用 upstream 的 remote**，没有就用唯一的 remote，多于一个时按名字取
  `origin`（没有 `origin` 就取第一个）。实测 `git remote` 的输出是配置顺序。
- `--prune` 删掉远端已删的分支的 tracking ref，否则 `↓n` 会永远指着不存在的东西。
- `--no-tags`：tag 不是这个面板显示的东西（`--tags` 只在历史里用），拉下来只是让 refs 变多。
- 成功后**重读 git**，让 `↑n`/`↓n` 跟着变。这就是 Fetch 的全部价值：不是搬文件，是把
  那两个数字变准。

### Pull

```
git -c credential.interactive=false pull --ff-only <remote> <branch>
```

**只做 fast-forward，永远不 merge。** 理由：

- 一个「Pull」如果在背后做 merge，冲突了就得在面板里解决冲突——那是编辑器的事，
  而且面板的 diff 对冲突文件曾经是错的（spec 0077）。
- 分叉时 git 自己会说 `hint: Diverging branches can't be fast-forwarded`，我们把这句
  转给用户，并说明「面板不做 merge，请用终端」。
- 脏工作区会被 git 自己挡住（`error: Your local changes … would be overwritten`，exit 1），
  不需要我们先检查——**但要说清楚是哪个文件**，那句话的下一行就有文件名。

`--ff-only` 还有一个好处：它是幂等的。已经最新时 exit 0、`Already up to date.`，按几次都
没有副作用。

### Push

```
git -c credential.interactive=false push [--set-upstream] <remote> <branch>
```

**没有 upstream 时自动建立。** 实测 `git push` 在没有 upstream 时 exit 128 并教用户跑
`git push --set-upstream origin master`。那个提示对一个终端用户是好的，对一个按了命令的人
是死路——面板知道 remote 和 branch，直接带上 `--set-upstream` 就行。

但**只在「没有 upstream」时加**。已经有 upstream 时再加 `-u` 会改写跟踪配置，而用户可能
故意让它跟踪另一个分支（`git branch -u other/main`）。

### 入口：三个命令，先不做按钮

按 spec 0054 的模式，三个都注册成命令，同时进 `nextCommand` 分支和 `mod.json` 的
`palette`：

```js
else if (c === "fetch") this.net("fetch", cx);
else if (c === "pull") this.net("pull", cx);
else if (c === "push") this.net("push", cx);
```

这样 `herdr-app do filetree-pro.fetch` 就能验，不依赖新 UI；`keys.json` 也可以随时绑键。
**0079 才把它们接成按钮。**

注意 `palette` 的已知限制（spec 0054 记过）：`frame/palette` 在启动时读一次
`mods/*/mod.json` 并缓存，所以 `app.restart` 不会重新读到新条目。命令本身走
`nextCommand`，不受影响——验的时候用 `herdr-app do`。

## 四、错误怎么显示

复用 spec 0075 的错误条（列表上方那一行）。三个操作失败时写 `chg.error`。

**实测推翻了这里原来的两处假设**，所以不是简单的 `gitWords`：

- **非 fast-forward 的 push**：`gitWords` 偏好 `error:` 行，而那是 `error: failed to push some
  refs to 'C:/…'`——只说了我们已知的 remote 名字。真正有信息的是上一行
  `! [rejected]  master -> master (fetch first)`。所以 `pushWords` 单独找 `[rejected]` 行，
  取括号里的原因，写成 `Push rejected · fetch first`。
- **分叉的 pull**：git 的 `fatal:` 是 `Not possible to fast-forward, aborting.`——正确但不说
  为什么。原因在 `hint: Diverging branches can't be fast-forwarded` 里，而 `gitWords` 按
  设计丢掉 `hint:`。所以 `pullWords` 单独认这句，写成
  `Diverging branches can't be fast-forwarded · the panel does not merge`。
- **脏工作区的 pull**：`error:` 行的下一行才是文件名（实测是 `\tf.txt`、`\tg.txt`，缩进是
  tab）。`gitWords` 停在 verdict 上，文件名会丢。`pullWords` 把它接回来：
  `error: Your local changes … would be overwritten by merge: (f.txt, g.txt)`。
  停止条件是「不再有缩进行」——`Please commit your changes…` 顶格，所以不会被误当成文件名。

- **401**：`fatal: Cannot prompt because user interactivity has been disabled.`——够清楚，
  但补一句：`Configure credentials in a terminal, then try again`（`netHelp`）。
- **没有 remote**：不跑 git，直接说 `No remote configured`。**这一条是必须的**，因为
  `git fetch` 在这种情况下 exit 0 且不输出（见第一节），不说就会像没反应。
- **detached HEAD**：在跑任何进程之前拒绝，`Detached HEAD · check out a branch first`。

### 错误条必须活过下一次刷新（实测发现）

`applyChanges()` 原来无条件写 `error: null`，而 `readChanges` 每次都调它——所以**任何错误
最多活 10 秒**，正好是还没被读到的那一刻。这是 0075 的回归，在网络命令上尤其致命：一条
20 秒的命令，用户是回头看结果的。

还有第二个清错误的地方，是 `readLog`：它在成功时也写 `error: null`，而 Changes 视图每次
刷新都重读 log。两个都改成「读只报自己的失败，不清别人的」。

改法：**读不清错误，只有下一次写清。** `applyChanges` 和 `readLog` 都不再动 `error`；
四个写路径（stage/unstage/discard、commit、net）各自在开始时写 `error: null`，所以成功
一次就自然清掉。

### 跨面板：同一个仓库一次只跑一个命令（实测发现）

面板开两份时（布局里那份 + split 出来的一份），一条命令会**同时到达两个实例**，各有各的
`chg.busy`，于是同一个仓库被并发 pull 两次，git 答：

```
fatal: Cannot fast-forward to multiple branches.
```

单独跑每一条都成功（实测）。所以 claim 放在 `shared("filetree.net")` 里，带 `{root, on, at}`：
不同仓库、不同机器互不阻塞；`NET_LOCK_FOR = 60 s` 比 20 秒超时长，被杀掉的命令留下的 claim
会在窗口后失效。拒绝时说的是
`Pull already running in another panel`，不是静默丢弃。

**成功也要说一声**，因为网络操作有等待，静默会让人以为没生效：

- Fetch：`Fetched · ↓2 ↑0`，或已经最新时 `Fetched · already up to date`。
- Pull：`Pulled 3 commits`——数字取自**命令之前**的 `behind`（fast-forward 正好移动那么多）。
- Push：`Pushed 2 commits`——取自**命令之前**的 `ahead`。

数字不用再跑一次 `rev-list --count`：`behind`/`ahead` 已经在 `parseBranch` 里，而一个只在
toast 里出现的数字不值得一个进程，算错了比不显示更糟。

用 `notify`（toast），不是错误条——错误条是失败的地方。

## 五、不做的事

- **不做 merge / rebase pull。** 见第三节。分叉时告诉用户去终端。
- **不做 force push。** 一个能改写远端历史的东西，不该顺手做出来。
- **不做 tag / branch 管理。** 0073 第四节已经定过：那是 Git 客户端，不是 Changes 面板。
- **不做自动 fetch。** 10 秒定时器里加一个网络请求，会让离线时每 10 秒弹一次错误。Fetch
  必须是用户要的。
- **不重试、不退避。** 见第二节。
- **不显示进度。** `git push` 的进度条在 stderr 里用 `\r` 刷新，`exec` 一次性收完才有输出，
  拿不到实时进度。一个转圈的状态比一个不动的百分比诚实。
- **不在 Pull 里 stash 脏改动。** `git pull --ff-only` 被脏工作区挡住时，面板可以说
  「先提交或 stash」，但不能替用户 stash——那会让他的一半改动从眼前消失，而 undo 槽只有
  一格（spec 0055）。
- **不设 `push.autoSetupRemote`。** 那个配置会让所有分支自动建立 upstream，是用户的选择，
  不是面板该替他改的配置。

## Verification

- `scripts/test-net.cjs`，新增，92 项，纯函数 + 参数断言 + 真仓库：
  - `netArgs(kind, {remote, branch, upstream})` 对 fetch/pull/push 各给出正确参数；
  - 三个命令都带 `-c credential.interactive=false`，且它是前两个参数；
  - 有 upstream 时不带 `--set-upstream`，没有时带；
  - `remoteOf(remotes, upstream)` 在 0/1/多个 remote 时选对，且 `team/fork` 不被 `team` 遮蔽；
  - `pullWords` 在脏工作区失败时**保留了文件名**、在分叉时说「不会 merge」；
  - `pushWords` 取 `[rejected]` 行而不是无用的 `error: failed to push some refs`；
  - 没有 remote 时 `net` 只跑 `git remote`，不跑 `git fetch`；
  - detached HEAD 一个进程都不跑；
  - 真仓库：push 后 `ahead` 归零且 bare 远端前进；fetch 后 `behind` 变 1；pull 后变回 0 且
    文件内容更新；分叉 pull 拒绝且 HEAD 未动；脏工作区 pull 拒绝且文件未被覆盖。
- 真实仓库（本地 bare 作为远端，不走网络）：
  - 推一个新提交 → `ahead` 变 0，`origin/master` 前进；
  - 在另一个 clone 里提交并推 → 本地 `behind` 变 1，Fetch 后 `↓1` 出现；
  - 分叉 → Pull 拒绝，`chg.error` 含 `Diverging`，且**本地分支没被改**；
  - 脏工作区 → Pull 拒绝，错误里含文件名，文件内容没变。
- **挂住那条必须实测**：对着 401 服务器跑一次带 `credential.interactive=false` 的 fetch，
  断言 **3 秒内返回且 exit 128**（对照：不加这个选项 20 秒超时）。实测本机 571 ms。

  **测试自身的坑**：`spawnSync` 会阻塞事件循环，同进程里的 HTTP server 永远无法应答，于是
  被测的 fetch 等一个没人接受的连接——看起来像产品挂住，其实是测试挂住了自己。必须用异步
  `spawn` + `on("close")`。
- 真实面板：`herdr-app do filetree-pro.fetch` / `.pull` / `.push` 各跑一次，看
  `chg.error` 和 `↑n`/`↓n` 的变化。
- 既有 842 个断言全过；`node --check`；`install.ps1` 报 `check passed`；两份副本字节一致；
  无 `TEMP-TEST`；`herdr-app status` 报 `errors: []`。

## What this deliberately does not do

- **No 按钮。** 那是 spec 0079。这里只到命令为止，所以验起来不依赖任何新 UI。
- **No 进度条**，理由见第五节。
- **No force / no `--tags` / no 自动 fetch**，同上。
- **No `expect` 机制**（0073 第 6 项的另一半）：Pull/Push 之前不校验「你看到的 HEAD 还是
  不是现在这个」。网络操作本身就以远端为准，多一层快照只会多一处会过期的东西。
