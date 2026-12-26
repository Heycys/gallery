import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../../components/Icon';
import { MenuList, type MenuEntry, type MenuItemEntry } from '../../components/Menu';
import { toast } from '../../components/Toast';
import { cls } from '../../lib/util';
import { NestedMenu } from '../sidebar/collectionMenus';
import { copyAnnotations, deleteAnnotations, deleteDoneAnnotations, locateAnnotation, noteStatus, pickAnnotation, placeAnnotation, removeAnnotation, reopenAnnotation, resolveAnnotation, rowPlace, type AnnotationRow, type NoteStatus } from './annotate';
import { openAgentSend } from './AgentSend';
import { canRetry, checkNow, copySessionId, deliveryActive, deliveryWord, latestDelivery, providersStore, retryNow, useAgentFacts } from './deliveries';
import { useStore } from '../../lib/store';
import { reduceMotion } from '../../lib/motion';
import { focusedPane } from '../../session/panes';
import { t } from '../../../../shared/i18n/index.mjs';
import { MARK_DRAWN, drawMarkDone } from '../../../../shared/mark-done.mjs';

// 带处理状态的批注列表（docs/workbench.md「批注」；普通网页的 W6，W7 起 Gallery 文档的、Markdown 文件的也是它）：
// 顶上两栏（未处理 N、已完成 N）和「下一条」（这一栏里按页面顺序一条一条定位过去，列表不关）。
// 2026-12-16 起没有「待你确认」（用户：“不需要设置什么待你确认……agent改好了提交了，就都归到已完成里面（已解决改成已完成），
// 然后用户可以在这里面恢复批注”）：Agent 用 gallery notes done 说改好了，那一条直接进已完成；改得对不对看文档自己的 Agent 修改审阅。
// 每一行行尾的 ··· 里是这一条的操作：标为已完成 / 恢复为未处理、重新指定位置、发送给 Agent…（0.5.2）、复制这一条给 Agent、删除这条批注；
// 发给过 Agent 的那条，小字前面是它最近一次投递的状态（发送中、已入队、已送达、处理中、需要你补充、没有发出去、这一轮结束了、结果未知：
// 不用“已完成”，那是批注自己的状态），··· 里多出查一下现在的状态、重发（结果未知、工具认得同一次投递时）、复制会话 ID（deliveries.ts）。
// 「已完成」一栏是恢复批注的地方：行的字不淡（栏名已经说了它的状态；原来按 muted 淡到和不能用的一样，第二行几乎看不见），
// 行尾 ··· 左边直接有「恢复为未处理」的图标按钮（指针在行上时显示，2026-12-16 视觉检查）。
// 下面照旧是复制批注（只复制未处理的）、删除已完成、全部删除，复制批注上面是「发送给 Agent…」（未处理的条数，没有未处理的时灰着；AgentSend.tsx）。

const TABS: { name: NoteStatus; label: () => string; empty: () => string }[] = [
  { name: 'open', label: () => t('未处理'), empty: () => t('没有未处理的批注') },
  { name: 'resolved', label: () => t('已完成'), empty: () => t('还没有已完成的批注') },
];

// 页面说的状态；旧数据里的「待你确认」（review）和 0.4 的 done 都算已完成（annotate.ts noteStatus）
const statusOf = noteStatus;

// 「标为已完成」点下去：图标里的勾画上（和批注卡片上的按钮同一枚、同一段动画，shared/mark-done.mjs），画完列表才关
const drawDone = (row: HTMLElement) => {
  drawMarkDone(row.querySelector<SVGSVGElement>('.mi-icon svg'), { still: reduceMotion() });
  return MARK_DRAWN;
};

