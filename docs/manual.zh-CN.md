# Gallery

**Gallery — Where humans and AI agents create together.** An agent-first, HTML-native workspace where AI agents write HTML, humans edit in a Notion-like interface, and both stay in sync.

Gallery 是一个本地的文档工具：AI Agent（Claude Code、Codex 等）把材料、数据和实验结论写成 HTML 文档，你在浏览器里像用 Notion 一样直接改，双方的修改自动合并；写完导出成一个可交互、可复核、可离线分享的单文件 HTML。它由两部分组成：命令行程序 `gallery`（npm 包 `@heycys/gallery`，带一个只监听本机的本地服务和浏览器里的工作台），和一个很薄的 Skill（告诉 Agent 怎么写文档、怎么用 `gallery`，由 `gallery skill install` 装好）。

Agent 只负责内容和组件选择：排版、配色、深浅色主题、响应式布局、表格对齐与排序都由共享组件完成；公式由本地打包的 KaTeX 渲染，代码高亮由本地打包的 Shiki 完成。图表没有预设的样式：文档自己的脚本用 `DocCharts.define` 定义一次图表类型（用 D3 画），每张图是一个图形块，各带自己的数据（一段 JSON，或者页面上的一张表格：读者改了表格，图跟着重画）；图形的边框、坐标轴外观、主题颜色和重画由共享组件负责，页面编辑时整个图形可以删除和移动。示意图、时间线、架构图用文档自己的 HTML 或 SVG 画，也是图形。

## 要求

- npm 包：Node.js 22.13 或更高版本（https://nodejs.org 的 LTS 版），macOS、Linux 或 Windows。桌面版安装包（Windows 和 macOS）不需要事先装 Node.js 和 npm，见下面的“安装”。
- 在浏览器里编辑：桌面版 Chrome、Microsoft Edge 或 macOS 上的 Safari。`gallery check` 给卡片和整体块截图、PDF 导出，都用电脑上装好的 Chrome 或 Edge，不另外下载浏览器；`GALLERY_BROWSER=<程序路径>` 可以指定一个。桌面版的窗口自己就是浏览器，导出 PDF 时电脑上没有 Chrome 或 Edge 也行（见“桌面版安装包”）。

## 安装

Gallery 有两种装法：**桌面版安装包**像别的应用一样安装、双击打开，窗口里就是工作台，没有 Agent、没有 Node.js 的人也能用；**npm 包**是命令行程序 `gallery`，在浏览器里打开工作台，也是 Agent 用的那个。两者的文档、数据文件夹和后台服务是同一份，可以同时装（见下面的“桌面版安装包”）。先说 npm 包：

```bash
npm i -g @heycys/gallery
gallery --version
gallery skill install
```

`gallery skill install` 把和这个版本配套的 Skill 写到 Agent 读 Skill 的地方：Claude Code 是 `~/.claude/skills/gallery`（设置了 `CLAUDE_CONFIG_DIR` 时是它下面的 `skills/gallery`），Codex 是 `~/.codex/skills/gallery`（设置了 `CODEX_HOME` 时是它下面的）；两个都装了就两个都写，都没有就写 Claude Code 的。`--agent claude|codex` 只写一个，`--project` 写进当前项目的 `.claude/skills/gallery`（或 `.codex/skills/gallery`，Codex 是否读项目里的 Skill 还没有验证），`--dir <文件夹>` 写到任意文件夹（用于别的 Agent）。写过的文件夹都记在本机的一个小清单里（`skill-folders.json`，放在 Gallery 的数据文件夹里，见下面的“文件夹和文档”：Windows 在 `%LOCALAPPDATA%\gallery`），`gallery --version` 连同它们一起检查。以后升级 `gallery` 不用再运行这条命令，旧的 Skill 会跟上来（见下面的“更新”）；Skill 没变时它什么都不做。也可以不用命令，把 `gallery-skill-<版本>.zip` 解压到 Agent 的 Skill 目录。

只给 Agent 装了 Skill 也可以。Agent 会先找 `gallery` 命令，找不到时再查桌面版自带的命令。如果两处都没有，Agent 会在你同意后用 `npm i -g @heycys/gallery@^0.5.1` 安装。

