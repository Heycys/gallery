import { t } from '../../../shared/i18n/index.mjs';
import { placeIn } from '../../../shared/reading-place.mjs';
import { TEXT_INLINE_LIMIT } from '../../../shared/text-tiers.mjs';
import { projectItem } from '../../../shared/workspace-address.mjs';
import { toast } from '../components/Toast';
import { createStore } from '../lib/store';
import { command, sessionStore } from '../session/sessionStore';
import { paneFrame } from '../session/frames';
import { facesOf, navStore, openReport } from './navigation';
import { takeRefused } from './handoff';
import { leftPage } from './recall';
import { closeSide, pairedSourcePane } from './splitNav';
import { splitStore } from './split';
import { identityOf, tabKey, type TabFace, type TabTarget } from './tabs';

/**
 * 文档的源码、原文视图（A5，docs/workbench.md「Source view」；服务端 src/server/folder-source.mjs）：同一个标签里换视图。
 * - 进去都从顶栏的「更多 › 切换为源码视图」（用户 2026-12-16：源码、原文按钮不放在顶栏，统一叫「切换为源码视图」）：Markdown、两种 HTML 是 source，
 *   CSV、JSONL 是 raw（以前叫原文），JSON 是页面里的文本（它的「树」「文本」两个按钮不要了：树是文档视图，文本就是源码视图，enterSource）。
 *   在源码视图里顶栏才有一个「源码 ×」（features/topbar/SourceFace.tsx），点它回到进来之前的那个视图，「更多」里同一处是「退出源码视图」。
 * - 换过去时读者的位置跟着：文档视图窗口顶上的块（reading-place.mjs placeIn 的 top.id）交给源码页（它照块和行的对照表放到那一行），
 *   源码页窗口顶上那一行落在的块交给文档页（它的 top：那个块在窗口顶上），误差不超过一块；对不上（没有块 id、表还没读到）时各回各的地方。
 *   交接走 recall.ts 的 leftPage（报告区载入那一页时交给它的 iframe），所以和别的回访一样。
 *   CSV、JSONL 从表格换到原文（A7）：交过去的是数据页报的那条记录（__galleryViewNow().record：选中的行、按过的记录，或窗口顶上那一行），
 *   原文页问服务端它在文件里的哪几行（src/server/folder-data-raw.mjs），放到顶上，选中的整条选中；回到表格各回各的地方。
 * - 换视图先交接（B2，state/handoff.ts）：离开的页面交出还在等的修改，在途的等它写进（最多 5 秒）；有卡片没定、字哪里都没留下、页面没回答时不换，
 *   提示条说为什么；字只留在这台电脑上时换过去只读并说明（state/doc-sessions.ts）。
 * - 从文档视图换过去时，它的页面先交出还在等的修改（交接，再加 navigation.ts goTo 里的 leaveReport，B1 的回执）。没写进文件、留在这台电脑上的字
 *   （stored、held，或者页面没及时回答、后来才存下的），由源码页自己说：它看浏览器里这份文档的崩溃缓冲，顶上一行“回到文档视图会把它们写进文件”，
 *   直到它们写进去（src/editor/page/text-view/unwritten.mjs）；这样从地址、后退前进、刷新进来的也一样。源码页停着时没有谁写它们，所以不说“会自己刷新”。
 *   既没写进文件、浏览器也没能留下的（unstored，编辑页存不进浏览器），换的时候提示一句（goTo，faceLeft）。
 * - 复制内容、保存一份副本… 拿的是文件现在的字节：源码页说还有没写进去的字（会话的 unwritten）时，提示里说一句。
 * - 复制内容（1 MB 以内进剪贴板）和保存一份副本…都按字节读原文件（source-raw），不经过页面。
 */

/** 显示着的那一页的窗口（报告区的 iframe 和工作台同源） */
const shownWindow = () => paneFrame()?.contentWindow ?? null;

