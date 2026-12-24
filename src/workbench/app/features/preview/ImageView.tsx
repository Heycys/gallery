import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, popoverStore } from '../../components/Popover';
import { setToastRoom, toast } from '../../components/Toast';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { foldersStore } from '../../state/folders';
import { backdropStore } from '../../state/imageBackdrop';
import { navStore, openFileInfo, openInPane, swapFile } from '../../state/navigation';
import { splitStore } from '../../state/split';
import * as api from '../../workspace/api';
import { uploadFile } from '../../workspace/transfer';
import { previewOf } from '../../../../shared/format-rows.mjs';
import { clampPan, fit, movable, toggleScale, wheelFactor, zoomAround, zoomTo } from '../../../../shared/pan-zoom.mjs';
import { SHAPES, editedSize, settledEdit, shapedFrame, turnedRect, turnedSize, unturnedRect, wholeFrame, type Edit, type Rect } from '../../../../shared/picture-edit.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import { NestedMenu } from '../sidebar/collectionMenus';
import type { ViewerProps } from './FileView';
import { paneOf, useStandingNotice } from './notices';
import { PictureBar, backdropEntries, backdropName } from './PictureBar';
import { PictureCrop } from './PictureCrop';
import { animatedOf, pictureOf, pixelsOf, pngOf, sourceOf, writable, type Source } from './pictureEdit';
import './image-view.css';

/**
 * 看图（媒体查看 P4，docs/workbench.md「File views」的 The picture view）：文件视图（FileView.tsx）里图片的那一种，占满一栏。
 * - 比例：1∶1 是图的一个像素（它自己的，不是浏览器照 EXIF 的密度报的：pictureEdit.ts pixelsOf）对屏幕的一个物理像素（1 / devicePixelRatio 个 CSS 像素）；打开时适应窗口（四周留 24px，底下给 bar 让出地方，不放大超过 1∶1；
 *   放得下的小图还在正中），窗口变了跟着重新适应，直到读者自己缩放、拖过；能缩到 min(适应, 10%)，放到 32 倍；2 倍以上一个像素画成一格（pixelated）。
 *   滚轮、触控板的捏合（Ctrl+滚轮）绕指针缩放，指针下的那个像素不动；双击在适应和 1∶1 之间（本来就比区域小的在 1∶1 和 2 倍之间），绕双击的点；
 *   比区域大时按住拖动，拖不出图的边（底下能拖到 bar 上面）。算法是共享的（src/shared/pan-zoom.mjs），编辑器的看图也用它。
 * - 工具：底部居中悬浮的一条 bar（PictureBar.tsx；用户 2026-12-22：“顶栏不用塞那么多功能选项，直接在底部居中悬浮有一个圆角矩形的功能bar就好”）：
 *   同一层有两张以上图片时 ‹ 3 / 42 ›（同一层、按名字的顺序，只翻图片，被截断的层只在列出来的里面翻，到头不绕回）、比例、裁剪、旋转、背景、复制；
 *   图上右键（和菜单键）是复制图片、裁剪、旋转、全屏、背景。底部的提示条站到 bar 上面（setToastRoom）。
 *   键位（焦点在文件视图里时）：←/→ 翻图，+ − 缩放，0 适应，1 原始大小，F 全屏。
 * - 旋转、裁剪：先只是看到的样子（edit：先裁再转，按图的像素记），文件没动；缩放、拖动、比例、复制都按转过、裁过的图算。有了改动 bar 上是「取消」「另存为副本」「保存」
 *   （PictureBar.tsx），翻页、关掉就等于没改。裁剪时图是整张的，框在图上拖（PictureCrop.tsx），Enter 完成，Esc 退出。
 *   保存、另存：在浏览器里做出新的图（pictureEdit.ts：能不重编就不重编），传上去，服务器写（src/server/picture-write.mjs：保存以前的那一份留着，提示条上的「撤销」把它放回去；
 *   外面刚改过这张图时不盖）。
 * - 翻图在同一个标签里换文件（state/navigation.ts swapFile：键跟着换，地址换掉这一条、不加历史）；另存以后也这样跳到副本，除非写着的时候读者去了别处
 *   （点了分屏的另一栏，这个标签换了别的）：那就不跳，提示条上给「打开」（openCopy），这一栏回到原来的图。
 * - 更新：戳变了先等 300ms，再问一次 facts，两次一样才读新的一版（new Image() 加 decode()，成功了才换上去）；尺寸没变，缩放和位置留着，
 *   变了回到适应。新版读不出来：旧图留着，底部的提示条上站着「新版本读不出来，仍显示上一版」（notices.ts，和别的提示同一个位置；这一栏看不见时收起），
 *   下次有变化再试。每次读带一个代数，过期的结果扔掉。
 *   第一次就读不出来时先再问一次 facts：戳变了是换了一版，没变才对壳说 broken（出错页）。
 *   有没保存的改动时先不换（它是照现在这一版改的）：取消以后再换上，保存会说外面改过。
 * - 全屏：整个窗口进全屏，这一栏的文件视图铺满它，只有图和 bar（菜单、提示、提示条照常在它上面；不让文件视图自己全屏，那样它们都被盖住），
 *   翻图时接着全屏，Esc、F 或 bar 上的「退出全屏」退出；浏览器不给全屏时只铺满窗口。
 * - 复制图片：画到 canvas 里、导出 PNG 写进剪贴板（ClipboardItem），是看到的样子；SVG 按自己的大小画，长边不超过 4096；动图只复制第一帧，提示里说。
 */

