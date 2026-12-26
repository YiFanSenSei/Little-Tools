# Little Tools

[English](README.en.md) · [更新日志](CHANGELOG.md) · [升级与排障](docs/UPGRADE.md) · [发布说明](docs/RELEASE.md)

Windows 本机工具合集。连续截几张图，勾选后直接拼接、转 PDF 或放进中转站。还可以让桌宠提醒你休息，或用拾星查看本周值得尝试的 GitHub 项目。合集中的每个工具都有独立的配置和数据目录。

![从两张示例截图到保存工作组、文件中转和屏幕取色](tools/desktop-assistant/docs/workflow.gif)

## 第一次使用

1. 下载源码 ZIP 后**完整解压**，或从 Git 克隆。进入包含 `tools.json` 的目录。
2. 推荐双击 **安装工具箱.cmd**。安装程序优先使用已有的 Node.js 22.21+ 和 npm。缺少时会下载并核验 64 位 Windows 版 Node.js 24.24.0，放入本项目 `.runtime/`，不改系统 PATH。还会准备独立窗口、PDF 与局域网二维码依赖，并尝试创建桌面快捷方式。Git 仅在你选择同意时通过 winget 安装。
3. 日常双击 **工具箱.cmd**。也可以直接从这一步开始，按需安装组件。没有独立窗口时会尝试用系统浏览器打开。输入工具名或用途搜索，然后点对应卡片。结束时可逐项退出，退出工具箱会保留单独运行的工具。

首次准备需要网络。桌面助手还需 Git 并在本机组装，首次安装请耐心等待。程序不会主动注册系统定时任务、开启局域网传输或连接模型。

## 桌面助手 1.2

![白龙展翼、秋菊翻书、星猫捧星，以及桌边和冬装动作](tools/desktop-assistant/docs/companions.gif)

- **打开助手**　双击桌宠进入面板，点「打开桌面助手」。右键呼出轮盘，按住 Shift 再右键可直接打开完整菜单。
- **提取图片文字**　在截图预览中点「识别文字」，可框选一段单独提取，放大原图核对后复制。其他图片可以直接粘贴到「系统工具 → 屏幕翻译」。自带本机中英文模型，支持精细识别、长截图和旋转图片。
- **切换角色**　从「宠物设置」选择白龙、秋菊或星猫。每位有 120 幅透明原画。双击桌宠可玩击掌、比心、捉迷藏、接球和小跑，动作刷新默认跟随屏幕，最高 240 帧，也可选 120、60 或 30 帧。在「衣橱与伙伴」里切换冬装、待机表情或添加一位同行伙伴。默认保留鲸鱼娘或你之前选好的角色。
- **常用工具**　在「系统工具」点星标置顶，用「排序」调整顺序。轮盘优先展示前五个置顶工具。可在宠物设置开启 Ctrl + Alt + K 呼出万能搜索，Ctrl + Alt + W 呼出轮盘。
- **整理文件**　将文件拖到桌宠上。按住 Shift 再拖，可以连续暂存而不弹出窗口。在文件中转站按需要勾选，按住「拖出」放进目标应用，也可以点「复制到…」。退出助手会清空临时列表，原文件留在原位。

