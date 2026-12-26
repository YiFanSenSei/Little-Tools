# Desktop Assistant 1.2.0

[简体中文](README.md) · [Collection](../../README.en.md) · [Changelog](../../CHANGELOG.md) · [Source and artwork terms](LICENSE.md)

Desktop Assistant collects screenshots on Windows 10 and 11. Its floating pet also acts as a file shelf, shortcut wheel and gateway to local tools. The interface is in Chinese. This guide includes the labels you will see.

## First launch

Run **安装工具箱.cmd** in the collection root and open **桌面助手**. With Node.js 22.21+, npm and Git already installed, you can run **启动.cmd** here. First launch downloads the pinned upstream project and assembles the application under `.runtime/`.

- Click to pet the character, double-click to open the recent six screenshots and drag to move. Hovering only changes the gaze. Click **打开桌面助手** for the full window.
- Right-click for the wheel. Keys 1–8 choose an entry and Esc dismisses it. Shift + right-click opens the full menu. **宠物设置** contains optional global shortcuts for the wheel (Ctrl + Alt + W) and search (Ctrl + Alt + K).
- Under **系统工具**, star a tool to pin it, drag in **排序** to change order, or open a recent tool. The wheel prioritizes the first five pinned items. Press Enter to open the first search result.

## Extract text from images

Open a screenshot in **截图收纳** and click **识别文字**. Click a box to select its text in the editor. Zoom in to check the original or use **核对** to review lines flagged for small type, ambiguous codes or low confidence. Edit and copy a selection or the whole result before switching images. The preview does not save edits or automatically index your text.

Select **框选识别** and drag on the original to read only one column or area. Esc cancels drawing. **识别整图** returns to the entire image. The source stays intact and no cropped copy is saved.

To read another picture, drop it into **系统工具 → 屏幕翻译** or paste with Ctrl+V. Recognition works without a translation pack. The initial source setup downloads the model with npm dependencies. Launching the source version checks the model files and attempts to repair a damaged install. The local PP-OCRv6 Small model handles Chinese and English, dark backgrounds, rotated images and long screenshots. Try **精细识别** and rerun for small text. Windows OCR remains an option if the corresponding language is installed. Verify dates, amounts, IDs and redactions against the original. The local model accepts up to 32 megapixels and 30,000 pixels on either axis. Rebuild an old index manually if needed.

## Work with screenshots

![Saving a screenshot group, staging files and picking a color](docs/workflow.gif)

1. In **截图收纳** turn collection on. Press Win + Shift + S for each shot. The assistant reads new clipboard images, so images copied from other apps may appear too. It cannot recover overwritten clipboard entries.
2. Select images, then choose PDF, compression, stitching, the file shelf or transfer to a phone. For a custom order, use **选图篮**. Use **连续复制** to copy the first image. Paste it, press Ctrl + Shift + J and paste the next one.
3. To resume later, open **截图工作组** from the basket and name the group. **放回篮子** restores the order. Keep up to 200 groups of 48 references each. Restoring a trashed original repairs its reference. Permanent deletion also loses the image for the group.
4. For stitching, use 2–24 images and review each overlap. For a single image, try translation, color sampling, background removal or conversion.
5. In **分类与识字 → 智能分类**, review suggested categories for up to 48 unclassified images. Local OCR and text patterns can recognize code, chat, tables, webpages and documents. Only checked suggestions are applied. Existing categories are retained.

Selection actions appear when you check an image. When the basket is open, its order takes priority. **更多操作** groups clipboard import, the data folder, duplicate detection, always-on-top, clipboard text history and pinned image controls.

The optional text index is stored locally in plain text and excluded from Toolbox backups. You can stop indexing and clear it. Check automatic redactions before sending files. You can also annotate, pin an image to the screen or record an area without audio (GIF up to 15 seconds, MP4 up to three minutes).

## System tools

The 20 entries include the existing launcher, clipboard history, file search and quick notes, eight new built-in tools and eight tools from the collection.