- macOS、Linux 上 `npm i -g` 报 `EACCES`（npm 的全局目录属于系统）：不要用 `sudo`，执行 `npm config set prefix ~/.npm-global`，把 `~/.npm-global/bin` 加进 `PATH`，重开终端再装；或者每个命令都写成 `npx -y @heycys/gallery@^0.5.1 <命令>`（每次慢几秒，适合不能全局安装的沙箱和 CI）。
- Windows PowerShell 提示“禁止运行脚本”（`gallery.ps1`）：改用 `gallery.cmd`，或者执行一次 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`。
- 命令名很短，在 Agent 的权限设置里允许一次 `gallery *` 就够了。

**更新 Gallery 和 Skill**

- 只想查有没有新版，可以让 Agent 运行 `gallery update --check --json`。这条命令会立即检查，不安装更新。
- 要更新时，运行 `gallery update`。只装了全局 npm 包时，命令更新它并核对版本。如果也装了桌面版，默认走桌面版，最后由你确认重启。要单独更新全局 npm 包，用 `gallery update --npm`。旧命令不认识 `update` 时，有桌面版就先用「设置 › 关于 Gallery」。只有全局 npm 包时可运行 `npm i -g @heycys/gallery@latest`。
- Agent 每次新会话会运行一次 `gallery --version`。它会同步当前安装自带的新版用户 Skill，包括先前用 `--dir` 安装、登记在项目外的那份。项目中的 Skill 由你决定是否更新。用户 Skill 同步失败时可在检查目录权限后运行 `gallery update --sync-skills`，使用 npx 时可运行 `npx -y @heycys/gallery@latest update --sync-skills`。同步后新开一次 Agent 会话即可使用。

### 桌面版安装包

桌面版自带运行环境和 Gallery 命令，可以直接安装。它和 npm 版默认共用同一个本地服务和数据文件夹。请从 [Gallery 发布页](https://github.com/Heycys/gallery/releases) 下载对应版本的安装包，在发布说明中查看这一版的签名和公证情况。

- Windows x64 下载 `Gallery-Setup-<版本>-x64.exe`。0.5.1 的 Windows 安装包为未签名预览版。
- Mac 打开苹果菜单里的“关于本机”查看芯片。Apple 芯片下载 `Gallery-<版本>-arm64.dmg`，Intel 下载 `Gallery-<版本>-x64.dmg`。0.5.1 的两个 Mac 安装包都使用 Developer ID 签名并通过 Apple 公证。
- 附件里的 `SHA256SUMS.txt` 列着每个安装包的 SHA-256，下载后可以核对：Mac 在终端里 `shasum -a 256 -c SHA256SUMS.txt --ignore-missing`，Windows 用 `Get-FileHash <文件>`，再和它比。装了 GitHub CLI 的，`gh attestation verify <文件> -R Heycys/gallery` 能证明它是公开仓库的 GitHub Actions 从这个标签构建出来的。
- 一个版本刚在 Release 页发布的二三十分钟里，安装包可能还没传完。

**Windows 怎么装。** 双击安装程序，向导里可以改安装位置，默认装在 `%LOCALAPPDATA%\Programs\Gallery`。按当前用户安装，不要管理员权限。装好以后开始菜单里有 Gallery；给 Agent 用的 `gallery` 命令（`gallery.cmd`、`gallery.ps1` 和给 Git Bash 用的 `gallery`）也装在安装位置的 `resources\bin` 里，安装程序把这个文件夹加进了你的用户 PATH（已经开着的终端要重开才认得；卸载时去掉）。装在已经开着的 Gallery 上时，安装程序先让后台服务把手上的保存做完再停下，再覆盖。卸载在“设置 › 应用”里，只删程序：文档、数据文件夹和设置都不动。

**Mac 怎么装。** 打开 DMG，把 Gallery 拖进“应用程序”，从那里打开。直接从 DMG 或“下载”文件夹里运行时，Gallery 会问要不要挪到“应用程序”：建议挪，否则 macOS 会把它放在一个随机的路径里运行，开机自启动和命令的路径就不对了。给 Agent 用的命令是应用里的 `Gallery.app/Contents/Resources/bin/gallery`；想在终端里直接敲 `gallery`，用应用菜单“Gallery › 安装 gallery 命令…”（要管理员密码，在 `/usr/local/bin` 建一个指向它的链接；那里已经有别的 `gallery`，比如 npm 装的，它不会去盖）。不装也行：“安装 Skill”给 Agent 的提示词里写的是命令的完整路径。

**如果系统阻止安装或打开**

先核对下载来源、版本、处理器架构和发布页列出的 SHA-256。校验不一致时请停止安装。如果仍有疑问，可以把版本、系统和提示文字发到 [Gallery 问题页](https://github.com/Heycys/gallery/issues)，注意隐去个人信息。

- Windows 的 SmartScreen 会检查下载文件的信誉。遇到警告时请看 [Microsoft 的应用和浏览器控制说明](https://support.microsoft.com/zh-cn/windows/security/windows-security/app-browser-control-in-the-windows-security-app)。
- Mac 如果提示「已损坏」或「无法验证开发者」，请先停止安装。文件损坏或被修改也可能导致报警。请参考 [Apple 的安全打开说明](https://support.apple.com/zh-cn/102445)，保留系统保护设置。

**和 npm 包一起装。** 两边默认共用一份数据和一个本地服务。文件夹登记、历史和显示偏好都能共用。桌面应用与 npm 命令分别更新。如果服务版本不兼容，Gallery 会提示需要更新哪一份。Windows 的 PATH 里可能有两条 `gallery` 命令，终端优先运行排在前面的那条。

**安装 Skill 和检查更新**

- 「安装 Skill…」给一段通用的提示词，复制发给自己的 Agent（Claude Code、Codex 或别的），它就会用这台电脑上能跑的那条 `gallery` 命令把 Skill 装好；装好以后开一个新会话。桌面版给的是自带命令的完整路径，所以不用等 PATH 生效。npm 包的窗口里也有这一项。
- 在「设置 › 关于 Gallery」可查看当前版本，点「检查更新」会立即检查。打开工作台时会自动查询，持续使用时和切回窗口时也会查看本机缓存。正常结果通常保留 24 小时。失败或平台安装包还没传完时，会更早重试。设置 `GALLERY_NO_UPDATE_CHECK=1` 可以关闭后台检查。
- 支持应用内更新的桌面版会在后台发现新版本后自动下载。进度可在「设置 › 关于 Gallery」查看。下载和校验完成后，左下角切换外观的按钮左边会出现圆形下载图标。点图标，选「重启并更新」即可立即更新。选「稍后」可继续工作，图标会保留。签名版 Mac 也会在下次启动时应用已就绪的更新。
- 浏览器、需手动安装的版本和下载失败时，点「设置」旁的「有新版本」查看更新方式或重试。
- npm 版会显示可复制的更新命令。npx 会在下次运行时获取版本，源码运行时不自动检查。
- 第一次打开 0.5 版的工作台时，正中会出一张入门引导：四页，讲添加文件夹、查看各种文件、新建文档和让 Agent 来写，左右翻看，关上就不再出现（同一台电脑上网页版和桌面版只出一次）。想再看，在「设置 › 关于 Gallery」点「再看一遍入门引导」。
- 桌面版自带的 `gallery --version` 会读取这份桌面版上次检查的结果。要让 Agent 立即查询，用 `gallery update --check --json`。

**窗口、关闭和后台服务。** 窗口没有系统的标题栏和菜单栏，工作台的顶栏就是标题栏；菜单靠快捷键用（Windows 上单按一下 Alt 把整个菜单弹出来）。关掉窗口不停后台服务（和 npm 包一样，Agent 可能正在用）；Windows 上关掉最后一个窗口，应用就退出，Mac 只关窗口，点程序坞的图标再开。“文件 › 退出并停止后台服务”把后台服务也停掉。窗口的位置和大小会记住；同一个数据文件夹只开一个 Gallery，再次启动只是把已开的那个带到前面。关窗口、退出、关机或注销之前，先请页面把还没存进文件的字交给文件（最多等 5 秒）；交不上（后台服务停了、超时，或者 CSV、JSONL 的修改还在卡片上）时问一句“仍然关闭 / 取消”，并说清字是不是还留在这台电脑上。

**标签。** 一个窗口里开着两个以上的页面时，顶栏左边的文档名和保存状态换成一排标签（每个标签是侧栏那一行的图标和名字，重名的后面淡淡写上所在的文件夹，光标停上去显示完整路径）；只开一个页面时，顶栏和以前一模一样，右边的按钮也一直不动。平常在侧栏里点一下，仍是在当前标签里换页面，不会越点标签越多；要新开一个标签，按住 Ctrl（Mac 上按 ⌘）点侧栏里的文档（收藏、合集里的文档、扩展的条目、侧栏头部的自定义页也一样）或文档里的链接，或者用鼠标中键点，或者双击侧栏里的这一行（像 VS Code：第一下已经在当前标签里打开了它，双击把它挪到右边一个新标签，当前标签回到点之前的那一页；已经开着的就只是换过去）（右键菜单里没有「在新标签页中打开」，只有「在右侧打开」「在新窗口中打开」）；Ctrl/⌘+T 打开快速打开（见下面“快速打开”），选中的文件开在新标签里。同一个文件已经开着，就直接换到它的标签，不会开两份。点标签换过去，点它的 × 或用鼠标中键关掉；放不下时一排标签横着滚（触控板横滑、Shift+滚轮、竖着的滚轮都行，没有滚动条），被挡住的那一边有一道窄的渐隐；按住标签左右拖动能排顺序，新的顺序重启后还在。标签上的小圆点：橙色是还有字没写进文件，红色是有冲突待处理，蓝色是在别处被改过。键盘：Ctrl+Tab、Ctrl+Shift+Tab（也可以用 Ctrl+PageDown、Ctrl+PageUp，Mac 上还有 ⌘⇧]、⌘⇧[）按顺序换标签，在文档里打字时也管用；开着两个以上标签时 Ctrl/⌘+W 关掉当前标签，关整个窗口改按 Ctrl/⌘+Shift+W，只开一个标签时 Ctrl/⌘+W 照旧关窗口。**换标签、关标签都不丢字**：关之前先等正在保存的存完（这时标签变淡）；字留在这台电脑上（服务连不上时）就直接关，左下角说一句并给「重新打开」；字既没写进文件、也没地方存的时候才问一句「还有修改没存进文件」。每个标签有自己的返回和前进（菜单“视图”里的“返回”“前进”，也就是 Alt+←、Alt+→，Mac 上 ⌘[、⌘]；还有鼠标的后退、前进键；界面上不放这两个按钮），不会退到别的标签看过的页面。文件在 Gallery 外面被改了名、或在侧栏里拖到了别的文件夹，标签跟着换名字和位置；文件进了回收站、被删掉、所在的文件夹从侧栏移除或找不到了，标签留在原处变灰，点开说它上次在哪、为什么，不会拿同名的别的文件顶替，撤销删除或把文件夹加回来，标签自己接上。退出、关机或重启电脑后再打开，每个窗口和它开着的标签都会回来（先只载入当前那一个，别的点到时才载入）。在两个标签之间来回切大文档很快：刚离开的那一篇 Markdown 会在后台留一会儿，切回去马上就能用，停在离开时的地方（1 MB 的 Markdown 从每次六秒多变成零点一秒多）。

**浏览器里的标签。** 在浏览器里用 Gallery 也有这一排标签，同样只在开着两个以上（或分屏）时才出现。浏览器自己的快捷键照旧归浏览器：Ctrl/⌘+T、Ctrl/⌘+W、Ctrl+Tab、Ctrl/⌘+1–9 是浏览器的标签页，Ctrl/⌘+P 是打印（快速打开用 Ctrl/⌘+K 的搜索）。按住 Ctrl/⌘ 点、用中键点、双击侧栏里的文档（自定义页、扩展的条目、搜索结果也一样），和桌面版一样开在 Gallery 的新标签里，标签条马上出来（不开浏览器的新标签页）；侧栏的「···」和右键菜单里只有「在右侧打开」。在搜索里按 Ctrl/⌘+Enter，也开在 Gallery 的新标签里。自定义页和扩展条目顶栏右上角的「···」里还有「在新标签页打开」，开的是浏览器的新标签页；右键标签里没有它（浏览器里的“新标签”指 Gallery 自己的标签）。点标签换过去，点 × 或中键关掉，右键标签有关闭和分屏的各项。刷新页面后标签和分屏都回来；关一个还有字没存进文件的标签时会问一句；关整个浏览器标签页时浏览器照旧提醒。返回、前进是浏览器自己的，换标签也算一步。

**分屏。** 窗口可以左右分成两栏：两篇文档，或者同一个文件的两种视图（文档和源码、表格和原文），并排看、并排改。最多两栏。桌面版和浏览器里一样，只是浏览器里没有 Ctrl/⌘+P 的快速打开和 Ctrl/⌘+1、2（它们是浏览器的打印和换标签页）。每栏单独显示顶栏。只有一个标签时，向下滚动才会出现顶栏下的细线，回到顶部就消失。有多个标签时，这条线一直显示。

- **怎么开。** 右键一个标签，选「在右侧打开」；右键侧栏里的文档（收藏、合集里的文档也一样），选「在右侧打开」；按住 Alt 点侧栏里的文档、点搜索的结果；在快速打开（Ctrl/⌘+P；浏览器里用 Ctrl/⌘+K 的搜索）里选中文件按 Alt+Enter；或者用菜单“视图 › 向右分屏…”（Ctrl/⌘+Shift+\，浏览器里直接按这个键），它打开快速打开，选中的文件开在右侧。已经分屏时，这些都开在没有焦点的那一栏（它在左边，就写「在左侧打开」）。要开的文档已经显示在另一栏时，只是把焦点移过去，不会开两份。
- **把侧栏里的一页拖过去。** 按住侧栏里的一篇文档往右拖到放文档的那一块，松手的地方决定它开在哪，一块淡蓝的圆角框（没有边框线）一进去就亮，不用等，从左边换到右边时直接换过去、不滑：拖到左边缘、右边缘（各占这一块宽度的 28%），蓝框盖住它将要占的那半边，松手就在左侧或右侧分屏打开，原来的页面到另一侧；拖到顶栏（开着几个标签时就是标签条那一条），蓝框盖住顶栏，松手开成新标签。拖到中间：显示的是 Gallery 文档时，块和块之间出现一条横的插入线（和拖动块时的那条一样），停在一段的下半截线在它下面、上半截在它上面，最后一块下面的空白在末尾、标题上在第一块前面，松手就在那里插入一段，里面是这一页的引用；一个地方插不了段落（比如多页表格的页签那一行）时，那里照左右各一半分屏。显示的是 Markdown、PDF、图片、网页、代码、表格这些插不了引用的，整块左右各一半就是左侧、右侧分屏的落点。已经分屏时，落在哪一栏就开在哪一栏（另一栏不动，那一栏原来的标签还在标签条上），Gallery 文档的中间照旧插入。拖的就是这一栏显示着的那一页、文件夹那一行、多选的一批，都不分屏。拖回侧栏照旧是排顺序或移动，Esc 取消，落在别处什么也不发生。窄到放不下两栏时，分出来的另一栏先收着（见下面“太窄”），所以左右边缘的蓝框盖住整块，松手就只看到拖过去的那一页。侧栏收起、从左边滑出来的侧栏里拖出一页时，指针一离开它，它就收回去，不挡左边缘。
- **焦点。** 点哪一栏、在哪一栏打字，哪一栏就是当前的：标签条里选中的就是它的标签（两栏顶上没有别的线或底色来区分）；顶栏的标题、保存状态、批注、「更多」、图片和 PDF 的工具和快捷键都是这一栏的。标签条里另一栏的标签带淡淡的底色，光标停上去写着它在左侧还是右侧。也可以按 Ctrl/⌘+1（聚焦左侧）、Ctrl/⌘+2（聚焦右侧；只在桌面版），或者点另一栏的标签。换焦点只是换焦点：另一栏不重新载入、不等保存、不丢字，两栏各写各的文件。
- **拖分隔线。** 拖中间的分隔线调两栏的宽度（每栏至少 360 像素），双击恢复一半一半。光标停在分隔线上，中间出现一排小点的手柄，点它（或者右键分隔线）有「交换两侧」「关闭左侧」「关闭右侧」「恢复一半一半」。
- **右键标签。** 「在右侧打开」（这个标签还没显示在哪一栏时）、「交换两侧」「关闭这一侧」（它显示在某一栏时）、「取消分屏」，还有关闭标签页、关闭其他标签页，桌面版再有在新窗口中打开（浏览器里没有这一项）。「交换两侧」只是左右对调，页面不重新载入；「关闭这一侧」和「取消分屏」先让那一栏把没存的字存好，它的标签还留在标签条上；分屏时按 Ctrl/⌘+W 关掉当前这一栏的标签，分屏随之收起。
- **同一个文件，两种视图并排。** 窗口只有一个标签页时，在 Markdown、Gallery 文档、网页、CSV 或 JSONL 的「更多」中，把「切换为源码视图」切到「在右侧打开源码」。点源码那一栏的「源码 ×」或选「退出源码视图」，就会收起这一栏，回到原来的文档或表格。打开新标签页也会收起并排的源码。已经有多个标签页时，仍可在当前标签页切换源码视图。若分屏看的是两个不同文件，退出源码视图只影响当前文件。Markdown 的文档视图和源码、CSV 和 JSONL 的表格和原文，两边都能改：点哪一栏、焦点到哪一栏，就在那一栏写，另一栏跟着文件的每次保存马上更新，页面上不出提示，也不用点按钮。点进去以后马上打的字（包括正在用输入法打的、换过去的途中又点了别处接着打的、跟着的那一栏正好在重新显示时打的）不会丢，换过去时原来那一栏还没存的字先写进文件。原来那一栏的字只留在这台电脑上、有冲突卡片没处理、或者没及时回答时不换，会说为什么；在这一栏打的字不写进去，提示里列出全部（之后接着打的也加进同一条提示，直到点到别的地方），带「下载成文件」；那一栏的字写进文件以后再点这一栏，这些字照原来的位置写进去，提示收起。另一栏还有没写进文件的字时，共用的标签上的点和顶栏的状态照它说。Gallery 文档和网页的源码只能看。同一个文件的同一种视图不会开两份，再开一次只是把焦点移过去。
- **太窄、关窗口和重启。** 放文档的那一块窄到放不下两栏（不到 721 像素）时，只显示当前这一栏；另一栏没有关，里面没存的字和位置原样留着，窗口放宽它就回来，窄的时候点它的标签也能把它显示出来。关窗口、退出、关机之前，两栏的页面一起把没存的字存好，选「取消」以后两边的字都还在；下次打开，两栏、各自的文档、宽度和焦点都回来。分屏时，刚离开的 Markdown 不再在后台留着（见上面“标签”），切回去要重新载入。
- **Agent 看得见。** `gallery status` 分开列出两栏：当前这一栏是「正在看」，另一栏写「分屏的另一侧显示着」。

**打开文件。** “文件 › 打开文件…”（Ctrl/⌘+O，可以多选）、把文件拖到窗口的侧栏或空白处、或者（Windows 上）在资源管理器的“打开方式”里选 Gallery，都能直接打开 `.html`、`.md`、`.csv`、`.jsonl` 这些 Gallery 认得的文件，也能打开图片、PDF、音频和视频（在它们自己的查看视图里，只看不改，见“文件夹里的 Markdown、CSV、JSONL、网页和文本文件”一节的“图片、PDF、音频和视频”；拖到侧栏或空白处的图片就是打开它，落在文档正文里的图片和文件照旧是插入，不会被当成要打开的）。网络路径和设备路径不打开，会用一句话说明。从系统打开的文件开成前面那个窗口的新标签，已经开着的直接换过去（文件在另一个窗口的标签里开着时，换到那个窗口的那个标签），一次选几份就进同一个窗口的几个标签；资源管理器一次选几份回车、Finder 一次打开几份，也都一份不少地合进同一个窗口，一次最多开 20 份，多的说一句、不打开。从系统打开、又不在你添加的文件夹里的文件，只单独打开这一个，不会因此把它所在的文件夹整个加进侧栏（见下面“单独打开的文件”）。

**设成默认用 Gallery 打开。** 装好以后，Gallery 会出现在系统「打开方式」的候选里：Markdown（`.md`、`.markdown`）、HTML（`.html`、`.htm`）、CSV 和 TSV、JSON Lines（`.jsonl`、`.ndjson`）、JSON、YAML（`.yaml`、`.yml`）、文本和日志（`.txt`、`.log`）。这只是候选：Gallery 自己从不改任何文件现在的默认程序（`.html` 还是你的浏览器），代码文件、图片、PDF、音视频也不在其内；想双击就用 Gallery 打开，要你自己在系统里选。**Windows**：设置菜单的「默认打开方式…」卡片上有「打开系统的默认应用设置」按钮，点它直接去系统「设置 › 应用 › 默认应用」里 Gallery 那一页（这种直达写法没在所有 Windows 版本上试过；不认它的，打开的多半是默认应用的总页，再在里面找 Gallery），在那里把想要的文件类型设成 Gallery；也可以在资源管理器里右键文件，「打开方式」里选 Gallery。**Mac**：在访达里选中一个这种文件，「显示简介 › 打开方式」选 Gallery，再点「全部更改…」。设成默认以后，双击就开成 Gallery 窗口里的标签，再双击同一个文件，换回原来那个标签。升级桌面版不会动你选过的默认；卸载只拿掉 Gallery 自己的登记（「打开方式」里的 Gallery 没了，别的程序的登记、你选过的别的默认原样留着）。Windows 的安装程序带 `/NOASSOC` 就不登记也不拿掉；这样装的、以及从源码运行的 Gallery，卡片会说它没有登记，没有按钮。npm 包没有安装程序，不登记任何关联。

**PDF。** 电脑上有 Chrome 或 Edge 时，工作台里的导出 PDF 和 npm 包一模一样；没有时（常见于没装 Chrome 的 Mac），桌面版用自己隐藏的窗口印，这个窗口不联网、不碰 Gallery 的服务。Agent 运行的 `gallery export --format pdf` 和 `gallery check` 的拍图仍然找电脑上的 Chrome 或 Edge。

**这一版没做的。** 自动下载并安装更新、托盘图标、Linux 的包。

## 快速开始

**自己用。**

```bash
gallery new 周报.html "周报"      # 在当前文件夹新建一份文档，启动本地服务，打印地址
gallery open                      # 在默认浏览器里打开工作台
gallery export 周报.html          # 导出离线单文件，打印它的完整路径
gallery export 周报.html --format docx   # 导出成 Word 文档（Markdown 文件也行：gallery export 笔记.md --format docx）
gallery help                      # 所有命令
```

一份文档就是一个 `.html` 文件，放在哪个文件夹里都行，命令里写它的路径。想让它出现在侧栏的「我的文档」里，就建在 `~/Documents/Gallery` 里（`gallery new` 要写完整路径，终端不会替你展开 `~`，Windows 上写 `C:\Users\<你>\Documents\Gallery\周报.html` 这样的）；建在别的文件夹里，它先作为「单独打开的文件」出现在侧栏，`gallery new` 还会说怎么把它所在的文件夹加进侧栏（加上 `--add-folder` 就先替你加）。工作台里可以新建、导入（Markdown、Word、PDF、HTML、Notion 导出的 ZIP……）、编辑、导出文档。

**交给 Agent。** 装好 Skill 后，在 Claude Code 或 Codex 里说“用 Gallery 把这些材料写成一份文档”（Codex 里也可以写 `$gallery`）。Skill 只在你点名 Gallery 时使用。Agent 会运行 `gallery new <文件.html>`，先把文档的地址发给你：你在浏览器里看着文档写出来，随时可以直接改，你改的和它改的会自动合并。写完或改完，它运行 `gallery check <文件>`：普通的文字改动只做快速检查，一秒左右；新加或改过的图表、图片、自定义版式和自定义块，还会用 Chrome 或 Edge 在电脑和手机两种宽度下各拍一张图，它看过图、改好再交给你，最后告诉你检查留下的问题。你要文件时，它才导出离线文件给你路径。要改已有的文档，告诉它文件名或主题即可（它用 `gallery list` 按路径里的词在各文件夹里找）；工作台“更多操作”里的“复制本地路径”和“复制批注”可以把文件位置和你的批注直接交给它。

在云端沙箱里运行的 Agent 打不开你电脑上的本地服务：它会跳过地址，直接把导出的文件交给你。

## 文件夹和文档

**文档是一个文件。** 一份 Gallery 文档就是一个 `.html` 文件：`<head>` 里的 `gallery:format` 说明它是 Gallery 文档，`gallery:id`（文档自己的编号，跟着文件走；复制出来的副本拿到新的）认它是哪一份；`<body>` 开头有一行给 Agent 的提示（在 Gallery 里看不到，导出时去掉）；正文是普通的 HTML。它没有套件的标签（本地服务和导出时才加上），所以不是能单独打开的网页：要看文档，用工作台或导出文件。图片和别的文件放在它旁边的 `assets/` 里（同一个文件夹里的文档共用这一个）。文档放在哪个文件夹都行，Gallery 不要求特定的目录结构。

**侧栏的每一栏是一个文件夹。**

- **「我的文档」**是默认的那个文件夹：第一次启动时 Gallery 自己建好，是“文档”文件夹里的 `Gallery`，即 `~/Documents/Gallery`，里面有一篇入门文档。Windows 上是资源管理器里的“文档”：OneDrive 备份了“文档”时，就是 OneDrive 里的那个；Linux 上是桌面的“文档”文件夹（如 `~/文档`）；macOS 第一次可能会问终端能否访问“文稿”。环境变量 `GALLERY_DEFAULT_WORKSPACE` 可以让别的文件夹代替它。它和别的文件夹一样，文档都是里面的文件，也可以从侧栏移除。
- **别的文件夹**用栏标题「···」里的「添加文件夹…」或 `gallery folder add <路径>` 加进来：笔记文件夹、Obsidian 库、项目的 `docs/` 都行；里面的 Gallery 文档、Markdown、CSV、JSONL、普通网页、`.txt`、`.log`、`.json`、`.yaml` 这类文本文件和 LaTeX 源文件（`.tex`、`.bib` 等）都在侧栏里看和改，每种能改到什么程度见下面的“文件夹里的 Markdown、CSV、JSONL、网页和文本文件”。
- **子页面**：一页（Gallery 文档或 Markdown）旁边和它同名的文件夹（`方案.html` 和 `方案/`，`笔记.md` 和 `笔记/`）就是它的子页面，在侧栏里两样合成一行：这一页前面多一个展开箭头（里面有东西才有），点箭头或按 → ← 展开收起，点标题照旧打开这一页。悬停时「···」前面的「＋」在这一页下面新建（Markdown、Gallery 文档、新建其他…，分隔线下面是新建文件夹、导入为 Gallery 文档…），还没有那个文件夹时先建好；把别的文档拖到这一行的中间放下，它就成了这一页的子页面（拖到上下边是排顺序；提示条写「已成为「方案」的子页面」，可以撤销），「移动到…」里也能选这一页（里面文件夹的顺序和侧栏一样）。改名、移动、删除这一页时文件夹跟着走；里面还有别的文件（代码、PDF 这类）时先问一句。只想要普通的文件夹，在栏标题「···」›「文件夹设置…」里关掉「同名文件夹作为子页面」；「全部文件」照磁盘原样列，文件夹还是单独一行。
- **「单独打开的文件」**：不在任何一栏里的文件（`gallery new` 或 `gallery open` 给了别处的路径）列在这里；单独打开的图片、PDF、音频、视频也在这里（图标按种类，悬停看完整路径，见下面“图片、PDF、音频和视频”）。它只能用到自己和旁边的 `assets/`，所在文件夹里别的东西不碰；命令会说怎么把那个文件夹加进侧栏。从系统双击打开的文件（比如下载文件夹里 Agent 写的 `.md`）也是这样。它引用了旁边的图片、样式或链接时照旧不去读，页面上面会多一行说明：只单独打开了这一个文件，它引用的旁边的文件没有显示；旁边的「添加所在的文件夹」点一下，就把那个文件夹加进侧栏（整个文件夹都会进侧栏，这是你自己的选择），这篇换到文件夹里打开，图片出来，这一行也没了。这一栏超过 10 行时折叠着，只显示前 10 行和你正在看的那一行，末尾一行「另外 N 个」点开是全部、再点「收起」回去；找不到的文件排在最后，Gallery 不会自己忘掉哪一行（要去掉的，用行菜单里的「从侧边栏移除」）。
- **合集、收藏和搜索**也在侧栏里，见下面“在浏览器里编辑”的“工作台”。

命令里指一份文档，写它的文件路径（从当前目录起，或完整路径），也认侧栏用的地址 `~fp-<文件夹 id>/<链接>`（`gallery status` 会打印）。0.4 的文档名（slug）、旧版文档（文件夹里 `doc.html` 和 `doc.json` 在一起、`doc.html` 的正文在 `<main class="doc-page">` 里，或者在旧工作区里）会被拒绝并提示 `gallery migrate`；单独一个 `doc.html` 或 `report.html`、头部没有 `gallery:format` 的，就是普通网页，和别的网页一样；旁边恰好有同名 `.json` 的普通网页（比如 `report.html` 加它的数据 `report.json`）也是普通网页，`.json` 是数据文件。

Gallery 的东西放在三个地方：

| 位置 | 内容 |
| --- | --- |
| 文档所在的文件夹 | 文档 `.html`、旁边的 `assets/`，以及 Markdown 等别的文件。Gallery 不往你的文件夹里放自己的东西（粘贴的图片和保存时一闪而过的临时文件除外） |
| `~/.gallery/`（`GALLERY_ASSETS_DIR` 可换地方） | 你自己的东西，所有文件夹共用，能看见、能进 git：`components/<范围>/<名字>/` 是自定义块（能反复使用的块，放进文档，也能做成自定义页上的卡片，看它清单里的 `places`；不是文档，改动后打开着的、用到它的页面会跟着更新；文件沿用 component 这个词：`component.json`、`data-doc-component`；`components/gallery/` 和 `components/gallery-soft/` 是 Gallery 自带的两个块包，「Gallery 风格」和「柔光风格」，后者默认关闭，一个范围带上 `pack.json` 就是一个能分享的块包），`pages/<slug>/` 是自定义页（首页是 `pages/home`），`extensions/<id>/` 是扩展，`preferences/` 是写作偏好（每份一个 Markdown 文件，先有一份 `通用写作.md`），`emoji-library/` 是自定义表情 |
| Gallery 的数据文件夹：Windows 是 `%LOCALAPPDATA%\gallery`，macOS 是 `~/Library/Application Support/gallery`，其他系统是 `$XDG_STATE_HOME/gallery`（没设时 `~/.local/state/gallery`）；`GALLERY_DATA_DIR` 可换地方，`gallery doctor` 会说出它在哪 | Gallery 为每个文件记的东西：`documents/<文件 id>/`（历史版本、批注 `annotations.json`、`gallery check` 拍的图 `qa/`，以及不写进文件的设置，比如你自己的字体与布局；文件 id 是 Gallery 在这台电脑上给每个文件编的号，文件改名、移动后历史和批注还跟着它）、`exports/`（`gallery export` 默认写到这里，交给读者的离线单文件就是它；`--out` 可另指）、`folders/`（各文件夹的设置）、侧栏的栏、顺序、合集、收藏和设置的几个小文件、迁移的计划和备份（`migrations/`、`backups/`）、移走的旧 Skill（`old-skills/`），以及服务的地址、令牌和日志（`server.json`、`token`、`logs/`） |

Gallery 自己写进文件的字（新文档的起始页和说明、首页的标题、页面的 `lang`、副本标题的后缀、导入的说明）跟系统语言走，写的那一刻定：中文系统写中文，别的系统写英文；环境变量 `GALLERY_LANGUAGE=zh` 或 `en` 可以指定另一种。已经写好的不会跟着改（英文系统上以前建的首页还叫“首页”，想改自己重命名）。界面的语言是另一回事：在工作台的 设置 › 语言 里选，没选时跟浏览器。

一个用户数据目录只有一个 Gallery 服务，只监听 127.0.0.1；优先沿用上次使用的端口，否则依次尝试 8080–8099（可用 `GALLERY_PORT` 指定起点）。已记住的旧端口不会因升级被改掉。在哪个文件夹运行 `gallery new/import/open/serve` 都使用它，`gallery stop` 停掉它。服务登记、令牌与日志分别在 `<data>/server.json`、`<data>/token`、`<data>/logs/server.log`。文档和它的图片在你的文件夹里，历史、批注和导出在数据文件夹里。

## 命令

命令里的“文件”是文档的路径（见上面的“文件夹和文档”）：Gallery 文档是 `.html`；文件夹里的 Markdown、CSV、TSV、JSONL 和普通网页也用路径，文本文件（`.txt`、`.log`、`.json`、`.yaml`、`.yml`）和 LaTeX 源文件（`.tex`、`.bib` 等）也一样，每个命令都收它的路径。每个命令按这种文件能做的回答，没有的就直说“这种文件没有…”（比如 `export` 只导出 Gallery 文档，`notes` 只有 Gallery 文档和普通网页有，普通网页、CSV 和文本文件没有审阅，`revert` 对它们没有可撤回的）。

0.4 的 `gallery init`、`workspaces`、`move`、`link`、`copy`、`column`、`trash`、`qa` 和 `--workspace`、环境变量 `GALLERY_WORKSPACE` 在 0.5.0 去掉了：0.5.0 没有“工作区”，文档是文件，命令直接收文件的路径。用到它们时命令不做任何事，只打一行提示现在怎么做（退出码 1，`gallery qa` 提示改用 `gallery check`）：新建文档用 `gallery new <文件.html>`；侧栏的栏就是文件夹，`gallery folder add` 加、`gallery folder remove` 移走；文档的顺序、移动、复制和删除在工作台里做，或者就用文件管理器和文件工具（同一个文件夹里复制一份用 `gallery duplicate`；删掉的文件进系统的回收站）；整篇检查用 `gallery check`；0.4 的工作区用 `gallery migrate`（见下面的“从 0.4 升级”）。

| 命令 | 作用 |
| --- | --- |
| `gallery new <文件.html> ["<标题>"] [--add-folder] [--open] [--no-preview]`、`gallery new <文件.md> ["<标题>"]` | 新建一份 Gallery 文档（一个 `.html`）：起始页的 `<head>` 里有 `gallery:format` 和一个新的 `gallery:id`，`<body>` 开头有一行给 Agent 的提示，两样都要留着；文字跟系统语言走。从不盖掉已有的文件，文件所在的文件夹要已经存在；只有一种例外是子页面：`gallery new 方案/调研.md` 旁边有 `方案.html` 或 `方案.md` 时，先建好 `方案/` 这一层文件夹再建文件（只建一层，打印时注明是「方案.html」的子页面），在这个文件夹里新建的排在它的最后。由运行着的 Gallery 服务来写（没有就启动，命令结束后它继续运行），侧栏马上看到；加 `--no-preview`（或者设了 `GALLERY_NO_PREVIEW`）就不启动服务：服务开着照样由它来写，没开就由命令自己写好起始页，并提示要交给用户时再运行 `gallery open <文件>`。文件在「我的文档」或加过的文件夹里，就是那个文件夹的文档；不在任何一栏里，就作为「单独打开的文件」，并说怎么把它的文件夹加进侧栏，`--add-folder` 先替你加。打印做了什么、下一步（第一步是马上把地址发给用户）和两个地址：Agent 自己用的，和交给用户的（最后一行）。不打开浏览器：地址由 Agent 发给你，Agent 改了你没在看的文档时侧栏那一行会亮一个蓝点；加 `--open` 才在默认浏览器里打开。`gallery new <文件.md>` 同样新建一份 Markdown（`# 标题`，没给标题就是空的）；别的格式（CSV、JSONL、普通网页、文本文件）自己用文件工具写，再 `gallery open <文件>`（文本文件也用路径）。文件已经存在、文件夹不存在、给的是 0.4 的文档名（slug）时退出 1；文件在加过的文件夹里、但那个位置侧栏不列（`target`、`node_modules` 这类构建输出和依赖的文件夹，点开头的文件夹，`.gitignore` 写了的，文件夹设置排除了的）时也退出 1，说是哪个文件夹、为什么，并给一个可以换的地方：建在那里侧栏看不到它，Agent 改了 Gallery 也听不到 |
| `gallery import <文件> ["<标题>"] [--to <文件夹> \| --to <文件.html>] [--no-preview] [--open]` | 把一个文件做成新文档（和工作台的导入同一套转换）：Markdown、HTML（包括 Notion 导出的）、CSV、Word、PDF、EPUB 或 ZIP，每份是一个 `.html`。放进 `--to` 给的文件夹（或写成 `--to <文件.html>` 指定第一份的名字，已有就拒绝），不给就放进「我的文档」；用标题当文件名，重名时在后面加 ` 2`、` 3`，从不盖掉已有的文件。ZIP 里的每一页成为一份文档，子页面放进以它命名的文件夹，页面和文件夹的名字一起定（已经有同名的文件或文件夹时一起改成 `X 2.html` 和 `X 2/`）；图片放进旁边的 `assets/`。文件夹在侧栏里时由运行着的服务来写（`--no-preview` 只用已经开着的），侧栏马上看到；不在侧栏里的文件夹照样写，并说怎么加它；加过的文件夹里侧栏不列的位置（同 `gallery new`）不写，说是哪个文件夹、为什么，换一个地方。打印做了什么、哪些内容没能照原样带过来（带行号）、下一步和地址；也和 `gallery new` 一样不打开浏览器，加 `--open` 才打开。「我的文档」还是没迁移的 0.4 工作区时，不给 `--to` 的文档照旧放进它里面 |
| `gallery open [<文件>] [--add-folder] [--present] [--no-browser]`、`gallery open --settings extensions` | 启动（或沿用）唯一的 Gallery 本地服务，用默认浏览器打开工作台首页，或者打开那份文件，打印地址。`<文件>` 是文件的路径（Gallery 显示的每种文件：Gallery 文档、`.md`、`.csv`、`.tsv`、`.jsonl`、普通网页、`.txt`、`.log`、`.json`、`.yaml`、`.yml`；文件夹还没扫到的新文件也当场认出来；图片、PDF、音频、视频也行，直接打开它们的查看视图，只看不改，不收 `--line`、`--heading`、`--block`）或侧栏用的地址；它不在任何一栏里就作为「单独打开的文件」打开，并说怎么加它的文件夹（`--add-folder` 先加）。服务在后台运行，命令结束后继续运行，日志在 `<data>/logs/server.log`。加 `--line 40`、`--line 40-45`、`--heading "配置"` 或 `--block <块 id>`（只给一个）把文件打开在那个位置，给用户的地址就带着它：代码、`.txt`、`.json`、`.yaml` 把那几行放在窗口顶上并选中，CSV、JSONL 和普通网页打开在它们的原文（源码）视图里，Markdown 和 Gallery 文档落在那一行所在的块（`--heading` 按标题的字找，字一样的优先，再是包含这些字的；有两个以上就不替你挑，列出它们的行号，退出 1）；行数超过文件的、文件没有的块和标题、代码文件上的 `--heading` 都是一行 `问题：`、退出 1。命令会说「定位：…」和文件的版本（「版本：」，文件内容哈希的前 8 位，`gallery history` 里也这么叫它），`--json` 里有 `fileVersion` 和 `locate`。加 `--present` 直接用演示视图打开 Gallery 文档（给用户的地址是工作台地址，`#` 前面带 `?present`；别的文件没有演示视图，会提示一声）。`--settings extensions` 打开设置里的拓展列表。给 0.4 的文档名或旧工作区里的文档会被拒绝，提示 `gallery migrate` |
| `gallery serve [--port <n>]` | 在前台运行本地服务，Ctrl+C 停止 |
| `gallery sandbox [start] [--name <名字>] [--extension <dir>]... [--from <文件夹>] [--demo] [--open] [--keep]`、`sandbox list`、`sandbox env <名字>`、`sandbox stop <名字>` | 在独立的临时环境里试 Gallery 和扩展（见下面的“临时测试环境”） |
| `gallery stop` | 停止统一的 Gallery 本地服务（先存完队列里的保存） |
| `gallery check <文件>... [--no-look] [--allow-failures]` | 写完或改完用它收尾。按文件的格式逐个检查，不写任何东西（不加块 id，不留记录），不写文件名会被拒绝（没有“检查全部”）。一份 Gallery 文档按页面显示的样子读（Agent 写的普通 HTML 在内存里按套件的写法读，开头那行提示不算），每个问题带它在文件里的行号，要先处理的在前：检查结构、自定义块、导出需要的图片和文件够不够得着、图表脚本，并用 TypeScript 检查内联 JS；也会拦下不是 Gallery 自己生成的 `data-block-id`。上次看过之后新加或改过的卡片和整体块（图表、图片、文件、书签、嵌入页、自定义版式、多维表格、自定义块）用 Chrome 或 Edge 在 1024 和 360px 打开：画不出来、图片没加载、字被裁掉或伸出卡片、页面被撑宽算失败，块里的字重叠或被切掉是提示；每个块每种宽度一张图，列在 `look` 下面给 Agent 打开看（存在数据文件夹的 `documents/<文件 id>/qa/`）。只改了文字不开浏览器，`--no-look` 也不开；看过的块不变就不再拍；没有浏览器时说一次 UNVERIFIED，不算失败。`.md`、`.csv`/`.tsv`、`.jsonl` 按各自的格式检查（见下面的“文件夹里的 Markdown、CSV、JSONL、网页和文本文件”）；`.json`、`.yaml` 查语法，错在哪一行哪一列（JSON 读到第一处错就停，改好再查一遍），超过 20 MB 或不是 UTF-8 的不查、说一声，`.txt`、`.log` 没有语法可查。普通网页（头部没有 `gallery:format` 的 `.html`）不检查：打一行 `skip` 说明（Gallery 照原样显示它，不用改成 Gallery 文档），不算失败，退出 0；这行说明跟系统语言走（中文系统是中文，别的是英文，`GALLERY_LANGUAGE` 可以指定）。头部声明了 `gallery:format`、却没有 `<main class="doc-page">` 的算失败，并说怎么改。最后一行说下一步：看图，或者交给用户。有文件没通过退出 1（加 `--allow-failures` 除外） |
| `gallery export <文件.html>... [--original-images]`、`gallery export <文件.html>... --format pdf\|markdown\|docx\|html [--paper A4] [--scale 100] [--no-files]`、`gallery export <文件.html>... [--allow-images <https 来源>] [--embeds-as-links]`、`gallery export <文件.html 或 .md>... --subpages [--format …]`，都可加 `--out <文件夹或文件>` 和 `--force` | 交稿：导出每份 Gallery 文档的离线单文件，和工作台的「导出」一样；不写原文件（它在内存里按套件的写法排好，给每个还没有块身份的块补上 `data-block-id`，每次导出都一样，开头那行提示和给 Agent 的注释去掉），不需要服务。先检查导出必需的（自定义块、图片和文件够不够得着）：没通过的不写出，列出问题，退出 1（加 `--allow-failures` 也只是退出 0，仍不写出）。写到数据文件夹的 `exports/`，名字和原文件一样（重名时加数字：`周报 2.html`；`gallery doctor` 会说数据文件夹在哪）；`--out` 指定写到哪个文件夹（不在就建），以 `.html`、`.htm`、`.pdf`、`.md`、`.docx` 或 `.zip` 结尾时就是那个文件本身（只导出一份时；不会盖掉 Gallery 文档，盖别的文件要加 `--force`）。最后一行是离线文件的完整路径（用户要文件时再给）。`--format` 和工作台的「导出」对话框一样导出 PDF（要 Chrome 或 Edge）、Markdown、Word（`docx`）或 HTML，`--paper`、`--scale` 是 PDF 的纸张和缩放，`--no-files` 不带图片和文件；Word 文件不需要装 Word，总是一个 `.docx`：大标题是 Word 的“标题”样式，各级标题、列表、表格（含合并的格子）、链接、脚注和公式都是 Word 自己的、能接着改，图片和图表的图都在文件里（图表的图、SVG 和 WebP 的重画要 Chrome 或 Edge，没有时图表写成它的数据表、这类图片写成名字），网络图片写成链接，A4 纸，跟主题的字体；`Exported` 那行下面一行说放进去了几张图、别的写成了什么；`--no-files` 时文件里一张图也没有（和 Markdown 不带文件时一样）：文档的图片只写名字，图表写成它的数据表；不写 `--format` 就是上面说的离线文件，最后一行写 `交给用户（…）：` 加完整路径。离线文件里的图片是按页面需要缩小的副本（文档旁边的原图不动）：最宽为正文宽度的两倍（默认 1424 像素），截图（PNG）和过宽的照片由电脑上的 Chrome 或 Edge 重新编码成 WebP；SVG、GIF、动图和本来就不大的图照原样；`--original-images` 改为放原图，输出里说明压小了几张。PDF 和 Markdown 照原样带图。读文档数据的卡片（待办、最近的文档、表格）导出时带着它所在文件夹里的文档的当前内容，别的文件夹的不带。给要把离线文件发到别的平台的程序（比如扩展）用的两个选项：`--allow-images` 让文件里的图片也能从给出的 https 来源加载（`https:` 或 `https://cdn.example.com`、`https://*.example.com`，逗号隔开；离线文件默认不联网，会挡住网络图片），输出里会说明它可以从哪些来源加载图片；`--embeds-as-links` 把每个嵌入块写成指向它网页的卡片，给会删掉 `<iframe>` 的平台。这样的文件叫 `<名字>-web.html`，`<名字>.html` 始终是不联网的离线文件。Markdown 文件只能导出成 Word（`gallery export <文件>.md --format docx`，图片、公式、表格这些和 Gallery 文档的 Word 一样；别的格式没有，它本身就是读者打开的文件）；CSV、JSONL、普通网页和文本文件本来就是读者打开的那个文件，没有导出（说一句“这种文件没有导出”，退出 1）。`--subpages` 和对话框的「包含子页面」一样：有子页面的页面连同子页面导出成一个压缩包（最后一行是 `交给用户（含子页面的压缩包，…）：`），没有子页面就照常只导出这一页；有 Gallery 在运行时由它来做，没有时在命令里做；不能和 `--original-images`、`--allow-images`、`--embeds-as-links` 一起用（退出 2） |
| `gallery list [<词>...] [--json]`、`gallery list <文件夹路径> [<词>...]`、`gallery list [<词>...] --folder <路径或 id>` | 列出侧栏里的文件夹（「我的文档」在最前，后面是加过的）：每个文件夹的名字、路径和 id，再列它里面的文件（用它在文件夹里的路径），最近改的在前，每个文件夹最多 50 个；给了词就只列路径里有这些词的（不读文件内容，所以同步盘里没下载的文件不会被下载）。给文件夹路径或 `--folder` 就只列那一个文件夹，全部列出。`--json` 打印给程序读的字段（子页面带 `parent`：它的页面的路径），之后只加不改（`folder list`、`page list`、`block list`、`block pack list`、`notes`、`history`、`status` 同样） |
| `gallery folder add <路径>`、`folder list [--json]`、`folder remove <路径或 id>`、`folder pending [--json]`、`folder accept <文件 id> <候选的文件 id>`、`folder fresh <文件 id>` | 侧栏里的文件夹（栏标题「···」里的「添加文件夹…」，Agent 只在用户要时用）。`add` 先说它的卡片会说的预览（找到几篇 Markdown、分在几个文件夹里、按 `.gitignore` 跳过了几个、像不像 Obsidian 库），再加上；磁盘根目录、用户主目录、Gallery 的数据文件夹和 `~/.gallery`、没迁移的 0.4 工作区、和已加过的文件夹互相包含的文件夹不能加，说明原因；它不往文件夹里写任何东西。`remove` 只把它从侧栏拿掉，文件不动，Gallery 记下的历史、图标和设置留着，再加回来还在。`list` 打印每个的名字、id、路径和文档数（文件夹不在了会说）。`pending` 列出 Gallery 认不准的文件（待确认：一个文件不见了，来了一个可能是它的，证据不够），用户说是哪一个以后，`accept` 认下那个候选（它的历史、批注和图标回到它身上），`fresh` 说都不是 |
| `gallery migrate [<路径>...] [--backup <文件夹>] [--json]`、`migrate --run <id>`、`migrate --status [<id>]`、`migrate --list`、`migrate --clear <id> [--yes]` | 把 0.4 的工作区（有 `gallery.json` 的文件夹）和 0.4 的文件夹式文档（`<slug>/doc.html` 加 `doc.json`，更早的 `report.html` 加 `report.json`）原地改成单文件的 Gallery 文档，见下面的“从 0.4 升级”。分两步，中间要用户同意：给路径（工作区、装着旧文档的文件夹、单份旧文档的文件夹；不给就是这台电脑上所有的）出计划，什么也不动；`--run <id>` 照计划做，每个要拿走的文件都先备份、核对，中途停了再运行同一条接着做，不会做两遍。`--status` 看进度和结果，`--list` 列出所有迁移，`--clear <id>` 列出备份里只有备份里才有的东西（旧回收区、转不了的历史版本、归档的审阅），用户说了才加 `--yes` 删掉这份备份 |
| `gallery extension new <id> "<名字>" [--ui] [--server]`、`list [--json]`、`check <id> [--shot <文件>] [--press <按钮>]`、`install <文件夹或 zip> [--enable]`、`enable <id>`、`disable <id>`、`remove <id>` | 扩展（`~/.gallery/extensions/<id>/`，所有文件夹共用；写法在 `skills/gallery/references/extensions.md`）：`sidebar.json` 给侧栏加一栏（一个标题和一串条目，每个条目有标题、可选的图标和网址，可以分层；点开有网址的条目，右侧显示它的网页），`extension.json` 声明工作台脚本和样式、后台程序和给 Agent 的说明，两样可以都有。`new` 起一个新扩展（不带选项是只有 `sidebar.json` 的栏，`--ui`、`--server` 起带界面或带后台的程序模板），`list` 列出有哪些扩展，`check` 检查清单和它声明的每个文件，再在隔离的沙盒副本里启动，用 Chrome 或 Edge 看界面有没有报错、按钮能不能用（`--shot` 存一张图，`--press` 点一个按钮并打印它发出的请求、提示和错误），`install` 装上别人的扩展（`--enable` 同时启用），`enable`、`disable`、`remove`。栏放在哪里由你拖动决定，条目不能拖进拖出；扩展删掉后，Gallery 启动时和发现它没了时把它的栏清掉，停用的扩展保留位置 |
| `gallery extension settings <id> [<键>=<值>...] [--json]` | 扩展自己的设置（`extension.json` 的 `settings`，现在只有开关）：不带键值时列出每一项、当前值和后台读的文件；带 `键=值`（`true`/`false`、`on`/`off`）就像在「设置 › 拓展列表」里拨开关一样改，扩展停用时不让改。后台从 `GALLERY_EXTENSION_SETTINGS` 指的文件读，改了不用重启；工作台脚本用 `api.settings` 和 `api.onSettings` |
| `gallery set <文件> [--title "<标题>"] [--icon <图标>\|none] [--description "<说明>"] [--font sans\|serif\|mixed] [--size 13…31\|small\|default\|large] [--spacing compact\|default\|loose] [--width narrow\|default\|wide] [--full on\|off] [--wide-tables on\|off] [--wide-databases on\|off] [--all]` | 改文档的标题、页面图标、说明或版式，和工作台的重命名、图标选择器、「字体与布局」一样，经由它所在文件夹的服务写（服务开着时，打开着的页面马上显示）。Gallery 文档的标题（页头的 h1 和 `<title>`）、图标（标题前的 `div.doc-icon`，`none` 是去掉）、说明和作者选的版式（`<head>` 里的 `gallery:look`）就地写在文件里，文件其余的不动；别的文件的图标记在数据文件夹里，Markdown 的版式是读者自己的（不写进文件）；文件的格式放不下的，说明后拒绝。`--font`、`--size`、`--spacing`、`--width`、`--full`、`--wide-tables`、`--wide-databases` 是「字体与布局」和「全宽」「宽表格」「宽多维表格」那几项（`--size` 是正文的像素，13 到 31，`small`、`default`、`large` 就是 15、16、18），只写你给的，文档别的选择保留；`--all` 就是「设置为全局默认」：把这份文档现在显示的版式设为所有文档的默认版式（记在你的设置里，不写任何文件；自己有选择的文档照旧）。图标是表情或「图标」页里的图标（`/icons/<名字>_<颜色>.svg`，颜色有 gray、lightgray、brown、yellow、orange、green、blue、purple、pink、red）；图片和自定义表情要在页面的图标选择器里选（它会把图片复制到文件旁边），命令里不收（退出 1） |
| `gallery duplicate <文件>` | 在同一个文件夹里复制一份 Gallery 文档或 Markdown 文件，和行菜单里的「创建副本」一样：名字是原来的加「副本」（非中文系统是 ` copy`，重名时再加 ` 2`），内容和原来一样，只有 Gallery 文档的 `gallery:id` 是新的（它是另一份文档）；图片留在原处（旁边的 `assets/` 共用，不复制），历史和批注不跟过去。打印副本的路径，服务开着时再打印地址（Agent 自己用的，和交给用户的）。文件得在侧栏的某个文件夹里 |
| `gallery favorite <文件> [--off]` | 把文件夹里的一份文档放进侧栏的「收藏」，或者取消收藏（收藏是全局一份，记在数据文件夹里）。「单独打开的文件」不能收藏 |
| `gallery read <文件>`、`read <文件> --outline\|--map`、`read <文件> --block <id>\|--section <id 或标题>`、`--format full\|markdown\|text\|html\|json` | 读一篇文档，什么也不写（不改文件、不加块 id、不导出，也不用开服务）。默认把每一块按顺序列出来，一块不落：左边是它在文件里的行号和块的 `data-block-id`；Markdown 写得出的照 Markdown 写，写不出的（图表和它的数据、自己画的图和它的 HTML、选项卡、分栏、提示块、详情卡片、文件和嵌入、自定义块和它的数据……）写明是什么、原样给出，最后说全不全。`--outline` 只列标题，`--map` 每块一行，`--block`、`--section` 只读一块或一节；`--format markdown` 是导出用的 Markdown（会丢东西，末尾写明丢了什么），`text` 只有文字，`html` 是文件里那一段的原文，`json` 给程序读。浏览器里这篇有没保存的修改时会说一声。`.md` 照行读（每行带行号），`.csv`、`.jsonl` 和普通网页读成文字或 json，文本文件（`.txt`、`.json`、`.yaml` 这些）照原文打出来（超过 2 MB 不读），代码文件（`.ts`、`.py`、`.sh`……）每行带行号；`--lines 40-45` 只读那几行（代码、文本、CSV、JSONL、普通网页）；每种的开头都写着文件的版本（「版本 xxxxxxxx」），`--json` 里有 `version`。Gallery 文档和 Markdown 有子页面时，最后一行列出它们（「子页面（方案/，在 …）：调研.md、预算.html…」），`--json` 里是 `subpages` |
| `gallery notes <文件> [--json]`、`notes done <文件> <id>... [--undo]`、`notes remove <文件> <id>...\|--done\|--all` | 批注（都可加 `--json`；Gallery 文档、普通网页和 Markdown 都有，别的文件没有，存在数据文件夹的 `documents/<文件 id>/annotations.json`，不要自己改它）：列出（只列未处理的，`--all` 全列，每条标明现在到哪一步了），标为已完成（`done`：Agent 照批注改好了就用它，那几条直接进界面里的「已完成」；你觉得还没改好，在「已完成」里点那一条的「···」›「恢复为未处理」，Agent 下次又会拿到它；`--undo` 把它们放回未处理），或删除（只在你要求时；界面上可以撤销）。批注找不到原来的位置时也不会被删，`--json` 的 `place` 说它是找到了（`found`）、找不到（`lost`）还是分不清（`ambiguous`）。普通网页的批注每条带选中的原文、前后文，和原文在文件里的行号和列（`--json` 里的 `line`、`column`），选的是元素或区域时带它的种类、选择器和路径，行号找不到时说为什么（脚本生成的文字、文件改过之后原文没了、源文件里有几处一样的分不清）。Markdown 的批注每条带它在 `.md` 里的行号（「第 12 行」；`--json` 里是 `lines`：`start`、`end`、`exact`，`exact` 是 `false` 的是它所在整块的行，输出里写「（整块）」），文件在行号算出来之后又改过、行号可能不准的写「行号可能过期」，要先用原文核对；原文找不到（`lost`）或有几处一样分不清（`ambiguous`）的只写上次的行号，从不凭旧行号挪到别处，让 Agent 先问你；超过 2 MB、不是 UTF-8 或读起来太费时的文件只能看原文，批注的行号是按原文在文件里找的（不是 UTF-8 的用上次的），`--json` 里多一个 `why`。Markdown 的批注从不写进 `.md`，这些命令也一个字节都不改它，不带前后文，也没有块 id；`gallery check <文件.md>` 开头会说出找不到、分不清的批注和还有几条没处理。打出来的标签（原文、前后文、建议、源码、已完成、提示）跟系统语言走：中文系统是中文，别的是英文（`GALLERY_LANGUAGE=zh` 或 `en` 指定），`--json` 的字段两种一样 |
| `gallery status [<文件>] [--json]` | 浏览器里开着哪些文档和页面、最后用的是哪一个、光标或选中的文字在哪一块（Markdown 写成行号；显示文本的页面——代码、`.txt`、`.json`、CSV 和 JSONL 的原文、Markdown 的源码——直接说行和列，如 `src/a.ts:12:3 到 15:9`，并说这些行号是文件哪一版的、文件现在还是不是那一版），以及每篇的保存状态（已保存、待保存、有冲突）；给了文件就只看那一份开着没有。它不启动服务，也不写什么；你对 Agent 说「这篇」「这一段」时，它先运行这个 |
| `gallery history <文件> [--json]`、`history <文件> --show <版本>`、`history <文件> --changes <版本>`、`history <文件> --restore <版本>` | 一份文件的历史版本（Gallery 文档、`.md`、`.csv`、`.jsonl`、普通网页、文本文件都有）：Gallery 每次写入前后、别的程序（Agent、Obsidian、git）每次写入后都存一版，整份原文，在数据文件夹里。列出的有时间、谁改的（用户或外部）和什么引起的；`--show` 打出某一版的原文（带行号），`--changes` 列出某一版和上一版比改了什么，每块原来和现在的字（工作台的历史版本里在页面上标出来的那些；只有 Gallery 文档和 Markdown 有块，别的文件的版本是整份原文，用 `--show`），`--restore` 把某一版写回成这份文件：恢复前的样子也存成一个版本，所以恢复本身也能撤回；页面上它显示成外部修改，等用户确认或撤回 |
| `gallery revert <文件>` | 和页面底部的「撤回 Agent 的这些修改」一样：撤回 Agent（或 Obsidian、git）自你上次确认以来的修改，保留你自己的修改；没有待审阅的修改时退出 1。撤回后打印撤回前存下的版本，`gallery history <文件> --restore <版本>` 能把它恢复回来 |
| `gallery doctor [--json]` | 检查 Node、Gallery 版本、Skill 版本、数据文件夹能不能写、「我的文档」在不在（是不是还没迁移的 0.4 工作区）、有没有 Chrome 或 Edge，最后一行「下一步：」只说该做的一件事；别的命令只在有事要处理（装着的 Skill 比 `gallery` 旧）时多打印一行 `需要处理：…（运行 gallery doctor）`；npm 上有新版只由 `gallery --version` 和它说 |
| `gallery host add <名字> [--key-file <路径>]`、`host list`、`host remove <宿主>`、`host grants [<宿主>]`、`host revoke <宿主> --grant <id>\|--workspace <字>\|--all`、`host supports <文件> [--provider <来源>]`（都能加 `--json`） | 登记和管理把 Gallery 的文档显示在自己窗口里的程序（宿主），只在用户要接一个宿主时用，见下面“接到别的工具里（宿主）” |
| `gallery emoji add <名字> <图片>`、`emoji list [--json]` | 你自己的表情（页面图标选择器里的「+」，存在 `~/.gallery/emoji-library/`）：加进去以后在页面的图标选择器里选；`gallery set --icon` 不收自定义表情 |
| `gallery preferences list [--json] [--all]`、`preferences on\|off <名字>` | 你的写作偏好（`~/.gallery/preferences/`，每份一个 Markdown 文件；第一次启动时没有任何一份就建好 `通用写作.md`）：`list` 按设置的顺序列出打开着的（`--all` 连关着的也列），Agent 写文档前读和这次相关的几份；`on`、`off` 打开或关掉一份（文件不动；只在用户要时用） |
| `gallery block new <id> [--script\|--flow\|--data\|--page] [--recipe <名字>]`、`add <名字>`、`list`、`show <id>`、`check <id> [--documents]`、`try <文件.html> …`、`key [<网站> [<密钥>]] [--remove]`、`pack install <文件夹或 zip>`、`pack list`、`pack remove <包>`、`pack on\|off <包>`、`menu on\|off <块>`、`net on\|off <块>` | 你自己的自定义块（`~/.gallery/components/<范围>/<名字>/`，所有文件夹共用，能反复使用；`gallery component …` 是同一个命令的旧名字）：`new` 起一个新块（`--recipe` 以 Gallery 自带的一个块为起点；`gallery` 范围留给自带块），`add` 原样装上一个自带块（文档用的 `card`、`chart-card`，自定义页用的 `today` 问候与日期、`note` 便签、`static` 静态卡片、`countdown` 倒计时、`habit` 习惯打卡，以及读文档数据的 `todos` 我的待办、`recent` 最近编辑、`stats` 文档统计、`heatmap` 编辑热力图），记下版本，以后再 `add` 只更新没被改过的副本，`list` 按“文档里可用”“自定义页可用”分组列出现在能用的、它们的版本和要用的能力，以及不能用的和原因、还没装的自带块，`show` 打印一个块的写法和示例，`check` 检查清单、`kit.js`（语法、禁用的 API、对 SDK 的类型检查）、`style.css`（每个选择器都在实例范围内）、`template.html` 和 `example.html`，再把示例放进临时文档导出，在导出的 CSP 下用 Chrome 或 Edge 运行：看控制台，测挂载、清理、再挂载和放回后 DOM 是否一样，查块的脚本有没有重画文字部分，并出 360、736、1024 宽和深浅色的图。每个问题带文件和行号。`--documents` 还把你的文件夹里各份 Gallery 文档里这个块的每个实例照示例那样跑一遍，问题带那篇文档的文件和行号，不改任何文档。`try` 在文档（给一个 Gallery 文档的路径）的临时副本上做读者的操作（按、拖、按键、打字（中文走输入法）、选下拉项，`--steps` 多步），打印每步写进文件的行，逐步撤销核对，再开新页面确认能读回；原文件不动，加 `--keep` 才写进文档。`key` 保存、查看或去掉块访问某个网站要用的密钥（只在块的地址里写了 `{key}` 的地方由服务带上，页面、缓存和导出里都不会有，命令也从不打印它）。`pack install` 装上别人分享的块包（一个文件夹或 zip，最上一层是 `pack.json`，每个块一个文件夹；重装新版本时只更新没改过的块），`pack list` 列出块包和开关，`pack remove` 删掉装进来的包（自带的两个只能在 设置 › 组件列表 里关掉）；`pack on\|off`、`menu on\|off`（块在不在文档的“/”菜单里）、`net on\|off`（允许不允许联网，打开前先打印它会访问哪些网站）就是 设置 › 组件列表 里的开关 |
| `gallery page new <slug> "<标题>"`、`list`、`open <slug>`、`add <slug> <块>`、`try <slug> <卡片 id> <手势>`、`check <slug>`、`set <页> --title --icon`、`move <页> --after <页>\|--first`、`card <页> <卡片 id> --set k=v\|--move x,y\|--size w,h\|--remove`、`reset-cards <页>` | 你自己的自定义页（`~/.gallery/pages/<slug>/`，所有文件夹共用：`page.html` 是卡片排成的画布，`page.json` 是标题和图标），在工作台侧栏「新建」「搜索」下面，地址是 `/#@<slug>`，首页（`home`）排第一：`new` 建一个带一块空画布的页面，`list` 按侧栏的顺序列出，`open` 启动或沿用本地服务并在浏览器里打开它，`add` 把一个块的卡片放进第一个空位（或 `--x --y --w --h` 指定的位置，碰到的卡片往下推），补上卡片 id；`try` 在页面的临时副本里对一张卡片做读者的操作（手势同 `gallery block try`），说出写进了它的哪些数据部分，按页面自己的撤销复原，再在新页面里读回，别处有改动就算问题；`check` 检查页面的结构（没有自己的脚本、卡片 id 不缺不重、格子不越界不重叠、块能放在页面上、`assets/` 里的文件都在），列出和上一次检查相比改了哪些卡片，并在 1280、1920、600 宽、深浅两色下截图。页面自己的图片放在 `pages/<slug>/assets/`，写 `assets/<文件>`。`set` 给页面改名字和图标，`move` 改它在侧栏里的顺序，`card` 改、移、调整大小或删掉一张卡片，`reset-cards` 恢复默认卡片，都经由本地服务写，打开着的页面马上更新；删除页面在工作台里做 |
| `gallery preview <页面.html> [--out <文件>] [--open] [--shots <文件夹>] [--only <名字>]`、`preview new <名字>` | 把一个页面做成独立的、可交互的预览页（带 Gallery 当前的样式、主题和宽度控制），`--shots` 用 Chrome 或 Edge 拍图；给做界面和块的人用，不改任何文档，写法在 `skills/gallery/references/previews.md` |
| `gallery skill install [--agent claude\|codex] [--project] [--dir <文件夹>]` | 写入和这个版本配套的 Agent Skill（见上面的“安装”），写过的文件夹记进本机的清单，`gallery --version` 以后连同它们一起检查；遇到旧版的完整 Skill（装着工具本身的那种），把它整个移到数据文件夹的 `old-skills/old-skill-<日期>/`（不删除），里面的文档跟着走，要用就对它的 `reports/` 运行 `gallery migrate` |
| `gallery startup status\|enable\|disable\|run` | 登录后自动启动（Windows、macOS），见最后的“登录后自动启动” |
| `gallery help [<命令> [<子命令>]]`、`gallery --version` | 用法和版本；`--version` 还会把 Agent 主目录里比它旧的 Skill 更新到它的版本，说项目里的 Skill 比它旧、npm 上有更新的 Gallery（见上面“安装”的“更新”）；`gallery help block pack` 这样只看一个子命令 |

