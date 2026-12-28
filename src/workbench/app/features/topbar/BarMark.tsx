import { useEffect, useRef } from 'react';
import { Icon } from '../../components/Icon';
import { MenuEntryView, MenuItem, MenuList, type MenuEntry, type MenuItemEntry } from '../../components/Menu';
import { closePopover, openPopover, popoverStore, usePopoverOwner } from '../../components/Popover';
import { cls } from '../../lib/util';
import { bindPane } from '../../session/panes';
import type { BarMarkFacts } from '../../session/protocol';
import { command } from '../../session/sessionStore';
import { useBarPaneId } from './barPane';
import './bar-find.css';
import { TIP_DELAY } from '../../../../shared/tooltip-delay.mjs';

/** 光标离开记号、还没走到卡片上（或者反过来）的这一会儿，卡片不关 */
const LEAVE = 200;

/**
 * 顶栏里不出声的小记号（protocol.ts BarMarkFacts；用户 2026-12-28：“直接几个字，或一个图标就够了，显示在顶栏里面的，光标停在哪里再下面悬浮卡片显示这些文字什么的”）：
 * 琥珀色的图标加几个字，窄的时候只留图标和数目（bar-find.css）。停上去出卡片（和提示一样久），走开就收；点一下、按回车是钉住的同一张卡片（菜单的键盘照常），再点一下收起。
 * 停上去出的卡片不拿焦点：格子里正在打的字不受影响
 */
export function BarMark({ mark, later }: { mark: BarMarkFacts; later?: () => Promise<boolean> }) {
  const pane = useBarPaneId();
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef(0);
  const resting = useRef(false); // 开着的那张是停上去出的（不是点出来的）
  const ownerKey = `bar-mark:${pane ?? ''}`;
  const open = usePopoverOwner(ownerKey);
  const isOpen = () => popoverStore.get()?.ownerKey === ownerKey;
  useEffect(() => () => { clearTimeout(timer.current); if (isOpen()) closePopover(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const go = (row: number) => {
    const send = () => void (pane ? bindPane(pane).command : command)('data-tool', { tool: 'mark', row });
    if (later) void later().then(ok => { if (ok) send(); });
    else send();
  };
  const entries: MenuEntry[] = [
    { kind: 'note', content: <span className="bar-mark-words">{mark.words}</span> },
    ...(mark.rows ?? []).map((row, at): MenuEntry => ({ label: row.label, detail: row.detail || undefined, onSelect: () => go(at) })),
    ...(mark.foot ? [{ kind: 'foot' as const, content: mark.foot }] : []),
  ];
  const leave = () => {
    clearTimeout(timer.current);
    if (resting.current) timer.current = window.setTimeout(() => { if (resting.current && isOpen()) closePopover(); }, LEAVE);
  };
  const show = (rest: boolean, first = false) => {
    clearTimeout(timer.current);
    resting.current = rest;
    openPopover({
      anchor: button.current!, ownerKey, placement: 'bottom-end', menu: true, className: cls('bar-mark-card', !rest && 'controlled'),
      content: close => rest ? <RestingCard entries={entries} onDone={close} onEnter={() => clearTimeout(timer.current)} onLeave={leave} /> : <MenuList entries={entries} onDone={close} first={first} />,
    });
  };
  return (
    <button ref={button} className={cls('icon-btn tb-mark', open && 'menu-open')} aria-label={mark.label} aria-haspopup="menu" aria-expanded={open}
      onMouseDown={event => event.preventDefault()}
      onMouseEnter={() => {
        clearTimeout(timer.current);
        if (!popoverStore.get()) timer.current = window.setTimeout(() => { if (!popoverStore.get() && !document.body.classList.contains('dragging')) show(true); }, TIP_DELAY);
      }}
      onMouseLeave={leave}
      onClick={event => { if (isOpen() && !resting.current) closePopover(); else show(false, event.detail === 0); }}>
      <Icon name="warn" />
      <span className="tb-mark-label">{mark.label}</span>
      {mark.short && <span className="tb-mark-short">{mark.short}</span>}
    </button>
  );
}

/** 停上去出的卡片：和点出来的一个样子，只是不拿焦点、键盘不归它；光标在整张卡片上（含内边距）都算在 */
function RestingCard({ entries, onDone, onEnter, onLeave }: { entries: MenuEntry[]; onDone: () => void; onEnter: () => void; onLeave: () => void }) {
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const card = inner.current?.closest('.menu');
    card?.addEventListener('mouseenter', onEnter);
    card?.addEventListener('mouseleave', onLeave);
    return () => { card?.removeEventListener('mouseenter', onEnter); card?.removeEventListener('mouseleave', onLeave); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={inner}>
      {entries.map((entry, at) => <MenuEntryView key={at} entry={entry}><MenuItem entry={entry as MenuItemEntry} onClick={() => { onDone(); (entry as MenuItemEntry).onSelect?.(); }} /></MenuEntryView>)}
    </div>
  );
}
