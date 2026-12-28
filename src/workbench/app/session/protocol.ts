import { OLD_PROTOCOL, PROTOCOL, PROTOCOLS, VERSION } from '../../../shared/session.mjs';
import type { DocLook } from '../workspace/types';

/**
 * 会话协议：工作台（父页面）与 iframe 里的报告页之间的 postMessage 消息。
 * 常量和说明在 src/shared/session.mjs，逐条规格见 docs/workbench.md；这里是工作台用的类型。
 * 它只传会话级的少量信息，不传正文。
 */
export { OLD_PROTOCOL, PROTOCOL, VERSION };
export type { DocLook };
/** 协议名：新的 PROTOCOL，或改名前（2026-10-26 之前）的 OLD_PROTOCOL；两边版本不同时也能对上（src/shared/session.mjs） */
export type ProtocolId = typeof PROTOCOL | typeof OLD_PROTOCOL;

export interface SessionFlags {
  /** 编辑器已启动（报告页一打开就在编辑，修改自动保存） */
  editing: boolean;
  /** 有修改还没保存：在等打字停顿，或正在保存 */
  pending: boolean;
  /** 正在保存 */
  saving: boolean;
  /** 连不上本地服务：修改暂存在浏览器里，连上后自动保存 */
  offline: boolean;
  /** 等读者在报告里处理的内容数：冲突，和文档存不下的内容 */
  conflicts: number;
  /** 其中文档存不下的内容数（不是和文件新版本的冲突） */
  unfit: number;
  /** 文件被别人（Agent、另一个标签页）改过；报告页没有待保存的修改时会自动刷新显示 */
  changed: boolean;
  /**
   * 正在等什么、等完了自动再存（只有本地文件夹的纯文本页说）：held 是文件正被别的程序打开着或刚被追加（服务端 409 held），
   * busy 是文件一直在被改（409 busy）；没有就是 null 或不带
   */
  waiting?: 'held' | 'busy' | null;
  /**
   * 等着存的一时存不进去，页面已经知道（Excel 工作簿页：别的程序正开着文件、服务不在，顶栏的记号在旁边说为什么）：顶栏马上说「待保存」，
   * 不照平常先留着「已保存」等它存好
   */
  held?: boolean;
  /**
   * 源码、原文视图（A5，只有它说）：这份文档在文档视图里打的字还有没写进文件的，只留在这个浏览器里（编辑页的崩溃缓冲，那个标签页已经不在了：
   * src/editor/page/text-view/unwritten.mjs）。源码显示的是文件现在的样子，没有这些字；复制内容、保存一份副本… 照它说一句（state/sourceView.ts）
   */
  unwritten?: boolean;
}

export const IDLE: SessionFlags = { editing: false, pending: false, saving: false, offline: false, conflicts: 0, unfit: 0, changed: false };

/**
 * 页面回答 prepare-close 的回执，工作台读过的样子（src/shared/save-receipt.mjs receiptOf）：outcome 是 written（写进文件了）、stored（只在这个浏览器里）、
 * held（在卡片上，也存在这个浏览器里）、unstored（文件里、浏览器里都没有）、nothing（没有在等的）之一；version 是页面最后确认的文件版本（没有为 null）；
 * stored、reason、text、name 是页面原来就说的（留在浏览器里没有、为什么、交回的字和它那个文件的名字）
 */
export type { SaveOutcome, SaveReceipt } from '../../../shared/save-receipt.mjs';

/** 命令的回复：ok 之外的字段见 docs/workbench.md 的命令表 */
export interface Reply {
  ok: boolean;
  reason?: string;
  message?: string;
  [field: string]: unknown;
}

interface Envelope { protocol: ProtocolId; v: typeof VERSION; slug: string }

