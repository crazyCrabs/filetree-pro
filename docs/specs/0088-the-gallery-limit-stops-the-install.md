# 64 KB 超了就让安装失败

gallery 的抓取器在 `RECIPE.md` 达到 64 KB 时跳过整个仓库（ADR 0087）。这次是 101,911 字节，
仓库在 herdr.dev/mods 里消失了很久，直到有人去搜才被发现。仓库里没有任何检查会因此失败：
`install.ps1` 只验证 mod 能否加载。

## 改什么

1. `scripts/install.ps1` 在 `$root` 之后读 `RECIPE.md` 的字节数；`>= 64,000` 就 `throw`，
   消息指向 `docs/GOTCHAS.md`。文件不存在也报错，因为 gallery 读的就是它。
2. 同一文件的 `.EXAMPLE` 和 `AGENTS.md` 的验证命令从 `pwsh` 改成
   `powershell -NoProfile -ExecutionPolicy Bypass -File`。本机没有 `pwsh`，只有 Windows
   PowerShell 5.1；之前每次验证都要手打长命令。
3. `~/.config/opencode/MEMORY.md` 加一条机器事实：没有 `pwsh`；curl 走
   `-x http://127.0.0.1:7890`。该文件要求写入前经用户审核，所以这一条单独确认。

## 为什么是 64,000

ADR 0087 没去探「64 KB」是 65,536 还是 64,000 字节；64,000 两种读法都覆盖。当前 53,755，
余量约 10 KB。检查是上限，不是目标：真要放新陷阱，仍然先考虑 GOTCHAS。

## 为什么放在 install.ps1

项目 AGENTS.md 规定每次改动都跑它；它已经在做「装之前先验证」的事，加一条大小检查不需要
新入口，也不需要网络。CI 和 docs-only 例外是 retro 的另外两项，没有批准，这里不做。

## 不做什么

- 不加 CI（retro #4）。
- 不加 docs-only 验证例外（retro #5）。
- 不改 README 的用户安装命令；它面向的是有 `pwsh` 的环境，本轮只修 agent 的验证路径。
- 不改 64 KB 之外的 gallery 条件（topic、preview、mod.json）。
- 不把检查写成 `test-*.cjs`；install 是每次改动的必经之路，先守住这里。

## 怎么验证

- 当前 `RECIPE.md` 53,755 字节：`powershell ... install.ps1` 通过，`herdr-app check` 报
  `check passed`，两份 `main.js` 字节一致，无 `TEMP-TEST`。
- 失败路径不动仓库文件：在 `Temp/opencode/recipetest` 复制 `scripts/install.ps1`，放一个
  64,000 字节的 `RECIPE.md` 和一个空的 `mods/filetree-pro/main.js`，运行后应在复制前
  `throw`，消息里带字节数和 GOTCHAS 路径；删掉临时目录。
- `node --check`、1105 项测试再跑一遍（本轮没改 JS，跑一遍证明没手滑）。
