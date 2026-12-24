import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { WINDOW_FROM, anchorsFrom, columnWindow, rowCount, rowTops, type TreeModel, type TreeRow } from '../../../../shared/tree-rows.mjs';
import { useStore } from '../../lib/store';
import { columnAnchors, columnWindows, dragSourceStore } from '../../state/columnWindow';
import { wantLevelPages } from '../../state/folders';
import { watchRest } from '../../state/levelRest';
import { useRenamingKey } from './RenameInput';

/**
 * 一栏的视口窗口（0.5.2 文件树 ⑤，docs/workbench.md「Local folder columns」）：一栏超过 WINDOW_FROM（300）行时只画看得见的那几行，前后各多画 BUFFER（8）行，
 * 21 行高的侧栏画 37 行；不到 300 行整栏照画（同一条路，columnWindow 答 windowed false），和原来一个像素都不差。
 * - 滚动的盒子还是侧栏的 .sb-scroll（一栏不自己滚）：这一栏在里面的位置每次滚动、盒子或哪一节变了大小（ResizeObserver）时量一次（.sb-scroll 的上沿减去这一栏的上沿），
 *   按整行算出在看哪几行（滚过一行才重画一次）。
 * - 每一行的位置按模型算（src/shared/tree-rows.mjs rowTops）：一行一个行距（行高加下面的 1px，在页面上量：侧栏的疏密会改它），没读到的几行（hole）按它代表的行数，
 *   说明和多维表格那一行按量到的高度（按 key 记着，没量过的先按一行算）。这一栏的高度由 .folder-rows 撑着，行绝对定位在自己的位置上。
 * - 一直画着的行（pinned）：有焦点的那一行（改名框在它里面时也是）、正在改名的那一行、拖着的那一行（state/columnWindow.ts dragSourceStore），滚远了也不拿掉。
 * - 滚动锚点：记着屏幕上那几行（从上往下，再是上下最近的）的 key 和各自的位置，上面的行变了（一层读到、版本换了、展开收起）以后把还在的第一行放回原处（浏览器自己的
 *   滚动锚点碰上绝对定位的行改 top 就不管了）；它们也记在 columnAnchors（一层整个换了版本时 state/folders.ts 按它们再找到那一页）。不分窗口的栏平时交给浏览器；
 *   有一层在等着撤掉空文件夹时（model.unsettled，0.5.4）也这样记：最上面那一行自己走了，浏览器就没有锚点了。
 * - 没读到的几行（分页的层）：窗口里看得见的那几行所在的页交给 state/folders.ts wantLevelPages（攒 50 毫秒、同时最多两页）。
 * - 别处要滚到一行（定位、↑ ↓）：columnWindows 里这一栏的 scrollTo 按模型里的位置滚，滚到了那一行自然画出来。
 * 答要画的几行（units：每一行一个，没读到的每一行一个 slot）、是不是分窗口、这一栏的高度和每一行的 top
 */
export interface WindowUnit { key: string; row: TreeRow; index: number; slot?: number; top: number }

/** 行距的初值（标准 26px 的行加 1px）：画出来以后按页面上的量 */
const PITCH = 27;

