import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { WINDOW_FROM, columnWindow, drawn, rowCount, rowTops, type TreeModel, type TreeRow } from '../../../../shared/tree-rows.mjs';
import { useStore } from '../../lib/store';
import { columnAnchors, columnWindows, dragSourceStore } from '../../state/columnWindow';
import { wantLevelPages } from '../../state/folders';
import { useRenamingKey } from './RenameInput';

/**
 * 一栏的视口窗口（0.5.2 文件树 ⑤，docs/workbench.md「Local folder columns」）：一栏超过 WINDOW_FROM（300）行时只画看得见的那几行，前后各多画 BUFFER（8）行，
 * 21 行高的侧栏画 37 行；不到 300 行整栏照画（同一条路，columnWindow 答 windowed false），和原来一个像素都不差。
 * - 滚动的盒子还是侧栏的 .sb-scroll（一栏不自己滚）：这一栏在里面的位置每次滚动、盒子或哪一节变了大小（ResizeObserver）时量一次（.sb-scroll 的上沿减去这一栏的上沿），
 *   按整行算出在看哪几行（滚过一行才重画一次）。
 * - 每一行的位置按模型算（src/shared/tree-rows.mjs rowTops）：一行一个行距（行高加下面的 1px，在页面上量：侧栏的疏密会改它），没读到的几行（hole）按它代表的行数，
 *   说明和多维表格那一行按量到的高度（按 key 记着，没量过的先按一行算）。这一栏的高度由 .folder-rows 撑着，行绝对定位在自己的位置上。
 * - 一直画着的行（pinned）：有焦点的那一行（改名框在它里面时也是）、正在改名的那一行、拖着的那一行（state/columnWindow.ts dragSourceStore），滚远了也不拿掉。
 * - 滚动锚点：记着屏幕最上面那一行的 key 和它露出来的位置，上面的行变了（一层读到、版本换了、展开收起）以后按 key 把滚动放回原处（浏览器自己的
 *   滚动锚点碰上绝对定位的行改 top 就不管了）；这一行也记在 columnAnchors（一层整个换了版本时 state/folders.ts 按它再找到那一页）。
 * - 没读到的几行（分页的层）：窗口里看得见的那几行所在的页交给 state/folders.ts wantLevelPages（攒 50 毫秒、同时最多两页）。
 * - 别处要滚到一行（定位、↑ ↓）：columnWindows 里这一栏的 scrollTo 按模型里的位置滚，滚到了那一行自然画出来。
 * 答要画的几行（units：每一行一个，没读到的每一行一个 slot）、是不是分窗口、这一栏的高度和每一行的 top
 */
export interface WindowUnit { key: string; row: TreeRow; index: number; slot?: number; top: number }

/** 行距的初值（30px 的行加 1px）：画出来以后按页面上的量 */
const PITCH = 31;

/** 改名框的键（RenameInput.tsx：folder:<那一行的 data-id>）对应这一栏的哪一行：文件夹 dir:<路径>（data-id 是 <栏>:<路径>），文档 doc:<文件 id>（~<栏>/<文件 id>） */
function renamingRow(column: string, key: string | null): string | null {
  if (!key?.startsWith('folder:')) return null;
  const slug = key.slice('folder:'.length);
  if (slug.startsWith(`~${column}/`)) return `doc:${slug.slice(column.length + 2)}`;
  if (slug.startsWith(`${column}:`)) return `dir:${slug.slice(column.length + 1)}`;
  return null;
}