export type ReportMessage = Envelope & (
  | { type: 'ready'; commands: string[]; title: string | null; icon?: string | null; look?: DocLook; state: SessionFlags; annotations?: number; outline?: boolean; card?: boolean; bar?: DataBar; databases?: PageDatabase[]; full?: string | null; unrun?: boolean }
  | { type: 'state'; title: string | null; icon?: string | null; look?: DocLook; state: SessionFlags; annotations?: number; outline?: boolean; card?: boolean; cardAt?: number; bar?: DataBar; databases?: PageDatabase[]; full?: string | null; unrun?: boolean; /** 第几条状态（当场交来的会先到：connection.ts onNow） */ turn?: number }
  | ({ type: 'reply'; id: string } & Reply)
  | { type: 'key'; key: string }
  | ({ type: 'notice' } & Notice)
  /** 页面底部的面板（冲突卡片、没能放回的修改）占到离框底多高（px，没有为 0）：提示条站在它上面，工作台自己的也一样 */
  | { type: 'noticeRoom'; room: number }
  /**
   * 文件变了，请工作台重新显示这份报告：在看不见的 iframe 里载入，画好后一下子换上；发出后这个页面不再保存任何东西。live：这期间它照样能点、能打字
   * （分屏里跟着的页面：按下、打的字进它自己的框，交给下一页，src/editor/page/split-follow.mjs），工作台不把它设成 inert。keys：不是跟着的编辑页也一样
   * （读者停一下它就请重新显示，读者可能正好接着打），下一页一开始就写，不跟着
   */
  | { type: 'reload'; live?: boolean; keys?: boolean }
  /** 页面里的链接要去另一份文档（信封的 slug 还是发送者自己的）；tab：按着 Ctrl、⌘ 或中键点的，在新标签里开（只在工作台的 keys 说了 tabs 时发，桌面版） */
  | ({ type: 'open'; tab?: boolean } & PagePlace)
  /** 页面里的链接去了本页的一个块：工作台加一条历史（地址不变），后退时请页面回到 place（show-place） */
  | { type: 'jump'; block: string; place: PageSpot }
  /**
   * 这个页面下新建了一个子页面（Gallery 文档的页面块打了没有的名字、Markdown 页的「/子页面」，子页面 S4），页面本身不动：doc 是新的子页面的文件 id，
   * dir 是它所在的文件夹（这一页的同名文件夹）。工作台把这一页在侧栏里展开、重读那一层（workspace/commands.ts revealSubpage）
   */
  | { type: 'subpage'; doc: string; dir: string }
  /** 页面上一个块的卡片请读者允许它联网（卡片上的「允许访问」）：工作台打开同意框（组件列表里用的同一个） */
  | { type: 'consent'; block: string; hosts?: string[] }
  /** 网页顶上说「这个页面要联网」的那一条里，「文件夹设置」被点了：请工作台打开这个文件夹的设置卡片（focus: 'allow-net' 停在「允许联网」；at：点的位置，框里的坐标） */
  | { type: 'folder-settings'; focus?: string; at?: { x: number; y: number } }
  /** 页面上替这个文件要的一件事（Excel 工作簿的出错页：docs/folders.md「Excel workbooks」）：复制路径、在文件夹中显示、在外部编辑器中打开，工作台照顶栏「更多」里的同一项做 */
  | { type: 'file-action'; action: 'copy-path' | 'reveal' | 'external' }
  /** 页面上的按钮请工作台换到这个文件的另一个视图（B2：源码页的「回到文档视图写进去」、只读文档页的「回到源码视图」）：face 是 source、raw，null 是文档视图 */
  | { type: 'face'; face: string | null }
  /** 跟着的页面（分屏 split-live：另一栏显示着这个文件的另一种视图、在写）说读者要在这里写（按下、按键、聚焦）：请工作台把写入权交给这一页 */
  | { type: 'edit-here' }
  /** 读者在批注卡片上删掉了一条：工作台和全部删除一样提示，提示里带撤销 */
  | { type: 'annotations-removed'; items: unknown[] }
  /** 读者在页面里的位置变了：光标所在的块，或选中的字和块（editor/page/focus.mjs）。工作台连同这个标签页的其他情况报给服务器，给 gallery status 用 */
  | ({ type: 'focus' } & PageFocus)
);