命令写错（不认识的参数、该写文件没写）时只打印原因和用法并退出（退出码 2），不读也不改任何文件；`--help` 打印完整用法。每份文档独立检查和导出：某一份出错只会让它自己被跳过并在结果中列出，其他照常导出。导出时会自动去掉文档没用到的共享脚本，例如没有代码块就不打包 Shiki，没有公式就不打包 KaTeX，一份纯文字文档约 60 KB。

### 临时测试环境

```sh
gallery sandbox --name my-test --demo --extension ./my-extension
```

命令在前台运行，自动选一个本机端口，打印地址和这个沙盒的「我的文档」所在的文件夹：数据文件夹、`~/.gallery` 的那一份（块、页面、扩展、写作偏好、表情）和「我的文档」都是它自己的、临时的，不碰你平时用的。用桌面版 Chrome、Edge 或 Safari 打开该地址，或启动时加 `--open`。工作台顶部显示「沙盒」。`--demo` 在它的「我的文档」里放两篇示例文档。`--from <文件夹>` 把一个文件夹里的文件原样复制进它的「我的文档」（Gallery 文档、Markdown、别的文件都行；0.4 的旧工作区也原样复制进去，好在沙盒里先试 `gallery migrate`）；副本跳过符号链接、`.git`、`node_modules` 和文件夹自己的 `.gallery/`，并说跳过了几个。

`--extension <dir>` 可以重复使用。每个目录须有 `extension.json`。Gallery 安装并启用副本，源文件变化时重新安装，保留沙盒里当前的启用开关，工作台脚本随即重新 `activate(api)`（脚本必须导出它，不再有全局的 `window.gallery`）。扩展后台以当前用户的操作系统权限运行，请使用你信任的代码。

Ctrl+C 或另一个终端中的 `gallery sandbox stop my-test` 停止服务。默认清理临时文件，加 `--keep` 可以在停止后检查副本。用 `gallery sandbox list` 查看名称和状态。若要在运行时从另一个终端执行 Gallery 命令，先运行 `gallery sandbox env my-test`，在单独的 PowerShell 或 POSIX shell 中执行它打印的命令。它会切换到沙盒的「我的文档」，并设置独立的数据、`~/.gallery`、缓存和 Agent 配置目录，这样 `gallery new`、`gallery read`、`gallery check` 都在沙盒里用。

### 接到别的工具里（宿主）

编辑器、IDE 这类程序可以把 Gallery 的文档显示在自己的窗口里（面板）。每个这样的程序叫一个「宿主」，各有一把自己的钥匙：它交给 Gallery 的快照、授权和面板都只是它自己的，撤回和移除也只动它自己的，动不到别的宿主。

宿主可以用三种方式让面板显示东西：它交来的一个版本（快照，只读；同一路径的新版本不会盖住旧版本）；它内存里还没存盘的稿子（缓冲区；宿主给了编辑授权时，面板里能直接改，改的字交还给宿主，存不存由宿主定）；电脑上的一个文件（Gallery 按自己的规矩打开，改的字经 Gallery 的文档服务写回文件、存历史版本，Agent 同时改时出冲突卡片；Gallery 自己的数据文件夹和资产文件夹里的文件不给）。面板里能看、能改的是文字类的文件：Markdown、纯文本、代码、JSON、YAML、LaTeX、CSV、JSONL、网页的源码，和图片（图片只看）；Markdown 在面板里改的是源码，想按块编辑就点「在 Gallery 里打开」；PDF、音视频、Excel 不在面板里。在面板里选中几个字点「引用」，宿主拿到的只是这几个字和它们的路径、版本、行号，整行和前后文要另外要，也不会自动发给谁。面板出岔子时你的字不会丢：授权被收回时字留在页面上，可以复制或另存为文件；宿主那边同时改了同一行，出冲突卡片，两边的字都写着；窗口崩了再开，上次没存进去的改动会摆出来对照，选了才放进去。你能做的是登记、看一个宿主现在有哪些授权、撤回、移除，都在下面这几条命令里；接入的细节（协议、SDK、实测的数）是给宿主的作者看的，在 `docs/embed.md`。

用 `gallery host` 登记和管理：

```sh
gallery host add 我的编辑器 --key-file ~/.my-editor/gallery.key   # 登记，钥匙只写进这个文件
gallery host list                                                # 登记了哪些宿主，各有几个快照、授权、面板
gallery host grants 我的编辑器                                    # 它现在有哪些授权（Gallery 在运行时才有）
gallery host revoke 我的编辑器 --all                              # 撤回它的全部授权，面板随即关闭
gallery host remove 我的编辑器                                    # 移除：钥匙作废，授权、面板、它交过的快照都清掉
gallery host supports src/main.ts                                # 面板能对这个文件做什么、做不了的原因
```

钥匙（64 位十六进制）只在 `add` 时给一次：写进 `--key-file` 指的文件（新建，从不覆盖已有的文件，只有你的账户能读；Windows 上文件的权限跟它所在的文件夹一样，放在自己的文件夹里），或者不加 `--key-file`，直接打印在输出里。Gallery 只记它的哈希，丢了只能移除这个宿主再登记一个。宿主把钥匙当 `Authorization: Bearer <钥匙>` 发给本机的 Gallery。`<宿主>` 写它的名字（不分大小写）或编号；`local` 是内置的，不能移除。`revoke` 要写清撤哪些：`--grant <授权编号>`、`--workspace <宿主自己的工作区的叫法>` 或者 `--all`，什么都不写不撤。授权只在 Gallery 运行时有（闲置 12 小时或最长 7 天，服务重启就没了）：Gallery 没在运行时，`grants` 和 `revoke` 找不到授权，`add`、`list`、`remove` 直接改数据文件夹里的 `hosts.json`。这个文件被改坏时命令只说出来，不会改写它。`supports` 不问任何人，按和宿主查询同一张表回答，文件的大小、图片的像素、文字的编码取自文件本身。`--json` 给程序读。

## 从旧版升级

### 从 0.4 升级

0.5.0 起没有“工作区”了：文档是一个个 `.html` 文件，放在你选的文件夹里（见上面的“文件夹和文档”）。0.4 的工作区（有 `gallery.json` 的文件夹，每份文档是 `<slug>/doc.html` 加 `doc.json`，0.1 以前建的是 `report.html` 加 `report.json`）要迁移一次，新版不会替你悄悄改它们。装好新版后，两种做法：

- **在工作台里。** 侧栏里的旧工作区显示成一张迁移卡片（「我的文档」本身还是旧工作区时，侧栏最上面和首页顶上也有）。点「开始迁移」，Gallery 自己出计划再做，迁不了的说明原因、不动手；迁移期间页面只读，迁完点「在新位置打开」。点「稍后」把卡片缩成一行。也可以点「复制给 Agent 的话」，让 Agent 来做。
- **在命令行里。** `gallery migrate <路径>` 先出计划，什么也不动：路径可以是工作区、装着旧文档的文件夹（任意深度）、单份旧文档的文件夹；不给路径就是这台电脑上所有的（默认文件夹、登记过的工作区、加过的文件夹里的旧文档）。计划里写每篇文档的新文件名（标题不能当文件名或重名时改名，从不盖掉已有的文件）、图片、历史版本和批注怎么办、改写的链接和指不到的链接、哪些东西迁不了和原因、自定义块和页面和写作偏好去哪、备份放在哪里、要占多少空间；含有迁不了的文档的工作区整个被拒绝，并说是哪一份、为什么、怎么办。你看过、同意了，再 `gallery migrate --run <计划编号>` 照计划做；中途停了（进程结束、磁盘满了、文件被占用）再运行同一条接着做，不会做两遍。`gallery migrate --status` 看进度和结果，`--list` 列出所有迁移。想先试一试，用 `gallery sandbox --from <工作区>` 在沙盒里迁。

