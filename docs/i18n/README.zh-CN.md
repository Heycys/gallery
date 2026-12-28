<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### 在自己的文件夹里，和 Agent 一起写文档

Gallery 是一个在本地运行的文档工作台：打开你已有的文件夹，就能像用 Notion 一样阅读和编辑里面的文档。修改直接保存在原来的文件里，你和 Agent 用的是同一份。

**[在浏览器里试用](https://gallerydocs.com/zh/)**，不用安装，里面放了几份示例文件，可以直接改。

[English](../../README.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/hero-dark.webp">
  <img src="../../.github/readme/zh/hero-light.webp" width="100%" alt="一段循环的动图，画面是 Gallery 的一扇窗口，侧栏里有一个项目文件夹。第一幕「交给 Agent，你接着写」：发出一句请求以后，人在工作汇报里打字，Agent 的修改同时在旁边原地出现，新增标绿，删除标红，底部的差异条写着「Agent 已修改 +14 −13」，人点了「确认」。第二幕「改一个数字，图表跟着变」：改了表格里的一格，下面的条形图跟着重画。第三幕「整个文件夹都在这里」：点开一个 CSV，它显示成一张表，改掉其中一个标签，再点开一份 Excel 工作簿。">
</picture>
</p>

### 为什么做 Gallery

让 Agent 写文档的时候，我们经常会遇到一个问题：它写好的计划、报告和笔记散在各个项目文件夹里，直接看源文件很累，想自己改一改的时候又很麻烦；如果换成使用**在线文档**，本地 Agent 也没法用熟悉的文件工具直接读写。

Gallery 不搬动这些文件，只是给你一个可以看、也可以直接改的页面。Agent 写的内容会出现在这个页面上，你改过的地方，Agent 下次读文件时也能看到。

### 快速开始

**桌面版**：在 [Releases](https://github.com/Heycys/gallery/releases/latest) 下载 Windows x64 或 macOS（Apple 芯片、Intel）的安装包，打开以后添加一个文件夹就可以用了，不需要先装 Node.js，没有 Agent 也能用。Windows 版目前是未签名的预览版，安装时系统会提醒你；Mac 版已签名并通过 Apple 公证。

**命令行**：需要 Node.js 22.13 或更高版本，浏览器可以用 Chrome、Microsoft Edge 或 macOS 上的 Safari。

```bash
npm i -g @heycys/gallery
gallery skill install
gallery open
```

第二条命令会把配套 Skill 装进 Claude Code 和 Codex，你装了哪个就装进哪个。如果你用的是桌面版或者别的 Agent，可以在「设置」里打开「安装 Skill」，把里面的提示词发给它。装好以后开一个新会话，就可以直接对 Agent 说：

> 用 Gallery 把 `./research` 里的材料和数据整理成一份报告，包含结论摘要、对比表格和趋势图。

### 打开你已有的文件夹

在侧栏右上角的新建按钮里选「添加文件夹…」，就能把一个文件夹按它在硬盘上的样子放进侧栏，可以是一个项目、一个笔记文件夹，也可以是一个 Obsidian 库。里面的文件不会被复制或转换：Markdown 按块编辑，CSV、JSONL 和 Excel 显示成表格，PDF 可以直接看，任意两个文件还能左右并排。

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

Agent 写入你正开着的 Gallery 文档或 Markdown 文件时，它写的内容会原地出现在页面上。你的光标、选区、撤销记录等都不受影响，Gallery 会逐块合并两边的修改。Agent 新增的内容用绿色标出，删除的内容带着删除线用红色标出，底部的差异条可以「确认」或「撤回」它的修改。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/review-dark.png">
  <img src="../../.github/readme/zh/review-light.png" width="100%" alt="工作汇报的最后一节，Agent 改过的地方标成绿色和红色。有一句话用红框圈了出来，旁边的冲突卡片写着你和 Agent 同时改了同一处，列出你的版本和文件里的版本，下面有「保留我的」和「用文件里的」。右边是差异条「Agent 已修改 +14 −13」，带着「撤回」和「确认」。">
</picture>
</p>

当双方改到同一处，出现冲突时，会出一张卡片让你选择。Agent 照着旧内容重写整个文件、把你刚保存的修改改回去时，也会出卡片。

### 写批注，交回给 Agent

选中文字或一个块，点「批注」，写下要改什么，写完以后跟 Agent 说一句就可以：“照我的批注改一下，更新图表数据，保留我改过的结论”。Agent 会用 `gallery notes` 读取批注，改好的会标成已完成。批注存在 Gallery 的数据目录里，不会混进文档和导出的文件。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/notes-dark.png">
  <img src="../../.github/readme/zh/notes-light.png" width="100%" alt="工作汇报的第二节，有一张三个版本的对比表。正文里「v1.2+ 本周刚开始灰度，数据下周补上」标成黄色，旁边是一张正在写的批注：「数据出来后，表 1 和图 2 一起更新。」">
</picture>
</p>

### 像 Notion 一样编辑

拖动手柄可以移动一个块，输入 `/` 可以插入表格、公式和代码。如果一份内容用普通的 Markdown 放不下，可以让 Agent 写成一份 Gallery 文档。它是同一个文件夹里的一个 `.html` 文件，里面可以有流程图、分栏、多维表格，还有 Agent 为手上的数据单独画的图表，编辑起来和别的页面一样。写好后可以导出独立的 HTML 文件，发给任何人都能看，也可以导出 PDF、Word 或 Markdown。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/blocks-dark.png">
  <img src="../../.github/readme/zh/blocks-light.png" width="100%" alt="工作汇报的第一节：四张指标卡片，下面一段正文，再下面一行刚输入了「/」，打开了块菜单，菜单后面是一张三步的流程图。">
</picture>
</p>

### 文件还是普通的文件

你在页面上改一句话，Gallery 只改写文件里对应的那几行，`git diff` 可以逐行审阅：

```diff
 ## 回退办法
 
-一次通过率连续两天低于 70%，就关掉自动提 PR，只保留修改建议。
+一次通过率连续三天低于 70%，就关掉自动提 PR，只保留修改建议。
```

不用 Git 也可以回到以前的样子。一个文件在 Gallery 里打开过以后，无论是你还是别的程序改了它，Gallery 都会存下一版（Excel 和图片除外），在「历史版本」里可以恢复，文件改名或移动以后也还在。最近的 30 版都会留着，再早的每小时留一版，最多再留 50 版。历史版本和批注放在 Gallery 自己的数据目录里，不放进你的文件夹。

### 还有这些

- **链接和搜索**：输入 `[[` 就能链接到另一个页面，也能看到有哪些页面链接到这一篇。搜索会查找你加进来的所有文件夹，文档查全文，Excel、PDF 和代码文件只按名字找。
- **多维表格**：同一批记录可以显示成表格、看板、列表、卡片、日历或图表。
- **自己的首页**：首页上可以摆放待办、最近文档和倒计时这样的卡片。想要一张没有的卡片，跟 Agent 说，它可以做一张。
- **导入**：Word、PDF、EPUB 和 Notion 导出的 ZIP 都可以转成 Gallery 文档。

### 需要知道的

- **只在你的电脑上运行**：服务只监听 127.0.0.1，没有账号，没有云端，调用大模型的只有你自己的 Agent。在 Windows 和 macOS 上，第一次打开以后，它会在你登录系统时在后台启动，在「设置」里可以关掉「开机自启动」。
- **会联网的地方**：Gallery 大约每天检查一次新版本，桌面版会在后台下载好，等你选「重启并更新」时再安装；Mac 版下次启动时也会装上已经下载好的更新。Markdown 里的网络图片默认会加载，在「文件夹设置…」里可以关掉。网页书签和嵌入也要联网，天气这类卡片会先问你。
- **“一起写”指的是你和 Agent**：Gallery 没有云同步，也没有多人协作。同一时间只让一个 Agent 写一份文档。
- **只打开你信任的文档**：Gallery 文档里，Agent 画的图表在隔离的沙盒里运行，别的脚本不会运行。其他网页会运行自己的脚本，Gallery 把它们放在沙盒里，默认尽量拦下联网，但不保证完全隔离。所以还是建议只打开你自己或你的 Agent 写的文档。
- **界面语言**：界面有简体中文和英文两种，可以在「设置」里换。
- **目前测过的**：Windows 11 上的 Chrome、Edge 和桌面版，桌面版的安装包每次发布时还会自动安装、更新、卸载一遍。Mac 版每次发布时会自动安装并检查一遍，真人只在较早的版本上试过基本的编辑。Linux、Firefox 和触屏设备都没测过，中文输入法只做过模拟测试。
- **这一页上的图**：产品的画面都是真实的，里面的内容是示例数据。动图是用截图拼起来的，标题、鼠标指针、文字光标和输入框是后加的（Gallery 里没有这个输入框，请求是在你自己的 Agent 里发的），底部的差异条在动图里往上挪过一点。

### 更多

- [使用手册](../manual.zh-CN.md) · [维护者文档](../internals.md)（英文） · [提问题](https://github.com/Heycys/gallery/issues) · [参与开发](../../.github/CONTRIBUTING.md)（英文）
- **写给 Agent**：如果你是正在读这份说明的 Agent，用[快速开始](#快速开始)里的命令安装 Gallery，然后读 [`SKILL.md`](../../skills/gallery/SKILL.md)，照着里面写的做。
- **许可证**：[MIT](../../LICENSE)。仓库里别人的作品和各自的许可证列在 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)（英文）。
