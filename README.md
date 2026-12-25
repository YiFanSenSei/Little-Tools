# Little Tools

独立、实用的小工具集合。每个工具单独运行、单独配置，不共享运行数据和依赖。

Windows 用户可以直接双击 **工具箱.cmd**。浏览器打开后可以启动工具、调整偏好、检查环境、更新源码和备份本机数据。先安装 [Node.js](https://nodejs.org/) 22.21 或更高版本。桌面助手首次组装另需 Git 和网络。

## 工具目录

| 工具 | 功能 | 环境 | 默认端口 |
| --- | --- | --- | --- |
| [工具箱](tools/toolbox/README.md) | 统一入口、环境检查、设置、更新、备份校验 | Node.js 22.21+ | 3200 |
| [拾星 · GitHub Radar](tools/github-radar/README.md) | 每周扫描 GitHub Trending、中文教程、个性化周报、收藏追踪和自动补全 | Node.js 22.21+；系统任务助手支持 Windows | 3210 |
| [桌面助手](tools/desktop-assistant/README.md) | 连续截图、贴图、标注、拼接、本地 OCR 和互动桌宠 | Windows 10/11、Git、Node.js 22.21+；首次启动自动组装 | 3220（仅开发模式） |

## 快速开始

使用源码 ZIP 时，完整解压后进入包含 `tools.json` 的目录。Windows 可直接在相应工具目录双击 `启动.cmd`。拾星需要 Node.js，桌面助手首次组装还需要 Git 和网络。升级前请退出旧版，保留原来的个人数据目录。

如果使用 Git，可在终端运行下面的命令。

```sh
git clone https://github.com/YiFanSenSei/Little-Tools.git
cd Little-Tools
npm start
```

打开 <http://127.0.0.1:3210>。拾星不需要 `npm install`。

桌面助手：进入 `tools/desktop-assistant` 双击 `启动.cmd`，首次安装会获取固定版本的基础程序和依赖。它独立运行，不影响拾星。功能、素材来源及组装方式见 [桌面助手说明](tools/desktop-assistant/README.md)。

Windows 也可以进入 `tools/github-radar`，双击 `启动.cmd`。安装每周扫描请在该工具目录双击 `安装每周任务.cmd`。初次使用需要网络，Windows 会自动使用当前用户已启用的系统 HTTP 代理。

在仓库根目录可以单独运行下列命令。

```sh
npm run toolbox
npm run list
npm run tool -- github-radar doctor
npm run tool -- github-radar scan
npm run tool -- desktop-assistant test
npm run tool -- desktop-assistant check:interaction
npm run tool -- desktop-assistant check:storage
npm test
npm run privacy:check
```

也可以直接进入某个工具目录，按该工具 README 操作；根目录没有 `.env`、共享 `data/` 或统一依赖安装流程。

## 验证与生成源码包

在根目录运行 `npm test` 会执行仓库打包、工具箱和拾星测试。桌面助手的测试及交互检查用上面两条带 `desktop-assistant` 的命令单独运行。

- `npm run privacy:check` 检查发布清单、常见敏感信息、素材校验值和端口冲突。在 Git 仓库内也会拦截已跟踪或未忽略的清单外文件。
- `npm run release` 完成同样的检查后，在根目录 `release/` 生成 `Little-Tools-source-<摘要前12位>.zip` 及同名 `.sha256` 文件。文件内容相同时，重复运行复用已有包。命令只写入本机，不会上传。
- `npm run tool -- github-radar release` 可单独导出拾星。

源码包仅包含清单中的源码、补丁、说明和已核验的公开素材。桌面助手需要在本机组装，具体限制见[桌面助手授权说明](tools/desktop-assistant/LICENSE.md)。不要直接压缩使用中的项目文件夹。

核对下载文件时，在 ZIP 所在目录用 PowerShell 执行 `Get-FileHash -Algorithm SHA256 -LiteralPath '实际文件名.zip'`，并与对应 `.sha256` 中的完整值比较。

## 仓库结构

```text
tools/
  toolbox/            统一入口、环境检查和本机备份
  github-radar/
    package.json      独立依赖和启动命令
    .env.example      空密钥配置示例
    lib/ web/ test/   源码与测试
    data/             本机运行数据，不提交
    release/          本机发布产物，不提交
  desktop-assistant/
    overlay/          功能改动和已核验素材
    patches/          基础程序的增量补丁
    .runtime/         本机组装和构建产物，不提交
release/              工具合集源码包和校验值，不提交
tools.json            工具注册表，含目录和默认端口
scripts/              仓库导航、隐私检查和源码打包
docs/STRUCTURE.md     新增工具约定
.github/workflows/    按工具命名的 CI
```

## 新增工具

使用 `tools/<英文短名>/`，独立维护配置、数据、依赖和测试。注册到 `tools.json`，分配未使用的默认端口，并更新首页目录。具体见 [结构约定](docs/STRUCTURE.md)。不需要为了添加小工具改动其他工具。

本仓库不保存 token、代理地址、个人偏好、运行日志或实际使用截图。上传前执行隐私检查并人工复核 Git 提交身份；详见 [安全说明](SECURITY.md)。自有代码采用 [MIT 许可证](LICENSE)；第三方代码及素材保留各自授权范围，桌面助手的例外见 [授权说明](tools/desktop-assistant/LICENSE.md)。
