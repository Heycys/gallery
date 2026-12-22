import { useEffect, useMemo, useRef, useState } from 'react';
import { StagedList } from './StagedList';
import { Icon } from '../../components/Icon';
import { MenuList, type MenuEntry } from '../../components/Menu';
import { togglePopover, usePopoverOwner } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls, IS_MAC } from '../../lib/util';
import { can, sessionStore } from '../../session/sessionStore';
import { NestedMenu } from '../sidebar/collectionMenus';
import { useBarPaneId, useBarSessionStore } from '../topbar/barPane';
import { copyAnnotations, deleteAnnotations, deleteDoneAnnotations, listAnnotations, listClosed, locateAnnotation, pickAnnotation, placeAnnotation, removeAnnotation, rowPlace, type AnnotationRow } from './annotate';
import './annotate.css';
import { fileOfEntry } from '../../../../shared/project-id.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

const OWNER = 'annotate';

/**
 * 批注列表：这一页的每条批注一行，按页面顺序，建议一行、原文一行灰字（没有文字的块写“整块”），正在卡片里被清空的那条只有原文那一行，点一行定位过去；
 * 页面上没画出来的放在后面两组（W7）：「有几处分不清」（原文在页面上有几处一样的）、「找不到原来的位置」（原文改过或删掉了，批注还留着），
 * 这两组的一行是个子菜单：重新指定位置（在页面上点一处标出来的字或重新选一段字）、删除这条批注。点一行定位过去时列表不关（stay），关上时定位过去的那条回去（listClosed）。
 * 下面是复制批注（右边是条数）和全部删除（悬停变红）。开着时批注没了（Agent 写的、别的标签页），一行灰字说怎么写，两个操作灰着。条数变了就重新问报告页要这些行。
 */
function AnnotationList({ onDone }: { onDone: () => void }) {
  const count = useStore(sessionStore, s => s.annotations ?? 0);
  const slug = useStore(sessionStore, s => s.slug);
  const [rows, setRows] = useState<AnnotationRow[]>([]);
  // 处理状态变了（W6：标为已完成、恢复为未处理）条数不变：列表自己再要一次
  const [asked, setAsked] = useState(0);
  useEffect(() => listClosed, []);
  useEffect(() => {
    let stale = false;
    void listAnnotations().then(list => { if (!stale) setRows(list); });
    return () => { stale = true; };
  }, [count, slug, asked]);
  // 带处理状态的列表开着时（W6、W7）：页面上的改动（Agent 的 gallery notes done、卡片上的确认、重新指定位置）条数不变，每秒再要一次，没变就不动
  const staged = rows.some(row => row.status);
  useEffect(() => {
    if (!staged) return;
    const timer = window.setInterval(() => {
      void listAnnotations().then(list => setRows(now => (list.length && JSON.stringify(list) !== JSON.stringify(now) ? list : now)));
    }, 1000);
    return () => clearInterval(timer);
  }, [staged, slug]);
  const entries = useMemo<MenuEntry[]>(() => {
    // 处理过的（Agent 用 gallery notes done 标的）不再算要改的：复制批注不带它们，列表里字是灰的，可以一键删掉
    const done = rows.filter(row => row.done).length;
    const todo = rows.length ? count - done : count;
    const actions: MenuEntry[] = [
      { icon: 'copy', label: t('复制批注'), kbd: todo ? t('{0} 条', todo) : '', disabled: todo === 0, onSelect: copyAnnotations },
      ...(done > 0 ? [{ icon: 'trash' as const, label: t('删除已完成'), kbd: t('{0} 条', done), onSelect: () => void deleteDoneAnnotations() }] : []),
      { icon: 'trash', label: t('全部删除'), danger: true, disabled: count === 0, onSelect: () => void deleteAnnotations() },
    ];
    if (count === 0) return [{ kind: 'empty', label: t('还没有批注。选中文字或点块右边的按钮来写') }, { kind: 'sep' }, ...actions];
    if (rows.length === 0) return actions;
    const place = (row: AnnotationRow) => row.quote || t('（整块）').trim(); // 英文的“ (whole block)”带着接在行号后面用的空格
    // 普通网页的批注原文改过（W2）：照样标在页面上，灰字前面说一声
    // Markdown 文件的批注（md-annotate）再加它在 .md 里的行（rowPlace）：没有建议的行，第一行已经是原文，第二行只写行号
    const said = (row: AnnotationRow) => [row.moved ? t('原文改过') : '', rowPlace(row)?.text ?? ''].filter(Boolean).concat(place(row)).join(' · ');
    const shown = (row: AnnotationRow) => ({ key: row.id, label: row.text.trim() || place(row), detail: row.text.trim() || row.moved ? said(row) : rowPlace(row)?.text, tip: rowPlace(row)?.tip, muted: row.done });
    const entry = (row: AnnotationRow): MenuEntry => ({ ...shown(row), stay: true, onSelect: () => locateAnnotation(row.id) });
    // Gallery 文档里页面上没画出来的（W7）：一行打开子菜单，重新指定位置（分不清的，页面上标出那几处，点一处）或删掉
    const apart = (row: AnnotationRow, detail = shown(row).detail): MenuEntry => ({
      ...shown(row),
      detail,
      submenu: () => <NestedMenu entries={[
        { icon: 'pin', label: t('重新指定位置'), tip: row.ambiguous ? t('页面上会标出一样的几处，点其中一处；也可以重新选一段字') : t('在页面上重新选一段字或几块，批注挂过去，字不变'), onSelect: () => void placeAnnotation(row.id) },
        { icon: 'trash', label: t('删除这条批注'), danger: true, onSelect: () => void removeAnnotation(row.id) },
      ]} />,
    });
    // 页面上有几处一样的字、分不清是哪一处的，单独一组，明说几处。普通网页的（W2）下面一处一行（第几处和它前后的字），点一行就挂到那一处；
    // Gallery 文档的（W7）一行，子菜单里重新指定位置
    const unsure = (row: AnnotationRow): MenuEntry[] => {
      const detail = `${t('页面上有 {0} 处一样的字', row.ambiguous ?? 2)} · ${place(row)}`;
      if (row.placeable) return [apart(row, detail)];
      return [
        { key: row.id, label: row.text.trim() || place(row), detail, muted: row.done, stay: true, onSelect: () => locateAnnotation(row.id) },
        ...(row.candidates ?? []).map(spot => ({ key: `${row.id}:${spot.index}`, label: t('第 {0} 处', spot.index + 1), detail: spot.around, tip: t('挂到这一处'), onSelect: () => pickAnnotation(row.id, spot.index) })),
      ];
    };
    // 页面里找不到原文的那些单独放在最后一组：普通网页的（MF-12）字和建议照样能看、能删，点开卡片可以重新指定位置；Gallery 文档的（W7）子菜单
    const lost = rows.filter(row => row.lost);
    const ambiguous = rows.filter(row => !row.lost && row.ambiguous);
    const found = rows.filter(row => !row.lost && !row.ambiguous);
    return [
      ...found.map(entry),
      ...(ambiguous.length ? [{ kind: 'head' as const, label: t('有几处分不清') }, ...ambiguous.flatMap(unsure)] : []),
      ...(lost.length ? [{ kind: 'head' as const, label: t('找不到原来的位置') }, ...lost.map(row => (row.placeable ? apart(row) : entry(row)))] : []),
      { kind: 'sep' }, ...actions,
    ];
  }, [rows, count]);
  // 带处理状态的批注（普通网页的 W6，Gallery 文档的 W7）：分三栏的列表
  if (staged) return <StagedList rows={rows} count={count} onDone={onDone} reload={() => setAsked(n => n + 1)} fileId={fileOfEntry(slug)} />;
  // 自己滚动的框里是各行批注，连同小标题和分不清的那几处（W2），到复制、删除上面的分隔线为止
  const listed = count === 0 || rows.length === 0 ? 0 : Math.max(0, entries.findIndex(entry => entry.kind === 'sep'));
  return <MenuList entries={entries} onDone={onDone} scrolled={listed} />;
}

