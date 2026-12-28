/**
 * 工作台的领域模型：侧栏的栏（文件夹、扩展、旧版工作区那一栏的迁移卡片）、文件夹里的文档、自定义页、回收区。
 * 文档正文完全归文档页自己的编辑器管理；工作台只管“有哪些、怎么排、当前打开哪一份”。
 */

/** 文件夹里的一篇文档（侧栏读到的那一层，或单独读到的：store.ts learnFolderDocs） */
export interface Report {
  /** 条目：~fp-<文件夹 id>/<文件 id> */
  slug: string;
  /** 文件名去掉扩展名 */
  title: string;
  description: string;
  type?: string;
  /** 页面图标：表情或图标页签的图标（文件夹的 meta.json 记着的） */
  icon?: string;
  /** 字体与布局（顶栏「更多」里选）：这份文档显示的样子；默认的那几项不写，全是默认时没有 */
  look?: DocLook;
  /** 文件夹里的文档（docs/folders.md）：kind 是 folder */
  kind?: 'folder';
  /** 它所在文件夹的 id（fp- 加文件夹 id，26 位） */
  workspace?: string;
  /** name 是文件名（带扩展名），rel 是它在文件夹里的相对路径（/ 分隔），format 是格式（gallery-html、markdown……） */
  name?: string;
  rel?: string;
  format?: string;
  /** 超过 2 MB 的 Gallery 文档：只读打开（顶栏的「只读」） */
  large?: boolean;
  /** 侧栏不列它（A3：按路径打开的、隐藏的格式新建的）：原因和决定它的那一段路径，底部说一次、顶栏「···」底部查得到（features/report/DocNotice.tsx） */
  unlisted?: string;
  unlistedAt?: string;
  /** 单独打开的文件（2b）的页面要过它旁边的文件、被挡住了（FA4，服务器的 loose-refused.mjs）：底部说一次、顶栏「···」底部查得到，带「添加所在的文件夹」（features/report/DocNotice.tsx） */
  looseBlocked?: boolean;
}

/**
 * 侧栏的一栏（shared/outline-shape.mjs）：folder 是一个文件夹的栏，extension 是扩展提供的栏。id 是 docs 的那一栏是服务器留着的旧版「文档」栏，
 * 和 0.5.0 之前读者建的栏一样不画。title 是读者起的名字，有就用它
 */
/** 侧栏的一栏（workbench.json，shared/outline.mjs）。workspace：旧版工作区的栏（服务按迁移的发现答，侧栏在这里画它的迁移那一节，5a-G），不是一栏 */
export interface Column { id: string; title?: string; extension?: string; folder?: string; workspace?: string }

/**
 * 本地文件夹（docs/folders.md）：侧栏的一栏（Column.folder 是它的 id，fp- 加文件夹 id），name 是文件夹的名字，root 是它的路径，
 * there：现在找得到这个文件夹（外接盘拔了时是 false，栏里说一声）
 */
/** loose：单独打开的文件（2b：不在任何添加的文件夹里，gallery open/new 它的路径时单独登记），它的完整路径和格式；侧栏放在「单独打开的文件」里，不是一栏 */
/** isDefault：这是默认文件夹「我的文档」（阶段 3c）：name 换成界面语言的「我的文档」，文件夹本来的名字在 root 里 */
/** collection：迁移建了合集的文件夹登记了、侧栏里不显示这一栏（定稿 9.7 第 8 条，4a-2），值是那个合集的 id；「添加文件夹…」加同一个路径时去掉 */
export interface FolderInfo { name: string; root: string; there: boolean; replaced?: boolean; loose?: { file: string; format: string }; isDefault?: boolean; collection?: string }
/**
 * 服务器说的默认文件夹这类事实（阶段 3c，docs/folders.md「One entry」）：internal：旧的工作区运行在 Gallery 自己的数据目录里
 * （没有文档，「默认文档」那一栏不显示）；default：默认文件夹（root；id 是登记着时它的 fp- 编号；old：那里是旧版 Gallery 的布局、还没迁移，侧栏底下一行淡淡的提示）
 */
