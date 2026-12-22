/**
 * 侧栏「临时文件」那一节列哪几行、怎么排（loose-fold，docs/workbench.md「The sidebar」）：纯函数，不碰界面、不 import 别的模块
 * （单元测试 tests/unit/loose-fold.mjs 直接 import 它）。
 * 0.5.2 以前这一节叫「单独打开的文件」：只增不减，找得到的按名字在前、找不到的在最后，超过 10 行折叠成「另外 N 个」。用户 2026-12-20 的排查记录 3.2、3.3
 * （三份同名的 Flow 副本删了以后还并排三行，看不出哪几行已经失效；从访达临时打开的文件越来越多，最近看的反而难找）和 03 §1「临时文件是最近记录」
 * 把它改成最近打开的列表，所以这里跟着改：
 * - 列哪几个、什么顺序：服务器给的最近打开的键（outline 的 folders.recent.ids，最近打开的在前，最多上限个：src/shared/recent-files.mjs）。
 *   超过上限移出去的、Agent 的命令登记的不在里面，不列，开着的标签页照样能用；再打开一次又排到最前面（orderLoose）；
 * - 不按名字合并：同名的是不同的文件（三份 Flow 是三个 id），各占一行；
 * - 找得到的照这个顺序列；找不到的（文件被删了、移走了）不混在里面，收在末尾一行「N 个找不到的文件」后面，点开才列出来，再点「收起」回去；
 *   正在看的那一个找不到时照样列出来，排在找得到的后面（foldLoose）；
 * - 这里从不忘掉哪一个：移出列表、调上限、隐藏整栏都不动文件的登记、历史和批注（「从侧边栏移除」是行菜单里用户自己点的）。
 */

/** 「临时文件」默认的上限（和 src/shared/recent-files.mjs RECENT_DEFAULT 一样，单元测试对过） */
export const TEMP_DEFAULT = 10;
/** 「设置上限数量」里给的几个数（和 src/shared/recent-files.mjs RECENT_LIMITS 一样，单元测试对过） */
export const TEMP_LIMITS: readonly number[] = [5, 10, 15, 20, 30, 50];

/** 一行：key 是它在最近列表里的键（fp-<文件 id>、pv-<id>），slug 是它在工作台里的键（正在看的那一行就是 current），there 是它的文件还在不在 */
export interface LooseItem { readonly key: string; readonly slug: string; readonly there: boolean }

/** 照最近打开的顺序（order：键，最近的在前）排：order 里没有的不列，order 里有、items 里没有的（还没读到）跳过；给的列表不改 */
export function orderLoose<T extends LooseItem>(items: readonly T[], order: readonly string[]): T[] {
  const byKey = new Map(items.map(item => [item.key, item]));
  return order.flatMap(key => (byKey.has(key) ? [byKey.get(key)!] : []));
}

/**
 * 画出来的是哪几行：rows（保持 items 的先后）是找得到的，点开了（all）时再加上找不到的，没点开时只加上正在看的那一个（它找不到时）；
 * hidden 是收在「N 个找不到的文件」后面没画的几个（0 时没有那一行），missing 是找不到的一共几个（点开了还有时，末尾一行是「收起」）
 */
export function foldLoose<T extends LooseItem>(items: readonly T[], current: string | null, all: boolean): { rows: T[]; hidden: number; missing: number } {
  const there = items.filter(item => item.there);
  const gone = items.filter(item => !item.there);
  const shown = all ? gone : gone.filter(item => current !== null && item.slug === current);
  return { rows: [...there, ...shown], hidden: gone.length - shown.length, missing: gone.length };
}
