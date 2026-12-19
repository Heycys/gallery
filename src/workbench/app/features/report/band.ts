import { UI_ICONS } from '../../../../shared/ui-icons.mjs';
import { setToastAside } from '../../components/Toast';
import { command } from '../../session/sessionStore';
import { paneOfFrame } from '../../session/frames';
import { splitStore } from '../../state/split';

/**
 * 多维表格的记录详情在侧边打开时，它的工具栏画在工作台的顶栏这一条里（用户 2026-11-29：面板的顶栏要正好和编辑区的顶栏重叠、一样高）：
 * 详情在报告页的 iframe 里，从顶栏下面开始；它把工具栏借给工作台（套件的 peek.js 发 doc-record-band，报告页的会话转成 iframe 元素上的
 * gallery-record-band，见 editor/page/session.mjs），工作台在顶栏右端画一块同宽的面板（详情的底色、左边的细线和阴影，都是页面说的），
 * 里面是它的工具：收起、居中打开、上一条、下一条、第几条、···，字也是页面给的；面板接着详情往下，看起来是一整块，详情自己不再画这一条。
 * - 事件是同步转来的：详情滑进来、拖宽、滑出去的那一刻工作台这一块也开始，同一帧里一起动（动的时长、曲线也是页面给的），不对不齐；
 * - 取消事件就是告诉页面「这一条我画了」；旧的工作台不取消，页面照旧在详情里画自己的工具栏；
 * - 点一个工具：会话命令 record-tool（哪一份详情、哪个工具；···还带按钮在 iframe 里的位置，菜单在那下面开），页面当作点了它自己的那个按钮；
 *   按下不抢焦点（焦点还在页面里，↑ ↓ Esc 照常）；提示是工作台的 data-tip；
 * - 只认显示着的那个 iframe：后台载入的不理，它被换下、拿走，或者报告区藏起来（打开的是扩展的条目：网页）时这一块马上拿走或藏起来；
 * - 盖在顶栏上（顶栏右端的按钮这时被盖住），在详情卡片的遮罩（.card-underlay）下面：卡片开着时它和顶栏一起变暗；
 * - 它在的时候工作台的提示条在窗口去掉它的宽以后剩下的那一段里居中（Toast.tsx setToastAside），不盖在详情上；它走了就回到正中；
 * - 左边拖宽度的那条边（用户 2026-11-29：要和左侧栏那条一模一样、顶到最上面）：页面说了 edge 就在这一块的左边画顶栏这一段（.record-band-edge），
 *   页面里那一段从框顶接着往下；指针在页面那段上或页面在拖时页面说 lit，两段一起亮；指针移上这一段、按下、拖、松开都用会话命令 record-edge 告诉页面
 *   （hover、press、move 带离按下处的 dx、release），页面当作在它自己那段上，宽度由页面改、再借回来，两段同一帧变宽。
 * - 分屏（SV3，两栏都在时，折叠也算）时不借：顶栏只有一条，分不清是哪一栏的，所以不取消事件，页面照旧在详情里画自己的工具栏
 *   （这是旧工作台的那条退路）；进分屏时画着的这一块马上拿走，页面的框跟着变窄、再说一次时（peek.js 的 tellAgain）就自己画了。
 * 返回停止的函数。
 */
