import { useEffect, useRef, type RefObject } from 'react';
import { along, beforeIndex, placeInRow } from '../../../shared/drag-place.mjs';
import { edgeScroll } from '../../../shared/grid/edge-scroll.mjs';
import { reduceMotion } from './motion';

/**
 * 一行里按住一个左右拖动排顺序：顶栏的标签条（TabBar.tsx）、侧栏头部的选项卡（SidebarHead.tsx）。用户 2026-12-14：像「选项卡」块和多维表格
 * 顶部的 sheet 标签一样，只能水平移动，拖标签时不要误触窗口拖动。手感和样子照「选项卡」块的标签（editor/components/sheets/pills.mjs）和
 * 多维表格切换视图的那一排（shared/grid/reorder.mjs），写成工作台的一个 hook：
 * - 按下移动超过 4px 起拖（不到的是一下点击，照常）；拿起的那个浮起来（[data-lifted]，样子各自的 css 给），只沿这一行横着跟着指针走
 *   （translateX：指针上下走多远都不离开这一行，不跟着上下），两头最多越过第一个、最后一个 6px；别的在拿起的那个的前沿过了它的中点时让位
 *   （src/shared/drag-place.mjs：按拿起的那个自己量，不按指针），.18s 滑过去；
 * - 这一行放不下、横着滚的（标签条）：指针到两头时自动滚（shared/grid/edge-scroll.mjs），拿起的那个一直在指针下面；
 * - 松开：放在新的位置（drop），各自从松开时的地方滑到位（重画以后按 keyOf 认回来）；拖过之后的那一下点击不算；
 *   Esc、窗口失焦、页面藏起来、浏览器取消了指针：各自滑回原位，什么也不改（之后松开的那一下点击也不算）；
 * - 拖着时整页是抓手的光标、不选字（body.dragging，和侧栏文档树的拖动一样），指针由拿起的那个抓着（setPointerCapture：移到文档的框上、
 *   窗口外面也收得到，别的标签不跟着变悬停的样子）；
 * - 从按下（起拖前那几像素也算）到松开以后各自滑到位，body 上有 row-held：桌面版的标题栏这一会儿整条不拖窗口（desktop-frame.css），按着的标签移过
 *   标签之间的空、标签条右边的空白、移出标签条时一直是在拖标签，窗口一点不动；滑到位以后照旧。等滑完才放开：Chromium 按元素连着 transform 画出来的地方
 *   收集哪里不拖窗口，滑动（transform 的过渡）的途中不跟着重新收集；松开时就放开的话，刚放下的那个标签不拖窗口的那一块停在它松开的地方，
 *   滑完（约 0.15 秒）才跟到它的位置上，这一会儿它自己的位置上有一条能拖窗口。滑完再去掉 row-held：这一下改了 app-region，Chromium 重新收集，
 *   各个标签已经在位（desktop/tests/tab-drag.mjs 查的）。没有动画的（少动画、没拖起来）松开就放开。
 * 读者要求少动画（prefers-reduced-motion）时什么都不滑，直接到位。
 * - 给了 out 的（顶栏的标签条：0.5.2，排查记录 5.4「将标签拖出当前窗口独立打开」）：拖起来以后指针出了窗口（clientX、clientY 不在 0..innerWidth、
 *   0..innerHeight 里），这一行别的让过位的滑回原位，拿起的那个也滑回它自己的位置、淡一点（[data-leaving]，样子各自的 css 给）：松开就不改顺序，
 *   它要离开这一行；不再自动滚。指针回到窗口里又照常跟着走、排序。在窗口外松开：照放弃那样各自滑回（不改顺序），随后的那一下点击不算，然后调
 *   out(key, 松开那一点的 screenX、screenY)。没拖起来（不到 4px）的不算；Esc、失焦、页面藏起来照旧放弃，什么也不调。给了 out 的一行只有一个也能拿起
 *   （分屏时一栏自己的标签条：它只能拖出去）。没给 out 的（侧栏头部的选项卡）照旧：窗口外松开也按横坐标排序。
 * - 给了 leaning 的（0.5.4，docs/workbench.md「Moving a tab to another window」）：看得出要往外拖时先说一声，让外壳提前备窗口：指针出了窗口，或者
 *   在窗口里离这一行上下超过 LEAN（往下拖出去要先穿过整篇文档）；回到这一行附近（LEAN 的一半以内）、没在窗口外松开、放弃了，再说一声不了。
 *   只是说，排序和样子都不变。在窗口外松开的不说不了：out 接着办
 */

