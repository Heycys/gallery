// 界面操作 → 命令 (since 2026-11-11): each item of the workbench's menus, and of an Excel workbook's page, with
// the gallery command that does the same, through the same server function, or why no command is needed.
// tests/unit/ui-commands.mjs reads the menus and settings controls in MENU_FILES and fails on an
// item this table does not name, on an item it names that no menu holds any more, and on a command whose
// usage (./usage.mjs) does not hold what `holds` says. A menu item added later comes with its command,
// or its line here saying why none, in the same change. Only the CLI's tests read this: no command does.

/** The files whose menus the table covers: the workbench's, and an Excel workbook's page's (dialogs' buttons, which confirm these, are not menus). */
export const MENU_FILES = [
  "src/workbench/app/features/sidebar/reportMenus.tsx",
  "src/workbench/app/features/sidebar/SidebarTree.tsx",
  "src/workbench/app/features/sidebar/SidebarExtension.tsx",
  "src/workbench/app/features/sidebar/SidebarFolder.tsx",
  "src/workbench/app/features/sidebar/SidebarAllFiles.tsx",
  "src/workbench/app/features/sidebar/batchMenus.tsx",
  "src/workbench/app/features/sidebar/openMenus.ts",
  "src/workbench/app/features/sidebar/newMenu.tsx",
  "src/workbench/app/features/sidebar/blankMenu.tsx",
  "src/workbench/app/features/sidebar/SidebarLoose.tsx",
  "src/workbench/app/features/sidebar/FolderForm.tsx",
  "src/workbench/app/features/topbar/Topbar.tsx",
  "src/workbench/app/features/topbar/pathEntries.ts",
  "src/workbench/app/features/topbar/sideFaces.ts",
  "src/workbench/app/features/topbar/LookMenu.tsx",
  "src/workbench/app/features/topbar/JsonLevels.tsx",
  "src/workbench/app/features/annotate/AnnotateButton.tsx",
  "src/workbench/app/features/present/Presentation.tsx",
  "src/workbench/app/features/preferences/WritingPreferences.tsx",
  "src/workbench/app/features/preferences/Settings.tsx",
  "src/workbench/app/features/preferences/SettingsPages.tsx",
  "src/workbench/app/features/preferences/Updates.tsx",
  "src/workbench/app/state/theme.ts",
  "src/editor/page/sheet-view/looks.mjs",
  "src/editor/page/sheet-view/swatches.mjs",
  "src/editor/page/sheet-view/menu.mjs",
  "src/editor/page/sheet-view/tabs.mjs",
];

// Why an item needs no command, in a few words each.
const HANDOVER = "这是用户把东西交给 Agent 的方式：Agent 直接读文件";
const GROUP = "菜单里的分组标题，不是操作";
const VIEW = "只是界面上怎么显示，不改任何文件";
const LIVE = "演示时用户手上的工具";

/**
 * The table: `labels`, the menu items' words (as `t()` takes them); then `command` (its usage holds each
 * of `holds`, words of its synopsis or options), with `also` the other commands that do it for another kind
 * of entry (a page's), or `none` (why no command).
 */