const GAP = 24;
/** 底下给 bar 让出的：它离底 16、高 40，图离它 12（image-view.css .image-bar） */
const FOOT = 68;
const SETTLE_MS = 300;
const STEP = 1.25;
/** 缩放的范围，按 1∶1 算：至少 10%（适应窗口更小时到适应），至多 32 倍；2 倍以上画成像素格 */
const LEAST = 0.1;
const MOST = 32;
const PIXELATED = 2;
/** 裁剪时长边不到这么多 CSS 像素的小图放大着裁（整数倍），不然框没地方拖 */
const CROP_LEAST = 160;
/** 保存、另存超过这么久，按钮上才说正在做 */
const SLOW_MS = 500;
const SPIN_MS = 160;
const LEAVE_MS = 800; // 指针离开 bar 多久以后它才回到正中

interface Shown { src: string; stamp: string; width: number; height: number }
interface Look { scale: number; x: number; y: number; fitted: boolean }
interface Box { width: number; height: number }

const FITTED: Look = { scale: 1, x: 0, y: 0, fitted: true };
const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const dpr = () => window.devicePixelRatio || 1;

/** 图在它露出来的那一块里怎么摆：转 turns 个 90°，留下的那一块的左上角对着原点（没转没裁时不用摆） */
function laid(natural: Box, { turns, crop }: Edit) {
  const part = crop ? turnedRect(crop, natural, turns) : { x: 0, y: 0 };
  if (!turns && !part.x && !part.y) return undefined;
  const [x, y] = turns === 1 ? [natural.height, 0] : turns === 2 ? [natural.width, natural.height] : turns === 3 ? [0, natural.width] : [0, 0];
  return `translate(${x - part.x}px, ${y - part.y}px) rotate(${turns * 90}deg)`;
}

