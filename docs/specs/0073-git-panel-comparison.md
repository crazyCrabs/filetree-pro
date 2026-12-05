# Git 面板对比：`filetree-pro` 的 Changes vs. `herdr-powertools/git-panel`

对比对象：[stefanoginella/herdr-powertools · packages/git-panel](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/git-panel)
（`main`，13 个模块 2,801 行）。我们这边：`mods/filetree-pro/main.js` 的 Changes 视图。

结论先说：**它的面板比我们宽一整个类别，但它的三条「写操作安全」规则我们一条都没有**，
其中两条我在本机用真实 git 复现成了 bug。

---

## 一、能力矩阵

| 能力 | git-panel | 我们 | 说明 |
|---|---|---|---|
| 工作区 staged/unstaged 列表 | ✅ 分两段 | ✅ 按 index 侧分行 | 平手 |
| 单文件 diff | ✅ 独立 Git Diff 包 | ✅ 内置双栏/内联 | **我们更好**（不用装第二个包） |
| Stage / Unstage 单文件 | ✅ 行内悬停按钮 | ✅ 键 + 批量 | 平手 |
| Stage all / Unstage all | ✅ 段头按钮 | ⚠️ 只能全选再按 | 我们有 `Ctrl+A`，但没专门按钮 |
| Commit | ✅ 多行 Textarea + `Cmd+Enter` | ⚠️ 单行 Input + `Enter` | **它是多行**（subject+body） |
| Commit 按钮带文件数 | ✅ `Commit 3 files` / `Commit all (3)` | ❌ 只有 `Commit` | 容易误以为没选中 |
| 提交后按钮变 Push | ✅ `Push ↑2` | ❌ 无 | 见下文「最值得抄的一个」 |
| Commit 草稿持久化 | ✅ 每 machine+worktree | ❌ 切视图即丢 | **真丢数据**，见下文 |
| Discard 可恢复 | ✅ 存成 stash | ⚠️ 仅 untracked 进回收站 | **tracked 的 discard 不可恢复** |
| Discard All | ✅ 含「也删未跟踪」勾选 | ❌ 无 | |
| Fetch / Pull / Push | ✅ 带头部按钮 + ahead/behind 数字 | ❌ 完全没有 | 我们只能读，不能同步 |
| 分支切换 | ✅ 选择器 + 名称过滤 + 方向键 | ❌ 无 | |
| 分支新建 / 删除 | ✅ | ❌ | |
| Tag 新建 / 删除 / 推送 | ✅ | ❌ | |
| Stash 列表 / apply / pop / drop | ✅ | ❌ | |
| Refs 视图（分支/远程/tag/stash 分组） | ✅ 可折叠 | ❌ | |
| 多仓库切换（同一文件夹下多个 checkout） | ✅ 顶部 chip 条 | ⚠️ 只按行着色（spec 0059） | 我们是「看得见」，它是「能切」 |
| 操作前 recheck HEAD/refs | ✅ `expect` 机制 | ❌ | **安全**，见下文 |
| 检测 merge/rebase/cherry-pick 进行中 | ✅ 拒绝写操作 | ❌ | **安全** |
| 冲突文件禁止批量 stage/commit | ✅ `ls-files --unmerged` | ❌ | **安全** |
| `--literal-pathspecs` | ✅ 所有写操作 | ❌ | **真 bug**，见下文 |
| 网络操作禁交互式密码提示 | ✅ `GIT_TERMINAL_PROMPT=0` | ❌ | 我们没网络操作，暂无影响 |
| Git 错误信息去噪（去掉 `hint:`） | ✅ | ❌ 原样拼接 stderr | 报错可读性差 |
| 失败 CI 运行查看 / 日志 | ✅ `gh` 集成 | ❌ | 范围外，不建议做 |
| AI 写 commit message | ✅ claude/codex CLI | ❌ | 可选，见建议 5 |
| 历史图（lane graph） | ✅ Graph 视图 | ✅ 我们更好（Git Graph 几何 + 12 色） | **我们更好** |
| 提交详情（作者/时间/正文） | ✅ | ✅ | 平手 |
| 历史分页 | ✅ 1,000 一批 | ✅ 300 一批 | 平手 |
| 面板隐藏时暂停读取 | ✅ `shows()` | ❌ 10 秒定时器常驻 | 轻微耗电 |
| 测试 | 4 个 `.test.mjs`（discard/drafts/worktree） | 16 个 `.cjs`，735 断言 | **我们更好** |

