import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type MutableRefObject, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { pushLayer } from '../lib/layers';
import { growFrom, useFadesOut } from '../lib/menuMotion';
import { clamp, cls } from '../lib/util';
import { Icon } from './Icon';
import type { IconName } from './icons';
import { t } from '../../../shared/i18n/index.mjs';

/** 菜单条目的声明式描述；侧栏菜单、块菜单共用同一套样式（条目高 28、间距 1px） */
export type MenuEntry =
  | {
      kind?: 'item';
      key?: string;
      icon?: IconName | ReactNode;
      label: string;
      /** 标签下面的一行灰字（批注列表的原文），过长时省略 */
      detail?: string;
      /** 右边的灰字（快捷键、个数）；可以是跟着数据变的元素（回收区的个数），空的不占位 */
      kbd?: ReactNode;
      /** 悬停时的提示（Tooltip 的 data-tip） */
      tip?: string;
      check?: boolean;
      arrow?: boolean;
      /** 危险的一行：指针移上或键盘选中时图标和文字变红。 */
      danger?: boolean;
      /** 灰着、点了没反应、键盘也跳过它（例如还没有批注时的复制批注） */
      disabled?: boolean;
      /** 字灰着但照样能点（批注列表里已完成的那些） */
      muted?: boolean;
      /** 点了这一行菜单不关 */
      stay?: boolean;
      /** 子菜单从行尾的 ··· 打开（指针在这一行上、或它开着时才显示），点这一行本身照常执行 onSelect（批注列表的一行：点它定位，··· 里是这一条的操作，W6） */
      more?: boolean;
      /**
       * 行尾 ··· 左边的一个图标按钮（和 ··· 一样：指针在这一行上、键盘移到它时才显示，按下时灰底），点它只做它的事，这一行的 onSelect 不执行、菜单不关
       * （批注列表「已完成」一栏的一行：恢复为未处理，2026-12-16 视觉检查：恢复原来只在 ··· 的子菜单里）；label 是它的提示和读屏的名字
       */
      aside?: { icon: IconName; label: string; onPress: () => void };
      /** 同一位置的另一种操作。只切换本次菜单的这一行，不执行命令。 */
      alternate?: { icon: IconName; label: string; tip?: string; onSelect: () => void };
      onSelect?: () => void;
      /**
       * 点下去先在这一行上画一下、画完菜单才关（批注列表的「标为已完成」：图标里的勾画上，和批注卡片上的按钮一样）：给它这一行的元素，
       * 还要画多少毫秒；onSelect 不等它，照样在点下去的那一刻执行
       */
      onPress?: (row: HTMLElement) => number;
      /**
       * 打开一篇文档的一行（「N 个引用」的来源列表，0.5.2 双链）：给了它，这一行点下去叫它、不叫 onSelect，带着按的键（OpenHow）：
       * Ctrl/⌘+点击、中键、Mod+Enter 开新标签，Alt+点击、Alt+Enter 在右侧，和侧栏的行一样（state/tabOpen.ts clickIntent）。
       * 单独一个字段，不给 onSelect 加参数：别的菜单的 onSelect 有直接放函数的（copyAnnotations、openRow），它们收到这个对象会当成自己的参数
       */
      onOpen?: (how: OpenHow) => void;
      /** 子菜单的内容（这一行右边显示 ›，见 MenuList）；submenuClass 加在子菜单的外壳上（例如 menu-wide） */
      submenu?: (back: () => void) => ReactNode;
      submenuClass?: string;
    }
  | { kind: 'switch'; key?: string; icon?: IconName | ReactNode; label: string; tip?: string; value: () => boolean; onChange: (on: boolean) => void | Promise<void>;
      /** Optional shared asynchronous state; local preference switches keep their existing behavior. */
      subscribe?: (listener: () => void) => () => void; snapshot?: () => { enabled: boolean; busy: boolean } }
  /**
   * 原地换的一行（文件夹那一栏的「全部折叠」⇄「全部展开」，用户 2026-12-13：点了以后菜单不关，这一行原地变成另一项）：value 是现在的状态，
   * 为真时显示 on 的图标和字、点了 onChange(false)，为假时显示 off 的、点了 onChange(true)
   */
  | { kind: 'flip'; key?: string; tip?: string; value: () => boolean; on: { icon: IconName; label: string }; off: { icon: IconName; label: string }; onChange: (now: boolean) => void | Promise<void> }
  | { kind: 'sep' }
  | { kind: 'head'; label: string }
  | { kind: 'foot'; content: ReactNode }
  /** key：这一项是谁（列表变了也认得出，React 不重建它，W7b 的评审） */
  | { kind: 'note'; key?: string; content: ReactNode }
  | { kind: 'empty'; label: string };