export function ImageView({ id, rel, name, preview, active, fail, refresh, pane }: ViewerProps) {
  const stage = useRef<HTMLDivElement>(null);
  const pic = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [look, setLook] = useState<Look>(FITTED);
  const [glide, setGlide] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [stale, setStale] = useState(false);
  const [full, setFull] = useState(false);
  // 没保存的改动；正在裁剪（框是转过以后那张图的像素，back：退出时回到的缩放和位置）；正在写文件
  const [edit, setEdit] = useState<Edit | null>(null);
  const [crop, setCrop] = useState<{ frame: Rect; shape: string; back: Look } | null>(null);
  const [busy, setBusy] = useState<'save' | 'copy' | null>(null);
  const [slow, setSlow] = useState(false);
  const shape = useRef('free');
  const backdrop = useStore(backdropStore);
  const shownRef = useRef<Shown | null>(null);
  shownRef.current = shown;
  const round = useRef(0);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  // 壳每次画都给新的 fail（refresh 跟着文件走）：读的时候用最新的，换了它们不重读
  const told = useRef({ fail, refresh });
  told.current = { fail, refresh };

  // ---------- the picture: read, and read again when its version changes ----------
  const stamp = preview.stamp;
  const looks = preview.looks;
  const svg = rel.toLowerCase().endsWith('.svg');
  const held = Boolean(edit || crop);
  /** 读一版（解出来才算）；读不出来抛错。head：它的文件头说的大小（刚写好的那一版还没有 facts，是写的人知道的） */
  const taken = async (version: string, head: { width?: number; height?: number; format?: string } = preview): Promise<Shown> => {
    const src = api.folderEntryFile(id, rel, version);
    const image = new Image();
    image.decoding = 'async';
    image.src = src;
    await image.decode();
    const said = { width: image.naturalWidth || preview.width || 300, height: image.naturalHeight || preview.height || 150 };
    return { src, stamp: version, ...(svg ? said : await pixelsOf(src, said, head)) };
  };
  /** 换上一版：和看着的（was）一样大时缩放和位置留着，不一样回到适应 */
  const put = (next: Shown, was: Box | null) => {
    setStale(false);
    setShown(next);
    if (!was || was.width !== next.width || was.height !== next.height) { setGlide(false); setLook(FITTED); }
  };
  // 第一版的开头就不像图片：画出来之前就交给出错页（不先闪一下空的区域）
  useLayoutEffect(() => { if (!looks && !shownRef.current) told.current.fail({ kind: 'broken' }); }, [looks, stamp]);
  useEffect(() => {
    if (held || shownRef.current?.stamp === stamp) return;
    const mine = ++round.current;
    const current = () => mine === round.current;
    const load = async () => {
      // 开头的字节不像图片（写到一半、写坏了；壳把它交给留着上一版的视图：FileView.tsx KEEPS_LAST）
      if (!looks) { if (shownRef.current) setStale(true); else told.current.fail({ kind: 'broken' }); return; }
      let next: Shown;
      try {
        next = await taken(stamp);
      } catch {
        if (!current()) return;
        const fresh = await told.current.refresh();
        // 换了一版（或不在了）：壳会给新的戳（或出错页），这一次不算
        if (!current() || (fresh && fresh.preview?.stamp !== stamp)) return;
        if (shownRef.current) setStale(true);
        else told.current.fail({ kind: 'broken' });
        return;
      }
      if (current()) put(next, shownRef.current);
    };
    if (!shownRef.current) { void load(); return () => { round.current += 1; }; }
    // 已经显示着一版：等它写完（300ms 里没再变、再问一次还是这一版）
    const timer = window.setTimeout(() => {
      void told.current.refresh().then(fresh => { if (current() && fresh?.preview?.stamp === stamp) void load(); });
    }, SETTLE_MS);
    return () => { clearTimeout(timer); round.current += 1; };
  }, [id, rel, stamp, looks, held, preview.width, preview.height]);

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
  // 画的是哪一块：平时照改动；裁剪时是整张（转过的照转过的）
  const drawn: Edit = { turns: edit?.turns ?? 0, crop: crop ? null : edit?.crop ?? null };
  const one = 1 / dpr();
  const size = shown ? editedSize(shown, drawn) : null;
  const small = crop && size ? Math.max(1, Math.ceil(CROP_LEAST / (Math.max(size.width, size.height) * one))) : 1;
  const fitted = box && size ? fit(box, size, { gap: GAP, cap: one * small, foot: FOOT }) : one;
  const range = { min: Math.min(fitted, LEAST * one), max: MOST * one };
  const fits = look.fitted || Boolean(crop);
  const view = box && size ? clampPan(fits ? { scale: fitted, x: 0, y: 0 } : look, box, size, { foot: FOOT }) : { scale: fitted, x: 0, y: 0 };
  const can = box && size && !crop ? movable(view, box, size, { foot: FOOT }) : false;
  const percent = Math.round(view.scale * dpr() * 100);
  const latest = useRef({ view, box, size, fitted, range, one, cropping: Boolean(crop) });
  latest.current = { view, box, size, fitted, range, one, cropping: Boolean(crop) };

  /** 缩放到 scale，绕 at（离区域中间的点；不给是中间），glide：有一点过渡（按钮、键、双击），滚轮和拖动没有 */
  const zoom = (scale: number, at: { x: number; y: number } | null = null, smooth = true) => {
    const now = latest.current;
    if (!now.box || !now.size || now.cropping) return;
    const next = clampPan(zoomTo(now.view, scale, at ?? { x: 0, y: 0 }, now.range), now.box, now.size, { foot: FOOT });
    setGlide(smooth);
    setLook({ ...next, fitted: false });
  };
  const toFit = () => { setGlide(true); setLook(FITTED); };
  const toOne = () => zoom(latest.current.one);
  const step = (factor: number) => { const now = latest.current; zoom(zoomAround(now.view, factor, null, now.range).scale); };
  const pointOf = (event: { clientX: number; clientY: number }) => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: event.clientX - (rect.left + rect.width / 2), y: event.clientY - (rect.top + rect.height / 2) };
  };

  // 滚轮、捏合：绕指针（要 passive: false 才拦得住页面自己的滚动和缩放；bar 上的捏合也拦住，它不在图上，不缩放图）
  useEffect(() => {
    const node = stage.current!;
    const over = bar.current!;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const now = latest.current;
      if (!now.box || !now.size) return;
      zoom(now.view.scale * wheelFactor(event.deltaY, event.deltaMode), pointOf(event), false);
    };
    const onBar = (event: WheelEvent) => { if (event.ctrlKey) event.preventDefault(); };
    node.addEventListener('wheel', onWheel, { passive: false });
    over.addEventListener('wheel', onBar, { passive: false });
    return () => { node.removeEventListener('wheel', onWheel); over.removeEventListener('wheel', onBar); };
  }, []);

  const onDoubleClick = (event: ReactMouseEvent) => {
    const now = latest.current;
    if (!now.box || !now.size || now.cropping) return;
    const next = toggleScale(now.view.scale, now.fitted, now.one);
    if (next === now.fitted && now.fitted < now.one) toFit();
    else zoom(next, pointOf(event));
  };

  // 拖动：比区域大时按住拖，拖不出图的边
  const drag = useRef<{ pointer: number; x: number; y: number; from: { x: number; y: number } } | null>(null);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // 裁剪时按在框外面：什么也不做，焦点留在框上
    if (crop) { event.preventDefault(); return; }
    stage.current?.focus({ preventScroll: true });
    if (event.button !== 0 || !can) return;
    event.preventDefault();
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, from: { x: view.x, y: view.y } };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const now = latest.current;
    const from = drag.current;
    if (!from || from.pointer !== event.pointerId || !now.box || !now.size) return;
    const next = clampPan({ scale: now.view.scale, x: from.from.x + event.clientX - from.x, y: from.from.y + event.clientY - from.y }, now.box, now.size, { foot: FOOT });
    setGlide(false);
    setLook({ ...next, fitted: false });
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };

  // ---------- turning and cropping it (the file as it was until 保存) ----------
  const toStage = () => stage.current?.focus({ preventScroll: true });
  /** 看着的那一版的字节：开始改的时候就读好留着（外面随后换了一版，也还能照看到的这一版另存），没有改动了就放掉 */
  const source = useRef<{ stamp: string; read: Promise<Source> } | null>(null);
  const sourceNow = () => {
    const now = shownRef.current!;
    if (source.current?.stamp !== now.stamp) {
      const mine = { stamp: now.stamp, read: sourceOf(now.src, preview.type, svg) };
      source.current = mine;
      mine.read.catch(() => { if (source.current === mine) source.current = null; }); // 下次再读
    }
    return source.current!.read;
  };
  useEffect(() => { if (!held) source.current = null; }, [held]);

  const spun = useRef<Look | null>(null);
  const spin = useRef<Animation | null>(null);
  const turn = (from: HTMLElement | null = null) => {
    if (!shown || busy || crop) return;
    void sourceNow();
    const was = latest.current.view;
    spun.current = { ...was, fitted: look.fitted };
    if (from) { const rect = from.getBoundingClientRect(); under.current = rect.left + rect.width / 2; }
    setGlide(false);
    setEdit(settledEdit({ turns: (edit?.turns ?? 0) + 1, crop: edit?.crop ?? null }, shown));
    // 中间的那一点还在中间
    if (!look.fitted) setLook({ scale: was.scale, x: -was.y, y: was.x, fitted: false });
  };
  // 转的那一下：从转之前的样子转到现在的样子（减少动态效果时直接换）
  useLayoutEffect(() => {
    const was = spun.current;
    spun.current = null;
    spin.current?.cancel();
    spin.current = null;
    if (!was || !pic.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    spin.current = pic.current.animate([
      { transform: `translate(${was.x}px, ${was.y}px) rotate(-90deg) scale(${was.scale})` },
      { transform: `translate(${view.x}px, ${view.y}px) rotate(0deg) scale(${view.scale})` },
    ], { duration: SPIN_MS, easing: 'cubic-bezier(.2, 0, 0, 1)' });
  }, [edit]);
  // 按了旋转，bar 换成另一个样子：挪一点，让旋转的按钮还在指针下面（接着按就接着转）；指针离开 bar 一会儿没回来、保存了或取消了再回到正中
  const under = useRef<number | null>(null);
  useLayoutEffect(() => {
    const at = under.current;
    under.current = null;
    const node = bar.current;
    const button = node?.querySelector('[data-bar="turn"]');
    if (at === null || !node || !button || !box) { centerBar(); return; }
    node.style.transition = 'none';
    node.style.transform = 'none';
    const rect = button.getBoundingClientRect();
    const most = Math.max(0, Math.floor((box.width - node.offsetWidth) / 2) - 12);
    const by = Math.round(Math.max(-most, Math.min(most, at - (rect.left + rect.width / 2))));
    node.style.transform = by ? `translateX(${by}px)` : '';
  }, [edit]);
  const centerBar = () => { bar.current?.style.removeProperty('transition'); bar.current?.style.removeProperty('transform'); };
  // 手划去按「取消」常常先出了 bar 再进来：马上归位的话，「保存」正好滑到「取消」原来的地方，按下去就写了文件
  const leaving = useRef(0);
  const enterBar = () => window.clearTimeout(leaving.current);
  const leaveBar = () => { enterBar(); leaving.current = window.setTimeout(centerBar, LEAVE_MS); };
  useEffect(() => enterBar, []);
  const cropping = Boolean(crop);
  useLayoutEffect(centerBar, [cropping]);

  const startCrop = () => {
    if (!shown || busy || crop) return;
    void sourceNow();
    const turns = edit?.turns ?? 0;
    setGlide(false);
    setCrop({
      frame: edit?.crop ? turnedRect(edit.crop, shown, turns) : { x: 0, y: 0, ...turnedSize(shown, turns) },
      shape: edit?.crop ? shape.current : 'free',
      back: look,
    });
  };
  const endCrop = (done: boolean) => {
    if (!shown || !crop) return;
    if (done) {
      const turns = edit?.turns ?? 0;
      const kept = settledEdit({ turns, crop: unturnedRect(wholeFrame(crop.frame, turnedSize(shown, turns)), shown, turns) }, shown);
      const was = editedSize(shown, edit);
      const now = editedSize(shown, kept);
      shape.current = crop.shape;
      setEdit(kept);
      setLook(was.width === now.width && was.height === now.height ? crop.back : FITTED);
    } else setLook(crop.back);
    setGlide(false);
    setCrop(null);
    toStage();
  };
  const pickShape = (next: string) => {
    if (!shown || !crop) return;
    const ratio = SHAPES.find(each => each.id === next)?.ratio ?? null;
    setCrop({ ...crop, shape: next, frame: shapedFrame(crop.frame, ratio, turnedSize(shown, edit?.turns ?? 0)) });
  };
  const dropEdit = () => {
    if (busy) return;
    setGlide(false);
    setEdit(null);
    setLook(FITTED);
    toStage();
  };

  // ---------- writing it ----------
  const writes = preview.writes === 'save' && !writable({ format: preview.format, animated: preview.animated }) ? 'copy' : preview.writes ?? null;
  const write = async (how: 'save' | 'copy') => {
    const now = shownRef.current;
    if (!now || !edit || busy) return;
    const made = edit;
    const at = paneOf(stage.current);
    setBusy(how);
    toStage();
    try {
      const bytes = await sourceNow().then(read => pictureOf(read, now, made, how === 'save')).catch(() => { throw new Error(t('这张图没能改好，没有保存')); });
      if (!bytes) throw new Error(t('这种图不能改原文件，可以另存为副本'));
      const upload = await uploadFile(new File([bytes], name));
      if (how === 'copy') {
        const copy = await api.writePicture<{ path: string; name: string }>(id, { how, path: rel, upload });
        // 写着的时候读者去了别处（分屏的另一栏、别的文件）：不把他正看着的换掉
        const current = navStore.get().current;
        const here = live.current && current?.kind === 'file' && current.slug === slugOf(id, rel);
        toast(t('已另存为「{0}」', copy.name), { pane: at, ...(here ? {} : { duration: 8000, action: t('打开'), onAction: () => openCopy(id, rel, copy.path) }) });
        if (here) await swapFile(id, copy.path);
        else if (live.current) { setGlide(false); setEdit(null); setLook(FITTED); }
        return;
      }
      const saved = await api.writePicture<{ stamp: string; undo: string | null }>(id, { how, path: rel, stamp: now.stamp, upload });
      const next = saved.stamp === now.stamp ? now : live.current ? await taken(saved.stamp, { ...editedSize(now, made), format: preview.format }).catch(() => null) : null;
      const undo = saved.undo;
      toast(t('已保存'), { pane: at, ...(undo ? { duration: 8000, action: t('撤销'), onAction: () => void putBack(id, rel, undo, at, told.current.refresh) } : {}) });
      if (!live.current) return;
      // 存好的那一版和改动一起换上：看到的样子不动
      round.current += 1;
      if (next && next !== now) put(next, editedSize(now, made));
      setEdit(null);
      void told.current.refresh();
    } catch (error) {
      toast((error as Error).message, { tone: 'error', duration: 5000, pane: at });
    } finally {
      if (live.current) setBusy(null);
    }
  };
  useEffect(() => {
    if (!busy) { setSlow(false); return undefined; }
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [busy]);

  // ---------- going through the pictures of its level ----------
  const dir = dirOf(rel);
  const level = useStore(foldersStore, state => state.entries[id]?.[dir]);
  const pictures = useMemo(() => (level && typeof level === 'object' && 'files' in level
    ? level.files.filter(file => !file.link && previewOf(file.name)?.id === 'image').map(file => file.path) : []), [level]);
  const at = pictures.indexOf(rel);
  const through = pictures.length > 1 && at >= 0 ? { at: at + 1, of: pictures.length } : null;
  const go = (by: -1 | 1) => {
    const next = at >= 0 ? pictures[at + by] : undefined;
    if (next && !busy) void swapFile(id, next);
  };

  // ---------- full screen: the window full screen, the pane's file view over all of it ----------
  // 记在栏上（翻图时视图换了一个，栏还是这一栏：新的视图接着全屏）；浏览器不给全屏时只铺满窗口，Esc 一样退出
  const paneRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const own = stage.current?.closest<HTMLElement>('.report-pane') ?? stage.current?.closest<HTMLElement>('.file-view') ?? null;
    paneRef.current = own;
    if (own?.hasAttribute(FULL)) setFull(true);
    const changed = () => {
      if (document.fullscreenElement || own?.getAttribute(FULL) !== 'screen') return;
      own.removeAttribute(FULL);
      setFull(false);
    };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      if (own) settleFull(own);
    };
  }, []);
  const toggleFull = () => {
    const own = paneRef.current;
    if (!own) return;
    toStage(); // 「退出全屏」这个按钮随后就没了
    if (full) { leaveFull(own); setFull(false); return; }
    own.setAttribute(FULL, 'window');
    setFull(true);
    const asked = document.fullscreenElement ? null : document.documentElement.requestFullscreen?.();
    asked?.then(() => { if (own.hasAttribute(FULL)) own.setAttribute(FULL, 'screen'); else void document.exitFullscreen().catch(() => {}); }, () => {});
  };
  // 窗口全屏时 Esc 是浏览器的（退出全屏，页面收不到）：裁剪的这一阵要过来，第一下先退出裁剪（按住照样退出全屏）
  useEffect(() => {
    const keyboard = (navigator as { keyboard?: { lock?(keys: string[]): Promise<void>; unlock?(): void } }).keyboard;
    if (!full || !cropping || !keyboard?.lock) return undefined;
    keyboard.lock(['Escape']).catch(() => {});
    return () => keyboard.unlock?.();
  }, [full, cropping]);

  // ---------- the bar's room: the line at the bottom stands over it ----------
  useLayoutEffect(() => {
    if (!active || !bar.current) return undefined;
    setToastRoom(Math.round(window.innerHeight - bar.current.getBoundingClientRect().top), pane);
    return () => setToastRoom(0, pane);
  }, [active, pane, box, full]);

  // ---------- keys, while the focus is in the file view ----------
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event: KeyboardEvent) => {
    // 开着菜单时键是菜单的（Esc 关它：shortcuts.ts closeTopLayer）
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || popoverStore.get()) return;
    const own = (run: () => void) => { event.preventDefault(); event.stopPropagation(); run(); };
    if (event.key === 'f' || event.key === 'F') { if (!event.repeat) own(toggleFull); }
    else if (crop) {
      // 框上的方向键是框的（PictureCrop.tsx），按钮上的 Enter 是按钮的
      if (event.key === 'Escape') own(() => endCrop(false));
      else if (event.key === 'Enter' && !(event.target as Element | null)?.closest?.('button')) own(() => endCrop(true));
    }
    else if (event.key === 'Escape') { if (full) own(toggleFull); }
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
  // 打开时焦点没在别处（快速打开关上、翻到这一张）：焦点给它，键位马上能用；侧栏里点开的，焦点留在侧栏
  useEffect(() => {
    const focused = document.activeElement;
    const own = stage.current?.closest('.report-pane');
    if (active && (!focused || focused === document.body) && (!own || own.classList.contains('focused'))) stage.current?.focus({ preventScroll: true });
  }, []);

  // 新版本读不出来：底部的提示条上站着，直到读出一版
  useStandingNotice(stale && active, t('新版本读不出来，仍显示上一版'), { tone: 'error', where: () => stage.current });

  // ---------- the scale's menu, the picture's own ----------
  const zoomEntries = (): MenuEntry[] => [
    { label: t('适应窗口'), kbd: '0', check: look.fitted, onSelect: toFit },
    { label: t('原始大小'), kbd: '1', check: !look.fitted && Math.abs(view.scale - one) < one * 0.005, onSelect: toOne },
    { kind: 'sep' },
    { label: t('放大'), kbd: '+', disabled: view.scale >= range.max, onSelect: () => step(STEP) },
    { label: t('缩小'), kbd: '−', disabled: view.scale <= range.min, onSelect: () => step(1 / STEP) },
  ];
  const copy = () => { if (shown) copyPicture(edit ? sourceNow() : sourceOf(shown.src, preview.type, svg), shown, edit, paneOf(stage.current)); };
  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (crop) return;
    // 菜单键、Shift+F10 打开的在区域正中，焦点在第一项上（Chrome 里键盘来的右键菜单事件没有按键：-1；Mac 上按住 Control 点的是 0）
    const keyed = event.button < 0;
    const rect = event.currentTarget.getBoundingClientRect();
    const off = !shown || Boolean(busy);
    openMenu(event.currentTarget, [
      { icon: 'copy', label: t('复制图片'), disabled: !shown, onSelect: copy },
      { icon: 'crop', label: t('裁剪'), disabled: off, onSelect: startCrop },
      { icon: 'rotate', label: t('旋转'), disabled: off, onSelect: () => turn() },
      { icon: full ? 'shrink' : 'expand', label: full ? t('退出全屏') : t('全屏'), kbd: 'F', onSelect: toggleFull },
      { icon: 'backdrop', label: backdropName(), submenu: () => <NestedMenu entries={backdropEntries()} /> },
    ], { ownerKey: `image-view:menu:${id}/${rel}`, point: keyed ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: event.clientX, y: event.clientY }, first: keyed });
  };

  const pixelated = !svg && view.scale * dpr() >= PIXELATED - 1e-6;
  const place = box && size ? { left: box.width / 2 + view.x - (size.width * view.scale) / 2, top: box.height / 2 + view.y - (size.height * view.scale) / 2, scale: view.scale } : null;
  // bar 和区域并排（不在区域里面）：按它、在它上面滚、双击都不算在图上
  return (
    <div className="image-view-space">
      <div ref={stage} className={cls('image-view', can && 'movable', dragging && 'dragging')} data-backdrop={backdrop} tabIndex={0} aria-label={name}
        data-scale={view.scale.toFixed(4)} data-fitted={fits ? '' : undefined} data-turns={drawn.turns || undefined} data-cropped={drawn.crop ? '' : undefined}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onDoubleClick={onDoubleClick} onContextMenu={onContextMenu}>
        {shown && size && (
          <div ref={pic} className={cls('image-view-pic', glide && 'glide', drawn.crop && 'cropped')}
            style={{ width: size.width, height: size.height, left: `calc(50% - ${size.width / 2}px)`, top: `calc(50% - ${size.height / 2}px)`, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
            <img className={cls('image-view-img', pixelated && 'pixelated')} src={shown.src} alt="" draggable={false} decoding="async"
              data-stamp={shown.stamp} style={{ width: shown.width, height: shown.height, transform: laid(shown, drawn) }} />
          </div>
        )}
        {crop && size && place && <PictureCrop frame={crop.frame} shape={crop.shape} size={size} place={place} onFrame={frame => setCrop(was => was && { ...was, frame })} />}
      </div>
      <PictureBar at={bar} room={box?.width ?? 0} mode={crop ? 'crop' : edit ? 'edited' : 'look'} ready={Boolean(shown)} busy={busy} slow={slow} file={`${id}/${rel}`} through={through}
        percent={percent} zoomEntries={zoomEntries} full={full} writes={writes} shape={crop?.shape ?? 'free'}
        onGo={go} onCrop={startCrop} onTurn={turn} onCopy={copy} onFull={toggleFull} onShape={pickShape} onCropDone={() => endCrop(true)}
        onCancel={() => { if (crop) endCrop(false); else dropEdit(); }} onWrite={how => void write(how)} onEnter={enterBar} onLeave={leaveBar} />
    </div>
  );
}

const slugOf = (id: string, rel: string) => `~${id}/${rel}`;
/** 提示条上的「打开」：另存的那一份。原来的图还显示在分屏的另一栏时在那一栏里换，别的时候和侧栏里点它一样 */
function openCopy(id: string, rel: string, path: string) {
  const { other } = splitStore.get();
  if (other?.target.kind === 'file' && other.target.slug === slugOf(id, rel)) void openInPane({ kind: 'file', slug: slugOf(id, path) }, other.pane);
  else void openFileInfo(id, path);
}

/** 「撤销」：把保存以前的字节原样放回去（保存以后又被改过时服务器不放，说一句） */
async function putBack(id: string, rel: string, undo: string, pane: string | undefined, refresh: () => Promise<unknown>) {
  try {
    await api.writePicture(id, { how: 'undo', path: rel, undo });
    toast(t('已撤销'), { pane });
    void refresh();
  } catch (error) {
    toast((error as Error).message, { tone: 'error', duration: 5000, pane });
  }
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

/** 复制图片：剪贴板里是一张 PNG，是看到的样子（写剪贴板在点下去的那一刻，PNG 随后做好；浏览器才认它是读者的操作） */
function copyPicture(read: Promise<Source>, natural: Box, edit: Edit | null, pane: string | undefined) {
  const made = read.then(async source => ({ png: await pngOf(source, natural, edit), animated: await animatedOf(source) }));
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'image/png': made.then(each => each.png) })])
    : Promise.reject(new Error('clipboard'));
  void Promise.all([written, made]).then(([, { animated }]) => {
    toast(t('已复制图片'), animated ? { detail: t('只复制了第一帧'), pane } : { routine: true, pane });
  }, () => toast(t('没能复制图片'), { tone: 'error', duration: 5000, pane }));
}