export interface UnifiedFacts { internal: boolean; default: { root: string; id: string | null; old?: { workspace: boolean; documents: number } } | null }
/**
 * 本地文件夹的一层（GET /~fp-<文件夹 id>/__gallery/folder/tree?dir=）：里面的文件夹（在前）和文档，都已经按名字排好。
 * 一个文件夹的 icon 是它在 Gallery 数据目录 meta.json 的 dirs 里的图标（表情、图标页签的图标；按它的相对路径记，用户 2026-12-06），没设就没有
 */
/**
 * paired：这个文件夹是旁边同名页面的子页面文件夹（方案.md 和 方案/，docs/folders.md「Subpages」，shared/subpages.mjs），服务器照旧把它留在
 * 这一层里；count 只有它带：里面（各层）有几篇侧栏列出的文档（assets/ 里的不算），空的那一页没有展开箭头。别的文件夹没有 count（0.5.2 起
 * 收着时右边不再写数字，用户 2026-12-21）。partial：它下面有没读到的文件夹（①，docs/folders.md「What a read did not reach」）。
 * 还不知道里面有没有文档的文件夹也是这样普通的一项（0.5.4，docs/folders.md「A level from its names」）
 */
export interface FolderEntryDir { name: string; path: string; icon?: string; count?: number; paired?: boolean; partial?: boolean }
/** 本地文件夹里的一篇文档：icon 是它在 Gallery 数据目录 meta.json 里的图标（表情、图标页签的图标，或文件夹状态目录里的图 assets/icon-…），没设就没有 */
/** large：超过 2 MB 的 Gallery 文档（只读打开，顶栏有「只读」，和旧版文档一样） */
/**
 * 文件夹里的一篇文档（folder/tree 的一层、folder/doc、folder/locate、folder/new 答的）。unlisted：侧栏不列它的原因（A3，按路径打开的、
 * 文件夹设置不显示的格式、收起来的迁移留下的旧资料：服务器的 folder-runtime.mjs unlistedOf，"vcs" "dot" "dependency" "gitignore" "exclude" "file" "open" "unknown" "hidden" "leftover"），
 * unlistedAt：决定它的那一段路径（.claude、node_modules、logs……）。kids：这一页旁边有同名的子页面文件夹（folder/tree 的一层才有）：dir 是那个
 * 文件夹的路径，count 是它那一行的 count（0：空的，或 Gallery 建的还没放东西的）；folders：count 是 0 时，它里面侧栏列出的文件夹有几个（在这一页下面
 * 新建的文件夹，S3：有就照样有展开箭头）；partial：那个文件夹下面有没读到的（①），count 只是读到的
 */
export interface FolderEntryDoc { id: string; name: string; path: string; format: string; icon?: string; large?: boolean; unlisted?: string; unlistedAt?: string; looseBlocked?: boolean; kids?: { dir: string; count: number; folders?: number; partial?: boolean } }
/**
 * 列着、还没有文件 id 的一篇（0.5.4），也没有自己的图标：先按名字列出来的（docs/folders.md「A level from its names」：过一会儿这一层重新读到时就有 id 了），
 * 和文件很多的文件夹里还没用到的 JSON、YAML、文本（「Files used」：用到才登记，light）。打开、改名、换图标、移动……时按路径登记（folder/locate），开它的菜单不登记
 */
