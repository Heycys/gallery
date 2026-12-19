import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, popoverStore, usePopoverOwner } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { foldersStore } from '../../state/folders';
import { swapFile } from '../../state/navigation';
import * as api from '../../workspace/api';
import { previewOf } from '../../../../shared/format-rows.mjs';
import { clampPan, fit, movable, toggleScale, wheelFactor, zoomAround, zoomTo } from '../../../../shared/pan-zoom.mjs';
import { BACKDROPS, backdropStore, pickBackdrop } from '../../state/imageBackdrop';
import { t } from '../../../../shared/i18n/index.mjs';
import type { ViewerProps } from './FileView';
import { useStandingNotice } from './notices';
import './image-view.css';

/**
 * 看图（媒体查看 P4，docs/workbench.md「File views」的 The picture view）：文件视图（FileView.tsx）里图片的那一种，占满一栏。
 * - 比例：1∶1 是图的一个像素对屏幕的一个物理像素（1 / devicePixelRatio 个 CSS 像素）；打开时适应窗口（四周留 24px，不放大超过 1∶1），
 *   窗口变了跟着重新适应，直到读者自己缩放、拖过；能缩到 min(适应, 10%)，放到 32 倍；2 倍以上一个像素画成一格（pixelated）。
 *   滚轮、触控板的捏合（Ctrl+滚轮）绕指针缩放，指针下的那个像素不动；双击在适应和 1∶1 之间（本来就比区域小的在 1∶1 和 2 倍之间），绕双击的点；
 *   比区域大时按住拖动，拖不出图的边。算法是共享的（src/shared/pan-zoom.mjs），编辑器的看图也用它。
 * - 顶栏右边（壳的 tools：每栏有自己的工具槽，全屏时是视图上面自己那一行）：同一层有两张以上图片时 ‹ 3 / 42 ›（同一层、按名字的顺序，只翻图片，被截断的层只在列出来的里面翻，到头不绕回）；
 *   − 比例 +（比例是一个按钮，菜单里适应窗口、原始大小、放大、缩小）；背景三个小方块（棋盘格、白、黑，工作台的偏好 imageBackdrop，全局一个）；
 *   复制图片；全屏。键位（焦点在文件视图里时）：←/→ 翻图，+ − 缩放，0 适应，1 原始大小。
 * - 翻图在同一个标签里换文件（state/navigation.ts swapFile：键跟着换，地址换掉这一条、不加历史）。
 * - 更新：戳变了先等 300ms，再问一次 facts，两次一样才读新的一版（new Image() 加 decode()，成功了才换上去）；尺寸没变，缩放和位置留着，
 *   变了回到适应。新版读不出来：旧图留着，底部的提示条上站着「新版本读不出来，仍显示上一版」（notices.ts，和别的提示同一个位置；这一栏看不见时收起），
 *   下次有变化再试。每次读带一个代数，过期的结果扔掉。
 *   第一次就读不出来时先再问一次 facts：戳变了是换了一版，没变才对壳说 broken（出错页）。
 * - 全屏：整个窗口进全屏，这一栏的文件视图铺满它（菜单、提示、提示条照常在它上面；不让文件视图自己全屏，那样它们都被盖住），
 *   翻图时接着全屏，Esc 或再按一次退出；浏览器不给全屏时只铺满窗口。
 * - 复制图片：画到 canvas 里、导出 PNG 写进剪贴板（ClipboardItem）；SVG 按自己的大小画，长边不超过 4096；动图只复制第一帧，提示里说。
 * 原件只读：不改、不另存。
 */

const GAP = 24;
const SETTLE_MS = 300;
const STEP = 1.25;
/** 缩放的范围，按 1∶1 算：至少 10%（适应窗口更小时到适应），至多 32 倍；2 倍以上画成像素格 */
const LEAST = 0.1;
const MOST = 32;
const PIXELATED = 2;
/** 复制 SVG 时画的长边至多这么多像素 */
const COPY_MOST = 4096;

interface Shown { src: string; stamp: string; width: number; height: number }
interface Look { scale: number; x: number; y: number; fitted: boolean }
interface Box { width: number; height: number }

const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const dpr = () => window.devicePixelRatio || 1;

