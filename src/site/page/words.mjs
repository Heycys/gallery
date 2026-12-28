// The words of the site's page, a set for each language, each written for itself. The faces are cut to the letters they use: a new letter wants
// `fonts/make.py` run again (./build.mjs says so).
//
//   first, acts  the four screens the page is scrolled through: the first one, for which the window plays the act "agent", and three more by the names of their acts
//             (../samples/everyday/<language>/agent.json has them). `line` says what is true of Gallery everywhere; `try` asks the visitor to do it himself, and
//             stands there only where the window is live or about to be; `short` is what the screen is called beside its dot
//   agent     what stands in the Agent's window: `ask` is typed in its box and sent by itself; `steps`: what it says it does at a moment of the act (one that begins with a
//             comma goes on in the same line), `end` the sentence at the end, whose second part says what can be done in a window that is live, and is
//             said once it is; `read` and `edit` go before a file's name when more is asked of it; `own`: its answer
//             to words of the visitor's, while there is something left to press, and when there is not
//   end       the closing: `line`, and under it `more`, a sentence with the words in it that lead to the skill's column
export const REPOSITORY = "https://github.com/Heycys/gallery";
/** The manual's page on the site, under the place of its language (./html.mjs puts that and the site's own path before it; ./manual.mjs makes it). */
export const MANUAL = "manual/";

