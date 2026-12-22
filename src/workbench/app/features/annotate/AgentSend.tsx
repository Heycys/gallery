import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { closePopover, openMenu, usePopoverOwner } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { useModalFocus } from '../../lib/modalFocus';
import { createStore, useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { bindFocused, type PaneHandle } from '../../session/panes';
import { draftParts, workspaceStore } from '../../workspace/store';
import { agentSessions, agentState, bindAgent, sendToAgent, unbindAgent, type AgentBinding, type AgentPlace, type AgentProvider, type AgentSession, type AgentVerdict } from '../../workspace/agents';
import { annotationsText, copyAnnotations, listAnnotations, noteStatus, type AnnotationRow, type AnnotationsText } from './annotate';
import { loadProviders, rememberText, takeAgentFacts, takeBinding, takeDelivery } from './deliveries';
import './annotate.css';
import { fileOfEntry } from '../../../../shared/project-id.mjs';
import { language, t, told } from '../../../../shared/i18n/index.mjs';

/**
 * 发送给 Agent…（0.5.2，docs/workbench.md「Annotations」；规格是排查记录 8.3、03 §2）：批注列表一行的 ··· 里和列表底下各一个入口，打开这个对话框，
 * 把这篇文档的批注发给一个本地 Agent 工具里的一条会话（服务端 src/server/agents/，接口 workspace/agents.ts）。
 * - 发起时绑定那一栏（bindFocused：分屏时读者在等的时候点进另一栏，发的还是发起的那一栏的文档）；批注列表（菜单）先关上，对话框关了不再开。
 * - 这篇还没绑定会话（或点了「换一个」）：先选工具（Gallery 自己的菜单，用不了的灰着，悬停说为什么），再选会话：一行一条，标题、项目路径、
 *   最近活动的时间，工作目录包含这篇文档的排在前面，正在运行的标一下；列不出会话的工具只能填会话 ID（列出从 Gallery 发过的那几条），
 *   工作目录是这篇文档所在的文件夹。选了就绑定（底下一行小字说会记住）。一家能用的都没有：说每一家的原因，给「复制」。
 * - 已绑定：顶上一行是这条会话（工具、标题、项目路径），右边「换一个」「解除绑定」；下面是要发的批注，一条一行可以勾（从一行点进来的只勾那一条，
 *   从底下点进来的勾全部未处理的；那一行已完成的，列表里只有它），每条建议和原文各一行，找不到位置、分不清、原文改过的行尾标出来，默认照样勾着，
 *   勾着的里有这种的，上面一句“有 N 条的原文改过，发之前核对一下”。
 * - 复核（打开时问服务一次，verify=1；发的时候服务再核一次）：文档挪过（moved）说从哪里挪到哪里，主按钮变「仍然发送」；会话的工作目录不对、
 *   会话不在了（cwd、session）不能发，只给「重新选择会话」；工具没法核对会话（unverified）小字说一声。
 * - 主按钮「发送」：问发起那一栏的页面要「复制批注」同一段 Markdown（annotationsText，只要勾着的那几条），交给服务；发出去的字记下来（重发要它），
 *   投递交给批注列表显示状态（deliveries.ts）。旁边「复制」是兜底：同一段字放进剪贴板。
 * 按钮照工作台的扁平样子（不带线，主按钮淡蓝底 .dialog-btn.primary），选择用 Gallery 的菜单卡片，不用原生的下拉框
 */

interface Open { here: PaneHandle; fileId: string; note: string | null; key: number }
const sendStore = createStore<Open | null>(null);
let opened = 0;
const close = () => sendStore.set(null);

/** 打开对话框：note 是从一行的 ··· 点进来的那条（不给：从列表底下） */
export function openAgentSend(note?: string) {
  const here = bindFocused();
  const fileId = fileOfEntry(here.slug);
  closePopover();
  if (!fileId) { toast(t('这里的批注不能发给 Agent'), { pane: here.pane }); return; }
  sendStore.set({ here, fileId, note: note ?? null, key: ++opened });
}

export function AgentSendHost() {
  const open = useStore(sendStore);
  if (!open) return null;
  return createPortal(<AgentOverlay key={open.key} open={open} />, document.body);
}

function AgentOverlay({ open }: { open: Open }) {
  const overlay = useRef<HTMLDivElement>(null);
  useDimFadesOut(overlay);
  return (
    <div ref={overlay} className="ag-overlay" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
      <AgentDialog open={open} />
    </div>
  );
}

/* ---------------- 说法 ---------------- */

/** 时间：今天、昨天带时分，更早的写日期（MigrationCard 的 whenOf 一样） */
function whenOf(iso: string | null) {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(at)) / 86400000);
  if (days === 0) return t('今天 {0}@edited', time);
  if (days === 1) return t('昨天 {0}@edited', time);
  return new Intl.DateTimeFormat(language === 'en' ? 'en' : 'zh-CN', { month: language === 'en' ? 'short' : 'long', day: 'numeric' }).format(at) + ` ${time}`;
}
/** 长路径只留最后两段（整条在悬停的提示里） */
function shortPath(value: string | null | undefined) {
  const text = String(value ?? '');
  if (text.length <= 52) return text;
  const sep = text.includes('\\') ? '\\' : '/';
  const parts = text.split(/[\\/]+/).filter(Boolean);
  return `…${sep}${parts.slice(-2).join(sep)}`;
}
/** 文档的一个位置：文件夹的根接上里面的路径（单独打开的文件，路径本身就是全的） */
const placeText = (at: AgentPlace | null | undefined) => {
  if (!at) return '';
  if (!at.folder) return at.relativePath;
  const sep = at.folder.includes('\\') ? '\\' : '/';
  return `${at.folder.replace(/[\\/]+$/, '')}${sep}${at.relativePath.split('/').join(sep)}`;
};
/** 一行批注行尾的标记：和列表的小字同一说法 */
const flagOf = (row: AnnotationRow) => (row.lost ? t('找不到原来的位置') : row.ambiguous ? t('页面上有 {0} 处一样的字', row.ambiguous) : row.moved ? t('原文改过') : '');
const quoteOf = (row: AnnotationRow) => row.quote || t('（整块）').trim();

