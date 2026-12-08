# 新建文件的编辑器要晚一帧再建

报告（issue #4）：Herdr 0.1.20，从 Files 新建文件，文件写进磁盘，面板顶部出现红条：

```
This view could not be re-rendered; showing the last version that worked
EditorState.new() cannot run during render; create state in init() or in an event
```

新标签不出现，面板停在上一帧；`herdr-app status` 仍是 `errors: []`。这不是加载错误，是宿主
拒绝绘制。

## 一、根因

`f23aa2f`（spec 0086）把 `revealCreated()` 的编辑器构建从 `open()` 的异步回调挪进了当前帧，
理由是要赶在重挂载之前建好，避免旧挂载把新挂载的编辑器写坏。但宿主的规则比 0086 当时假设的
更严：**绘制一帧时不能创建 `EditorState`**，和 `cx.notify()`、`release()` 是同一条规则
（spec 0060）。链路上每一环都在 render 里：

```
render() 的 shared.created
  → revealCreated()
    → buildEditor()
      → EditorState.new()
```

`revealCreated` 里的注释「`EditorState.new` does not touch the host」是错的。宿主的错误信息
说得很直接：state 要在 `init()` 或事件里建。

## 二、改什么

1. 新增 `readCreated(cx)`：在 render 里读 `${NAME}.created`，只做「记下这个 n」和
   `cx.timer.after(0, …)`；回调里先查 `mountId === globalThis.__filetreeMount`，再查
   `made.root === this.root`，然后才调 `revealCreated`。
2. `render()` 的 created 块改成调用 `readCreated(cx)`。
3. `revealCreated` 保持同步，测试仍然可以直接调它；只改掉「in this frame」和「does not
   touch the host」两段注释，写明调用方已经延后一帧并检查过挂载。
4. `RECIPE.md` 的 `Watch out` 加一条：`EditorState.new` 在 render 里会被拒，建 state 要么在
   `init`，要么用 `timer.after(0)` 推到下一帧；`docs/specs/0086` 加一段后记指向本 spec。
5. `scripts/test-tabs.cjs` 加 8c：render 帧只排定时器、不调 `revealCreated`；定时器在当前
   挂载下才 reveal；旧挂载和换文件夹都拒绝；同一个 n 只排一次；`root` 还是 `null` 时先不
   消费事件。

## 三、为什么整段延后，而不是只延后 `buildEditor`

`revealCreated` 不只建编辑器：它还调 `setView("tree", cx)`，而 `setView` 末尾有
`cx.notify()`。从 Changes 视图新建文件时，那一行同样会被宿主拒绝。只把 `buildEditor` 挪走
会留下第二个同规则的坑；整段延后只有一个路径、一个上下文，也更容易测。

## 四、0ms 窗口里换挂载怎么办

`timer.after(0)` 是同一挂载的下一帧，不跨 `await`；挂载判断和 0086 给 `current()` 加的是
同一个。若真在 0ms 窗口里换挂载，旧副本的回调被拒绝，新副本的 `seenCreated` 已经把这个 n
当作「挂载前的事件」记下，这一次 reveal 就丢了——文件在磁盘上，标签要手动再开。这个代价比
「整帧失败、面板停在上一帧」小，也比为了补它引入跨挂载 pending 队列简单；如果以后真的观察到
这个窗口，再单独写一条 spec。

## 五、不做什么

- **不改 `open()` / `buildEditor()` / `current()`。** 0086 的挂载归属修复本身是对的，问题只在
  「在同一帧里建」。
- **不回退到 `open()` 的异步回调里建。** 那正是 #2 的旧挂载覆盖问题。
- **不在 render 里做「先加标签、下一帧再建编辑器」的两段式。** 那会让 `revealCreated` 有两个
  入口、两种中间状态；0ms 延后已经足够。
- **不加 `seenCreated` 的全局 pending 队列。** 见第四节。
- **不改新建对话框的写入顺序。** 先写盘、再 `setShared`，这个顺序没有参与这次失败。

## 六、怎么验证

- `scripts/test-tabs.cjs` 8c：见第二节第 5 条；全套测试仍应全过。
- 真机：在已装副本里加一个 `TEMP-TEST` 命令，写
  `setShared("filetree.created", { root, rel, kind: "file", n: Date.now() })`（与新建对话框
  同一条路径），触发后标签和空编辑器出现，`herdr-app status` 是 `errors: []`，没有红条；
  截图确认。随后从仓库重装，确认 `TEMP-TEST` 已消失。
- `node --check`、全仓测试、`install.ps1` 的 `check passed`、两份 `main.js` 字节一致、
  `RECIPE.md` 仍低于 64 KB、无 `TEMP-TEST`。