---

## 二、三条安全规则，我们一条都没有（其中两条是真 bug）

它的 `ops.js` 开头有一段注释，把「菜单/对话框是短命副本，所以写操作必须走 shared 请求，
并且带 `expect`」讲得很清楚。这套设计里最有价值的是**写操作前重新校验**，而我们有三个洞。

### 洞 1：`restore --staged` 在空仓库里直接失败（已复现）

我们 `gitAct` 的 unstage 分支：

```js
const args = kind === "stage" ? ["add", "--", r.rel] : ["restore", "--staged", "--", r.rel];
```

实测（`git init` 后 `git add a.txt`，还没有任何 commit）：

```
$ git restore --staged -- a.txt
fatal: could not resolve 'HEAD'        # exit 128
$ git reset -q -- a.txt
                                       # exit 0
```

也就是说：**刚 `git init`、还没第一次提交的仓库里，我们的 Unstage 按钮是坏的**。
它的注释专门写了这件事——「`reset` and not `restore --staged`: it also works before the
first commit」。这一条改一行就能修。

### 洞 2：文件名带 `[` 或 `*` 时，stage 会误伤同目录其他文件（已复现）

所有写操作都没加 `--literal-pathspecs`。git 把参数当 **pathspec** 解析，`[1]` 是字符类。

实测，仓库里同时有 `a[1].txt` 和 `a1.txt`，两个都改过，只 stage `a[1].txt`：

```
$ git add -- 'a[1].txt'
$ git status --porcelain
M  a1.txt          ← 被一起暂存了
M  a[1].txt

$ git --literal-pathspecs add -- 'a[1].txt'
$ git status --porcelain
 M a1.txt          ← 没有动
M  a[1].txt
```

`*` 同理（`star*.txt` 会把 `star1.txt` 一起暂存）。这类文件名在 JS/Python 项目里不常见，
但**测试夹具、模板、`[slug]` 路由**（Next.js 的 `app/blog/[slug]/page.tsx`！）到处都是。
Next.js 项目里 stage 一个动态路由文件会顺手 stage 一堆兄弟文件，这是会真的提交错的。
`--literal-pathspecs` 要加在**写操作**上（add / reset / checkout / rm），读操作（diff / status）不影响。

### 洞 3：`discard` 不可恢复，而 README 暗示它可以

README 写的是「**Discard** 是破坏性的那个：tracked 文件回到上次提交，untracked 进回收站，
所以**总有办法回去**」。

但实测我们的 tracked discard 走的是：

```js
await exec("git", [...READ, "checkout", "HEAD", "--", it.rel], ...);
```

对一个 `MM`（staged + 又改过）的文件，`checkout HEAD --` 会把**工作区和索引一起清掉**：

```
status before: [MM f.txt]
$ git checkout HEAD -- f.txt
status after:  []
```

内容是回不来的——没有 stash、没有回收站、`Ctrl+Z` 的 undo 槽也只记 delete/move/rename
（`kind: "trash" | "move"`，没有 `"git"`）。README 的「总有办法回去」对 untracked 成立，
对 tracked **不成立**。它那边是 `git stash push --include-untracked -m "Discarded: <path>" -- <path>`，
并且注释说明了为什么不用 `--keep-index`（那个 stash 再 apply 会冲突）。

---

## 三、最值得抄的一个：提交后按钮变 Push

它 `work()` 里这段：

```js
const offering = Boolean(this.offer && !this.message.trim() && to && h && h.sha === st.oid
                         && (st.ahead > 0 || to.track) && !this.state);
```

