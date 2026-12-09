# History 不该排在刷新链的最后，也不该在折叠时读

报告（issue #5）：Herdr 0.1.20、Windows 11，两个 agent 把 CPU 打到约 99% 时，Changes 页的
一次刷新要十几秒，History 总在 Working tree 之后才出现。报告里的探针测出：

| 调用 | 耗时 |
|---|---|
| `cmd /c exit`（冷启动） | 13,310 ms |
| `git --version` | 2,200 ms / 2,121 ms |
| `git log -n 301` | 2,278 ms |
| `git status`（面板同参数） | 1,294 ms |
| 2× `git --version` 并行 / 串行 | 1,949 ms / 3,287 ms |

`git log` 比 `git --version` 只多约 80 ms，所以读 301 个提交本身几乎不花时间，**耗时几乎
全是进程启动**（Defender 扫描 + CPU 打满）。同一台机器上 `cmd /c exit` 都要十几秒，说明这
不是 git 或仓库规模的问题，是系统级开销。

## 一、根因

`refresh()`（`main.js:3309`）每 10 秒一次，路径是：

```
loadFolder（纯 readdir，不起进程）
  → await readGit（rev-parse + status 并行 = 1 段，diff HEAD --numstat = 第 2 段）
    → applyChanges
      → readLog（git log = 第 3 段）
```

`readLog` 不依赖前两段的结果，却排在它们之后才**发起**；History 折叠着（`folded.history`
为 true）时它仍然每 10 秒读一次，而折叠后屏幕上只剩一个计数。在这台机器上，每多一次
`exec` 就多 1–4 秒，所以：

- History 永远最后出现；
- 折叠状态下这次 `git log` 是纯浪费，占一轮刷新的 25–30%（报告实测：跳过 log 从
  17.4 s 降到 12.2 s）。

## 二、改什么

1. **History 展开时，`readLog` 与目录/git 读同时发起。** `refresh` 在 `loadFolder` 之前
   就调用 `readLog`，把三段串行变成「log 与 git 两条并行，git 内部仍两段」。log 不读
   status、不读目录，没有依赖。
2. **History 折叠时，只有 HEAD 变了才读。** `readLog` 成功后记下 `chg.logHead`（发起读时
   `this.git.head` 的快照）和 `chg.logScopeAll`。`refresh` 在折叠状态下用
   `logIsStale()` 判断：没有 log、HEAD 与快照不同、scope 变了，才补一次读；否则跳过。
   终端里提交会移动 HEAD，计数仍然能更新；标签只改已有提交的装饰，折叠时看不见，展开时
   会重读。
3. **展开 History 的那一下补读。** 四个折叠入口（鼠标 `press`、`l`、Enter、Space）走同一
   个 `toggleFold(fold, cx)`；展开 `history` 时调 `readLog`，因为折叠期间不读，缓存可能
   落后。折叠 `history` 不读。
4. **进入 Changes 时，History 折叠就不读。** `setView("changes")` 只在 History 展开时
   随 `readChanges` 一起读 log；折叠时等展开或 HEAD 变化。
5. `RECIPE.md` 的 `Watch out` 加一条：一次 `exec` 是进程启动，在 Defender 扫描的机器上
   是 1–4 秒；10 秒刷新不能为折叠的内容起进程，History 的 log 读以 HEAD 为键。并写明
   机器侧排除 Defender（Git 目录、仓库、`~/.config/herdr-app`）才是最大收益——那是文档，
   不是代码能做的。

## 三、`logIsStale()` 的判定

```js
logIsStale() {
  if (!this.chg.log) return true;                       // 没读过
  if (this.chg.logScopeAll !== Boolean(this.logScope?.all)) return true; // scope 变了
  return this.chg.logHead !== (this.git?.head ?? "");   // HEAD 动了
}
```

`logHead` 是**发起读时**的快照，不是完成时的：log 进程看到的就是那个 HEAD。若读的过程中
来了一个提交，快照与新的 `git.head` 不同，下一轮会重读一次；反过来记完成时的 HEAD 会把
「log 没看到的新提交」误判为已读，那才是漏更新。

失败不记快照（`catch` 和 `code !== 0` 不写 `logHead`），下一轮仍会重试；失败本来就少见，
保持现有的每次重试行为。

## 四、不做什么

- **不改 `readGit` 的两段结构。** `diff HEAD --numstat` 依赖 HEAD 是否存在的答案；把它和
  status 并行会在一开始就读空仓库的 `fatal: bad revision 'HEAD'`，为省一次进程引入一条
  错误路径。报告的测量也只指向 log。
- **展开 History 时也不按 HEAD 跳过。** 展开时列表可见，标签、其他分支的提交都可能改变
  它；visible 的内容每轮都读，语义与今天一致。省的是折叠时的纯浪费。
- **不加 refs 指纹（`git for-each-ref`）。** 那是为了在折叠时发现标签变化而多加一个进程，
  与这一轮的目标相反。
- **不改 10 秒周期，不做进程池。** 进程启动成本在宿主/系统侧，mod 只能减少进程数。
- **不改 `readChanges` / `r`。** 它们只读工作树，本来就不碰 log。

## 五、已知代价

- 折叠期间新增的**标签装饰**要等展开（会重读）或 HEAD 移动才出现。折叠时看不到，展开时
  补读，所以没有任何时刻显示过期内容。
- `git.head` 仍是空仓库的 `""`：第一次读 log 得到空历史，快照 `""`，下一轮不会重复读。
- 读 log 与读 git 并行时，`logHead` 用的是上一轮的 `this.git`；若这轮 HEAD 刚变，会多读
  一次 log。这是「宁可多读一次，不可漏一次」的选择。

## 六、怎么验证

- `scripts/test-gitguard.cjs` 新增：
  - `logIsStale()`：无 log、HEAD 不同、scope 不同为 true；三者一致为 false；
  - `readLog` 成功后写入 `logHead` / `logScopeAll`，失败不写；
  - `toggleFold("history")` 展开时读、折叠时不读；
  - stub `loadFolder` / `readGit` / `readLog` / `watch` 跑 `refresh`：History 展开时
    `readLog` 在 `readGit` 完成前发起（顺序记录为 `log` 在 `git` 之前）；折叠且快照与
    HEAD 一致时不调 `readLog`；折叠但 HEAD 或 scope 变了时在 `readGit` 之后补一次。
- 真机：已装副本加 `TEMP-TEST`，包一层 `exec` 记录 `git log` 的调用次数，命令切换
  History 折叠/展开并报数。折叠后等两轮刷新（>20 s），log 调用数不增；展开后 +1；
  `herdr-app status` 是 `errors: []`。
- `node --check`、全仓测试、`install.ps1` 报 `check passed`、两份 `main.js` 字节一致、
  `RECIPE.md` 仍低于 64 KB、无 `TEMP-TEST`。