export const UI_COMMANDS = [
  // A document or a page of the sidebar (reportMenus.tsx), and the topbar's 更多操作. (5a-G: gallery trash, link, column and
  // workspaces are gone, and so are the menus of web links, drafts and the old columns: a file deleted goes to the system's recycle
  // bin. gallery move is 0.5.5's, a file's or a folder's within its column.)
  { labels: ["回收区"], none: "用户可在设置中恢复 Gallery 保留的项目，或将它们移到系统回收站" },
  { labels: ["单项保留上限"], command: "settings", holds: ["trash-limit"] },
  { labels: ["创建副本"], command: "duplicate", holds: ["gallery duplicate"] },
  { labels: ["另存一份改之前的…"], none: "工作簿每天第一次改之前 Gallery 留的那一份，用户挑一个地方另存；gallery cells 写完会说这一份在哪，Agent 直接复制它" },
  // An Excel workbook's page (src/editor/page/sheet-view/): its cells' menu, their looks (the rows of 字色 and 底色 too), its sheets' tabs. A
  // column's width is dragged there, no menu's item: gallery cells --width.
  { labels: ["清除内容"], command: "cells", holds: ["nothing after = empties the cell"] },
  { labels: ["加粗", "斜体", "对齐", "数字格式", "字色", "底色"], command: "cells", holds: ["--look", "bold italic", "left center right", "a number format", "color:<c>", "fill:<c>"], also: [{ command: "read", holds: ["--looks"] }] },
  { labels: ["增加小数位", "减少小数位"], command: "cells", holds: ["format:0.0%"] },
  { labels: ["新建工作表"], command: "cells", holds: ["--add-sheet"] },
  { labels: ["复制", "剪切", "粘贴"], none: "用户的剪贴板；Agent 用 gallery read 读格子，用 gallery cells 写" },
  { labels: ["历史版本"], command: "history", holds: ["gallery history", "--restore", "--changes"] },
  { labels: ["重命名"], command: "move", holds: ["gallery move", "new path"], also: [{ command: "set", holds: ["--title"] }, { command: "page", holds: ["gallery page set"] }, { command: "cells", holds: ["--rename"] }] },
  // 更换图标: no document row's menu holds it (2026-12-05: a row's icon is itself the button that opens the picker); a custom page's tab
  // in the sidebar's head has it in its menu (2026-12-13: the tab's icon is no button, as a 选项卡 block's tab has 编辑图标). The commands
  // that do it are gallery set --icon and gallery page set --icon. A local folder's folder
  // icon (its row's icon, 2026-12-06) has no command: the reader's choice, kept in Gallery's data folder.
  { labels: ["更换图标"], command: "page", holds: ["gallery page set", "--icon"], also: [{ command: "set", holds: ["--icon"] }] },
  { labels: ["取消收藏"], command: "favorite", holds: ["gallery favorite", "--off"] },
  // gallery export's --allow-images and --embeds-as-links are the command's alone, for a program that publishes the
  // offline file on another platform (skills/gallery/references/extensions.md): the dialog has neither, and its route widens nothing.
  // So is --original-images (the offline file's pictures as they are): the dialog's are always the copies the export
  // makes as light as the page needs (src/shared/export-pictures.mjs).
  // Its 包含子页面 (a page with subpages): --subpages.
  { labels: ["导出"], command: "export", holds: ["--format", "pdf", "markdown", "--subpages"] },
  // 导入为 Gallery 文档…（侧栏空白处的右键、各处 ＋ 的最后一项；2026-12-17 以前是设置里的「导入」和 ＋ 里的「导入」）
  { labels: ["导入为 Gallery 文档…"], command: "import", holds: ["gallery import"] },
  { labels: ["演示视图"], command: "open", holds: ["--present"] },
  // 隔离预览 (stage 1e): the document's own scripts seen running, read-only in a sandbox; an Agent sees the same in the offline file gallery export writes.
  { labels: ["隔离预览"], none: "只读地看文档自己的脚本运行的样子，不改任何文件，只在文档里有 Gallery 不运行的脚本、行内事件或 javascript: 链接时才出现；Agent 用 gallery export 的离线文件看同样的东西" },
  // 源码视图 (A5, docs/workbench.md "Source view"): the file shown as it is, nothing written by switching; an Agent reads the file itself.
  // Every format goes there by 更多 › 切换为源码视图 and back by 退出源码视图 or the top bar's 源码 × (the user, 2026-12-16).
  { labels: ["切换为源码视图", "退出源码视图"], none: VIEW },
  { labels: ["复制内容", "保存一份副本…"], none: "把文件原样拿到别处：Agent 用自己的文件工具直接读这个文件" },
  // 在新标签页打开 (the browser's) and 在新标签页中打开 (the desktop app's) left the sidebar rows' menus and the 首页 tab's (the user's 2026-12-16 and 2026-12-17, the browser's too); the top bar's ··· keeps them.
  { labels: ["在新标签页打开", "在新标签页中打开", "在新窗口中打开"], command: "open", holds: ["gallery open"] },
  // 分屏 (SV5, docs/workbench.md "Split view, the entries"): how a desktop window lays its two panes is the window's own, kept with its tabs; an Agent opens documents with gallery open.
  { labels: ["在右侧打开", "在左侧打开"], none: "两栏并排是桌面版窗口自己的布局（跟着窗口的标签一起存），Agent 不碰窗口，用 gallery open 打开文档" },
  { labels: ["在右侧打开源码", "在左侧打开源码", "在右侧打开文档视图", "在左侧打开文档视图", "在右侧打开表格", "在左侧打开表格"], none: "同一个文件的两种视图并排也是桌面版窗口自己的布局，只是怎么显示，不改文件；Agent 用 gallery read 读文件" },
  // 复制页面内容 is the page's Markdown as the export writes it: gallery read --format markdown prints the same (the page
  // blocks by the titles they show, the links as the file has them, not the server's addresses); an Agent reads the
  // default view instead, every block of the page with its line and id.
  { labels: ["复制页面内容"], command: "read", holds: ["gallery read", "--format", "markdown"] },
  // 复制为富文本 (the top bar's 更多, a block's menu, the format bar's 更多): the page, its blocks or its text as other programs paste them, formats
  // and pictures in it, onto the system clipboard for the user to paste into another program; an Agent has no clipboard, and the file it wants is gallery export's.
  { labels: ["复制为富文本"], none: "放进系统剪贴板给用户粘贴到飞书、微信、Word、邮件这类别的程序；Agent 用不上剪贴板，要文件用 gallery export" },
  { labels: ["复制底稿路径", "复制本地路径", "复制相对路径"], none: HANDOVER },
  // 复制引用给 Agent: the selected lines of a text file with their path, numbers and version, for the user to paste to an Agent as the page's own menu and key do
  // (the page command copy-ref): the Agent reads the file itself (gallery read --lines…), what the user hands over is the place
  { labels: ["复制引用给 Agent"], none: HANDOVER },
  { labels: ["在文件夹中显示", "打开本地文件夹"], none: "打开用户电脑上的文件管理器，给用户自己看的" },
  { labels: ["在外部编辑器中打开"], none: "打开用户电脑上的编辑器，给用户自己用的；Agent 直接用自己的文件工具改文件" },
  // A plain page's 「···」 (hi-title): its <title> changed by the reader, the page's scripts run again.
  { labels: ["修改网页标题"], none: "改普通网页文件里的 <title>，给用户自己在顶栏改的；Agent 直接用自己的文件工具改那个文件" },
  { labels: ["重新载入网页"], none: "让预览里的网页重新跑一遍脚本，只是怎么显示，不改文件；Agent 不用" },
  // An extension's entry with an address (reportMenus.tsx extensionMenuEntries): its address is the extension's, in its manifest.
  { labels: ["在浏览器中打开"], none: "打开用户电脑上的浏览器，给用户自己看的" },
  { labels: ["复制网址"], none: "扩展条目的网址写在扩展自己的清单里，Agent 直接读那个文件" },
  { labels: ["新建页面"], command: "page", holds: ["gallery page new"] },
  { labels: ["添加自定义块"], command: "page", holds: ["gallery page add"] },
  { labels: ["恢复默认卡片"], command: "page", holds: ["gallery page reset-cards"] },
  { labels: ["删除页面", "删除分栏"], none: "拓展的栏和条目由它的 sidebar.json 定义：Agent 照 references/extensions.md 改那个文件" },
  { labels: ["写作偏好"], command: "preferences", holds: ["gallery preferences list", "gallery preferences on", "gallery preferences order"] },
  { labels: ["组件列表"], command: "block", holds: ["gallery block pack on", "gallery block menu on", "gallery block net on"] },
  // 扩展列表 holds each extension's switch and, on its detail, the switches of its own settings (extension.json's settings).
  { labels: ["扩展列表"], command: "extension", holds: ["gallery extension list", "gallery extension enable", "gallery extension settings <id> [<key>=<value>...]"] },
  { labels: ["开机自启动"], command: "startup", holds: ["enable", "disable"], also: [{ command: "settings", holds: ["startup"] }] },
  { labels: ["安装 Skill"], command: "skill", holds: ["--agent claude|codex", "--dir <path>"] },
  { labels: ["检查更新"], command: "update", holds: ["gallery update", "--check"] },
  // 设置 › 文件关联（文件关联计划 FA5、0.5.2 的 4.2，只在桌面版的窗口里）：只读的表（每种格式现在的默认应用、Gallery 能不能打开）、改法的说明、重新检测和直达系统设置的按钮；默认程序是用户在系统里自己选的，Gallery 不改。
  { labels: ["文件关联"], none: "桌面版自己的事：页面列出每种格式现在用哪个应用打开、Gallery 有没有登记在系统「打开方式」的候选里，说明在系统里怎么改，按钮打开系统的默认应用设置，由用户自己选默认程序（Gallery 从不改）；Agent 要打开文件用 gallery open <文件>，和默认程序无关" },
  // What the browser or the desktop app's window keeps for itself: gallery settings asks the windows open to set it (shared/window-settings.mjs).
  { labels: ["显示编辑框", "减少通知", "显示变更", "界面语言", "浅色", "深色"], command: "settings", holds: ["edit-frame", "quiet-notices", "show-changes", "language zh|en", "theme system|light|dark"] },
  { labels: ["自定义页", "扩展"], none: GROUP },
  { labels: ["外观", "常规", "阅读与预览", "编辑与变更", "关于 Gallery"], none: VIEW },
  { labels: ["主题", "列表密度", "侧栏宽度", "减少动态效果", "收起目录", "目录宽度", "图片背景", "标出新增内容", "标出删除内容", "历史版本对比"], command: "settings", holds: ["density compact|regular|roomy", "sidebar-width", "motion", "outline-collapsed", "outline-width", "backdrop", "show-added", "show-removed", "history-changes"] },
  // The sidebar's columns (SidebarTree.tsx, SidebarExtension.tsx): each a folder.
  // 添加文件夹… (docs/folders.md "The commands", "One entry"): the same registry; gallery folder remove is a folder's column's 移除文件夹
  // (从侧边栏移除 on a file opened by itself).
  { labels: ["添加文件夹…"], command: "folder", holds: ["gallery folder add", "gallery folder list", "gallery folder remove"] },
  { labels: ["从侧边栏移除", "移除文件夹"], command: "folder", holds: ["gallery folder remove"] },
  // A local folder's rows and column (SidebarFolder.tsx, SidebarTree.tsx; docs/folders.md "Files and folders", stage P4b).
  // MF-17（docs/folders.md "New documents" "Which kind"）：新建其他… ›（2026-12-17 以前叫其他格式）的几项（表格（CSV）、JSONL、文本（TXT）、JSON、YAML）和 新建 Markdown、新建文件夹 一样，
  // 建的是用户自己的文件（.csv、.jsonl、.txt、.json、.yaml、.md，文件夹）。JSONL、JSON、YAML 没有 t()：中英文一样，不算一项界面文字。
  { labels: ["新建 Markdown", "新建文件夹", "新建其他…", "表格（CSV）", "文本（TXT）"], none: "本地文件夹里的文件是用户自己的：Agent 用自己的文件工具在那个文件夹里新建 .md、.csv、.jsonl、.txt、.json、.yaml 或文件夹，Gallery 会看到" },
  { labels: ["复制路径"], none: HANDOVER },
  { labels: ["移到回收站", "移到回收区"], none: "用户在侧栏删除本地文件或自定义页，去向由回收区设置决定。没有命令删页。Agent 只在用户要求时用自己的文件工具删除本地文件" },
  // 侧栏的多选（usePick.tsx、SidebarFolder.tsx pickEntries；docs/workbench.md "Choosing several"）。
  { labels: ["选择多个", "选择", "全选"], none: "界面里的选择：用户在侧栏里选几项，再一起移动或删除；Agent 直接用路径" },
  // 选中的行上的整批菜单和单项的「移动到…」（batchMenus.tsx；docs/workbench.md "Moving several"）。
  { labels: ["取消选择"], none: "界面里的选择：退出多选，选中的一起清掉" },
  { labels: ["移动到…", "移动到文件夹"], command: "move", holds: ["gallery move <file|folder> <folder/"] },
  // 2b (docs/folders.md "New documents", "Gallery HTML", "Files opened by themselves"): a Gallery document that is one .html.
  { labels: ["新建 Gallery 文档"], command: "new", holds: ["gallery new <file.html>"] },
  // 新建其他… › 里的 Excel 工作簿：字节，Agent 的文件工具写不出来（docs/folders.md "Editing a workbook" "A new workbook"）
  { labels: ["Excel 工作簿"], command: "new", holds: ["gallery new <file.xlsx>"] },
  { labels: ["添加所在的文件夹"], command: "folder", holds: ["gallery folder add"], also: [{ command: "open", holds: ["--add-folder"] }] },
  { labels: ["复制给 Agent 的话"], none: HANDOVER },
  // 文件夹设置…: its formats, web pictures, .gitignore, subpages and paths left out (0.5.5). 允许联网 in the same card is the user's own to decide: the command shows it and refuses to set it.
  { labels: ["文件夹设置…"], command: "folder", holds: ["gallery folder settings", "formats", "web-pictures", "exclude", "never set"] },
  { labels: ["全部折叠", "全部展开"], none: VIEW },
  // JSON 树的「展开层级 ›」（JsonLevels.tsx，0.5.2）：展开到第几层、全部展开或折叠、应用到全部，本机的阅读状态，不写 JSON 文件
  // 命令改的是「应用到全部」那一层；单独一个文件的是读者自己在看的样子，没有命令
  { labels: ["展开层级"], command: "settings", holds: ["json-level"] },
  // 侧栏「临时文件」（0.5.2，SidebarLoose.tsx 标题的右键、blankMenu.tsx；docs/folders.md "Files opened by themselves"）：用户打开过哪些单独的文件，列几个、显示不显示
  { labels: ["隐藏临时文件", "显示临时文件", "设置上限数量"], command: "settings", holds: ["recent", "recent-limit"] },
  // 新建合集（侧栏空白处的右键，blankMenu.tsx；合集区自己的菜单不在这张表里）：合集是用户在侧栏里自己的组织，只放引用，不改文件
  { labels: ["新建合集"], none: "合集是用户在侧栏里给文档的分组，只放引用、不动文件；Agent 用文件夹和文件路径" },
  { labels: ["显示全部文件"], none: "侧栏这一栏列文档还是列全部文件，浏览器本地的偏好：Agent 直接列目录、读文件" },
  // The topbar (Topbar.tsx) and 字体与布局 (LookMenu.tsx).
  // 设置为全局默认 in its card: --all of the document's, or gallery settings font=… with no document.
  { labels: ["字体与布局"], command: "set", holds: ["--font", "--size", "--spacing", "--width", "--all"], also: [{ command: "settings", holds: ["font, size, spacing, width"] }] },
  { labels: ["等线体", "衬线体", "混合体"], command: "set", holds: ["--font", "sans", "serif", "mixed"] },
  // Rendered documents use named sizes. Numeric size controls belong to source and text views.
  { labels: ["偏小", "偏大"], command: "set", holds: ["--size", "small", "large"] },
  { labels: ["偏窄", "偏宽"], command: "set", holds: ["--width", "narrow", "wide"] },
  { labels: ["紧凑", "宽松"], command: "set", holds: ["--spacing", "compact", "loose"] },
  { labels: ["默认"], command: "set", holds: ["default"] },
  { labels: ["全宽"], command: "set", holds: ["--full"] },
  // The page's switches, which set every table (database), each one's own word in doc.html taken away; one block's own,
  // the page editor's block menu's row of the same name (no menu of this table's files), is data-doc-wide="on|off" on
  // it, which the Agent writes in doc.html (skills/gallery/references/writing-html.md, databases.md).
  { labels: ["宽表格"], command: "set", holds: ["--wide-tables"] },
  { labels: ["宽多维表格"], command: "set", holds: ["--wide-databases"] },
  { labels: ["目录"], none: "每篇的目录开关是读者在浏览器里的阅读偏好" },
  // 批注 (AnnotateButton.tsx).
  { labels: ["复制批注"], command: "notes", holds: ["gallery notes"] },
  { labels: ["全部删除"], command: "notes", holds: ["remove", "--all"] },
  { labels: ["删除已完成"], command: "notes", holds: ["remove", "--done"] },
  { labels: ["还没有批注。选中文字或点块右边的按钮来写"], none: "没有批注时的提示，不是操作" },
  // The two groups of those not drawn on the page: a plain page's (MF-12, W2) and a Gallery document's (W7: kept, never deleted).
  { labels: ["找不到原来的位置"], none: "批注列表里，页面上找不到原来那段字的几条上面的小标题（普通网页的，和 Gallery 文档里原句被改掉、删掉还留着的），不是操作；gallery notes 和 gallery check 都会说哪些是这样" },
  { labels: ["有几处分不清"], none: "批注列表里，页面上有几处一样的字、分不清是哪一处的几条上面的小标题，不是操作；普通网页的下面一处一行，点一行挂到那一处（W2），Gallery 文档的一行打开「重新指定位置」（W7），都是页面上的事，Agent 用 gallery notes 看到“分不清”，不用挑" },
  { labels: ["重新指定位置"], none: "读者在页面上重新选一段字或几块、把批注挂过去，字不变：位置是读者指的，Agent 的修改已经交给读者看了，不替他挂" },
  { labels: ["删除这条批注"], command: "notes", holds: ["remove"] },
  // 演示 (Presentation.tsx).
  { labels: ["指针", "激光笔", "画笔", "荧光笔", "橡皮擦"], none: LIVE },
  // 写作偏好's own list (WritingPreferences.tsx): the files under <home>/preferences/.
  { labels: ["删除", "取消"], none: "写作偏好文件的删除确认：偏好是文件，用户要求时 Agent 照 gallery preferences 的说明改文件" },
  { labels: ["中文示例", "English example"], none: "写作偏好第一次打开时说明卡片里的两个示例（卡片的 × 只是关掉说明）：示例是包里的 Markdown（assets/preference-examples/），用户要时 Agent 照 references/preference-files.md 直接写一份偏好文件" },
  { labels: ["继续编辑", "不保存"], none: "写作偏好弹窗关闭前的确认（页面上的修改存不进文件时）：只管用户在浏览器里改到一半的内容，Agent 直接改偏好文件，不经过这个弹窗" },
];

