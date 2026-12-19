import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { pickedKinds, selectionStore, stopPicking } from '../../state/selection';
import { batchProgress, pickedSet, stopBatch, trashPicks } from '../../workspace/batch';
import { openMovePicker } from './MovePicker';
import { t } from '../../../../shared/i18n/index.mjs';

/** 不能移动、删除的原因（shared/selection.mjs blockedOf 的几种）怎么说 */
const blockedSaid = (reason: string) => (reason === 'vcs' ? t('版本库') : reason === 'link' ? t('链接') : reason === 'legacy' ? t('旧版 Gallery 文档') : t('依赖或构建的文件夹'));

/**
 * 侧栏的选择条（docs/workbench.md「Choosing several」「Moving several」；批量文件计划 3.6、3.7）：在多选里时出现在文档树和侧栏底部之间，高 40px，没有边框，
 * 上面一道和头部滚动以后一样的细线。左边是一个勾选的图标（在各行图标的那条竖线上）和「已选 N 项」（悬停时写几篇文档、几个文件夹、几个其他文件），
 * 有不能移动、删除的（灰着的文件夹和里面的、链接、旧版文档）时下面一行小字「其中 N 项不能移动或删除」，悬停时列出是哪几项、为什么；
 * 右边三个图标按钮（平时没有底色，悬停变灰）：「移动到…」（卡片从按钮上方出来，MovePicker.tsx）、「移到回收站」（先确认，workspace/batch.ts trashPicks）、
 * 「完成」（退出多选，Esc 也是）；选中的一项都不能动时前两个灰着。刷新时剪掉了不在了的，计数闪一下（flash），不弹提示。
 * 一批发出以后 600 ms 还没做完（batchProgress）：换成「正在移动 3/40…」和「停止」（正在做的那一项做完，后面的不动）；单项菜单发出的、不在多选里的也是
 */
export function SidebarPicks() {
  const state = useStore(selectionStore);
  const progress = useStore(batchProgress);
  if (progress) {
    const doing = progress.op === 'trash' ? t('正在移到回收站 {0}/{1}…', progress.done, progress.total) : t('正在移动 {0}/{1}…', progress.done, progress.total);
    return (
      <div className="sb-picks running" role="status" aria-live="polite" data-op={progress.op}>
        <span className="sb-picks-mark"><span className="sb-picks-spin" aria-hidden="true" /></span>
        <div className="sb-picks-text">
          <span className="sb-picks-count">{progress.stopping ? t('正在停下…') : doing}</span>
          {progress.stopping && <span className="sb-picks-note">{t('正在做的那一项做完就停')}</span>}
        </div>
        <button type="button" className="sb-picks-stop" disabled={progress.stopping} data-tip={t('正在做的那一项做完，后面的不动')} onClick={() => stopBatch()}>{t('停止')}</button>
      </div>
    );
  }
  if (!state.mode) return null;
  const { flash } = state;
  const count = state.keys.length;
  const kinds = pickedKinds(state);
  const parts = [
    ...(kinds.docs ? [t('{0} 篇文档', kinds.docs)] : []),
    ...(kinds.dirs ? [t('{0} 个文件夹', kinds.dirs)] : []),
    ...(kinds.files ? [t('{0} 个其他文件', kinds.files)] : []),
  ];
  const blocked = kinds.blocked;
  const why = blocked.slice(0, 5).map(item => t('{0}（{1}）', item.name, blockedSaid(item.reason))).join(t('、')) + (blocked.length > 5 ? '…' : '');
  // 选了才能动；选中的都不能动时（全是灰着的、链接、旧版文档）两个按钮灰着
  const none = !count || blocked.length >= count;
  const noneTip = count ? t('选中的都不能移动或删除') : t('先选几项');
  // 再按一下「移动到…」关上它的卡片（ownerKey，用户 2026-12-16）
  const onMove = (anchor: HTMLElement) => { const set = pickedSet(); if (set) openMovePicker(set, anchor, 'picks-move'); };
  const onTrash = () => { const set = pickedSet(); if (set) void trashPicks(set); };
  return (
    <div className="sb-picks" role="status" aria-live="polite" data-count={count}>
      <span className="sb-picks-mark"><Icon name="tTodo" /></span>
      <div className="sb-picks-text" data-tip={parts.length ? parts.join(t('、')) : undefined} data-sub={blocked.length ? why : undefined}>
        <span key={flash} className={cls('sb-picks-count', flash > 0 && 'flash')}>{t('已选 {0} 项', count)}</span>
        {blocked.length > 0 && <span className="sb-picks-note">{t('其中 {0} 项不能移动或删除', blocked.length)}</span>}
      </div>
      <button type="button" className="icon-btn sb-picks-move" disabled={none} data-tip={none ? noneTip : t('移动到…')} aria-label={t('移动到…')} aria-haspopup="dialog" onClick={e => onMove(e.currentTarget)}>
        <Icon name="moveTo" />
      </button>
      <button type="button" className="icon-btn sb-picks-trash" disabled={none} data-tip={none ? noneTip : t('移到回收站')} data-sub={none ? undefined : 'Delete'} aria-label={t('移到回收站')} onClick={onTrash}>
        <Icon name="trash" />
      </button>
      <button type="button" className="icon-btn sb-picks-done" data-tip={t('完成')} data-sub="Esc" aria-label={t('完成')} onClick={() => stopPicking()}>
        <Icon name="close" />
      </button>
    </div>
  );
}