export interface FolderNamedDoc { id?: undefined; name: string; path: string; format: string; icon?: undefined; large?: undefined; kids?: FolderEntryDoc['kids']; light?: boolean }
/** 没读到一个文件夹的原因（①，src/server/folder-scan.mjs gaps）：budget 文件夹没有尽头（套得太深或者太多，点开照样读，侧栏不说），denied 没有权限，offline 根不在，changed 读的时候没了，io 别的读错，cancelled 停了 */
export type FolderGapReason = 'budget' | 'denied' | 'offline' | 'changed' | 'io' | 'cancelled';
/** 没读到的一个文件夹：相对路径和原因；说的时候分两种（src/shared/tree-rows.mjs gapKind），各有几个、最多列 200 个（folder-scan.mjs gapsListed） */
export interface UnreadFolder { path: string; reason: FolderGapReason }
export type GapKind = 'denied' | 'other';
export type UnreadFolders = Partial<Record<GapKind, { count: number; gaps: UnreadFolder[] }>>;
/**
 * 一层（和它下面）读到了多少（①，folder/tree 的 coverage，src/server/folder-scan.mjs coverageOf）：running 第一遍还在读，complete 都读到了，
 * partial 有没读到的文件夹：count 几个，reasons 每种原因几个，gaps 最浅的前 20 个（路径和原因）；cut 其中有 budget 的。
 * ③（docs/folders.md「Scanning」）：direct 是这一层自己：pending 还没读到（排着或在读，答的是登记表里有的），failed 读失败了（reason 说为什么）；
 * 读到了就没有这一项。unresolved：第一遍还在读时，这一层下面还有几个文件夹没读到
 */
export interface FolderCoverage { state: 'running' | 'complete' | 'partial' | 'unknown'; cut?: boolean; count?: number; reasons?: Partial<Record<FolderGapReason, number>>; gaps?: UnreadFolder[]; direct?: 'pending' | 'failed'; reason?: FolderGapReason; unresolved?: number }
/** pending：文件夹第一遍还没读完（C1，docs/folders.md「Scanning」）；哪一层变了服务器就说（folder <id> … dirs:），再读那一层 */
/**
 * unsettled（0.5.4，docs/folders.md「A level from its names」）：这一层里有先当普通行列出来、后来知道是空的文件夹，服务器等每个窗口都说没人在用这一层
 * （state/levelRest.ts）再一次撤掉
 */
/** subpages：false 是这个文件夹的设置关了「同名文件夹作为子页面」（页面那一行没有 ＋、不能拖进中间，docs/folders.md「Subpages」） */
/** coverage：这一层和它下面读到了多少（①；旧的服务器不给） */
/**
 * extras：只有第一层（根）给（0.5.2，排查记录 1.3，docs/folders.md「Other files」）：全部文件能不能额外列出「文档」不列的东西，yes 有，no 没有（而且每个文件夹都读到了），
 * unknown 还不知道（第一遍还在读，或有没读到的文件夹，又还没找到）；栏底的「其他文件」在 yes 和 unknown 时出现
 */
export type FolderExtras = 'yes' | 'no' | 'unknown';
/**
 * 分页读的一层（0.5.2 文件树 ⑤，GET folder/level，src/shared/tree-rows.mjs mergeLevelPage）：version 是这一层的版本，total 一共几行，rows 按位置放读到的行
 * （没读到的位置是空的），loaded 读到了几行，seq 定下这个版本的那次请求的号。一次答全的（不超过 300 行）没有它，和原来一样
 */
export interface LevelPages { version: string; total: number; rows: ({ kind: 'dir' | 'doc' | 'file'; item: unknown } | undefined)[]; loaded: number; seq: number }
export interface FolderLevel { folders: FolderEntryDir[]; documents: (FolderEntryDoc | FolderNamedDoc)[]; files?: { name: string; path: string; link?: boolean; format?: string }[]; pending?: boolean; unsettled?: boolean; subpages?: false; coverage?: FolderCoverage; extras?: FolderExtras; pages?: LevelPages }

/**
 * 扩展提供的栏里的一个条目（扩展的 sidebar.json，shared/extension-sidebar.mjs）：id 在扩展自己的文件里不重复；有 url 的点开在右边显示，
 * 没有 url 的只用来收下级（点它展开或收起）
 */
export interface ExtensionEntry { id: string; title: string; icon?: string; url?: string; children?: ExtensionEntry[] }
/**
 * 一个扩展提供的栏（工作区的 extensions/<id>/sidebar.json）：栏的名字、图标和条目都是扩展的；文件读不出来时 error 说原因（服务器的 said()：
 * message 是中文，text 和 values 是模板和它的值），条目是空的，栏里只显示一行
 */