迁移是原地改的：`<slug>/doc.html` 变成同一个文件夹里的 `<标题>.html`，图片和附件放进 `assets/<标题>-<名字>`，文档的标题、说明和每份文档的版式写进文件的 `<head>`；历史版本和批注搬进数据文件夹（`documents/<文件 id>/`）；侧栏的顺序、收藏照旧（没迁移的旧工作区里的收藏留着，迁移时跟着改名）；自定义块、自定义页和首页、扩展、写作偏好、自定义表情搬到 `~/.gallery/`，密钥和设置搬进数据文件夹；工作区里的网页链接写成那个文件夹里的一篇 `网页链接.md`（标题加网址的列表）；没有审阅完的 Agent 修改只存档，不带过去。每个被拿走的文件都先备份、核对：备份在数据文件夹的 `backups/<计划编号>/`（和被迁移的文件在同一块盘上；`--backup <文件夹>` 另指），迁完以后也留着。迁完看过没有问题，`gallery migrate --clear <计划编号>` 会先列出备份里只有备份里才有的东西，你说可以了再加 `--yes` 删掉这份备份。

### 从装在 Skill 目录里的旧版升级

更早的 Gallery（以及 HTML Report Studio）整个装在 Agent 的 Skill 目录里（`gallery/` 或 `html-report-studio/`，里面有 `package.json`、`src/` 和放文档的 `reports/`）。装好 npm 包后运行一次 `gallery skill install`：它把旧 Skill 整个移到数据文件夹的 `old-skills/old-skill-<日期>/`，从不删除，这样 Agent 只会看到一个 Gallery Skill；它里面的文档跟着一起移走，要继续用就运行 `gallery migrate <移走的文件夹>/reports`，把它们转成 Gallery 文档（旧名字 `report.html`、`report.json` 照样能转；迁移是原地改的，想保险就先复制一份再迁）。移走的文件夹里的 `node_modules/`（约 280 MB）已经用不上，可以删掉。旧 Skill 的预览服务还在运行时会拒绝，先关掉它。也可以手动：把旧目录移出 Skill 目录，再对它的 `reports/` 运行 `gallery migrate`。

扩展作者：0.2.4 起工作台脚本从 `/__gallery/extensions/<id>/files/@revision/<版本>/` 加载，照脚本地址推算的后台地址（`new URL('../api/', import.meta.url)`）会落到 `files/` 下，得到 404（`reason: "backend-address"`），拓展列表里这个扩展也显示这条错误。改用 `activate(api)` 里的 `api.fetch('<后台路径>', init)`（自动带令牌，返回浏览器的 Response）或 `api.backend`（后台的完整地址，以 `/` 结尾）。0.2.5 起全局的 `window.gallery` 已经去掉：脚本必须导出 `activate(api)`，`window.gallery.token()`、`slot()`、`onRoute()` 等改用 `api` 上的同名方法，否则拓展列表显示「工作台脚本需要导出 activate(api)」。扩展要给用户开关，就在 `extension.json` 里写 `settings`（写法在 `skills/gallery/references/extensions.md` 的 Settings 一节），Gallery 在拓展列表的详情里画出开关并保存，不用自己做设置面板。

早期版本曾使用 4173 或从 4317 起的端口；现在首次启动默认从 8080 起，已有用户继续优先使用记住的端口。若手动换端口或端口被占用导致地址变化，浏览器按地址保存的收藏、深浅色、侧栏宽度、语言、导出目录选择和未保存修改仍留在旧地址下，旧书签也不会自动跳转。换地址前等开着的文档保存完成，再用 `gallery open` 打开实际地址并更新书签。

## 在浏览器里编辑

用 `gallery open` 打开工作台（或某份文档）后，页面直接就能改，改完自动保存（见下面的“自动保存”）。能改的有：文档标题、各级标题、段落、列表项、引用、高亮块、提示块、卡片的标题和说明、表格单元格、折叠块的标题和内容、弹窗里的正文、代码块、公式（行内的和独立成块的），以及自定义块里的文字部分。图表本身、带按钮的段落和脚本填出来的文字不能改，鼠标停在上面会说明原因。改文档标题时，网页标题 `<title>` 一起更新。Agent 按普通网页写的内容（裸公式、`<details>`、`<pre>`、表格、图片、`<mark>` 等）在页面上显示成套件的块，所以同样能直接改；只是打开页面不改动文件；你在页面上改了哪几处，保存就只改那几处，其余一个字节不动，Agent 写的写法照原样留着。只有 Agent 自定义 class 的容器是整体块，按原样保留。

这一节只写使用者要知道的事；每个操作的完整规则、快捷键和边界情况在 [`docs/editor.md`](editor.md)（维护者文档）。

- **改字和格式。** 回车分段，Shift+Enter 段内换行，退格和 Delete 在块的两端合并或删除。选中文字后出现格式条，两行各四格，最后一格是“更多”：Gallery 文档默认是格式刷（应用格式）、文字颜色、加粗、下划线，清除格式、行内代码、公式、更多，“更多”里依次是复制为富文本（也可以选中文字后按 Ctrl+Shift+C）、链接、批注、删除线、斜体、脚注、详情卡片；Markdown 页默认是格式刷、加粗、斜体、删除线，清除格式、行内代码、公式、更多，“更多”里是链接和批注。“更多”的列表开在格式条旁边（右边放不下就在左边），不挡下面“转换为”那一行，最底下一行灰色小字“拖拽可自定义位置”；再点一下“更多”就关上。跨几块选中的文字也有格式条，一起设置格式（链接、公式、脚注和详情卡片只能加在一块里的文字上，这时按钮是灰的或不出现）；常用的有 Ctrl+B、Ctrl+I、Ctrl+U、Ctrl+E、Ctrl+K。
- **自己排格式条。** 按住格式条上的一个按钮拖一下（动一点就开始拖，不用按着等），它跟着鼠标走，别的按钮让开位置，松手就放在那里；拖到“更多”上停一下，“更多”的列表会打开，可以放进去；也可以从“更多”里拖出来放到格式条上，格式条满了（七个按钮）时，“更多”前面那一个会被挤进“更多”。格式条上至少留一个按钮；只剩三个或更少时格式条变成一行。拖到离格式条和“更多”远的地方，拖着的按钮变淡，在那里松手就是不改、回到原处；拖的时候按 Esc 也是取消。顺序马上记住，所有 Gallery 文档共用一套、所有 Markdown 页共用一套，换文档、刷新都还在；改过以后“更多”下面有“恢复默认顺序”。以后的版本改了默认的位置，自己排过的照旧是自己排的样子。“更多”和下面那一行“转换为”不能拖，也不能用键盘排。中文和英文字母、数字挨着打时自动加一个空格，行内代码和公式两边也一样。开着中文输入法也能用“/”菜单和 Markdown 标记。
- **新建和转换块。** 在空段落里输入“/”（中文输入法下的“、”也行）打开块菜单，按名称、拼音或首字母筛选：文本、小字、标题 1 至 4、符号列表、编号列表、待办事项、折叠列表、提示块、高亮块、代码块、引用块、分割线、表格、公式块、选项卡、图片、文件、网页书签、嵌入。在一段开头打 Markdown 标记再加空格（`# `、`- `、`1. `、`> `、`[] `）也会变成对应的块；`---` 和三个反引号单独一行变成分割线和代码块。空块都会留在文件里（媒体块的空占位读者看不到，空的文本块是一行空白），直到你填上内容或删掉它。
- **块的操作。** 鼠标移进一个块，左边出现手柄：点它选中这一块并打开块菜单（换类型、颜色、在下方新建、分区与分栏、删除），按住拖动可以把块放到文档里任何放得下它的地方；把正文、图片这些块拖到列表项文字右边一点（往右缩进一格）松手，就挂到这一项下面，和这一项的文字左对齐；在列表正下方的段落里按 Tab 也能挂到最后一项下面，Shift+Tab（或在它开头按退格）移出来。从空白处拖出矩形可以选中多块，选中的块可以一起删除、移动、复制和剪切。按住鼠标从一段文字拖到别的块，可以跨块选文字。块的颜色在块菜单里的“颜色”里：正文、小字、标题和列表项可以同时有文本颜色和背景颜色，高亮块、提示块、折叠列表和代码块只有背景颜色，其他块没有颜色；提示块左边的竖线是它背景颜色的深色，没设颜色时就是调色盘里的蓝色。Ctrl+Z／Ctrl+Y 撤销和重做，已经保存的修改也能撤销。
- **各种块。** 表格可以增删和移动行列、合并单元格、拖动列宽和表格大小、一键优化；图片、文件、网页书签和嵌入在“/”菜单里上传或给链接，文件存进文档旁边的 `assets/`（同一个文件夹里的文档共用）；选项卡可以新建、改名、换位置、删除；代码块点一下就能改，语言在块头的菜单里选；图形和表格可以拖边框调大小；分栏把几块并排。页面图标在标题上方，点“添加图标”或点图标，从表情、图标或上传的图片里选。
- **和 Agent 同时改。** 你改的和 Agent 改的是别处，保存时自动合并；改了同一处，这一处先不保存，左下角出现冲突卡片让你选。见下面的“自动保存”。

保存只替换改动过的那几段，文件的其余内容逐字节不变。一块第一次在页面上被改动、移动或调整时，保存会给它加上 `data-block-id`：块的身份，没有含义，是 Gallery 生成的八位小写字母和数字（字母开头），不要自己写。之后即使 Agent 把这块移到别处又改了字，编辑器也能准确对上它，不再靠原文去猜；Agent 新写的块没有它也照样能改。导出和 `gallery check` 都不往文件里写块身份：导出时每个没有身份的块在内存里得到一个，每次导出都一样。块身份不算进块的内容，所以补上它不会让还没保存的修改出冲突，保存照样落在原来那一块上。只是打开页面，不会改动文件。行内公式和图标视图的链接是不可拆开的整体，保存时原样写回。

**自动保存。** 页面一打开就是编辑状态，没有“编辑”“保存”按钮：停止打字片刻后自动保存（一直在打字时也隔一段时间存一次），删除、移动、拆分、转换、调整大小、设格式、撤销这类操作马上保存，中文输入法拼写中不会保存；Ctrl+S 立即保存。保存进度（已保存、正在保存、离线、冲突）显示在工作台顶栏；需要告诉你的事（合并了 Agent 的修改、有冲突、连不上本地服务等）用底部的提示条说。撤销和重做跨越保存照常可用。

- 还没保存的修改随时存在浏览器里：页面刷新、关闭、崩溃，或者连不上本地服务时，下次打开这份文档会先把它们写回文件，再显示出来。同一份文档开了几个标签页，各存各的，互不覆盖。桌面版的窗口和浏览器各有一份这样的缓冲，不共用：在浏览器里没存进文件的字，在桌面窗口里看不到，反过来也一样；在哪里没存进去，就在哪里重新打开这份文档时写回。这样的情形极少（保存通常在打字后一秒内完成），桌面版关窗口、退出、关机之前也会先把字交给文件（见“桌面版安装包”）。
- Agent 同时改了文件：它改的是别处，或者同一段的不同地方，保存时自动合并（同一段逐字合并）；Agent 写的内容直接出现在页面上，不用刷新，你可以接着打字，光标、选区、撤销和输入法都不受影响。少数没法原地显示的情况（例如页面的样式或脚本变了），等你停下来后整页刷新一次，滚动位置和光标所在的块保持不变。你和 Agent 改了同一处时，只有这一段先不保存：它标上红框，左下角出现一张冲突卡片，卡片里列着你的版本和文件里的版本，两边不一样的字都在原处标出来，可以“保留我的”或“用文件里的”，其他地方照常保存。你删掉或转换的块被 Agent 改过、你改的块被 Agent 删掉、新块原来的位置没了（先自动放到所在区域的末尾）这些情况，也在卡片里处理。有冲突也可以离开，下次打开时会列出你的文字，方便复制。
- Agent 按它早先读到的版本把整份文件重写、把你已经保存的修改改回去时，页面不会直接刷新，而是先出卡片：“恢复我的”把你的文字写回去，“接受 Agent 的”保留它的版本。
- 每次保存前后，文件的样子都存成一个历史版本，放在 Gallery 的数据文件夹里（`documents/<文件 id>/`；Agent 等别的程序改了文件，也会存下它改完的样子），出问题时可以在顶栏“更多操作”的“历史版本”里看和恢复，Agent 用 `gallery history`。本地服务重启不影响已经打开的页面，它照样能保存。
- 替换文件前的最后一刻会再核对一次：如果这期间 Agent 又写入了文件，会先和它的新版本合并再写，不会把它覆盖掉（文件一再变化时最多重试三次，之后稍后再存）。这只是把可能覆盖的时间缩到极短，并不是给文件加锁；不经过本地服务、恰好在同一瞬间写文件的程序，仍有可能撞上。

**字体与布局。** 工作台顶栏“更多操作”里的“字体与布局”：字体（等线体、衬线体、混合体：标题衬线、正文等线）、字体大小（偏小、默认、偏大，只改字号和行高）、正文宽度（偏窄、默认、偏宽，648、712、776 像素，默认字号下一行约 40、44、48 个字，不随字体大小变）和正文间距（紧凑、默认、宽松）。点了马上在页面上换，菜单不关；版式有三层，上面的盖住下面的：所有文档的默认（“设置为全局默认”设的，记在你的设置里）、这份文档的作者选的（保存在文件头的 gallery:look 里，跟着文件走）、你自己看这份文档时选的（记在数据文件夹里，不改文件）。你在这里点的是最后一层；导出的文件和打印照页面当时显示的样子排。卡片最下面的“设置为全局默认”让所有文件夹的文档共用这套默认版式，保留每份文档单独选过的项目。这里的设置不影响源码和纯文本字号。没有撤销，换回去也是在这里点。“更多操作”里目录下面还有一个“全宽”开关：打开后这份文档不管正文宽度设的是多少，都按整个页面的宽度显示，关掉就回到原来的宽度（同样是版式的一项，导出的文件也是全宽）。全宽下面是“宽表格”，默认关：打开后比正文宽、直接在正文里的表格在自己那一行居中，左右都可以超出正文，最宽到全宽时的页边，再放不下才在表格里左右滚动；高亮块、分栏、折叠块这些容器里的表格不变。它下面的“宽多维表格”对多维表格做同样的事：表格视图比正文宽、直接在正文里的多维表格整块（标签、筛选条和视图）居中超出正文，看板、日历这些视图和表格一样宽，最宽到页边，再放不下才在视图里左右滚动；只在页面里有这样的表格、多维表格时才出现这两个开关。它也是版式的一项，导出的文件右上角的显示菜单里也有这个开关，打开时的状态跟着导出那一刻。这两个是整页的开关；单独一个比正文宽的表格、多维表格，在它的块菜单（手柄菜单）里也有“宽表格”“宽多维表格”，只管这一个，写在文档文件里它身上（`data-doc-wide="on"` 或 `"off"`），比整页的优先；再点整页的开关，所有表格（多维表格）都跟着整页，各自的设置就去掉了。

**页面链接**

地址栏通常显示标题和 8 位页面标识，例如 `#计划-k3xv9q2a`。Gallery 用这 8 位在本机登记表中找到文件，改名后旧标题仍能用。遇到重号时，链接会自动带上文件夹标识或完整地址。链接只适用于能访问同一份 Gallery 数据的服务。要在文件管理器中定位，请用「在文件夹中显示」或「复制路径」。

**文档的信息。** Gallery 文档和 Markdown 顶栏“更多操作”最底下淡灰的两行是它的信息：格式、字数和大小（比如 `Markdown · 1,234 字 · 12.3 KB`，Gallery 文档第一个词写“Gallery 文档”），下一行是修改时间；样子和 CSV、图片的那一块一样。字数在打开菜单时才数（大文件也不用等，过一会儿补上），文件没变时不再重数。

**检查未通过。** 点击左下角的提示展开详情，再点「修复」。Gallery 可以补齐缺失的视口设置，或把文档标题写到缺失的网页标题里。修复前会确认文件没有变化，检查仍有问题时保留原文件。图表缺少数据源等问题需要人工处理，可以点「复制给 Agent 修复」，把文件名和诊断信息粘贴到对话里。Gallery 不会自动发送。

**复制、导入和导出。** 点右上角「···」，先看到复制内容和路径的操作，接着是演示视图和历史版本，再往下可以在文件夹中显示、切换为源码视图、导出或转换格式。每种文件只显示它支持的操作。普通网页的「修改网页标题」和「重新载入网页」在源码选项下面。

- **导出**：可选 PDF、HTML、Markdown、Word，可以去掉文件和图片；有子页面的页面（旁边有同名文件夹）多一个「包含子页面」开关，默认关，打开后导出成一个压缩包，照磁盘上的样子放这一页和那个文件夹里侧栏列出的文件（`方案.html`、`方案/调研.html`……）：Gallery 文档按选的格式导出，Markdown 文件原样放进去（选 Word 时转成 Word），别的文件和文件夹里的图片、PDF、音视频原样（附件的 `assets/` 不单独放，页面用到的图跟着页面；Gallery 打不开的文件，比如 `.zip`、`.docx`，不放）；选「文件和图片除外」时图片、PDF、音视频都不放，Markdown 里的图片地址照原样；子页面里有读不出来的 Gallery 文档（不是 UTF-8、太大）时不导出，说是哪一篇；离线文件和 Markdown 里页面之间的链接改成压缩包里的相对路径，PDF 和 Word 里只留文字；不读文件夹外面的东西，侧栏不列出的（点开头的、`node_modules` 等）也不放；超过 300 篇、图片和文件超过 3000 个、单个文件超过 64 MB 或一共超过 256 MB 时不导出，会说为什么；PDF 可以选纸张和比例，由电脑上的 Chrome 或 Edge 直接排版生成，不弹打印窗口。HTML 是离线单文件，图表照常可以交互，图片是按页面需要缩小的副本（截图和过宽的照片由 Chrome 或 Edge 重新编码成 WebP，原图不动）；Markdown 是 Notion 格式，图表存成图片；Word 是一个 `.docx`（电脑上不用装 Word）：大标题是 Word 的“标题”样式，各级标题、列表、表格（合并的格子也在）、链接、脚注和公式都是 Word 自己的，打开就能接着改，图片和图表的图都放在文件里（图表、SVG、WebP 要 Chrome 或 Edge 才画成图，没有时图表写成它的数据表、这类图片写成名字），网上的图写成链接，A4 纸，字体跟着 Word 的主题，文件里没有你的用户名和电脑上的路径。先保存还没保存的修改，再下载文件：只有一个文件时直接下载这个文件，多个文件才打包成 zip；文件名就是文档标题，不加编号。导出前先做导出必需的检查（不跑 TypeScript 和写作上的检查）：有联网代码、引用的图片或文件不在文档文件夹里、写在导出不会嵌入的位置等，就不生成文件，弹窗说明哪一页哪一处没通过、怎么改。要做完整检查再导出到数据文件夹的 `exports/`，用 `gallery export <文件>`。
- **导入**：把 Markdown/文本、HTML（包括 Notion 导出的）、CSV、Word、PDF、EPUB 或 ZIP（最大 5GB）拖进来或选择文件，每个文件成为一份新的 Gallery 文档（一个 `.html`），放进你选的文件夹：文件夹那一行和栏标题的“＋”菜单里有“导入”，对话框里能改导入到哪个文件夹（默认是“我的文档”）；ZIP 里的子页面按原来的层级放进以它命名的文件夹，图片和附件放进旁边的 `assets/`。单个 Markdown 文件导入时和「转换为 › Gallery 文档」一样，照它在 Markdown 页上的样子做：脚注、开头的属性、提示的类型、待办都留着，网页片段里会运行的东西留成只读块；找不到的图片、指向原文件旁边别的文件的链接会列出来。命令是 `gallery import`。
  - **带上 Markdown 里按相对路径写的图片**：浏览器拿不到文件在磁盘上的位置，只选一个 `.md` 时，它旁边的图片带不进来，导入完的提示会列出没带进来的图片，并说怎么带上：把图片和 `.md` 一起拖进来、拖入整个文件夹、在桌面版里导入，或者把它所在的文件夹直接添加到侧栏。对话框里可以直接拖进整个文件夹，或点「选择文件夹」：文件夹里的 Markdown、HTML 等各成一篇文档，各自写到的图片按路径一起带上（两个子文件夹里同名的图片不会认错），没被写到的图片不上传；以点开头的文件夹和 `node_modules`、`dist` 这类不看。桌面版里拖进来、选的 `.md` 和 `.html` 直接按磁盘上的路径交给 Gallery，它所在文件夹和子文件夹里的图片会一起带上；`gallery import` 也一样。只读这个文件夹和它的子文件夹，`../` 往上的、链接或联接指到外面的、写成完整路径的、不是真图片的都不读，在文档里留成空的图片块（可以再补图），并在提示里列出来（在文件夹外面的会说“在文件夹外面，没有带进来”）；原文件和图片一个字节都不动。桌面版里和 `.md` 一起拖进来的图片，`.md` 里写的是 `../` 往上的地址或完整路径时，也按文件名带上。拖进来的文件夹自己叫 `dist`、`out` 这类名字时照样读，只有它里面的这类文件夹不看。单独选一个 `.html` 时，没带上的图片也一样列出来。
- **复制页面内容**：把整页按 Markdown 格式复制到剪贴板（先保存还没保存的修改；图片、文件是本地服务上的地址，图表是它的表格）。
- **复制为富文本**：在顶栏“更多操作”里“复制页面内容”下面（Markdown 文档在“在外部编辑器中打开”后面那一组里）。把整页带着格式放进剪贴板，粘贴到飞书、微信、公众号编辑器、邮件和 Word 里还是排好的样子：标题、列表、待办、引用和提示块、粗体斜体、代码（空格和缩进不丢）、链接、表格（合并的格子也在）、图片；公式和图表粘过去是图（电脑上没有 Chrome 或 Edge 时，图表复制成它的数据表、公式复制成 `$…$` 文字）。同时放进去的纯文本是读得懂的文字，不是 Markdown（表格每行一行、格子之间是制表符，微信聊天这类只认纯文本的地方粘出来的就是它）。图片嵌在里面，不是本机服务上的地址，所以到了别的电脑和别的应用里还在；指向别的文档、本机服务或本机文件的链接只留文字，网页链接留着；颜色按浅色主题，不带 Gallery 自己的样式和块数据。先保存还没保存的修改，再复制。只复制一部分：在页面上选几块，用块菜单（一块的在“复制块链接”下面，几块的在“删除”上面）里的“复制为富文本”；选几个字，用格式条“更多”里的第一行“复制为富文本”，或者直接按 Ctrl+Shift+C，只复制选中的（Chrome 里 Ctrl+Shift+C 本来是“检查元素”：选中了字时页面先接住这个键，不会打开开发者工具；没选字时照旧交给浏览器；桌面版一样能用）。Markdown 页的格式条“更多”里没有这一行，选几个字按 Ctrl+Shift+C，选几块用块菜单、整页用顶栏“更多操作”里的；太大、只能按原文显示的 Markdown 不能复制（提示里说为什么）。各个粘贴的地方有各自的规矩，目标不认的东西会退成文字或图，不保证每处像素一样，提示里会说退了什么（比如“1 个图表复制成了表格：电脑上没有 Chrome 或 Edge”）。“复制页面内容”（Markdown）和 Ctrl+C 照旧，不变。
- **导出为 Word（Markdown 文档）**：Markdown 文档顶栏“更多操作”里，“复制为富文本”下面的“导出为 Word…”打开同一个导出对话框，格式只有 Word，点“导出”下载 `<文件名>.docx`，内容和 Gallery 文档导出的 Word 一样：文件夹里的图片放进文件，文件夹外面的图写成它的名字，链到别的文档、本机的链接只留文字。太大、只能按原文显示的，和不是 UTF-8 的 Markdown 不导出，会说为什么。命令是 `gallery export <文件>.md --format docx`（Markdown 文件别的格式没有导出）。有子页面时同样有「包含子页面」，打开后每篇都转成 Word，打成一个压缩包。
- **复制底稿路径**：在复制页面内容下面（顶栏“更多操作”的第二项，侧栏文档那一行的“···”里也有），把这份文档的文件（`.html`）在电脑上的完整路径（按系统的写法，Windows 是反斜杠）复制到剪贴板，好直接告诉 Agent 改哪份。
- **导出当前视图副本**在导出的 HTML 文件右上角的阅读设置里：把页面连同现在的阅读状态（当前选项卡、展开的折叠块、备注、排序等）另存一份，不改动源文件。工作台里不再有这一项。