export function ImageView({ id, rel, name, preview, active, fail, refresh, tools, onFull }: ViewerProps) {
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [look, setLook] = useState<Look>({ scale: 1, x: 0, y: 0, fitted: true });
  const [glide, setGlide] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [stale, setStale] = useState(false);
  const [full, setFull] = useState(false);
  const backdrop = useStore(backdropStore);
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;
  const round = useRef(0);
  // 壳每次画都给新的 fail（refresh 跟着文件走）：读的时候用最新的，换了它们不重读
  const told = useRef({ fail, refresh, onFull });
  told.current = { fail, refresh, onFull };

  // ---------- the picture: read, and read again when its version changes ----------
  const stamp = preview.stamp;
  const looks = preview.looks;
  // 第一版的开头就不像图片：画出来之前就交给出错页（不先闪一下空的区域）
  useLayoutEffect(() => { if (!looks && !shownRef.current) told.current.fail({ kind: 'broken' }); }, [looks, stamp]);
  useEffect(() => {
    if (shownRef.current?.stamp === stamp) return;
    const mine = ++round.current;
    const live = () => mine === round.current;
    const load = async () => {
      // 开头的字节不像图片（写到一半、写坏了；壳把它交给留着上一版的视图：FileView.tsx KEEPS_LAST）
      if (!looks) { if (shownRef.current) setStale(true); else told.current.fail({ kind: 'broken' }); return; }
      const src = api.folderEntryFile(id, rel, stamp);
      const image = new Image();
      image.decoding = 'async';
      image.src = src;
      try {
        await image.decode();
      } catch {
        if (!live()) return;
        const fresh = await told.current.refresh();
        // 换了一版（或不在了）：壳会给新的戳（或出错页），这一次不算
        if (!live() || (fresh && fresh.preview?.stamp !== stamp)) return;
        if (shownRef.current) setStale(true);
        else told.current.fail({ kind: 'broken' });
        return;
      }
      if (!live()) return;
      const width = image.naturalWidth || preview.width || 300;
      const height = image.naturalHeight || preview.height || 150;
      const before = shownRef.current;
      setStale(false);
      setShown({ src, stamp, width, height });
      // 尺寸变了回到适应；没变，缩放和位置留着
      if (!before || before.width !== width || before.height !== height) { setGlide(false); setLook({ scale: 1, x: 0, y: 0, fitted: true }); }
    };
    if (!shownRef.current) { void load(); return () => { round.current += 1; }; }
    // 已经显示着一版：等它写完（300ms 里没再变、再问一次还是这一版）
    const timer = window.setTimeout(() => {
      void told.current.refresh().then(fresh => { if (live() && fresh?.preview?.stamp === stamp) void load(); });
    }, SETTLE_MS);
    return () => { clearTimeout(timer); round.current += 1; };
  }, [id, rel, stamp, looks, preview.width, preview.height]);

  // ---------- the box ----------
  useLayoutEffect(() => {
    const node = stage.current!;
    const measure = () => setBox(prev => {
      const next = { width: node.clientWidth, height: node.clientHeight };
      return prev && prev.width === next.width && prev.height === next.height ? prev : next;
    });
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(node);
    return () => sized.disconnect();
  }, []);

  // ---------- the view ----------
  const one = 1 / dpr();
  const size = shown ? { width: shown.width, height: shown.height } : null;
  const fitted = box && size ? fit(box, size, { gap: GAP, cap: one }) : one;
  const range = { min: Math.min(fitted, LEAST * one), max: MOST * one };
  const view = look.fitted || !box || !size ? { scale: fitted, x: 0, y: 0 } : clampPan(look, box, size);
  const can = box && size ? movable(view, box, size) : false;
  const percent = Math.round(view.scale * dpr() * 100);
  const latest = useRef({ view, box, size, fitted, range, one });
  latest.current = { view, box, size, fitted, range, one };

  /** 缩放到 scale，绕 at（离区域中间的点；不给是中间），glide：有一点过渡（按钮、键、双击），滚轮和拖动没有 */
  const zoom = (scale: number, at: { x: number; y: number } | null = null, smooth = true) => {
    const now = latest.current;
    if (!now.box || !now.size) return;
    const next = clampPan(zoomTo(now.view, scale, at ?? { x: 0, y: 0 }, now.range), now.box, now.size);
    setGlide(smooth);
    setLook({ ...next, fitted: false });
  };
  const toFit = () => { setGlide(true); setLook({ scale: 1, x: 0, y: 0, fitted: true }); };
  const toOne = () => zoom(latest.current.one);
  const step = (factor: number) => { const now = latest.current; zoom(zoomAround(now.view, factor, null, now.range).scale); };
  const pointOf = (event: { clientX: number; clientY: number }) => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: event.clientX - (rect.left + rect.width / 2), y: event.clientY - (rect.top + rect.height / 2) };
  };

  // 滚轮、捏合：绕指针（要 passive: false 才拦得住页面自己的滚动和缩放）
  useEffect(() => {
    const node = stage.current!;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const now = latest.current;
      if (!now.box || !now.size) return;
      zoom(now.view.scale * wheelFactor(event.deltaY, event.deltaMode), pointOf(event), false);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  const onDoubleClick = (event: ReactMouseEvent) => {
    const now = latest.current;
    if (!now.box || !now.size) return;
    const next = toggleScale(now.view.scale, now.fitted, now.one);
    if (next === now.fitted && now.fitted < now.one) toFit();
    else zoom(next, pointOf(event));
  };

  // 拖动：比区域大时按住拖，拖不出图的边
  const drag = useRef<{ pointer: number; x: number; y: number; from: { x: number; y: number } } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    stage.current?.focus({ preventScroll: true });
    if (event.button !== 0 || !can) return;
    event.preventDefault();
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: { x: view.x, y: view.y } };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    const now = latest.current;
    if (!held || held.pointer !== event.pointerId || !now.box || !now.size) return;
    const next = clampPan({ scale: now.view.scale, x: held.from.x + event.clientX - held.x, y: held.from.y + event.clientY - held.y }, now.box, now.size);
    setGlide(false);
    setLook({ ...next, fitted: false });
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };

  // ---------- going through the pictures of its level ----------
  const dir = dirOf(rel);
  const level = useStore(foldersStore, state => state.entries[id]?.[dir]);
  const pictures = useMemo(() => (level && typeof level === 'object' && 'files' in level
    ? level.files.filter(file => !file.link && previewOf(file.name)?.id === 'image').map(file => file.path) : []), [level]);
  const at = pictures.indexOf(rel);
  const through = pictures.length > 1 && at >= 0;
  const go = (by: -1 | 1) => {
    const next = at >= 0 ? pictures[at + by] : undefined;
    if (next) void swapFile(id, next);
  };

  // ---------- full screen: the window full screen, the pane's file view over all of it ----------
  // 记在栏上（翻图时视图换了一个，栏还是这一栏：新的视图接着全屏）；浏览器不给全屏时只铺满窗口，Esc 一样退出
  const paneRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const pane = stage.current?.closest<HTMLElement>('.report-pane') ?? stage.current?.closest<HTMLElement>('.file-view') ?? null;
    paneRef.current = pane;
    if (pane?.hasAttribute(FULL)) setFull(true);
    const changed = () => {
      if (document.fullscreenElement || pane?.getAttribute(FULL) !== 'screen') return;
      pane.removeAttribute(FULL);
      setFull(false);
    };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      if (pane) settleFull(pane);
    };
  }, []);
  // 全屏着告诉壳（壳在铺满窗口的这一层上面画自己的一行，工具挪过去；顶栏被盖住了）；画之前说，不闪一下没有那一行的样子
  useLayoutEffect(() => { told.current.onFull?.(full); }, [full]);
  const toggleFull = () => {
    const pane = paneRef.current;
    if (!pane) return;
    if (full) { leaveFull(pane); setFull(false); return; }
    pane.setAttribute(FULL, 'window');
    setFull(true);
    const asked = document.fullscreenElement ? null : document.documentElement.requestFullscreen?.();
    asked?.then(() => { if (pane.hasAttribute(FULL)) pane.setAttribute(FULL, 'screen'); else void document.exitFullscreen().catch(() => {}); }, () => {});
  };

  // ---------- keys, while the focus is in the file view ----------
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event: KeyboardEvent) => {
    // 开着菜单时键是菜单的（Esc 关它：shortcuts.ts closeTopLayer）
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || popoverStore.get()) return;
    const own = (run: () => void) => { event.preventDefault(); event.stopPropagation(); run(); };
    if (event.key === 'Escape') { if (full) own(toggleFull); }
    else if (event.key === 'ArrowLeft') own(() => go(-1));
    else if (event.key === 'ArrowRight') own(() => go(1));
    else if (event.key === '+' || event.key === '=') own(() => step(STEP));
    else if (event.key === '-' || event.key === '_') own(() => step(1 / STEP));
    else if (event.key === '0') own(toFit);
    else if (event.key === '1') own(toOne);
  };
  useEffect(() => {
    const host = stage.current?.closest<HTMLElement>('.file-view');
    if (!host) return;
    const onKey = (event: KeyboardEvent) => keys.current(event);
    host.addEventListener('keydown', onKey);
    return () => host.removeEventListener('keydown', onKey);
  }, []);
  // 焦点在顶栏上它的工具上（刚按过比例、背景）时键位也是它的：工具在顶栏里，不在文件视图里
  useEffect(() => {
    if (!tools) return;
    const onKey = (event: KeyboardEvent) => { if (!(event.target as Element | null)?.closest?.('input')) keys.current(event); };
    tools.addEventListener('keydown', onKey);
    return () => tools.removeEventListener('keydown', onKey);
  }, [tools]);
  // 打开时焦点没在别处（快速打开关上、翻到这一张）：焦点给它，键位马上能用；侧栏里点开的，焦点留在侧栏
  useEffect(() => {
    const held = document.activeElement;
    const pane = stage.current?.closest('.report-pane');
    if (active && (!held || held === document.body) && (!pane || pane.classList.contains('focused'))) stage.current?.focus({ preventScroll: true });
  }, []);

  // 新版本读不出来：底部的提示条上站着，直到读出一版
  useStandingNotice(stale && active, t('新版本读不出来，仍显示上一版'), { tone: 'error', where: () => stage.current });

  // ---------- the tools (in the top bar) ----------
  const zoomKey = `image-view:zoom:${id}/${rel}`;
  const zoomOpen = usePopoverOwner(zoomKey);
  const zoomEntries = (): MenuEntry[] => [
    { label: t('适应窗口'), kbd: '0', check: look.fitted, onSelect: toFit },
    { label: t('原始大小'), kbd: '1', check: !look.fitted && Math.abs(view.scale - one) < one * 0.005, onSelect: toOne },
    { kind: 'sep' },
    { label: t('放大'), kbd: '+', disabled: view.scale >= range.max, onSelect: () => step(STEP) },
    { label: t('缩小'), kbd: '−', disabled: view.scale <= range.min, onSelect: () => step(1 / STEP) },
  ];
  const svg = rel.toLowerCase().endsWith('.svg');
  const copy = () => { if (shown) copyPicture(shown.src, { svg, type: preview.type, width: shown.width, height: shown.height }); };

  const bar = (
    <>
      {through && (
        <span className="image-view-group image-view-through">
          <button type="button" data-file-fold="chevronLeft" className="icon-btn" aria-label={t('上一张')} data-tip={t('上一张')} data-sub="←" disabled={at <= 0} onClick={() => go(-1)}><Icon name="chevronLeft" /></button>
          <span className="image-view-at">{`${at + 1} / ${pictures.length}`}</span>
          <button type="button" data-file-fold="chevron" className="icon-btn" aria-label={t('下一张')} data-tip={t('下一张')} data-sub="→" disabled={at >= pictures.length - 1} onClick={() => go(1)}><Icon name="chevron" /></button>
        </span>
      )}
      <span className="image-view-group image-view-zoom">
        <button type="button" data-file-fold="minus" className="icon-btn image-view-step" aria-label={t('缩小')} data-tip={t('缩小')} data-sub="−" disabled={!shown || view.scale <= range.min} onClick={() => step(1 / STEP)}><Icon name="minus" /></button>
        <button type="button" className={cls('image-view-percent', zoomOpen && 'menu-open')} aria-label={t('缩放比例')} aria-haspopup="menu" aria-expanded={zoomOpen} disabled={!shown}
          onClick={event => openMenu(event.currentTarget, zoomEntries(), { placement: 'bottom-end', ownerKey: zoomKey })}>{`${percent}%`}</button>
        <button type="button" data-file-fold="plus" className="icon-btn image-view-step" aria-label={t('放大')} data-tip={t('放大')} data-sub="+" disabled={!shown || view.scale >= range.max} onClick={() => step(STEP)}><Icon name="plus" /></button>
      </span>
      <span className="image-view-group image-view-backdrops" role="group" aria-label={t('背景')}>
        {BACKDROPS.map(each => (
          <button key={each.id} type="button" className="image-view-backdrop" data-file-fold="" data-backdrop={each.id} aria-label={each.label} data-tip={each.label} aria-pressed={backdrop === each.id} onClick={() => pickBackdrop(each.id)}>
            <span className="image-view-swatch" />
          </button>
        ))}
      </span>
      <button type="button" className="icon-btn" aria-label={t('复制图片')} data-tip={t('复制图片')} disabled={!shown} onClick={copy}><Icon name="copy" /></button>
      <button type="button" className="icon-btn" aria-label={full ? t('退出全屏') : t('全屏')} data-tip={full ? t('退出全屏') : t('全屏')} onClick={toggleFull}><Icon name={full ? 'shrink' : 'expand'} /></button>
    </>
  );

  const pixelated = !svg && view.scale * dpr() >= PIXELATED - 1e-6;
  // 工具挂到区域外面（React 的事件顺着组件树冒泡：挂在区域里面，按工具的按钮也会算成在区域上按下、拖动、双击）
  return (
    <>
      <div ref={stage} className={cls('image-view', can && 'movable', dragging && 'dragging')} data-backdrop={backdrop} tabIndex={0} aria-label={name}
        data-scale={view.scale.toFixed(4)} data-fitted={look.fitted ? '' : undefined}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick}>
        {shown && (
          <img className={cls('image-view-img', glide && 'glide', pixelated && 'pixelated')} src={shown.src} alt="" draggable={false} decoding="async"
            data-stamp={shown.stamp}
            style={{ width: shown.width, height: shown.height, left: `calc(50% - ${shown.width / 2}px)`, top: `calc(50% - ${shown.height / 2}px)`, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
        )}
      </div>
      {tools && createPortal(bar, tools)}
    </>
  );
}

