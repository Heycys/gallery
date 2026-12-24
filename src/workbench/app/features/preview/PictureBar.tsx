import type { MouseEvent as ReactMouseEvent, ReactNode, Ref } from 'react';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { cls } from '../../lib/util';
import { BACKDROPS, backdropStore, pickBackdrop } from '../../state/imageBackdrop';
import { SHAPES, barHolds } from '../../../../shared/picture-edit.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 看图底部的 bar（用户 2026-12-22：“直接在底部居中悬浮有一个圆角矩形的功能bar就好，把前后张切换，缩放比例（不需要显示+-号），裁剪，旋转，背景，复制……放上去，
 * 支持像现在这样的宽度不够就自动去掉一些”；docs/workbench.md「File views」的 The picture view）。三种样子，都是这一条：
 * - 平时：‹ 3 / 42 ›、比例（菜单：适应窗口、原始大小、放大、缩小）、裁剪、旋转、背景（菜单：棋盘格、白、黑）、复制；全屏时最后多一个「退出全屏」。
 *   一栏窄了照 barHolds（src/shared/picture-edit.mjs）的次序收：背景、计数、旋转、裁剪；收起的在图片的右键菜单里；
 * - 转过、裁过还没保存：裁剪、旋转，右边「取消」「另存为副本」「保存」（写不了的地方只有「取消」，复制还在）。旋转的按钮在两种样子里是同一个，接着按就接着转：
 *   ImageView.tsx 把 bar 挪一点，让它还在指针下面；
 * - 正在裁剪：几种比例（和图片块的一样），「取消」「完成」；窄的时候几种比例收成一个按钮。
 * 它和图片的区域是并排的两个元素，不在里面：按它、在它上面滚都不算在图上。
 */
export interface PictureBarProps {
  at: Ref<HTMLDivElement>;
  /** 这一栏的宽（CSS 像素） */
  room: number;
  mode: 'look' | 'edited' | 'crop';
  /** 图读出来了没有；正在写文件（另存、保存） */
  ready: boolean;
  busy: 'save' | 'copy' | null;
  /** 写了有一会儿了：按钮上说正在做（一下子就好的不闪这几个字） */
  slow: boolean;
  file: string;
  through: { at: number; of: number } | null;
  percent: number;
  zoomEntries: () => MenuEntry[];
  full: boolean;
  writes: 'save' | 'copy' | null;
  shape: string;
  onGo: (by: -1 | 1) => void;
  onCrop: () => void;
  /** from：指针按的那个按钮（键盘按的没有） */
  onTurn: (from: HTMLElement | null) => void;
  onCopy: () => void;
  onFull: () => void;
  onShape: (id: string) => void;
  onCropDone: () => void;
  /** 取消：裁剪时退出裁剪，别的时候放掉没保存的改动 */
  onCancel: () => void;
  onWrite: (how: 'save' | 'copy') => void;
  onEnter: () => void;
  onLeave: () => void;
}

const shapeName = (id: string) => (id === 'free' ? t('自由') : id);
/** 「背景」：译文是句子里用的小写，单独作一项的名字时第一个字母大写（中文没有大小写） */
export const backdropName = () => { const name = t('背景'); return name.charAt(0).toUpperCase() + name.slice(1); };
/** 背景的三种（bar 上的图标、图片的右键菜单里是同一份） */
export const backdropEntries = (): MenuEntry[] => BACKDROPS.map(each => ({ label: each.label, check: backdropStore.get() === each.id, onSelect: () => pickBackdrop(each.id) }));
/** 比这窄时：没保存的那一条收起裁剪和旋转，裁剪的几种比例收成一个按钮 */
const EDITED_ROOM = 350;
const CROP_ROOM = 380;