/**
 * 本地文件夹里 CSV、JSONL 的查看器交给顶栏的那一段（docs/folders.md「CSV and JSONL」，用户 2026-12-06：功能按钮放到顶栏、统计信息放「更多」底部）：
 * views 是 JSONL 的两个视图（记录、表格），tools 是搜索、筛选、排序、文件格式（on：开着，蓝色），facts 是「更多」菜单底部的一两行统计。
 * 点一个按钮发命令 data-tool（tool 是它的 id，anchor 是按钮在 iframe 里的位置，菜单和卡片在框顶它的下面开）。
 * 本地文件夹里的普通网页（MF-4）也用它：tools 是「预览宽度」（图标 width）和有报错时的「这个网页有 N 处报错」（图标 warn，badge 是数目），没有 views。
 * 纯文本页（MF-3）也用它：tools 只有「查找」，facts 是行数、大小、换行和编码；readOnly 是它只能看时的原因（顶栏「只读」的提示，能改时没有）；
 * Excel 工作簿页也用它：original 是留着改之前的那一份（「更多」里「另存一份改之前的…」，点了发 data-tool { tool: 'original' }），sheet 是正看着的工作表（转换为 CSV 时先勾它）；
 * Markdown 的原文降级页（A6）多一个 fallback（原因），tools 多一个「大纲」（图标 outline）
 */
export interface DataBar {
  views: DataTool[]; tools: DataTool[]; facts: string[]; readOnly?: string | null; original?: boolean; sheet?: string;
  /** 原文降级（A6）：Markdown 因 large、encoding、slow、heavy 不当作文档读，文档页就是它的原文；顶栏照源码视图画、没有视图开关 */ fallback?: string;
  /** 说这一栏的是文件的哪种视图（源码视图的文本页说 source、raw；文档视图不说）：换视图时工作台认得出挂着的会话是不是显示着的那一种（Topbar.tsx ownBar） */ face?: 'source' | 'raw';
  /** 普通网页的 <title> 能在这里改（hi-title：服务的标题查询说能改时才有）：「···」里有「修改网页标题」，面包屑原地变成改名框，按 Enter 发 retitle { value, from } */ title?: { editable: true };
  /**
   * JSON 显示着树的时候（0.5.2，text-view/json.mjs levels）：树展开到第几层（level：1 起的数，顶层的键是第 1 层；'all' 是全部展开）和
   * 全部展开要到第几层（deepest）。「···」里「复制路径」下面有「展开层级 ›」（JsonLevels.tsx），点了发 json-level { level } 或 { apply: true }
   */
  levels?: { level: number | 'all'; deepest: number };
  /** 搜索框开着（它在顶栏里、搜索按钮原来的位置：FindField.tsx）：没有就是关着 */ find?: BarFind;
  /** 顶栏里一个不出声的小记号，停上去或点一下，下面的小卡片把话说全（BarMark.tsx） */ mark?: BarMarkFacts;
}
/**
 * 顶栏里开着的搜索框（用户 2026-12-28：“csv的顶栏的搜索按钮，应该是和之前一样直接在顶栏上内嵌显示的搜索框”；CSV、JSONL、Excel 工作簿）。words 是页面认的字，
 * hint 是空着时的灰字，said 是找到几个（「64 行」「1/12」），steps：有「上一个」「下一个」（Excel；false 是这时没有可去的，淡着）；focus：页面请它拿焦点的时刻（ms，0 是不要）。
 * 框里的事发 data-tool { tool: 'search', find: { act: 'type' | 'enter' | 'next' | 'previous' | 'close', words?, back? } }：back 是焦点回到表格
 */
export interface BarFind { words: string; hint: string; said?: string; steps?: boolean; focus: number }
/**
 * 顶栏里的记号（用户 2026-12-28：“原文第 18 行解析失败”那一条不要占着表格的上面，“直接几个字，或一个图标就够了，显示在顶栏里面的”）：label 是图标旁的几个字，
 * short 是地方窄时只留的数目（没有就只留图标），words 是卡片里的整句；rows 是一行行的位置（label 第几行，detail 那里写的什么），点一行发
 * data-tool { tool: 'mark', row }；foot 是卡片底下的灰字
 */
export interface BarMarkFacts { label: string; short?: string; words: string; rows?: { label: string; detail?: string }[]; foot?: string }
/**
 * on：开着（蓝色：有筛选、排序、搜索的字，查找条开着，用户 2026-12-16 的「搜索按钮点击显示后变成蓝色的激活状态」）；
 * open：它在页面里开的菜单或卡片正开着（灰底，和工作台自己的菜单按钮开着时一样：topbar.css .menu-open；再按一下页面把它关上）
 */