/** 打开一行时按着的键（MenuEntry 的 onOpen）：middle 是中键 */
export interface OpenHow { ctrlKey: boolean; metaKey: boolean; altKey: boolean; middle: boolean }

export type MenuItemEntry = Extract<MenuEntry, { label: string; kind?: 'item' }>;
type SwitchEntry = Extract<MenuEntry, { kind: 'switch' }>;
type FlipEntry = Extract<MenuEntry, { kind: 'flip' }>;

const renderIcon = (icon: MenuItemEntry['icon']) =>
  typeof icon === 'string' ? <Icon name={icon as IconName} /> : icon;

export function MenuItem({ entry, active, open, onClick, onMore, onMouseMove, onMouseLeave, onMouseDown, onAuxClick, rowRef }: {
  entry: MenuItemEntry;
  active?: boolean;
  /** 它的子菜单开着 */
  open?: boolean;
  onClick?: (e: ReactMouseEvent) => void;
  /** 中键（只有打开文档的一行接：entry.onOpen） */
  onMouseDown?: (e: ReactMouseEvent) => void;
  onAuxClick?: (e: ReactMouseEvent) => void;
  /** 行尾的 ··· 按下（entry.more） */
  onMore?: () => void;
  onMouseMove?: () => void;
  onMouseLeave?: () => void;
  rowRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={rowRef}
      className={cls('menu-item', entry.icon == null && 'noicon', entry.danger && 'danger', entry.disabled && 'off', entry.muted && 'muted', active && !entry.disabled && 'active')}
      role={entry.check == null ? 'menuitem' : 'menuitemradio'}
      aria-checked={entry.check}
      aria-disabled={entry.disabled || undefined}
      aria-haspopup={entry.submenu ? 'menu' : undefined}
      aria-expanded={entry.submenu ? Boolean(open) : undefined}
      data-key={entry.key}
      data-tip={entry.tip}
      onClick={onClick}
      onMouseDown={onMouseDown}
      onAuxClick={onAuxClick}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
    >
      {/* 没有图标的一行（语言、下拉选择）不留空的图标位，字和小标题对齐（components.css .noicon） */}
      {entry.icon != null && <span className="mi-icon">{renderIcon(entry.icon)}</span>}
      {entry.detail
        ? <span className="mi-label"><span className="mi-line">{entry.label}</span><span className="mi-line mi-detail">{entry.detail}</span></span>
        : <span className="mi-label">{entry.label}</span>}
      {entry.kbd != null && entry.kbd !== '' && <span className="mi-kbd">{entry.kbd}</span>}
      {(entry.arrow || (entry.submenu && !entry.more)) && <span className="mi-arrow"><Icon name="chevron" /></span>}
      {entry.aside && <span className="mi-aside" role="button" aria-label={entry.aside.label} data-tip={entry.aside.label} onClick={e => { e.stopPropagation(); entry.aside!.onPress(); }}><Icon name={entry.aside.icon} /></span>}
      {entry.more && entry.submenu && <span className="mi-more" aria-hidden="true" onClick={e => { e.stopPropagation(); onMore?.(); }}><Icon name="more" /></span>}
      {entry.check && <span className="mi-check"><Icon name="check" /></span>}
    </div>
  );
}

function PairedItem({ entry, onDone, ...row }: {
  entry: MenuItemEntry; onDone: () => void; active: boolean; rowRef: Ref<HTMLDivElement>;
  onMouseMove: () => void; onMouseLeave: () => void;
}) {
  const [swapped, setSwapped] = useState(false);
  const current = swapped ? entry.alternate! : entry;
  const other = swapped ? entry : entry.alternate!;
  const hint = t('点击切换为{0}', other.label);
  return <div className="mi-pair" role="none" onMouseMove={row.onMouseMove} onMouseLeave={row.onMouseLeave}>
    <MenuItem entry={current} active={row.active} rowRef={row.rowRef}
      onClick={() => { if (!entry.disabled) { onDone(); current.onSelect?.(); } }} />
    <button type="button" className="mi-swap" role="menuitem" tabIndex={-1} disabled={entry.disabled}
      data-tip={hint} aria-label={hint} aria-keyshortcuts="ArrowLeft ArrowRight"
      onMouseDown={event => event.preventDefault()} onClick={() => setSwapped(value => !value)}>
      <Icon name="menuAlternate" />
    </button>
  </div>;
}

