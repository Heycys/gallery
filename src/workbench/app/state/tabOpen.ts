import { openCustomPage, openExtensionEntry, openInBrowserTab, openReport } from './navigation';
import type { OpenIntent, TabTarget } from './tabs';

/**
 * 开第二个标签、开到另一栏的入口（TB3，docs/workbench.md「Opening a second tab」；用户 2026-12-14：默认单页、显式多开）。
 * 桌面版和浏览器版都有这个窗口自己的标签和分屏（用户 2026-12-17 第 45、46 条：网页版和桌面端核心能力对齐，只在浏览器不可控的地方做减法），
 * 侧栏和搜索里开标签的鼠标入口两边一样（用户 2026-12-17 第 55 条：网页版侧栏的 Ctrl+点击和中键改成和桌面端一样，开应用内新标签，像 vscode.dev）：
 * - 侧栏文档、收藏、合集里文档的行，单独打开的文件，扩展有网址的条目，侧栏头部自定义页的选项卡，搜索的结果：Ctrl（Mac 上 ⌘）+点击、中键（clickIntent、middleOpens）
 *   开这个窗口的新标签（new：活动标签右边，活动的；同一个文件已经开着就换过去，state/tabs.ts）。平常的单击照旧在当前标签里换，不为等双击而推迟。
 * - 双击这些行（文件夹的行除外，它照旧展开或收起；用户 2026-12-17 第 56 条，双击不再改名）：开成它自己的标签（ownTabOnDoubleClick，navigation.ts openOwnTab）：
 *   第一下单击已经把它开在当前标签里，双击把它挪到右边一个新标签，当前标签回到单击前那一页；单击前它就开在某个标签里的，只是换过去。改名用 F2（RenameInput.tsx renameOnF2）、
 *   「···」和右键里的「重命名」。
 * - 右键菜单（features/sidebar/openMenus.ts）：两边都有「在右侧打开」；桌面版再有「在新窗口中打开」（window.open：外壳开一个新的 Gallery 窗口）。
 *   侧栏的行、「首页」的右键里没有开新标签的那一项（用户 2026-12-16 第 15 条拿掉桌面版的，2026-12-17 第 54 条拿掉浏览器版的「在新标签页打开」），
 *   顶栏右上角的 ···（自定义页、扩展条目的）照旧有：桌面版「在新标签页中打开」（openInNewTab），浏览器版「在新标签页打开」（浏览器的新标签页，openInWindow）。
 * - 搜索里 Mod+Enter：和 Ctrl/⌘+点击一样（clickIntent）；Alt+Enter 在右侧。
 * - 文档里的链接按着 Ctrl、⌘ 点，或中键：页面经会话的 open 消息（tab: true）请工作台开这个窗口的新标签，按着 Alt 点的（side: true）开到右侧（ReportView 的 onOpen；
 *   工作台连上页面时用 keys 命令告诉它这里有标签，tabs）。0.5.2 双链起桌面版和浏览器版一样，浏览器版也不再让页面自己开浏览器标签页；
 *   网址和工作台开不了的文件照旧在浏览器标签页里开。
 * - 在右侧打开（分屏 SV5，docs/workbench.md「Split view, the entries」）：按着 Alt（没有 Ctrl、⌘）点击是「在右侧打开」（OpenIntent 'side'，navigation.ts goTo 交给 splitNav.ts openToSide），
 *   同一些行；右键菜单里的「在右侧打开」（openInSide）也是它，两边一样。
 * 浏览器版不注册 Ctrl/⌘+T、W、Tab、1–9、P（desktop.ts 只在桌面版；shortcuts.ts、ReportView 的 desktopKeys 看 desktopWindow），它们照旧是浏览器的
 */

/** 桌面版的窗口（window.galleryDesktop，外壳的 preload 给的；Windows、macOS、Linux 都算）：浏览器的键（Ctrl/⌘+T、W、Tab、1–9、P）只在这里归 Gallery */
export const desktopWindow = () => {
  const api = (window as Window & { galleryDesktop?: unknown }).galleryDesktop;
  return Boolean(api && typeof api === 'object');
};

/** 一次点击、一次按键按着 Ctrl 或 ⌘（Mac 上 Ctrl+点击是右键，所以两个都认） */
const modded = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || e.metaKey;

