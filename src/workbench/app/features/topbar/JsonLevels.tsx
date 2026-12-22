import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { MenuEntry } from '../../components/Menu';
import { Icon } from '../../components/Icon';
import { useStore, type Store } from '../../lib/store';
import type { SessionState } from '../../session/panes';
import type { Reply } from '../../session/protocol';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 「更多」里 JSON 树的「展开层级 ›」（0.5.2，排查记录 7.1；docs/workbench.md「The top bar」）：JSON 显示着树的时候，在「复制路径」正下方。
 * 它管整份 JSON 的树，和树里一项右边的 ··· 分开。子菜单是一张卡片，三行：
 * - 展开到　＋　数字　－：数字是现在展开到第几层（顶层的键是第 1 层；全部展开时是全部展开要到的那一层）。点 ＋ 多展开一层、点 － 少展开一层，
 *   页面马上换；到头的那个淡下去（还能拿焦点，点了没反应）。样子照文本页「显示」卡片里的字体大小那一行（text-view/reading.mjs）
 * - 全部展开 ⇄ 全部折叠：没全部展开时是「全部展开」，全部展开了原地换成「全部折叠」（Menu.tsx 的 flip 那样，菜单不关）。没有能展开的时淡下去
 * - 应用到全部（上面一条分隔线，和字体大小、字体与布局的「设置为全局默认」一样隔开）：这一层（或全部展开、全部折叠）给所有 JSON 文件，打开着的
 *   JSON 标签马上跟着换，之后打开的也照它；提示条是页面说的
 * 前两行只改这个文件，存在 Gallery 的数据文件夹（本机的阅读状态，不写 JSON 文件、不改修改时间）；都是发给页面的 json-level 命令
 * （{ level } 或 { apply: true }），数字和状态跟着页面上报的 bar.levels 走；点了以后、页面还没报回来的那一下先显示点的那一层（连着点两下 ＋
 * 是两层，不是同一层点两次），页面报回来就照它。点了都不关菜单。
 * 键盘：从「展开层级」那一行按 → 或回车打开时，焦点落在 ＋ 上；↑ ↓ 换行，← → 在第一行的两个按钮之间，回车或空格按下，Esc 关上卡片
 * （MenuList：data-own-keys 里的按键归卡片自己）。
 */

type Send = (name: string, fields?: object, timeout?: number) => Promise<Reply>;

/** 「展开层级 ›」那一行：store 是这一栏的会话（分屏时是那一栏的），send 发给这一栏的页面 */
export function jsonLevelsEntry(store: Store<SessionState>, send: Send): MenuEntry {
  return {
    key: 'json-levels', icon: 'outline', label: t('展开层级'), tip: t('整份 JSON 的树展开到第几层'),
    submenu: () => <JsonLevelsCard store={store} send={send} />, submenuClass: 'json-levels-menu',
  };
}

function JsonLevelsCard({ store, send }: { store: Store<SessionState>; send: Send }) {
  const levels = useStore(store, s => s.bar?.levels ?? null);
  const card = useRef<HTMLDivElement>(null);
  // 点了、页面还没报回来的那一层；页面报来新的层级（或树换了）就不再用它
  const [mine, setMine] = useState<number | 'all' | null>(null);
  useEffect(() => setMine(null), [levels?.level, levels?.deepest]);
  const deepest = Math.max(1, levels?.deepest ?? 1);
  const level = mine ?? levels?.level ?? 1;
  const shown = !levels ? 1 : level === 'all' ? deepest : Math.min(level, deepest);
  const full = shown >= deepest;
  const choose = (next: number | 'all') => {
    setMine(next);
    void send('json-level', { level: next });
  };

  // ↑ ↓ 换行（到上一行、下一行的同一个位置，那一行没有那么多就是它的最后一个），← → 在一行里
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const rows = [...(card.current?.querySelectorAll<HTMLElement>('[data-level-row]') ?? [])];
    const row = rows.findIndex(each => each.contains(target));
    if (row < 0) return;
    const buttons = (index: number) => [...rows[index].querySelectorAll<HTMLButtonElement>('button')];
    const at = buttons(row).indexOf(target as HTMLButtonElement);
    const near = (index: number) => { const list = buttons(index); return list[Math.min(at, list.length - 1)]; };
    let next: HTMLButtonElement | undefined;
    if (e.key === 'ArrowLeft') next = buttons(row)[at - 1];
    else if (e.key === 'ArrowRight') next = buttons(row)[at + 1];
    else if (e.key === 'ArrowUp') next = row > 0 ? near(row - 1) : undefined;
    else if (e.key === 'ArrowDown') next = row < rows.length - 1 ? near(row + 1) : undefined;
    else return;
    e.preventDefault();
    next?.focus();
  };
  // 到头的按钮淡下去但不 disabled：焦点在它上面时按到头，焦点留在原处（disabled 的按钮会把焦点丢到页面上）
  const step = (way: 'up' | 'down') => {
    const off = !levels || (way === 'up' ? shown >= deepest : shown <= 1);
    return {
      type: 'button' as const,
      className: 'json-step',
      'data-json-step': way,
      'aria-label': way === 'up' ? t('多展开一层') : t('少展开一层'),
      'data-tip': way === 'up' ? t('多展开一层') : t('少展开一层'),
      'aria-disabled': off || undefined,
      'data-menu-focus': way === 'up' ? '' : undefined,
      onClick: () => { if (!off) choose(way === 'up' ? shown + 1 : shown - 1); },
    };
  };
  const flipOff = !levels || deepest <= 1;
  return (
    <div ref={card} className="json-levels" data-own-keys="" data-json-levels="" onKeyDown={onKeyDown}>
      <div className="json-level-row" role="group" aria-label={t('展开到')} data-level-row="">
        <span className="json-level-words">{t('展开到')}</span>
        <button {...step('up')}><Icon name="plusLg" /></button>
        <span className="json-level-number" data-json-level-number="" aria-live="polite">{shown}</span>
        <button {...step('down')}><Icon name="minusLg" /></button>
      </div>
      <div data-level-row="">
        <button type="button" className="menu-item noicon json-level-item" data-json-level-flip={full ? 'collapse' : 'expand'} aria-disabled={flipOff || undefined}
          data-tip={full ? t('只显示顶层的键') : t('每一层都展开')}
          onClick={() => { if (!flipOff) choose(full ? 1 : 'all'); }}>
          <span className="mi-label">{full ? t('全部折叠') : t('全部展开')}</span>
        </button>
      </div>
      <div className="menu-sep" />
      <div data-level-row="">
        <button type="button" className="menu-item noicon json-level-item" data-json-level-apply="" aria-disabled={!levels || undefined}
          data-tip={t('所有 JSON 文件都按这个层级展开，打开着的马上跟着换')}
          onClick={() => { if (levels) void send('json-level', { apply: true }); }}>
          <span className="mi-label">{t('应用到全部')}</span>
        </button>
      </div>
    </div>
  );
}
