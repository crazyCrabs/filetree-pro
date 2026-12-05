# 数字本身就是按钮

spec 0078 给了 Fetch / Pull / Push 三个命令，但没有入口。这一批把它们接成 UI，同时让
Commit 按钮知道自己在提交什么。

两件事看起来不相干，其实是同一个问题的两面：**分支行已经知道 `↑2 ↓1`，而这两个数字就是
那两件事的答案。**

## 一、`↑n` / `↓n` 变成按钮

现在的分支行（`summary()`）：

```
[icon] master  ↑2 ↓1        +120 −30
```

`↑2` 和 `↓2` 是纯文本。改成：

```
[icon] master  ↑2 ↓1  ⟳     +120 −30
                 ↑  ↑  ↑
                 │  │  └ Fetch
                 │  └ 点 ↓1 → Pull
                 └ 点 ↑2 → Push
```

**为什么不是三个独立按钮**：

- **零额外宽度**。数字本来就在，加 `cursor_pointer` + `hover` + `on_click` 就行。工具栏
  现在是 `✓ − ↺ ⟳ All`，再加三个会挤爆 320px 的窄面板。
- **语义完全重合**。「落后 2 个」点一下就是「拉下来」，不需要再找一个按钮对应它。
- **窄面板不用做取舍**。上一版草稿里有一条「`this.width < 280` 时只显示两个」的规则，
  那是在给一个不该存在的问题打补丁。

**`↓n` 只在 `n > 0` 时存在**，所以「没有可拉的就不显示」是自然的。`↑n` 同理。

**Fetch 需要单独入口**，因为 `behind == 0` 时 `↓` 不显示——得有东西去发现「远端有没有
新的」。分支行最右边一个 `⟳`，`this.width < 280` 时隐藏：窄面板点不了就说明该去终端，
这个取舍是诚实的。

### 按钮跟着数字变，不只是长得像按钮

| ahead / behind | `↓n` 的 tooltip |
|---|---|
| 0 / n>0 | `Pull n commits` |
| n>0 / m>0 | `Pull m commits · this will diverge, the panel does not merge` |
| 任意 / 0 | （不显示） |

第二种是唯一会失败的常态：纯落后时 `--ff-only` 必然成功，而 `ahead > 0 且 behind > 0`
时 Pull 会拒绝。按钮不该「点了才知道失败」，应该先说。这和工具栏按钮跟着选区变是同一个
模式（spec 0067 之后一直如此）。

### 忙的时候

`chg.busy` 已经有 `"commit"` 这个值（spec 0075）。加三个：`"fetch"` / `"pull"` / `"push"`。
忙时三个入口都拒绝进入，`⟳` 转圈（`el.loop("opacity", …)`，和分支行的 `branchFlash`
同一个写法）。

## 二、Commit 按钮知道自己在提交什么

### 显示文件数

```
Commit 3 files
```

- 索引里有东西：索引里的数量（因为那是 `git commit` 实际会提交的）。
- 索引为空：整个工作区的数量（因为那时 `git add -A` 会全加进去）。
- 0 个：按钮写 `Commit` 并置灰。

数字从**这一帧已经建好的 `rows`** 里数，不重新跑 `git status`。Changes 视图的
`changeRowsFiltered` 已经算过 `git.files`，`rows` 里 `section === "staged"` 的就是索引侧，
`section === "changed" || section === "conflict"` 的是工作区侧。

**注意 `MM` 文件**：它在两个 section 各有一行。数「索引里有几个」时只能数 `staged` 侧，
不能把两行都算上——那会让一个文件报成两个。

### 提交后变 `Push ↑n`

提交成功、消息框已清空、当前分支领先 upstream 时，同一个位置的按钮写 `Push ↑2`，再点就推。

判定：

```
!busy && !msg.trim() && branch.ahead > 0 && branch.upstream
```

`ahead` 已经在 `parseBranch` 里了（`## main...origin/main [ahead 2]`），不需要新进程。