/**
 * The menu items of `text` (a file of MENU_FILES): each t('…') a `label:` gives (both of a `label: a ? t('x')
 * : t('y')`), read from the label up to the item's next key (tip, icon, onSelect…) or the line's end. A label is the
 * words a reader reads: the @context an English key may carry (文档@doc) is left off, as t() leaves it off.
 */
export function menuLabels(text, file) {
  const labels = new Set();
  // Settings moved out of the menu. Read the visible section and control labels directly.
  // Choice values, search aliases, shortcut hints and confirmation buttons are not new commands.
  if (/\/preferences\/(?:Settings(?:Pages)?|Updates)\.tsx$/.test(file)) {
    for (const [, label] of text.matchAll(/(?:name:\s*|<(?:Row|Switch)\s+field="(?!shortcut-)[^"]+"\s+label=\{)t\('([^']+)'\)/g)) labels.add(label);
    for (const [, label] of text.matchAll(/data-setting="(?:theme|skill)"[^>]*>\s*<h3>\{t\('([^']+)'\)/g)) labels.add(label);
    for (const [, label] of text.matchAll(/<Icon name="update" \/>\{t\('([^']+)'\)/g)) labels.add(label);
    return labels;
  }
  // The page's own modules: an item, a choice's row and a row of colours by their words; a menu's own name (its icons said after it) is none.
  if (/\/sheet-view\//.test(file)) {
    for (const [, label] of text.matchAll(/(?:\blabel: |\bchosen\(|\brow\()t\("([^"]+)"\)(?!, icons:)/g)) labels.add(label);
    return labels;
  }
  for (const [, value] of text.matchAll(/\blabel:\s*([^\n]*?)(?=,\s*(?:tip|icon|onSelect|danger|disabled|hint|shortcut|checked|keep|sub|children|items|id|value|primary)\s*:|\s*}|$)/gm)) {
    for (const [, words] of value.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)+)'/g)) labels.add(words.replace(/@[a-z]+$/, ""));
  }
  return labels;
}