/** 让位、松开后滑到位：和 pills.mjs、grid/reorder.mjs 的 EASE 一样 */
const EASE = 'transform .18s cubic-bezier(.2, 0, 0, 1)';
/** 滑完（.18s 再留一点）以后收掉写上去的样式 */
const SETTLE = 220;
/** 拿起的那个最多越过第一个、最后一个多远：和 pills.mjs、grid/reorder.mjs 一样 */
const OVERSHOOT = 6;
/** 按下以后移动超过这么多才算拖：和 pills.mjs 一样 */
const START = 4;
/** 指针在窗口里离这一行上下超过这么多（CSS 像素）算要往外拖（leaning）；排顺序时手抖不到这么远 */
export const LEAN = 32;
/** 按着一行里的一个、到松开后滑到位时 body 上的 class（桌面版的标题栏这一会儿不拖窗口：desktop-frame.css） */
export const ROW_HELD = 'row-held';
/** 松开以后最晚多久放开 row-held：滑完（下一帧起 .18s，再 SETTLE）本来就在这之前；页面不出帧（藏起来了：rAF 等着）时不让标题栏一直拖不动 */
const REST_AT_LATEST = 1000;
/** 拿着 row-held 的（顶栏的标签条、侧栏头部各一个 useRowDrag）：都放开了才去掉，一个滑着时按下另一个不会被它放开 */
const holders = new Set<object>();
const hold = (who: object) => {
  holders.add(who);
  document.body.classList.add(ROW_HELD);
};
const letGo = (who: object) => {
  holders.delete(who);
  if (!holders.size) document.body.classList.remove(ROW_HELD);
};

export interface RowDrag {
  /** 这一行里能拖的那几个，按顺序 */
  items: (row: HTMLElement) => HTMLElement[];
  /** 按在 target 上时拖的是哪一个（items 里的一个）；不拖时 null（改名框、×、正在改名的那一个……） */
  pick: (target: Element, row: HTMLElement) => HTMLElement | null;
  /** 一个的键（松开、重画以后按它认回来，从松开的地方滑到位） */
  keyOf: (el: HTMLElement) => string;
  /** 松开在新的位置：key 那个放到 before 那个的前面（null：最后；都是拿起时这一行里的） */
  drop: (key: string, before: string | null) => void;
  /** 拿起来了（过了 4px）：回一个收尾的，放下、取消时调 */
  lifted?: () => (() => void) | void;
  /** 拖着在窗口外松开：key 那个要离开这一行（标签条：移到新窗口）；at 是松开那一点在屏幕上的位置（PointerEvent 的 screenX、screenY）。不给的：窗口外松开照常排序 */
  out?: (key: string, at: { screenX: number; screenY: number }) => void;
  /** 拿起的那个（key）看得出要离开这一行了（on），或又不了（回来了、没在窗口外松开、放弃了）；给了 out 的一行才说 */
  leaning?: (key: string, on: boolean) => void;
}

/** 指针在不在窗口（视口）外 */
const outside = (e: { clientX: number; clientY: number }) => e.clientX < 0 || e.clientY < 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight;

/** 这一行自己横着滚不滚（放不下的标签条）：滚的话两头自动滚 */
const scrolls = (row: HTMLElement) => row.scrollWidth - row.clientWidth > 1 && /(auto|scroll)/.test(getComputedStyle(row).overflowX);