**工作台。** `gallery open` 打开的地址是本地的文档工作台：左侧是侧栏，右侧打开一份文档，文档里照常改字（自动保存）。侧栏只列文件夹、合集和扩展：每个文件夹一栏，最上面的是“我的文档”，栏里按磁盘上真实的目录列出文件夹和文件（Gallery 文档、Markdown、CSV、TSV、JSONL、普通网页、文本文件；旁边放图片的 `assets/` 不列）；不在任何一栏里、单独打开的文件列在“单独打开的文件”里。侧栏最上面一行的放大镜是搜索（Ctrl+K，Mac 上 ⌘K），它右边是新建。侧栏的空白处（栏和栏之间、最后一栏下面，顶上一行、选项卡那一行、底部「设置」旁边空着的地方也一样）右键是 Gallery 自己的菜单：添加文件夹…、导入为 Gallery 文档…（默认导入到“我的文档”，对话框里能换地方），分隔线下面是新建合集和全部折叠（侧栏里什么都没展开时是全部展开，点了菜单不关，这一项原地换成另一个）。栏标题的“＋”弹出新建菜单（新建 Gallery 文档、新建 Markdown、新建其他…，分隔线下面是新建文件夹、导入为 Gallery 文档…，见下面的“新建”），“···”和标题的右键菜单里有重命名、复制本地路径、在文件夹中显示、添加文件夹…、移除文件夹、全部折叠（或全部展开）、显示全部文件和文件夹设置…（见下面的“文件夹里的 Markdown、CSV、JSONL、网页和文本文件”）。新建、复制、改名、删除、导入和导出都在这里做（侧栏里的文件和文件夹都能直接改名：点一下这一行再按 F2，或者菜单里的「重命名」，标题原地变成能改的，字不挪位置，回车保存、Esc 放弃；单击还是打开，双击文件是开成一个新标签，双击文件夹只是展开或收起）；新建的 Gallery 文档是空白的，只有标题和一段空文本，直接写就行，写完就能导出。拖动：同一个文件夹里上下拖是排顺序（不动文件，只有一条蓝线说放在哪）；拖到另一个文件夹是真的把文件移过去，它自己的图片和链接跟着改，别的文档引用它时先问一句要不要一并更新，5 秒内可以撤销。删除（行菜单里的“移到回收站”）：点了那一行马上从侧栏拿掉，开着的正是它（或它在要删的文件夹里）时，存好以后页面马上换走，文件进系统的回收站（没删成的那一行会回来，提示一句为什么，页面也换回来），不弹确认框，提示条上说有几篇文档链接到它，可以撤销；系统回收站用不了（网络盘、移动硬盘、回收站被关掉、文件太大）时，先说明原因，再问要不要放进 Gallery 自己的回收区，绝不悄悄永久删除。**合集**是你自己的组织：把不同文件夹里的文档按自己的顺序放在一起，合集里还可以再建子合集、把文档挂在别的文档下面，只是引用，文件不动，同一篇可以在几个合集里；还没有合集时侧栏里没有合集区，第一个合集从侧栏空白处右键的“新建合集”或者行菜单“添加到合集 › 新建合集…”建，之后在合集区标题的右键菜单里新建（新建时没起名字就不建），把一个合集拖到另一个合集那一行的中间，它就成了那个合集的子合集；删合集只删这份组织：合集区标题的右键菜单里有新建合集和全部折叠（合集都收着时是全部展开，点了原地换成另一个），最后是“删除合集”（有两个以上合集时是“删除所有合集”），不弹确认，底部提示条上可以撤销，文件都不动，删光了合集区就不显示了。**收藏**：行菜单里或顶栏的星号都能收藏文档，文档改名、跨文件夹移动后照样能打开，文件不见了显示缺失，回来后自己恢复。侧栏的栏、顺序、合集和收藏记在数据文件夹里，不存正文，也不往你的文件夹里写；侧栏宽度、深浅色这些个人偏好只存在浏览器里。切换文档、关闭窗口时不会再问你：当前文档会先把还没保存的修改存掉，来不及保存的（比如连不上本地服务）留在浏览器里，下次打开这份文档时自动写回。

**自定义页和首页。** 侧栏“搜索”“新建”下面那一行选项卡是自定义页：一张由卡片排成的画布，每张卡片是一个自定义块，由 Agent 用 `gallery page new` 建（对它说“给我做一个读书页”“首页加一张倒计时卡片”）。自定义页和你的自定义块一样放在 `~/.gallery/` 里（`pages/<slug>/`），所有文件夹共用。第一次启动服务时 Gallery 自己建好首页（`pages/home`：问候与日期、便签、我的待办、最近编辑、文档统计、编辑热力图），点侧栏顶上的 Gallery 字标回到它（Mac 的桌面版那里是红绿灯，没有字标，点选项卡里的首页），它在侧栏里的右键菜单有“恢复默认卡片”。选项卡按住左右拖动排顺序；点一下打开那一页，再点打开着的那一个、或者右键哪一个，弹出它的菜单（重命名、更换图标、新建页面、移到回收区等），焦点在选项卡上时按 F2 直接改名，双击是开成一个新标签；一行放不下时，放不下的收在这一行末尾的“···”（更多页面）里，打开着的那一页总在这一行里。页面不画大标题，名字在侧栏、标签页和顶栏上。鼠标移到卡片上，卡片右上角里面出现六个点的把手：按住拖动移动卡片，点一下打开菜单（设置…、大小 ›、删除）；有的卡片右下角还能拖动改大小，拖动时碰到的卡片往下让。页面右上角 ··· 菜单里的第一项“添加自定义块”打开块库，选一个就放在第一个空位；Ctrl+Z 撤销这些操作。会联网的卡片（天气这类）要你点“允许访问”后才去取数据。设置 › 组件列表 里一行一个块（自带的和你自己的）：右边的总开关关掉后，这个块不再出现在“/”、“添加自定义块”和表格的“视图”里，已经写在文档和页面里的照常显示；点开一行还能看到版本、说明，以及“在文档菜单里显示”“停用”“允许联网”几个开关。

**写作偏好。** “设置”里的“写作偏好”是你写给 Agent 的写作要求：写什么、按什么顺序写、开头概括、标题、忠于材料、数据口径，以及语气、术语、版式等，Agent 每次写文档前都会先读它、照它写。Gallery 第一次启动、还没有任何一份写作偏好时，按 Gallery 默认的写作偏好（`src/shared/writing-preferences.md`，一份简短的通用写作规则：读者和目的、结构、句子、数字和事实、交稿前）建一份 `~/.gallery/preferences/通用写作.md`，之后就是你的：在弹出的窗口里像文档一样直接改，边打字边存进这个文件，没有“保存”按钮（只有写不进文件时才问你“继续编辑”还是“不保存”）；标题就是这份写作偏好的名字，也是文件名；什么都不留时只剩标题，默认的不会再回来。有人直接改了这份 Markdown（比如你让 Agent 改的），下次打开窗口时显示的就是改过的样子。第一次打开写作偏好时，上面有一张说明卡片：写作偏好是做什么的、你和 Agent 能做什么，还有一份项目报告的写作偏好示例（中文、英文各一份），点一个就加成一份新的偏好，卡片也不再出现；点卡片右上角的 × 也是。想让 Agent 参考某份文档的结构和写法，就在写作偏好里写明是哪份。它是你自己的数据（在 `~/.gallery/preferences/` 里，所有文件夹共用；那一页本身在 `~/.gallery/preferences/.pages/` 里），技能更新不会覆盖它。`skills/gallery/SKILL.md`、`skills/gallery/references/` 只讲怎么用这个技能，不在工作台里改。回收区也在“设置”里。

**演示。** 顶栏“更多操作”里的“演示视图”全屏放映这份文档（读者看到的样子，不能编辑）。左下角的工具条有指针、激光笔、画笔、荧光笔、清除笔迹、上一节 / 下一节和退出；笔迹跟着页面滚动，退出就没了。Esc 退出。

**偏好。** “设置”里的“显示编辑框”打开后，点进文字时周围会出现蓝色虚线框（默认不显示）；“减少通知”打开后，移动、删除、复制、粘贴这类常用操作不再在底部提示，只提示需要你处理的事和不常用的操作。

**语言。** 侧栏底部“设置”里“功能”一组最后的“界面语言 ›”（右边灰字是正在用的语言）可以把工作台和编辑器的界面换成简体中文或 English，选择记在浏览器里（没选过时跟随浏览器的语言）；别的标签页、桌面版的别的窗口也会跟着换（先存好打开着的文档，再重新载入）。界面上各处复制给 Agent 的话（安装 Skill、迁移、复制引用等）也是这种语言，复制后统一提示“已复制，交给 Agent 就行”。文档内容本身不会被翻译。工作台和文档页之间的会话协议、工作区接口的规格见 [`docs/workbench.md`](workbench.md)。

编辑器只存在于本地服务的页面上，导出的离线文件里没有它。页面编辑支持桌面版 Chrome、Edge 和 macOS 上的 Safari；Firefox 和触屏设备还没有验证过。文档自己带的脚本不再在 Gallery 的页面里运行（编辑器和保存接口也在同一个页面里，脚本跑起来就能拿到写权限）：Agent 画的图表照样显示，改在隔离的沙盒里画，别的脚本在原处显示一行说明；顶栏“更多操作”里的“隔离预览”可以在沙盒里只读地运行整篇。自定义页自己的脚本照常运行，所以自定义页和自定义块要放你信任的。

## 文件夹里的 Markdown、CSV、JSONL、网页和文本文件

除了「我的文档」，还可以把电脑上现成的文件夹加进侧栏，比如一个 Markdown 笔记文件夹、一个 Obsidian 库、一个项目的 `docs/`。Gallery 直接读、直接改里面原来的文件，不复制、不转换，也不往文件夹里放自己的东西（粘贴的图片和保存时一闪而过的临时文件除外）；Gallery 记下的东西（文件的编号、历史版本、图标、文件夹设置）都在数据文件夹里（Windows 是 `%LOCALAPPDATA%\gallery`，`gallery doctor` 会说出它在哪，可用 `GALLERY_DATA_DIR` 换地方）。「我的文档」也是这样的一个文件夹，下面说的对每个文件夹都一样；Gallery 文档（单个 `.html`）的看和改见上面的“在浏览器里编辑”。

**添加。** 任意一栏标题的「···」菜单里的「添加文件夹…」（没有单独的“添加本地文件夹”“添加其他 Gallery 项目”了）：点开是一张卡片，可以打开系统的选择文件夹对话框，也可以直接填路径；路径停一下，卡片里就预览里面有什么（找到几篇 Markdown、分在几个文件夹里、按 .gitignore 跳过了几个、是不是 Obsidian 库），再点「添加」才加进来；命令是 `gallery folder add <路径>`。磁盘根目录、用户主目录、Gallery 的数据文件夹和 `~/.gallery`、和已经加过的文件夹互相包含的文件夹，都不能加，卡片里会说原因；还没迁移的 0.4 工作区也不能加，先迁移（见上面的“从 0.4 升级”）。

Obsidian 库里的一个子文件夹也可以单独加进来：Gallery 往上找最近的、有 `.obsidian` 文件夹的那一层（最多往上 8 层），找到就和整个库一样认 `[[双链]]`、标注和库的换行设置。只是链接和图片仍只在你加的这个文件夹里找：指向库里别处的 `[[笔记]]` 点不开；从库的根写起的路径（例如加的是 `a` 时的 `[[a/笔记]]`、`/a/图.png`）照库的根来读，落在这个文件夹里的照常打开，改名、移动时也跟着改，落在外面的（例如 `[[别处/笔记]]`）点不开，改名时也不动它；粘贴的图片照库的附件设置放，那个位置在这个文件夹外面时（包括库的根目录），就放在这个文件夹的根上。除了库的 `.obsidian/app.json`，Gallery 不读这个文件夹外面的任何东西。

**侧栏。** 每个文件夹一栏，栏名是文件夹的名字，按磁盘上真实的目录排：文件夹在前，文档在后，按名字排（`2-` 在 `10-` 前）。只列 Gallery 文档（显示页面图标，名字不带 `.html`）、Markdown、CSV、TSV、JSONL、普通网页、文本文件（`.txt`、`.log`、`.json`、`.yaml`、`.yml`）、LaTeX 源文件（`.tex`、`.bib`、`.sty`、`.cls` 等）、Excel 工作簿（`.xlsx`、`.xlsm`）和装着它们的文件夹，旁边放图片的 `assets/` 不列；点开头的文件、`node_modules` 和常见的构建输出、`.gitignore` 里写了的、文件夹设置里排除的，都不列。文件名的扩展名淡一点。文件夹点一下才读它那一层，展开的记在浏览器里。想看这些没列出的，打开下面的“全部文件”。

**全部文件。** 栏标题「···」里的「显示全部文件」（每个文件夹各记各的，记在这台浏览器里；不打开时仍只列文档）：打开后这一栏按磁盘上的样子列出所有的文件夹和文件，带扩展名；空文件夹、`.github`、`.claude` 这些点开头的文件夹都看得见，`.git` 和 `node_modules` 这类灰着，点开才读一层；栏头名字后面多出小字「全部文件」，点它换回只列文档。Gallery 能打开的文件点了就开；图片、PDF、音频、视频点了是它们自己的查看视图（见下面“图片、PDF、音频和视频”）；打不开的（压缩包、二进制，和 HEIC、TIFF、PSD 这类浏览器解不了的图）进一页信息：大小、修改时间、位置，有「复制路径」「在文件夹中显示」。这些文件那一行的菜单里还有「移动到…」「移到回收站」，能在这一栏里移动、移到回收站、选了好几个一起做（见下面的“选择多个”），不会因此把它们登记成文档；移到别的栏不行。在 Gallery 外面新建的文件和文件夹，只刷新它那一层。没打开「全部文件」时，侧栏没列的文件也能用 `gallery open <路径>` 打开（`.claude`、`node_modules` 里的、被 `.gitignore` 或文件夹设置排除的、锁文件、`LICENSE` 这类 Gallery 不认识的文本文件），页面顶上一行说侧栏为什么不列它；`.git` 里的文件只能看，不能在 Gallery 里改名、移动、复制、删除；指向文件夹外面的链接仍然打不开。文件夹的「移到回收站」会写明：整个文件夹进回收站，连同里面侧栏没列出的文件。

**图片、PDF、音频和视频。** 这四种文件 Gallery 只让你看、听：不当文档，不改它们，不生成副本，也不收进搜索的内容里。图片和 PDF 只读，音频和视频只能播放；要改，用别的程序，或者让 Agent 换一个新的文件。它们不在侧栏的「文档」里，在「全部文件」里点一下，在标签页里开成它们自己的视图（侧栏、快速打开和标签上各有一种图标）。和 Markdown、CSV 一样只有一行顶栏：左边是所在的文件夹和文件名（开着几个标签时是标签条），右边是这个视图的工具和「···」；视图紧贴在顶栏下面。「···」里有「用默认程序打开」「复制路径」「复制相对路径」「在文件夹中显示」（PDF 还有「导入为文档」），最底下一行淡灰的字是它的信息：图片是 `PNG · 960 × 600 · 552 KB`，PDF 写页数，音频、视频写时长（视频还有画面大小），再下一行是修改时间。窗口窄时，图片先收起背景和 −、＋，再收起第几张，最窄时连 ‹ › 也收起（←/→ 照样能翻）；开着的标签多得放不下时，图片也按这个次序收起，只是第一步连缩放比例一起收起（单独留着一个比例像孤零零的标签），有地方了再一步步放回来；窗口窄时 PDF 收起 −、＋。文件被删掉、太大、本身读不出来时各有一句说明，不会显示成一片空白。Agent 或别的程序换了文件：图片等写完自己换成新的，PDF、音频、视频先出「文件已更新」，点「刷新」或「重新载入」回到原来的页或时间。

- **图片**（`.png`、`.jpg`、`.gif`、`.webp`、`.avif`、`.svg`、`.ico`、`.bmp`；64 MB 以内且不超过 8192 × 8192 像素，SVG 20 MB 以内）：打开先适应窗口；滚轮或触控板捏合绕着指针缩放，双击在适应窗口和原始大小（一个图片像素对一个屏幕像素）之间切换，放大后按住拖动；顶栏右边有缩放比例、背景（棋盘格、白、黑，记住你的选择）、复制图片（只放进剪贴板）和全屏（全屏时这些工具移到画面最上面的一行）；同一个文件夹里有几张图时，用 ←/→ 或 ‹ › 翻看。新版本读不出来（比如 Agent 写到一半）时仍显示上一版，底部的提示条上一直说着，读出新版本才收起。SVG 只当图片显示，里面的脚本不跑，也不去加载外面的图。HEIC、TIFF、PSD 浏览器解不了，不算图片，只给一页文件信息。
- **PDF**（512 MB 以内）：一页页显示，文字能选、能复制；顶栏右边有页码框（回车跳页）、缩放、查找（Ctrl/⌘+F），「目录」和「缩略图」两个开关在页的左边开一栏；PDF 里的外部链接先问一句再打开；有密码的在视图里输入（不会记下）；扫描件（没有文字层）在底部的提示条说一句不能查找和选字，Gallery 不识字；读到哪一页、页里的位置、比例记在这台浏览器里，再打开回到那里；文件在外面换了一版时，底部的提示条上一直写着「文件已更新」，点「刷新」才换成新的一版，还回到原来那一页；「···」里的「导入为文档」在 PDF 旁边另建一篇 Gallery 文档，PDF 本身不动。PDF 在一个单独的沙盒里解析，碰不到 Gallery 和别的文件。浏览器里阅读器起不来时，改用浏览器自带的 PDF 阅读器，底部的提示条说一句；桌面版只用 Gallery 自己的阅读器。
- **音频和视频**（MP4、WebM、MOV、MP3、WAV、M4A、OGG、FLAC 等，不限大小）：用浏览器自带的播放条（倍速、音量、全屏），不自动播放，进度条能拖到任意位置；切走或关掉标签就停、放掉文件，不记播放到哪里；放过的文件在外面换了一版时，底部的提示条上一直写着「文件已更新」，点「重新载入」接着从原来的时间放。能不能放看浏览器或桌面版自带的解码器（H.264 加 AAC 的 MP4、WebM 都能放；HEVC 往往要看电脑的显卡）；放不出画面的视频（只有声音能放）显示成音频的卡并说明，编码放不了的说一句，留着「在文件夹中显示」和「用默认程序打开」。

**在 Gallery 里打开这些文件。** `gallery open <文件>`、桌面版的「文件 › 打开文件…」、拖到桌面版窗口的侧栏或空白处、（Windows 上）资源管理器里右键「打开方式」选 Gallery，都在它们自己的视图里打开；Markdown 和 Gallery 文档里指向它们的相对链接，点一下也是这个视图。文件在你添加的文件夹里，就在那一栏里打开；不在的，只「单独打开」这一个，列在侧栏的「单独打开的文件」里（菜单有「复制路径」「在文件夹中显示」「用默认程序打开」「添加所在的文件夹」「从侧边栏移除」），Gallery 不读它旁边的别的文件。拖到文档正文里的图片仍是插入，不会被打开。浏览器拿不到拖进来的文件的路径，所以把文件拖进浏览器窗口不会打开它，在命令行里 `gallery open <路径>`。系统「打开方式」的候选里不列 Gallery 的这几种文件（系统自己的看图、PDF、播放器更合适），想用 Gallery 开，在「打开方式」里自己选。

**很大的文件夹。** 文件夹很大时不用等整个读完：侧栏先列出 Gallery 记得的文件，下面一行淡灰的「还有文件待发现…」，读完自己补齐；知道路径的文档（地址、`gallery open`、标签）马上能打开，读完之前搜索写着「结果不完整，正在读取本地文件夹…」。

**快速打开。** 桌面版里 Ctrl/⌘+P（菜单「文件 › 快速打开…」）弹出一个只列文件的面板，按文件名或路径找（几个词一起，中文也行），没打字时先列最近打开的；Enter 在当前标签里打开，Ctrl/⌘+Enter 开在新标签里；Ctrl/⌘+T 是同一个面板，选中的开在新标签里。浏览器里 Ctrl/⌘+K 的搜索顶上也列出按文件名找到的几个文件；图片、PDF、音频、视频不用打开「全部文件」也找得到（只看名字，不读内容）。打开了「显示全部文件」的文件夹，磁盘上没登记的文件（代码、配置）也找得到；`.env`、私钥这类机密文件从不出现在列表里。每种文件顶栏「更多」里都有「复制路径」「复制相对路径」「在文件夹中显示」。

**编辑。** 打开一篇 `.md` 就是 Gallery 文档页的样子：顶部是大标题和图标位，下面是正文，打字、回车、拖动块、「/」菜单、格式条、撤销都和 Gallery 文档一样，停一下就自动存回原来的 `.md`，只改动过的那几行。正文支持一至六级标题。在行首输入 `#####` 或 `######` 再按空格就能写五级或六级标题。把鼠标移到标题上，点击右侧的三角可以折叠这一节，点击级别图标可以调整层级。大标题取自 front matter 的 `title`、文件开头的一级标题或文件名；front matter 在大标题下面显示成一条属性条，展开是一张能直接改的属性表。能新建的只有 Markdown 写得出来的块（文本、标题、列表、待办、引用、提示、高亮块、代码、公式、表格、分割线、图片），格式条只有粗体、斜体、删除线、行内代码、公式、链接和格式刷、清除格式（Obsidian 库里「更多」里还有「高亮」），加上「批注」（见下面的“批注”）；从别处粘贴进来的颜色、分栏这些会自动去掉或换成最接近的写法。GitHub 的 `> [!NOTE]` 提示照 GitHub 的样子显示，Obsidian 库里的标注照 Obsidian 的样子显示，都能直接改：哪些算标注、没写标题时显示的名字（`[!my-type]` 显示 My type）都照 Obsidian，`[!note|wide]` 这种竖线后面的元数据原样留着，不认识的类型显示成 note 的蓝色和铅笔图标。高亮块在文件里写成 `> [!highlight] 💡`（竖线后面是背景色，`[!highlight|yellow]`；后面的一个表情是图标，可以不写；正文写在下面几行），显示成和 Gallery 文档一样的高亮块，能打字、换图标（只能选表情）、在「颜色」里换背景色（只有背景色）；正文直接写在第一行表情后面（`> [!highlight] 💡 一行写完`）也认，那几个字就是高亮块的第一段，改字时照原样留在这一行；GitHub 上它是一段普通引用。Obsidian 库里没有带颜色的高亮块：同样的写法在库里是 Obsidian 的标注（提示块），类型是 highlight，表情是它的标题，照 Obsidian 显示成 note 的蓝色，库里的「/」菜单也就没有高亮块；从 Gallery 文档复制高亮块粘进库里、或者转换进库里，写成的也是这种标注。Obsidian 的标注就是带类型的引用块：写了 `-` 的打开时是收起的，写了 `+` 的是展开的，标题右边有折叠按钮（光标移进标注才显示）；什么都没写的不能折叠，没有按钮。折叠只改页面，不改文件。Obsidian 库里的双链 `[[笔记]]`、嵌入的笔记和指向库里文件的 Markdown 链接是 Obsidian 的紫色，带下划线；指向不存在的笔记、文件或者文件夹外面的（单独加进来的库里的子文件夹，指向库里别处的也算），照 Obsidian 淡一些（新建了那篇笔记就恢复），打开时就是这个样子，不会先蓝后紫；和 Obsidian 一样，`[[图.png]]`、`[[资料.pdf]]` 找的是库里的文件（点一下打开它），`[链接](另一篇)` 不写 `.md`、或者只写文件名不写所在的文件夹也找得到；`[[笔记#^id]]` 这种块引用打开那篇笔记、滚到写着 `^id` 的那一块（段落、列表项那一行末尾的 `^id`，或者标题、表格、代码块、引用后面单独一行的 `^id`；引用和标注里的算整个引用），`[[笔记#A#B]]` 滚到 A 下面的 B，找不到时打开笔记的开头，和找不到标题时一样提示一句，`gallery check` 也照这样认；网址和本页标题的链接还是 Gallery 的蓝色，不在 Obsidian 库里的文件夹和导出的文件也都是蓝色。库里还有几处照 Obsidian 显示：带小节的双链显示成「另一篇 > 小节 > 更深」，写了扩展名的照写的显示（`[[另一篇.md]]` 就是「另一篇.md」），`[[ ]]` 这种里面只有空白的不算双链，照字显示；HTML 注释（`<!-- … -->`）照 Obsidian 编辑时的样子淡灰着显示出来，单独一块的和段落一样占一行、能整块拖动、删除，文件开头的注释在一级标题前面时大标题用文件名、注释排在一级标题上面，和文件的顺序一样，夹在字中间的跟着字走，Gallery 自己记表格样式的那段注释不显示；脚注引用显示成 `[1]`，大小和颜色不变；写了 `[^nope]` 却没有这个脚注的，只显示 `nope`，文件里原样留着（开头的一级标题里有它时，大标题用文件名，这个标题留在正文里照样能改）；`==高亮==` 显示成高亮，和 Obsidian 一样是方角、淡黄的底，字是正文的颜色（标注的标题、引用里也一样），里面的行内代码留着自己的灰底，等号不显示，`==🔴字==` 这种开头带颜色圆点的（红橙黄绿蓝紫）显示成那个颜色、圆点也不显示；`===三个===` 和 Obsidian 一样只有中间的 `=三个` 是高亮，等号里面紧挨着空格的、代码里的、HTML 块里的、`%%注释%%` 里的（一行里的，和单独一行 `%%` 开头、到下一个 `%%` 的块注释）不算；格式条「更多」里的「高亮」点一下加上黄色高亮、写成 `==字==`，再点一下去掉、两边的 `==` 一起拿掉，文件里原来写成 `<mark>` 的照旧是 `<mark>`；带颜色的高亮末尾打了空格，文件里这个空格写成 `&#32;`（Obsidian 也读成空格），颜色不丢；单个 `~` 包着的字（`~约~`）照字显示，`~~两个~~` 才是删除线；`#标签` 和 `#嵌套/标签` 显示成 Obsidian 的紫色圆角胶囊（14 像素、淡紫的底，光标移上去底色深一点），在行首、空格后面，或者紧跟在粗体、行内代码、双链、另一个标签后面的 `#` 才算（`#a#b` 是两个），标签名到空格或英文标点为止（`_`、`-`、`/` 除外，`#tag.with.dot` 只有 `#tag`；中文标点照 Obsidian 算在名字里），全是数字的（`#123`）、字母或中文紧挨在前面的（`x#no`、`C#语言`）、代码里的、链接里的、HTML 块里的、`%%注释%%` 里的不算；标签整个是一块，不能在里面改字，删掉就整个删掉，自己打 `#新标签` 文件里就照打的写（不会写成 `\#`，行首也一样；只有大标题里打的会写成 `\#`），存好以后变成胶囊；紧挨着标签后面打字（`#abc` 后面打 `x`），文件里就是更长的标签 `#abcx`，页面上马上换成这个胶囊；删掉标签前面的空格、把以标签开头的一段并到上一段，那个 `#` 前面不再是空白，就变回普通的字，接着打字照常保存；勾掉的待办里，标签也画上删除线；点标签会整个选中它（和别的不能改字的块一样，会出格式条），跳到搜索暂时没有；字中间和 HTML 块里写的 HTML 照 Obsidian 阅读时的样子显示：`<small>` 小一号、`<big>` 大一号，`<var>`、`<cite>` 是斜体，`<samp>`、`<tt>` 是等宽字，`<mark>` 是高亮，`<font color>` 和 `style` 里写的文字颜色、背景色照写的显示（只认颜色，`position`、字号、`url()`、`var()` 这些别的写法不显示，`onclick` 这类脚本一律不留），文件不改，HTML 块里的字照样能改；`<kbd>` 还是行内代码的样子。`- [/] 进行中`、`- [?]`、`- [-]`、`- [>]` 这种方括号里是另一个字符的任务（Obsidian 的自定义任务状态）和 Obsidian 一样算勾上的任务，画成勾上的方框、字划掉，在普通列表、编号列表、引用和标注里都一样；点一下方框，文件里只把这一个字符改成空格（`[ ]`），再点一下写成 `[x]`，和 Obsidian 点的结果一样，撤销会把原来的字符写回去；`[ab]`、`[]`、后面没有字的 `[/]` 照字显示，在普通列表项开头自己打 `[/] ` 也是字。从库里的页面复制这种任务、或者从 Obsidian 复制 `- [/] 任务` 这样的文字，粘进库里的页面时状态字符跟着过来；粘到别的文件夹的 Markdown 或 Gallery 文档里，是勾上的任务。库里的 `![[笔记]]`、`![[笔记#小节]]`、`![[笔记#^id]]`（嵌入笔记）照 Obsidian 阅读时的样子展开：左边一条 2 像素的紫线，标题是链接的字，下面是那篇笔记的内容（只嵌一节就是那个标题和它下面的，嵌一块就是那一块），和 Obsidian 阅读时一样，笔记里的注释（`%%…%%` 和 `<!-- … -->`）和块末尾的 `^id` 在框里都不显示，最高 4000 像素、再长就在框里滚动，右上角的按钮打开那篇笔记，标题长了在按钮前面换行；框里的字在这一页不能改，点框里的字或标题什么也不做，光标还在原来的地方，也不出格式条（整个删、复制、拖动这个嵌入，用键盘或拖选把它整个选上；要改字就打开那篇笔记去改），框里的链接照那篇笔记所在的位置去找；那篇笔记在别处改了，框里一会儿就跟着变，嵌的是这一页自己的一节（`![[这一页#小节]]`）时，这一节改了框里也跟着变；嵌入里还有嵌入的照样展开，最多 5 层，嵌入这一页自己的、互相嵌入的（甲嵌乙、乙又嵌甲）、超过 5 层的、一页嵌入太多的、太大的笔记（超过 512 KB）不再展开，框里淡灰着说一句为什么；PDF、音频、视频和找不到的笔记照旧是链接；文件里还是原来那一行，打开、展开都不改文件。这些都只在库里的 Markdown 页上，别的文件夹和导出的文件照旧（注释不显示，脚注不带方括号，嵌入是链接）；复制为富文本和导出 Word 都不带注释。图标、字体与布局和 Gallery 文档一样能换，但存在 Gallery 的数据目录里，不写进文件。