export const LANGUAGES = {
  en: {
    html: "en", place: "", other: "中文", lost: ["This page isn’t here.", "Go to the Gallery site"],
    title: "Gallery: write documents with your agent",
    description: "Gallery is a document workspace that runs on your computer. Open a folder you already have, and read and edit its documents the way you would in Notion, in the same files your agent works on.",
    skip: "Skip the window", nav: "Site", links: [["Manual", MANUAL], ["Questions", "#questions"], ["GitHub", REPOSITORY]], get: "Download", screens: "Screens",
    window: { title: "Gallery, running in this page", alt: "Gallery’s window with the files of a folder in the sidebar and “Coding assistant: progress report” open: a light gray callout at the top, a diagram of how it works under it, and the document’s outline on the right.", tap: "Tap to use the real Gallery here.", opening: "Opening. This takes a few seconds.", failed: "It can’t open here. Install Gallery to use it." },
    first: { short: "With your agent", headline: "Write documents with your agent", line: "Gallery is a document workspace on your computer. You and your agent edit the same files, and what the agent changes is marked.", alt: "The progress report after an agent has changed it: the new words are green, the old ones red and struck through. A bar at the bottom says how much was changed, with Revert and Accept." },
    acts: {
      write: { short: "As in Notion", headline: "Write the way you do in Notion", line: "Everything is a block. Type / to insert a table, an equation or code. What you write is saved in local files.", try: "Go on, keep writing.", alt: "“Meeting notes” in Gallery: a new line with a slash on it, and under it the menu with a table, an equation and code to insert." },
      formats: { short: "Local files", headline: "Open any file you have", line: "Add a folder the way you do in VS Code. Code, JSONL, CSV and Markdown open ready to edit.", try: "Pick a status from the open list, or sort by another column.", alt: "“Canary data.csv” open as a table, sorted by one of its columns, with the list of statuses open on one of its cells." },
      more: { short: "And more", headline: "There is more to discover", line: "Tabs, split view, comments, version history, full-text search, boards and calendars, and export to PDF.", try: "Click the open comment box and write a line.", alt: "Two files of the folder side by side: “Beijing trip” on the left, with an empty comment box open beside one of its lines, and “Trip budget.xlsx” on the right." },
    },
    agent: {
      name: "Agent", note: "Example", close: "Close", hint: "Message the agent", send: "Send", suggested: "Suggestions", asked: "Asked:",
      ask: "The canary data is in. Update the report.",
      steps: { start: "Read Canary data.csv", lead: "Edit Progress report.html: opening", diagram: ", diagram" }, end: ["Done. My changes are marked in the document", ": accept or revert them."],
      read: "Read", edit: "Edit", own: ["This is only an example. Try one of the suggestions below.", "This is only an example. Once you have installed Gallery, you can use your own agent."],
    },
    end: { headline: "Start with the desktop app", line: "Free and open source. It runs on your computer and uploads nothing.", more: ["We suggest installing the Gallery skill for your agent too, so it knows how to use Gallery.", "Gallery skill"] },
    app: {
      title: "The desktop app",
      builds: { windows: ["Download for Windows", "x64"], silicon: ["Download for macOS", "Apple silicon"], intel: ["Mac with Intel", ""] },
      about: ["The Windows build is unsigned: expect a warning.", "The Mac builds are signed and notarized."],
    },
    command: { title: "The command line", code: ["npm i -g @heycys/gallery", "gallery open"], about: ["You need Node.js 22.13 or newer.", "It opens in Chrome, Edge, or Safari on macOS."] },
    skill: { title: "The skill for your agent", file: ["Download the skill", "zip"], code: ["gallery skill install"], about: ["Send your agent the zip and say “install this”.", "It can write, read comments and change settings."] },
    copy: "Copy", copied: "Copied",
    questions: { title: "Questions", all: [
      ["Where are my files?", "In the folder they were already in. Gallery doesn’t copy or upload them, and what you change on the page is saved into the file itself. Notes and version history are kept in Gallery’s own data folder, not in yours."],
      ["Do I need an agent?", "No. Without one, Gallery is an editor for the documents on your computer. With one, you both work on the same documents, and any agent that can read and write files on your computer will do. Download the skill above, send it to your agent, and ask it to install it."],
      ["What does it cost?", "Nothing. Gallery is open source under the MIT License, and you don’t need an account. It never calls a language model itself. Only your own agent does, on whatever plan you have with it."],
      ["Does it work offline?", "Yes. Gallery runs only on your computer, and reading and editing need no connection. It checks for a new version about once a day, and pictures, bookmarks and embeds from the web need a connection to show. Whether your agent needs one depends on the model it uses."],
      ["Which files does it open?", "Gallery documents and Markdown are edited in blocks, and you can accept or revert what your agent changed in them. CSV, JSONL and Excel files are edited as tables; text, code and LaTeX as text. In other web pages you can change words, pictures and links. PDF files open to read. Obsidian vaults open too, without their plugins."],
      ["How is it different from an online document?", "An online document lives with its provider, where an agent on your computer can’t use the file tools it knows. Gallery opens ordinary files, so your agent, Git and your other editors can all work with them. In return there is no cloud sync and no editing with other people: it is made for you and your own agent."],
    ] },
    foot: { line: "Open source under the MIT License. No account, no cloud.", links: [["GitHub", REPOSITORY], ["Manual", MANUAL], ["Changelog", `${REPOSITORY}/releases`], ["Report a problem", `${REPOSITORY}/issues`]], notices: "Third-party notices" },
    social: "The headline “Write documents with your agent” over Gallery’s window, which shows a progress report with an agent’s changes marked in it, and in front of it the agent’s own small window.",
  },
  zh: {
    html: "zh-CN", place: "zh/", other: "English", lost: ["这个页面不存在。", "去 Gallery 官网"],
    title: "Gallery：和 Agent 一起写文档",
    description: "Gallery 是一个在本地运行的文档工作台：打开你已有的文件夹，就能像用 Notion 一样阅读和编辑里面的文档，你和 Agent 改的是同一份文件。",
    skip: "跳过窗口", nav: "网站", links: [["使用手册", MANUAL], ["常见问题", "#questions"], ["GitHub", REPOSITORY]], get: "下载", screens: "四个画面",
    window: { title: "在这个网页里运行的 Gallery", alt: "Gallery 的窗口，侧栏里是一个文件夹里的文件，打开着「代码助手工作汇报」：最上面是一块浅灰的高亮块，下面是一张架构图，右边是这篇文档的目录。", tap: "点一下，就能在这里用真的 Gallery。", opening: "正在打开，要等几秒。", failed: "这里打不开，装好以后就能用。" },
    first: { short: "和 Agent 一起写", headline: "和 Agent 一起写文档", line: "Gallery 是一个在本地运行的文档工作台，你和 Agent 改的是同一份文件。Agent 改过的地方会标出来。", alt: "Agent 改过的工作汇报：新加的字是绿色，删掉的字是红色。窗口底部写着改了多少，旁边是「撤回」和「确认」。" },
    acts: {
      write: { short: "像 Notion 一样写", headline: "像用 Notion 一样写文档", line: "以块为中心，输入 / 插入表格、公式和代码等。写的内容都保存在本地文件里。", try: "你可以接着往下写。", alt: "Gallery 里打开着「会议记录」：新的一行刚输入了「/」，下面是菜单，可以插入表格、公式和代码。" },
      formats: { short: "打开本地文件", headline: "支持打开任意的本地文件", line: "像 VS Code 一样添加本地文件夹，代码、JSONL、CSV 和 Markdown 打开就能直接修改。", try: "在列表里选一个状态，或者换一列排序。", alt: "「灰度数据.csv」当作表格打开，按其中一列排好了序，有一格的状态列表正开着。" },
      more: { short: "更多功能", headline: "更多功能等你发现", line: "支持多标签、分屏、批注、历史版本、全文搜索和多维表格，还可以导出 PDF。", try: "点一下打开的批注框，写一句试试。", alt: "同一个文件夹里的两个文件并排打开：左边是「北京旅行」，有一行旁边开着一个空的批注框，右边是「旅行预算.xlsx」。" },
    },
    agent: {
      name: "Agent", note: "示例", close: "关闭", hint: "给 Agent 发消息", send: "发送", suggested: "可以接着问", asked: "请求：",
      ask: "灰度数据出来了，更新一下工作汇报。",
      steps: { start: "读 灰度数据.csv", lead: "改 工作汇报.html：开头", diagram: "、架构图" }, end: ["改好了，改动都标在文档里", "，可以确认或者撤回。"],
      read: "读", edit: "改", own: ["这只是一个示例，可以点下面的建议试试。", "这只是一个示例，装好 Gallery 以后就可以用你自己的 Agent。"],
    },
    end: { headline: "从下载桌面版开始", line: "完全免费、开源，在本地运行，不上传任何数据。", more: ["建议为你的 Agent 安装 Gallery Skill，让它能流畅地操作 Gallery。", "Gallery Skill"] },
    app: {
      title: "桌面版",
      builds: { windows: ["下载 Windows 版", "x64"], silicon: ["下载 macOS 版", "Apple 芯片"], intel: ["Intel 芯片的 Mac", ""] },
      about: ["Windows 版还没有签名，安装时系统会提醒你。", "Mac 版已签名，并通过 Apple 公证。"],
    },
    command: { title: "命令行", code: ["npm i -g @heycys/gallery", "gallery open"], about: ["需要 Node.js 22.13 或更高版本。", "在 Chrome、Edge 或 macOS 的 Safari 里打开。"] },
    skill: { title: "给 Agent 的 Skill", file: ["下载 Skill", "zip"], code: ["gallery skill install"], about: ["把压缩包发给本地的 Agent，告诉它「帮我安装」。", "它可以写 Gallery 文档、读批注、改各种设置。"] },
    copy: "复制", copied: "已复制",
    questions: { title: "常见问题", all: [
      ["文件放在哪里？", "就在你原来的文件夹里。Gallery 不会复制或上传它们，你在页面上改了什么，就直接保存到那个文件里。批注和历史版本放在 Gallery 自己的数据目录里，不会混进你的文件夹。"],
      ["一定要有 Agent 才能用吗？", "不一定。没有 Agent 的时候，它就是一个本地的文档编辑器。如果你有 Agent，只要它能读写你电脑上的文件，就可以和你写同一份文档。配套的 Skill 在上面可以下载，把压缩包发给你的 Agent，让它帮你安装就可以。"],
      ["要花钱吗，是开源的吗？", "不花钱。Gallery 按 MIT 许可开源，代码在 GitHub 上，也不需要注册账号。它自己不调用大模型，调用大模型的只有你自己的 Agent，那部分费用和 Gallery 没有关系。"],
      ["没有网络的时候能用吗？", "可以。Gallery 只在你的电脑上运行，看文档和改文档都不需要联网。它大约每天检查一次新版本，文档里的网络图片、网页书签和嵌入也要联网才能显示。你的 Agent 要不要联网，看它用的是什么模型。"],
      ["能打开哪些文件？", "Gallery 文档和 Markdown 可以按块编辑，Agent 在里面的修改可以确认或撤回。CSV、JSONL 和 Excel 当作表格编辑，文本、代码和 LaTeX 当作文本编辑，别的网页可以改文字、图片和链接。PDF 可以直接看，不能改。Obsidian 库也能直接打开，只是不会运行插件。"],
      ["和在线文档有什么不同？", "在线文档放在服务商那里，你电脑上的 Agent 没法用它熟悉的文件工具直接读写。Gallery 打开的是普通的本地文件，Agent、Git 和别的编辑器都可以直接用。相应地，它没有云同步，也没有多人协作，更适合你和自己的 Agent 一起写。"],
    ] },
    foot: { line: "按 MIT 许可开源。没有账号，没有云端。", links: [["GitHub", REPOSITORY], ["使用手册", MANUAL], ["更新记录", `${REPOSITORY}/releases`], ["提问题", `${REPOSITORY}/issues`]], notices: "第三方许可" },
    social: "标题「和 Agent 一起写文档」，下面是 Gallery 的窗口，打开着一份工作汇报，Agent 改过的地方标着颜色，窗口前面是 Agent 自己的小窗口。",
  },
};
/** The acts after the first screen by name, in the order the page is scrolled through them. */
export const ACTS = Object.keys(LANGUAGES.en.acts);
/** The desktop builds of a version: system -> file. */
export const BUILDS = { windows: (version) => `Gallery-Setup-${version}-x64.exe`, silicon: (version) => `Gallery-${version}-arm64.dmg`, intel: (version) => `Gallery-${version}-x64.dmg` };
/** The skill's archive, at the same place. */
export const SKILL = (version) => `gallery-skill-${version}.zip`;

const all = (value) => (typeof value === "string" ? [value] : Object.values(value ?? {}).flatMap(all));
/** What the Agent's window shows of the site's sample (`agent`: the act of that name in ../samples/everyday/<language>/agent.json): what the Agent can be asked, what it says
 * then, and what where that is in the document already, or the document gone. */
export const says = ({ asks = [], already, gone } = {}) => [asks.map((each) => [each.words, each.says]), already, gone];
/** Every letter the page can show in a language; `scene`: what stands over and in front of the window, which the first picture and the first scroll need; `said`: `says(agent)`. */
export const letters = (language, { scene = false, said = [] } = {}) => {
  const { links, get, other, first, acts, agent, end, app, command, skill, copy, copied, questions, foot, skip, window } = LANGUAGES[language];
  const seen = [links.map(([words]) => words), get, other, [first, ...Object.values(acts)].map((act) => [act.short, act.headline, act.line, act.try ?? ""]), agent, said, window.tap, window.opening, window.failed, skip];
  return [...new Set(all(scene ? seen : [seen, end, app, command, skill, copy, copied, questions, foot.line, foot.links.map(([words]) => words), foot.notices]).join(""))].sort().join("");
};