| Entry | How to use it |
| --- | --- |
| 文件中转站 · File shelf | Drop files onto the pet or the shelf. Hold Shift while dropping to skip prompts. Stage up to 100 files in batches. Check items in the desired order, then drag **拖出** into another app or use **复制到…**. With nothing checked, all available items are used. Changed files need to be added again. The list clears when the app exits. Original files stay in place. |
| 万能搜索 · Search | Search tools, apps, notes, captions, tags and indexed image text. File search starts only after you select a folder. It covers four levels and up to 50 hits. Use arrow keys and Enter. |
| 滚动长截图 · Scrolling capture | Place the page behind the assistant. Select the moving content, excluding sticky headers. Leave the pointer inside and press Enter. Use automatic or manual scrolling. Esc stops capture. Automatic mode sends actual wheel input, so keep the target window in front. Review the joins before saving. Limit of 36 frames or 75 seconds. |
| 屏幕取色 · Picker | Pick a screen pixel or click a point with the image magnifier. Copy HEX or RGB. You can delete or clear the last 24 colors. |
| 屏幕翻译 · Translation | Choose English → Simplified Chinese or the reverse. Select a region, drop or paste an image, or paste text. Reading images works without a translation pack. **安装或修复** downloads the selected verified model from Mozilla once. Leaving the page stops the download. Click **安装或修复** again to resume. You can remove packs locally. Offline text limit of 2,400 characters and 100 lines. |
| 图片去背景 · Background removal | Select the background color and adjust tolerance and feathering. Erase or restore details and save a transparent PNG. Best on flat backgrounds connected to the image edges. |
| 格式转换 · Conversion | Drop a single image, audio or video file. Choose a compatible format including PNG, JPEG, WebP, BMP, MP3, WAV, FLAC, OGG, M4A, MP4 or WebM. From video you can also extract the first frame, audio or a GIF of the first 12 seconds. Input and output limits are 180 MB and 240 MB. Use shorter clips if memory is limited. |
| 番茄钟 · Focus | Start with 25 minutes of focus and a five-minute break or set your own times. Switch pages freely. Each phase waits for confirmation before the next one. Check seven days of statistics. Timers reconcile on restart, with no alerts while the app is closed. |

### Collection integration

On first use, confirm the trusted folder containing `tools.json` and `tools/toolbox/scripts/assistant.mjs`. These tools run code from that folder. The assistant asks before installing additional components. Use **管理** to change the directory or disconnect.

Alt + Left returns to the list. The green dot marks pages kept for the current session. Save your work before closing a page or the assistant. The standalone hotkey window and the always-on-top widget use the same data, but they do not inherit unsaved drafts.

**发到手机** stages up to 48 files totaling 150 MB. Choose the adapter and start a session yourself. Check the receiving device and confirm the transfer. LAN Drop uses plain HTTP. Use only a trusted local network and end the session with **立即结束并清理**.

## Companions and packs

![The three characters performing their own gestures, resting at the desk and changing into winter outfits](docs/companions.gif)

Choose White Dragon (白龙), Chrysanthemum (秋菊) or Star Cat (星猫) under **宠物设置**. Each has 120 drawings including 12 distinct walking poses per outfit. When the matching character is active, saving a conversion triggers spread wings, a new local Radar report triggers a book gesture and favoriting a screenshot triggers a star. Radar reports require a connected collection.

If dragging made the pet larger on a scaled Windows display, quit the old version from the tray and start 1.1.1 or later. Movement and edge snapping now preserve the configured size.

Double-click the pet for a high five, a heart, peekaboo, a five-hit ball rally or a short run. Alt-click starts a high five, Shift-click sends a heart and Ctrl-click starts peekaboo. Click the glowing palm or the star to respond. Wake the pet and enable animations to play. The games respect reduced motion.

In **宠物设置**, choose a limit of 30, 60 or 120 fps, or follow the display up to 240 fps (default). Movement is time-based, the walk cycle runs at 20 drawings per second, and existing videos and GIFs keep their original timing. Moving a sleeping pet lets it keep sleeping. During a video change, the previous frame stays visible until the new clip is ready.

Use **衣橱与伙伴** to change expressions and outfits, or let another character join. With seasonal decorations and automatic outfits enabled, the winter outfit runs from December 20 to January 7. Pick a taskbar or window perch or let the pet roam. Idle power saving pauses animation and roaming after two minutes of inactivity.

The three characters are built in. To import an optional [release pack](https://github.com/YiFanSenSei/Little-Tools/releases), extract `desktop-pet-gpt.zip`, `desktop-pet-claude.zip` or `desktop-pet-gemini.zip`. In **导入角色包**, select `base/pet.json` or `snow/pet.json`. Each contains 21 GIF actions. In version 1.0 or earlier select `legacy.json` in the same folder for the original 12 actions. The built-in versions include the event reactions, automatic outfits and companion behavior. See [how to build packs](../../docs/RELEASE.md) and the [custom manifest example](README.md#本地角色包).

## Privacy and recovery

Turn on **隐私暂停** before handling private content. It stops collection and OCR, cancels pending handoffs, hides the file shelf and clears local previews and translation input. Items already sent to another tool, exported files and running LAN sessions stay under that tool's control.

Default storage is `LittleTools/DesktopCapture` under Windows roaming app data. Override it with `CAPTURE_DATA_DIR` before launch. Screenshots and personal skins stay outside the repository by default. If the index is damaged, the app attempts recovery and pauses collection. Check the library before turning it back on. Back up your original images separately.

## Local build

From this directory, with the Windows prerequisites installed, run

```sh
npm run setup
npm test
npm run build
npm run check:storage
npm run check:interaction
npm run check:ocr
```

To repair an incomplete installation, close the assistant and use the Toolbox repair button or `npm run repair`. Do not edit generated files under `.runtime/`. Local packaging with `npm run pack` is for personal use. See the [upstream and artwork notes](overlay/THIRD-PARTY-NOTICES.md) before redistributing anything. The collection only packages the source changes and approved assets.
