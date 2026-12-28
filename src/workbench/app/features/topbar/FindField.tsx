import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { bindPane } from '../../session/panes';
import type { BarFind, DataTool } from '../../session/protocol';
import { command } from '../../session/sessionStore';
import { useBarPaneId, useBarSessionStore } from './barPane';
import './bar-find.css';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 搜索框直接在顶栏里（用户 2026-12-28：“csv的顶栏的搜索按钮，应该是和之前一样直接在顶栏上内嵌显示的搜索框，而不是再变成一个悬浮卡片”）：按搜索按钮、在页面里按
 * Ctrl+F，按钮原来的位置就是框，样子和动静照整页打开的多维表格头上的那个（kit/database/app.js .search）：淡灰底，图标是蓝色，字框淡入。
 * CSV、JSONL 右边是剩下几行；Excel 工作簿是第几个和「上一个」「下一个」。字和找到几个是页面说的（protocol.ts BarFind），框里的事发给页面；
 * 换视图、换标签时先照记下的那一段画（DataBar.tsx rememberBar），later 是等新的一页连上。Esc、× 清掉字、关上框，焦点回表格；空着时点到别处、再按一下图标也关上，
 * 有字时留着（表格只剩这几行，不能看不见为什么）
 */

/** 上一次替页面拿焦点是它什么时候请的：同一次只拿一回（换标签回来重新画时不抢焦点） */
let focusedAt = 0;

const keepFocus = (event: MouseEvent) => event.preventDefault();

export function FindField({ tool, find, later }: { tool: DataTool; find: BarFind; later?: () => Promise<boolean> }) {
  const pane = useBarPaneId();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const send = (what: { act: 'type' | 'enter' | 'next' | 'previous' | 'close'; words?: string; back?: boolean }) => {
    const go = () => void (pane ? bindPane(pane).command : command)('data-tool', { tool: 'search', find: what });
    if (later) void later().then(ok => { if (ok) go(); });
    else go();
  };
  // 页面认的字；读者正在打的不动，换了一个标签（两边都开着搜索）就是那一个的
  const slug = useStore(useBarSessionStore(), state => state.slug);
  const last = useRef(slug);
  useLayoutEffect(() => {
    const input = field.current!;
    if ((document.activeElement !== input || last.current !== slug) && input.value !== find.words) input.value = find.words;
    last.current = slug;
  }, [find.words, slug]);
  useLayoutEffect(() => {
    if (find.focus <= focusedAt) return;
    focusedAt = find.focus;
    field.current!.focus();
    field.current!.select();
  }, [find.focus]);
  const close = () => send({ act: 'close', back: true });
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') close();
    else if (event.key === 'Enter') send({ act: event.shiftKey && find.steps !== undefined ? 'previous' : 'enter' });
    else if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') field.current!.select();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="tb-find" role="search" ref={box}>
      <button className="icon-btn tb-data-tool on" data-tool={tool.id} data-tip={tool.label} aria-label={tool.label} aria-expanded onMouseDown={keepFocus}
        onClick={() => { if (field.current!.value) { field.current!.focus(); field.current!.select(); } else close(); }}><Icon name="search" /></button>
      <input ref={field} type="text" className="tb-find-field" defaultValue={find.words} placeholder={find.hint} aria-label={tool.label} autoComplete="off" spellCheck={false}
        onChange={event => { if (!(event.nativeEvent as InputEvent).isComposing) send({ act: 'type', words: event.target.value }); }}
        onCompositionEnd={event => send({ act: 'type', words: event.currentTarget.value })}
        onKeyDown={onKeyDown}
        onBlur={() => window.setTimeout(() => {
          const input = field.current;
          if (input && !input.value.trim() && document.activeElement !== input && !box.current!.contains(document.activeElement)) send({ act: 'close' });
        })} />
      {find.said && <span className="tb-find-said" aria-live="polite">{find.said}</span>}
      {find.steps !== undefined && <>
        <button className="icon-btn" disabled={!find.steps} data-tip={t('上一个')} aria-label={t('上一个')} onMouseDown={keepFocus} onClick={() => send({ act: 'previous' })}><Icon name="findUp" /></button>
        <button className="icon-btn" disabled={!find.steps} data-tip={t('下一个')} aria-label={t('下一个')} onMouseDown={keepFocus} onClick={() => send({ act: 'next' })}><Icon name="findDown" /></button>
      </>}
      <button className="icon-btn tb-find-close" data-tip={t('关闭')} aria-label={t('关闭')} onMouseDown={keepFocus} onClick={close}><Icon name="close" /></button>
    </div>
  );
}