// ---------- full screen ----------

/** 栏上的记号：全屏着的那一栏（'screen'：窗口进了全屏；'window'：浏览器没给，只铺满窗口） */
const FULL = 'data-image-full';

function leaveFull(pane: HTMLElement) {
  const screen = pane.getAttribute(FULL) === 'screen';
  pane.removeAttribute(FULL);
  if (screen && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

/** 一个看图的视图走了：翻到的下一张接着全屏；翻到的不是图片、出错了、换成了别的，退出全屏（新的那一个还在读 facts 时等它读完） */
function settleFull(pane: HTMLElement) {
  let tries = 0;
  const look = () => {
    if (!pane.hasAttribute(FULL) || pane.querySelector('.image-view')) return;
    if (pane.isConnected && pane.querySelector('.file-view[data-state="loading"]') && tries++ < 100) { window.setTimeout(look, 100); return; }
    leaveFull(pane);
  };
  window.setTimeout(look, 0);
}

// ---------- copying the picture ----------

interface DecoderTrack { animated: boolean; frameCount: number }
interface DecoderLike { tracks: { ready: Promise<void>; selectedTrack: DecoderTrack | null }; close(): void }
type DecoderMaker = { new(init: { data: ArrayBuffer; type: string }): DecoderLike; isTypeSupported(type: string): Promise<boolean> };

/** 有没有不止一帧（WebCodecs 的 ImageDecoder；没有它时当一帧） */
async function animatedOf(blob: Blob, type: string) {
  const Decoder = (globalThis as { ImageDecoder?: DecoderMaker }).ImageDecoder;
  if (!Decoder || !(await Decoder.isTypeSupported(type).catch(() => false))) return false;
  let decoder: DecoderLike | null = null;
  try {
    decoder = new Decoder({ data: await blob.arrayBuffer(), type });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    return Boolean(track?.animated && track.frameCount !== 1);
  } catch {
    return false;
  } finally {
    decoder?.close();
  }
}

/** 这张图画成 PNG：位图从字节解（动图是第一帧，Exif 的方向照转），SVG 按自己的大小画，长边至多 COPY_MOST */
async function pngOf(src: string, { svg, type, width, height }: { svg: boolean; type: string; width: number; height: number }) {
  const response = await fetch(src);
  if (!response.ok) throw new Error(String(response.status));
  const blob = await response.blob();
  const canvas = document.createElement('canvas');
  let animated = false;
  if (svg) {
    const url = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const across = image.naturalWidth || width;
      const down = image.naturalHeight || height;
      const k = Math.min(1, COPY_MOST / Math.max(across, down));
      canvas.width = Math.max(1, Math.round(across * k));
      canvas.height = Math.max(1, Math.round(down * k));
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    bitmap.close();
    animated = await animatedOf(blob, type);
  }
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(made => (made ? resolve(made) : reject(new Error('png'))), 'image/png'));
  return { png, animated };
}

/** 复制图片：剪贴板里是一张 PNG（写剪贴板在点下去的那一刻，PNG 随后做好；浏览器才认它是读者的操作） */
function copyPicture(src: string, kind: { svg: boolean; type: string; width: number; height: number }) {
  const made = pngOf(src, kind);
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'image/png': made.then(each => each.png) })])
    : Promise.reject(new Error('clipboard'));
  void Promise.all([written, made]).then(([, { animated }]) => {
    toast(t('已复制图片'), animated ? { detail: t('只复制了第一帧') } : { routine: true });
  }, () => toast(t('没能复制图片'), { tone: 'error', duration: 5000 }));
}
