<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### 和 Agent 一起写文档

Gallery 是一个在本地运行的文档编辑器：Agent 写文档的时候，你能像用 Notion 一样直接修改它。

你也可以直接编辑电脑上已有的 HTML、Markdown、CSV 和 Excel 文件。

**[在浏览器里试用](https://gallerydocs.com/zh/)**，不用安装，里面放了几份示例文档。

[English](../../README.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/hero-dark.webp">
  <img src="../../.github/readme/zh/hero-light.webp" width="100%" alt="一段循环的动图，画面是 Gallery 的一扇窗口，侧栏里有一个项目文件夹。第一幕「和 Agent 一起写文档」：发出一句请求以后，人在工作汇报里打字，Agent 的修改同时在旁边原地出现，新增标绿，删除标红，底部的差异条写着「Agent 已修改 +14 −13」，人点了「确认」。第二幕「打开本地文件夹」：点开一个 CSV，它显示成一张表，改掉其中一个标签，再点开一份 Excel 工作簿。">
</picture>
</p>

### 为什么做 Gallery

让 Agent 写文档的时候，我们经常会遇到一个问题：让它**写 Markdown**，但放不了交互式图表；让它**写 HTML**，但想自己改一改的时候又很麻烦；使用**在线文档**，本地 Agent 也没法用熟悉的文件工具直接读写。

Gallery 的解决办法是：

- 在 Agent 写的 HTML 和 Markdown 文件上加了一个像 Notion 的编辑器。
- 让 Agent 直接写文件，同时你也可以在页面上编辑，不用等它写完。
- Gallery 会自动合并两边的修改，标出 Agent 改了什么，遇到冲突则等你确认。
- 写好后可以导出独立的 HTML 等文件，能发给任何人看。

### 快速开始

**桌面版**：在 [Releases](https://github.com/Heycys/gallery/releases/latest) 下载 Windows 或 macOS 的安装包，装好就能用。Windows 版还没有签名，安装时系统会提醒你一下。

**命令行**：需要 Node.js 22.13 或更高版本。

```bash
npm i -g @heycys/gallery
gallery skill install
```

第二条命令会把配套 Skill 装进 Claude Code 和 Codex，让它们知道怎么用 Gallery。如果用的是桌面版或别的 Agent，可以在「设置」里打开「安装 Skill」，把里面的提示词发给它。

装好以后开一个新会话，你就可以对 Agent 直接说：

> 用 Gallery 把 `./research` 里的材料和数据整理成一份报告，包含结论摘要、对比表格和趋势图。

**接下来会发生什么：**

1. Agent 新建一份文档，并把预览地址发给你；
2. 打开页面后，Agent 每保存一次，新内容就直接出现在页面上，你可以随时书写、调版式或选中文字写批注；
3. 写好后，Agent 会自己检查一遍，然后把文档交给你。

想先自己看看的话，运行 `gallery open` 就可以。

### 打开你已有的文件夹

你可以把已有的文件夹加进侧栏，例如一个项目、一个笔记文件夹或一个 Obsidian 库。文件还在原来的位置，不会被复制或转换。

Markdown 可以直接编辑，网页可以改里面的文字，CSV 和 Excel 会显示成表格，PDF 和图片也能打开看。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/folders-dark.png">
  <img src="../../.github/readme/zh/folders-light.png" width="100%" alt="同一个项目文件夹里的两个文件左右并排。左边是「上线计划.md」，有提示块、表格和打了勾的待办；右边是「灰度任务.csv」，显示成一张表，仓库和结果两列带着颜色。">
</picture>
</p>

<details>
<summary>每种文件能做什么</summary>
<br>

| 文件 | 在页面上 | 确认、撤回 | 批注 | 历史版本 |
| --- | --- | :---: | :---: | :---: |
| Gallery 文档（`.html`） | 按块编辑 | ✓ | ✓ | ✓ |
| Markdown | 按块编辑 | ✓ | ✓ | ✓ |
| 其他网页 | 修改文字、图片和链接 | | ✓ | ✓ |
| CSV、TSV、JSONL | 当作表格编辑 | | | ✓ |
| 文本、JSON、YAML、LaTeX、代码 | 当作文本编辑 | | | ✓ |
| Excel | 修改格子、公式和格式 | | | |
| 图片 | 查看、裁剪、旋转 | | | |
| PDF、音频、视频 | 查看、播放 | | | |

按块编辑、修改网页和历史版本支持 2 MB 以内的文件。如果加进来的是 Obsidian 库，双链、标注、标签和嵌入都会按 Obsidian 的规则来读，但插件不会运行。

</details>

### 两边同时写，不中断

Agent 写入文件时，它写的内容就原地出现在页面上。你的光标、选区、撤销记录等都不受影响，Gallery 会逐块合并两边的修改。

Agent 新增的内容用绿色标出，删除的内容带着删除线用红色标出。底部的差异条可以「确认」或「撤回」它的修改。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/review-dark.png">
  <img src="../../.github/readme/zh/review-light.png" width="100%" alt="工作汇报的最后一节，Agent 改过的地方标成绿色和红色。有一句话用红框圈了出来，旁边的冲突卡片写着你和 Agent 同时改了同一处，列出你的版本和文件里的版本，下面有「保留我的」和「用文件里的」。右边是差异条「Agent 已修改 +14 −13」，带着「撤回」和「确认」。">
</picture>
</p>

当双方改到同一处，出现冲突时，会出一张卡片，把两个版本都列出来让你选择。

### 写批注，交回给 Agent

选中文字或一个块，写下要改什么，然后跟 Agent 说一句就可以：“照我的批注改一下，更新图表数据，保留我改过的结论”。

Agent 会自己读取批注，改好的会标成已完成。批注不会混进文档和导出的文件。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/notes-dark.png">
  <img src="../../.github/readme/zh/notes-light.png" width="100%" alt="工作汇报的第二节，有一张三个版本的对比表。正文里「v1.2+ 本周刚开始灰度，数据下周补上」标成黄色，旁边是一张正在写的批注：「数据出来后，表 1 和图 2 一起更新。」">
</picture>
</p>

### 有 HTML 的表现力，同时像 Notion 一样编辑

- **块编辑器**：可以拖动手柄移动块，输入 `/` 插入内容，也支持 Markdown 快捷输入，还能从 Notion 和飞书直接粘贴。
- **内容比 Markdown 更丰富**：流程图、分栏、选项卡、多维表格等，都可以放进一份文档里。
- **自定义图表和版式**：Agent 可以为你的数据单独画一张交互图，也可以照你的想法做一种特殊的版式，放进文档以后依然能整块移动。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/blocks-dark.png">
  <img src="../../.github/readme/zh/blocks-light.png" width="100%" alt="工作汇报的第一节：四张指标卡片，下面一段正文，再下面一行刚输入了「/」，打开了块菜单，菜单后面是一张三步的流程图。">
</picture>
</p>

### 本地文件与版本历史

你在页面上改一句话，Gallery 只改写文件里对应的那几行，`git diff` 可以逐行审阅：

```diff
 ## 回退办法
 
-一次通过率连续两天低于 70%，就关掉自动提 PR，只保留修改建议。
+一次通过率连续三天低于 70%，就关掉自动提 PR，只保留修改建议。
```

支持历史版本的文件也可以直接在 Gallery 中恢复。

### 还有这些

- **自己的首页**：可以摆放待办、最近编辑、倒计时这样的卡片。想要一张没有的卡片，跟 Agent 说，它可以做一张。
- **链接和搜索**：输入 `[[` 可以链接到另一个页面，搜索会查找你加进来的所有文件夹。
- **多维表格**：同一批记录可以显示成表格、看板、日历或图表。
- **导入和导出**：Word、PDF、EPUB 和 Notion 导出的 ZIP 都可以转成文档，写好的文档也可以导出成 PDF、Word 或 Markdown。

### 需要知道的

- **只在你的电脑上运行**：没有账号和云端，调用大模型的只有你自己的 Agent。登录系统后 Gallery 会在后台启动，可以在「设置」里关掉。它也会联网检查有没有新版本。
- **“一起写”指的是你和 Agent**：不支持多人协作，同一时间最好只让一个 Agent 写一份文档。
- **只打开你信任的文档**：网页里的脚本会放在沙盒里运行，但不保证完全隔离。
- **目前测过的**：主要在 Windows 11 上测，macOS 上试过基本的编辑，Linux 和 Firefox 还没测过。
- **这一页上的图**：用的是示例数据。动图里的输入框是后加的，平时在你自己的 Agent 里说就可以。

### 更多

- [使用手册](../manual.zh-CN.md) · [提问题](https://github.com/Heycys/gallery/issues) · [参与开发](../../.github/CONTRIBUTING.md)（英文） · [维护者文档](../internals.md)（英文）
- **写给 Agent**：如果你是正在读这份说明的 Agent，用[快速开始](#快速开始)里的两条命令安装 Gallery，然后读 [`SKILL.md`](../../skills/gallery/SKILL.md)，照它做。
- **许可证**：[MIT](../../LICENSE)。仓库里别人的作品和各自的许可证列在 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)（英文）。