export function StagedList({ rows: now, count, onDone, reload, fileId }: { rows: AnnotationRow[]; count: number; onDone: () => void; reload: () => void; fileId: string | null }) {
  // 发给 Agent 的投递（deliveries.ts）：列表开着时每 2 秒取一次
  const agent = useAgentFacts(fileId);
  const providers = useStore(providersStore);
  // 「标为已完成」的勾画着的时候，列表照点下去那一刻的样子：那一条先换了栏，它的 ··· 就跟着没了，勾画不完（画完列表就关了）
  const [held, setHeld] = useState<AnnotationRow[] | null>(null);
  const rows = held ?? now;
  const counts = useMemo(() => {
    const all = { open: 0, resolved: 0 } as Record<NoteStatus, number>;
    for (const row of rows) all[statusOf(row)] += 1;
    return all;
  }, [rows]);
  // 打开时在未处理那一栏
  const [tab, setTab] = useState<NoteStatus>('open');
  const [at, setAt] = useState(-1);
  const inTab = useMemo(() => rows.filter(row => statusOf(row) === tab), [rows, tab]);
  // 一行换了栏（标为已完成、恢复了）：下一条从头数
  useEffect(() => { if (at >= inTab.length) setAt(-1); }, [inTab]);
  const choose = (name: NoteStatus) => { setTab(name); setAt(-1); };
  // 下一条：这一栏里按页面顺序（列表的顺序）一条一条定位过去，到头接回第一条
  const next = () => {
    if (inTab.length === 0) return;
    const now = (at + 1) % inTab.length;
    setAt(now);
    locateAnnotation(inTab[now].id);
  };

  const entries = useMemo<MenuEntry[]>(() => {
    const place = (row: AnnotationRow) => row.quote || t('（整块）').trim(); // 英文的“ (whole block)”带着接在行号后面用的空格
    // 第二行小字：（几处一样、原文改过）· Markdown 文件的批注在 .md 里的行（rowPlace）· 原文。没有建议的行，第一行已经是原文：有一样的几处、改过的才重复它，只有行号的就只写行号
    // 这一行小字的开头大写（英文：“Line 5 (whole block)”，原来是 “line 5 (whole)”，行号的词在句中也用，那里小写；中文不变）
    const capital = (text?: string) => (text ? text.charAt(0).toLocaleUpperCase() + text.slice(1) : text);
    const plainDetail = (row: AnnotationRow) => {
      const where = rowPlace(row)?.text;
      const flag = row.ambiguous ? t('页面上有 {0} 处一样的字', row.ambiguous) : row.moved ? t('原文改过') : '';
      const head = [flag, where].filter(Boolean).join(' · ');
      if (row.text.trim() || flag) return capital(head ? `${head} · ${place(row)}` : place(row));
      return capital(where);
    };
    // 发给过 Agent 的：最近一次投递的状态在小字最前面
    const detailOf = (row: AnnotationRow) => {
      const sent = latestDelivery(agent, row.id);
      const base = plainDetail(row);
      return sent ? (base ? `${deliveryWord(sent.state)} · ${base}` : deliveryWord(sent.state)) : base;
    };
    const label = (row: AnnotationRow) => row.text.trim() || place(row);
    // 恢复为未处理（「已完成」一行的 ··· 里，和它左边的图标按钮）
    const restore = (row: AnnotationRow) => () => void reopenAnnotation(row.id).then(ok => { if (ok) { toast(t('已移回「未处理」'), { routine: true }); reload(); } });
    // 发给过 Agent 的那条：查一下现在的状态（还没结束、结果未知时）、重发（结果未知、能重发时）、复制会话 ID（去原会话核对）
    const sentActions = (row: AnnotationRow): MenuEntry[] => {
      const sent = fileId ? latestDelivery(agent, row.id) : null;
      if (!sent || !fileId) return [];
      const pane = focusedPane();
      return [
        ...(deliveryActive(sent.state) || sent.state === 'unknown' ? [{ icon: 'update' as const, label: t('查一下现在的状态'), tip: t('马上问 Agent 工具一次这次投递到哪一步了'), onSelect: () => void checkNow(fileId, sent, pane) }] : []),
        ...(canRetry(sent) ? [{ icon: 'exportOut' as const, label: t('重发'), tip: t('结果未知：用同一个投递编号再发一次，工具那边不会做两遍'), onSelect: () => void retryNow(fileId, sent, pane) }] : []),
        { icon: 'copy', label: t('复制会话 ID'), tip: t('去原会话核对'), onSelect: () => void copySessionId(sent, pane) },
      ];
    };
    // 一行行尾 ··· 里的操作
    const more = (row: AnnotationRow) => () => {
      const status = statusOf(row);
      const items: MenuEntry[] = [
        status === 'open'
          ? { icon: 'markDone', label: t('标为已完成'), tip: t('不用 Agent 再改：移到「已完成」'), onPress: drawDone, onSelect: () => {
              setHeld(rows);
              window.setTimeout(() => setHeld(null), MARK_DRAWN + 200); // （列表没关成的话）
              void resolveAnnotation(row.id).then(ok => { if (ok) { toast(t('已移到「已完成」'), { routine: true }); reload(); } });
            } }
          : { icon: 'restore', label: t('恢复为未处理'), tip: t('回到「未处理」，下次复制批注时交给 Agent'), onSelect: restore(row) },
        // Gallery 文档的（W7，placeable）分不清的，页面上标出那几处点一处；找不到的，重新选一段字或几块
        ...(row.lost || row.ambiguous || row.moved ? [{ icon: 'pin' as const, label: t('重新指定位置'), tip: row.placeable ? (row.ambiguous ? t('页面上会标出一样的几处，点其中一处；也可以重新选一段字') : t('在页面上重新选一段字或几块，批注挂过去，字不变')) : t('在页面上重新选一段字，批注挂过去，字和状态不变'), onSelect: () => void placeAnnotation(row.id) }] : []),
        ...(fileId ? [{ icon: 'exportOut' as const, label: t('发送给 Agent…'), tip: t('选一条 Agent 会话，把这一条发过去'), onSelect: () => openAgentSend(row.id) }] : []),
        { icon: 'copy', label: t('复制这一条给 Agent'), onSelect: () => void copyAnnotations(row.id) },
        ...sentActions(row),
        { kind: 'sep' },
        { icon: 'trash', label: t('删除这条批注'), danger: true, onSelect: () => void removeAnnotation(row.id).then(reload) },
      ];
      return <NestedMenu entries={items} />;
    };
    const entry = (row: AnnotationRow): MenuItemEntry => ({
      key: row.id, label: label(row), detail: detailOf(row), tip: rowPlace(row)?.tip, more: true, submenu: more(row), stay: true, onSelect: () => locateAnnotation(row.id),
      ...(statusOf(row) === 'resolved' ? { aside: { icon: 'restore' as const, label: t('恢复为未处理'), onPress: restore(row) } } : {}),
    });
    // 一行点了定位过去
    const rowOf = (row: AnnotationRow): MenuEntry[] => [entry(row)];
    const list: MenuEntry[] = [];
    if (inTab.length === 0) list.push({ kind: 'empty', label: TABS.find(each => each.name === tab)!.empty() });
    else {
      // 照页面顺序；分不清的、找不到的放在后面两组（W2、MF-12），哪一栏都一样
      const lost = inTab.filter(row => row.lost);
      const ambiguous = inTab.filter(row => !row.lost && row.ambiguous);
      const found = inTab.filter(row => !row.lost && !row.ambiguous);
      list.push(...found.flatMap(rowOf));
      if (ambiguous.length) {
        list.push({ kind: 'head', label: t('有几处分不清') });
        for (const row of ambiguous) {
          list.push(...rowOf(row));
          for (const spot of row.candidates ?? []) list.push({ key: `${row.id}:${spot.index}`, label: t('第 {0} 处', spot.index + 1), detail: spot.around, tip: t('挂到这一处'), onSelect: () => pickAnnotation(row.id, spot.index) });
        }
      }
      if (lost.length) list.push({ kind: 'head', label: t('找不到原来的位置') }, ...lost.flatMap(rowOf));
    }
    const actions: MenuEntry[] = [
      ...(fileId ? [{ icon: 'exportOut' as const, label: t('发送给 Agent…'), kbd: counts.open ? t('{0} 条', counts.open) : '', tip: t('选一条 Agent 会话，把未处理的批注发过去'), disabled: counts.open === 0, onSelect: () => openAgentSend() }] : []),
      { icon: 'copy', label: t('复制批注'), kbd: counts.open ? t('{0} 条', counts.open) : '', tip: t('把未处理的批注复制给 Agent'), disabled: counts.open === 0, onSelect: () => void copyAnnotations() },
      ...(counts.resolved > 0 ? [{ icon: 'trash' as const, label: t('删除已完成'), kbd: t('{0} 条', counts.resolved), tip: t('删除已完成的批注'), onSelect: () => void deleteDoneAnnotations() }] : []),
      { icon: 'trash', label: t('全部删除'), danger: true, disabled: count === 0, onSelect: () => void deleteAnnotations() },
    ];
    return [...list, { kind: 'sep' }, ...actions];
  }, [rows, inTab, tab, counts, count, agent, providers, fileId]);
  const listed = Math.max(0, entries.findIndex(entry => entry.kind === 'sep'));
  return (
    <>
      <div className="annot-tabs" role="tablist" onMouseDown={e => e.preventDefault()}>
        {TABS.map(each => (
          <button key={each.name} type="button" role="tab" aria-selected={tab === each.name} className={cls('annot-tab', tab === each.name && 'on')} data-tab={each.name} onClick={() => choose(each.name)}>
            {each.label()}<span className="annot-tab-n">{counts[each.name]}</span>
          </button>
        ))}
        <button type="button" className="annot-next" disabled={inTab.length === 0} data-tip={t('按页面顺序定位到这一栏的下一条')} onClick={next}>
          <span className="annot-next-label">{t('下一条')}</span>{at >= 0 && inTab.length > 0 && <span className="annot-tab-n">{`${at + 1}/${inTab.length}`}</span>}<Icon name="chevronDown" />
        </button>
      </div>
      <MenuList entries={entries} onDone={onDone} scrolled={listed} />
    </>
  );
}
