# 第一次提交之前，仓库不是坏的

`git init` 之后、第一次 commit 之前打开 Changes，错误条上是未经处理的 git 原文：

```
fatal: your current branch 'master' does not have any commits yet
```

工作区、分支、历史都读得出来，唯独这一句把它说成了一个失败。更糟的是在终端 `git commit`
之后它**还在**：错误条没有关闭按钮，而 0078 规定「读不清错误」，`readLog` 又不区分「这条
错误是读 log 自己的」还是「上一次写失败的」，于是它永远没有机会被清掉。

## 一、两件事，分开修

### 1. 空仓库不是错误

实测（git 2.55，Windows 11）：

| 命令 | 空仓库 | 有提交 |
|---|---|---|
| `git log --date-order --decorate=full --pretty=… -n 21` | exit 128，stderr 是上面那句 | exit 0，提交列表 |
| 同上，加 `--ignore-missing HEAD` | **exit 0，空输出** | exit 0，同一条列表 |
| `--branches --tags --remotes --ignore-missing HEAD` | **exit 0，空输出** | exit 0，同一条列表 |

`HEAD` 就是不带 revision 时 git 默认用的那个；`--ignore-missing` 把「它还不存在」变成「没有
这个 revision」，正好是空历史该有的答案。0001 的 spec 写的就是这条命令，实现里漏了。

### 2. 读 log 的错误要有自己的槽

0078 的规则是对的：**写**失败不能被下一次读悄悄清掉（一场 20 秒的 push 失败，用户可能正
看着别处）。但 `readLog` 把自己的失败也写进了同一个 `chg.error`，于是它也享受了「永不清除」
的待遇——终端里提交之后，下一次成功的 log 读仍然把错误留着。

修法不是让读去清 `error`，而是给读一个自己的槽：

| 字段 | 谁写 | 谁清 |
|---|---|---|
| `chg.error` | 四个写路径（stage/unstage/discard、commit、net） | 下一次写开始时 |
| `chg.logError` | `readLog` 自己 | 下一次成功的 `readLog` |

错误条显示 `chg.error ?? chg.logError`：写失败优先，因为它更需要马上看见。两者都为空时，
错误条整行不画。

## 二、改什么

1. `readLog` 的参数加 `--ignore-missing HEAD`，位置在其它 revision 选项之后、`--pretty`
   之前；`scope.all` 开不开都带。
2. `emptyChg()` 加 `logError: null`。
3. `readLog` 成功写 `logError: null`，失败写 `logError: (stderr || "").trim()`；`error`
   一律不动（0078）。
4. `treePane` 的错误条改读 `chg.error ?? chg.logError`。
5. `scripts/test-gitguard.cjs` 改三条旧断言、加两条新断言。

## 三、不做什么

- **不加关闭按钮。** 0075 的错误条没有关闭：写错误由下一次写清掉，log 错误由下一次成功的
  读清掉，两者都会自己消失。加一个「关掉」只会让人把真正的失败也关掉。
- **不按错误文本判断。** `fatal: … does not have any commits yet` 是英文、带分支名，靠字符串
  特判在别的 locale 或 git 版本上就会失效。
- **不动 0078 的写错误规则。** 写失败仍然活到下一次写。
- **不把 `readLog` 失败静默掉。** 坏 revision、仓库损坏仍然要显示，只是显示在自己的槽里，
  修好之后会被下一次成功的读清掉。
- **不加 `--ignore-missing` 之外的参数。** `--branches --tags --remotes` 的语义、分页、
  排序都不变。

## 四、怎么验证

- `scripts/test-gitguard.cjs`：
  - 参数断言：两次读（`all` 开 / 关）都必须包含 `--ignore-missing` 和 `HEAD`；
  - 空仓库形状的回答（exit 0、空 stdout）→ `logError === null`，且不碰 `error`；
  - 失败 → `logError` 有句子、`error` 仍是 null；
  - 随后成功 → `logError === null`，而一条现成的写错误 `error` 原样保留。
- 真仓库：`git init` 的空仓库两条命令都是 exit 0、空输出；提交后再跑给出同一条提交。
- 面板：切到一个空仓库的 Changes 视图，Working tree / History 两个折叠都在，没有红色错误条；
  `herdr-app status` 报 `errors: []`。
- 全仓测试、`node --check`、`install.ps1` 报 `check passed`、两份副本字节一致、无
  `TEMP-TEST`。

## 五、为什么「commit 之后还有」也归这里

面板自己的 Commit 按钮在开始时写 `error: null`，所以它会清；但报告里的提交可能发生在终端。
终端提交后面板每 10 秒刷新一次：`readChanges` → `applyChanges`（0078：不碰 error）→
`readLog`（成功也保留 error）。旧的 `fatal` 就永远留在屏幕上。两个槽分开之后，成功的 log
读清掉自己的那一条，写错误仍然由写路径管。