export function watchBand(view: HTMLElement): () => void {
  /** 借出工具栏的 iframe（只有一个：显示着的那个） */
  let owner: HTMLIFrameElement | null = null;
  /** 开着的详情（一个多维表格一份），按打开的先后：最后一个在最上面，画的是它 */
  const lent = new Map<string, Lent>();
  /** 画着的那一块，和它画的是谁的 */
  let band: HTMLElement | null = null;
  let drawn = '';
  let drawnKey: string | null = null;
  /** 拖宽度的边在顶栏这一段（页面说了 edge 才有），一直是同一个元素：换工具时不拿走它，拖着时不丢指针 */
  let edge: HTMLElement | null = null;

  const onBand = (event: Event) => {
    const frame = event.target;
    if (!(frame instanceof HTMLIFrameElement) || !paneOfFrame(frame)) return;
    const detail = (event as CustomEvent<Lent>).detail;
    if (!detail || typeof detail.key !== 'string') return;
    // 分屏时不借（见上）：不取消，页面自己画
    if (splitStore.get().other) {
      if (owner) drop();
      return;
    }
    if (frame !== owner) {
      drop();
      owner = frame;
    }
    if (detail.open) {
      // 新开的（或刚滑进来的）放到最上面；同一份说的变化留在原处
      if (detail.motion?.way === 'in') lent.delete(detail.key);
      lent.set(detail.key, detail);
      event.preventDefault();
    } else lent.delete(detail.key);
    draw(detail.motion ?? null);
  };
  view.addEventListener('gallery-record-band', onBand);

  function draw(motion: Motion | null) {
    const top = [...lent.values()].at(-1) ?? null;
    if (!top) {
      if (band) leave(band, motion);
      band = null;
      edge = null;
      drawn = '';
      drawnKey = null;
      setToastAside(0);
      return;
    }
    if (!band) {
      band = document.createElement('div');
      band.className = 'record-band';
      band.setAttribute('role', 'toolbar');
      document.body.append(band);
      drawn = '';
      edge = edgeNode(() => drawnKey);
    }
    fill(band, top);
    place();
    if (motion?.way === 'in') slide(band, motion, true);
  }

  /** 这一块照页面说的画：宽、底色、线、阴影，工具变了才重画 */
  function fill(el: HTMLElement, top: Lent) {
    el.style.background = top.fill ?? '';
    el.style.borderLeftColor = top.line ?? '';
    el.style.boxShadow = top.shadow ?? '';
    el.dataset.width = String(top.width ?? 0);
    if (edge) {
      edge.hidden = !top.edge;
      edge.classList.toggle('lit', Boolean(top.edge?.lit));
      if (top.edge?.tip) edge.dataset.tip = top.edge.tip;
      if (edge.parentNode !== el) el.prepend(edge);
    }
    const said = JSON.stringify(top.tools ?? []);
    if (said === drawn && drawnKey === top.key) return;
    drawn = said;
    drawnKey = top.key;
    for (const node of [...el.children]) if (node !== edge) node.remove();
    el.append(...(top.tools ?? []).map(each => toolNode(each, top.key, () => owner)).filter((node): node is HTMLElement => node !== null));
  }

  /** 放在顶栏这一条上，右边对着 iframe 的右边（详情贴着的那一边），和详情一样宽；报告区藏着、iframe 不在了就藏起来 */
  function place() {
    if (!band) return setToastAside(0);
    const frame = owner;
    const hidden = !frame?.isConnected || frame.hasAttribute('data-pending') || view.classList.contains('off');
    band.hidden = hidden;
    if (hidden || !frame) return setToastAside(0);
    const box = frame.getBoundingClientRect();
    // 这一栏的顶栏（分屏时每栏一条，第 88 条）
    const bar = (frame.closest('.report-pane')?.querySelector(':scope > .topbar') ?? document.querySelector('.topbar'))?.getBoundingClientRect();
    const top = bar ? bar.top : 0;
    const width = Math.min(Number(band.dataset.width) || 0, box.width);
    band.style.top = `${top}px`;
    band.style.height = `${Math.max(0, box.top - top)}px`;
    band.style.right = `${window.innerWidth - box.right}px`;
    band.style.width = `${width}px`;
    band.style.setProperty('--record-band-w', `${width}px`);
    setToastAside(Math.round(window.innerWidth - box.right + width));
  }

  /** 滑进来、滑出去：和页面里的详情同样的动法（减少动态效果时只淡入淡出） */
  function slide(el: HTMLElement, motion: Motion, coming: boolean) {
    if (typeof el.animate !== 'function') return null;
    const frames = motion.fade ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(100%)', opacity: 0 }, { transform: 'none', opacity: 1 }];
    return el.animate(coming ? frames : [...frames].reverse(), { duration: motion.duration, easing: motion.easing, fill: coming ? 'none' : 'forwards' });
  }

  /** 拿走这一块：页面的详情正在滑出去时一起滑出去再拿走，不然马上拿走 */
  function leave(el: HTMLElement, motion: Motion | null) {
    for (const running of el.getAnimations?.() ?? []) running.cancel();
    const going = motion?.way === 'out' ? slide(el, motion, false) : null;
    if (!going) { el.remove(); return; }
    el.style.pointerEvents = 'none';
    const gone = () => el.remove();
    going.finished.then(gone, gone);
    window.setTimeout(gone, motion!.duration + 200); // 页面在后台时动画的帧不走，到时间也拿走
  }

  /** 马上拿走一切（换了页面、iframe 拿走了、停止监听时） */
  function drop() {
    lent.clear();
    setToastAside(0);
    band?.remove();
    band = null;
    edge = null;
    drawn = '';
    drawnKey = null;
    owner = null;
  }

  // iframe 换下或拿走：马上拿走；报告区藏起来又出来、窗口变了：重新放
  const watch = new MutationObserver(() => {
    if (owner && !owner.isConnected) drop();
    else place();
  });
  watch.observe(view, { childList: true, attributes: true, attributeFilter: ['class', 'data-pending'], subtree: true });
  window.addEventListener('resize', place);
  // 报告区变高变矮（整页打开的多维表格让顶栏让出来、又回来，Topbar.tsx tb-full）：这一块跟着顶栏那一条重新放
  const sized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (band) place(); }) : null;
  sized?.observe(view);
  // 进了分屏：画着的这一块拿走（见上）
  const unsplit = splitStore.subscribe(() => { if (splitStore.get().other && owner) drop(); });

  return () => {
    view.removeEventListener('gallery-record-band', onBand);
    unsplit();
    watch.disconnect();
    sized?.disconnect();
    window.removeEventListener('resize', place);
    drop();
  };
}

