# 新的挂载不该替旧的挂载把编辑器建完

报告（issue #2）：Herdr 0.1.20，Windows 11。刚重启后从 Files 新建一个文件，文件写成功、标签
也开了，面板随即冻在最后一帧：

```
This view could not be re-rendered
this editor state has been released and can no longer be rendered
```

`herdr-app status` 是 `errors: []`，磁盘上的文件正常；touch `main.js` 重挂载后恢复。

## 一、报告里的两条分析，一条不成立

报告说「dialog 副本也执行 `rehydrate`，把面板的编辑器抢走」。代码里不是这样：`init()` 在
设好 `this.menu` / `this.tabmenu` / `this.dialog` / `this.confirm` / `this.ask` 之后**立刻
返回**（`main.js:2874`–`2884`），documents 的设置从 `globalThis.__filetreeDocs`
（`main.js:2949`）才开始。覆盖层副本根本走不到 `rehydrate`，也没有 `docs`。所以「dialog
抢编辑器」这条路径不存在，加 `panelCopy` 判断只会是死代码。

真正存在的是报告里的**第二条**：`revealCreated()` 在 `open()` 的异步回调里建编辑器
（`main.js:5873` 起，`buildEditor` 在 5907），而那个回调只由 `current(ctx)` 把关；
`current` 只比 `this.ctx` 是不是同一个对象（`main.js:3272`），**不比这是不是同一个挂载**。

## 二、时间线

1. 面板挂载 A，`mountId = 1`，`ctx = ctxA`。
2. 新建文件：dialog 副本写盘、关闭自己、`setShared(.created)`。
3. A 的 render 看到消息，`revealCreated()` → `open(ancestors, cx, callback)`，开始读文件夹。
4. 宿主挂载 B（`mountId = 2`），B 的 `init` 把共享文档全部重建成 B 的编辑器（0040）。
5. A 的 `open()` 回调回来。`current(ctxA)` 仍是 true（`this.ctx` 没变），于是 A 执行
   `buildEditor(doc, "")`，把 `doc.code` 换成 A 的状态、`doc.editor` 盖成 1。
6. A 被拆除，宿主释放 A 创建的所有 `EditorState`。
7. B 的下一帧 `Editor.new(doc.code)` 读到已释放的状态 → 整帧被拒，面板冻住。

第 4、5 步谁先谁后都行，结果一样：只要一次构建落在**新挂载的 `rehydrate` 之后**，它就会把
新挂载的编辑器换成旧挂载的。新建文件只是触发器——dialog 关闭正是容易发生重挂载的时刻，而
`revealCreated` 的构建又偏偏放在文件夹读完之后。

宿主文档说旧 build 的 task 会在下一次用 `cx` 时停。这个回调里 `buildEditor` 在
`acx.notify()` / `focusEditorSoon` **之前**，一次 `cx` 都还没碰，所以「下一次 cx 停」拦不住
它。判断归属要用 `this`，不能用 `cx`。

## 三、改什么

1. `current(ctx)` 再加一个条件：`this.mountId === globalThis.__filetreeMount`。挂载已经换掉的
   任务，其结果和文件夹换了一样过期——它不能写共享文档，也不该再 notify。`openDoc` 的
   `live()` 与 `open()` 的 `then` 都走这一个判断，两条异步构建路径一起关掉。
2. `revealCreated()` 把建标签的动作**放在当前这一帧同步做**，`open()` 只负责展开文件夹、
   滚动和聚焦。构建不再跨 `await`，也就没有「构建落在重挂载之后」的窗口；标签还会立刻出现，
   不用等文件夹读完。
3. `scripts/test-tabs.cjs` 增加两项：`current()` 在挂载号变大后回答 false；
   `revealCreated()` 在 `open()` 的回调永远不来时仍然建好文档、设好 `active`、调用
   `buildEditor(doc, "")`。

## 四、不做什么

- **不在 render 里加 `alive(code)` 兜底。** 报告建议了，但 0040 已经明确否掉：它会把下一个
  同类 bug 藏在一帧「Loading」后面，而这次的真问题不是「画的时候状态死了」，是「旧挂载把
  新挂载的状态换掉了」。修归属，不在出口贴创可贴。
- **不改 `rehydrate` 的无条件重建。** 0040 的规则是对的：`doc.editor` 回答「谁建的」，不是
  「它还活着吗」。
- **不给覆盖层副本加 `panelCopy` 判断。** 它们在 `init` 就返回了，加了是死代码；报告对这一
  点的判断被代码否掉了。
- **不做重挂载后的「补开」。** 如果 `created` 消息在新挂载的 `init` 之前就被消费掉，新挂载
  可能不再自动打开这个文件；文件在磁盘和树里都在，点一下就开。这比冻住面板好，且不在本轮
  扩大。

## 五、怎么验证

- `scripts/test-tabs.cjs`：
  - 新增「`current` 只认最后一个挂载」：挂载号相同回答 true，变大之后再问回答 false；
  - 新增「`revealCreated` 不等 `open` 的回调」：stub `open` 记录参数但不调用回调，断言
    `docs` 里已有这个标签、`active` 是它、`buildEditor` 收到空字符串；
  - 既有第 8 组（重挂载重建，36 项附近）全过，继续证明「谁的挂载谁重建」。
- 面板：合成点击/按键到不了 app（RECIPE），所以用 `setShared("filetree.created")` 走与
  dialog 相同的路径：标签和空编辑器立刻出现，`herdr-app status` 是 `errors: []`；touch
  `main.js` 后新挂载能正常重画，不再报 `editor state has been released`。
- 全仓测试、`node --check`、`install.ps1` 报 `check passed`、两份副本字节一致、无
  `TEMP-TEST`。

## 六、这个 bug 为什么是「偶发」

它需要一次构建正好跨过挂载边界：文件夹读得快时回调先到，什么都不会发生；读得慢、又碰上
dialog 关闭触发的重挂载时，构建就落在新挂载后面。报告里「观察过一次，不能按需复现」正是
这个形状——所以这一轮用单元测试固定时间线，而不是靠手动复现。

## 后记（issue #4）

0.1.20 的宿主比这里假设的更严：在 render 里调用 `EditorState.new` 会让整帧失败
（`EditorState.new() cannot run during render`），所以「在当前帧把编辑器建好」这一步本身
就是错的。0089 把 `revealCreated` 推迟到 `timer.after(0)` 的下一帧，并在回调里保留本 spec
的挂载判断；标签晚一帧出现，但不会再整帧失败。
