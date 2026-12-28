import { said } from "../../shared/i18n/index.mjs";

// What a conversion loses (MF-18a; docs/folders.md "Converting"), as the dialog before a lossy one lists it: a converter counts
// what it cannot carry by a key of LOSSES ([key, n] pairs: ./documents.mjs, ./text.mjs), and the words are said here, one
// literal template each (the UI looks each up in its language: src/shared/i18n/en.mjs), in the order of this table. A key
// none of these names is said as "其他 n 处" (never left out: a loss not listed would be converted without a word).

const LOSSES = {
  // A page's own: its icon, description, look, style and script, and the notes kept beside it (src/server/document-lifecycle.mjs).
  icon: () => said("页面图标"),
  description: () => said("文档描述"),
  properties: (n) => said("属性 {0} 项", n),
  look: () => said("文档版式（字体、宽度）"),
  code: (n) => said("页面自带的样式或脚本 {0} 段", n),
  annotations: (n) => said("批注 {0} 条（留在原文件上）", n),
  // A Gallery document's blocks, as its Markdown writes them (src/transfer/read-view.mjs, each kind's `lost`).
  bookmark: (n) => said("网页书签 {0} 个（没有网页的图标和封面）", n),
  "highlight-icon": (n) => said("高亮块的图标 {0} 个（Markdown 只能写表情）", n),
  "highlight-vault": (n) => said("高亮块 {0} 个（Obsidian 库里写成提示块）", n),
  // (A callout is a Markdown file's as it is: `> [!WARNING]`, `> [!callout]`, 0.5.2; in an Obsidian vault one of no type is
  // Obsidian's callout of type callout, which Obsidian draws as a note: documents.mjs markdownLossCounts.)
  "callout-vault": (n) => said("提示块 {0} 个（Obsidian 里显示成 Callout）", n),
  columns: (n) => said("分栏 {0} 个（并排的写成先后）", n),
  database: (n) => said("多维表格 {0} 个（只留下表格，没有视图和列的设置）", n),
  dialog: (n) => said("详情卡片 {0} 个（挪到文档最后）", n),
  embed: (n) => said("嵌入 {0} 个（只留下地址）", n),
  chart: (n) => said("图表 {0} 个（只留下标题、说明和数据）", n),
  figure: (n) => said("图 {0} 个（只留下文字）", n),
  width: (n) => said("图片的宽度 {0} 处", n),
  installed: (n) => said("自定义块 {0} 个（只留下文字）", n),
  note: (n) => said("小字 {0} 段（成为普通段落）", n),
  sheets: (n) => said("选项卡区块 {0} 个（选项卡写成先后的几段）", n),
  merged: (n) => said("合并了单元格的表格 {0} 个", n),
  widget: (n) => said("整体块 {0} 个（只留下文字）", n),
  other: (n) => said("其他块 {0} 个（只能写成近似的样子）", n),
  looks: (n) => said("块的颜色、对齐或缩进 {0} 处", n),
  inked: (n) => said("{0} 个块里文字的颜色、底色或下划线", n),
  scripts: (n) => said("上标或下标 {0} 处", n),
  breaks: (n) => said("换行 {0} 处（Markdown 里写不出来：会和下一行连成一行，或分成两段）", n),
  "cell-breaks": (n) => said("表格单元格里的换行 {0} 处（成为空格）", n),
  misread: (n) => said("{0} 段文字在 Markdown 里会读成别的样子", n),
  // A Gallery document as plain text: what holds no formatting.
  headings: (n) => said("标题 {0} 个（成为普通的一行）", n),
  lists: (n) => said("列表 {0} 个（没有圆点、编号和勾选）", n),
  tables: (n) => said("表格 {0} 个（单元格用制表符隔开）", n),
  codes: (n) => said("代码块 {0} 个（没有语言和样式）", n),
  quotes: (n) => said("引用 {0} 段（成为普通段落）", n),
  rules: (n) => said("分隔线 {0} 条", n),
  images: (n) => said("图片 {0} 张（纯文本里放不下图片）", n),
  links: (n) => said("链接 {0} 个（只留下文字）", n),
  formats: (n) => said("加粗、斜体、代码等文字格式 {0} 处", n),
  blocks: (n) => said("其他块 {0} 个（只留下文字）", n),
  // A Markdown file as a Gallery document (the import's reading: src/transfer/import.mjs).
  front: (n) => said("开头属性（front matter）{0} 个", n),
  html: (n) => said("HTML {0} 处（只留下文字，或照近似的样子）", n),
  comments: (n) => said("HTML 注释 {0} 处", n),
  align: (n) => said("表格的列对齐 {0} 个表格", n),
  obsidian: (n) => said("双链、嵌入、==高亮==、%%注释%% 这类写法 {0} 处（照原样成为文字）", n),
  "file-links": (n) => said("指向文件的链接 {0} 个（只留下文字）", n),
  anchors: (n) => said("指向文档里位置的链接 {0} 个（跳不过去）", n),
  nested: (n) => said("嵌套的引用 {0} 处（并成一层）", n),
  math: (n) => said("画不出来的公式 {0} 个", n),
  pictures: (n) => said("找不到的图片 {0} 张", n),
  title: () => said("和 front matter 的 title 不同的一级标题"),
  indented: (n) => said("缩进写成的代码块 {0} 个（成为普通段落）", n),
  dropped: (n) => said("{0} 段文字没能带过来", n),
  // ./markdown-gallery.mjs: what the conversion on the Markdown page's view still says.
  "footnote-twice": (n) => said("重名的脚注定义 {0} 个（后面的改了名）", n),
  "front-kept-out": () => said("开头属性（front matter）里有 </script、<!-- 这类写法，没有带过来"),
  structure: (n) => said("结构有出入 {0} 处", n),
  "large-out": () => said("转换出的文档超过 2 MB，Gallery 会只读打开它"),
  // A CSV as a JSONL (MF-18b: ./data.mjs): the header's and the rows' shape.
  "csv-header-twice": (n) => said("重名的表头 {0} 个（后面的加了编号）", n),
  "csv-header-empty": (n) => said("空着的表头 {0} 个（用「列 N」做键）", n),
  "csv-ragged": (n) => said("格数和表头不一样的行 {0} 行（少的补成空字符串，多出的格用「列 N」做键）", n),
  "csv-header-only": () => said("只有表头、没有数据行（JSONL 里每行是一条记录，没有地方放表头）"),
  // A CSV as either: bytes that are no character of the encoding its table reads it in (src/server/document-lifecycle.mjs; src/formats/csv/ wordsIn).
  "csv-bytes": (n) => said("读不出来的字符 {0} 个（写成 �，和表格里显示的一样）", n),
  // A CSV as a workbook (./workbook.mjs): a formula column of Gallery's that is no formula of Excel's, by its name.
  "csv-formula-values": (n, names) => said("公式列「{0}」只留下算好的结果（Excel 里没有一样的公式）", names.join("、")),
  // A JSONL as a CSV (./data.mjs): what a table of text cannot hold.
  "json-nested": (n) => said("嵌套的对象或数组 {0} 个（写成一段 JSON 文字）", n),
  "json-keys": (n) => said("各行的键不一样：{0} 行缺一些列（缺的格是空的）", n),
  "json-numbers": (n) => said("数字 {0} 个（成为文字）", n),
  "json-bools": (n) => said("true、false {0} 个（成为文字）", n),
  "json-nulls": (n) => said("null {0} 个（成为空格子）", n),
  "header-guess": () => said("打开时认不出表头：第一行会被当成一行数据（要在表格里自己设成表头）"),
  // A JSON as a YAML, a YAML as a JSON (./config.mjs).
  "dup-keys": (n) => said("重复的键 {0} 处（只留下最后一个的值）", n),
  "yaml-comments": (n) => said("注释 {0} 处", n),
  "yaml-anchors": (n) => said("锚点和别名 {0} 处（别名展开成各自的内容）", n),
  "yaml-tags": (n) => said("标签 {0} 个", n),
  "yaml-docs": (n) => said("多个文档 {0} 个（写成一个数组，每个文档一项）", n),
  "yaml-keys": (n) => said("不是文字的键 {0} 个（写成文字）", n),
  "yaml-values": (n) => said("JSON 表示不了的值 {0} 个（.inf、.nan 写成 null，日期等写成文字）", n),
  // A plain text file as a Gallery document.
  spaces: (n) => said("行首、行尾和连续的空格或制表符 {0} 处（Gallery 文档里只显示一个空格）", n),
  blank: (n) => said("多余的空行 {0} 处", n),
  // Any conversion: what read back as the target's reader reads it is not what was meant (the check after each of MF-18b's).
  reread: (n) => said("{0} 处转换以后读回来和原文对不上", n),
};

