import { useRef, type CSSProperties, type ReactNode } from 'react';
import { t } from '../../../../shared/i18n/index.mjs';
import { CALLOUT_KINDS } from '../../../../shared/components/callout.mjs';
import { calloutName } from '../../../../shared/components/markdown.mjs';
import { ALERT_LOOKS as LOOKS, alertIcon, calloutIcon } from '../../../../shared/markdown-looks.mjs';
import { COLORS, RINGS } from '../../../../shared/colors.mjs';
import { Icon, PageIcon } from '../../components/Icon';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { openIconPicker } from '../sidebar/iconPicker';
import { useNewBlockSwitch, useNewBlockWord } from './SettingControls';
import { cls } from '../../lib/util';

/**
 * 新建块的默认值（设置 › 组件列表 › 内置块，0.5.2 的 6.3；src/shared/new-blocks.mjs，docs/workbench.md「Components」）：
 * 分组开头一行「自动记忆新建偏好」和它的开关（rememberNewBlocks，默认开着）；提示块、高亮块、代码块三行点开以后各有自己的：
 * 提示块新建时的类型（无类型和 GitHub 的五种，Gallery 自己的菜单卡片）；高亮块新建时的背景（默认和九种颜色）和图标（表情或
 * 图标库的图标，或者无图标）；代码块新建时显示不显示标题。开着自动记忆时，页面上的选择会改这里（提示块选了类型；高亮块刚建好、
 * 还没写字时改的颜色和图标），关掉以后只有这里改得了；开着的页面马上照新的来（localStorage 的 storage 事件，preference() 每次都读）。
 */

const COLOR_LABELS: Record<string, string> = { gray: t('灰色'), brown: t('棕色'), orange: t('橙色'), yellow: t('黄色'), green: t('绿色'), blue: t('蓝色'), purple: t('紫色'), pink: t('粉色'), red: t('红色') };
// GitHub 的五种：[类型, 它在 github.com 上的名字, …]
const ALERT_LOOKS = LOOKS as unknown as [string, string, ...unknown[]][];
// 「默认」的色块是空的，和编辑器「颜色」里的默认背景一样（灰色背景和高亮块自己的浅灰几乎一样，画出来分不清）
const DEFAULT_FILL = ['transparent', 'transparent'];

// Gallery 自己的常量（GitHub 和 Obsidian 的图标），不是用户内容
const Svg = ({ markup }: { markup: string }) => <span className="comp-new-svg" aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} />;

/** 分组开头的一行：自动记忆新建偏好。它做什么不写在下面，停在这一行上时用提示卡片说（用户 2026-12-21：“下面不用写上那两行提示文字，改成悬停时通过悬浮卡片显示”） */
export function RememberNewBlocks() {
  const [on, setOn] = useNewBlockSwitch('rememberNewBlocks');
  const label = t('自动记忆新建偏好');
  return (
    <div className="comp-remember comp-opt" data-setting="newBlocks" data-tip={t('开着时，新建的提示块沿用上次选的类型，高亮块沿用上次改的颜色和图标；关掉后按下面设的样式新建。')}>
      <span className="comp-opt-text">
        <span className="comp-toggle-name">{label}</span>
      </span>
      <button type="button" role="switch" className="comp-toggle" aria-label={label} aria-checked={on} onClick={() => setOn(!on)}>
        <span className={cls('mi-switch', on && 'on')}><span /></span>
      </button>
    </div>
  );
}

// 展开后的一行设置：左边名字和一句说明，右边是它的控件
function Line({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="comp-opt comp-new">
      <span className="comp-opt-text">
        <span className="comp-toggle-name">{label}</span>
        {hint && <span className="comp-opt-hint">{hint}</span>}
      </span>
      <span className="comp-new-value">{children}</span>
    </div>
  );
}

