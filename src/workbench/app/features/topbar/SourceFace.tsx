import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { docSessionsStore } from '../../state/doc-sessions';
import { pairedSourcePane } from '../../state/splitNav';
import { leaveSource } from '../../state/sourceView';
import { useBarFocused, useBarSessionStore } from './barPane';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 顶栏的「源码 ×」（docs/workbench.md「Source view」；用户 2026-12-16：源码、原文按钮不放在顶栏，进去从「更多 › 切换为源码视图」，
 * “只有在点击了切换为源码视图然后才在顶栏有一个源码按钮，按钮的文字右侧有一个大叉，告诉用户现在是源码视图，点击这个源码按钮，就可以回到之前的视图”）。
 * 只在源码视图里有（Markdown、两种 HTML 的 source，CSV、JSONL 的 raw，JSON 页面里的文本），是开着的样子（灰底、aria-pressed），点它回到进来之前的那个视图
 * （state/sourceView.ts leaveSource）。face：source、raw（文件的视图），text（JSON 的文本）。
 * 换视图先交接（B2，state/handoff.ts：离开的页面交出还在保存的改动，最多等 5 秒）：交接着的时候它淡下去（aria-busy），再按不算，提示说在等什么。
 * going：从文档视图往源码视图去、交接还在等（state/sourceView.ts faceGoing，Topbar 只在交接着时放它）：先放一个淡的、没按下的，读者看得到在换。
 */
/**
 * 交接着的时候按下不算；淡下去要等它过了 SHOW_HANDING 毫秒还没完：多数交接什么也不用等，几毫秒就过去，不让按钮闪一下（2026-12-16 量到 5 ms）。
 * 离开的那一页还有没存的改动（它的会话说 pending、saving：刚打过字）时从一开始就淡下去：交接要等它们写进文件，量到 150–170 ms，
 * 不然按下以后顶栏有这么久什么都不变（视觉检查 2026-12-16）
 */
const SHOW_HANDING = 150;
export function useHanding(): { now: boolean; shown: boolean } {
  // 换视图的交接只在焦点栏（分屏时另一栏的顶栏不跟着淡下去：features/topbar/barPane.ts）
  const focused = useBarFocused();
  const now = useStore(docSessionsStore, state => state.handing !== null) && focused;
  const unsaved = useStore(useBarSessionStore(), state => state.connected && (state.flags.pending || state.flags.saving));
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!now) { setLate(false); return; }
    const timer = setTimeout(() => setLate(true), SHOW_HANDING);
    return () => clearTimeout(timer);
  }, [now]);
  return { now, shown: now && (late || unsaved) };
}

export function SourceChip({ face, going = false }: { face: string; going?: boolean }) {
  const handing = useHanding();
  const busy = handing.shown || going;
  const tip = busy ? t('正在等这一页把还在保存的改动写进文件，写进去就换') : t('退出源码视图');
  return (
    <button
      className={cls('tb-data-view', 'tb-source-chip', !going && 'on', busy && 'busy')}
      data-face={face}
      data-tip={tip}
      aria-pressed={!going}
      aria-busy={busy || undefined}
      onMouseDown={(event: ReactMouseEvent) => event.preventDefault()}
      onClick={() => { if (!going && (!handing.now || pairedSourcePane())) void leaveSource(); }}
    >
      <span>{t('源码')}</span>
      <Icon name="close" />
    </button>
  );
}