[完整使用指南](tools/desktop-assistant/README.md) · [独立角色包的获取和导入](tools/desktop-assistant/README.md#本地角色包)

## 工具目录

| 工具 | 可以做什么 | 本机端口 |
| --- | --- | --- |
| [工具箱](tools/toolbox/README.md) | 组件安装、独立窗口、用量、更新、备份及恢复 | 3200 |
| [拾星 · GitHub Radar](tools/github-radar/README.md) | 扫榜、使用条件核对、项目对比、试用清单、专题与周报 | 3210 |
| [桌面助手](tools/desktop-assistant/README.md) | 双宠、截图工作组、长截图、取色、离线翻译、媒体转换、番茄钟 | 3220 仅开发时 |
| [文件整理](tools/file-organizer/README.md) | 按规则批量改名、分类下载目录，核对重复文件并撤销 | 3231 |
| [图片工坊](tools/image-studio/README.md) | 批量压缩、缩放、转格式，导出不含原始定位信息的新图 | 3232 |
| [快捷启动](tools/quick-launch/README.md) | 用热键呼出面板，搜索应用、文件或常用系统指令 | 3233 |
| [PDF 工具](tools/pdf-kit/README.md) | 合并、拆分、调整页序、压缩或把多张图片转为 PDF | 3234 |
| [局域网传输](tools/lan-drop/README.md) | 临时生成手机扫码入口，在信任的局域网收发文件和文字 | 3235 |
| [灵感收藏](tools/inspiration/README.md) | 保存网页、图片与文字，按标签或内容找回零散灵感 | 3236 |
| [系统小组件](tools/system-widget/README.md) | 查看处理器、内存、显卡、网速和近期用量曲线 | 3237 |

### 在桌面助手内使用工具

双击桌宠打开面板，选择「系统工具」。首次点小工具时，核对并信任包含 `tools.json` 的完整合集根目录。工具按需启动，无需先开工具箱控制台。点「返回」或按 Alt + ← 保留页面，退出助手前先导出结果。快捷启动的全局热键和系统小组件的置顶功能需要从页面顶部另开独立窗口。详见[桌面助手使用指南](tools/desktop-assistant/README.md)。

### 三条常用操作

- **收集一组截图**。打开桌面助手并启用收集，连续按 Win + Shift + S 截取。双击桌宠进入面板，打开桌面助手，用「选图篮」排序后连续复制、拼接或保存工作组。图片来自剪贴板，开启后复制的普通图片也可能被收录。处理私密内容前先点「隐私暂停」。
- **挑选值得试的项目**。打开拾星，扫描周榜，点「核对本期条件」，按 Windows、本地运行等条件筛选，选 2 到 4 项比较。要在关闭页面后仍能定时扫描，请单独运行 `tools/github-radar/安装每周任务.cmd`。默认为周一北京时间 09:00，详见拾星说明。
- **连接桌宠**。从「宠物设置」手动选择这个仓库根目录，即可查看已有周报、系统摘要或打开已安装的工具。仅连接可信目录。不连接也可以使用截图和桌宠。

## 命令行与测试

安装了 Node.js 22.21+ 和 npm 的用户可直接使用以下命令。根目录 `npm start` 仍然启动拾星。

```sh
git clone https://github.com/YiFanSenSei/Little-Tools.git
cd Little-Tools
npm run toolbox
```

```sh
npm run list
npm run prepare:tools
npm run tool -- image-studio open
npm run tool -- github-radar doctor
npm run tool -- github-radar scan
npm test
npm run check:utilities
npm run tool -- desktop-assistant test
npm run tool -- desktop-assistant check:interaction
npm run tool -- desktop-assistant check:ocr
npm run tool -- desktop-assistant check:storage
```

`npm test` 覆盖发布脚本、工具箱、七个小工具和拾星。文件移动测试需要支持硬链接的目录。Windows 先执行 `npm run prepare:tools` 再运行 `npm run check:utilities`，使用隐藏窗口、模拟内容与本机回环验证页面和导出。桌面助手测试会独立组装固定上游版本。详见[测试与升级](docs/UPGRADE.md)。

## 数据和发布

- 图片、PDF、媒体和 OCR 在本机处理。屏幕翻译首次安装或修复语言包时连接 Mozilla，离线翻译不上传截图和文字。局域网收发需要手动开启，采用**明文 HTTP**。请勿在公共网络或传输敏感资料时使用。
- 升级前备份个人数据。切换到新目录后重新核对数据目录和计划任务，避免同时运行两份。备份支持独立口令，恢复副本和写回前的原数据副本仍是明文，妥善保管。
- 在根目录执行 `npm run privacy:check`，再执行 `npm run release`，生成 `release/Little-Tools-source-<摘要前12位>.zip` 和同名 `.sha256`。用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对摘要。可用 `npm run tool -- github-radar release` 单独导出拾星。这些命令仅在本机写入文件。获取独立角色包或发布新版本请看[发布说明](docs/RELEASE.md)。
- 公开包仅包含审核清单内的源码、补丁、说明及获准素材。不要直接压缩工作目录。项目自有代码使用 [MIT](LICENSE)，第三方内容沿用各自许可。动态鲸鱼娘为非商业素材，经典图片及完整上游源码不随合集再分发。阅读[桌面助手授权说明](tools/desktop-assistant/LICENSE.md)。

增加工具时请参考[结构与注册方法](docs/STRUCTURE.md)、[贡献说明](CONTRIBUTING.md)和[隐私说明](SECURITY.md)。
