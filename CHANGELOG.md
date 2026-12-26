# 更新日志 · Changelog

[使用指南](README.md) · [English](README.en.md) · [升级与排障](docs/UPGRADE.md)

## Little Tools 1.6.0

### 桌面助手 1.2.0

- 截图和粘贴的图片可在本机提取中英文。识别支持深色背景、小字、旋转、长截图和表格，保留 Windows 备用识别。
- 预览增加框选识别、原图对照、逐行核对和文本编辑，可复制选中部分或全文。索引、分类、屏幕翻译和遮盖提示共用新版识别。
- 新增 `npm run tool -- desktop-assistant check:ocr`，使用合成图片验证离线识别和隐私暂停。

## Little Tools 1.5.0

### 桌面助手 1.1.1

- 修复 Windows 非整数显示缩放下桌宠越拖越大的问题，拖动、贴边、自动漫游和同行伙伴跟随均保持设定大小。

### 桌面助手 1.1.0

- 桌宠新增击掌、比心、捉迷藏、接球和小跑。点击同行伙伴可触发四种双宠回应。
- 白龙、秋菊和星猫各增 48 幅原画，常服与冬装均有独立的 12 幅连续步态。动作刷新默认跟随屏幕，最高 240 帧，也可选 120、60 或 30 帧。
- 拖动、漫游和伙伴跟随依据屏幕刷新与实际时间更新。鲸鱼娘切换视频时保留上一帧，拖动睡着的桌宠不会叫醒它。静止按下不再先播放拖拽动作。切换形象和隐藏窗口会收起游戏提示。
- 每套服装可导出 21 个 GIF 动作。旧版可选择同目录的 `legacy.json`，继续使用原有 12 个动作。

## Little Tools 1.4.0

### 桌面助手 1.0.0

- 截图可批量送到 PDF 工具、图片工坊、局域网传输或文件中转站。选图篮可另存为命名工作组，重启后恢复顺序。
- 支持自动或手动滚动截图，支持检查接缝。用本机 OCR 给截图建议分类，确认后应用。
- 「系统工具」共有 20 个入口。新增文件中转站、万能搜索、滚动长截图、屏幕取色、屏幕翻译、图片去背景、格式转换和番茄钟。可置顶、排序和继续使用上次打开的页面。
- 右键桌宠呼出快捷轮盘，Shift + 右键保留原菜单。可单独启用搜索和轮盘快捷键。按住 Shift 把文件拖到桌宠上即可连续暂存。
- 白龙、秋菊和星猫各有 72 帧动作，增加双宠互动、衣橱、节日换装、任务栏和窗口边缘动作，以及空闲省电。每位角色也可单独导入常服或冬装动作包。
- 隐私暂停时取消未完成的截图交接、停止识字、隐藏中转站并清除临时工作内容。已启动的局域网会话需要单独结束。

### 工具箱 1.3.0 和发布

- 修复切换页面后图片解码可能长时间等待的问题，图片工坊批处理和多图转 PDF 均支持离开页面后继续处理。请保持助手运行，完成后回到原工具下载结果。
- 桌面助手安装分阶段显示进度，失败时显示排查建议。支持对单个受管组件重试或修复。备份清单加入截图工作组和番茄钟记录，原图仍需单独备份。
- 新增中英文说明、使用动图和校验过的独立角色包。手动运行发布工作流只生成构建产物。推送与合集版本相符的版本标签，才会进入 GitHub Release 发布步骤。
- 升级后请先退出旧进程。保留原有数据目录并重新核对工具连接。全局快捷键、局域网传输和下载语言包均需主动开启。

### English summary

Save screenshot selections as named groups, stage files on the pet, capture scrolling content and process images, documents and media locally. The assistant adds eight built-in utilities, a pinnable wheel, two simultaneous companions and seasonal outfits. Batch image conversion and image-to-PDF jobs can continue while their tool page is hidden. Toolbox now reports installation stages and supports individual repair. Verified source downloads and three separate character packs are built from explicit manifests. Existing users should close the old application before upgrading and back up original screenshots separately.

## Little Tools 1.3.0 · Desktop Assistant 0.9.0

桌面助手接入八项合集工具，增加白龙、秋菊和星猫三位可切换角色。保留截图收纳、桌宠和工具独立运行方式。

Desktop Assistant gained integrated tool pages and the White Dragon, Chrysanthemum and Star Cat characters.