export function PictureBar(props: PictureBarProps) {
  const { room, mode, ready, busy, slow, file, through, percent, full, writes, shape, onGo, onCrop, onTurn, onCopy, onFull, onCancel, onWrite } = props;
  const zoomKey = `image-view:zoom:${file}`;
  const backdropKey = `image-view:backdrop:${file}`;
  const shapeKey = `image-view:shape:${file}`;
  const [zoomOpen, backdropOpen, shapeOpen] = [usePopoverOwner(zoomKey), usePopoverOwner(backdropKey), usePopoverOwner(shapeKey)];
  const look = mode === 'look';
  const has = barHolds(room, { through, full });
  const edits = look || room >= EDITED_ROOM;
  const icon = (key: string, name: IconName, label: string, run: (event: ReactMouseEvent<HTMLButtonElement>) => void, more: { sub?: string; disabled?: boolean } = {}) => (
    <button key={key} type="button" className="icon-btn" data-bar={key} aria-label={label} data-tip={label} data-sub={more.sub} disabled={more.disabled} onClick={run}><Icon name={name} /></button>
  );
  const menu = (event: ReactMouseEvent<HTMLButtonElement>, entries: MenuEntry[], ownerKey: string) => openMenu(event.currentTarget, entries, { placement: 'top-start', ownerKey, className: 'image-bar-menu' });
  const rule = (key: string) => <span key={key} className="image-bar-rule" />;
  const word = (key: string, label: string, run: () => void, { primary = false, disabled = false }: { primary?: boolean; disabled?: boolean } = {}) => (
    <button key={key} type="button" className={cls('dialog-btn', primary && 'primary')} data-bar={key} disabled={disabled} onClick={run}>{label}</button>
  );

  const parts: ReactNode[] = [];
  if (mode === 'crop') {
    if (room >= CROP_ROOM) {
      parts.push(
        <span key="shapes" className="image-bar-shapes" role="group" aria-label={t('裁剪的比例')}>
          {SHAPES.map(each => <button key={each.id} type="button" className="image-bar-shape" aria-pressed={shape === each.id} onClick={() => props.onShape(each.id)}>{shapeName(each.id)}</button>)}
        </span>,
      );
    } else {
      parts.push(
        <button key="shape" type="button" className={cls('image-bar-shape', shapeOpen && 'menu-open')} aria-label={t('裁剪的比例')} aria-haspopup="menu" aria-expanded={shapeOpen}
          onClick={event => menu(event, SHAPES.map(each => ({ label: shapeName(each.id), check: shape === each.id, onSelect: () => props.onShape(each.id) })), shapeKey)}>{shapeName(shape)}</button>,
      );
    }
    parts.push(rule('rule-shapes'), word('cancel', t('取消'), onCancel), word('done', t('完成'), props.onCropDone, { primary: true }));
  } else {
    if (look && through) {
      parts.push(
        icon('prev', 'chevronLeft', t('上一张'), () => onGo(-1), { sub: '←', disabled: through.at <= 1 }),
        ...(has.count ? [<span key="count" className="image-bar-count">{`${through.at} / ${through.of}`}</span>] : []),
        icon('next', 'chevron', t('下一张'), () => onGo(1), { sub: '→', disabled: through.at >= through.of }),
        rule('rule-through'),
      );
    }
    if (look) {
      parts.push(
        <button key="percent" type="button" className={cls('image-bar-percent', zoomOpen && 'menu-open')} aria-label={t('缩放比例')} data-tip={t('缩放比例')} aria-haspopup="menu" aria-expanded={zoomOpen} disabled={!ready}
          onClick={event => menu(event, props.zoomEntries(), zoomKey)}>{`${percent}%`}</button>,
        rule('rule-percent'),
      );
    }
    if (edits && has.crop) parts.push(icon('crop', 'crop', t('裁剪'), onCrop, { disabled: !ready || Boolean(busy) }));
    if (edits && has.turn) parts.push(icon('turn', 'rotate', t('旋转'), event => onTurn(event.detail ? event.currentTarget : null), { disabled: !ready || Boolean(busy) }));
    if (look && has.backdrop) {
      parts.push(
        <button key="backdrop" type="button" className={cls('icon-btn', backdropOpen && 'menu-open')} data-bar="backdrop" aria-label={backdropName()} data-tip={backdropName()} aria-haspopup="menu" aria-expanded={backdropOpen}
          onClick={event => menu(event, backdropEntries(), backdropKey)}><Icon name="backdrop" /></button>,
      );
    }
    if (look || !writes) parts.push(icon('copy', 'copy', t('复制图片'), onCopy, { disabled: !ready }));
    if (!look) {
      if (edits || !writes) parts.push(rule('rule-edited'));
      parts.push(word('cancel', t('取消'), onCancel, { disabled: Boolean(busy) }));
      if (writes) parts.push(word('save-copy', slow && busy === 'copy' ? t('正在另存…') : t('另存为副本'), () => onWrite('copy'), { primary: writes === 'copy', disabled: Boolean(busy) }));
      if (writes === 'save') parts.push(word('save', slow && busy === 'save' ? t('正在保存…') : t('保存'), () => onWrite('save'), { primary: true, disabled: Boolean(busy) }));
    }
    if (look && full) parts.push(rule('rule-full'), icon('leave-full', 'shrink', t('退出全屏'), onFull, { sub: 'F' }));
  }
  return (
    <div className="image-bar-place">
      <div ref={props.at} className="image-bar" role="toolbar" aria-label={t('图片工具')} data-mode={mode} onPointerEnter={props.onEnter} onPointerLeave={props.onLeave} onContextMenu={event => event.preventDefault()}>{parts}</div>
    </div>
  );
}
