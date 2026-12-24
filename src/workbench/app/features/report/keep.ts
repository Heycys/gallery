/**
 * 报告区留着几个刚看过的页面（docs/workbench.md「Kept pages」；ReportView.tsx keepsPage 起几处用它）：只有算数，不碰页面。
 * 页面的大小按元素数算：量下来（tests/probes/switch-speed.mjs --mouse），28 KB 的 Markdown 约 900 个元素、300 KB 约 9,000 个，
 * 占的内存大致跟着元素数走。1 MB 的混合文档约 48,000 个，一个就多占几百 MB，照旧只留一个、一分钟。
 */

/** 最多留几个，合起来最多多少个元素 */
export const KEEP_MOST = 5;
export const KEEP_ELEMENTS = 40_000;
/** 重的页面：这么多元素起，只留一个，留一分钟；别的留十分钟（没有哪个标签开着它的，留到回来不再回到原处为止：recall.ts RECALL_FOR） */
export const HEAVY = 20_000;
export const HEAVY_FOR = 60 * 1000;
export const KEEP_FOR = 10 * 60 * 1000;

export interface Room { most: number; elements: number }

/**
 * 这台机器上能留多少：内存不到 8 GB 的（navigator.deviceMemory，浏览器不说时当作够）留两个、一半的一半；
 * 工作台和它的页面的 JS 堆已经用掉上限的一半以上时（performance.memory，只有 Chromium 有）只留一个
 */
export function roomFor({ memory, used, limit }: { memory?: number; used?: number; limit?: number } = {}): Room {
  if (used && limit && used > limit / 2) return { most: 1, elements: KEEP_ELEMENTS };
  if (memory !== undefined && memory < 8) return { most: 2, elements: KEEP_ELEMENTS / 2 };
  return { most: KEEP_MOST, elements: KEEP_ELEMENTS };
}

/** 这台机器、这一刻的 roomFor */
export function roomNow(): Room {
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  return roomFor({ memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory, used: heap?.usedJSHeapSize, limit: heap?.jsHeapSizeLimit });
}

/**
 * 留着的（先离开的在前，count 是元素数）里哪些该丢：从最近离开的往前数，数到 most 个、合起来超过 elements 个、
 * 或者已经有一个重的又来一个重的为止，再往前的都丢。最近离开的那一个总是留（most 是 0 时除外：分屏）
 */
export function overRoom<T extends { count: number }>(kept: readonly T[], { most, elements }: Room): T[] {
  const over: T[] = [];
  let [stay, sum, heavy] = [0, 0, 0];
  for (const page of [...kept].reverse()) {
    const own = page.count >= HEAVY ? 1 : 0;
    // 重的不算进合起来的那一份：它只有一个、只留一分钟，不为它把几个轻的都丢掉
    if (stay >= most || heavy + own > 1 || (stay > 0 && !own && sum + page.count > elements)) { over.push(page); continue; }
    stay += 1;
    heavy += own;
    if (!own) sum += page.count;
  }
  return over;
}

/** 一个页面留多久（毫秒）：recalled 是没有哪个标签开着它时回来还回到原处的时间 */
export const keepFor = (count: number, inTab: boolean, recalled: number) => (count >= HEAVY ? HEAVY_FOR : inTab ? KEEP_FOR : Math.min(KEEP_FOR, recalled));
