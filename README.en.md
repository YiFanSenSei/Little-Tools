# Little Tools

[简体中文](README.md) · [Desktop Assistant](tools/desktop-assistant/README.en.md) · [Changes](CHANGELOG.md) · [Release guide](docs/RELEASE.md)

Little Tools is a collection of local Windows utilities with a Chinese user interface. Collect several screenshots, put them in reading order, and send them to a PDF or a phone. Drop files on a desktop companion to stage them for another app. GitHub Radar can also help you pick an open-source project to try each week.

![Two synthetic screenshots saved as a group and sent to the file shelf and color picker](tools/desktop-assistant/docs/workflow.gif)

## Getting started on Windows 10 or 11

1. Extract the **entire** source ZIP or clone this repository. Open the directory that contains `tools.json`.
2. Double-click **安装工具箱.cmd** (install). It looks for Node.js 22.21 or later and npm. When needed, it downloads and checks a local x64 Node.js runtime under `.runtime/`. It also prepares the standalone window, PDF and QR components and attempts to create a shortcut. Git installation through winget requires confirmation.
3. Run **工具箱.cmd** (Toolbox). Search by name or task. The first launch may need a network connection. A browser can open the toolbox if the standalone window is unavailable.
4. Select **桌面助手** (Desktop Assistant). Its first build needs Git and internet access. Keep the collection together if you move it. The desktop application is assembled locally from pinned sources.

The collection does not enable scheduled scanning, model integration or LAN sharing during setup. You can start individual tools and keep them running when you close the toolbox.

## Using Desktop Assistant

Click **识别文字** on a screenshot or paste an image into **系统工具 → 屏幕翻译**. Read Chinese and English locally, zoom and check uncertain lines against the original, then copy your edits. No translation pack is required for text recognition.

![White Dragon, Chrysanthemum and Star Cat in regular and winter outfits](tools/desktop-assistant/docs/companions.gif)

- Enable collection in **截图收纳**, then use Win + Shift + S. Double-click the pet for recent items. Select **打开桌面助手** to open the full library. Other images copied to the clipboard can also be saved while collection is enabled.
- Use **系统工具** for the 20 tool entries. When asked, confirm the trusted collection directory containing `tools.json`. The eight integrated tools run from that directory. Alt + Left returns to the list while keeping the page open for this session.
- Drop files on the pet to open **文件中转站**. Hold Shift to stage them quietly. Drag the selection out or copy it to a folder. Closing the assistant clears the shelf and leaves original files in place.
- Double-click the pet and use the second row to try a high five, a heart, peekaboo, a five-hit ball rally or a short run. Under **宠物设置**, motion follows the display up to 240 fps by default. You can also select 120, 60 or 30 fps.
- Right-click for the wheel. Shift + right-click opens the full menu. Under **宠物设置**, choose one of the characters or add a companion. The optional Ctrl + Alt + K search and Ctrl + Alt + W wheel shortcuts are off by default.
- [Full guide](tools/desktop-assistant/README.en.md) covers screen capture, translation, privacy settings, optional character packs and troubleshooting.

## Tool directory

| Tool | What you can do | Default port |
| --- | --- | --- |
| [Toolbox](tools/toolbox/README.md) | Prepare, repair, launch, back up and restore tools | 3200 |
| [GitHub Radar](tools/github-radar/README.md) | Scan Trending, compare projects, save reading lists and weekly reports | 3210 |
| [Desktop Assistant](tools/desktop-assistant/README.en.md) | Collect and process screenshots, stage files and use desktop companions | 3220 in development |
| [File Organizer](tools/file-organizer/README.md) | Preview batch renames, sort downloads, review duplicate files and undo | 3231 |
| [Image Studio](tools/image-studio/README.md) | Resize, compress or convert images in batches | 3232 |
| [Quick Launch](tools/quick-launch/README.md) | Find apps, files and system actions | 3233 |
| [PDF Kit](tools/pdf-kit/README.md) | Combine, split and reorder PDFs or create a PDF from screenshots | 3234 |
| [LAN Drop](tools/lan-drop/README.md) | Share files and text temporarily on a trusted LAN | 3235 |
| [Inspiration](tools/inspiration/README.md) | Save and tag links, text snippets and images | 3236 |
| [System Widget](tools/system-widget/README.md) | View CPU, memory, GPU and network activity | 3237 |

## Command line

```sh
git clone https://github.com/YiFanSenSei/Little-Tools.git
cd Little-Tools
npm run toolbox
```

Run commands from the collection root. `npm start` opens GitHub Radar. `npm run list` lists the tools. `npm run tool -- github-radar scan` runs one scan. To opt into a weekly Windows task, run `tools/github-radar/安装每周任务.cmd`. The default time is Monday at 09:00 in Beijing.

```sh
npm test
npm run privacy:check
npm run release
```

For the assistant's separate build and tests, see the [desktop guide](tools/desktop-assistant/README.en.md#local-build). The [release guide](docs/RELEASE.md) explains how the verified ZIPs are built.

## Data and licensing

Keep the entire checkout when updating in place. Save your data before replacing or moving a directory. Each tool owns its local settings, data directory and dependencies. The assistant keeps screenshots in the Windows application data directory by default. Exports, local credentials, installed runtimes and user media are excluded from the source package.

Sharing via LAN Drop requires an explicit action and uses plain HTTP. Use it only on a trusted network. End the session when finished. Check screenshots for private information before sharing. See [security guidance](SECURITY.md).

The [MIT license](LICENSE) covers original code as specified in the repository. The pinned upstream desktop application and third-party illustrations have separate terms. See [Desktop Assistant licensing](tools/desktop-assistant/LICENSE.md) and [third-party notices](tools/desktop-assistant/overlay/THIRD-PARTY-NOTICES.md). Release assets include source overlays and optional character packs. Build the Windows application on your own machine.
