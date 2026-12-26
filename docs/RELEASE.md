# 源码与独立角色包发布

[返回首页](../README.md) · [更新日志](../CHANGELOG.md) · [角色包用法](../tools/desktop-assistant/README.md#本地角色包) · [授权范围](../tools/desktop-assistant/LICENSE.md)

## 下载和核对

从 [Releases](https://github.com/YiFanSenSei/Little-Tools/releases) 选择带下列附件的版本。只用内置角色时，下载第一个文件就够了。

| 文件 | 内容 |
| --- | --- |
| `Little-Tools-source-<12位摘要>.zip` | 经清单审核的合集源码。完整解压后从「安装工具箱.cmd」开始。建议优先选用这个具名附件。 |
| `desktop-pet-gpt.zip` | 白龙的常服和冬装 |
| `desktop-pet-claude.zip` | 秋菊的常服和冬装 |
| `desktop-pet-gemini.zip` | 星猫的常服和冬装 |
| `SHA256SUMS.txt` | 上述四个 ZIP 的完整 SHA-256 |

在下载目录运行 `Get-FileHash -Algorithm SHA256 -LiteralPath .\desktop-pet-gpt.zip`，将结果和同版本校验文件中对应行逐字比对。对其他附件替换文件名即可。摘要只能验证文件内容是否一致，请同时确认来源。

角色包解压后，从宠物设置中导入 `base/pet.json` 或 `snow/pet.json`。每种服装有 21 个 GIF 动作。1.0 及更早版本请选同一目录的 `legacy.json`，其中保留原来的 12 个动作。使用内置角色可以获得桌面互动、自动换装和伙伴功能。美术素材与上游程序的授权范围见[素材说明](../tools/desktop-assistant/overlay/THIRD-PARTY-NOTICES.md)。

## 本地构建

在仓库根目录使用 Node.js 22.21+ 和 npm。只有构建角色包和动图的开发者需要安装 `scripts/role-packs` 的依赖。

```sh
npm test
npm run privacy:check
npm run release
npm ci --ignore-scripts --prefix scripts/role-packs
npm run release:bundle
```

- `npm run release` 只生成源码包和同名 `.sha256`，存放在 `release/`。脚本核对根目录和各工具清单、路径、文本以及登记过的二进制素材。Git 工作区还会检查未登记文件。不要直接压缩工作目录。
- `npm run release:roles` 可单独生成 `release/roles/` 中的三个角色包和角色演示图。每套动作都会经过应用的真实导入和读回流程。再次构建会更新这个输出目录的同名文件。
- `npm run release:bundle` 重新审核源码，生成角色包并核对四份摘要。命令最后打印新建的 `release/bundle-…` 目录。只选本次目录中的五个文件即可。此前生成的其他文件不会被带入。上述命令不创建远程版本。
- 首次使用桌面助手时还要在 Windows 本机组装固定上游版本。应用源目录、完整免安装版、个人配置、截图、用户形象、翻译模型和依赖目录均不作为发布附件。自有源码、第三方内容和角色插画的许可范围不同。

## 演示素材

`tools/desktop-assistant/docs/companions.gif` 由角色图集生成。要重录工具演示，先在桌面助手目录完成 `npm run setup` 和 `npm run build`。从该目录执行以下 Windows PowerShell 命令。

```powershell
Set-Location .runtime/app
.\node_modules\.bin\electron.cmd scripts/check-system-tools.cjs --demo
```

记录输出中的 `tool-hub-xxxxxx`，回到仓库根目录，执行 `node scripts/role-packs/workflow.mjs tool-hub-xxxxxx`。录制使用隐藏的测试窗口、模拟截图和隔离配置。人工检查 `release/roles/workflow.gif` 的每一帧后，才可替换文档素材并更新 `binary-assets.json` 的来源、许可、长度和 SHA-256。切勿把个人桌面或真实文件用于发布演示。

## GitHub Actions

运行 [.github/workflows/release.yml](../.github/workflows/release.yml) 的手动入口会生成可下载的 `verified-downloads` 构建产物，保留七天。普通分支提交和手动运行均不会执行发布步骤。

正式发布前先检查版本号、更新日志、上游使用范围和素材授权。推送匹配根目录 `package.json` 的版本标签（例如 `v1.5.0`）后，工作流会检查标签、运行测试、在 Windows 上组装并构建桌面助手，再生成已审核的附件。只有标签发布步骤拥有仓库写权限。发布前在另一个任务内重新核对文件数量、文件名与校验和。已存在同名版本时，命令会停止并保留原附件。失败时先查明原因。

## English quick reference

Extract the named source ZIP and run **安装工具箱.cmd**. Compare each download with `SHA256SUMS.txt`. Each optional pet ZIP contains two importable folders. Pick `base/pet.json` or `snow/pet.json` in the assistant. For local builds run the commands above from the root. `release:bundle` prints a fresh directory with four ZIPs and one checksum list. Manual workflow runs are artifact-only. A matching collection version tag is required for automatic publication.
