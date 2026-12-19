import { can } from '../session/sessionStore';
import { bindPane, focusedPane, waitForPane } from '../session/panes';

/**
 * 地址里的行（gallery open <文件> --line 40-45，CLI 给用户的地址：#~fp-…/<链接>?line=40-45，源码、原文视图在 ?view= 后面接 &line=）：
 * 一份文本页的文档（代码、文本、JSON、YAML，大 Markdown 的原文页，CSV、JSONL 的原文，普通网页的源码）打开以后请页面把这几行放在窗口顶上并选中
 * （会话命令 reveal-line，editor/page/text-view/index.mjs）。带块的地址（#…/<块 id>）是另一回事，navigation.ts 的 revealBlock。
 * 地址是一次性的：定位完地址栏换成这份文档的链接（和块的地址一样）。
 * Excel 工作簿的格子（gallery open <文件.xlsx> --cell 销售!B12：#~fp-…/<链接>?at=销售!B12）走同一条路：工作簿页（sheet-view）答 reveal-cell，
 * 显示那张表并选中那个格子（页面自己会说工作表不存在、行或列隐藏了）。
 */
export interface LineSpan { line: number; endLine: number }
/** 工作簿页的格子：表名和格子（销售!B12、'成本 & 费用'!C3，或只有 B12：现在显示的那张表），页面 sheet-view/map.mjs 的 parseAt 读它 */
export interface CellAt { at: string }

/**
 * 这份文档连上以后请它定位到行（页面画好才定位：文本页的会话连上、不在重新载入、答得了 reveal-line）。等的是答得了命令的会话：同一份文档换视图
 * （CSV 的表格换成它的原文）时，旧页的会话还连着、slug 一样，它答不了，不能拿它当数；等到 8 秒还没有（页面没有这个命令：编辑页、数据页）就算了，
 * 什么都不动，返回 false
 */
export async function revealLine(slug: string, span: LineSpan | CellAt): Promise<boolean> {
  const pane = focusedPane(); // 打开它的那一栏（SV8：等的时候读者点进了分屏的另一栏，定位的还是这一栏）
  const command = 'at' in span ? 'reveal-cell' : 'reveal-line';
  if (!(await waitForPane(pane, s => s.slug === slug && can(command, s) && !s.reloading, 8000))) return false;
  const reply = await bindPane(pane).command(command, 'at' in span ? { at: span.at } : { line: span.line, endLine: span.endLine });
  return reply?.ok !== false;
}