/** 扩展的一栏：id 是它的来源，sidebar.json 的是扩展 id，扩展程序写的 columns/<栏目>.json 是「扩展 id:栏目」，带 owner（扩展 id）和 column（栏目 id） */
export interface ExtensionMeta { id: string; file?: string; revision?: string; title: string; icon?: string; entries: ExtensionEntry[]; count: number; error?: { message?: string; text?: string; values?: unknown[] }; owner?: string; column?: string }

/** 文档的字体与布局（src/shared/document-look.mjs）：字体、字体大小（正文的像素，13 到 31；15、16、18 写成 small、默认、large）、正文间距、正文宽度，默认的那几项不写 */
export interface DocLook { font?: 'serif' | 'mixed'; size?: string; spacing?: 'compact' | 'loose'; width?: 'narrow' | 'wide'; full?: 'full'; tables?: 'wide'; databases?: 'wide' }

/** 自定义块的清单和内置块的名字：两种语言，界面用哪种显示哪种 */
export interface BothLanguages { zh: string; en: string }
/** 设置 › 组件列表里的一个自定义块（src/shared/component-catalog.mjs packageStates）；清单读不出来时 name、description、places、needs 为 null */
export interface PackageSetting {
  id: string;
  version: string | null;
  name: BothLanguages | null;
  description: BothLanguages | null;
  state: 'normal' | 'hidden' | 'disabled' | 'broken';
  /** 它自己没有加载的原因 */
  reason: BothLanguages | null;
  /** 有没有能用的模板：没有的，菜单放不进去 */
  template: boolean;
  /** 清单的 places：能放在文档里、自定义页上 */
  places: ('document' | 'page')[] | null;
  /** 清单的 needs：workspace、tables、net:<域名> */
  needs: string[] | null;
  hidden: boolean;
  shown: boolean;
  disabled: boolean;
  /** 总开关关着（gallery.json 的 components.unlisted；清单写了 listed: false 的块，没有写进 components.listed 就关着）：没有哪个菜单和卡片库提供它，Agent 的 gallery page add 也拒绝它，已经写好的块照常显示 */
  unlisted: boolean;
  /** 清单的 listed：false 是 Gallery 默认不在菜单里提供、用户打开才有的块 */
  listedByDefault: boolean;
  /** 读者允许它访问的网站（needs 里 net: 的那些里允许了的，gallery.json 的 components.net）：全都允许了，「允许联网」才开着 */
  allowed: string[];
  /** 「在文档菜单里显示」开着没有（inDocumentMenus，不看停用） */
  menu: boolean;
  /** Gallery 自带的块：这份副本添加后改过，Gallery 有更新的版本（这里是它的版本号）也不会换上；其余是 null */
  newer: string | null;
  /** Gallery 自带的块：gallery block add 要写的名字（Gallery 风格的只写名字，别的包写 id） */
  addAs?: string;
  /** 它所在的块包（id 的 scope） */
  pack: string;
}
/** 设置 › 组件列表里的一个块包（shared/block-packs.mjs workspacePacks）：一个 scope，有 pack.json 的是装进来的或自带的，没有的就是工作区自己的块 */
export interface PackSetting {
  id: string;
  name: BothLanguages;
  description: BothLanguages | null;
  version: string | null;
  author: string | null;
  homepage: string | null;
  /** pack.json 写的表情或一两个字；没有就用自定义块的图标 */
  icon: string | null;
  /** default：默认块包（local/，Agent 没指定块包时块放在这里，总排第一）；official：Gallery 自带的；installed：装进来的；own：工作区里写的块（没有 pack.json） */
  kind: 'default' | 'official' | 'installed' | 'own';
  /** pack.json 读不出来的原因 */
  problem: BothLanguages | null;
  /** 有几个块 */
  blocks: number;
  /** 这个块包的开关（gallery.json 的 components.packs）：关着的包，它的块都不在菜单和卡片库里，Agent 也不用它们放新的 */
  enabled: boolean;
  /** 装上后改过的块（和 pack.json） */
  changed: string[];
  /** Gallery 自带的包改过了，Gallery 又有了更新的版本：它的版本号；其余是 null */
  newer: string | null;
}
/** 设置 › 组件列表里的一个内置块（src/server/component-settings.mjs） */
export interface BlockSetting {
  id: string;
  name: BothLanguages;
  /** 它在 "/" 菜单里那一行的图标（SVG 字符串，服务器给的；分区是「组成新分区」那张） */
  icon: string;
  hidden: boolean;
  hideable: boolean;
}
export interface ComponentSettings {
  stamp: string;
  packages: PackageSetting[];
  packs: PackSetting[];
  /** 自定义块的图标（SVG 字符串，服务器给的：一张卡片，上面三条线；每个自定义块都用它） */
  packageIcon: string;
  blocks: BlockSetting[];
  /** gallery.json 读不出来的原因：有的话开关都按不动 */
  problem: BothLanguages | null;
}