/** 换视图时交给下一页的位置：文档 → 源码是文档顶上的块，源码 → 文档是源码顶上那一行落在的块；读不出来时 null */
function handedPlace(face: TabFace | null) {
  try {
    const win = shownWindow() as (Window & { __galleryViewNow?: () => unknown }) | null;
    if (!win) return null;
    if (face) {
      // 表格 → 原文（A7）：数据页报出的那条记录（选中的、按过的，或窗口顶上的；编号和字节的哈希，不是排序后的行号），原文页按它在文件里的行放到顶上
      const record = (win.__galleryViewNow?.() as { record?: unknown } | undefined)?.record;
      if (face === 'raw' && record && typeof record === 'object') return { x: 0, y: 0, top: null, from: 'document', record };
      const top = placeIn(win).top;
      return typeof top?.id === 'string' && top.id ? { x: 0, y: 0, top: null, from: 'document', block: top.id } : null;
    }
    const now = win.__galleryViewNow?.() as { block?: unknown } | undefined;
    return typeof now?.block === 'string' && now.block ? { x: 0, y: 0, top: { path: [], id: now.block, at: 0 } } : null;
  } catch {
    return null;
  }
}

/**
 * 打开着的文档换成视图 face（null：文档视图）。它的格式没有这个视图、打开着的不是文档时 false。
 * 文档视图的回执（B1）怎么说，见上（goTo、源码页）。分屏时另一栏正显示着它的这一种视图（同一个文件并排，SV6）：焦点换过去（goTo 的 D10），
 * 这一页不离开，也不记它的位置给那一栏（那一页一直显示着）：打开源码时就是这样（焦点到了那一栏，那一栏就写：state/splitHand.ts）
 */
export async function showFace(face: TabFace | null): Promise<boolean> {
  const current = navStore.get().current;
  if (current?.kind !== 'document') return false;
  if (face && !facesOf(current.slug).includes(face)) return false;
  if ((current.face ?? null) === face) return true;
  const target: TabTarget = { kind: 'document', slug: current.slug, ...(face ? { face } : {}) };
  const { other } = splitStore.get();
  const beside = other?.target.kind === 'document' && identityOf(other.target) === identityOf(target) && (other.target.face ?? null) === face;
  const place = beside ? null : handedPlace(face);
  if (place) leftPage(tabKey(target), place);
  // 从文档视图往源码视图去：交接着的时候顶栏先有一个淡的「源码 ×」（faceGoing）
  if (face && !current.face) faceGoing.set({ slug: current.slug, face });
  try {
    const ok = await openReport(current.slug, { face, reveal: false });
    takeRefused(); // 交接说不换的那一次是这里的（提示条说过了），不留给地址
    return ok;
  } finally {
    if (face && faceGoing.get().face === face) faceGoing.set({ slug: null, face: null });
  }
}

/**
 * 正在从文档视图换到源码视图的那一份（交接着，B2：还没换过去）：顶栏这时先放一个淡下去的「源码 ×」（SourceFace.tsx 的 going），
 * 读者点了「更多 › 切换为源码视图」马上看得到在换、在等什么；换过去了、交接说不换时清掉
 */
export const faceGoing = createStore<{ slug: string | null; face: TabFace | null }>({ slug: null, face: null });

/**
 * JSON 的源码视图是它页面里的文本（json.mjs：树和文本是同一页的两种样子，data-tool tree、text）：显示着的页面说它有这两种时（会话的 bar.views）
 * 是哪一种显示着；不是这种页面时 null
 */
export function pageSourceOn(): boolean | null {
  const bar = sessionStore.get().connected ? sessionStore.get().bar : undefined;
  const text = bar?.views.find(view => view.id === 'text');
  return text && bar?.views.some(view => view.id === 'tree') ? Boolean(text.on) : null;
}