/** 页面借出的工具栏（peek.js 的 lend）：开着时它的宽、颜色、工具；关上时 open: false */
interface Lent {
  key: string;
  open: boolean;
  width?: number;
  fill?: string;
  line?: string;
  shadow?: string;
  tools?: Tool[];
  /** 拖宽度的边：lit 指针在页面那一段上或页面在拖，tip 它的提示 */
  edge?: { lit?: boolean; tip?: string } | null;
  motion?: Motion | null;
}
/** 一个工具：按钮（tool、图标、字、灰着），或者一条竖线、一段空、一句提示、一段字（第几条） */
interface Tool { tool?: string; icon?: string; words?: string; off?: boolean; split?: boolean; gap?: boolean; flag?: string; text?: string }
interface Motion { way: 'in' | 'out'; duration: number; easing: string; fade: boolean }

/** 一个工具画成的元素；按钮按下不抢焦点，点了告诉页面 */
function toolNode(each: Tool, key: string, frameOf: () => HTMLIFrameElement | null): HTMLElement | null {
  if (each.split) return span('record-band-split');
  if (each.gap) return span('record-band-gap');
  if (typeof each.flag === 'string') return span('record-band-flag', each.flag);
  if (typeof each.text === 'string') return span('record-band-count', each.text);
  if (typeof each.tool !== 'string') return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'record-band-btn';
  button.dataset.tool = each.tool;
  if (each.words) {
    button.setAttribute('aria-label', each.words);
    button.dataset.tip = each.words;
  }
  button.disabled = Boolean(each.off);
  button.innerHTML = iconMarkup(each.icon);
  const tool = each.tool;
  button.addEventListener('mousedown', event => event.preventDefault());
  button.addEventListener('click', () => {
    const frame = frameOf()?.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    const anchor = frame ? { left: box.left - frame.left, top: box.top - frame.top, right: box.right - frame.left, bottom: box.bottom - frame.top } : null;
    void command('record-tool', { key, tool, anchor });
  });
  return button;
}

/**
 * 拖宽度的边在顶栏这一段：移上、移开、按下、拖、松开都告诉页面（会话命令 record-edge，key 是当时画着的那一份），页面当作它自己那一段；
 * 没有拖动就松开 = 收起（页面那段也是这样）。按下不抢焦点、不选字；拖着时自己亮着（.on），指针被它抓住，移到页面上也还是它的
 */
function edgeNode(keyOf: () => string | null): HTMLElement {
  const node = document.createElement('div');
  node.className = 'record-band-edge';
  node.setAttribute('aria-hidden', 'true');
  node.dataset.tipPos = 'cursor';
  let from: number | null = null;
  const tell = (phase: string, fields: object = {}) => {
    const key = keyOf();
    if (key !== null) void command('record-edge', { key, phase, ...fields });
  };
  node.addEventListener('pointerenter', () => tell('hover', { on: true }));
  node.addEventListener('pointerleave', () => { if (from === null) tell('hover', { on: false }); });
  node.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    try { node.setPointerCapture(event.pointerId); } catch { /* 合成事件没有真实 pointerId */ }
    from = event.clientX;
    node.classList.add('on');
    tell('press');
  });
  node.addEventListener('pointermove', event => {
    if (from !== null) tell('move', { dx: event.clientX - from });
  });
  const up = (event: PointerEvent) => {
    if (from === null) return;
    from = null;
    node.classList.remove('on');
    tell('release');
    // 松开时指针已不在这一段上：页面那段也不再亮
    const box = node.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) tell('hover', { on: false });
  };
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', up);
  return node;
}

function span(className: string, words?: string) {
  const node = document.createElement('span');
  node.className = className;
  if (words !== undefined) node.textContent = words;
  return node;
}

/** 共用的图标（shared/ui-icons.mjs，套件的工具栏画的是同一个）：16px，线画出来 1.25px，和页面里的一样 */
function iconMarkup(name?: string) {
  const own = name ? (UI_ICONS as Record<string, { box: number; body: string; fill?: boolean }>)[name] : undefined;
  if (!own) return '';
  const { box, body, fill } = own;
  // 工作台的 svg 默认撑满、线宽 1.5（base.css）：这里的大小、线宽、填色写在元素自己的样式上
  const paint = fill ? 'fill: currentColor; stroke: none' : `fill: none; stroke: currentColor; stroke-width: ${(1.25 * box) / 16}`;
  return `<svg viewBox="0 0 ${box} ${box}" style="width: 16px; height: 16px; ${paint}" aria-hidden="true">${body}</svg>`;
}