**CSV 和 JSONL。** 文件夹里的 `.csv`、`.tsv`、`.jsonl`、`.ndjson` 也列在侧栏里，点开是一张表（JSONL 默认是一条条记录，每条能展开成结构树，顶栏的「表格」切成按键分列的表）。表格从页面最上面开始；搜索、筛选、排序和「表格设置」在顶栏右边（JSONL 的「记录」里，筛选、排序和「表格设置」淡着、点不了，光标停上去说“只在表格视图里能用”，切到「表格」就能用；两个视图之间顶栏的按钮不挪位置），行数、大小、编码在顶栏「更多」的最下面；排序、筛选、搜索只影响显示，不改文件。用起来和多维表格的表格一样：

- **类型。** 每列表头前有类型图标：文本、数字、状态、日期、网址（JSONL 里对象、数组的列叫「值」，不能改类型）。类型是 Gallery 按列里前几百行自动认的：只有 2 到 6 种、每种不太长的文字是状态，订单号、手机号这类编号不当数字，带时间的时间戳当文本。点图标或列菜单的「更改类型」可以改，「表格设置」里有「重新识别类型」。类型、选项的颜色、列宽、固定列、计算行都存在 Gallery 里（按文件、按列名对上），文件里一个字都不变；和这一列类型不合的格子显示成灰色。状态格点开是选项菜单，可以选、可以新打一个，选项能改颜色、排顺序、改名（改名会把这一列里等于旧名字的格子都改掉，写进文件，可以撤销）；日期显示成「8月28日」「今天」，指上去看文件里的原字，改的时候照这一列原来的写法写回。
- **表头。** 点表头，名字就地变成可以改的字，下面开列菜单：回车写进文件（CSV 是表头那一格，JSONL 是每一行的键名），Esc 放弃。光标移到表头上，表头右边出排序箭头：点一下升序，再点降序，再点取消；按类型比，数字按数、日期按日子。箭头离右边线和类型图标离左边线一样远，光标移上去只是箭头颜色变深，不出灰底。列设成居中或靠右（数字、日期默认居中）时，表头的图标和名字也跟着居中或靠右，和文档里多维表格的表头一样；排序箭头露出来的时候（光标移上去，或者按这一列排了序），图标和名字让到箭头左边，不会被盖住：居中的只挪需要的那一点（列够宽就不动；自动算的列宽两边都留了箭头的位置，光标移上去点图标时不会挪），靠右的挪到箭头左边。自动算的列宽也把箭头的位置算在里面。
- **选格子、改格子。** 点一下格子是选中，再点一下或直接打字、Enter、F2 才改（「表格设置」里可以关掉「单击格子先选中」，关了点一下就改）；回车写进文件，Tab 走到右边一格，Esc 放弃；放不下的长文字、多行的内容、JSONL 里的对象和数组，点开出卡片，在卡片上改（结构树里每个值、每个键名都能点开改）。按住拖过一片格子，Shift 加点或方向键扩大，Ctrl+A 全选；Ctrl+C 复制（复制的是文件里的字，贴到 Excel、飞书是一张表）、Ctrl+X、Ctrl+V、Delete 清空、Ctrl+D 向下填充；一个值贴到一片格子就铺满。一次最多 10,000 格，各是一步撤销。
- **插入、拖动、删除。** 行号上悬停出六点手柄和「···」：拖手柄换行的位置（排序、筛选、搜索时不能拖），「···」里有「创建副本」「删除」；行缝上的「+」插一行；列缝上的「+」和表头最后的「+」新建一列（取名字、选类型），列菜单里有「在左侧插入」「在右侧插入」「删除」，拖表头换列的位置。CSV 的这些都写进文件，各是一步撤销；文件很大时改写整份要一会儿，表格上方有进度，别的程序正在往文件里追加时会拒绝并问要不要再试一次，超过 256 MB 的文件不改写。JSONL 的列顺序只存在 Gallery 里，改键名、删键才写进文件。表格最下面的「新建一行」在文件末尾加一行。
- **计算行。** 表格底部钉着一行，每列选一种算法（按列的类型给：计数、已填写、不同值、求和、平均值、最大值、最小值、最早、最晚……），筛选以后只算筛出来的行，几个 GB 的文件边算边出。
- **公式列。** 新建列时类型选「公式」，例如 `{数量} * {单价}`：这一列只在 Gallery 里算，不写进文件，别的程序和 Agent 也看不到；能排序、求和，文件里的列改了名、挪了位置公式照样对。
- **表格设置**（顶栏右边）：文件格式（分隔符、引号、编码、第一行是不是表头）、固定列、显示计算行、单击格子先选中、属性（显示哪些列、各列的类型）、重新识别类型。

JSONL 里读不出来的坏行点一下能当一行文字改。Ctrl+Z 撤销、Ctrl+Shift+Z 重做；改类型、选项的颜色、列宽、固定列、计算方式不进撤销，因为文件没变。写回时只换改到的那一格在原文里的字：CSV 照文件的分隔符和引号写（需要时加引号），编码照原样（GBK 的文件写不了的字会提示）；JSONL 只换那个值的那段文字，大整数、重复的键、键的顺序、空格都不动；行尾、BOM、结尾有没有换行都照原样。几个 GB 的文件也能改一格。你改的时候文件在外部被改了：同一行别的格子照样合并，同一格就出冲突卡片，选「保留我的」或「用文件里的」。

从 Excel、Google 表格或网页里复制一块单元格，把光标放在 CSV 的一个格子上按 Ctrl+V，就从那一格起粘贴整块，超出的行加在表格最后。一次粘贴只算一步，Ctrl+Z 一下全撤回；要全部写得进去才写，只要有一格写不了（编码表示不了、那一行刚被外部改了），整块都不写，并把写不了的格子标出来；一次最多 10,000 格。JSONL 也能粘贴一块（按列的键写进已有的行，不加新行；碰到对象或数组的格子整块不写，并标出来）。表格滑到最右边，「+」列就是最后一列，后面不留空；很宽时只画看得见的列，「固定列」（「表格设置」里选前几列，或列菜单里的「固定到这一列」：它和它左边的列横向滚动时不动；在固定的最后一列上，这一项变成「取消固定」）让它们留在原处，用 Page Up、Page Down、Home、End、Ctrl+Home、Ctrl+End 可以在表格里跳。表格上下左右滑到头都不会回弹；底部的横向滚动条和文档里的表格、多维表格是同一种细条（指针移到表格上或滚动时出现，能拖，点空处跳过去），从行号和固定列的右边开始，在表格底下单独占一条，不压在计算行和最后一行上；右边的竖向滚动条也换成同样的灰色圆头细条。多维表格整页打开时，表格和别的视图滑到头也不回弹。512 KB、1,000 行以内的文件打开时就整份拿到，滚到哪一行都不用等。JSONL 里太长的字符串（超过 200 个字或有几行）和 `{role, content}` 这样的对话数组，旁边有「展开阅读」，在卡片里按文本、代码或 Markdown 读，对话一条条显示成气泡；这只是读，不改文件，要改点面板里的「修改」，回到那一格去改。

**Excel 工作簿。** 文件夹里的 `.xlsx`、`.xlsm` 也列在侧栏里（图标是一块带格线的表，和 CSV 的分得开），点开能看，只能看：Gallery 从不写它的一个字节，不留历史版本，没有批注、转换和导出，也不跑宏、不联网、不去取外部链接里的数据。要改，用 Excel 或 WPS 打开（顶栏「更多」里的「在外部编辑器中打开」交给系统的程序），保存以后页面自己换成新的，停在原来看的那张表。左上角文件名右边一直写着「只读」（在「已保存」平时在的地方；开着几个标签页或分屏时，文件名在标签上，「只读」就在右上角，和别的只读文件一样）。搜索只按文件名找，不读格子里的字。

- **看。** 每一格照 Excel 里显示的样子：数字格式（千分位、百分比、货币、科学计数、前导零）、日期和时间（包括中文日期）、错误值（`#N/A`、`#DIV/0!` 等照文件原样）、布尔、换行都对；水平对齐、垂直对齐（靠下、靠上、居中，默认靠下）、粗体、斜体照文件，列宽照文件，行高统一；一格里的字换了行：文件给这一格设了自动换行（或两端对齐、分散对齐）的，分行显示，格子放不下时只显示放得下的整行，不会上下各切掉半行：靠下的显示最后几行，靠上的显示前几行，居中的显示中间几行；没设自动换行的（程序导出的表格常这样），和 Excel 一样连成一行显示，行和行之间空一格，太长时右边切掉。看不全的点一下格子，卡片里是全部的字，分行照原样；合并的格子也照文件靠下、靠上或居中，最下面一行和旁边格子的字对齐。表格右边和下面的空行空列只画到窗口边上：比窗口小的表不会左右、上下滚，也没有横向滚动条，比窗口宽的表照样能滚到最后一列；窗口边上被切开的那一行、一列点了不选中，指针在上面是普通的箭头。隐藏的行和列不显示，行号和列字母跳过去（和 Excel 一样看得出这里有隐藏的：隐藏处的线和冻结线一样深，指针停在行号或列字母上会说上面或左边隐藏了几行几列）。**冻结窗格**照文件冻住，滚动时冻结的行列不动（冻结的部分超过一半窗口时不冻），冻结处是一条和 CSV 冻结列一样的细线；顶栏右上角的「表格设置」里有「固定行」「固定列」，可以改成不固定、第一行（列）或到某一行（列）为止，记在 Gallery 的数据文件夹里、按工作表分开，不写进文件，选回「文件里的」就照文件；滑到头不回弹，横向滚动条和 CSV 的一样，从冻结的列右边开始，单独占一条，最后一行能滚到它上面；**合并的格子**画成一个，点一下选中整个合并区。不还原的有：图片、图表、形状、批注（Excel 的“注释”）、条件格式、数据验证、填充色、字体颜色、边框、字号和自动换行的折行（设了自动换行的长句不会按列宽折成几行，只认文件里写的换行）；超链接显示成文字，不能点。
- **全部工作表。** 底部一排标签，按文件里的顺序列出能看的工作表（中文名也行），放不下时横向滚动；标签左边的「全部工作表」按钮列出所有显示的表。文件里隐藏的和深度隐藏的工作表不显示，菜单底下只说「另有 N 个隐藏的工作表」，不列名字，也没有“显示隐藏的”开关；隐藏的行、列也一样不会被复制、不会被查找到。第一次打开停在文件里记着的那张（作者存盘时停在哪张），Ctrl+PageDown、Ctrl+PageUp 切到下一张、上一张（浏览器自己先拿走这两个键时没用，点标签就行）；每张表滚到哪、选了哪些格，切走再切回来还在，刷新页面以后也在。图表工作表这类不是格子的表，只说一句「这是图表工作表，Gallery 只显示单元格」。右下角是当前表的行列数（大表读的时候是读取进度）。
- **选和复制。** 点、拖、Shift 加方向键或点击选格子；Ctrl+方向键走到数据的边，Ctrl+A、Home、Ctrl+Home、Ctrl+End、PageUp、PageDown 都照 Excel；点行号或列字母选整行整列，拖到边上自动滚。Ctrl+C 复制的是看到的字（制表符分隔；选了两列以上同时带一张表格，贴进 Excel、飞书、Word 是表格，一格或一列只是文字），合并格的字只在左上角，隐藏的行列不复制；还没读到的行先读再复制；一次最多复制 10,000 格，多了不复制，并说选了多少格。Ctrl+X 当复制，不会剪掉。Delete、Backspace、Ctrl+D、粘贴、打字、双击、右键行号这些会改东西的操作，什么也不改，只提示「Excel 工作簿在 Gallery 里只能看；要改，用 Excel 或 WPS 打开」。
- **格子卡片。** 表格上面没有单独的一行。点一个格子，只在它的字显示不全（太长、换了行）或者它是公式时，格子下面出现一张小卡片（下面放不下就在上面，不挡住这一格），里面只有内容：长文整段；公式只写公式原文（格子里的结果显示不全时，下面再写一行结果）。方向键换格子卡片跟着换，滚动时跟着格子走；F2 或双击看任何一格的卡片（字可以选中复制），Esc 收起。选了一片时，选区右下角里面是它的地址（`D4:F10`），不压住选区外面格子的字；右下角正好是当前格时，挪到它左边。
- **查找。** Ctrl+F 或顶栏「查找」打开一行查找栏：输入就查，「1/12」是第几个、一共几个，回车跳到下一个，Shift+回车上一个，命中的格子高亮，Esc 关掉。只找当前这张表，只比显示出来的字，不分大小写，最多 10,000 处。
- **公式。** Gallery 不计算公式，显示的是文件里最后保存的结果。文件里没有保存结果的公式（用 openpyxl 这类程序写的公式就没有），格子里是灰色斜体的「未计算」，不是 0、也不是空白，格子卡片说「文件里没有保存这个公式的结果，Gallery 不计算公式」；工作簿声明“打开时重新计算”的（openpyxl、XlsxWriter 写的都带），所有公式都按没有结果处理，卡片写出文件里存的那个值。在 Excel 或 WPS 里打开存一下，结果就有了，Gallery 随后显示出来。
- **打不开的。** 设了打开密码的（Gallery 不经手密码，也不提供输入密码）、名字是 `.xlsx` 其实是旧版 `.xls` 或二进制 `.xlsb` 的、损坏的、空的、其实是文本或网页的、超过 200 MB 的：整页一句话说原因（比如「这个工作簿设了打开密码，Gallery 不能打开它。可以用 Excel 或 WPS 打开。」），下面是「复制路径」「在文件夹中显示」「在外部编辑器中打开」。「全部文件」里扩展名本来就是 `.xls`、`.xlt`、`.xlsb` 的旧文件不当工作簿登记，点开是一页说明：这是旧版 Excel 文件，Gallery 只显示 `.xlsx`，用 Excel 或 WPS 另存为 `.xlsx` 就能在这里看；它们也不会被当成文本打开，哪怕里面是制表符分隔的文字。`.ods`、Numbers 的文件同样暂时不显示。
- **读不完和读到一半的文件。** 大表边读边显示，读不完的（太大、文字太多、同时打开的工作簿太多内存不够）只显示前面的行，页面上说为什么，不会整个卡住；Excel 正在保存、文件写了一半时，先显示上一版，顶上写「文件正在被写入，先显示上一版」，写好自动换成新的，并提示「文件已更新」；打开时文件正被别的程序占着，说「稍后会再试」，放开以后自己显示出来。Excel 打开工作簿时在旁边留下的 `~$` 开头的临时文件（WPS 是 `.~` 开头）不列出。
- **文件夹设置和桌面版。** 「文件夹设置…」的「显示的格式」里有「Excel」一项，取消勾选，工作簿就不在侧栏里出现（文件还在原处）。桌面版的「文件 › 打开文件…」和拖到窗口里也收 `.xlsx`、`.xlsm`；桌面版装好以后也不会把自己登记成 `.xlsx` 的「打开方式」候选，双击还是 Excel 或 WPS 打开。
- **给 Agent 的命令。** Agent 想看工作簿里有什么，用 `gallery read 销售.xlsx`：先列出每张工作表（名字、可见或隐藏、行列数），再给文件记着的那张表的前 50 行，日期、百分比、前导零都和页面上显示的一样；`--sheet 表名`、`--rows 40-45`、`--format text|markdown|json` 读别的，一次最多 2,000 行或 200 KB，超了说下一次读哪几行；隐藏的表只列名字、不读格子；没有保存结果的公式写「（未计算）」，不写 0。`gallery check 销售.xlsx` 说打不开的原因（打开密码、旧版 `.xls`、`.xlsb`、损坏、空、不是工作簿，各一句，退出码 1），能打开就说表数和公式数，并提醒没有保存结果的公式在哪些表、工作簿要求打开时重新计算、有错误值的格子、带宏。`gallery open 销售.xlsx --cell "销售!B12"` 在浏览器里把那一格选中（表名里有空格或符号时用引号括起来；格子不存在或表是隐藏的，先说清楚再启动）；`gallery status` 会说你在表格里选了哪些格（表名、范围、前几格的字）和读它们的命令。`history`、`revert`、`notes`、`export`、`set`、`favorite`、`duplicate` 对工作簿用一句话说不支持，也不存历史版本。Agent 要改工作簿时用它自己的工具（openpyxl 等），Gallery 只负责显示；公式要么直接写算好的值，要么告诉你要在 Excel 里重新计算一次，否则页面上显示的是「未计算」。

**普通网页。** 文件夹里不是 Gallery 文档的 `.html`（头部没有 `gallery:format`）也列在侧栏里，点开照原样显示：它自己的脚本、样式、旁边的数据文件都能用。页面跑在单独的沙盒里，默认不能联网（Gallery 尽量拦下，不保证完全隔离），要联网时顶上会说，点那句话里的「文件夹设置」（也可以在侧栏文件夹的「···」里选「文件夹设置…」），在卡片里打开「允许联网」才放开网上的 https 地址；外部改了它，页面保留滚动位置重新显示。顶栏的「预览宽度」可以把页面放在 1280（桌面）、768（平板）、375（手机）的宽度下看，页面里的媒体查询跟着变，每个文件各记各的选择；页面里的脚本报错、文件没加载、请求被拦下时，顶栏出现一个带数字的 ⚠，点开列出每一条（没有问题时没有这个按钮）。

在预览里双击页面上的字，光标就落在双击的地方，闪一下淡黄色的竖线，直接在原处改，页面照常跑着，不弹编辑框、不换模式，字也不会挪动。改完按回车，或者点页面别处、点 Gallery 的顶栏，就写回文件；Esc 放弃，页面回到改之前的样子（改了好几个词的，底下出现「已放弃 · 恢复」）。保存以后不重新载入，底下出现「已保存 · 撤销」，顶栏和存之前一样，按钮不多不挪；想让页面的脚本重新跑一遍，点顶栏「···」里的「重新载入网页」（每个普通网页都有）。一段里夹着加粗、链接时，改的是那一整段，加粗和链接照原样留着；把加粗、链接里的字删光，文件里的这个标签也一起去掉。只改文件里那几个字，别的标签、样式、脚本一个字符不动。普通浏览时，链接和按钮的第一次点击会照常交给网页，所以链接可能会跳转，按钮也可能执行操作。想只改它们的字，先打开顶栏的「批注」，再双击。脚本生成的文字、两处一样分不清是哪一处的字、一改就会挪动版面的地方、被页面用省略号收起来一截的那一行（改的时候浏览器不画省略号，收起来的字会露出来），双击时底下会说一句原因，可以给它加批注。带 `&nbsp;`、`&copy;` 这类字符引用的段落照常能改，只有删掉或改到这几个字符本身时不存，底下说一句、给「复制我改的字」。正在改的时候文件在外面被改了：改的是同一段，你还没打字的，页面直接换成新的；打了字的，那一下不写进去，底下给「复制我改的字」和「载入新版本」；改的是别的段，两边都写进文件。正在改的时候离开这篇、切换为源码视图、关窗口，会先存上再走；存不上时字留在页面上，底下给「重试」和「复制我改的字」，这时离开，工作台会把没存上的字交给你下载。平时拖选文字可以照常复制。

网页的标题（文件里的 `<title>`，也是浏览器标签页上显示的名字）在顶栏「···」里的「修改网页标题」改：顶栏导航上的标题原地变成输入框，字不挪（开着几个标签时，输入框浮在标签条上，从当前标签的名字那里往右长，别的标签不挪），改完按回车，输入框马上收起、导航上就是新标题，同时写回文件；Esc 放弃，没改就按回车什么也不写。文件里只动 `<title>` 里的字，标题里原有的换行、连着的空格照文件原样留着。改到文件里用 `&nbsp;`、`&copy;` 这种写法写的特殊符号本身时不存，底下说一句原因，输入框带着你打的字重新打开，光标还在原处。没有 `<title>` 的网页、超过 2 MB 的网页、`.git` 这类版本库文件夹里的网页没有这一项。

超过 2 MB 的网页只能看和批注：顶栏写着「只读」，鼠标停上去和双击时都是同一句「超过 2 MB 的网页只能看和批注，Gallery 不改它的字」。页面自己的脚本写在 Gallery 的脚本前面（`<meta charset>` 之前就有 `<script>`）的网页，也只能批注。打开来源不明的网页时，只批注、不改字：页面可以用样式把文件里另一段字摆在你以为的位置上。要改标记和样式，让 Agent 直接改文件。

点顶栏的「批注」后，在网页上拖选文字，松开就能写批注。指针停在字上时没有选框。想批注整张图、一个按钮或一整块内容，指向它的空白处，看到蓝框就点一下。还没打字时，用 ↑、↓ 或滚轮可以换到外一层或里一层。在文字以外的地方按住拖动可以圈一块区域。写完按 Esc 或 Ctrl+Enter，接着就能批下一处。右边的气泡按列表顺序编号，指过去看内容，点一下修改。再点顶栏的「批注」就能退出，也可以按 Esc 逐步关掉卡片、取消选中、退出批注。开着「批注」时，网页自己的点击暂时停用，双击能改的文字就会退出批注、原地编辑。

双击图片可以选新图。Gallery 把图放进文件旁边的 `assets/`，只改图片地址。双击链接里的字时，下面还会显示文件里的链接地址，改好按回车，Esc 收起。可以用文件夹内的相对地址、以 `#` 开头的页内位置、http、https、mailto、tel。换图、改链接时页面不重新载入，滚动位置照旧。换图写入失败时点「重试」即可。

批注存在 Gallery 的数据文件夹里，不写进网页文件，脚本生成的文字也能批注。同一句话在页面上有好几处时，批注认得出你批的是哪一处；认不准的列在「有几处分不清」下面，点「第 k 处」就挂上。文件改过、原文没了的批注不会删，留在列表里「找不到原来的位置」下面，点「重新指定位置」再选一段字就挂回去。

Agent 用 `gallery notes <网页.html>` 读批注（每条带选中的原文、前后文和它在文件里的行号；元素带种类和选择器），改好后用 `gallery notes done` 标为已完成：那一条直接进「已完成」，改了什么看页面上 Agent 修改的标记就行；觉得还没改好，在卡片上或列表那一条的「···」里点「恢复为未处理」，它回到「未处理」，下次「复制批注」时又交给 Agent（要补充什么，直接改那条批注的字）。在卡片上点「勾」（标为已完成；建议只有一行时在删除按钮左边，两行以上时在删除按钮下面，字的地方更宽），卡片和原文上的标记一起淡出、不见。已完成的那条，页面上什么也不显示：原文不再有标记，光标停上去、点上去都不出卡片，页面右边的小标记也收起来；只有在列表「已完成」里点那一条，卡片和标记才出来，点别处、点列表里的另一条或关掉列表就收回去。在列表里点任何一条（未处理的也一样），列表都不关，页面把那条批注滚到显示区域的上下正中；它的卡片会让开列表，挪到原文下面、列表的左边，被列表压着的别的卡片和小标记先收起来，列表关上后都回原处。顶栏批注列表分「未处理」「已完成」两栏，「下一条」跳到这一栏的下一条，每一条的「···」里有「标为已完成」或「恢复为未处理」、「复制这一条给 Agent」，「已完成」里的一条光标移上去，行尾还有一个「恢复为未处理」的图标；「复制批注」的开头会列出你自己在 Gallery 里改过的字，免得 Agent 拿旧的覆盖。Gallery 文档的批注用同样的两栏和流程，Agent 改写了批注所在的句子，批注也不会被删，同样列在「找不到原来的位置」下面。每次保存和外部修改都存一个历史版本（2 MB 以内），顶栏「历史版本」里能看、能恢复。