/** 「更多 › 切换为源码视图」：有 source、raw 视图的格式换过去（showFace，先交接），JSON 换到页面里的文本。能换时 true */
export function enterSource(): Promise<boolean> {
  const current = navStore.get().current;
  if (current?.kind !== 'document') return Promise.resolve(false);
  if (pageSourceOn() === false) return command('data-tool', { tool: 'text', anchor: null }).then(reply => reply.ok);
  const face = facesOf(current.slug)[0];
  return face ? showFace(face) : Promise.resolve(false);
}

/** 顶栏的「源码 ×」、「更多 › 退出源码视图」：回到进源码视图之前的那个视图（showFace(null)；JSON 是它的树） */
export function leaveSource(): Promise<boolean> {
  const current = navStore.get().current;
  if (current?.kind !== 'document') return Promise.resolve(false);
  if (current.face) {
    // 两种视图已并排时，showFace(null) 只会把焦点给原文。退出要真正关掉源码，留下已显示的原文。
    const paired = pairedSourcePane();
    return paired ? closeSide(paired) : showFace(null);
  }
  if (pageSourceOn() === true) return command('data-tool', { tool: 'tree', anchor: null }).then(reply => reply.ok);
  return Promise.resolve(false);
}

/** 显示着的源码页说这份文档还有没写进文件、只留在这个浏览器里的字（会话的 unwritten，src/editor/page/text-view/unwritten.mjs） */
const unwrittenShown = () => sessionStore.get().connected && sessionStore.get().flags.unwritten === true;

/** 文档 slug 的原文件按字节读的地址（src/server/folder-source.mjs source-raw），不是文件夹里的文档时 null */
function rawAddress(slug: string, extra = '') {
  const item = projectItem(slug);
  return item ? `${item.base}/__gallery/folder/source-raw?slug=${encodeURIComponent(item.slug)}${extra}` : null;
}

/**
 * 复制内容：文件原样的全部内容（字节照 UTF-8 读，BOM、换行都照原样）放进剪贴板，最多 TEXT_INLINE_LIMIT（1 MB）；
 * 大了、不是 UTF-8 时不复制，提示用「保存一份副本…」。和复制页面内容一样在点菜单的那一刻开始写剪贴板
 */
export function copyAllSource(slug: string, save?: (slug: string) => Promise<boolean>) {
  let failed: Error | null = null;
  const text = (async () => {
    if (save && !(await save(slug))) throw new Error(t('这页还有修改没有保存'));
    const address = rawAddress(slug, `&most=${TEXT_INLINE_LIMIT}`);
    if (!address) throw new Error(t('找不到这份文档'));
    const response = await fetch(address, { cache: 'no-store' });
    if (response.status === 413) throw new Error(save ? t('文件超过 1 MB，请选中需要的内容复制') : t('文件超过 1 MB，可以用「保存一份副本…」'));
    if (!response.ok) throw new Error(t('读不出这个文件'));
    const bytes = await response.arrayBuffer();
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error(save ? t('读不出这个文件') : t('这个文件不是 UTF-8 编码，可以用「保存一份副本…」'));
    }
  })().catch((error: Error) => { failed = error; throw error; });
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })])
    : text.then(value => navigator.clipboard.writeText(value));
  written.then(
    () => save ? toast(t('已复制内容')) : toast(unwrittenShown() ? t('已复制全部原文：是文件现在的样子，文档视图里还没写进文件的字不在里面') : t('已复制全部原文'), unwrittenShown() ? { duration: 6000 } : {}),
    (error: Error) => toast(t('没有复制：{0}', (failed ?? error).message), { tone: 'error', duration: 5000 }),
  );
}

/** 保存一份副本…：浏览器下载原文件原样的一份（名字是文件的名字） */
export function saveSourceCopy(slug: string, name: string) {
  const address = rawAddress(slug, '&download=1');
  if (!address) return;
  if (unwrittenShown()) toast(t('保存的是文件现在的样子：文档视图里还没写进文件的字不在里面'), { duration: 6000 });
  const link = Object.assign(document.createElement('a'), { href: address, download: name || 'file' });
  document.body.append(link);
  link.click();
  link.remove();
}