export function MenuEntryView({ entry, children }: { entry: MenuEntry; children?: ReactNode }) {
  switch (entry.kind) {
    case 'sep': return <div className="menu-sep" />;
    case 'head': return <div className="menu-head">{entry.label}</div>;
    case 'foot': return <div className="menu-foot">{entry.content}</div>;
    case 'note': return <div className="menu-note">{entry.content}</div>;
    case 'empty': return <div className="menu-empty">{entry.label}</div>;
    default: return <>{children}</>;
  }
}

/** 带开关的一行（设置里的偏好）：点它只拨开关，菜单不关；开关在最右边，200ms 过渡 */
const noSubscription = () => () => {};
const noSnapshot = () => null;
function SwitchItem({ entry, active, onMouseMove, onMouseLeave, rowRef }: {
  entry: SwitchEntry;
  active?: boolean;
  onMouseMove?: () => void;
  onMouseLeave?: () => void;
  rowRef?: Ref<HTMLDivElement>;
}) {
  const external = useSyncExternalStore(entry.subscribe ?? noSubscription, entry.snapshot ?? noSnapshot);
  const [localOn, setOn] = useState(entry.value);
  const [localBusy, setBusy] = useState(false);
  const pending = useRef(false);
  const on = external?.enabled ?? localOn;
  const busy = Boolean(external?.busy || localBusy);
  const flip = async () => {
    if (busy || pending.current) return;
    pending.current = true;
    setBusy(true);
    if (!external) setOn(!on);
    try { await entry.onChange(!on); }
    finally { setOn(entry.value()); pending.current = false; setBusy(false); }
  };
  return (
    <div ref={rowRef} className={cls('menu-item', active && 'active')} role="menuitemcheckbox" aria-checked={on} aria-disabled={busy} aria-busy={busy || undefined} data-key={entry.key} data-tip={entry.tip} onClick={flip} onMouseMove={onMouseMove} onMouseLeave={onMouseLeave}>
      <span className="mi-icon">{renderIcon(entry.icon)}</span>
      <span className="mi-label">{entry.label}</span>
      <span className={cls('mi-switch', on && 'on')}><span /></span>
    </div>
  );
}

/** 原地换的一行（kind flip）：和普通的一行一个样子，点它菜单不关，图标和字换成另一项的 */
function FlipItem({ entry, active, onMouseMove, onMouseLeave, rowRef }: {
  entry: FlipEntry;
  active?: boolean;
  onMouseMove?: () => void;
  onMouseLeave?: () => void;
  rowRef?: Ref<HTMLDivElement>;
}) {
  const [now, setNow] = useState(entry.value);
  const look = now ? entry.on : entry.off;
  const flip = () => { setNow(!now); void entry.onChange(!now); };
  return <MenuItem entry={{ key: entry.key, icon: look.icon, label: look.label, tip: entry.tip }} active={active} rowRef={rowRef} onClick={flip} onMouseMove={onMouseMove} onMouseLeave={onMouseLeave} />;
}

const TYPING = 'input, textarea, select, [contenteditable="true"]';
const isRow = (entry: MenuEntry): entry is MenuItemEntry | SwitchEntry | FlipEntry => (entry.kind === undefined || entry.kind === 'item' || entry.kind === 'switch' || entry.kind === 'flip') && !((entry.kind === undefined || entry.kind === 'item') && entry.disabled);
const opensSub = (entry: MenuEntry | undefined) => Boolean(entry && (entry.kind === undefined || entry.kind === 'item') && entry.submenu && !entry.more);
// 子菜单从行尾的 ··· 打开的一行（more）：悬停不打开，键盘 → 打开
const hasMore = (entry: MenuEntry | undefined) => Boolean(entry && (entry.kind === undefined || entry.kind === 'item') && entry.submenu && entry.more);