/**
 * 顶栏 ☆ 左边的批注按钮：打开这一页批注的列表，再点一下关上，按在外面（报告页也算）也关上；写批注不经过它（editor/page/annotate/）。
 * 这一页一条批注也没有时不显示：点了也没用。列表开着时是按下的灰底，没有蓝色。焦点在按钮上时按 ↓ 也打开它。
 * 分屏时每栏一条顶栏（第 88 条）：看的是这条顶栏那一栏的页面（features/topbar/barPane.ts），列表开着时按下的是开它的那一条的按钮
 */
export function AnnotateButton() {
  const session = useStore(useBarSessionStore());
  const owner = useBarPaneId();
  const open = usePopoverOwner(owner ? `${OWNER}:${owner}` : OWNER);
  const button = useRef<HTMLButtonElement>(null);
  const shown = useRef(false);
  const toggle = () => togglePopover({ anchor: button.current!, ownerKey: owner ? `${OWNER}:${owner}` : OWNER, menu: true, placement: 'bottom-end', className: 'controlled annot-list', content: close => <AnnotationList onDone={close} /> });

  // 换文档、刷新时报告页要断开再连上：这时按钮保持原样，等连上的页面读好批注、说出条数；列表开着时它还要托着列表
  if (session.connected && !can('annotate', session)) shown.current = false;
  else if (session.connected && session.annotations !== undefined) shown.current = session.annotations > 0;
  if (!shown.current && !open) return null;
  return (
    <button
      ref={button}
      className={cls('icon-btn', 'annot-btn', open && 'annot-open')}
      aria-label={t('批注')}
      aria-haspopup="menu"
      aria-expanded={open}
      data-tip={open ? undefined : t('批注')}
      data-sub={open ? undefined : IS_MAC ? '⌘⌥M' : 'Ctrl+Alt+M'}
      onClick={toggle}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' && !open) { e.preventDefault(); toggle(); }
      }}
    >
      <Icon name="annotate" />
    </button>
  );
}