意思是：**刚提交完、消息框已清空、当前分支确实领先了**，那么那个 `Commit` 按钮原地变成
`Push ↑2`。再点就推上去。`h.sha === st.oid` 这一条是防止「你以为刚提交，其实别处又动了」。

这是一个真正减少步骤的设计：commit → 清空消息框 → 同一个位置的按钮 → push。
它没有额外占一行，也不需要在别处找「同步」按钮。

我们连 push 都没有，所以先补 push，再补这个按钮变形。

---

## 四、它做对了、但我们可以不抄的

- **Refs 视图 / tag / stash / 分支新建删除**：这是「Git 客户端」，不是「Changes 面板」。
  我们的定位是「树旁边的变更列表 + diff」，做全套 refs 会把 5,191 行代码变成 8,000 行。
- **`gh` 集成 / CI 日志查看**：需要 `gh` 已登录、需要网络、需要新依赖。范围外。
- **AI 写 commit message**：`claude -p` / `codex exec` 把 diff 发到 provider。隐私上要用户
  明确同意，且我们已有 `@` 发送给 agent 的通道，可以复用而不新开一条。
- **多仓库 chip 条**：我们 spec 0059 已经做了「嵌套仓库按行着色」，够用。它那个 chip 条
  是「同一文件夹下并列多个 checkout 时切换视角」，是另一种产品假设（monorepo 工作区）。

---

## 五、它明显比我们弱的地方

- **diff 要装第二个包**。它的 RECIPE 明说「Install the **Git Diff** package for file diffs」。
  我们内置双栏 + 内联，还带 `SPLIT_MIN = 560` 的宽度自适应和手画滚动条。
- **历史图**。它的 `graphRow` 是简化的 lane 绘制；我们按 spec 0021 用的是 Git Graph 的
  实测几何（`LANE_W=16`、`NODE_R=4`、12 色、merge 曲线），还带 author 首字母圆片。
- **测试**。它 4 个测试文件、约 20 个断言，只覆盖 discard/drafts/worktree 的纯函数；
  我们 735 个断言，覆盖编辑命令、泳道几何、状态解析、复制、缩进等。
- **Windows**。它的 `probe`/`below` 全是 `sh -c` + `find`，在 Windows 上跑不了；
  我们两条路径都支持（`walkNative` + PowerShell 回退）。

---

## 六、建议的改进顺序（按「真 bug → 明显收益 → 锦上添花」）

| # | 改动 | 成本 | 收益 |
|---|---|---|---|
| 1 | unstage 改 `git reset -q --` | 1 行 | 修好空仓库里的 Unstage |
| 2 | 所有写操作加 `--literal-pathspecs` | ~6 处 | 修好 `[slug]` 类文件名的误伤 |
| 3 | discard 改成 `stash push --include-untracked -m "Discarded: <path>" -- <path>` | ~15 行 | 让 tracked discard 真正可恢复，README 不再说谎 |
| 4 | Commit 草稿按 `root+on` 存 localStorage | ~20 行 | 切视图/切文件夹不再丢正在写的消息 |
| 5 | Commit 按钮显示文件数 + 提交后变 `Push ↑n` | ~30 行 | 少一步，且知道提交了几个文件 |
| 6 | 写操作前 recheck：`symbolic-ref HEAD` + 进行中状态（MERGE_HEAD 等） | ~25 行 | 挡住「提交到别的分支」「merge 中误提交」 |
| 7 | git 报错去掉 `hint:` 行并提取 `fatal:`/`error:` | ~8 行 | 报错从 6 行变 1 行 |
| 8 | Fetch/Pull/Push 三个按钮 | ~80 行 | 补上「读得到但同步不了」的缺口 |
| 9 | 面板不可见时暂停 10 秒定时器 | ~10 行 | 轻微省电，避免后台跑 git |

1–3 是 bug，建议立刻做。4–5 是体验，6–7 是安全网，8 是新能力，9 是优化。

第 8 项要新开 spec，因为它引入网络、超时、认证失败、非 fast-forward 拒绝等一整串状态；
前 7 项都可以并进一个 spec。