/**
 * 子菜单贴在它那一行的右边（那一行在菜单里缩进 4px，看起来和主菜单重叠 4px）、和那一行顶部对齐；右边放不下就放到左边，
 * 下面放不下就和那一行底部对齐，再限制在视口内
 */
function placeSub(el: HTMLElement, row: HTMLElement) {
  const r = row.getBoundingClientRect();
  const w = el.offsetWidth, h = el.offsetHeight, m = 8;
  let x = r.right;
  if (x + w > innerWidth - m) x = r.left - w;
  let y = r.top;
  if (y + h > innerHeight - 12) y = r.bottom - h;
  el.style.left = `${clamp(x, m, Math.max(m, innerWidth - w - m))}px`;
  el.style.top = `${clamp(y, m, Math.max(m, innerHeight - h - m))}px`;
}

/**
 * 子菜单里有自己收键盘的控件（data-own-keys：字体与布局的按钮）就把焦点给它标出的那个（data-menu-focus：当前的字体），
 * 没有标出的才给第一个按钮；给了返回 true。用键盘打开子菜单时（Submenu），和子菜单已经开着时在那一行按 → 或回车（MenuList）
 */
function focusOwnKeys(el: HTMLElement | null) {
  if (!el?.querySelector('[data-own-keys]')) return false;
  const target = el.querySelector<HTMLElement>('[data-menu-focus]') ?? el.querySelector<HTMLElement>('button');
  target?.focus({ preventScroll: true });
  return Boolean(target);
}

/**
 * 子菜单的外壳（.menu-sub：在它里面按下不算点在菜单外面，见 PopoverHost）；内容变了（例如回收区恢复了一项）就重新摆。
 * 在它里面按下不拿走焦点（mousedown 时 preventDefault），键盘还归菜单；输入框除外
 */