**文本文件。** `.txt`、`.log`、`.json`、`.yaml`、`.yml` 也列在侧栏里，各有自己的图标，点开就能改：打字自动保存，注释、缩进、换行符原样保留，有历史版本。别的程序同时改了文件：它改的是别的行，自动合并，不出卡片；和你改了同一行（或者紧挨着插在你改的几行中间），出冲突卡片，写明是哪几行（按你这边的行号）。卡片上选「保留我的、再存一次」，这几行用你的，它在别处改的照样留着；选「载入磁盘上的版本」，先把你的全文存在这个浏览器里，再显示文件现在的样子，之后可以「找回」。`.json` 打开是一棵树，看文本点「更多 › 切换为源码视图」，回到树点顶栏的「源码 ×」；`.yaml` 的顶栏多了「大纲」和「N 处语法错误」。`.json` 的树里能改值，也能加键、删键、改键名（键名重复或为空时不让改，并说明原因），Ctrl+Z、Ctrl+Y 在树里撤销、重做；`.yaml` 的大纲点一条就把光标放到那里，「N 处语法错误」点一下跳到下一处错误，出错的地方有波浪线，停上去会说明哪里错。`.log`、`.json`、`.yaml` 默认用等宽字（13 像素），`.txt` 默认用比例字（15.5 像素），顶栏「显示」可以切。在源码或纯文本视图里，「显示」菜单的「字体大小」一行右边依次是 ＋、当前字号和 −。每次调节 1 像素，只改当前文件在 Gallery 里的显示，不改原文件。「设置为全局默认」会把这个数字同步到所有文件夹中的源码和纯文本视图，包括已经打开的 Markdown 和 HTML 源码、CSV 和 JSONL 原文、代码、TXT 和日志。之前单独设过的字号也会同步，之后仍可逐个调整。文档排版、表格和 JSON 树不受影响。顶栏的按钮点一下打开卡片或菜单，再点一下关上；「查找」「搜索」开着时图标是蓝色的。不是 UTF-8 的 `.txt`、`.log`（带 BOM 的 UTF-16、GB18030 等，认不出的按 Windows-1252）按认出的编码显示，只能看，顶上说明了，也可以点「切换编码」换一种；超过 20 MB 的 `.log` 一段一段读，顶栏的「跟随末尾」让窗口跟着新写进来的行走。文本文件 20 MB 以内都能改，超过 20 MB 一段一段读、只能看；不是 UTF-8、或有一行超过 1 MB 的文件只能看（`.json` 有一行超过 1 MB 时文本只能看，树里照样能改）。有一行超过 100 KB 的 `.json`、`.yaml` 照样能改，只是不着色、不自动换行，顶上写着“长行用了简化显示”。`.json` 超过 10 MB 时打开的是文本，能改；点顶栏的「源码 ×」也能看树，但树只能看，要改就在文本里改。超过 1 MB 的文件，页面打开后再把内容读进来，没读完整就不让改，并说明原因，可以点「再读一次」。搜索文档能搜到里面的字。`package-lock.json`、`npm-shrinkwrap.json`、`pnpm-lock.yaml` 这类锁文件不列。

**代码文件。** `.ts`、`.tsx`、`.py`、`.sh`、`.sql`、`.css`、`Dockerfile` 等五十多种扩展名和几个固定文件名的文件，在只列文档的侧栏里不列、搜索也不读它们的内容（文件夹里满是源码也不会变成一长串文件），用路径打开：`gallery open <路径>`、文档里的链接、拖进桌面版的窗口，或者在「全部文件」里点。打开是和文本文件一样的页面：按语言上色（JavaScript、TypeScript、Python、Shell、SQL、CSS、XML、Dockerfile，以及 Go、Rust、Java、C、C++、C#、Kotlin、Swift、Ruby、TOML、PowerShell、Lua、R、Perl、Gradle 和 Groovy、INI，`.editorconfig` 和 `.npmrc` 也按 INI 上色；`.cc`、`.cxx`、`.hh`、`.hxx` 按 C++、`.kts` 按 Kotlin、`.psd1` 按 PowerShell、`.pm` 按 Perl、`.properties` 按 INI、`.rake`、`.gemspec`、`Gemfile`、`Rakefile` 按 Ruby 上色；`.php`、`.bat`、`.cmd`、`.cfg`、`.conf` 和 `Makefile` 没有颜色；颜色是按行读的，不是语法检查，不会标红，个别写法可能上错色）、行号、Ctrl+Alt+G 跳到行、Ctrl+F 查找和替换，改了自动存回，原来的换行（CRLF）和字节顺序标记不变，Agent 在外面改了页面跟着更新。「在外部编辑器中打开」只交给 `external-editor.json` 里设置的编辑器，没设置就说明原因，不会交给系统默认程序去运行它。

**LaTeX 源文件。** `.tex`、`.ltx`、`.sty`、`.cls`、`.dtx`、`.ins`、`.bib`、`.bst` 列在侧栏里（图标是带 Σ 的页面），搜索读它们的内容，「显示的格式」里能把 LaTeX 整个藏起来。Gallery 不编译、不预览、不画公式，也不调用电脑上的 TeX：打开就是原文，和文本文件一样的页面，打字自动保存，原来的换行（CRLF）、字节顺序标记、缩进原样保留，有历史版本，别的程序同时改了文件时和文本文件一样：改的是别的行自动合并，改了同一行出冲突卡片。按 TeX 上色：命令、环境名、注释、数学公式（`$…$` 和 `equation`、`align` 等环境里）各有颜色，不会把中文或没配对的括号标成红色的错误；`.bib` 的条目类型、键、字段、值，`.bst` 的命令也各有颜色。Ctrl+/（Mac 上 ⌘/）给选中的行加上或去掉 `%` 注释。`.bib` 不一样：BibTeX 不把 `%` 当注释（放在字段那一行前面，它反而会丢掉这个条目后面的字段；整个条目每行都加 `%`，它照样读这个条目），所以 `.bib` 里的 Ctrl+/ 换成 BibTeX 和 biber 都会跳过的写法：在条目的第一行按，整个条目包进 `@comment{…}`；在字段那一行按，字段名前加 `OPT`（比如 `OPTdoi`，样式都不读它）；条目外面的行加 `% `；再按一次去掉。biber 遇到跨几行的 `@comment{…}` 会提示一句 possible runaway string，不影响结果。`.bib` 里条目中间的 `%` 不按注释上色，`% @article{…}` 这样的条目照样算条目、列进大纲，和 BibTeX 读到的一样。顶栏的「大纲」列出 `\part`、`\chapter`、`\section`、`\subsection`、`\subsubsection`，按层级缩进，点一条光标就到那一行，打字停一下就更新（注释掉的、`\iffalse` 里的、`verbatim` 里的不算）；`.bib` 的大纲列出每个条目的键。默认用等宽字，「显示」可以切。不是 UTF-8 的（比如 GBK 的旧稿）和文本文件一样只能看，可以「切换编码」；要改就用「在外部编辑器中打开」。编译生成的 `.aux`、`.bbl`、`.toc`、`.synctex.gz`、PDF 等不列（`.log` 照文本文件列）。新建菜单「新建其他… ›」里的「LaTeX」建一个写好最简单骨架的 `未命名.tex`。「在外部编辑器中打开」：`.tex`、`.ltx`、`.bib` 和文本文件一样，没设置外部编辑器就用系统的默认程序（装了 TeX 的电脑上一般是它带的编辑器，比如 TeXworks；没有的话系统会问用什么打开）；`.sty`、`.cls`、`.dtx`、`.ins`、`.bst` 会被 TeX 当程序运行，和代码文件一样只交给 `external-editor.json` 里设置的编辑器，没设置时提示里写着这个文件该放在哪（完整路径）和一行示例。命令行里 `gallery read` 带行号打出原文，`gallery check` 说明 Gallery 不编译、不查它，`gallery open <文件.tex> --line N` 打开到第 N 行。

**复制引用给 Agent。** 在代码文件、文本文件、LaTeX 源文件、JSON 的文本、Markdown 的源码、CSV 的原文里选中几行，按 Ctrl+Alt+C（Mac 上 ⌘⌥C），或者右键点「复制引用给 Agent」，或者点顶栏「更多」里的「复制引用给 Agent」，剪贴板里就是一段带路径、行号和版本的引用（`src/app.ts:40-42 · 版本 3f2a9c1d`，下面是那几行代码；选中的几行贴着窗口底部时，会往上滚一点，免得被底部的提示挡住），直接贴给 Agent（路径是文件在文件夹里的路径；单独打开的文件，或者侧栏里另一个文件夹在同一路径上也有文件时，写完整路径，Agent 对得上是哪一个）；「写一句意见再复制…」可以在后面加一句话（Enter 复制，Shift+Enter 换行）。还没存进文件时，头一行写的是「编辑器草稿（还没保存）」，Agent 读到的文件可能还没有这几行。选得太长（超过 500 行或 5 万字）、或者选到只显示了前 1 万字的长行，会先问一句：整段复制，还是只复制位置。右键菜单里也有剪切、复制、粘贴、全选；按住 Shift 再右键还是浏览器自己的菜单。JSON 的树里，每一项的「⋯」菜单（或者右键）也有「复制引用给 Agent」：行号是这一项在文本里的起止行，头一行在行号后面带它的路径（`config.json:4-7 · $.servers[0]`）。超过 20 MB 的文件（只能看的那种）按整行引用，行号是文件自己的，Ctrl+Alt+C、右键和顶栏「更多」都能用；没有版本，超过 2,000 行只能复制位置；复制前文件被整个改写过，会提示「文件刚变了，重新选一次」。

**源码视图。** 想看文件在磁盘上的原样（front matter、换行、编码都不改）：点顶栏「更多」里的「切换为源码视图」，Markdown、Gallery 文档、普通网页、CSV、TSV、JSONL 都是这一项（CSV、JSONL 看到的是每一行原文；JSON 的源码视图就是它的文本）。进了源码视图，顶栏有一个「源码 ×」按钮，告诉你现在是源码视图，点它回到进来之前的那个视图（JSONL 的「记录」或「表格」照旧），也可以点「更多」里「在文件夹中显示」下面的「退出源码视图」；顶栏的标题两个视图里一样。它在同一个标签里打开，地址带 `?view=source`，刷新和后退都留在源码；切过去、切回来都停在同一段（CSV、JSONL 排过序、筛选过，选中一行再切换为源码视图，会跳到这条记录在文件里的那几行并选中，按记录认、不按排序后的行号）。只切视图不写文件、不留历史版本。源码视图的「更多」先列出「复制全部」（1 MB 以内）、复制路径和引用，再列出历史版本、在文件夹中显示、退出源码视图和保存副本。CSV、JSONL 的行「···」里有「复制原始记录」，复制的是这一行在文件里的原样。**能直接改的**：Markdown 的源码，和 2 MB 以内的 CSV、TSV、JSONL 的原文。Markdown 改的是文件本身，换行符、BOM 原样保留，历史版本里记成「在源码视图里改的」，回到文档视图每一块还是原来那一块；CSV、JSONL 照你打的分隔符、引号、行尾写，不重排，回到表格就是新的行，写坏的行照样写进去，表格顶上说「原文第 N 行解析失败」，点「在原文里看」跳到那一行；别的程序同时改了同一处，出冲突卡片，不丢字。Gallery 文档和普通网页的源码、超过 2 MB 的原文只能看。同一个文件的文档视图和源码视图不会同时写：换视图前先把正在保存的存完（顶栏的「源码 ×」这时变淡）；卡片上还有改动没定、有字还没写进文件，就不换，左下角说为什么；文档视图在别的窗口开着、文件太复杂读不动时，源码只读，「只读」的提示说为什么。

**大文件先看原文。** 超过 2 MB、不是 UTF-8、或者 Gallery 读它太慢、块太多的 Markdown，打开就是原文（只读，带行号，3 MB、25 MB 的都是即开），顶上一行说为什么；顶栏有查找、「只读」和「大纲」（按标题列出，点一下跳到那一行），「更多」里有复制全部（1 MB 以内）、保存一份副本…、在外部编辑器中打开，选中的字可以直接复制。浏览器里没写进文件的字，仍留在页面上的「保留」卡片里，文件能编辑了会自动放回去。

**批注。** Markdown 页和 Gallery 文档、普通网页一样能批注：选中几个字（可以跨段落），点格式条“更多”里的「批注」，或者按 Ctrl+Alt+M；没选字、光标在一个块里时，按 Ctrl+Alt+M 或点块右边的批注按钮，批的是整块；写下建议，按 Enter 或 Esc 写完（Shift+Enter 换行）。页边的卡片（页边没有地方时是小标记）、顶栏的批注列表（未处理、已完成两栏，流程和上面普通网页的批注一样）、定位、复制和删除、撤销，都和 Gallery 文档的批注一样。卡片右上角删除按钮的左边是「标为已完成」（一个勾）；标为已完成的批注，卡片收起来、不占页边的位置，下面的卡片往上补；它的字留一层更淡的黄色记号（整块的批注是块左边一条更淡的竖线），光标停在这几个字（整块的停在那一块）上，卡片就浮出来，盖在别的卡片上面、别的卡片不动（字是灰的，下面有「恢复为未处理」），移开又收起来；在列表「已完成」里点那一条，它到前面来，点别处收起。批注存在 Gallery 的数据文件夹里，**不写进 `.md`**：文件一个字节都不变，不会因为批注存一次文件、多一个历史版本，里面也没有批注的标记、注释或 id。

- **Agent 改了文件以后。** 批注跟着原来的字走：前面多了几行、一节被挪到别处、加粗换成斜体、给字加上链接，批注还在那几个字上。同一句话在文件里有好几处、分不清是哪一处的，列在「有几处分不清」下面；原来的字被改掉或删掉的，批注不会被删，也不会凭旧行号挪到别的句子上，列在「找不到原来的位置」下面，点「重新指定位置」再选一段字就挂回去。
- **行号。** 列表里每条批注的第二行小字写它在 `.md` 里的第几行：「第 12 行」，跨几行的是「第 12–14 行」；字没法精确到行的（公式、HTML 块这类），写它所在整块的行，「第 12–14 行（整块）」；文件在行号算出来之后又改过、行号可能不准的，加「行号可能过期」，光标停上去有说明；原文找不到的只写「上次在第 12 行」。行号是给 Agent 看的，批注从来不靠行号定位。
- **复制给 Agent、已完成。** 「复制批注」「复制这一条给 Agent」复制出一段 Markdown：每条带 `路径:行号`（和「复制引用给 Agent」同一种写法）、批注 id、批注的原文和你的建议；开头告诉 Agent 只改它给出的行、不要往文件里加批注标记、注释或 id；找不到、分不清、行号可能过期的各有一句，让 Agent 先核对原文或先问你，你自己在 Gallery 里直接改过的字也列在开头。复制出来的字跟 Gallery 设置里的语言走：设置成英文就是英文（Gallery 文档的批注也一样）。三种文档复制出来的开头都告诉 Agent 改完一条就运行 `gallery notes done <文件> <批注 id>`，每条都带它的批注 id。Agent 标完以后，那几条直接进「已完成」；还要再改的，点「恢复为未处理」（列表「已完成」一栏里光标移到那一条上，行尾「···」左边的图标就是它）。
- **在源码视图里。** 「更多 › 切换为源码视图」，文档视图里的批注在这里按行显示：行号旁一个小点，光标停上去看批注的第一行，点一下出卡片；选的字有下划线标记，整块的标出那几行的底色。顶栏的批注列表、定位（把那几行滚到正中并选中）、复制、标为已完成、删除、撤销都能用；已完成的批注在这里也不显示，只有从列表里点开时才出来。在源码里选中字，选区末尾出现批注按钮（也可以按 Ctrl+Alt+M，或右键「批注」）就能建一条，回到文档视图它就在那几个字上；front matter 和空行里没有可以批注的字，卡片会说。只有 Markdown 的源码视图有批注。
- **只能看原文的大文件。** 超过 2 MB、不是 UTF-8 或读起来太费时的 Markdown，已有的批注照样能看和处理：Gallery 按批注的原文在文件里一段一段找它的行号（不卡界面），找到的在行号旁画点、标出那几个字，找不到的照上次的行号，标「行号可能过期」（不是 UTF-8 的不找，都是上次的行号）；列表、定位、复制、标为已完成、删除都能用。**这里不能新建批注**：选中字旁边的「批注」按钮是灰的，光标停上去说原因（这个文件太大、不是 UTF-8 或读起来太费时，只能看已有的批注），右键菜单和 Ctrl+Alt+M 也一样；在页面上正写着批注时文件变成了只能看原文，写的字留在这个浏览器里，文件能编辑了再加上。超过 20 MB 的原文页上没有批注的标记，`gallery notes` 照常能读。

**显示的格式。** 「文件夹设置…」最下面一组，Markdown、网页、CSV、JSONL、Excel、文本、JSON、YAML、LaTeX 各是一个圆角的小块，名字旁边一个和待办一样的打勾方块，一行放几个，默认都勾着。取消勾选的格式不在侧栏、搜索文档和 @ 提及里出现，添加文件夹时的计数也不算它；文件还在原处，收藏、历史版本都留着，再勾上就回来；文件夹里的网页照样能读到它。Gallery 文档总是显示。

**新建。** 栏标题和文件夹那一行上的「＋」弹出一个菜单，选了才建，建在那个文件夹里：「新建 Gallery 文档」排第一，菜单一打开它就是选中的，直接按回车就建；然后是「新建 Markdown」、「新建其他… ›」（表格 CSV、JSONL、文本 TXT、JSON、YAML、LaTeX；图标是一页纸里三个点），一条分隔线下面是「新建文件夹」和「导入为 Gallery 文档…」。每次都要选一种，Gallery 不记着上次建的是什么；Esc 关掉菜单，什么也不建。侧栏顶部的「新建文档」和空白页上的「新建文档」弹同样的菜单，只有文档的几种（没有新建文件夹和导入为 Gallery 文档…），桌面版的 Ctrl/⌘+N 也一样：当前开着一个文件（侧栏里选中的那一行）时，建在它所在的文件夹里、紧排在它下面；没有开着的文件（或者开着的是自定义页、扩展的页面、侧栏里没有那一行的文件）时，建在「我的文档」的最后。栏标题和文件夹那一行上的「＋」建在那个文件夹的最后。新文件的位置记在侧栏的顺序里，起了标题、文件改了名也不跳走；这个文件夹里别的文件照旧按名字排（以后 Agent 或别的程序加进来的文件也按名字插进去），「全部文件」里新文件也在同一个位置。新文件那一行在侧栏里看不见时（列表很长，它在下面），侧栏会滚到它。建出来的文件叫 `未命名.html`、`未命名.md`、`未命名.csv`、`未命名.jsonl`、`未命名.txt`、`未命名.json`、`未命名.yaml`、`未命名.tex`（重名加 2、3），马上打开。Gallery 文档和 Markdown 光标在大标题上，第一次起好标题时文件按标题改名一次，以后再改标题不动文件名；表格、JSONL、文本、JSON、YAML、LaTeX 没有标题，建好以后侧栏里那一行直接进入改名，改完回车（Esc 就留着「未命名」）。新建的表格（CSV）和 JSONL 一打开都是三行四列的空表，和文档里新插入的多维表格一样是三条空行（行号 1 到 3）：四列叫「列 1」到「列 4」（系统是英文时写 Column 1 到 Column 4），CSV 是一行表头加三行空行，JSONL 是三条键都为空字的记录，打开就在「表格」视图里；点格子就能填，可以直接加行、加列；文本和 YAML 是空文件；JSON 里是一个空对象 `{}`，打开就是树，可以直接「加一个键」；LaTeX 里写好了最简单的骨架（`\documentclass{article}`、`\begin{document}`、`\end{document}`）。「···」菜单和右键里没有新建，只有对这一行本身的操作。不能新建 .log 文件；文件夹设置里隐藏了某种格式时，这种格式也建不了（它建出来也看不见）。

**图片。** 在页面里直接粘贴截图或拖进图片：文件夹设置里指定了附件位置，就放那里；是 Obsidian 库，就照 Obsidian 的附件设置，写成 `![[图.png]]`；都没有，就放在 `.md` 旁边的 `assets/`，写成 `![](assets/图.png)`。网上的图片照常显示，文件夹设置里可以关掉。Obsidian 库里的 `![[图.png]]` 和 Markdown 图片一样能改：点一下有「对齐方式」「展开」「更多」（替换、复制、恢复原始大小、下载）和四个角的拖柄，双击看大图。大小照 Obsidian 的写法读和写：`![[图.png|200]]` 是 200 像素宽（窗口窄时也是 200 像素，只在栏比它窄时缩到栏宽，和 Obsidian 一样），`![[图.png|200x100]]` 是 200×100 的框（和 Obsidian 一样把图拉满这个框），`![[图.png|说明|200]]` 的「说明」是替代文字；Markdown 图片在库里也一样，`![说明|200](图.png)`，`![200x100](图.png)`。拖角改大小，文件里只改那一处，写成 `![[图.png|360]]` 或 `![说明|360](图.png)`，看到多宽就写多少像素（改大小会去掉原来的高度，撤销能恢复，原来写得比拖动最小宽度还窄的 `|60` 也能撤销回去）；「恢复原始大小」去掉尺寸。Obsidian 没有对齐的写法，嵌入图片放到左边或右边时，记在文件末尾 Gallery 自己的那段注释里（和表格样式记在一起，Obsidian 里看不到），放回居中就删掉；Markdown 图片放到一边照旧写成 `<p align>` 的 HTML，宽度不到 71 像素或写了高度的 Markdown 图片没有「对齐方式」（拖角改过宽度以后就有）。在 Gallery 里改名或移动图片，文件末尾注释里记的左右跟着改。不在 Obsidian 库里的文件夹照旧，`![说明|200](图.png)` 的竖线和数字算替代文字。

**外部修改。** Agent、Obsidian、VS Code、git 改了文件，打开着的页面原地显示新内容，你正在打的字和撤销都还在；设置里的「显示变更」开着时，新增的标绿、删掉的标红，页面底部可以「确认」或「撤回这些外部修改」（你自己的修改会保留）。只改了页面上看不到的部分（front matter、行尾这些）时，底部会说「文件里还有页面上看不到的改动」，点「查看」是原文的逐行对比。你和外部同时改了同一处，左下角出冲突卡片让你选。

**历史版本。** 顶栏「···」里的「历史版本」：每次 Gallery 写入、每次外部修改都存一版（原文），能看、能恢复，恢复也是一次写入，可以再恢复回去。Gallery 文档、Markdown、CSV、JSONL、普通网页和文本文件（包括 JSON、YAML）都有，文件超过 2 MB 就不存（每一版都是整份原文；文本文件超过 2 MB 照样能改，只是不存版本）。

**文件操作。** 文件夹和文档那一行的「···」或右键菜单分四组：重命名、收藏、添加到合集；复制路径、在文件夹中显示、在右侧打开（桌面版还有在新窗口中打开）；选择多个、移动到…、转换为 ›；创建副本、移到回收站（红字）。演示视图、在外部编辑器中打开在顶栏的「···」里。各项：