/** The keys a converter counts by, in the order the dialog lists them. */
export const LOSS_KEYS = Object.freeze(Object.keys(LOSSES));

/** The words of a page's own icon lost: one the reader gave a Markdown file or a text beside it (meta.json's), converted into a Gallery document, whose icon is its header's (src/server/document-lifecycle.mjs convert). */
export const iconLost = () => LOSSES.icon();

/**
 * The words of `counts` ([key, n] pairs, a third the names of what is lost where its words say them, or a Map; a key twice adds up): said()'s objects in LOSSES' order, an unknown key's
 * as 其他 (never dropped).
 */
export function lossWords(counts) {
  const total = new Map();
  const named = new Map();
  for (const [key, n, names = []] of counts instanceof Map ? counts : counts ?? []) {
    if (!(n > 0)) continue;
    total.set(key, (total.get(key) ?? 0) + n);
    named.set(key, [...(named.get(key) ?? []), ...names]);
  }
  const known = LOSS_KEYS.filter((key) => total.has(key)).map((key) => LOSSES[key](total.get(key), named.get(key)));
  const unknown = [...total].filter(([key]) => !Object.hasOwn(LOSSES, key)).reduce((sum, [, n]) => sum + n, 0);
  return unknown ? [...known, said("其他 {0} 处", unknown)] : known;
}
