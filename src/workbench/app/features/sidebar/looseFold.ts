/**
 * 侧栏「单独打开的文件」那一节的排法和折叠（loose-fold，docs/workbench.md「The sidebar」）：纯函数，不碰界面、不 import 别的模块
 * （单元测试 tests/unit/loose-fold.mjs 直接 import 它）。
 * 单独打开的文件只增不减（设成默认程序以后，每双击一个不在已添加文件夹里的文件就多一行），所以：
 * - 找得到的在前、找不到的（文件被删了、移走了、授权指的文件不在了）排在最后，各自保持原来的先后（单独打开的文档按名字，单独查看的文件按打开的先后）；
 * - 超过 LOOSE_SHOWN 行时，折叠着只显示前 LOOSE_SHOWN 行和正在看的那一行（它不在前 LOOSE_SHOWN 行里时，排在这些后面），后面是一行「另外 N 个」，点开是全部；
 * - 从不自动忘掉哪一行：忘掉会把它的批注和历史放到一边，不能悄悄做。
 */

/** 折叠着时最多显示几行（正在看的那一行另算） */
export const LOOSE_SHOWN = 10;

/** 一行：slug 是它在工作台里的键（正在看的那一行就是 current），there 是它的文件还在不在 */
export interface LooseItem { readonly slug: string; readonly there: boolean }

/** 找得到的在前、找不到的在最后，各自的先后不变 */
export function orderLoose<T extends LooseItem>(items: readonly T[]): T[] {
  return [...items.filter(item => item.there), ...items.filter(item => !item.there)];
}

/**
 * 折叠以后显示哪几行：rows 是显示的（保持 items 的先后），hidden 是藏起来的行数（0 时没有「另外 N 个」那一行）。
 * all（点开了全部）或一共不超过 LOOSE_SHOWN 行时，全部显示
 */
export function foldLoose<T extends LooseItem>(items: readonly T[], current: string | null, all: boolean, shown = LOOSE_SHOWN): { rows: T[]; hidden: number } {
  if (all || items.length <= shown) return { rows: [...items], hidden: 0 };
  const rows = items.filter((item, index) => index < shown || (current !== null && item.slug === current));
  return { rows, hidden: items.length - rows.length };
}
