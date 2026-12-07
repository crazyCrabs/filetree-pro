# RECIPE 要在 64 KB 以内，gallery 才读得进去

`herdr.dev/mods` 里搜不到 filetree-pro。原因不在仓库本身：public、topic `herdr-mod`、
`preview.png`、`mods/filetree-pro/mod.json` 都合格，GitHub 的 `topic:herdr-mod` 搜索也能搜到
（`total_count` 1296）。抓取器的索引里却直接写着：

```
crazyCrabs/filetree-pro:RECIPE.md skipped: RECIPE.md exceeds 64 KB or has an unknown size.
```

`RECIPE.md` 是 **101,911 字节**（CRLF），上限 65,536。抓取器读不到 recipe 就跳过整个仓库，
它连 `source.warnings` 都懒得展开。

## 一、哪里超了

| 节 | 字节 |
|---|---:|
| 开头 + What you see | 2,088 |
| How it behaves | 25,608 |
| Built from | 2,216 |
| **Watch out** | **62,363** |
| Done when | 8,297 |

140 条陷阱，一条平均 440 字节。`Watch out` 本来就不是「重建时必须先知道的事」，它是两年
踩坑的流水账：里面既有 `cx` 在 `await` 之后失效这种结构规则，也有「某个探针阈值为什么是
900 不是 1500」这种一次性的调试记录。

## 二、改什么

1. 把 110 条移到新文件 `docs/GOTCHAS.md`，**原文照搬**，顺序不变。
2. `RECIPE.md` 的 `Watch out` 只留 30 条，判据是「不知道就会写错结构，或者会量错」：

   - 宿主规则：`cx` 的生命周期（15、16）、`render` 里不能 `release` / `notify`（95、96）、
     重挂载是新 `this`（48、49）、异步任务属于挂载（51）、`globalThis` 上的数组只能改不能换
     （55）、dialog 是第二份副本（61）、`NAME`/`MOD` 不能互换（62）；
   - 编辑器：制表符宽度（10）、`soft_wrap` 默认关（11）、`set_value` 不触发 `change`
     （12）、没有 scroll-into-view（13）、文本存在 document 上（52）；
   - 路径与写：`relTo` 的拼写（1）、写回自己触发 watch（2）、`rehydrate` 不能跳过有错误的
     文档（3）；
   - 文件系统与 shell：目录 `copy` 假成功（18）、`fs/promises` 白名单（28）、`execFile` 数组
     与 `cmd` 字符串（30）、shell 里没有 `setTimeout`（31）；
   - git 的成本与空仓库：每次调用约 20 ms（22）、`rev-parse` 合一次（23）、`diff HEAD` 不能
     进 `Promise.all`（24）、第一次提交前不能 `restore --staged`（126）、pathspec 不是路径
     （127）；
   - 布局：`on_size_change` 不触发（40）、`h_flex` 子项不自动撑满（41）；
   - 测试：`exists()` 返回 Promise（133）。

   括号里是它们在旧 `Watch out` 里的序号，共 30 条。

3. `Watch out` 末尾加一句：其余 110 条在 `docs/GOTCHAS.md`，并说明这个文件必须留在 64 KB
   以内（gallery 的硬限制），防止下一次又往里堆。
4. `AGENTS.md` 的文档表加一行 `docs/GOTCHAS.md`，让后来的人知道长记录在哪。

## 三、不做什么

- **不改写任何一条陷阱。** 它们大多是量出来的数字（2.4 列、20 ms、344 px），改写就可能把
  测量变成估计。移动是删除加粘贴，不是编辑。
- **不按主题重组。** 原顺序基本就是「先撞到什么」，同一条陷阱的上下文（spec 编号、相邻条目）
  也在顺序里。按主题重排要重新判断 140 次，收益只是一个目录。
- **不动其它四节。** `What you see`、`How it behaves`、`Built from`、`Done when` 一个字节
  都不改；`Done when` 末尾的验证陷阱也留在原处，它们属于验收步骤。
- **不改 README。** 用户看到的行为没变，README 是给用户的，不承载构建记录。
- **不承诺下一轮一定收录。** 大小合格只过了这一关；抓取器还有别的条件（preview、mod.json、
  主题），只是这次没轮到它们报错。
- **不绕过 64 KB。** 不压缩、不把内容藏进 base64、不拆成多个 recipe 让抓取器只读一个：抓取器
  读的就是 `RECIPE.md`，绕过它等于让 gallery 里的说明和仓库里的不一致。

## 四、怎么验证

- `RECIPE.md` 字节数 < 65,536（目标约 54 KB）。
- 一份脚本对账：拆分前 140 条，保留 30 条 + 移动 110 条 = 140，逐条文本完全相等，无重复、
  无丢失。
- `docs/GOTCHAS.md` 里每一条都能在旧 `RECIPE.md` 里找到原文。
- `git diff --stat` 只应出现 `RECIPE.md`、`docs/GOTCHAS.md`、`AGENTS.md`、ADR 0087 和本 spec。
- `node --check`、全仓测试、`install.ps1` 的 `check passed`、两份 `main.js` 字节一致、
  无 `TEMP-TEST` —— 这些本来就不受文档影响，跑一遍是为了证明没有手滑改到代码。
- push 之后等下一轮索引：`source.warnings` 里不再出现 `crazyCrabs/filetree-pro`，并且
  `mods/index.json` 里出现该仓库，才算收录成功；若仍没有，读新的 warnings，不猜。