/**
 * 这一下点击、按键（搜索里的 Enter）在哪里开：按着 Ctrl、⌘ 的是这个窗口的新标签（桌面版、浏览器版一样），只按着 Alt 的是在右侧（分屏的另一栏），
 * 别的在当前标签里
 */
export const clickIntent = (e: { ctrlKey: boolean; metaKey: boolean; altKey?: boolean }): OpenIntent => (modded(e) ? 'new' : e.altKey ? 'side' : 'replace');

/** 鼠标事件里用到的几样（React 的和 DOM 的都有） */
interface Press { button: number; target: EventTarget | null; preventDefault(): void; stopPropagation(): void }
/** 落在 selector 说的这一行自己的东西上（按钮、改名框） */
const onOwnControl = (e: { target: EventTarget | null }, selector: string) => Boolean((e.target as Element | null)?.closest?.(selector));

/**
 * 中键开这个窗口的新标签（new，桌面版、浏览器版一样）：按下时挡住浏览器的自动滚动（Windows 上中键按住拖动页面的那个圆），松开以后的 auxclick 才开，
 * 它的默认动作（链接在浏览器里另开一页）也挡住。落在这一行自己的按钮（＋、···、展开箭头；行首的图标不算）、改名框上的不算
 */
export function middleOpens(open: (intent: OpenIntent) => void) {
  const own = (e: Press) => onOwnControl(e, 'input, .row-rename, button:not(.row-icon)');
  return {
    onMouseDown: (e: Press) => { if (e.button === 1 && !own(e)) e.preventDefault(); },
    onAuxClick: (e: Press) => {
      if (e.button !== 1 || own(e)) return;
      e.preventDefault();
      e.stopPropagation();
      open('new');
    },
  };
}

/**
 * 双击侧栏的一行（用户 2026-12-17 第 56 条：双击左侧栏里的页面项不是重命名，而是开成一个标签页）：只认没按别的键的双击，落在标题和它右边空着的地方
 * （图标、展开箭头、＋ ··· 这些按钮各有各的事，改名框里的双击是选字）。open 开它（navigation.ts openOwnTab）
 */
export function ownTabOnDoubleClick(e: { target: EventTarget | null; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; preventDefault(): void }, open: () => void) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || onOwnControl(e, 'button, input, a, .row-rename')) return;
  e.preventDefault();
  open();
}

/** 在这个窗口的新标签里打开（桌面版顶栏 ··· 的「在新标签页中打开」，openMenus.ts；同一个文件已经开着就换过去，state/tabs.ts），和侧栏单击一样不在侧栏里滚动 */
export function openInNewTab(target: Pick<TabTarget, 'kind' | 'slug'>): Promise<boolean> {
  if (target.kind === 'page') return openCustomPage(target.slug, { intent: 'new' });
  if (target.kind === 'extension') return openExtensionEntry(target.slug, { intent: 'new' });
  return openReport(target.slug, { intent: 'new', reveal: false });
}

/** 在右侧打开（分屏：没分屏时开出第二栏，分屏时开在不是焦点的那一栏，state/splitNav.ts openToSide）；已经显示着的只把焦点移过去 */
export function openInSide(target: Pick<TabTarget, 'kind' | 'slug'>): Promise<boolean> {
  if (target.kind === 'page') return openCustomPage(target.slug, { intent: 'side' });
  if (target.kind === 'extension') return openExtensionEntry(target.slug, { intent: 'side' });
  return openReport(target.slug, { intent: 'side', reveal: false });
}

/**
 * 另开一个完整的工作台，地址是它的（navigation.ts openInBrowserTab）：桌面版是外壳开的一个新的 Gallery 窗口（菜单上「在新窗口中打开」），
 * 浏览器版是浏览器的新标签页（顶栏右上角的 ··· 里「在新标签页打开」；侧栏的菜单里没有它，用户 2026-12-17 第 54 条，标签的右键里也没有，同一天的视觉检查）
 */
export function openInWindow(target: Pick<TabTarget, 'kind' | 'slug'>) {
  openInBrowserTab({ kind: target.kind, slug: target.slug });
}