/** 改名框的键（RenameInput.tsx：folder:<那一行的 data-id>）对应这一栏的哪一行：文件夹 dir:<路径>（data-id 是 <栏>:<路径>），文档 doc:<文件 id>（~<栏>/<文件 id>） */
function renamingRow(column: string, key: string | null): string | null {
  if (!key?.startsWith('folder:')) return null;
  const slug = key.slice('folder:'.length);
  if (slug.startsWith(`~${column}/`)) return `doc:${slug.slice(column.length + 2)}`;
  if (slug.startsWith(`${column}:`)) return `dir:${slug.slice(column.length + 1)}`;
  return null;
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
  const byName = useRef(new Set<string>());
  const named = useRef(new Map<string, string>());
  const renaming = renamingRow(column, useRenamingKey());
  const dragged = useStore(dragSourceStore, s => (s?.column === column ? s.key : null));
  const pinned = [focusKey, renaming, dragged].map(key => (key === null ? -1 : model.indexOf(key))).filter(index => index >= 0);
  const win = columnWindow({ rows, tops, pitch, top: band.first * pitch, height: band.count * pitch, pinned });

  // 滚动、量位置要用最新的这几样（监听器挂一次）
  const live = useRef({ rows, tops, model, pitch, windowed });
  live.current = { rows, tops, model, pitch, windowed };
  const anchor = useRef<ReturnType<typeof anchorsFrom>>([]);
  /** 自己把滚动放回原处：分窗口的栏，和有一层在等着撤掉空文件夹的 */
  const holding = windowed || model.unsettled;
  /** 页面上现在画着的那几行（提交以后记下）：行变了、还没画上去时，按它量屏幕在看哪里 */
  const shown = useRef({ rows, tops, holding: false });
  useEffect(() => { if (model.unsettled) watchRest(); }, [model.unsettled]);

  const scrollerOf = () => boxRef.current?.closest<HTMLElement>('.sb-scroll') ?? null;
  /** 这一栏在滚动的盒子里，盒子上沿离这一栏上沿多远（这一栏还在下面时是负的）和盒子看得下多高 */
  const viewNow = () => {
    const box = boxRef.current;
    const scroller = scrollerOf();
    if (!box || !scroller) return null;
    return { top: scroller.getBoundingClientRect().top - box.getBoundingClientRect().top, height: scroller.clientHeight, scroller };
  };
  /** 屏幕上的那几行记成锚点 */
  const keepAnchor = (top: number, height: number, { rows: now, tops: at }: { rows: TreeRow[]; tops: Float64Array } = live.current) => {
    anchor.current = anchorsFrom({ rows: now, tops: at, top, height });
    const held = anchor.current.filter(each => each.pick).map(({ key, parent }) => ({ key, dir: parent }));
    if (held.length) columnAnchors.set(column, { view, rows: held });
    else columnAnchors.delete(column);
  };

  // 行变了，页面还是原来那几行：先按现在的滚动位置重新记一次锚点。滚动事件要到下一帧才来，这中间正好读到一页时，锚点还是滚之前的，
  // 下面那一段会把刚滚的这一下撤回去（2026-12-24：滚到顶上的人被放回第 296 行）
  if (shown.current.holding && (shown.current.tops !== tops || !holding)) {
    const now = viewNow();
    if (now) keepAnchor(now.top, now.height, shown.current);
  }

  // 行变了：还在的第一行放回它原来的位置，再按新的位置算在看哪几行、重新记。在下面那一段之前：一层撤掉空文件夹以后不用再自己放（holding 变成 false）的那一次，也要先放回去
  useLayoutEffect(() => {
    shown.current = { rows, tops, holding };
    const kept = anchor.current.find(each => model.indexOf(each.key) >= 0);
    const now = kept ? viewNow() : null;
    if (!kept || !now) return;
    const want = tops[model.indexOf(kept.key)] + kept.delta;
    if (Math.abs(want - now.top) >= 1) now.scroller.scrollTop += want - now.top;
    const after = viewNow();
    if (!after) return;
    setBand(before => {
      const next = { first: Math.floor(after.top / pitch), count: Math.max(1, Math.ceil(after.height / pitch)) };
      return before.first === next.first && before.count === next.count ? before : next;
    });
    keepAnchor(after.top, after.height);
    // (deps: only when the rows' places change)
  }, [tops, holding]);

  // 这一栏在看哪几行：滚动、盒子或哪一节变了大小时量（只在自己放回原处时）
  useLayoutEffect(() => {
    if (!holding) { anchor.current = []; columnAnchors.delete(column); return; }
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
  }, [holding, pitch, column]);

  // 行距和说明、多维表格那一行的高度：画出来以后量（只在自己放回原处时；行外面那一层 .row-slot 是 flow-root，行下面的 1px 算在里面）
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!holding || !box) return;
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
        // 滚动事件下一帧才来：这中间行又变了（那一层正好重新读到）时，按滚过去以后的位置放，不放回滚之前的
        const after = viewNow();
        if (anchor.current.length && after) keepAnchor(after.top, after.height);
        return true;
      },
    };
    columnWindows.set(column, control);
    return () => { if (columnWindows.get(column) === control) columnWindows.delete(column); };
    // (deps: reads through refs)
  }, [column]);

  // 一篇先按名字列出、登记以后有了文件 id（0.5.4，key 从 file:<路径> 换成 doc:<文件 id>）：它的元素还是原来那一个，焦点、悬停、开着的菜单都在（named 记着它原来的 key）
  const unitKey = (row: TreeRow) => {
    if (row.kind !== 'doc') return row.key;
    if (row.id === undefined) { byName.current.add(row.key); return row.key; }
    const before = named.current.get(row.key) ?? (byName.current.has(`file:${row.path}`) ? `file:${row.path}` : null);
    if (before === null) return row.key;
    named.current.set(row.key, before);
    return before;
  };
  // 同一篇一时出现在两层里（外部移动后旧的那层还没重读）时，后一个的 key 带 #2；没读到的一行一个 key（hole 的 key 加第几行）
  const seen = new Map<string, number>();
  const units: WindowUnit[] = win.units.map(unit => {
    const row = rows[unit.index];
    const top = tops[unit.index] + (unit.slot ?? 0) * pitch;
    if (unit.slot !== undefined) return { key: `${row.key}:${unit.slot}`, row, index: unit.index, slot: unit.slot, top };
    const key = unitKey(row);
    const times = (seen.get(key) ?? 0) + 1;
    seen.set(key, times);
    return { key: times > 1 ? `${key}#${times}` : key, row, index: unit.index, top };
  });
  return { windowed: win.windowed, units, height: tops[rows.length], pitch };
}