/** 第一行底边在 y 下面的那一行（二分） */
function rowAtY(tops: Float64Array, size: number, y: number) {
  let lo = 0;
  let hi = size;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid + 1] <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function useColumnWindow(column: string, model: TreeModel, all: boolean, boxRef: RefObject<HTMLDivElement | null>) {
  const rows = model.rows;
  const view = all ? 'all' : 'documents';
  const [pitch, setPitch] = useState(PITCH);
  const heights = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState(0);
  // (deps: measured: heights changed in place)
  const tops = useMemo(() => rowTops(rows, pitch, heights.current, pitch), [rows, pitch, measured]);
  const windowed = useMemo(() => rowCount(rows) > WINDOW_FROM, [rows]);
  // 在看第几行起、看得下几行（整行算：滚过一行才变）
  const [band, setBand] = useState({ first: 0, count: 24 });
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const renaming = renamingRow(column, useRenamingKey());
  const dragged = useStore(dragSourceStore, s => (s?.column === column ? s.key : null));
  const pinned = [focusKey, renaming, dragged].map(key => (key === null ? -1 : model.indexOf(key))).filter(index => index >= 0);
  const win = columnWindow({ rows, tops, pitch, top: band.first * pitch, height: band.count * pitch, pinned });

  // 滚动、量位置要用最新的这几样（监听器挂一次）
  const live = useRef({ rows, tops, model, pitch, windowed });
  live.current = { rows, tops, model, pitch, windowed };
  const anchor = useRef<{ key: string; delta: number } | null>(null);

  const scrollerOf = () => boxRef.current?.closest<HTMLElement>('.sb-scroll') ?? null;
  /** 这一栏在滚动的盒子里，盒子上沿离这一栏上沿多远（这一栏还在下面时是负的）和盒子看得下多高 */
  const viewNow = () => {
    const box = boxRef.current;
    const scroller = scrollerOf();
    if (!box || !scroller) return null;
    return { top: scroller.getBoundingClientRect().top - box.getBoundingClientRect().top, height: scroller.clientHeight, scroller };
  };
  /** 屏幕最上面那一行（没读到的几行之后第一行读到的，看得见的话）记成锚点 */
  const keepAnchor = (top: number, height: number) => {
    const { rows: now, tops: at } = live.current;
    if (top <= 0 || !now.length) { anchor.current = null; columnAnchors.delete(column); return; }
    const first = rowAtY(at, now.length, top);
    let index = first;
    while (index < now.length && (now[index].kind === 'hole' || !drawn(now[index]) || at[index + 1] === at[index]) && at[index] < top + height) index++;
    if (index >= now.length || at[index] >= top + height) index = Math.min(first, now.length - 1);
    const row = now[index];
    anchor.current = { key: row.key, delta: top - at[index] };
    if (row.pick) columnAnchors.set(column, { view, dir: row.parent, key: row.key });
    else columnAnchors.delete(column);
  };

  // 这一栏在看哪几行：滚动、盒子或哪一节变了大小时量（只在分窗口时）
  useLayoutEffect(() => {
    if (!windowed) { anchor.current = null; columnAnchors.delete(column); return; }
    const scroller = scrollerOf();
    if (!scroller) return;
    const update = () => {
      const now = viewNow();
      if (!now) return;
      const step = live.current.pitch;
      const next = { first: Math.floor(now.top / step), count: Math.max(1, Math.ceil(now.height / step)) };
      setBand(before => (before.first === next.first && before.count === next.count ? before : next));
      keepAnchor(now.top, now.height);
    };
    update();
    scroller.addEventListener('scroll', update, { passive: true });
    const resized = new ResizeObserver(update);
    resized.observe(scroller);
    for (const child of scroller.children) resized.observe(child);
    const added = new MutationObserver(() => { for (const child of scroller.children) resized.observe(child); });
    added.observe(scroller, { childList: true });
    return () => { scroller.removeEventListener('scroll', update); resized.disconnect(); added.disconnect(); };
    // (deps: the rest read through refs)
  }, [windowed, pitch, column]);

  // 上面的行变了：按锚点把滚动放回原处（屏幕最上面那一行还在原来的位置），再按新的位置算在看哪几行
  useLayoutEffect(() => {
    const kept = anchor.current;
    if (!windowed || !kept) return;
    const index = model.indexOf(kept.key);
    const now = viewNow();
    if (index < 0 || !now) return;
    const want = tops[index] + kept.delta;
    if (Math.abs(want - now.top) >= 1) {
      now.scroller.scrollTop += want - now.top;
      const after = viewNow();
      if (after) setBand(before => {
        const next = { first: Math.floor(after.top / pitch), count: Math.max(1, Math.ceil(after.height / pitch)) };
        return before.first === next.first && before.count === next.count ? before : next;
      });
    }
    // (deps: only when the rows' places change)
  }, [tops]);

  // 行距和说明、多维表格那一行的高度：画出来以后量（只在分窗口时；行外面那一层 .row-slot 是 flow-root，行下面的 1px 算在里面）
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!windowed || !box) return;
    let seen = 0;
    let changed = false;
    win.units.forEach((unit, at) => {
      const el = box.children[at] as HTMLElement | undefined;
      const row = rows[unit.index];
      if (!el || row.kind === 'hole') return;
      const height = el.offsetHeight;
      if (row.kind === 'note' || row.kind === 'db') {
        if (heights.current.get(row.key) !== height) { heights.current.set(row.key, height); changed = true; }
      } else if (!seen && height > 0) seen = height;
    });
    if (seen && seen !== pitch) setPitch(seen);
    else if (changed) setMeasured(count => count + 1);
  });

  // 有焦点的那一行（焦点在行里的改名框上也算）一直画着
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const into = (e: FocusEvent) => setFocusKey((e.target as Element | null)?.closest?.('.row[data-pick]')?.getAttribute('data-pick') ?? null);
    const out = (e: FocusEvent) => { if (!(e.relatedTarget instanceof Node && box.contains(e.relatedTarget))) setFocusKey(null); };
    box.addEventListener('focusin', into);
    box.addEventListener('focusout', out);
    return () => { box.removeEventListener('focusin', into); box.removeEventListener('focusout', out); };
  }, [boxRef]);

  // 看得见的几行里没读到的那几页：交给 state/folders.ts（每一层看着哪几行，钉住的那几行不算）。不分窗口的栏（不到 300 行）也交：
  // 分页的层变小了、或几行正在移到回收站时，它没读到的那几行一样要读（评审查出的：原来只在分窗口时交，那几行一直空着）
  useEffect(() => {
    const ranges = new Map<string, [number, number]>();
    for (const unit of win.units) {
      if (unit.pinned) continue;
      const row = rows[unit.index];
      const at = row.kind === 'hole' ? (row.start ?? 0) + (unit.slot ?? 0) : row.at;
      if (at === undefined) continue;
      const range = ranges.get(row.parent);
      if (!range) ranges.set(row.parent, [at, at + 1]);
      else { range[0] = Math.min(range[0], at); range[1] = Math.max(range[1], at + 1); }
    }
    wantLevelPages(view, column, ranges);
    // (deps: the band's ends and the rows say it all)
  }, [windowed, win.from, win.to, rows, view, column]);
  useEffect(() => () => wantLevelPages(view, column, new Map()), [view, column]);

  // 别处要滚到一行（定位、↑ ↓ 走到还没画出来的行）：按模型里的位置滚（nearest）
  useEffect(() => {
    const control = {
      scrollTo: (key: string) => {
        const { model: now, tops: at } = live.current;
        const index = now.indexOf(key);
        const seen = viewNow();
        if (index < 0 || !seen) return false;
        const top = at[index];
        const bottom = at[index + 1];
        if (top < seen.top) seen.scroller.scrollTop -= seen.top - top;
        else if (bottom > seen.top + seen.height) seen.scroller.scrollTop += bottom - (seen.top + seen.height);
        return true;
      },
    };
    columnWindows.set(column, control);
    return () => { if (columnWindows.get(column) === control) columnWindows.delete(column); };
    // (deps: reads through refs)
  }, [column]);

  // 同一篇一时出现在两层里（外部移动后旧的那层还没重读）时，后一个的 key 带 #2；没读到的一行一个 key（hole 的 key 加第几行）
  const seen = new Map<string, number>();
  const units: WindowUnit[] = win.units.map(unit => {
    const row = rows[unit.index];
    const top = tops[unit.index] + (unit.slot ?? 0) * pitch;
    if (unit.slot !== undefined) return { key: `${row.key}:${unit.slot}`, row, index: unit.index, slot: unit.slot, top };
    const times = (seen.get(row.key) ?? 0) + 1;
    seen.set(row.key, times);
    return { key: times > 1 ? `${row.key}#${times}` : row.key, row, index: unit.index, top };
  });
  return { windowed: win.windowed, units, height: tops[rows.length], pitch };
}
