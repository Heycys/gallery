/**
 * 读者离开一页时在哪里，回来时放回去（docs/workbench.md「Back where the reader left」；用户 2026-11-20：在一篇中间写着字，去另一篇看一眼再点回来，
 * 又回到了开头）。只记在工作台这一页的内存里：读者按 F5、在地址栏或新标签页打开一个地址，工作台重新载入，什么都没有了，页面从开头开始。
 * 键是报告区里页面的键（文件夹里的文档的条目 ~fp-<文件夹 id>/<文件 id>、自定义页的 @<slug>），记的是那一页的 view（编辑页的 viewNow：
 * 窗口顶上的元素和它离窗口顶多远、滚动位置、选项卡、打开的详情卡片、光标所在的块和偏移；自定义页的 reading-place.mjs placeIn），
 * 和离开的时刻。离开不到 RECALL_FOR 再回来，回到那里（ReportView 在换上新页面之前就把它放好，光标随焦点回来）；更久了从开头开始。
 * 要去一个地方的打开（带块的地址、搜索的定位、在地址栏里打开）不用记下的：goTo 先说 fresh。
 * 窗口里的文档标签（state/tabs.ts，docs/workbench.md「Document tabs」）：离开的那一页还开在一个标签里时，那个标签也记下它（holdViews 接上的），
 * 换回这个标签时回到那里，不过期；同一个标签里换走了的照旧只记在这里，RECALL_FOR 以内才回去。
 * 分屏（docs/workbench.md「Split view」）：读者离开的是焦点栏的那一页（ReportView 只让焦点栏记），「关闭这一侧」「取消分屏」拆掉的那一栏的页面也记
 * （state/splitNav.ts closeSide）；换焦点不记（两页都还显示着）。另一栏载入一页（恢复的分屏、它的标签换了键）时说它是哪个标签的（recall 的 tab）：
 * 问那个标签记着的，不取走 goTo 为焦点栏说过的 fresh。
 */

/** 离开一页多久以内回来还回到原处（毫秒）。5 分钟是替用户定的（他问"一分钟还是？"：去别的文档看一眼常常超过一分钟），要改改这里 */
export const RECALL_FOR = 5 * 60 * 1000;

/** 一页的 view：至少有滚动位置，别的照 viewNow / placeIn */
export type LeftView = { x: number; y: number } & Record<string, unknown>;

const lefts = new Map<string, { view: LeftView; at: number }>();
/** 下一次显示的那一页从开头开始（或去它自己的地方），不用记下的：goTo 说，ReportView 载入它时取走 */
let arrival: { key: string; fresh: boolean } | null = null;

/** 标签那边记着的位置（state/tabs.ts 的 keepView、takeView），navigation.ts 接上；没接（单元测试、还没载入导航）时只有这里的 */
export interface ViewHolder {
  /** 读者离开了 key 那一页：开着它的标签记下 */
  keep(key: string, view: LeftView): void;
  /** 刚换到的标签要显示 key 那一页：它记着的、还算数的位置，或 null（只取一次）；tab：分屏的另一栏载入它的标签 tab 的这一页（tabs.ts takeView 的 tab） */
  take(key: string, options?: { tab?: string }): LeftView | null;
}
let holder: ViewHolder | null = null;
export function holdViews(next: ViewHolder | null) {
  holder = next;
}

/** 读者离开了 key 那一页，在 view 那里（null：读不出来，记下的不动）。复制一份：view 来自那一页的 iframe，不留着它的对象 */
export function leftPage(key: string, view: unknown) {
  if (!view || typeof view !== 'object' || typeof (view as LeftView).y !== 'number') return;
  let copy: LeftView;
  try {
    copy = JSON.parse(JSON.stringify(view));
  } catch { return; /* 读不成 JSON：不记 */ }
  lefts.set(key, { view: copy, at: Date.now() });
  holder?.keep(key, copy);
}

/**
 * 读者上次离开 key 那一页时在哪里（leftPage 记下的，不论多久以前），没记下时 null：双击侧栏的一行，原来的标签回到单击前那一页时
 * 把这个位置交给那个标签（navigation.ts openOwnTab），换回它时回到那里
 */
export const leftView = (key: string): LeftView | null => lefts.get(key)?.view ?? null;

/** 读者离开过的页（键），最近离开的在前：快速打开没有字时先列它们（A8，features/search/SearchModal.tsx）；只在这一页的内存里，读不出位置的页没有记 */
export const recentlyLeft = (): string[] => [...lefts].sort((a, b) => b[1].at - a[1].at).map(([key]) => key);

/** 接下来要显示 key 那一页：fresh 时从开头开始（它要去自己的地方），否则回到离开时的地方 */
export function arrive(key: string, fresh: boolean) {
  arrival = { key, fresh };
}

/**
 * 载入 key 那一页时它该在哪里：goTo 刚为它换到一个标签、那个标签记着的（不过期，holder），或离开它不到 RECALL_FOR 的 view，
 * 或 null（从开头开始）。goTo 说过的 fresh 在这里取走；不是 goTo 说要去的这一页（报告区重建时的第一页）不问标签。
 * tab：分屏的另一栏（不是焦点栏）载入它的标签 tab 的这一页：问那个标签记着的（不过期），再看离开它不到 RECALL_FOR 的；goTo 说过的不碰（那是焦点栏的）
 */
export function recall(key: string, { tab }: { tab?: string } = {}): LeftView | null {
  const asked = tab === undefined ? arrival : null;
  if (tab === undefined) arrival = null;
  const held = tab !== undefined ? holder?.take(key, { tab }) ?? null : asked?.key === key ? holder?.take(key) ?? null : null;
  if (asked?.key === key && asked.fresh) return null;
  if (held) return held;
  const left = lefts.get(key);
  if (!left) return null;
  if (!(Date.now() - left.at < RECALL_FOR)) {
    lefts.delete(key);
    return null;
  }
  return left.view;
}

/** view 里有光标（编辑页的 viewNow：所在的块和偏移） */
export const caretIn = (view: LeftView | null | undefined) => Boolean(view && typeof view.unit === 'string' && Number.isInteger(view.offset));