- **新建文件夹**（文件夹那一行上「＋」菜单里的一项）：新建的文件夹叫「新建文件夹」，那一行上直接改名字；空着的文件夹也照样列出来。
- **复制路径**：这个文件或文件夹在电脑上的完整路径，可以直接告诉 Agent。
- **复制相对路径**：从这一栏的文件夹算起、用「/」分隔的路径（`笔记/周报.md`），文档里的链接和告诉 Agent 时都能用。
- **重命名**（或者点一下那一行再按 F2）：名字原地变成能改的，文档只选中扩展名前面的部分；真的改文件名，只改大小写也行（文档的名字不写扩展名时沿用原来的）。把扩展名改成「转换为」能转的格式（例如 `会议纪要.md` 改成 `会议纪要.txt`、Gallery 文档改成 `周报.md`），就是改名和转换一起做：和「转换为」一样，会丢东西时先弹窗（弹窗里写着从哪个名字改成哪个名字），别的文档有链接指向它时先问要不要一并更新链接（和下面普通改名问的一样），转好提示条上有「撤销」，一下撤回原来的文件、原来的名字和改过的链接；图标和页面样式跟到新文件上，原来的历史版本留在原文件上（提示条里说一句）；改成同一种格式的另一种写法（`.markdown`、`.htm`、`.yml`、`.log`）只是改名；改成 Gallery 当作别的文件打开、又转不过去的（例如 `.pdf`、表格的 `.tsv`），扩展名保持原来的，名字照改，提示条说一句为什么；Gallery 不认识的（例如 `Project.Alpha`）和代码文件的扩展名（例如 `学习 Vue.js`）算名字的一部分，后面接上原来的扩展名（`学习 Vue.js.md`），不提示。项目里别的文档有链接指向它（相对链接、Obsidian 的 `[[链接]]`、指向改名的文件夹里的文档或图片）时，会先问一句「有 N 篇文档引用了它，要一并更新链接吗？」：「一并更新」把那几处链接的字改掉（照原来的写法，锚点保留；这几篇的修改各自存一个历史版本），「只改名」不动它们；没人引用就直接改。在 Obsidian 库里，和 Obsidian 一样：属性（文件开头的 front matter）里的 `[[链接]]` 也算引用、一起改，只改链接里的名字，引号、换行和别的字一个不动（少数写法改了会让属性读成别的样子，比如带锚点 `&` 的值，就留着不改：问的时候会多说一句，改完的提示里点名是哪几篇，只有这种链接时不给「一并更新」，只问「仍然改名」）；Markdown 链接的字正好是旧文件名或旧路径时，字也跟着换成新的（`[A](A.md)` 变成 `[B](B.md)`，`[看这里](A.md)` 的字不动），`[[A|别名]]` 的别名不动。文档改名、文件夹改名以后，打开着的标签页、历史版本、待确认的外部修改和图标都跟着它。
- **在外部编辑器中打开**（在顶栏「···」里，Gallery 文档除外：它没必要在外部编辑器里打开）：用你指定的程序打开这个文件，没指定就用系统的默认程序（设置方法见下面的「外部编辑器」；系统的默认程序只用来打开 Gallery 列出的文本、网页、表格和 LaTeX 的文档、参考文献这几种文件，不会去运行脚本或程序）。Windows 上 `.html` 会让系统问你用什么程序打开，不会直接进浏览器；Linux 上 `.html` 不打开，提示没设置外部编辑器。没打开时提示条说原因，带「复制路径」。
- **转换为**（文档那一行的「···」和右键菜单，顶栏「···」里也有）：把文件原地转成同一组里的另一种格式。能转的有三组：Gallery 文档、Markdown、文本（`.txt`、`.log`）两两互转，CSV 和 JSONL 互转，JSON 和 YAML 互转，跨组没有（CSV 没有转成 Markdown，JSON 没有转成 Gallery 文档）。转出来的是同名、新扩展名的文件，放在原文件旁边（重名加数字），原文件进系统的回收站（能还原），侧栏里的位置、选中和收藏跟到新文件，新文件的历史版本从转换那一刻起。转之前 Gallery 先数一遍会丢什么：一样不丢就直接转，转完提示条上有「撤销」（转出来的文件没再改过才能撤销）；有东西会丢（例如 Gallery 文档转 Markdown 丢掉的自定义块和文字颜色，JSONL 转 CSV 时嵌套的对象，YAML 转 JSON 丢掉的注释和锚点）就先弹窗，列出丢什么、各几处，点「转换」才会继续。按 Esc 或点弹窗外面就能取消，原文件保持不变。Markdown 转成 Gallery 文档时，脚注、开头的属性、GitHub 的提示和 Obsidian 的标注（类型、标题、折叠）、混在普通项里的待办、表格的列对齐、h5 和 h6 都带过去，一般一样不丢、直接转；转回 Markdown 时再写成原来的写法。只能看的文件（不是 UTF-8 等）、超过 2 MB 的文件和单独打开的文件没有这一项；命令行没有对应的命令。
- **在文件夹中显示**：用系统的文件管理器打开它所在的文件夹，并选中它。
- **移到回收区。** 默认每项不超过 100 MB 的文件和文件夹会进入「设置 › 回收区」，可在这里恢复到原路径。「移到系统回收站」和「清空」会把选中的项目或全部项目送到系统回收站。可把保留上限改成 10 MB 或选择「不保留」。超出上限或选择不保留时，删除的项目直接进系统回收站，在 Gallery 的回收区里看不到。如果系统回收站无法接收，Gallery 会询问是否改用本地回收区。
- **拖动**：同一个文件夹里上下拖是排顺序（不动文件）；拖到另一个文件夹是真的把文件移过去，它自己的图片和链接跟着改，别的文档引用它时先问一句要不要一并更新，5 秒内可以撤销。拖着的时候影子下面不带字，落在哪看那条蓝色的插入线和变成淡蓝的那一行。选中了好几行时，按住其中一行拖，拖的是选中的全部（见下一条）。
- **从资源管理器、访达拖进来**：把电脑上的文件、文件夹直接拖进侧栏的文件树，就复制进去了（像 VS Code：原文件不动，也不转换格式，不问、不弹提示）。落在文件夹那一行上放进那个文件夹，落在文件那一行上放进它所在的文件夹，落在一栏的标题上或那一栏下面的空白处放进这一栏的最外层；要放进去的那个文件夹变成淡蓝。停在收着的文件夹上一会儿（不到一秒），它自己展开，可以接着往里面的子文件夹拖。拖进来的文件夹整个复制过去（里面的子文件夹、空文件夹、点开头的文件都照原样）。已经有同名的就在名字后面加「 2」「 3」，不会盖掉原来的。放完以后，放进来的那一项在侧栏里亮出来（滚到看得见、选中），不会打开；文件多、超过一秒还没放完时，底部安静地显示进度。放不进的（名字这台电脑不允许、被这个文件夹的 .gitignore 跳过、一次超过 2 万项或 5 GB）底部会说是哪些、为什么。收藏、合集这些地方不接，拖到编辑区还是原来的样子。
- **移动到…**：文档和文件夹那一行的菜单里（在「重命名」后面）、没登记的文件那一行的菜单里（在「在文件夹中显示」后面，下面还有「移到回收站」），弹出一张卡片，列出这一栏的文件夹和下面「其他文件夹」里别的栏，可以打字筛选，用 ↑ ↓ 和回车选；选了就把它移过去，和拖动一样会问链接、能撤销。不能去的地方灰着，光标停上去说为什么（不能移到它自己里面、已经在这里了）。
- **选择多个**：一次移动或删除好几项。
  - **进入**：右键菜单里的「选择多个」，或者 Shift+点击一行（从打开着的那一行连选到这一行），或者焦点在一行上时按 Ctrl/⌘+A（这一栏所有看得见的行）、Shift+↑ ↓。进入以后，每一行行首的图标变成选择框，选中的行淡蓝底，底部出现一条「已选 N 项」。只有本地文件夹这一栏的行能选（文档、文件夹，打开了「全部文件」时还有没登记的文件）；收藏、合集、单独打开的文件、扩展不能选，两栏也不能同时选，切换「文档 / 全部文件」或到另一栏选东西，选择就清掉了。
  - **选**：点一行，或者 Ctrl/⌘+点击，是选上或取消（不打开，也不开新标签）；Shift+点击从上一次点的那一行连选到这一行，只选屏幕上看得见的行（折叠着的文件夹里面的不收）；点展开箭头只是展开；中键照旧开新标签；双击不改名，也不开新标签。选中一个文件夹，它里面的行跟着它走（浅一点的蓝，不单独算），所以父文件夹和它的子项都选了，也只处理一次。文件在 Gallery 外面被删了，就从选择里拿掉，计数跟着变；新出现的文件不会自己选上；范围从来不会悄悄变大。Esc 或「完成」退出。
  - **选择条**：「已选 N 项」，右边是「移动到…」和「移到回收站」两个图标按钮，再右边是「完成」。选中的里面有不能操作的（版本库、依赖或构建输出的文件夹里的、链接、旧版 Gallery 文档），条上用灰字说「其中 N 项不能移动或删除」，光标停上去说是哪几项、为什么；选中的都不能操作时两个按钮灰着。在选中的行上右键（或点「···」）是整批的菜单：移动到… 和 移到回收站（右边灰字写项数）、复制路径（一项一行，可以直接交给 Agent）、全选、取消选择。
  - **整批移动**：「移动到…」（卡片同上）或者把选中的行拖到文件夹上。同一栏里移动，链接只问一次：「有 N 篇文档引用了它们，要一并更新链接吗？」，选「一并更新」时同一批里互相链接的文档只写一次、各只多一个历史版本，只有普通网页引用时 Gallery 不改网页，会说明那些引用会失效；重名的（和目标里原有的重名，或同一批里两项同名）、把文件夹移进它自己里面的，只有这一项被拒、说明理由，其余照移。做完底部提示「已把 3 项移至 归档/」，点「撤销」整批按相反顺序移回去，链接也改回去（移动以后你又改过的文档，保留现在的内容，只把链接改回去，提示里会说）。移到另一个文件夹的栏（「其他文件夹」下面）时，断链的链接整批只问一次，**不能撤销**，提示条上照实写明；没登记的文件只能在同一栏里移动，到别的栏的位置灰着。
  - **整批拖动**：按住一行选中的行拖，拖的是选中的全部，影子上写「3 项」，选中的几行一起淡下去。落在文件夹那一行上是移进去；落在别的文件夹的两行之间是移到那里，按原来的先后排在落下的位置；落回它们所在的那一层的两行之间只是调整顺序，不动文件；拖到另一栏的标题或文件夹上是跨栏移动。Esc 取消，选择留着；拖一行没选中的行，仍然只拖它自己。
  - **批量删除。** 在选择条或菜单里选删除，或聚焦在选中行时按 Delete（Mac 上 ⌘⌫）。选中多项或用键盘删除时会先询问确认。每项都按上面的大小限制决定送到哪里。操作结束后可在结果提示中撤销。
  - **进度、失败和重试**：一批超过 0.6 秒还没做完，选择条换成「正在移动 3/40…」和「停止」，点了「停止」，正在做的那一项（删除时是那一小批）做完，后面的不动，已经做完的照常报告、还能撤销。有做不成的（名字被占了、文件在这期间被别的程序改了或换了、不在了），一张卡片逐项写原因，可以「撤销已完成的」「重试失败的」（只把失败的再检查一遍）。Gallery 在每一项动手的时候都会再核对一次对象：你选了之后，文件被 Agent 换成了别的、选中的文件夹里多了或少了文件、文档在外面被改了名，那一项会跳过、写明理由（也可以重试），不会作用到别的东西上。
  - **限制**：一批最多 500 项，多了说一句、请分几次做；一次只能做一批；批量的撤销只在提示条或结果卡还在的时候点得到，服务也只在内存里记 10 分钟，Gallery 重启以后就没有了（文件和系统回收站里的东西都还在）；移到另一栏的批量没有撤销；收藏和合集里的「从收藏移除」「从合集移除」是另一回事，不碰磁盘，也不能批量。
  - **分屏**：左右两栏里开着的页面是这一批里的（或在选中的文件夹里的）时，删除和移到另一栏之前，两栏各自把没存的字先存好；这一批做完，标签和两栏的页面跟着文件到新的位置（在同一栏里移动文件 id 不变，两栏的页面本来就不用动）；没在这一批里的那一栏不受影响，页面不重新载入，打的字也不丢。

**文件夹的图标。** 点文件夹那一行行首的文件夹图标，可以换成表情或图标（和文档的图标一样的选择器，「移除」换回文件夹图标）。图标存在 Gallery 的数据目录里，不往文件夹里写东西；文件夹改名、拖到别处、移到回收区再恢复，在 Gallery 外面改了名字，图标都跟着它。

**栏的菜单。** 每一栏标题的「···」和右键菜单，从上到下是：重命名（只改侧栏里这一栏显示的名字，文件夹本身不改名；名字清空就回到文件夹的名字）；复制本地路径、在文件夹中显示；添加文件夹…、移除文件夹；全部折叠或全部展开（有子文件夹时）、显示全部文件和文件夹设置…（新建和导入在标题上的「＋」菜单里）。点「全部折叠」以后菜单不关，这一项原地变成「全部展开」，再点就把这一栏里的文件夹一层层全部展开。文件夹收起来时，那一行右边显示里面有几篇文档。其中：

- **文件夹设置…**：附件位置（粘贴的图片放哪里，写法和 Obsidian 一样：`/` 是根目录，`./` 是文档所在的文件夹；空着就按上面说的默认）、排除的路径（一行一个，写法和 .gitignore 一样）、按不按 .gitignore 跳过、显示不显示网上的图片、允许联网（关着是默认：文件夹里普通的 `.html` 页面可以运行自己的脚本，Gallery 尽量拦下它们的联网请求，但不保证完全隔离；开着：它们可以访问网上的 https 地址）。每项下面没有说明文字，光标在名字上停一会儿会出现提示。没有保存按钮，改了就生效：开关一拨就存，两个输入框在失去焦点或按回车时存（排除的路径是多行框，回车是换行）；存不进去时（比如附件位置不是文件夹里的路径）那一项下面用红字说原因。设置存在 Gallery 的数据目录里。
- **显示全部文件** 会列出磁盘上的其他文件和文件夹。通常在别处新建、改名或移走文件，侧栏会自动更新。灰色的目录（如 `node_modules`）不持续监听，收起后再展开就能看到变化。
- **移除文件夹**：只是这一栏不显示了，文件夹里的文件一个不动；Gallery 记下的历史版本、图标、回收区、文件夹设置都留着，再添加回来还在。提示条上可以撤销。

**外部编辑器。** 想固定用某个编辑器（VS Code、Cursor、Sublime Text……），在 Gallery 的数据目录里自己新建一个文件 `external-editor.json`（Windows 是 `%LOCALAPPDATA%\gallery\external-editor.json`，macOS 是 `~/Library/Application Support/gallery/external-editor.json`，Linux 是 `~/.local/state/gallery/external-editor.json`），内容这样写：

```json
{ "command": "C:\\Program Files\\Microsoft VS Code\\Code.exe", "args": ["--goto", "{file}:{line}"] }
```

`command` 是程序的完整路径，或在 PATH 里的程序名；`args` 里的 `{file}` 换成文件的完整路径，`{line}` 换成行号（现在总是 1）；`args` 里没写 `{file}` 时，文件放在最后一个参数。Windows 上要指向 `.exe`，不能是 `.cmd`、`.bat`（VS Code 请指向 `Code.exe`，不是 `code.cmd`）；也不能是 `cmd`、`powershell`、`bash` 这类命令解释器，文件名里的 `&` 之类会被当成命令。同样的道理，**不要用会把参数再交给 shell 解释的启动器**，比如 `wt`（Windows 终端）、`wsl`，`conhost`、`forfiles` 也一样，Gallery 会拒绝它们。

这个设置是单独的一个文件，不放进 `settings.json`：Gallery 只读它，从不写它，别的设置、迁移、导入、合并都碰不到它；`settings.json` 里就算有 `externalEditor` 也不起作用。设置窗口里也没有这一项：命令只从这个文件里读，页面和请求改不了；每次打开时现读，改了马上生效。文件在但写错了（不是 JSON、没有 `command`），点「在外部编辑器中打开」会提示原因，不会改用系统的默认程序。

**命令。** 让 Agent 处理文件夹里的 `.md` 时，它照旧用自己的文件工具改文件（只改要改的行），改完运行 `gallery check <文件>`；这些写在 Skill 里。和文件夹有关的命令：

| 命令 | 作用 |
| --- | --- |
| `gallery folder add <路径>`、`folder list [--json]`、`folder remove <路径或 id>` | 添加、列出、移除文件夹，和侧栏的「添加文件夹…」「移除文件夹」一样（移除不动任何文件）；`folder pending`、`accept`、`fresh` 处理 Gallery 认不准的文件，见上面的命令表 |
| `gallery read <文件.md>` | 读一篇，每行带行号；`--outline` 列出各个标题那一节的行，`--section`、`--block`、`--map` 只看一部分 |
| `gallery status` | 浏览器里选中的、光标所在的是哪几行（`wiki/a.md:12-15`）；代码和文本页说行和列（`src/a.ts:12:3 到 15:9`），并带文件的版本 |
| `gallery check <文件.md>...` | 检查：是不是 UTF-8、front matter 读不读得懂、链接和图片的文件在不在、中文标点旁边的 `**` 成不成粗体、行尾混不混；开头还会说出这个文件上找不到、分不清的批注（带上次的行号）和还有几条没处理 |
| `gallery history <文件.md>`、`--show <版本>`、`--changes <版本>`、`--restore <版本>` | 历史版本：列出、打出某一版的原文、看某一版改了什么、恢复到某一版（恢复前的样子先存一版） |
| `gallery read`、`check`、`history <文件.json>` | 文本文件（`.txt`、`.log`、`.json`、`.yaml`、`.yml`）：`read` 照原文打出来，`check` 查 JSON 和 YAML 的语法（错在哪一行哪一列），`history` 列出、打出、恢复历史版本（没有 `--changes`）；`open`、`set --icon`、`favorite` 这些也收它的路径，这种文件没有的（批注、导出、审阅）直说。LaTeX 源文件（`.tex`、`.bib` 等）也一样：`read` 带行号打出原文，`check` 说明 Gallery 不编译、不查它的写法 |
| `gallery notes <网页.html>`、`notes <文件.md>`、`notes done`、`notes remove` | 普通网页和 Markdown 上的批注：网页的每条带原文（选的是元素或区域时带种类和选择器）、前后文和它在文件里的行号；Markdown 的每条带原文和它在 `.md` 里的行号（整块的、行号可能过期的、原文找不到的、分不清的，各有说明，见上面命令表里 `gallery notes` 一行），批注从不写进 `.md`；处理完用 `notes done` 交给用户确认 |
| `gallery revert <文件.md>` | 和页面底部的「撤回这些外部修改」一样：撤回自你上次确认以来的外部修改，保留你自己的修改 |
| `gallery list --folder <路径或 id>` | 列出一个文件夹里的文档，最近改的在前 |
| `gallery read <文件.xlsx> [--sheet <表名>] [--rows 40-45] [--format text\|markdown\|json]`、`check <文件.xlsx>`、`open <文件.xlsx> --cell "销售!B12"`、`status` | Excel 工作簿（`.xlsx`、`.xlsm`，只读）：`read` 列出每张工作表和默认那张表的前 50 行，`check` 说打不打得开、哪些公式没有保存结果，`open --cell` 在浏览器里选中那一格，`status` 说你选了哪些格；别的命令（`history`、`revert`、`notes`、`export`、`set`、`favorite`、`duplicate`）对它一句话说不支持。细节见上面的“Excel 工作簿” |

环境变量 `GALLERY_FOLDERS=0` 以前可以把本地文件夹整个关掉；现在默认用统一文件夹，每个文件夹（包括「我的文档」）都是这样的文件夹，这个变量不再起作用。Windows 上 Gallery 开着时，它正在监视的那个文件夹本身不能被重命名或移走（里面的文件和子文件夹可以），要改文件夹的名字，先停掉 Gallery（`gallery stop`）。

## 二次开发

这一节是给改 Gallery 本身的人看的。修改 `src/` 或 `skills/gallery/sdk/` 前先读 [`docs/internals.md`](internals.md)：它说明每个系统在哪、系统之间怎么分开，并指向各系统的文档（渲染 `render.md`、编辑 `editor.md`、工作台 `workbench.md`、嵌入别的程序 `embed.md`、测试 `testing.md`）。改完运行 `npm run kit:check`，再把一份 Gallery 文档（比如你自己的）复制到临时目录，对副本运行 `node src/cli/bin.mjs export <副本.html>`。导出不改文档本身（它在内存里按预览的样子做出文件，写到数据文件夹的 `exports/` 或 `--out` 指定的地方），但试验还是用副本，别拿自己在用的那份。仓库里的 `reports/` 是 0.4 的旧工作区，没有迁移，留在 git 里：别对它点「开始迁移」，也别运行 `gallery migrate --run`（迁移是原地改的）；要试迁移，先把它复制到临时目录。

| 路径 | 内容 |
| --- | --- |
| `src/cli/bin.mjs` | `gallery` 命令的入口（`src/cli/gallery.mjs` 分发到各个命令） |
| `skills/gallery/` | Skill 的内容：Agent 入口 `SKILL.md`（不超过 15 KB：装没装好有问题时运行 `gallery doctor`，再是五步工作流程和交付约束），写法说明 `writing-html.md`（写文档前必读）、`charts-and-figures.md`（自己画的图表和图示）、做自定义块的说明 `building-blocks.md`、`block-script.md`（块的脚本和写回）、`pages-and-data.md`（自定义页上的卡片，以及读工作区数据、表格和联网的块）、`extensions.md`（扩展给侧栏加一栏）和示例文档 `example-report.html`（每种块各写一次），共享组件的 TypeScript 接口声明（入口 `skills/gallery/sdk/index.d.ts`），Codex 的显示信息（`skills/gallery/agents/openai.yaml`）；写作规则在写作偏好里（默认的是 `src/shared/writing-preferences.md`，随 npm 包发布） |
| `src/` | Gallery 本身的实现，一个系统一个目录：`render/`（共享样式与组件 `kit/`、新文档的起始页 `starter/`、检查与导出）、`editor/`（页面上的编辑器与保存）、`workbench/`（工作台）、`server/`（本地服务：开发时挂在 Vite 上，发布包里是自己的 node:http 服务）、`cli/`（`gallery` 命令和维护者脚本）、`shared/`（系统之间的约定） |
| `tests/` | 回归测试：`unit/`（`kit:check`）、`browser/`（真实浏览器）、`release/`（npm 包的冒烟测试，`test:release`）、`fixtures/`（组件目录） |
| `release/` | 构建产物（不进 git）：`npm/` 是发布用的 npm 包（`release:build`），`skill/gallery/` 和 `gallery-skill-<版本>.zip` 是 Skill（`skill:package`） |
| `docs/` | 维护者文档：总览 `internals.md`，渲染、编辑、工作台、测试各一篇；还有写法参考：组件卡片 `docs/components/`、类名速查 `quick-reference.md`、版面规则 `visual-design.md`、文档契约 `report-contract.md`；以及这份中文手册 `manual.zh-CN.md`。都不进 npm 包和 Skill |

组件目录（Component Catalog，`tests/fixtures/component-catalog/`）是测试用的样例，收录所有组件，不在你的任何文件夹里：单元测试靠它确认每个组件都有一例、都能运行，`kit-diff.mjs` 用它比较套件改动前后的样子。npm 包和 Skill 都不带这份文档，也不带任何文档。组件目录开头是概括块，下面分四页：正文（页面结构、标题段落与列表、行内颜色、公式、代码与 diff、提示框、高亮块、折叠块、详情卡片）、图像（用 `DocCharts.define` 自定义的图表、从表格画的图、交互的图表、示意图、卡片宽度与配色）、表格（自动列宽、固定首列的宽表、排序）、状态（阅读状态、筛选、从表格画的图与表格联动、选项卡）。

开发目录里用 `node src/cli/bin.mjs <命令>` 运行 `gallery`（或在开发目录里 `npm link` 一次，之后直接用 `gallery`）。命令里没有“工作区”：文档用文件路径指，Gallery 自己的东西放在三个地方：数据文件夹（`GALLERY_DATA_DIR`，Windows 默认 `%LOCALAPPDATA%gallery`）、`~/.gallery`（`GALLERY_ASSETS_DIR`：块、页面、扩展、写作偏好、表情）和「我的文档」（`GALLERY_DEFAULT_FOLDER`，旧名 `GALLERY_DEFAULT_WORKSPACE` 也认，默认 `~/Documents/Gallery`），不设就是你平时用的那一份。试改动可以用 `node src/cli/bin.mjs sandbox --name try --demo` 开一个临时的 Gallery（见上面的“临时测试环境”）：数据、`~/.gallery`、「我的文档」和缓存目录都是它自己的，放两篇示例文档，Ctrl+C 停止时一起清掉；也可以自己把这三个环境变量指到仓库外的文件夹。`npm run dev`（就是 `npm run dev:local`）在 8080 端口运行开发用的本地服务（Vite，工作台改了代码立即生效）：它和装好的 Gallery 的 `gallery serve` 是同一个服务（应用宿主加每个文件夹的运行时），显示登记在数据文件夹里的文件夹，「我的文档」在启动时按上面的环境变量准备好（没有就建好，首页和自带的块包也在启动时补上）。开发隔离请在第一次 `npm run dev` 之前同时设置这三个环境变量：都不设时它改的就是你平时的文档。装好的 Gallery 正在运行时它起不来（那个 Gallery 占着 8080 时停在“端口已被占用”，占着别的端口时打出 `Gallery already runs on port …`），但停下之前「我的文档」已经按这份代码准备过一遍（自带的块包和首页）。`gallery stop` 不停它，在运行它的窗口里停。开发目录里的 `gallery skill install` 先用 `skill:package` 的同一套规则把 Skill 做到临时目录里再写入。

改了编辑器、工作台、本地服务、自动保存或导出流程后，再运行 `npm run test:browser`：它用本机的 Chrome 或 Edge 在真实浏览器里跑一遍会丢修改、会改坏源文件的那些操作（耗时见 `docs/testing.md`），全程使用临时目录和单独的端口，不碰你的文档，也不影响正在运行的本地服务。中文输入法等仍需按 `docs/testing.md` 里的清单手测。

发布用的 npm 包 `@heycys/gallery` 由 `npm run release:build` 构建到 `release/npm/`（命令和本地服务用 esbuild 打包，工作台用 Vite 构建，kit 预先构建好，TypeScript、pdf.js、d3 的类型作为文件随包，Skill 也在里面，`gallery skill install` 写的就是它；运行时不需要 Vite、esbuild，也不安装任何依赖，不往包自己的目录里写东西）。`npm run test:release` 构建、`npm pack`、把 tarball 装进临时目录里的全局前缀，再用临时的数据文件夹和「我的文档」把各个命令（包括 `gallery skill install --dir`）和浏览器里的编辑跑一遍，最后打印包的大小和各命令的耗时（见 `docs/testing.md` 的 “Release smoke test”）。`npm run skill:package` 先跑 `kit:check`，再把 Skill 单独做成 `release/gallery-skill-<版本>.zip`（`SKILL.md` 里要求的 `@heycys/gallery` 版本范围由它按 `package.json` 的版本写入）。发布前这几步都要通过；本仓库不执行 `npm publish`。

桌面版在 `desktop/`，有自己的 `package.json`（Electron 和 electron-builder 不在根目录的依赖里）：`npm run desktop:install` 装它的依赖，先 `npm run release:build`，再 `npm run desktop:build` 在 `desktop/dist/` 里出本机的安装包（Windows 的 NSIS 安装程序；Mac 的 DMG 只能在 macOS 机器上出，发布用的三个平台都由 `.github/workflows/desktop.yml` 在 GitHub 的机器上从标签构建）。它的结构、测试和手测清单在 `docs/desktop.md`、`docs/testing.md` 的 “The desktop app”。

### 登录后自动启动

Windows 与 macOS 上正式安装的 Gallery（`npm i -g` 装的，或者桌面版安装包装的）在第一次启动服务时默认登记当前用户的登录启动项。以后登录系统时后台启动同一个服务，沿用已保存的端口，不打开终端、浏览器，也不开桌面版的窗口。可将 Gallery 地址加入书签。

桌面版和 npm 包都装了时，启动项也只有一个（Windows 注册表 Run 下的 `HeycysGallery`，macOS 的 `com.heycys.gallery`），「开机自启动」的开关记在数据文件夹的 `startup.json` 里，两边共用。桌面版的服务每次开始监听都把启动项改成指向桌面版自带的 Node 和命令；npm 包的服务看到启动项指向一个还在的桌面版，就不去改它。卸载桌面版时，启动项要是指向它，会被一并删掉，这之后开机不再自启，直到 npm 包的服务下一次启动：那时「开机自启动」还开着，它会把启动项登记成指向自己。桌面版不另用 Electron 自己的登录项。macOS 没有卸载程序：把应用拖进废纸篓，留下的启动项什么也运行不了，npm 包的服务下一次启动会接过去。

服务在运行中意外停止（程序出错、内存不够）时，会在几秒内自己在原来的端口上重新启动，已打开的页面自动重连，没保存的修改在这期间存在浏览器里，连上后保存。用 `npm i -g` 升级后，服务也会自己换成新版本。`gallery stop` 停下的服务不会自己重启。日志在用户数据目录的 `logs/server.log`。

设置中的「开机自启动」可以关闭；Agent 也可以使用 `gallery startup status`、`gallery startup disable`、`gallery startup enable`。关闭选择保存在用户数据目录，升级不会重新开启。`gallery stop` 仅停止本次服务；要阻止下次登录启动，请关闭自启动。

源码预览、临时 npx 缓存以及测试不登记启动项。需要长期自启动时请使用 `npm install -g @heycys/gallery` 或桌面版安装包。它是用户登录后的启动项，不是在登录前运行的系统服务。
