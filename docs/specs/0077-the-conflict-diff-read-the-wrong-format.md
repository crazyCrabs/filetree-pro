# 冲突文件的 diff 读错了格式

Changes 视图里点一个冲突文件，diff 区显示的东西行号全错、内容还多一个 `+`。原因是 git 对
未合并路径给的是**合并 diff（combined diff）**，而 `diffRows` 只认识普通 diff。

## 一、git 给的是什么

`git diff -- <path>` 在一个 `UU` 文件上：

```
diff --cc f.txt
index 351be5b,950b81b..0000000
--- a/f.txt
+++ b/f.txt
@@@ -1,1 -1,1 +1,5 @@@
++<<<<<<< HEAD
 +mine
++=======
+ theirs
++>>>>>>> side
```

三个 `@`、两个范围、每行两个状态字符——这是「合并 diff」，它同时显示「相对父1」和
「相对父2」两个方向，所以每行有两个前缀。

`diffRows` 的规则是：`/^@@ -(\d+)(?:,\d+)? \+(\d+)/` 认 hunk 头，`line[0]` 是状态字符，
`line.slice(1)` 是内容。于是：

| 输入行 | `diffRows` 认为 | 实际 |
|---|---|---|
| `@@@ -1,1 -1,1 +1,5 @@@` | 不是 hunk（正则不匹配）→ 普通文本，没有行号 | hunk 头 |
| `++<<<<<<< HEAD` | `+` 行，内容是 `+<<<<<<< HEAD` | 冲突标记，多一个 `+` |
| ` +mine` | ` ` 行（上下文），内容是 `+mine` | 我们这行，文本里多一个 `+` |
| `++=======` | `+` 行，内容是 `+=======` | 分隔符 |
| `+ theirs` | `+` 行，内容是 ` theirs` | 他们这行，文本前多一个空格 |

实测（把那段输出直接喂给 `diffRows`）：

```
{"kind":"","text":"@@@ -1,1 -1,1 +1,5 @@@"}   ← hunk 丢了
{"kind":"+","n":0,"text":"+<<<<<<< HEAD"}     ← 内容多一个 +
{"kind":" ","n":1,"o":0,"text":"+mine"}       ← 上下文行里也有 +
{"kind":"+","n":2,"text":"+======="}
{"kind":"+","n":3,"text":" theirs"}
{"kind":"+","n":4,"text":"+>>>>>>> side"}
```

行号从 0 开始、hunk 头不在、三行内容带着本不该有的前缀。

## 二、改法：diff 两个 stage，不用合并 diff

冲突文件在索引里有三个 stage：

| stage | 是什么 |
|---|---|
| 1 | 共同祖先（base） |
| 2 | 我们这边（ours） |
| 3 | 他们那边（theirs） |

`git diff :2:<path> :3:<path>` 是**普通两路 diff**，`diffRows` 天生认识：

```
@@ -1 +1 @@
-mine
+theirs
```

哪个 stage 存在取决于冲突类型，实测：

| XY | 含义 | 存在的 stage |
|---|---|---|
| `UU` | 两边都改 | 1, 2, 3 |
| `AA` | 两边都新增 | 2, 3 |
| `UD` | 他们删了 | 1, 2 |
| `DU` | 我们删了 | 1, 3 |
| `DD` | 两边都删 | 1（无可比较） |

所以 `conflictPair(stages)` 按 stage 决定比哪两个：

```
2 和 3 都有  → :2: vs :3:      （UU / AA）
1 和 2 都有  → :1: vs :2:      （UD：base 对我们）
1 和 3 都有  → :1: vs :3:      （DU：base 对他们）
只剩 1       → null            （DD：两边都删，无可比较）
```

**读 stage 而不是猜 `XY` 字母**：字母和 stage 的对应关系是 git 的约定，而
`git ls-files --unmerged` 直接给出答案，多一层推测就多一处会错的地方。

`git ls-files --unmerged -- <path>` 的输出（实测）：

```
100644 df967b96a579e45a18b8251732d16804b2e56a55 1	f.txt
100644 351be5bf6e17c59ea560546d69654115ecb2fd8d 2	f.txt
100644 950b81b7eee953d050aa05a641f8e056c85dd1bd 3	f.txt
```

`stagesOf(stdout, rel)` 解析它，按**完整路径**匹配（`sub/f.txt` 不是 `f.txt`）。

`diffNote` 说明哪边是哪边：`ours :2: ← → theirs :3:`。这是必要的——两栏 diff 默认左边是
「旧」右边是「新」，而冲突里「旧」和「新」没有意义，有意义的是「我们的」和「他们的」。

## 三、`:2:` 不是 pathspec，不需要 `LITERAL`

`a[1].txt` 在仓库里时，`git diff :2:a[1].txt :3:a[1].txt` 和加 `--literal-pathspecs`
的结果一样——`:2:` 是 revision 语法，不是路径模式。实测确认过，所以这里刻意不加 `LITERAL`，
并在注释里写明原因，免得下次有人「顺手补上」。

## Verification

- `scripts/test-conflict.cjs`，新增，31 项：
  - `stagesOf` 解析三种 stage、按完整路径匹配（`sub/f.txt` 不匹配 `f.txt`）、空输入不抛；
  - `conflictPair` 对 UU / AA / UD / DU / DD 各给对答案，无 stage 时为 `null`；
  - **旧路径确实坏的**：`diffRows` 吃合并 diff 时没有 hunk 行、且把 `+` 留在 `+` 行里；
    吃两路 diff 时有 hunk 行、两侧行号正确、没有双前缀；
  - `showDiff` 对冲突行问 `ls-files --unmerged`，diff 参数是 `:2:f.txt` `:3:f.txt`，
    **没有**跑 `diff -- f.txt`；
  - UD 走 `:1:` vs `:2:`；DD 不跑 diff，提示「两边都删了」；
  - 非冲突行仍走原来的 `diff -- <path>`，不问 stage。
- 真实面板：`cf` 仓库的 `UU f.txt`，点开后 diff 区是

  ```
  @@ -1 +1 @@
  1 mine
  1 theirs
  ```

  标题 `f.txt`，右侧 `ours :2: ← → theirs :3:`。修复前这里是 `@@@ -1,1 -1,1 +1,5 @@@`
  加三行带前缀的错误内容。
- 842 个断言全过（811 + 31）；`node --check`；`install.ps1` 报 `check passed`；
  两份副本字节一致（md5 `3a20ad2489eae638308802d6669795d7`）；无 `TEMP-TEST`。

## What this deliberately does not do

- **不做「接受 ours / 接受 theirs」按钮。** 那要写索引（`git checkout --ours/--theirs`
  再 `git add`），是写操作，该有自己的 spec。这个 spec 只让 diff 显示正确。
- **不解析工作区里的 `<<<<<<<` 标记。** 文件在编辑器里打开就能看到标记；diff 区显示的是
  两边的差异，不是标记。两者回答不同的问题。
- **不改 `diffRows` 去支持合并 diff。** 合并 diff 每行有两个前缀，两栏视图只有一栏可放。
  支持它意味着第三种行类型和第三种渲染，而正确做法是根本不读它。
- **`DD` 不给 diff。** 两边都删了，没有可比较的内容；显示「Both sides deleted」比显示一个
  空 diff 诚实。