/** 提示块：新建时的类型。`plain`：无类型的图标（服务器给的 "/" 菜单那一张） */
export function NewCallout({ plain }: { plain: string | null }) {
  const [type, setType] = useNewBlockWord('newCallout');
  const button = useRef<HTMLButtonElement>(null);
  const menuOpen = usePopoverOwner('settings-new-callout');
  const label = t('新建时的类型');
  const own = (CALLOUT_KINDS as string[]).includes(type);
  // 在 Obsidian 库里选的、GitHub 没有的类型（bug 等）：照它在库里的名字和图标显示
  const current = type === '' ? t('无类型') : own ? ALERT_LOOKS.find(([name]) => name === type)![1] : calloutName(type);
  const icon = type === '' ? (plain ? <Svg markup={plain} /> : null) : <Svg markup={own ? alertIcon(type) : calloutIcon(type)} />;
  const select = () => {
    if (!button.current) return;
    openMenu(button.current, [
      { label: t('无类型'), icon: plain ? <Svg markup={plain} /> : undefined, check: type === '', onSelect: () => setType('') },
      ...ALERT_LOOKS.map(([name, words]) => ({ label: words, icon: <Svg markup={alertIcon(name)} />, check: name === type, onSelect: () => setType(name) })),
    ], { ownerKey: 'settings-new-callout', placement: 'bottom-end', className: 'menu-select comp-new-menu' });
  };
  return (
    <>
      <Line label={label} hint={t('“/”、在下方新建和转换为提示块时用。在 Obsidian 库里无类型是 Note，库里才有的类型在 Gallery 文档和普通 Markdown 里是无类型。')}>
        <button ref={button} className={cls('setting-select xf-select comp-new-select', menuOpen && 'open')} type="button"
          aria-label={`${label} ${current}`} aria-haspopup="menu" aria-expanded={menuOpen} data-value={type}
          onClick={select} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); select(); } }}>
          <span className="comp-new-current">{icon}<span>{current}</span></span><Icon name="selectArrows" />
        </button>
      </Line>
    </>
  );
}

/** 高亮块：新建时的背景和图标 */
export function NewHighlight() {
  const [color, setColor] = useNewBlockWord('newHighlightColor');
  const [icon, setIcon] = useNewBlockWord('newHighlightIcon');
  const iconButton = useRef<HTMLButtonElement>(null);
  const swatch = (name: string | null) => {
    const fill = name ? COLORS.find((one) => one.name === name)!.fill : DEFAULT_FILL;
    const [light, dark, strong, strongDark] = RINGS[(name ?? 'default') as keyof typeof RINGS];
    const label = name ? COLOR_LABELS[name] : t('默认');
    const current = (name ?? '') === color;
    return (
      <button key={name ?? 'default'} type="button" className="comp-swatch" data-color={name ?? ''} aria-label={label} aria-pressed={current} data-tip={label}
        style={{ '--sw-fill': `light-dark(${fill[0]}, ${fill[1]})`, '--sw-ring': `light-dark(${light}, ${dark})`, '--sw-ring-strong': `light-dark(${strong}, ${strongDark})` } as CSSProperties}
        onClick={() => setColor(name ?? '')}>
        <span />
      </button>
    );
  };
  const pick = () => {
    if (!iconButton.current) return;
    void openIconPicker({ anchor: iconButton.current, owner: 'settings-new-highlight', value: icon || null, pictures: false, overDialog: true, onPick: (value) => setIcon(value ?? '') });
  };
  const none = icon === '';
  return (
    <>
      <Line label={t('新建时的背景')}>
        <span className="comp-swatches" role="group" aria-label={t('新建时的背景')}>{[null, ...COLORS.map((one) => one.name)].map(swatch)}</span>
      </Line>
      <Line label={t('新建时的图标')} hint={t('Markdown 里只能写表情：选了图标库的图标，在 Markdown 里新建的是 💡。')}>
        <button ref={iconButton} type="button" className="comp-new-icon" aria-label={t('新建时的图标')} data-value={icon} data-tip={t('换一个图标')} onClick={pick}>
          {none ? <span className="comp-new-none">{t('无图标')}</span> : <PageIcon icon={icon} />}
        </button>
        <button type="button" className="comp-new-clear" aria-pressed={none} disabled={none} onClick={() => setIcon('')}>{t('无图标')}</button>
      </Line>
    </>
  );
}

/** 代码块：新建时显示不显示标题 */
export function NewCode() {
  const [on, setOn] = useNewBlockSwitch('newCodeTitle');
  const label = t('新建时显示标题');
  return (
    <Line label={label} hint={t('只在这里改；已经写好的代码块不变。')}>
      <button type="button" role="switch" className="comp-toggle" aria-label={label} aria-checked={on} onClick={() => setOn(!on)}>
        <span className={cls('mi-switch', on && 'on')}><span /></span>
      </button>
    </Line>
  );
}
