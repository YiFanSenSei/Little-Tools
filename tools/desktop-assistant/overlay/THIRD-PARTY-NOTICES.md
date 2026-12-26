# 第三方组件与素材

## 本机文字识别

- [PP-OCRv6 Small](https://github.com/PaddlePaddle/PaddleOCR) 的[文字检测](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx)、[文字识别](https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx)及对应字典通过 [@img-text-selection/model-ppocrv6-small 1.1.0](https://www.npmjs.com/package/@img-text-selection/model-ppocrv6-small) 安装。模型和字典按原文件打包，首次加载核验 SHA-256。包声明 Apache-2.0，随文件保留 LICENSE。
- 推理使用 [ONNX Runtime 1.31.1](https://github.com/microsoft/onnxruntime/tree/v1.31.1) 的 Node.js 和 Common 模块，随应用附带 [MIT 许可](licenses/onnxruntime-MIT.txt)。本机识别进程在加载推理库前设置 `ORT_DISABLE_TELEMETRY=1`，详见[运行库说明](https://github.com/microsoft/onnxruntime/blob/main/docs/Privacy.md)。
- 图片解码使用 [pngjs 7.0.0](https://github.com/pngjs/pngjs)，随文件保留 MIT 许可。打包时模型、解码器及本机运行库位于 `resources/local-ocr/`。公开的源码包仅包含依赖和版本清单。

## 本机媒体和翻译组件

应用构建时从 npm 锁定清单取得以下组件。公开源码包内不附带它们的编译文件或翻译模型。

- [@ffmpeg/core 0.12.10](https://github.com/ffmpegwasm/ffmpeg.wasm) 通过 Web Worker 在本机转换媒体。该 npm 包声明为 GPL-2.0-or-later。参考 [FFmpeg 项目](https://ffmpeg.org/)和[许可文本](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html)。
- [@browsermt/bergamot-translator 0.4.9](https://github.com/browsermt/bergamot-translator/blob/main/wasm/module/README.md) 提供本地翻译 Worker。应用使用原版构建资源，npm 包声明为 [MPL-2.0](https://www.mozilla.org/MPL/2.0/)。
- 可选语言数据按 [Mozilla 公开模型清单](https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models/records)的文件名、大小和 SHA-256 校验。应用在用户点击安装后，按方向从 Mozilla 附件服务下载到本机。清单记录在 `electron/language-files.json`。这些数据不按本项目的 MIT 许可分发。

## GIF 编码器

局部录屏使用 [gifenc](https://github.com/mattdesl/gifenc) 1.0.3。Copyright (c) 2017 Matt DesLauriers，按 MIT 许可使用，随应用附带 [完整授权文本](licenses/gifenc-MIT.txt)。

## 角色形象

### 白龙、秋菊与星猫

三位 Q 版角色参考项目提供的角色设定图，用 OpenAI 图像生成工具制作，再按帧校准位置与播放时长。GPT 娘、Claude 娘与 Gemini 娘为非官方拟人形象。名称仅用于区分角色，与相关品牌没有官方合作或背书关系。

- `src/assets/pets/gpt/` 为白龙，专属动作为展翼。
- `src/assets/pets/claude/` 为秋菊，专属动作为翻书。
- `src/assets/pets/gemini/` 为星猫，专属动作为捧星。

每套含 `idle.png`、`dance.png`、`rest.png`、`special.png`、`desk.png`、`snow.png`、`play.png`、`winter-play.png`、`stride.png` 和 `winter-stride.png`，每张 12 幅原画。源码目录的 `docs/companions.png` 与 `docs/companions.gif` 为角色预览。`docs/workflow.gif` 由隔离测试窗口生成，只包含示例卡片。可选角色 ZIP 由相同图集导出。原始设定图和个人上传形象不随项目提供。

图集与预览随本项目提供给用户运行和体验桌宠，代码的 MIT 许可不覆盖这些图片。项目未另行授予独立分发或商业使用许可。各文件的字节数与 SHA-256 见源码目录的 `binary-assets.json`。

## 0.6 内置角色动画

### 鲸鱼娘「深深」

文件：`src/assets/pets/shenshen/*.webm`（10 段原始透明动画）及从待机动画抽帧生成的 `poster.png`。下载文件未修改，尺寸与 Git blob 摘要记录在 `scripts/pet-assets-manifest.json`。海报仅用于静态预览，沿用动画素材许可。

素材来源：https://github.com/MerZlin/dsh-pet-indesktop/tree/main/assets/characters/shenshen/videos

原项目与素材来源：https://github.com/PC2005-cloud/dsh-pet

角色原型「溟月」：上善无形 https://space.bilibili.com/4456176 ；女仆鲸鱼娘设计：ZipZipPipe https://space.bilibili.com/4168597 ；动作素材由相关项目社区成员整理制作。

依据上游声明，角色形象与动画使用 CC BY-NC-SA 4.0（署名、非商业、相同方式共享）：https://creativecommons.org/licenses/by-nc-sa/4.0/ 。仅用于个人非商业版本，不能将这些素材声明为 MIT 或用于商业发行。上游声明：https://github.com/MerZlin/dsh-pet-indesktop/blob/main/THIRD_PARTY_NOTICES.md 。没有引入上游程序、API Key、聊天、OCR 或系统采集依赖。

### 像素基础角色

文件：`src/assets/pets/fox/`、`rubber-duck/`、`crab/` 下的 GIF，以及从对应待机 GIF 转换得到的 PNG 静态预览。GIF 原始文件未修改，下载摘要同上述 manifest。

来源：https://github.com/tonybaloney/vscode-pets 。小狐狸美术作者 Elthen；小黄鸭、小螃蟹美术作者 Marc Duiker。署名来源：https://github.com/tonybaloney/vscode-pets#credits 。上游 MIT 许可全文随附于 `licenses/vscode-pets-MIT.txt`。

组装后的本地应用保留本素材说明。

## 经典静态形象

- 文件：`src/assets/whale-girl.png`，本地默认桌面助手形象。
- 桌面图标：`build-resources/desktop-assistant.ico` 及 PNG 预览由上述原图转换尺寸与格式而成，适用相同的素材说明。
- 来源：https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget/blob/main/assets/DSniang1.png
- 说明：https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget/blob/main/PROVENANCE.md

参考仓库的代码使用 MIT，但该图片被维护者明确列为不适用 MIT 的美术素材。按用户要求用于本地版本，保留原文件，没有声称拥有其原创权或将它再许可为 MIT。公开再分发前需要明确素材授权。该图片与其桌面图标不随公开源码收录，只在首次本地组装时获取。

用户导入的自定义图片仅保存于本机用户数据目录，不加入源码或打包文件。图片权利由相应权利人保留。