/**
 * 侧栏的目录：
 * - groups：侧栏的栏，顺序就是侧栏里的顺序，存在用户级的 workbench.json（shared/outline.mjs appOutlineAndFile）。
 * - favorites：这台浏览器自己的收藏（文件夹里的文档的条目），存在 localStorage；gallery favorite 和各个浏览器共用的那一份在服务器上，读到时合并（shared/favorite-merge.mjs）。
 */
export interface WorkspaceMeta {
  favorites: string[];
  groups: Column[];
}

/**
 * 自定义页（工作区的 pages/<slug>/，src/shared/pages.mjs）：Agent 写的页面（任意 HTML，卡片画布只是一种写法），在侧栏头部和「新建」「搜索」
 * 排在一起，地址 #@<slug>。标题、图标和下面两样来自它的 page.json；没有哪一页因为 slug 特殊（首页也是一样的页）
 */
export interface PageMeta {
  slug: string;
  title: string;
  icon: string | null;
  /** 有默认卡片（page.json 的 defaultCards，默认首页有）：菜单里有「恢复默认卡片」 */
  defaultCards?: boolean;
  /** 第一次打开时顶上有说明（page.json 的 hint） */
  hint?: boolean;
}

/**
 * 回收区条目：kind 是删掉的是自定义页（page：它在侧栏头部的位置留着，恢复时回到原处），或文件夹里的一篇文档（folder-doc）、一个文件夹（folder-dir）、
 * 一个不是文档的普通文件（folder-file：「全部文件」里的图片、PDF 这类，Gallery 没有登记它）、一个页面连同它的子页面文件夹（folder-page，docs/folders.md「Subpages」）：
 * 它们在那个文件夹自己的回收区里（Gallery 的数据目录），folder 是它的 id，path 是原来的位置
 */
export interface TrashEntry {
  id: string;
  kind: 'page' | 'folder-doc' | 'folder-dir' | 'folder-file' | 'folder-page';
  folder?: string;
  path?: string;
  /** 它的文件夹不在侧栏里了（移除这一栏，或重新添加时换下来的那个）：removed，那个位置现在登记的是另一个文件夹：replaced；恢复要先把文件夹添加回来 */
  away?: 'removed' | 'replaced';
  /** away 时它的文件夹最后的名字和位置（服务器知道的话） */
  folderName?: string;
  folderRoot?: string;
  slug: string;
  title: string;
  parent: string;
  index: number;
  at: number;
}

/**
 * 合集（3b，docs/folders.md「Collections」，src/server/collections.mjs）：读者自己的一份组织，只放引用。一条文档引用按文件 id 指向一个添加的文件夹里的文件
 * （entry 是它在侧栏里的键 ~fp-<文件夹 id>/<文件 id>，打开、改名都和文件夹里的那一行一样走）；文件不在了（删了、在回收站、文件夹移除了或不在）时
 * missing，why 说为什么，name、path 是最后知道的。子合集（kind coll，2026-12-13 起代替分组：用户「合集本来就是可以变成子合集的，不然又多了一个什么分组概念」；
 * 以前的分组读出来就是子合集）和合集一样有名字、默认新建位置、引用了几个文件，children 是它自己的各项。两种都能有子项。key 是它在合集里的键（文档引用的文件 id，子合集的 id）
 */