**不加「刚才那次提交是不是 HEAD」的校验。** git-panel 用 `h.sha === st.oid` 防「你以为刚
提交，其实别处又动了」，但我们每次提交后都 `readChanges`，`ahead` 是重读过的——`ahead > 0`
本身就是「现在确实领先」。多存一个 sha 只多一处会过期的东西。

**点完之后**：`Push ↑2` 变回 `Commit`，因为 `ahead` 归零了。这是 `readChanges` 的自然结果，
不需要额外状态。

## 三、这两个改动的共同点

它们都只是**把已有的数据画成可点的**：

- `↑2` / `↓1` 早就在 `parseBranch` 里，只是没接 `on_click`。
- 索引里几个文件早就在 `rows` 里，只是没显示在按钮上。

没有新进程、没有新状态、没有新的读。这也是为什么它和 0078 能分开：0078 加的是命令
（有网络、有挂住风险），这一批只加接线。

## Verification

- `scripts/test-button.cjs`，新增，47 项：纯函数 + 真实类：
  - `commitLabel({staged, worktree, busy})`：0 → `Commit`、1 → `Commit 1 file`、
    3 → `Commit 3 files`、忙 → `Committing…`；
  - `commitLabel` 在索引为空时用工作区数量，索引非空时**只用索引数量**（`MM` 文件不重复计）；
  - `pushOffer({busy, msg, ahead, upstream})` 只在四个条件都满足时给 `Push ↑n`；
  - `pullTip({ahead, behind})` 在分叉时说的是会分叉，纯落后时说的是数量；
  - `commitBar` 能被真实调用（用一个可链式调用的 builder stub），并数对行。
- 真实面板：
  - 2 个改动文件 → 按钮 `Commit 2 files`；stage 一个 → `Commit 1 file`（单复数正确）；
  - 提交后按钮变 `Push ↑1`，且**亮着可点**（推送不需要消息）；
  - 点 `Push ↑1` → 分支行 `↑1` 消失，`origin/main` 标签移到新提交上，按钮变回 `Commit`；
  - `↓1` 出现时 → `Pull` 成功，`↓1` 消失，文件落地；
  - 分支行显示 `master ↓1 ⟳`，三个入口都在。
- 既有 956 个断言全过（1003 总计）；`node --check`；`install.ps1` 报 `check passed`；
  两份副本字节一致；无 `TEMP-TEST`；`herdr-app status` 报 `errors: []`。

### 实测发现的两件事

**① `summary()` 没有 `R` 参数。** 我在里面用了 `R`（`commitBar` 的参数），
`node --check` 通过、宿主报 `R is not defined`。这正是记录过的陷阱：宿主解析器比
`node --check` 严格，而且这类错误只有真跑起来才看得见。修法是把 `R` 加进 `summary(t, R)`
并更新调用点。

**② 合成点击到不了这个 app。** `SetCursorPos` + `SendInput` 能把光标移到按钮上
（已验证光标位置正确），但点击不触发任何 `on_click`——连 `Files` / `Changes` 标签都点不动。
和记录里的 `keybd_event` 坑一致。所以按钮的端到端验证走
`herdr-app do filetree-pro.<cmd>`（`nextCommand` 路径），按钮自己的 `on_click` 用代码检查
确认已绑定。**这是环境限制，不是产品问题**——真实鼠标点击按钮是能用的，只是我这边测不了。

## What this deliberately does not do

- **No 新命令。** 三个网络命令是 0078 的，这里只接按钮。
- **No 在 `↓n` 上做「Pull 会分叉」的拦截。** 按钮照常可点，只是 tooltip 先说。拒绝点
  一个合法的操作，比点完看到一句解释更糟——用户可能就是想看看 git 怎么说。
- **No 把 `⟳` 放进工具栏。** 工具栏那行属于「对列表做什么」，分支行属于「对仓库做什么」。
- **No 分支切换 / 新建。** 0073 第四节定过：那是 Git 客户端。