/* ---------------- 对话框 ---------------- */

type Phase = 'loading' | 'choose' | 'send';

function AgentDialog({ open }: { open: Open }) {
  const { here, fileId } = open;
  const ref = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [providers, setProviders] = useState<AgentProvider[]>([]);
  const [binding, setBinding] = useState<AgentBinding | null>(null);
  const [verdict, setVerdict] = useState<AgentVerdict | null>(null);
  const [rows, setRows] = useState<AnnotationRow[]>([]);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // 这几条已经问页面要过的那段字（发送被复核拦下、读者确认后再发：用同一段，不再问一次）
  const built = useRef<{ key: string; made: AnnotationsText } | null>(null);
  // 文档的标题：和顶栏一样先用页面说的（文件名只在页面没说时用）
  const stored = useStore(workspaceStore, ws => ws.reports[here.slug ?? '']?.title);
  const title = String(here.state().title ?? '').trim() || String(stored ?? '').trim();
  useModalFocus(ref, () => ref.current?.querySelector<HTMLElement>('[data-first]') ?? ref.current?.querySelector<HTMLElement>('button'));
  useEffect(() => pushLayer(close), []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [listed, state, list] = await Promise.all([loadProviders(), agentState(fileId, true), listAnnotations(here)]);
      if (!live) return;
      setProviders(listed.ok ? listed.providers : []);
      if (state.ok) {
        setBinding(state.binding);
        setVerdict(state.verdict);
        takeAgentFacts(fileId, { binding: state.binding, deliveries: state.deliveries });
      } else setError(told(state) ?? t('没有读到这篇文档的绑定'));
      const one = open.note ? list.find(row => row.id === open.note) : null;
      const sendable = one && noteStatus(one) === 'resolved' ? [one] : list.filter(row => noteStatus(row) === 'open');
      setRows(sendable);
      setChecked(new Set(one ? [one.id] : sendable.map(row => row.id)));
      setPhase(state.ok && state.binding ? 'send' : 'choose');
    })();
    return () => { live = false; };
  }, []);

  const ids = rows.filter(row => checked.has(row.id)).map(row => row.id);
  const providerOf = (id: string | undefined) => providers.find(each => each.id === id) ?? null;

  // 复制（兜底）：勾着的那几条，同一段字；写好剪贴板就关上
  const copy = () => {
    if (ids.length === 0) return;
    void copyAnnotations(undefined, { here, ids }).then(ok => { if (ok) close(); });
  };

  const send = async () => {
    if (busy || !binding || ids.length === 0) return;
    if (!here.alive()) { setError(t('页面换了，没有读到批注')); return; }
    setBusy(true);
    setError('');
    try {
      const key = ids.join(',');
      let made = built.current?.key === key ? built.current.made : null;
      if (!made) {
        made = await annotationsText(here, ids);
        built.current = { key, made };
      }
      if (made.count === 0) { setError(t('勾着的批注都已经处理过了：重新打开批注列表看看')); return; }
      const answer = await sendToAgent(fileId, made.ids, made.text, verdict?.reason === 'moved');
      if (answer.ok) {
        rememberText(answer.delivery.id, made.text);
        takeDelivery(fileId, answer.delivery);
        close();
        toast(t('已发给 {0}，可以在批注列表里看进展', providerOf(binding.provider)?.label ?? binding.provider), { pane: here.pane, routine: true });
        return;
      }
      const said = answer.verdict as AgentVerdict | undefined;
      if (said && ['moved', 'cwd', 'session'].includes(String(answer.reason))) { setVerdict(said); return; }
      setError(told(answer) ?? t('没有发出去'));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const unbind = async () => {
    const answer = await unbindAgent(fileId);
    if (!answer.ok) { setError(told(answer) ?? t('没有解除绑定')); return; }
    setBinding(null);
    setVerdict(null);
    takeBinding(fileId, null);
    setError('');
    setPhase('choose');
  };
  const bound = (next: AgentBinding, said: AgentVerdict) => {
    setBinding(next);
    setVerdict(said);
    takeBinding(fileId, next);
    setError('');
    setPhase('send');
  };

  return (
    <div className="ag-dialog" role="dialog" aria-modal="true" aria-label={t('发送给 Agent')} ref={ref} data-phase={phase}>
      <div className="ag-head">
        <div className="ag-title">{t('发送给 Agent')}</div>
        {title && <div className="ag-doc" data-tip={title}>{title}</div>}
      </div>
      {phase === 'loading' && <div className="ag-wait">{t('正在读取…')}</div>}
      {phase === 'choose' && (
        <ChooseSession
          fileId={fileId}
          slug={here.slug}
          providers={providers}
          current={binding}
          onBound={bound}
          onBack={binding ? () => { setError(''); setPhase('send'); } : null}
          onCopy={ids.length ? copy : null}
          error={error}
          setError={setError}
        />
      )}
      {phase === 'send' && binding && (
        <>
          <div className="ag-bound" data-provider={binding.provider} data-session={binding.sessionId}>
            <div className="ag-bound-main">
              <div className="ag-bound-line">
                <span className="ag-tool">{providerOf(binding.provider)?.label ?? binding.provider}</span>
                <span className="ag-sep">·</span>
                <span className="ag-bound-title">{binding.title || binding.sessionId}</span>
              </div>
              <div className="ag-path" data-tip={binding.cwd}>{shortPath(binding.cwd)}</div>
            </div>
            <button type="button" className="ag-small" onClick={() => { setError(''); setPhase('choose'); }}>{t('换一个')}</button>
            <button type="button" className="ag-small" onClick={() => void unbind()}>{t('解除绑定')}</button>
          </div>
          <VerdictNote verdict={verdict} />
          <NoteChecks rows={rows} checked={checked} setChecked={next => { built.current = null; setChecked(next); }} />
          {error && <div className="ag-error" role="alert">{error}</div>}
          <div className="ag-actions">
            <button type="button" className="dialog-btn ag-copy" disabled={ids.length === 0} onClick={copy}>{t('复制')}</button>
            <button type="button" className="dialog-btn" onClick={close}>{t('取消')}</button>
            {verdict && !verdict.ok && verdict.reason !== 'moved'
              ? ['cwd', 'session', 'provider'].includes(String(verdict.reason)) && <button type="button" className="dialog-btn primary" data-first onClick={() => { setError(''); setPhase('choose'); }}>{t('重新选择会话')}</button>
              : <button type="button" className="dialog-btn primary ag-send" data-first disabled={busy || ids.length === 0} onClick={() => void send()}>{verdict?.reason === 'moved' ? t('仍然发送') : busy ? t('正在发送…') : t('发送')}</button>}
          </div>
        </>
      )}
    </div>
  );
}

/** 复核的结果：挪过的说从哪里到哪里；会话、工作目录不对的说服务给的原因；没法核对会话的小字说一声 */
function VerdictNote({ verdict }: { verdict: AgentVerdict | null }) {
  if (!verdict) return null;
  if (verdict.ok) return verdict.unverified ? <div className="ag-hint">{t('这个工具没法核对会话还在不在')}</div> : null;
  if (verdict.reason === 'moved') {
    return <div className="ag-notice" role="status" data-reason="moved">{t('这篇文档从 {0} 挪到了 {1}，确认还发给这个会话？', placeText(verdict.from), placeText(verdict.to))}</div>;
  }
  return <div className="ag-notice warn" role="status" data-reason={verdict.reason}>{told(verdict) ?? t('现在发不了')}</div>;
}

/** 要发的批注：一条一行可以勾，建议和原文各一行，找不到位置、分不清、原文改过的行尾标出来 */
function NoteChecks({ rows, checked, setChecked }: { rows: AnnotationRow[]; checked: ReadonlySet<string>; setChecked: (next: ReadonlySet<string>) => void }) {
  const flagged = rows.filter(row => checked.has(row.id) && flagOf(row)).length;
  const toggle = (id: string) => {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChecked(next);
  };
  if (rows.length === 0) return <div className="ag-hint">{t('没有未处理的批注')}</div>;
  return (
    <div className="ag-notes-wrap">
      <div className="ag-notes-head">
        <span>{t('要发的批注')}</span>
        <span className="ag-count">{`${checked.size}/${rows.length}`}</span>
      </div>
      {flagged > 0 && <div className="ag-notice" role="status" data-flagged={flagged}>{t('有 {0} 条的原文改过，发之前核对一下', flagged)}</div>}
      <div className="ag-notes" role="group" aria-label={t('要发的批注')}>
        {rows.map(row => {
          const on = checked.has(row.id);
          const flag = flagOf(row);
          return (
            <button key={row.id} type="button" role="checkbox" aria-checked={on} className="ag-note" data-note={row.id} onClick={() => toggle(row.id)}>
              <span className={cls('ag-check', on && 'on')}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.25 8.4 3.2 3.2 6.3-7.2" /></svg></span>
              <span className="ag-note-text">
                <span className="ag-note-line">{row.text.trim() || quoteOf(row)}</span>
                {row.text.trim() && <span className="ag-note-line ag-note-quote">{quoteOf(row)}</span>}
              </span>
              {flag && <span className="ag-flag">{flag}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- 选工具、选会话 ---------------- */

function ChooseSession({ fileId, slug, providers, current, onBound, onBack, onCopy, error, setError }: {
  fileId: string; slug: string | null; providers: AgentProvider[]; current: AgentBinding | null;
  onBound: (binding: AgentBinding, verdict: AgentVerdict) => void; onBack: (() => void) | null; onCopy: (() => void) | null;
  error: string; setError: (text: string) => void;
}) {
  const usable = providers.filter(each => each.available);
  const first = (current && usable.find(each => each.id === current.provider)) ?? usable[0] ?? null;
  const [provider, setProvider] = useState<AgentProvider | null>(first);
  const [sessions, setSessions] = useState<AgentSession[] | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  // 这篇文档所在的文件夹（不会报工作目录的工具绑定在它上面）
  const root = useStore(workspaceStore, ws => ws.folders[draftParts(slug ?? '')?.ws ?? '']?.root ?? null);

  useEffect(() => {
    if (!provider) return;
    let live = true;
    setSessions(null);
    void agentSessions(provider.id, fileId).then(answer => {
      if (!live) return;
      if (answer.ok) setSessions(answer.sessions);
      else { setSessions([]); setError(told(answer) ?? t('没有读到会话')); }
    });
    return () => { live = false; };
  }, [provider?.id]);

  const bind = async (sessionId: string) => {
    if (!provider || busy || !sessionId.trim()) return;
    setBusy(true);
    setError('');
    const answer = await bindAgent(fileId, provider.id, sessionId.trim());
    setBusy(false);
    if (answer.ok) onBound(answer.binding, answer.verdict);
    else setError(told(answer) ?? t('没有绑定上'));
  };

  // 一家能用的都没有：说每一家的原因，只给复制
  if (usable.length === 0) {
    return (
      <>
        <div className="ag-notice warn" role="status">{providers.length ? t('现在没有能直接发送的 Agent 工具：') : t('这台电脑上没有找到能接上的 Agent 工具。可以先复制批注，贴到 Agent 的会话里。')}</div>
        {providers.length > 0 && (
          <ul className="ag-why">
            {providers.map(each => <li key={each.id} data-provider={each.id}><span className="ag-tool">{each.label}</span>{t('：')}{told(each.why) ?? t('这个工具现在用不了')}</li>)}
          </ul>
        )}
        <div className="ag-actions">
          <button type="button" className="dialog-btn" onClick={close}>{t('取消')}</button>
          <button type="button" className="dialog-btn primary" data-first disabled={!onCopy} onClick={() => onCopy?.()}>{t('复制批注')}</button>
        </div>
      </>
    );
  }

  const listed = sessions ?? [];
  return (
    <>
      <ToolPick providers={providers} chosen={provider} onPick={next => { setError(''); setTyped(''); setProvider(next); }} />
      <div className="ag-sessions-head">{provider?.listsSessions ? t('选一条会话') : t('填写会话 ID')}</div>
      {provider && !provider.listsSessions && (
        <div className="ag-typed">
          <input
            className="g-input ag-id"
            aria-label={t('会话 ID')}
            placeholder={t('会话 ID')}
            spellCheck={false}
            value={typed}
            data-first
            onChange={e => setTyped(e.target.value)}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void bind(typed); } }}
          />
          <button type="button" className="dialog-btn primary" disabled={busy || !typed.trim()} onClick={() => void bind(typed)}>{t('使用')}</button>
        </div>
      )}
      {provider && !provider.listsSessions && root && <div className="ag-hint" data-tip={root}>{t('工作目录：{0}', shortPath(root))}</div>}
      {sessions === null && provider?.listsSessions && <div className="ag-wait">{t('正在读取…')}</div>}
      {sessions !== null && provider?.listsSessions && listed.length === 0 && <div className="ag-hint">{t('没有找到这个工具的会话')}</div>}
      {listed.length > 0 && (
        <>
          {!provider?.listsSessions && <div className="ag-sessions-sub">{t('从 Gallery 发过的会话')}</div>}
          <div className="ag-sessions" role="list">
            {listed.map(each => (
              <button key={each.id} type="button" role="listitem" className={cls('ag-session', current?.sessionId === each.id && current.provider === provider?.id && 'current')} data-session={each.id} disabled={busy} onClick={() => void bind(each.id)}>
                <span className="ag-session-line">
                  <span className="ag-session-title">{each.title || each.id}</span>
                  {each.active && <span className="ag-badge">{t('正在运行')}</span>}
                </span>
                <span className="ag-session-line ag-session-sub">
                  {each.cwd && <span className="ag-path" data-tip={each.cwd}>{shortPath(each.cwd)}</span>}
                  {each.updatedAt && <span className="ag-when">{whenOf(each.updatedAt)}</span>}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="ag-hint">{t('会记住这篇文档用这个会话')}</div>
      {error && <div className="ag-error" role="alert">{error}</div>}
      <div className="ag-actions">
        <button type="button" className="dialog-btn ag-copy" disabled={!onCopy} onClick={() => onCopy?.()}>{t('复制')}</button>
        {onBack ? <button type="button" className="dialog-btn" onClick={onBack}>{t('返回')}</button> : <button type="button" className="dialog-btn" onClick={close}>{t('取消')}</button>}
      </div>
    </>
  );
}

/** 一行“工具 …… [当前的 ⌄]”：点它弹出 Gallery 的菜单卡片，用不了的灰着、悬停说为什么 */
function ToolPick({ providers, chosen, onPick }: { providers: AgentProvider[]; chosen: AgentProvider | null; onPick: (provider: AgentProvider) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const owner = 'agent-tool';
  const open = usePopoverOwner(owner);
  const entries = useMemo<MenuEntry[]>(() => providers.map(each => ({
    key: each.id, label: each.label, check: each.id === chosen?.id, disabled: !each.available,
    tip: each.available ? undefined : told(each.why) ?? t('这个工具现在用不了'),
    onSelect: () => onPick(each),
  })), [providers, chosen]);
  const show = () => openMenu(ref.current!, entries, { ownerKey: owner, placement: 'bottom-end', className: 'ag-menu' });
  const pressed = (e: KeyboardEvent) => ['Enter', ' ', 'ArrowDown'].includes(e.key);
  return (
    <div className="ag-row">
      <div className="ag-label">{t('工具')}</div>
      <div
        ref={ref}
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('工具：{0}', chosen?.label ?? '')}
        className={cls('ag-select', open && 'open')}
        data-provider={chosen?.id}
        onClick={show}
        onKeyDown={e => { if (pressed(e)) { e.preventDefault(); show(); } }}
      >
        <span>{chosen?.label ?? ''}</span>
        <Icon name="selectArrows" />
      </div>
    </div>
  );
}