export function useRowDrag(rowRef: RefObject<HTMLElement | null>, options: RowDrag) {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    type Box = { start: number; end: number };
    // 按着的：拿的是哪一个、哪个指针、按下的地方；cancelled：拖着时 Esc 了，等松开（那一下点击不算）
    type Press = { item: HTMLElement; pointer: number; x: number; y: number; cancelled: boolean };
    // 拖着的：拿起时这一行的元素、键、各自的位置，拿起的那个的下标和它现在要去的位置（placeInRow），别的让多远，自己滚不滚、拿起时滚到哪里；
    // leaving：指针在窗口外（给了 out 的一行），松开就离开这一行；leans：说过要往外拖（leaning）；top、bottom：拿起时这一行的上下边
    type Moving = { els: HTMLElement[]; keys: string[]; from: number; to: number; rects: Box[]; step: number; scroller: HTMLElement | null; scroll0: number; still: boolean; done: (() => void) | void; leaving: boolean; leans: boolean; top: number; bottom: number };
    let press: Press | null = null;
    let moving: Moving | null = null;
    // 松开（或 Esc）以后还在滑、没到位的那一次（runs 的号；0：没有）：到位以前 row-held 不放
    let settling = 0;
    const me = {};
    let swallow = false;
    let lastX = 0;
    // 拖着的指针从窗口外回来的时刻（performance.now；0：没出去过）：拿起的那个从自己的位置滑到指针下面
    let backAt = 0;
    const edges = edgeScroll(() => (moving?.scroller ? [{ el: moving.scroller, axis: 'x' }] : []), () => follow());

    const endPress = () => {
      press = null;
      if (!settling) letGo(me);
    };
    // 那一次滑到位了：没在按着（松开了，又没按下去）就放开 row-held
    const rest = (run: number) => {
      if (run !== settling) return;
      settling = 0;
      if (!press) letGo(me);
    };
    // 松开（或 Esc 以后松开）跟着来的那一下点击不算：它和 pointerup 在同一个任务里，过了这一下就不再拦
    const swallowClick = () => {
      swallow = true;
      window.setTimeout(() => { swallow = false; }, 0);
    };

    // 拿起：量一次这一行各自在哪里，别的让多远（它的宽加上它后面的空）
    const lift = () => {
      const held = press!;
      const els = latest.current.items(row);
      const from = els.indexOf(held.item);
      if (from < 0 || (els.length < 2 && !latest.current.out)) return false;
      const rects = els.map(el => along(el.getBoundingClientRect(), 'x') as Box);
      const own = rects[from], next = rects[from + 1], previous = rects[from - 1];
      const gap = next ? next.start - own.end : previous ? own.start - previous.end : 0;
      const scroller = scrolls(row) ? row : null;
      const still = reduceMotion();
      const { top, bottom } = row.getBoundingClientRect();
      moving = { els, keys: els.map(el => latest.current.keyOf(el)), from, to: from, rects, step: own.end - own.start + Math.max(0, gap), scroller, scroll0: scroller?.scrollLeft ?? 0, still, done: undefined, leaving: false, leans: false, top, bottom };
      row.setAttribute('data-moving', '');
      held.item.setAttribute('data-lifted', '');
      held.item.style.transition = 'none';
      for (const el of els) if (el !== held.item) el.style.transition = still ? 'none' : EASE;
      document.body.classList.add('dragging');
      try { held.item.setPointerCapture(held.pointer); } catch { /* 指针已经抬起来了：下一个 pointerup 收尾 */ }
      moving.done = latest.current.lifted?.();
      return true;
    };

    // 拿起的那个跟着指针（加上拿起以后这一行滚过的）横着走，两头最多越过 6px；它的位置按它自己（前沿过了别的中点），经过的让位
    const follow = () => {
      if (!moving || !press || moving.leaving) return;
      const { els, rects, from, step } = moving;
      const own = rects[from];
      const raw = lastX - press.x + (moving.scroller ? moving.scroller.scrollLeft - moving.scroll0 : 0);
      const shift = Math.max(rects[0].start - own.start - OVERSHOOT, Math.min(rects[rects.length - 1].end - own.end + OVERSHOOT, raw));
      // 刚从窗口外回来的这一会儿（SETTLE 以内）：从它自己的位置滑到指针下面，不一下跳过去
      if (backAt) press.item.style.transition = !moving.still && performance.now() - backAt < SETTLE ? EASE : 'none';
      press.item.style.transform = `translateX(${shift}px)`;
      const to = placeInRow(rects, from, { start: own.start + shift, end: own.end + shift });
      moving.to = to;
      els.forEach((el, index) => {
        if (index === from) return;
        const by = from < to && index > from && index <= to ? -step : from > to && index >= to && index < from ? step : 0;
        el.style.transform = by ? `translateX(${by}px)` : '';
      });
    };

    // 指针出了窗口（给了 out 的一行）：让过位的滑回原位，拿起的那个也滑回自己的位置、淡一点（松开就离开这一行，顺序不改），不再自动滚；
    // 回到窗口里：照常跟着指针走（从它自己的位置滑过去）
    const away = (out: boolean) => {
      if (!moving || !press || moving.leaving === out) return;
      moving.leaving = out;
      if (out) {
        backAt = 0;
        edges.stop();
        moving.to = moving.from;
        press.item.setAttribute('data-leaving', '');
        for (const el of moving.els) {
          el.style.transition = moving.still ? 'none' : EASE;
          el.style.transform = '';
        }
      } else {
        press.item.removeAttribute('data-leaving');
        backAt = performance.now();
        follow();
      }
    };

    // 看得出要往外拖了没有：出了窗口，或离这一行上下超过 LEAN；说过了的，回到一半以内才算不了（在边上来回不反复说）
    const lean = (e: PointerEvent, out: boolean) => {
      if (!moving || !latest.current.out || !latest.current.leaning) return;
      const far = Math.max(moving.top - e.clientY, e.clientY - moving.bottom);
      const leans = out || far > (moving.leans ? LEAN / 2 : LEAN);
      if (leans === moving.leans) return;
      moving.leans = leans;
      latest.current.leaning(moving.keys[moving.from], leans);
    };

    // 放下（commit）或放弃：先记下各自现在在哪里，样式收回，改顺序（挪了的话），再各自从记下的地方滑到位
    let runs = 0;
    const runOf = new WeakMap<HTMLElement, number>();
    const finish = (commit: boolean, left = false) => {
      const done = moving;
      const held = press;
      if (!done || !held) return;
      moving = null;
      edges.stop();
      if (done.leans && !left) latest.current.leaning?.(done.keys[done.from], false);
      const seen = new Map(done.els.map((el, index) => [done.keys[index], el.getBoundingClientRect().left]));
      const run = ++runs;
      settling = run;
      window.setTimeout(() => rest(run), REST_AT_LATEST);
      for (const el of done.els) {
        runOf.set(el, run);
        el.style.transition = 'none';
        el.style.transform = '';
      }
      held.item.removeAttribute('data-lifted');
      held.item.removeAttribute('data-leaving');
      backAt = 0;
      row.removeAttribute('data-moving');
      document.body.classList.remove('dragging');
      try { if (held.item.hasPointerCapture(held.pointer)) held.item.releasePointerCapture(held.pointer); } catch { /* 已经不在了 */ }
      done.done?.();
      if (commit && done.to !== done.from) latest.current.drop(done.keys[done.from], done.keys[beforeIndex(done.from, done.to)] ?? null);
      slide(done.els, seen, run, done.still);
    };
    // 各自从松开时的地方（seen）滑到现在的位置（改了顺序的，等它重画完：下一帧）；滑完收掉写上去的样式（之后又被拖起来的那几个归那一次）
    const slide = (els: HTMLElement[], seen: Map<string, number>, run: number, still: boolean) => {
      const tidy = (list: HTMLElement[]) => {
        for (const el of list) {
          if (runOf.get(el) !== run || moving?.els.includes(el)) continue;
          el.style.removeProperty('transition');
          el.style.removeProperty('transform');
          if (el.getAttribute('style') === '') el.removeAttribute('style');
        }
      };
      if (still) {
        tidy(els);
        rest(run);
        return;
      }
      requestAnimationFrame(() => {
        if (moving) {
          tidy(els);
          rest(run);
          return;
        }
        const now = latest.current.items(row);
        for (const el of now) {
          const was = seen.get(latest.current.keyOf(el));
          if (was === undefined) continue;
          runOf.set(el, run);
          const dx = was - el.getBoundingClientRect().left;
          if (Math.abs(dx) < 0.5) continue;
          el.style.transition = 'none';
          el.style.transform = `translateX(${dx}px)`;
          void el.offsetWidth;
          el.style.transition = EASE;
          el.style.transform = '';
        }
        window.setTimeout(() => {
          tidy([...new Set([...els, ...now])]);
          rest(run);
        }, SETTLE);
      });
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === 'touch' || press) return;
      const item = latest.current.pick(e.target as Element, row);
      if (!item) return;
      swallow = false;
      press = { item, pointer: e.pointerId, x: e.clientX, y: e.clientY, cancelled: false };
      lastX = e.clientX;
      hold(me);
    };
    const onUp = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      const dragged = Boolean(moving) || press.cancelled;
      // 拖着在窗口外松开（给了 out 的一行；松开的那一点为准）：照放弃那样各自滑回、不改顺序，随后的点击不算，再说拿起的那个要离开
      const out = latest.current.out;
      const leaving = moving && out && outside(e) ? moving.keys[moving.from] : null;
      finish(leaving === null, leaving !== null);
      endPress();
      if (dragged) swallowClick();
      if (leaving !== null && out) out(leaving, { screenX: e.screenX, screenY: e.screenY });
    };
    const onMove = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      if (!(e.buttons & 1)) { onUp(e); return; } // 左键已经在别处抬起来了（没收到它的 pointerup）
      if (press.cancelled) return;
      lastX = e.clientX;
      if (!moving) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) <= START) return;
        if (!lift()) { endPress(); return; }
      }
      // 给了 out 的一行：指针出了窗口就是要离开这一行（各自回到原位），回来了照常
      const beyond = Boolean(latest.current.out) && outside(e);
      lean(e, beyond);
      if (beyond) { away(true); return; }
      if (moving?.leaving) away(false);
      else follow();
      edges.at(e.clientX, e.clientY);
    };
    // 放弃：浏览器取消了指针、窗口失焦、页面藏起来，指针不再被抓着（拿起的那个不在了）
    const giveUp = () => {
      if (!press) return;
      finish(false);
      endPress();
    };
    const onLost = (e: PointerEvent) => { if (moving && press && e.target === press.item) giveUp(); };
    const onHidden = () => { if (document.hidden) giveUp(); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !moving || !press) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      finish(false);
      press.cancelled = true;
    };
    const onClick = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const onScroll = () => { if (moving) follow(); };
    const onDragStart = (e: DragEvent) => { if (press) e.preventDefault(); };
    row.addEventListener('pointerdown', onDown);
    row.addEventListener('dragstart', onDragStart);
    row.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', giveUp, true);
    window.addEventListener('lostpointercapture', onLost, true);
    window.addEventListener('blur', giveUp);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('click', onClick, true);
    return () => {
      giveUp();
      settling = 0;
      letGo(me);
      edges.stop();
      row.removeEventListener('pointerdown', onDown);
      row.removeEventListener('dragstart', onDragStart);
      row.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', giveUp, true);
      window.removeEventListener('lostpointercapture', onLost, true);
      window.removeEventListener('blur', giveUp);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('click', onClick, true);
    };
  }, [rowRef]);
}
