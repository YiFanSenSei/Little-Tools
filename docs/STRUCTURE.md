# 工具目录和扩展约定

`tools.json` 登记工具，`scripts/` 提供启动、依赖准备、测试和发布脚本。`shared/` 仅放可复用的本机服务、窗口和网页模块。各工具的业务代码、依赖、配置、测试和数据分别放入 `tools/<id>/`。工具箱负责管理，本身无需在其他工具运行期间保持开启。

## 增加一个独立网页工具

1. 选用小写字母、数字和短横线组成的唯一 id。目录须与注册表的 `tools/<id>` 完全一致。指定未占用的默认端口和展示名称。可参考 [图片工坊](../tools/image-studio/) 的结构。
2. 在 `tools.json` 数组中增加条目。下列端口仅为示例，请先检查是否空闲。

```json
{
  "id": "sample-tool",
  "name": "示例工具",
  "description": "在本机处理输入。",
  "runtime": "utility",
  "path": "tools/sample-tool",
  "defaultPort": 3290,
  "backup": [],
  "commands": ["start", "open", "test"]
}
```

3. 提供 `package.json`、`server.mjs`、`lib/main.mjs`、`web/app.js`、`启动.cmd`、`.env.example`、README 和测试。依赖使用确切版本及独立锁文件。Windows 入口传入本工具 id，调用根目录的 `scripts/bootstrap.ps1`。
4. 服务入口通过 `serve(import.meta.url, initialize)` 统一检查本机地址、版本和端口，`initialize(tool)` 可以返回 `call(op,input)`、`busy()`、`close()` 和明确列出的静态资源 `assets`。不要允许用户输入模块路径、任意命令或拼接文件路径。页面导出 `mount({app, api, on, note})`，只使用本工具的接口。
5. 工具箱从注册表生成卡片。非内置图标使用通用图标。备份默认为空，可明确列出必要的普通 JSON 文件名。不得填入凭据或含敏感系统状态的文件。目录缺失、端口无效或冲突的扩展会单独标记。新扩展不会自动加入桌宠的可执行操作列表。
6. 每个工具维护 `release-files.json`。公共文件加入 `repository-files.json`。二进制素材逐项记录来源、许可、字节数和 SHA-256，通过 `binaryAssets` 声明清单。不要收录依赖目录、个人截图、用户上传形象或可执行文件。加上相应测试和首页入口，再运行根目录测试与隐私检查。

## 运行边界

- 每个扩展只读取自己的 `.env` 和 `data/`，可用 `PORT`、`TOOL_DATA_DIR` 指定其他独立目录。工具箱用自己的配置管理安装位置和备份位置。拾星使用 `RADAR_DATA_DIR`。桌面助手使用系统应用数据下的 `LittleTools/DesktopCapture`，按需设置 `CAPTURE_DATA_DIR`。
- Windows 独立窗口按工具和端口隔离配置。原生桥接仅提供允许的动作。工具箱识别服务实例后才允许管理，单独启动的服务由它自己的窗口或终端结束。局域网传输只在明确开启后监听额外的私有网卡端口。
- 复用窗口运行时无需共享业务数据。桌面助手在单独的 `.runtime/` 组装固定上游版本。拾星使用带目录哈希的 Windows 任务名。桌宠访问周报、状态和工具入口需要明确连接工具箱。
- 发布脚本使用拾星的文件检查和 ZIP 模块。若移除拾星，请先将这些构建模块迁到根目录，并调整工具箱内置入口。
- 根目录已有 CI 配置位于 `.github/workflows/`。工具目录内的模板仅用于独立导出。

## 在桌面助手中增加工具

先判断功能是否需要独立服务。可以独立运行的工具按上面的注册流程接入合集。在 `tools/desktop-assistant/overlay/electron/tool-policy.mjs` 和工具箱的助手桥接脚本中登记允许打开的入口，核对服务身份、页面隔离和关闭逻辑。新增工具不会因出现在 `tools.json` 中而自动获得桌面权限。

只在桌面助手内处理的功能使用 `electron/tool-routing.mjs` 中的 `nativeNames` 和 `src/components/tool-list.ts`。沿用固定的工具 ID，避免用户已保存的排序、收藏和轮盘失效。通过主进程提供的窄接口处理文件，校验调用窗口，响应隐私暂停。截图交接应限定目标、大小和时效，禁止把本机绝对路径放入浏览器地址。同步更新测试、说明和源码清单。

在合集根目录执行 `npm test` 和 `npm run privacy:check`。如果改动桌面助手，再运行 `npm run tool -- desktop-assistant test`、`npm run tool -- desktop-assistant build` 和 `npm run tool -- desktop-assistant check:interaction`。发布只使用[核验后的附件目录](RELEASE.md)。
