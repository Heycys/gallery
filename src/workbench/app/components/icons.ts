/** 自绘图标：20×20 或 16×16 viewBox，描边 currentColor；`class="lu"` 的几枚是 Lucide 的（取自 lucide-react 1.67.0，24 格，线宽 1.75 由 base.css `svg.lu` 给；许可见 src/shared/emoji/data/LICENSE-lucide.txt） */
import { svgOf } from "../../../shared/ui-icons.mjs";

const globe = '<svg viewBox="0 0 24 24" class="lu"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>';

export const ICONS = {
  // 拓展（设置菜单的「拓展列表」、拓展列表里没有自己图标的拓展）：一个插头（2026-11-17 用户选的，20 格）
  puzzle: '<svg viewBox="0 0 20 20"><path d="M7 2v4.5M13 2v4.5M2.5 6.5h15M4 6.5V9a6 6 0 0 0 12 0V6.5M10 15v3"/></svg>',
  power: '<svg viewBox="0 0 24 24" class="lu"><path d="M12 2v10"/><path d="M18.4 5.6a9 9 0 1 1-12.8 0"/></svg>',
  // —— 通用 ——
  // 侧栏：收起、展开它的按钮（侧栏第一行最左、侧栏收起后顶栏最左、网页上浮着的圆按钮），移动到里的栏也是它：自绘，20 格
  // （2026-11-17 用户定的；原来是 Lucide 的 panel-left）
  sidebar: '<svg viewBox="0 0 20 20"><rect x="2.75" y="4.25" width="14.5" height="11.5" rx="3"/><path d="M7.9 4.25v11.5"/></svg>',
  // 侧栏第一行右端的「新建」：自绘，20 格（同上）；菜单里的「新建页面」还是下面 Lucide 的 compose
  composeNew: '<svg viewBox="0 0 20 20"><path d="M9.75 4.5H6.5a2.75 2.75 0 0 0-2.75 2.75v6.25a2.75 2.75 0 0 0 2.75 2.75h6.25a2.75 2.75 0 0 0 2.75-2.75v-3.25"/><path d="M14.72 3.72a1.33 1.33 0 0 1 1.88 1.88l-5.9 5.9-2.45.57.57-2.45 5.9-5.9z"/></svg>',
  compose:'<svg viewBox="0 0 24 24" class="lu"><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/></svg>',
  // 自定义页（侧栏「新建」「搜索」下面那几行）：首页是一座房子（Lucide 的 house），别的页是一块看板（Lucide 的 layout-dashboard）
  home: '<svg viewBox="0 0 24 24" class="lu"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  board: '<svg viewBox="0 0 24 24" class="lu"><rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/></svg>',
  // 网页（扩展的条目不让嵌入时的卡片、「在浏览器中打开」）：Lucide 的 globe
  web: globe,
  // 复制底稿路径（一份文档的）：Lucide 的 file-code；在文件夹中显示：Lucide 的 folder-open；
  // 复制本地路径（一栏的）、收着的文件夹：Lucide 的 folder（合着的，和同一个菜单里「在文件夹中显示」的开着的文件夹分得开）
  folderClosed: '<svg viewBox="0 0 24 24" class="lu"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.68-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
  fileCode: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 12.5 8 15l2 2.5"/><path d="m14 12.5 2 2.5-2 2.5"/></svg>',
  // 新建文件夹：一个文件夹，右下角一个加号（自绘，20 格）；和「复制底稿路径」的文件图标分得开
  folderAdd: '<svg viewBox="0 0 20 20"><path d="M10 15.75H4.75a1.5 1.5 0 0 1-1.5-1.5V5.75a1.5 1.5 0 0 1 1.5-1.5h3.19a1.5 1.5 0 0 1 1.1.48l.84.92a1.5 1.5 0 0 0 1.1.48h4.27a1.5 1.5 0 0 1 1.5 1.5V9"/><path d="M15 12v5M12.5 14.5h5"/></svg>',
  // 转换为、交换两侧等主操作。
  swap: '<svg viewBox="0 0 24 24" class="lu"><path d="M9 6l-6 6 6 6M15 6l6 6-6 6"/></svg>',
  // 「更多」行尾的切换按钮，与子菜单箭头共用 16 格画布。
  menuAlternate: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4.5 2.5 8 6 11.5M10 4.5 13.5 8 10 11.5"/></svg>',
  // 添加文件夹…（docs/folders.md）：Lucide 的 folder-input，一个文件夹，一支箭头进去；和「新建文件夹」的加号分得开
  folderInput: '<svg viewBox="0 0 24 24" class="lu"><path d="M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1"/><path d="M2 13h10"/><path d="m9 16 3-3-3-3"/></svg>',
  // 本地文件夹里的 Markdown 文档（侧栏那一行的格式图标）：Lucide 的 file-text 去掉顶上那一小段短线（用户 2026-12-13），一页下面两行字，和没有图标的 Gallery 文档（page，空白的一页）分得开
  fileText: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
  // 本地文件夹里的 CSV、TSV（P7）：Lucide 的 file-spreadsheet，一页上四小格；JSONL、NDJSON：Lucide 的 file-braces，一页上一对花括号
  fileTable: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M8 13h2"/><path d="M14 13h2"/><path d="M8 17h2"/><path d="M14 17h2"/></svg>',
  fileBraces: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1"/><path d="M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1"/></svg>',
  // 本地文件夹里的纯文本文件（MF-1，侧栏一行的图标，SidebarFolder.tsx FORMAT_ICONS）：照 Lucide 的样子（同一个页面轮廓、24 格、线宽 1.75）：
  // .txt、.log 是一个 T（file-type），.json 是左下角的一对花括号（file-braces-corner：和 JSONL 页面中间的花括号分开），.yaml 是两根滑杆（file-sliders：配置）
  fileType: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M9 13v-1h6v1"/><path d="M12 12v6"/><path d="M11 18h2"/></svg>',
  fileBracesCorner: '<svg viewBox="0 0 24 24" class="lu"><path d="M14 22h4a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v6"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M5 14a1 1 0 0 0-1 1v2a1 1 0 0 1-1 1 1 1 0 0 1 1 1v2a1 1 0 0 0 1 1"/><path d="M9 22a1 1 0 0 0 1-1v-2a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-2a1 1 0 0 0-1-1"/></svg>',
  // LaTeX 的源文件（.tex、.bib、.sty 等，侧栏一行和「新建 › 新建其他…」的图标）：同一页纸，中间一个 Σ（自绘，照上面几枚的笔画和位置）
  fileSigma: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M15 13v-1H9l3 3-3 3h6v-1"/></svg>',
  fileSliders: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M8 12h8"/><path d="M10 11v2"/><path d="M8 17h8"/><path d="M14 16v2"/></svg>',
  // 只看不改的文件（预览类，src/shared/format-rows.mjs PREVIEWS 行上的 icon；features/preview/kinds.ts iconOfFile）：图片是 Lucide 的 file-image（一页上一座山、一个太阳），
  // 视频是 file-play（一页上一个播放的三角），声音是 file-music（左下角一个音符）；PDF 是自绘的（Lucide 的线宽）：一页纸，左下角压着一块标签，标签里一道线
  fileImage: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><circle cx="10" cy="12" r="2"/><path d="m20 17-1.296-1.296a2.41 2.41 0 0 0-3.408 0L9 22"/></svg>',
  fileVideo: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M15.033 13.44a.647.647 0 0 1 0 1.12l-4.065 2.352a.645.645 0 0 1-.968-.56v-4.704a.645.645 0 0 1 .967-.56z"/></svg>',
  fileAudio: '<svg viewBox="0 0 24 24" class="lu"><path d="M11.65 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v10.35"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M8 20v-7l3 1.474"/><circle cx="6" cy="20" r="2"/></svg>',
  filePdf: '<svg viewBox="0 0 24 24" class="lu"><path d="M4 10V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2h-3"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><rect x="2" y="13" width="12" height="7.5" rx="1.5"/><path d="M5.5 16.75h5"/></svg>',
  // Excel 工作簿（.xlsx、.xlsm，侧栏、快速打开、标签的格式图标，SidebarFolder.tsx FORMAT_ICONS）：Lucide 的 sheet，一块带格线的表（外框圆角，横两道、竖两道）；
  // 和 CSV 的 fileTable（一页纸上四小格）分得开：工作簿是整张表，CSV 是一页里的几格
  sheets: '<svg viewBox="0 0 24 24" class="lu"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 9v12"/><path d="M15 9v12"/></svg>',
  // 本地文件夹里的旧版 Gallery 文档（doc.html 加 doc.json 的文件夹，2b）：合着的文件夹，里面一页纸（自绘，Lucide 的线宽）；和真的文件夹行分得开
  folderDoc: '<svg viewBox="0 0 24 24" class="lu"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.68-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="M8 12.5h8"/><path d="M8 16h5"/></svg>',
  // 只读（顶栏里旧版 Gallery 文档、普通网页的那一小块，2b）：Lucide 的 eye
  eye: '<svg viewBox="0 0 24 24" class="lu"><path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/></svg>',
  // 隐藏临时文件（「临时文件」栏标题的右键菜单，SidebarLoose.tsx）：Lucide 的 eye-off，和上面的 eye（显示临时文件）一对
  eyeOff: '<svg viewBox="0 0 24 24" class="lu"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>',
  // 在外部编辑器中打开（侧栏行菜单、顶栏「更多」）：Lucide 的 file-pen，一页纸上一支笔
  filePen: '<svg viewBox="0 0 24 24" class="lu"><path d="M12.659 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v9.34"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10.378 12.622a1 1 0 0 1 3 3.003L8.36 20.637a2 2 0 0 1-.854.506l-2.867.837a.5.5 0 0 1-.62-.62l.836-2.869a2 2 0 0 1 .506-.853z"/></svg>',
  folder: '<svg viewBox="0 0 24 24" class="lu"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>',
  // 新建其他… ›（新建菜单、侧栏各处的 ＋，用户 2026-12-17：「和文档图标同风格的"文档轮廓里带 …"」，换掉原来「其他格式」的四个方块）：
  // 同一页纸（page 的轮廓、折角），里面一行三个实心的点，排在别的文件图标放字的那一行（y 15，x 8、12、16，和 fileText、fileTable 的字同宽）
  fileMore: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><circle cx="8" cy="15" r="1.15" fill="currentColor" stroke="none"/><circle cx="12" cy="15" r="1.15" fill="currentColor" stroke="none"/><circle cx="16" cy="15" r="1.15" fill="currentColor" stroke="none"/></svg>',
  page: '<svg viewBox="0 0 24 24" class="lu page-outline"><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/></svg>',
  chevron: svgOf("chevron"),
  chevronDown: svgOf("chevronDown"),
  // 下拉选择的值后面（导出对话框的「导出格式」这类）：上下两个小箭头（自绘，16 格）
  selectArrows: '<svg viewBox="0 0 16 16"><path d="M5.25 6.25 8 3.5l2.75 2.75M5.25 9.75 8 12.5l2.75-2.75"/></svg>',
  plus: '<svg viewBox="0 0 16 16"><path d="M8 3.25v9.5M3.25 8h9.5"/></svg>',
  plusLg: svgOf("plus"),
  // 本地文件夹里 CSV、JSONL 的查看器交给顶栏的工具（shared/ui-icons.mjs，查看器页面里画的是同一个）
  filter: svgOf("filter"),
  sort: svgOf("sort"),
  sliders: svgOf("sliders"),
  listRows: svgOf("listRows"),
  table: svgOf("table"),
  // 多维表格（侧栏里文档下面列出的多维表格，SidebarDatabases.tsx）：「/」菜单里多维表格的那一枚（editor/components/database/index.mjs ICON），一张带表头行和首列的表
  database: '<svg viewBox="0 0 20 20"><rect x="3.25" y="3.75" width="13.5" height="12.5" rx="2"/><path d="M3.25 7.75h13.5M7.5 3.75v12.5"/><path d="M10 10.25h4M10 13.25h2.5"/></svg>',
  previewWidth: svgOf("previewWidth"),
  // 普通网页的「选取」（W5，顶栏的工具）：四个角分开的框，右下角一个指针
  pick: svgOf("pick"),
  more: '<svg viewBox="0 0 16 16" class="fill"><circle cx="3.25" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.75" cy="8" r="1.25"/></svg>',
  moreLg: svgOf("more"),
  handle: svgOf("handle"),
  star: '<svg viewBox="0 0 20 20"><path d="m10 3.1 2.1 4.3 4.7.68-3.4 3.3.8 4.7L10 13.87 5.8 16.08l.8-4.7-3.4-3.3 4.7-.68z"/></svg>',
  starFill: '<svg viewBox="0 0 20 20" class="solid"><path d="m10 3.1 2.1 4.3 4.7.68-3.4 3.3.8 4.7L10 13.87 5.8 16.08l.8-4.7-3.4-3.3 4.7-.68z"/></svg>',
  // 批注（工作台顶栏的按钮）：线条的对话气泡（圆的，左下角是个稍圆的直角），里面两行字（上长下短），和 ☆ 一样粗（报告页的标记是同一个气泡，实心的：editor/page/annotate/card.mjs）
  annotate: '<svg viewBox="0 0 20 20"><path d="M10 16.75A6.75 6.75 0 1 0 3.25 10v5.25a1.5 1.5 0 0 0 1.5 1.5z"/><path d="M7.5 9h5.5M7.5 12h3.5"/></svg>',
  starOff: '<svg viewBox="0 0 20 20"><path d="m10 3.1 2.1 4.3 4.7.68-3.4 3.3.8 4.7L10 13.87 5.8 16.08l.8-4.7-3.4-3.3 4.7-.68z"/><path d="M3.5 3.5l13 13"/></svg>',
  link: svgOf("link"),
  trash: '<svg viewBox="0 0 24 24" class="lu"><path d="M3 6h18M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13"/></svg>',
  // 复制（复制页面内容、复制网址、复制批注）：两张叠着的纸；创建副本是另一枚（右下那张上一个加号，2026-11-17 用户选的）
  copy: '<svg viewBox="0 0 20 20"><rect x="6.75" y="6.75" width="9.5" height="9.5" rx="1.75"/><path d="M13.25 6.75v-1.5a1.5 1.5 0 0 0-1.5-1.5h-6.5a1.5 1.5 0 0 0-1.5 1.5v6.5a1.5 1.5 0 0 0 1.5 1.5h1.5"/></svg>',
  duplicate: svgOf("duplicate"),
  rename: '<svg viewBox="0 0 20 20"><path d="M12.6 4.4a1.7 1.7 0 0 1 2.4 2.4l-7.6 7.6-3.15.75.75-3.15z"/><path d="m11.25 5.75 2.4 2.4"/></svg>',
  // 移动到：一个文件夹（自绘）；历史版本：一只钟（同上）
  moveTo: '<svg viewBox="0 0 20 20"><path d="M2.75 6.25a2 2 0 0 1 2-2h2.7c.5 0 1 .2 1.36.55L9.88 5.85h5.37a2 2 0 0 1 2 2V14a2 2 0 0 1-2 2H4.75a2 2 0 0 1-2-2V6.25z"/></svg>',
  restore: '<svg viewBox="0 0 20 20"><path d="M4.6 8.25A5.75 5.75 0 1 1 5.9 14"/><path d="M4.25 4.5v3.9h3.9"/></svg>',
  history: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.75"/><path d="M10 6.25V10l2.6 1.6"/></svg>',
  // 检查更新…（设置菜单、检查更新的卡片）：顺时针的一支圆弧箭头，和「恢复」（逆时针）左右相对（自绘，20 格）
  update: '<svg viewBox="0 0 20 20"><path d="M15.4 8.25A5.75 5.75 0 1 0 14.1 14"/><path d="M15.75 4.5v3.9h-3.9"/></svg>',
  sun: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="3.25"/><path d="M10 2.75v1.5M10 15.75v1.5M2.75 10h1.5M15.75 10h1.5M4.87 4.87l1.06 1.06M14.07 14.07l1.06 1.06M4.87 15.13l1.06-1.06M14.07 5.93l1.06-1.06"/></svg>',
  moon: '<svg viewBox="0 0 20 20"><path d="M15.9 12.2A6.5 6.5 0 0 1 7.8 4.1a6.5 6.5 0 1 0 8.1 8.1z"/></svg>',
  external: svgOf("external"),
  // 在新标签页中打开（桌面版顶栏 ··· 里的，TB3；「在新窗口中打开」是上面的 external）：一扇窗，左上角一个标签（自绘，20 格，和 sidebar 同一个框）
  tabNew: '<svg viewBox="0 0 20 20"><rect x="2.75" y="4.25" width="14.5" height="11.5" rx="3"/><path d="M2.75 8.25h5.75V4.25"/></svg>',
  // 在右侧打开、分屏（分屏 SV5，桌面版、浏览器版都有）：一扇窗，竖着分成两半，右半边里一个小点（点的是新开的那一栏）：自绘，20 格，和 sidebar、tabNew 同一个框
  splitRight: '<svg viewBox="0 0 20 20"><rect x="2.75" y="4.25" width="14.5" height="11.5" rx="3"/><path d="M10 4.25v11.5"/><path d="M13.1 10h.01" stroke-width="2.2" stroke-linecap="round"/></svg>',
  // 取消分屏：同一扇窗，不分了（只有一个框）
  splitOff: '<svg viewBox="0 0 20 20"><rect x="2.75" y="4.25" width="14.5" height="11.5" rx="3"/></svg>',
  // 导入、导出：箭头进出一只托盘（自绘，20 格）
  importIn: '<svg viewBox="0 0 20 20"><path d="M10 3.5V12M7.3 9.4 10 12.1l2.7-2.7"/><path d="M4.5 12.5V15A1.5 1.5 0 0 0 6 16.5h8a1.5 1.5 0 0 0 1.5-1.5v-2.5"/></svg>',
  exportOut: '<svg viewBox="0 0 20 20"><path d="M6.75 8.5H6A1.5 1.5 0 0 0 4.5 10v5A1.5 1.5 0 0 0 6 16.5h8a1.5 1.5 0 0 0 1.5-1.5v-5A1.5 1.5 0 0 0 14 8.5h-.75"/><path d="M10 12V3.6M7.3 6.2 10 3.5l2.7 2.7"/></svg>',
  upload: '<svg viewBox="0 0 20 20"><path d="M10 12.75v-9M6.25 7.5 10 3.75l3.75 3.75"/><path d="M3.75 12.5v2.25c0 .83.67 1.5 1.5 1.5h9.5c.83 0 1.5-.67 1.5-1.5V12.5"/></svg>',
  // 设置：Lucide 的 settings（六齿齿轮外圈 + 内圆，线条），和上面 class="lu" 的几枚同一版
  settings: '<svg viewBox="0 0 24 24" class="lu"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/></svg>',
  // 写作偏好：三行字和一支笔（自绘，20 格）
  guide: '<svg viewBox="0 0 20 20"><path d="M4 5.5h8.5M4 9.5h5M4 13.5h3"/><path d="M14.7 8.9a1.2 1.2 0 0 1 1.7 1.7l-4.9 4.9-2.1.4.4-2.1z"/></svg>',
  blocks: '<svg viewBox="0 0 24 24" class="lu"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  language: globe,
  frame: '<svg viewBox="0 0 24 24" class="lu"><rect x="3" y="4" width="18" height="16" rx="3" stroke-dasharray="3.6 3"/></svg>',
  bell: '<svg viewBox="0 0 24 24" class="lu"><path d="M6 16V9a6 6 0 0 1 12 0v7l2 2H4z"/><path d="M10 22h4"/></svg>',
  // 显示变更：上方加号、下方减号，与设置中的其他图标共用 24 格和细线规格。
  diff: '<svg viewBox="0 0 24 24" class="lu"><path d="M12 3v12M5 9h14M5 21h14"/></svg>',
  // 目录（更多操作里的开关）：三条线，下面两条缩进，同报告页目录收成窄条、没有标题时的图标（editor/page/outline/strip.mjs）
  outline: '<svg viewBox="0 0 20 20"><path d="M3.75 5.25h12.5M7.25 10h9M7.25 14.75h9"/></svg>',
  // PDF 的缩略图那一栏（文件视图，媒体查看 P5b）：左边一列两张页，右边几行字
  thumbs: '<svg viewBox="0 0 20 20"><rect x="3.25" y="2.75" width="5.5" height="6.5" rx="1.25"/><rect x="3.25" y="10.75" width="5.5" height="6.5" rx="1.25"/><path d="M11.75 4.75h5M11.75 7.25h3.25M11.75 12.75h5M11.75 15.25h3.25"/></svg>',
  // 全宽（更多里目录下面的开关）：两个箭头向两边（和报告页显示菜单里的全宽显示一样的图）
  fullWidth: '<svg viewBox="0 0 20 20"><path d="M3 10h14M6 7l-3 3 3 3M14 7l3 3-3 3"/></svg>',
  // 宽表格（更多里全宽下面的开关）：一张表格横过上下两段短竖线（正文的左右边），和报告页显示菜单里的同一项一样的图（自绘，20 格）
  wideTables: '<svg viewBox="0 0 20 20"><rect x="2.75" y="6.25" width="14.5" height="7.5" rx="1.5"/><path d="M2.75 10h14.5M10 6.25v7.5M6.25 2.75v2M13.75 2.75v2M6.25 15.25v2M13.75 15.25v2"/></svg>',
  // 宽多维表格：同一对短线中间是一个多维表格（标题行、一列、一条记录的字），和 kit 显示菜单里的那一行同一张图
  wideDatabases: '<svg viewBox="0 0 20 20"><rect x="2.75" y="6.25" width="14.5" height="7.5" rx="1.5"/><path d="M2.75 8.75h14.5M6.75 8.75v5M9.25 11.25h4.5M6.25 2.75v2M13.75 2.75v2M6.25 15.25v2M13.75 15.25v2"/></svg>',
  download: svgOf("download"),
  save: '<svg viewBox="0 0 20 20"><path d="M4.75 3.75h8.5l3 3v8.5a1 1 0 0 1-1 1h-10.5a1 1 0 0 1-1-1v-10.5a1 1 0 0 1 1-1z"/><path d="M7 3.75v3.5h5.5v-3.5M6.75 16.25v-4.5h6.5v4.5"/></svg>',
  smile: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.75"/><path d="M7.5 11.75c.6.8 1.5 1.25 2.5 1.25s1.9-.45 2.5-1.25"/><path d="M7.75 8.25v.5M12.25 8.25v.5"/></svg>',
  search: svgOf("search"),
  check: svgOf("check"),
  // 标为已完成（批注列表的一行，和页面上批注卡片的按钮同一枚）：空的圆角矩形，点下去勾才画上（shared/mark-done.mjs）
  markDone: svgOf("markDone"),
  collapseAll: '<svg viewBox="0 0 20 20"><path d="M6.5 4.5 10 8l3.5-3.5M6.5 15.5 10 12l3.5 3.5"/></svg>',
  expandAll: '<svg viewBox="0 0 20 20"><path d="M6.5 7.5 10 4l3.5 3.5M6.5 12.5 10 16l3.5-3.5"/></svg>',
  tri: '<svg viewBox="0 0 12 12" class="fill"><path d="M4 2.2 9 6l-5 3.8z"/></svg>',
  // —— 块菜单 ——
  color: '<svg viewBox="0 0 20 20"><rect x="3.5" y="3" width="11" height="4.75" rx="1.25"/><path d="M14.5 5.4h1.25c.41 0 .75.34.75.75v2.6c0 .41-.34.75-.75.75H10v2.25"/><rect x="8.75" y="11.75" width="2.5" height="5.5" rx=".9"/></svg>',
  suggest: '<svg viewBox="0 0 20 20"><path d="M16.25 10.5v3.25c0 .83-.67 1.5-1.5 1.5H8.5l-3.75 2.5v-2.5c-.83 0-1.5-.67-1.5-1.5v-8c0-.83.67-1.5 1.5-1.5h5"/><path d="m14.4 2.6 2.5 2.5-5.4 5.4-3.1.6.6-3.1z"/></svg>',
  ai: '<svg viewBox="0 0 20 20"><path d="M9 3c.55 3.4 2.35 5.2 5.75 5.75C11.35 9.3 9.55 11.1 9 14.5 8.45 11.1 6.65 9.3 3.25 8.75 6.65 8.2 8.45 6.4 9 3z"/><path d="M15.25 12.5v4.5M13 14.75h4.5"/></svg>',
  // —— 块类型 ——
  tText: svgOf("text"),
  tPage: '<svg viewBox="0 0 20 20"><path d="M5.75 2.75h5.5l3.5 3.5v9.5a1.5 1.5 0 0 1-1.5 1.5h-7.5a1.5 1.5 0 0 1-1.5-1.5V4.25a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M11 2.75v3c0 .41.34.75.75.75h3"/></svg>',
  tPageIn: '<svg viewBox="0 0 20 20"><path d="M9.75 17.25h-4a1.5 1.5 0 0 1-1.5-1.5V4.25a1.5 1.5 0 0 1 1.5-1.5h5l3.5 3.5v3.5"/><path d="M10.5 2.75v3c0 .41.34.75.75.75h3"/><path d="M12 14.75h5M14.75 12.5 17 14.75 14.75 17"/></svg>',
  tBullet: '<svg viewBox="0 0 20 20"><path d="M8.25 6.5h8.5M8.25 13.5h8.5"/><circle cx="4.5" cy="6.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.5" cy="13.5" r="1.1" fill="currentColor" stroke="none"/></svg>',
  tNumber: '<svg viewBox="0 0 20 20"><path d="M8.75 6.5h8M8.75 14h8"/><path d="M3.6 4.4 4.7 3.8V8" stroke-width="1.2"/><path d="M3.4 12.2a1.1 1.1 0 0 1 2.1.4c0 .8-2.1 1.8-2.1 3h2.2" stroke-width="1.2"/></svg>',
  tTodo: '<svg viewBox="0 0 20 20"><path d="m3.25 6.25 1.5 1.5 2.5-3"/><rect x="3.25" y="11.75" width="4" height="4" rx=".9"/><path d="M9.75 6.25h7M9.75 13.75h7"/></svg>',
  tToggle: '<svg viewBox="0 0 20 20"><path d="M3.5 4.25 6.75 6.5 3.5 8.75z" fill="currentColor" stroke="none"/><path d="M3.5 11.25l3.25 2.25-3.25 2.25z" fill="currentColor" stroke="none"/><path d="M9.5 6.5h7.25M9.5 13.5h7.25"/></svg>',
  tCode: '<svg viewBox="0 0 20 20"><path d="M6.75 6 2.75 10l4 4M13.25 6l4 4-4 4M11.25 4.25l-2.5 11.5"/></svg>',
  tCallout: '<svg viewBox="0 0 20 20"><rect x="3.25" y="3.25" width="13.5" height="13.5" rx="2.5"/><path d="M7 7.25h6M10 7.25v5.75"/></svg>',
  tEquation: '<svg viewBox="0 0 20 20"><rect x="3.25" y="3.25" width="13.5" height="13.5" rx="2.5"/><path d="M13 6.75H7.5l2.75 3.25L7.5 13.25H13"/></svg>',
  tSynced: '<svg viewBox="0 0 20 20"><path d="M3.25 5.25h10M3.25 9.25h5"/><path d="M16.75 13.25a3.25 3.25 0 0 0-5.9-1.4"/><path d="M10.5 15.25a3.25 3.25 0 0 0 5.9 1.4"/><path d="M10.6 9.9v2.1h2.1M16.65 18.6v-2.1h-2.1"/></svg>',
  // 字体与布局（顶栏「更多」）：一大一小两个字母 “Aa”，和别的自绘图标一样的线
  textFormat: '<svg viewBox="0 0 20 20"><path d="M2.75 15.5 6.6 4.75h.8l3.85 10.75M4.1 11.75h5.8"/><circle cx="14.6" cy="12.75" r="2.6"/><path d="M17.2 9.9v5.6"/></svg>',
  present: '<svg viewBox="0 0 20 20"><rect x="2.75" y="3.25" width="14.5" height="9.5" rx="1.5"/><path d="M10 12.75v2.5M6.75 17l3.25-1.75L13.25 17"/><path d="m8.5 6.25 3 1.75-3 1.75z" fill="currentColor" stroke="none"/></svg>',
  // 演示视图's pointer: a tailless arrow, every corner rounded (the user's pick of 2026-11-22), the one copy the database draws too (src/shared/ui-icons.mjs)
  pointer: svgOf("pointer"),
  minus: '<svg viewBox="0 0 16 16"><path d="M3.25 8h9.5"/></svg>',
  // PDF 头一行的 − （和 plusLg 同一格、同样长），查找条的上一个、下一个（和文本页的查找条同一支箭头）
  minusLg: '<svg viewBox="0 0 20 20"><path d="M4.25 10h11.5"/></svg>',
  findUp: svgOf("arrowUp"),
  findDown: svgOf("arrowDown"),
  // 桌面版小窗口顶栏左头的返回箭头（「在主窗口中打开」，Topbar.tsx，0.5.2）：和上面查找条的箭头同一种画法，向左
  arrowLeft: svgOf("arrowLeft"),
  laser: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="2.5" fill="currentColor" stroke="none"/><path d="M10 3v2M10 15v2M3 10h2M15 10h2M5.05 5.05l1.4 1.4M13.55 13.55l1.4 1.4M5.05 14.95l1.4-1.4M13.55 6.45l1.4-1.4"/></svg>',
  pen: '<svg viewBox="0 0 20 20"><path d="M12.75 4.25 15.75 7.25 7.5 15.5l-3.75.75.75-3.75z"/><path d="m11 6 3 3"/></svg>',
  marker: '<svg viewBox="0 0 20 20"><path d="m11.25 4 4.75 4.75-6.5 6.5H7.25l-1.5-1.5v-2.25z"/><path d="M5.75 13.75 3.75 16.25h4"/><path d="m9.25 6 4.75 4.75"/></svg>',
  eraser: '<svg viewBox="0 0 20 20"><path d="M8.25 16.25 3.75 11.75a1.5 1.5 0 0 1 0-2.1l6-6a1.5 1.5 0 0 1 2.1 0l4.5 4.5a1.5 1.5 0 0 1 0 2.1l-6.15 6z"/><path d="M8.25 16.25h8M6.5 7l6.5 6.5"/></svg>',
  chevronUp: svgOf("chevronUp"),
  // 看图（文件视图，features/preview/ImageView.tsx）：上一张、下一张的箭头，全屏的四角朝外、退出全屏的四角朝里（和多维表格的整页打开同一幅）
  // 看图底部的 bar 和图片的右键菜单（features/preview/PictureBar.tsx）：裁剪（和图片块的一样）、顺时针转 90°、图片后面的背景；自绘，20 格
  crop: '<svg viewBox="0 0 20 20"><path d="M6 2.75V13a1 1 0 0 0 1 1h10.25"/><path d="M2.75 6H13a1 1 0 0 1 1 1v10.25"/></svg>',
  rotate: '<svg viewBox="0 0 20 20"><rect x="2.75" y="8.5" width="8.25" height="8.25" rx="1.5"/><path d="M7.25 4.25h4.5a3.5 3.5 0 0 1 3.5 3.5v3.5"/><path d="m12.75 8.9 2.5 2.5 2.5-2.5"/></svg>',
  backdrop: '<svg viewBox="0 0 20 20"><rect x="3.5" y="3.5" width="13" height="13" rx="2.5"/><path d="M6 3.5h4V10H3.5V6A2.5 2.5 0 0 1 6 3.5zM10 10h6.5v4a2.5 2.5 0 0 1-2.5 2.5h-4z" fill="currentColor" stroke="none"/></svg>',
  chevronLeft: svgOf("chevronLeft"),
  expand: svgOf("expand"),
  shrink: svgOf("shrink"),
  close: svgOf("close"),
  // —— 合集（3b，照用户确认的合集设计稿第二版，20 格自绘）——
  // 合集：一摞（一个框，上面两道）；添加到合集 / 移出合集 / 新建子合集：框里一个加号 / 减号；
  // 缺失的引用：虚线的一页，里面一个问号；拖动时的「不能放进文件夹」：一个圈加一道斜线；位置菜单里记住的位置不能用了：一个三角里一个叹号；
  // 「记住为这个合集的默认新建位置」：一枚图钉
  stack: '<svg viewBox="0 0 20 20"><rect x="3.25" y="7.25" width="13.5" height="9.5" rx="2"/><path d="M5.5 4.75h9M7.75 2.5h4.5"/></svg>',
  stackPlus: '<svg viewBox="0 0 20 20"><rect x="3.25" y="7.25" width="13.5" height="9.5" rx="2"/><path d="M5.5 4.75h9M7.75 2.5h4.5M10 9.7v4.6M7.7 12h4.6"/></svg>',
  stackMinus: '<svg viewBox="0 0 20 20"><rect x="3.25" y="7.25" width="13.5" height="9.5" rx="2"/><path d="M5.5 4.75h9M7.75 2.5h4.5M7.4 12h5.2"/></svg>',
  fileMissing: '<svg viewBox="0 0 20 20"><path stroke-dasharray="2.1 2.1" d="M5.5 2.75h5.25l4.5 4.5v9.25a.75.75 0 0 1-.75.75h-9a.75.75 0 0 1-.75-.75v-13a.75.75 0 0 1 .75-.75Z"/><path d="M8.6 9.6a1.5 1.5 0 1 1 2.1 1.4c-.45.2-.7.55-.7 1v.3"/><circle cx="10" cy="14.4" r=".7" fill="currentColor" stroke="none"/></svg>',
  forbid: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7"/><path d="m5.05 14.95 9.9-9.9"/></svg>',
  warn: '<svg viewBox="0 0 20 20"><path d="M8.7 3.9a1.5 1.5 0 0 1 2.6 0l5.95 10.35a1.5 1.5 0 0 1-1.3 2.25H4.05a1.5 1.5 0 0 1-1.3-2.25Z"/><path d="M10 8v3.4"/><circle cx="10" cy="13.7" r=".75" fill="currentColor" stroke="none"/></svg>',
  pin: '<svg viewBox="0 0 20 20"><path d="M7.25 2.75h5.5M8 2.75v4.6L5.25 11v1.25h9.5V11L12 7.35v-4.6M10 12.25v5"/></svg>',
  // —— 迁移卡片（4a-2，照用户确认的迁移卡片设计稿第二版，20 格自绘）——
  // 迁移：一来一回两支箭头；暂停：两道竖线；迁移中：一把锁；说明：圈里一个 i；备份：一只箱子；源 → 新文件：一支向右的箭头；
  // 收起、展开：两支斜着向里、向外的箭头；迁移报告：一页纸上三行字
  migrate: '<svg viewBox="0 0 20 20"><path d="M3.5 7h11.25M12 4.25 14.75 7 12 9.75M16.5 13H5.25M8 10.25 5.25 13 8 15.75"/></svg>',
  migPause: '<svg viewBox="0 0 20 20"><path d="M7.25 5v10M12.75 5v10"/></svg>',
  migLock: '<svg viewBox="0 0 20 20"><rect x="4.5" y="8.75" width="11" height="8" rx="1.75"/><path d="M7 8.75V6.5a3 3 0 0 1 6 0v2.25"/></svg>',
  migInfo: '<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7"/><path d="M10 9.1v4.4"/><circle cx="10" cy="6.6" r=".8" fill="currentColor" stroke="none"/></svg>',
  migArchive: '<svg viewBox="0 0 20 20"><rect x="3" y="4" width="14" height="3.5" rx="1"/><path d="M4.25 7.5v7.75c0 .55.45 1 1 1h9.5c.55 0 1-.45 1-1V7.5M8.25 10.5h3.5"/></svg>',
  // 源 → 新文件的箭头是 Gallery 的那一支（src/shared/ui-icons.mjs 的 arrowRight：和多维表格整页的返回、查找栏的箭头同一种画法，用户 2026-12-14）
  migArrow: svgOf("arrowRight"),
  migCollapse: '<svg viewBox="0 0 20 20"><path d="M8.25 3.75v4.5h-4.5M11.75 16.25v-4.5h4.5M8.25 8.25 3.5 3.5M11.75 11.75l4.75 4.75"/></svg>',
  migExpand: '<svg viewBox="0 0 20 20"><path d="M3.75 8.25v-4.5h4.5M16.25 11.75v4.5h-4.5M3.75 3.75 8.5 8.5M16.25 16.25 11.5 11.5"/></svg>',
  migReport: '<svg viewBox="0 0 20 20"><path d="M5.5 2.75h9c.41 0 .75.34.75.75v13c0 .41-.34.75-.75.75h-9a.75.75 0 0 1-.75-.75v-13c0-.41.34-.75.75-.75Z"/><path d="M7.75 6.5h4.5M7.75 9.5h4.5M7.75 12.5h2.5"/></svg>',
} as const;

export type IconName = keyof typeof ICONS;