export type CollectionItem =
  | { kind: 'doc'; key: string; file: string; folder: string | null; path: string | null; name: string; format?: string | null; icon?: string; entry?: string; missing?: boolean; why?: 'gone' | 'trashed' | 'folder' | 'away'; native?: string; children: CollectionItem[] }
  | { kind: 'coll'; key: string; id: string; title: string; home?: CollectionHome; count: number; children: CollectionItem[] };
/** 合集的默认新建位置：哪个文件夹（fp-…）里的哪个文件夹（"" 是根），ok：现在还能在那里新建（why：folder 文件夹从侧栏移除了，away 找不到，dir 里面那个文件夹没了） */
export interface CollectionHome { folder: string; dir: string; name: string | null; ok: boolean; why?: 'folder' | 'away' | 'dir' }
/** 一个合集：名字、默认新建位置（记住了才有）、引用了几个文件（各层的）、各项 */
export interface CollectionInfo { id: string; title: string; home?: CollectionHome; count: number; items: CollectionItem[] }
/** 缺失的引用可能是哪个文件（GET collections?candidates=）：同一个 inode、Native ID 或内容的、在添加的文件夹里的文件 */
export interface CollectionCandidate { file: string; folder: string | null; path: string; name: string; why: string[]; created: string | null }

/**
 * 迁移卡片（4a-2，docs/folders.md「The migration card」，src/migrations/card.mjs）：GET /__gallery/workspace/migration 的回答。found 是按名字找到的旧版内容
 * （不读文档的内容），migrations 是 gallery migrate 写的状态文件（最新的在前，被新计划代替的不在里面），卡片只读它们；card 是卡片自己的那份：
 * later（点过「稍后」的旧版内容的路径，它们的提示不再出现），seen（收起过的迁移和收起时它的状态：同一个状态不再自动弹出）
 */
export type MigrationStatus = 'planned' | 'running' | 'paused' | 'failed' | 'done' | 'superseded';
export type MigrationStep = 'plan' | 'backup' | 'stage' | 'verify' | 'commit' | 'keep';
export interface MigrationNote { code: string; problem?: string; why?: string[]; from?: string; chars?: string; caseOf?: string; renamed?: { from: string; to: string }[]; files?: string[]; count?: number }
/** subpage：旧侧栏里嵌套在别的文档下面，迁成父页面旁边同名文件夹里的子页面（卡片上的新文件连文件夹一起写） */
export interface MigrationDoc { key: string; title: string; icon: string | null; from: string | null; to: string | null; state: 'err' | 'warn' | 'ok'; notes: MigrationNote[]; subpage?: boolean }
export interface MigrationSource {
  root: string; kind: 'workspace' | 'folder' | 'document'; name: string; default: boolean; register: string | null;
  folder: { id: string | null; root: string | null } | null; workspaceId: string | null;
  /** 这处来源的工作区被认作的每一个 id（真实路径的，和经联接、符号链接登记的那种写法的；4a-2 安全评审 H1） */
  workspaceIds?: string[];
  /** 旧侧栏里嵌套着的、迁成子页面的几篇（放进父页面旁边同名的文件夹；src/migrations/plan.mjs） */
  subpages: number;
  problems: { code: string; folders: string[] }[]; documents: number;
  /** 不带过来的全局东西（不是默认工作区的：自定义块包、自定义页、扩展、写作偏好、联网块的密钥；Gallery 自带的块包和内部记录不在里面，命令行 --status 才列） */
  notTaken?: { what: string; name: string }[];
}
/**
 * 完成的迁移卡片上要的：做出了什么（文件夹，几篇成了子页面）和「迁移报告」那一行的几个数；报告本身在 gallery migrate --status 里（用户 2026-12-10：卡片里展开的报告是密密麻麻的大段文字）。
 * backupOnly 是只在备份里的一共几项（--clear 以后就没有了；复制的话先让 Agent 列出来），backupOnlyShown 是卡片上说的几项、notTaken 是其中没带过来的几样（Gallery 自带的块包和内部记录不算）
 */