export interface DataTool {
  id: string; label: string; icon: string; on?: boolean; open?: boolean; /** 图标旁的一小段字（普通网页的「报错」按钮：报错的数目，MF-4） */ badge?: string;
  /** 这时点不了（淡下去，不发 data-tool）：JSONL 的「记录」视图里，表格才有的筛选、排序、表格设置照样在原处；why 是提示的第二行，说为什么 */ disabled?: boolean; why?: string;
}

/**
 * 页面上的一个多维表格（侧栏列在这篇文档那一行下面，只有打开着的这一篇，docs/workbench.md「The sidebar」）：key 是块 id，没有块 id 的是「#<n>」（它是这篇里第几个多维表格）；
 * name 是页面按前面最近的标题（没有就用它第一个视图的名字，再没有叫「多维表格」）定好的，重名的后面带 2、3。点它发命令 database-full { key }
 */
export interface PageDatabase { key: string; name: string }

/** 读者在页面里的位置，各截到 200 字：光标在哪个块（id 为 null：文件里还没有它的 id），选中了什么字或哪些块 */
export interface PageFocus {
  /** line、column：文本页（代码、文本、数据的原文、Markdown 的源码，text-view/place.mjs）的光标，没有块；version：它的字是哪一版文件的（字节的哈希） */
  caret: { block: string | null; text: string; line?: number; column?: number; version?: string } | null;
  /** lines：文本页选中的行和列（结尾的列是最后一个字后面那一列）；version 同上；cells：Excel 工作簿页选中的格子（工作表名和 Excel 的写法 B12、B2:C5），text 是头几格的字，length 是选了几格 */
  selection: { kind: 'text' | 'blocks'; blocks: string[]; text: string; length?: number; lines?: { line: number; column: number; endLine: number; endColumn: number }; cells?: { sheet: string; range: string }; version?: string } | null;
}

/**
 * 要去的文档：target 是它的 slug，block 是块的 id；或者工作台的地址（hash），标题只有工作台知道。
 * folder：文档在另一个已登记的文件夹里（3e：页面块、卡片跨文件夹），是那个文件夹的项目 id（fp-<id>），target 是它的文件 id；
 * "" 是 home 工作区的文档；没有时是页面自己所在的那一个。
 * 或者文件夹里的一个文件（媒体查看 P7：Markdown 里指向图片、PDF、音视频的相对链接）：file 是它在文件夹里的路径（/ 分隔），folder 是那个文件夹的项目 id，
 * 工作台在它的文件视图里打开它
 */
export type PagePlace = { target: string; block?: string | null; folder?: string } | { hash: string } | { file: string; folder: string };

/** 读者在页面里的位置（页面给的，工作台只是记在历史上）：滚动位置、窗口顶上的块和它离窗口顶多远、光标所在的块和位置、开着的详情卡片 */
export interface PageSpot { x: number; y: number; [field: string]: unknown }

/** 报告页要告诉读者的一句话，用工作台的提示条显示；text 为空表示收起；room：这时页面底部的面板占到离框底多高（noticeRoom） */
/** download：可以存成文件的字（提示条带「下载成文件」；分屏 split-live 里没等到编辑权、没写进去的字，src/editor/page/split-follow.mjs） */
/**
 * unsaved：这句话说的是有修改没保存、在页面左下方的卡片上选。读者已经去了别的文档时，那张卡片不在眼前，工作台改说是哪一篇（ReportView.tsx sayUnsaved）：
 * count 是几处，clash 是因为文件里的同一处也改了，words 是里面有读者写的字（再打开那一篇时列在右下方；side 是 left 的在左下方：Excel 工作簿的，卡片原样回来）
 */
export interface Notice { text: string; tone?: 'info' | 'error'; hold?: number; room?: number; download?: { text: string; name: string }; unsaved?: Unsaved }
export interface Unsaved { count: number; clash: boolean; words: boolean; side?: 'left' }

export const isReportMessage = (data: unknown): data is ReportMessage =>
  !!data && typeof data === 'object' && (PROTOCOLS as string[]).includes((data as ReportMessage).protocol) && (data as ReportMessage).v === VERSION
  && typeof (data as ReportMessage).slug === 'string';