function Submenu({ entry, row, back, onEnter, elRef: ref, keyboard, menu }: { entry: MenuItemEntry; row: HTMLElement; back: () => void; onEnter: () => void; elRef: MutableRefObject<HTMLDivElement | null>; keyboard: boolean; menu: () => HTMLElement | null }) {
  useFadesOut(ref);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => placeSub(el, row);
    place();
    // 从那一行的那一边长出来（贴在右边就是左上角）；用键盘打开的不做动画
    growFrom(el, row.getBoundingClientRect(), keyboard);
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [row]);
  // 用键盘打开的（→、回车），里面有自己收键盘的控件：焦点进去（focusOwnKeys）；关上时焦点还在里面，就还给菜单
  useLayoutEffect(() => {
    const el = ref.current;
    if (keyboard) focusOwnKeys(el);
    return () => {
      const now = document.activeElement;
      if (el && now && (el.contains(now) || now === document.body)) menu()?.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div
      ref={ref}
      className={cls('menu', 'menu-sub', entry.submenuClass)}
      role="menu"
      onMouseEnter={onEnter}
      onMouseDown={e => { if (!(e.target as Element).closest(TYPING)) e.preventDefault(); }}
    >
      {entry.submenu?.(back)}
    </div>,
    document.body,
  );
}

/**
 * 普通菜单：点击条目后先关闭菜单再执行动作（动作里可以再打开别的浮层）；开关条目不关菜单。
 * 焦点行：打开时没有，鼠标移到哪一行就是哪一行，离开那一行就没有了（和报告页的块菜单、:hover 一样；键盘移到的行、有子菜单的行留着），
 * ↑ / ↓ 在各行之间移动（到头接到另一头），回车执行它。
 * 有子菜单的行：悬停 120ms 打开，移到别的行 100ms 后关上（这期间移进子菜单就留着）；
 * 点一下、键盘 → 也打开；← 或 Esc 关上子菜单（Esc 再按一次关菜单）。
 * 键盘归拿着焦点的菜单（菜单自己拿焦点收键盘）：打开时菜单拿焦点，按键落在菜单或它的子菜单里才算，
 * 所以从子菜单打开的对话框（永久删除）按键归对话框；关上时焦点还给打开前拿着它的地方（例如导出对话框的下拉框）。
 * scrolled：前这么多条在一个自己滚动的框里（.menu-scroll，批注列表的各行），后面的留在它下面不动。
 * first：打开时第一行就是焦点行（新建菜单的第一项「新建 Gallery 文档」，回车直接建；鼠标移进菜单、上下键都照常接着走）。
 */
export function MenuList({ entries, onDone, scrolled = 0, first = false }: { entries: MenuEntry[]; onDone: () => void; scrolled?: number; first?: boolean }) {
  // 每一行认它是谁（identities）：有 key 的认 key，没有的认位置。焦点行、开着的子菜单、指针停着的一行都按它记，
  // 不按位置：列表在开着时变了（批注列表每秒重读，Agent 交了一条，后面的行往上挪一格），开着的子菜单和焦点还在原来那一行上，
  // 不会落到挪上来的下一行（W7b 的评审）；那一行没了，子菜单就关上
  const ids = identities(entries);
  const at = (id: string | null) => (id === null ? -1 : ids.indexOf(id));
  const [activeId, setActiveId] = useState<string | null>(() => { const index = first ? entries.findIndex(isRow) : -1; return index >= 0 ? ids[index] : null; });
  const [subId, setSubId] = useState<string | null>(null);
  const active = at(activeId);
  const subAt = at(subId);
  const sub = subAt >= 0 ? subAt : null;
  const setActive = (index: number) => setActiveId(index >= 0 ? ids[index] ?? null : null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  // 各行的元素按它是谁记着（子菜单贴着的那一行：渲染时就要，行挪了位置也认得出）
  const rowEls = useRef(new Map<string, HTMLDivElement>());
  const timer = useRef(0);
  const hovered = useRef<string | null>(null);
  const subEl = useRef<HTMLDivElement | null>(null);
  const state = useRef({ active });
  state.current = { active };
  // 开着的子菜单在改的那一刻就记下（不等重画）：关的计时器刚到、还没重画时指针回到这一行，也要再打开
  const opened = useRef<string | null>(null);
  // 子菜单是不是用键盘打开的（→、回车）：是的话焦点进它里面自己收键盘的控件（Submenu）
  const byKeyboard = useRef(false);
  // 点了的一行正在画（entry.onPress）：画完就关，这期间再点什么都不算
  const pressing = useRef(false);
  const showSub = (index: number | null, keyboard = false) => {
    const id = index === null ? null : ids[index] ?? null;
    opened.current = id;
    byKeyboard.current = keyboard;
    setSubId(id);
  };

  useEffect(() => () => clearTimeout(timer.current), []);
  // 子菜单那一行离开了列表：子菜单关上（不落到别的行上）
  useEffect(() => {
    if (subId !== null && sub === null) { opened.current = null; setSubId(null); }
  }, [subId, sub]);
  // 子菜单开着时 Esc 先关它
  useEffect(() => (subId === null ? undefined : pushLayer(() => showSub(null))), [subId]);

  const openSub = (index: number, keyboard = false) => {
    clearTimeout(timer.current);
    setActive(index);
    showSub(index, keyboard);
  };
  const hover = (index: number) => {
    setActive(index);
    clearTimeout(timer.current);
    if (opened.current === ids[index]) return;
    const opens = opensSub(entries[index]);
    timer.current = window.setTimeout(() => showSub(opens ? index : null), opens ? 120 : 100);
  };
  const rowProps = (index: number) => ({
    active: active === index,
    rowRef: (el: HTMLDivElement | null) => {
      rows.current[index] = el;
      if (el) rowEls.current.set(ids[index], el);
    },
    onMouseMove: () => { if (hovered.current !== ids[index]) { hovered.current = ids[index]; hover(index); } },
    onMouseLeave: () => {
      if (hovered.current !== ids[index]) return;
      hovered.current = null;
      if (!opensSub(entries[index])) setActiveId(id => (id === ids[index] ? null : id));
    },
  });
  // 打开文档的一行（onOpen）：点、中键、带修饰键的 Enter 都走这里，菜单先关（stay 的不关）再开
  const openerAt = (index: number) => {
    const entry = entries[index];
    return entry && (entry.kind === undefined || entry.kind === 'item') && entry.onOpen && !entry.disabled ? entry : null;
  };
  const opensAt = (index: number) => openerAt(index) !== null;
  const openRow = (index: number, how: OpenHow) => {
    const entry = openerAt(index);
    if (!entry) return;
    if (!entry.stay) onDone();
    entry.onOpen!(how);
  };

  // 菜单（PopoverHost 的 .menu）打开时拿焦点，记下打开前拿着它的元素。焦点在报告页里时（只有脚本的点击会这样打开菜单）
  // 留在那里：它的按键归报告页，也不在关上时还给 iframe（那会让工作台失去焦点、关掉随后打开的浮层）
  const menuEl = useRef<HTMLElement | null>(null);
  const optionId = useId();
  const returnTo = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const root = rows.current.find(Boolean)?.closest<HTMLElement>('.menu');
    if (!root) return;
    menuEl.current = root;
    const before = document.activeElement as HTMLElement | null;
    if (before instanceof HTMLIFrameElement) return;
    if (before && before !== document.body && !root.contains(before)) returnTo.current = before; // React 开发时重跑一次效果：那时焦点已在菜单里
    root.tabIndex = -1;
    root.focus({ preventScroll: true });
  }, []);
  // Keyboard focus stays on the popover. Expose the highlighted row even as the list changes.
  useLayoutEffect(() => {
    const menu = menuEl.current;
    const row = rows.current[active];
    if (!menu || !row || !menu.contains(row)) return;
    const id = row.id || optionId + '-' + active;
    const assigned = !row.id;
    if (assigned) row.id = id;
    menu.setAttribute('aria-activedescendant', id);
    return () => {
      if (assigned && row.id === id) row.removeAttribute('id');
      if (menu.getAttribute('aria-activedescendant') === id) menu.removeAttribute('aria-activedescendant');
    };
  }, [active, entries, optionId]);
  // 真关上时（菜单已经不在页面里；开发时 React 模拟的卸载不算）焦点还在菜单里、掉到了 body，就还回去（例如导出对话框的下拉框）。
  // 打开它的按钮这时看不见了（侧栏一行的 ···：指针不在那一行上就收起）：焦点给那一行（它能拿焦点；一栏的标题给它的名字那个按钮），不掉到页面上
  useEffect(() => () => {
    if (menuEl.current?.isConnected) return;
    const now = document.activeElement;
    const lost = !now || now === document.body || menuEl.current?.contains(now) || subEl.current?.contains(now);
    const to = returnTo.current;
    if (!lost || !to?.isConnected) return;
    to.focus({ preventScroll: true });
    if (document.activeElement === to) return;
    const near = to.closest<HTMLElement>('.row, .sb-page') ?? to.closest('.sec-head')?.querySelector<HTMLElement>('.sec-toggle');
    near?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const focusable = entries.map((entry, index) => (isRow(entry) ? index : -1)).filter(index => index >= 0);
    const onKey = (e: KeyboardEvent) => {
      const modded = e.ctrlKey || e.metaKey || e.altKey;
      if (e.defaultPrevented || !focusable.length) return;
      // 按着 Ctrl、⌘、Alt 的键只有一种归菜单：焦点行是打开文档的一行（onOpen）时的 Enter（Mod+Enter 新标签，Alt+Enter 在右侧）；别的照旧不管
      if (modded && !(e.key === 'Enter' && opensAt(state.current.active))) return;
      const target = e.target as Element | null;
      const root = rows.current.find(Boolean)?.closest('.menu');
      if (!target || !(root?.contains(target) || subEl.current?.contains(target))) return; // 焦点不在菜单里（例如对话框）：不是给菜单的
      if (target.closest?.(TYPING)) return; // 在输入框里打字的键归输入框
      if (modded) {
        e.preventDefault();
        e.stopPropagation();
        openRow(state.current.active, { ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, middle: false });
        return;
      }
      // A nested list focuses its own menu container. Left returns to the parent row.
      // Embedded controls such as the font picker still own both horizontal arrows.
      if (subEl.current?.contains(target) && target.closest?.('[data-own-keys]') &&
          !(target === subEl.current && e.key === 'ArrowLeft')) return;
      const { active: at } = state.current;
      const open = opened.current === null ? null : ids.indexOf(opened.current);
      const select = e.key === 'Enter' || e.key === ' ';
      const swap = rows.current[at]?.parentElement?.querySelector<HTMLButtonElement>(':scope > .mi-swap');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const from = focusable.indexOf(at);
        const next = e.key === 'Home' ? focusable[0] : e.key === 'End' ? focusable[focusable.length - 1]
          : focusable[from < 0 ? (step > 0 ? 0 : focusable.length - 1) : (from + step + focusable.length) % focusable.length];
        clearTimeout(timer.current);
        setActive(next);
        if (open !== null && open !== next) showSub(null);
        rows.current[next]?.scrollIntoView({ block: 'nearest' });
      } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && swap) {
        if (!e.repeat) swap.click();
      } else if ((e.key === 'ArrowRight' || select) && at >= 0 && opensSub(entries[at])) {
        // 子菜单已经开着（指针停在那一行、点了它打开的）：焦点进它里面自己收键盘的控件；没有那种控件，→ 什么也不做
        if (open !== at) openSub(at, true);
        else if (!focusOwnKeys(subEl.current) && e.key === 'ArrowRight') return;
      } else if (e.key === 'ArrowRight' && at >= 0 && hasMore(entries[at])) {
        if (open !== at) openSub(at, true);
      } else if (e.key === 'ArrowLeft' && open !== null) showSub(null);
      else if (select && at >= 0) rows.current[at]?.click();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [entries]);

  const shown = sub !== null ? entries[sub] : undefined;
  const subRow = subId !== null ? rowEls.current.get(subId) ?? rows.current[sub ?? -1] : undefined;
  // 中键开新标签只给打开文档的一行（onOpen）：按下时挡住浏览器的自动滚动，松开的 auxclick 才开（同侧栏的行，state/tabOpen.ts middleOpens）
  const middle = (i: number, entry: MenuItemEntry) => (entry.onOpen && !entry.disabled ? {
    onMouseDown: (e: ReactMouseEvent) => { if (e.button === 1) e.preventDefault(); },
    onAuxClick: (e: ReactMouseEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      openRow(i, { ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, middle: true });
    },
  } : {});
  const views = entries.map((entry, i) =>
    (entry.kind === undefined || entry.kind === 'item') && entry.alternate ? (
      <PairedItem key={ids[i]} entry={entry} onDone={onDone} {...rowProps(i)} />
    ) : entry.kind === undefined || entry.kind === 'item' ? (
      <MenuItem key={ids[i]} entry={entry} open={sub === i} {...rowProps(i)} {...middle(i, entry)} onMore={() => openSub(i)}
        onClick={e => {
          if (entry.disabled || pressing.current) return;
          if (entry.onPress) {
            const row = e.currentTarget as HTMLElement;
            pressing.current = true;
            const ms = entry.onPress(row);
            entry.onSelect?.();
            window.setTimeout(() => { pressing.current = false; if (row.isConnected && !entry.stay) onDone(); }, ms);
          } else if (entry.onOpen) openRow(i, { ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, middle: false });
          else if (entry.submenu && !entry.more) {
            openSub(i);
            // Clicking a search submenu allows typing. Hover alone keeps the parent focused.
            requestAnimationFrame(() => {
              if (opened.current === ids[i]) subEl.current?.querySelector<HTMLInputElement>('input[data-menu-focus]')?.focus({ preventScroll: true });
            });
          } else {
            if (!entry.stay) onDone();
            entry.onSelect?.();
          }
        }} />
    ) : entry.kind === 'switch' ? (
      <SwitchItem key={ids[i]} entry={entry} {...rowProps(i)} />
    ) : entry.kind === 'flip' ? (
      <FlipItem key={ids[i]} entry={entry} {...rowProps(i)} />
    ) : (
      <MenuEntryView key={ids[i]} entry={entry} />
    ),
  );
  return (
    <>
      {scrolled > 0 && <div className="menu-scroll">{views.slice(0, scrolled)}</div>}
      {views.slice(scrolled)}
      {shown && (shown.kind === undefined || shown.kind === 'item') && subRow && (
        <Submenu key={subId!} entry={shown} row={subRow} back={() => showSub(null)} elRef={subEl} keyboard={byKeyboard.current} menu={() => menuEl.current} onEnter={() => { clearTimeout(timer.current); setActiveId(subId); }} />
      )}
    </>
  );
}

/** 每一行是谁：有 key 的是 k:key（同一个 key 只认第一行），没有的是它的位置 i:N */
function identities(entries: MenuEntry[]) {
  const seen = new Set<string>();
  return entries.map((entry, i) => {
    const key = (entry as { key?: unknown }).key;
    const id = typeof key === 'string' && key ? `k:${key}` : '';
    if (id && !seen.has(id)) { seen.add(id); return id; }
    return `i:${i}`;
  });
}