export interface MigrationResult {
  documents: number; notMigrated: number; renamed: number; assetsRenamed: number; left: number;
  /** subpages：这一栏的旧侧栏嵌套迁成了几篇子页面 */
  folders: { root: string | null; id: string | null; register: string | null; subpages: number }[];
  subpages: number;
  backup: string | null;
  /** 历史版本：迁过去的、转不成新格式只在备份里的 */
  history: { kept: number; dropped: number } | null;
  backupOnly: number; backupOnlyShown: number; notTaken: number;
}
/** 挡着计划的（code：problems 工作区里有文档迁不了，holds-folder、in-folder 和已添加的文件夹重叠，backup-place 备份的位置，in-commit 另一个迁移正在提交，id 是它） */
export interface MigrationBlocker { code: string; id: string | null; root: string | null; documents: MigrationProblemDoc[]; folders: string[]; message: string | null }
export interface MigrationProblemDoc { html: string; title: string | null; problem: string | null }
/** 引擎说的下一步（store.mjs nextOf）：confirm 等用户同意，wait 正在跑，resume 处理好再 --run（id 是要跑的那个，in-commit 时是另一个迁移），replan 重新出计划，none 没有 */
export interface MigrationNext { action: 'confirm' | 'wait' | 'resume' | 'replan' | 'none'; id: string | null }
export interface Migration {
  id: string; status: MigrationStatus; step: MigrationStep; created: string | null; updated: string | null;
  sources: MigrationSource[];
  counts: { documents: number; migrating: number; notMigrated: number; assets: number; history: number; annotations: number; pages: number; links: number };
  docs: MigrationDoc[]; more: number; plain: number; skipped: { path: string; reason: string }[];
  backup: { root: string | null; same: boolean; chosen: boolean; bytes: number; staging: number; files: number; free: number | null; cleared: string | null } | null;
  blocked: MigrationBlocker | null;
  blockers: MigrationBlocker[];
  next: MigrationNext;
  /** 计划是谁出的：workbench 是卡片的「开始迁移」，null 是 gallery migrate */
  by: 'workbench' | null;
  /** by：workbench 是卡片的「开始迁移」让服务执行的，null 是 gallery migrate --run */
  owner: { via: 'server' | 'command'; started: string | null; alive: boolean; by: 'workbench' | null } | null;
  progress: { step: string | null; done: number; count: number; doc: string | null } | null;
  reason: { code: string; message: string; files: string[]; id: string | null; documents: MigrationProblemDoc[]; folders: string[] } | null;
  result: MigrationResult | null;
  places: { data: string | null; assets: string | null } | null;
}
export interface MigrationFound {
  workspaces: { root: string; ws: string; name: string; documents: number; default: boolean }[];
  defaultFolder: { root: string; documents: number } | null;
  folders: { id: string; root: string; documents: number }[];
  total: number;
}
export interface MigrationCardState { later: { at: string | null; roots: string[] } | null; seen: Record<string, MigrationStatus> }
/**
 * 收藏里一篇本地文件夹的文档（3f，GET favorites，src/server/favorite-files.mjs）：entry 是存着的条目（~fp-<文件夹 id>/<文件 id>），key 是它的文件现在的条目
 * （跨文件夹移过、记录并进了另一条时和 entry 不同；缺失的就是 entry）；file 是它现在的文件 id，merged 是并进它的旧 id；folder、path、name 是它在哪、叫什么
 * （缺失的是上次知道的）；missing、why 和合集里缺失的引用一样（gone 不在了，trashed 在回收站，folder 文件夹从侧栏移除了，away 找不到文件夹）
 */
export interface FavoriteFile { entry: string; key: string; file: string; folder: string | null; path: string | null; name: string; format?: string | null; icon?: string; large?: boolean; missing?: boolean; why?: 'gone' | 'trashed' | 'folder' | 'away'; merged?: string[] }
/**
 * 窗口的标签开着的一篇文件夹文档现在怎样（GET resolve，src/server/favorite-files.mjs resolvedEntries；state/tabFiles.ts）：和收藏的一篇一样说，
 * 侧栏不列它时（A3：按路径打开的）再带上为什么
 */
export interface TabFile extends FavoriteFile { unlisted?: string; unlistedAt?: string }
