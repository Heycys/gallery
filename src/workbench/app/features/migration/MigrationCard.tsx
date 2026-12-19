import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { useModalFocus } from '../../lib/modalFocus';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { closeMigration, followMigration, migrationStore, nextOf, openMigration, reasonOf, revealMigrationBackup, sourceIdOf, sourceNameOf, startMigration, statusOf } from '../../state/migration';
import { revealFolderDoc } from '../../state/folders';
import { revealFolder } from '../../workspace/commands';
import { workspaceStore } from '../../workspace/store';
import type { Migration, MigrationBlocker, MigrationDoc, MigrationNote, MigrationProblemDoc, MigrationSource, MigrationStep } from '../../workspace/types';
import { copySentence, reportSentence, sentenceOf } from './sentences';
import { language, t } from '../../../../shared/i18n/index.mjs';
import './migration.css';

/**
 * 迁移卡片（4a-2；docs/folders.md「The migration card」、docs/workbench.md「The migration card」）：
 * 居中的一张卡片，后面一层淡淡的暗色。照状态文件显示计划（逐篇：源 → 新文件、改名、迁不了的、备份的位置和空间）、进度、暂停、出错、完成。
 * 主按钮是「开始迁移」（用户 2026-12-08：卡片上也直接给个开始迁移按钮，用户点一下就能直接跑）：服务执行这份计划，卡片换成进行中；停下的是「继续迁移」
 * 「再试一次」，要重新出计划的是「重新迁移」。「复制给 Agent 的话」留着当次要的（没有开始按钮时它是主按钮：计划被挡住、要 Agent 帮忙修）。
 * Esc、点暗色、「收起」都是收起：记下这个迁移在这个状态下收起过，不再自动弹出（state/migration.ts）；进行中的收起后缩成右下角一条（.mig-chip）。
 * 打开时焦点给卡片本身，不给哪个按钮（按钮平时没有底，键盘走到时才有）。
 * 每个状态的正文几秒钟能看完（用户 2026-12-10 看了展开的迁移报告：“这个密密麻麻的大段文字是不会有人看的”）：路径只写名字、完整的放悬停提示，
 * 不写命令，长的清单和完整的迁移报告留给 Agent（gallery migrate --status）。
 * 钩子：.mig-overlay、.mig-card[data-status][data-migration]、.mig-start（data-start）、.mig-copy（data-sentence）、.mig-close、.mig-tab[data-tab]、
 * .mig-row[data-state]、.mig-step[data-step][data-state]、.mig-blocker[data-code]、.mig-kv[data-row]、.mig-chip、.mig-summary、.mig-reveal-backup
 */
export function MigrationHost() {
  const on = useStore(migrationStore, s => s.on);
  const open = useStore(migrationStore, s => s.open);
  const list = useStore(migrationStore, s => s.list);
  useEffect(() => followMigration(), []);
  if (!on) return null;
  const shown = open ? list.find(each => each.id === open) ?? null : null;
  const running = list.find(each => statusOf(each) === 'running') ?? null;
  return (
    <>
      {shown && createPortal(<CardOverlay key={shown.id} migration={shown} />, document.body)}
      {running && running.id !== shown?.id && createPortal(<ProgressChip migration={running} />, document.body)}
    </>
  );
}

/* ---------------- 说法 ---------------- */

const sizeOf = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const count = (value: number) => value.toLocaleString(language === 'en' ? 'en' : 'zh-CN');
const baseName = (file: string | null | undefined) => String(file ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
const listed = (items: string[], most = 3) => items.slice(0, most).join(t('、')) + (items.length > most ? '…' : '');
/** 时间：今天、昨天带时分，更早的写日期 */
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
/** 迁的是什么：工作区「报告」、文件夹「增长项目」、文档「竞品分析」；几处时是第一处加「等 N 处」 */
function whatOf(migration: Migration) {
  const name = sourceNameOf(migration);
  if (migration.sources.length > 1) return t('「{0}」等 {1} 处', name, migration.sources.length);
  const kind = migration.sources[0]?.kind;
  return kind === 'workspace' ? t('工作区「{0}」', name) : kind === 'document' ? t('文档「{0}」', name) : t('文件夹「{0}」', name);
}
/** 磁盘还剩多少：Windows 上说是哪个盘 */
function freeOf(root: string | null, free: number) {
  const drive = /^([a-z]):/i.exec(root ?? '')?.[1];
  return drive ? t('{0} 盘还剩 {1}', drive.toUpperCase(), sizeOf(free)) : t('那块盘还剩 {0}', sizeOf(free));
}

const PROBLEM_SAID = (key: string): string | undefined => ({
  unreadable: t('读不出来'), head: t('没有 <head>'), structure: t('不是 Gallery 文档的结构'), verify: t('转换以后和原文对不上'), source: t('所在的文件夹迁不了'), linked: t('经过联接或符号链接，留在原处'),
} as Record<string, string>)[key];
/** 一篇文档要说的一条（计划里「处理」那一列） */
function noteText(note: MigrationNote): string {
  switch (note.code) {
    case 'problem': return t('{0}，留在原处', PROBLEM_SAID(note.problem ?? '') ?? t('迁不了'));
    case 'renamed': {
      const why = note.why ?? [];
      if (note.caseOf) return t('和 {0} 只差大小写，改名', note.caseOf);
      if (why.includes('folder')) return t('名称不能当子页面的文件夹，改名');
      if (why.includes('taken')) return t('同名，改名');
      if (why.includes('illegal')) return t('名称里有「{0}」，改名', note.chars || ':');
      if (why.includes('reserved')) return t('名称是系统保留的，改名');
      if (why.includes('dots')) return t('名称首尾有点或空格，改名');
      if (why.includes('long')) return t('名称太长，截短');
      if (why.includes('empty')) return t('没有标题，用了文件夹的名字');
      return t('改名');
    }
    case 'assets': return t('{0} 个附件重名，改名', note.renamed?.length ?? 0);
    case 'left': return t('{0} 个文件留在原处', note.files?.length ?? 0);
    case 'review': return t('待审阅的修改只归档，不沿用');
    case 'long': return t('新路径超过 250 个字符');
    case 'unresolved': return t('{0} 处旧地址没改', note.count ?? 0);
    case 'meta': return t('doc.json 读不出来，用页面里的标题');
    case 'both': return t('report.html 留在原处');
    default: return t('要留意');
  }
}
/** 光标停在「处理」上时的提示：附件改了哪些名字、哪些文件留在原处、别的几条 */
function noteTip(doc: MigrationDoc) {
  const lines: string[] = [];
  for (const note of doc.notes) {
    if (note.code === 'assets') lines.push(...(note.renamed ?? []).map(each => `${each.from} → ${each.to}`));
    else if (note.code === 'left') lines.push(...(note.files ?? []).map(file => t('{0} 留在原处', file)));
    else lines.push(noteText(note));
  }
  return lines.length > 1 || doc.notes.some(note => note.code === 'assets' || note.code === 'left') ? lines.slice(0, 12).join('\n') : undefined;
}

/**
 * 挡着计划执行的一件（状态文件的 blockers，按 code 说，不用命令行的中文；4a-1 评审）：工作区里有迁不了的文档（整个工作区先不迁）、
 * 里面或外面有已经添加的本地文件夹、备份的位置、另一个迁移正在提交；服务没执行一份计划时的原因（refused）也这样说。
 * 一两句话，不写路径和命令（为什么、怎么办的细节在复制给 Agent 的话指的 gallery migrate --status 里）
 */
function blockerText(blocker: Pick<MigrationBlocker, 'code' | 'id' | 'root' | 'documents' | 'folders'>, migration: Migration): string {
  const name = baseName(blocker.root) || sourceNameOf(migration);
  switch (blocker.code) {
    case 'problems': return t('「{0}」里有 {1} 篇文档迁不了，整个先不迁。修好它们或移出去，再重新出计划。', name, blocker.documents.length || migration.counts.notMigrated);
    case 'holds-folder': return t('「{0}」里面有已经添加的文件夹 {1}，先在侧栏里移除它，再重新出计划。', name, listed(blocker.folders.map(baseName)));
    case 'in-folder': return t('出计划以后，「{0}」被添加成了本地文件夹，要重新出计划。', name);
    case 'backup-place': return t('备份的位置在要迁的文件夹或已添加的文件夹里面，换一个位置再重新出计划。');
    case 'in-commit': return t('要等另一个迁移做完才能执行。');
    case 'busy': return t('这处内容正在迁移。');
    default: return t('这份计划现在不能执行，可以让 Agent 看看原因。');
  }
}

/* ---------------- 共用的几块 ---------------- */

const Spinner = ({ size = 18 }: { size?: number }) => (
  <svg className="mig-spin" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true"><circle cx="10" cy="10" r="7" opacity=".22" /><path d="M10 3a7 7 0 0 1 7 7" /></svg>
);

function Head({ badge, tone, title, sub, close = 'collapse' }: { badge: ReactNode; tone?: 'ok' | 'warn' | 'err' | 'run'; title: string; sub: string; close?: 'collapse' | 'close' }) {
  return (
    <div className="mig-head">
      <div className={cls('mig-badge', tone)}>{badge}</div>
      <div className="mig-head-text">
        <div className="mig-title">{title}</div>
        <div className="mig-sub">{sub}</div>
      </div>
      <button type="button" className="mig-icon-btn mig-close" data-tip={close === 'close' ? t('关闭') : t('收起')} aria-label={close === 'close' ? t('关闭') : t('收起')} onClick={closeMigration}><Icon name={close === 'close' ? 'close' : 'migCollapse'} /></button>
    </div>
  );
}

/** 「复制给 Agent 的话」：光标停在上面时提示会复制哪一句；primary 是没有开始按钮时（它是主按钮），平时是次要的（没有底）；label：一张卡片上有两个时，给其中一个另起个名字（备份块的「复制清理的话」） */
export function CopyButton({ sentence, small = false, primary = false, label = t('复制给 Agent 的话') }: { sentence: string; small?: boolean; primary?: boolean; label?: string }) {
  return (
    <button type="button" className={cls('dialog-btn mig-copy', primary && 'primary', small && 'small')} data-primary={primary || undefined} data-tip={t('会复制这句话：')} data-sub={sentence} data-sentence={sentence} onClick={() => copySentence(sentence)}>
      <Icon name="copy" />{label}
    </button>
  );
}

/**
 * 「开始迁移」（和「继续迁移」「再试一次」「重新迁移」）：交给服务执行（state/migration.ts startMigration）；交出去还没回答时转圈，别的开始按钮先不能点。
 * target：发现的那一处（source）或一份计划、停下的迁移（id）
 */
export function StartButton({ target, label = t('开始迁移'), tip, small = false }: { target: { source: string } | { id: string }; label?: string; tip?: string; small?: boolean }) {
  const starting = useStore(migrationStore, s => s.starting);
  const key = 'source' in target ? `source:${target.source}` : target.id;
  return (
    <button type="button" className={cls('dialog-btn primary mig-start', small && 'small')} data-primary data-start={key} data-tip={tip} disabled={Boolean(starting)} aria-busy={starting === key || undefined} onClick={() => void startMigration(target)}>
      {starting === key ? <><Spinner size={small ? 14 : 15} />{t('正在开始…')}</> : label}
    </button>
  );
}

function Foot({ note, children }: { note?: string; children: ReactNode }) {
  return (
    <div className="mig-foot">
      <span className="mig-foot-note">{note && <><Icon name="migInfo" />{note}</>}</span>
      {children}
    </div>
  );
}

const Collapse = ({ label = t('收起') }: { label?: string }) => <button type="button" className="dialog-btn mig-collapse" onClick={closeMigration}>{label}</button>;

/** 计划卡片上的一行：左边小灰字，右边一行值（放不下时悬停看全文；tip 是另给的提示）和一行说明 */
function Kv({ label, icon, value, tag, small, tip, row }: { label: string; icon: IconName; value: string; tag?: string; small?: string; tip?: string; row?: string }) {
  return (
    <div className="mig-kv" data-row={row}>
      <span className="mig-k">{label}</span>
      <span className="mig-v">
        <span className="mig-vl"><Icon name={icon} /><span className="mig-vl-text" data-tip-cut={tip ? undefined : ''} data-tip={tip}>{value}</span>{tag && <span className="mig-tag">{tag}</span>}</span>
        {small && <small>{small}</small>}
      </span>
    </div>
  );
}

/**
 * 挡着的一件（计划卡片里、暂停的卡片里）：说法；docs 时下面列出迁不了的几篇（标题和原因，光标停在上面时是完整路径；最多三篇）。
 * 计划卡片上不列：下面「迁不了」那一栏就是它们
 */
function Blocker({ blocker, migration, docs = true }: { blocker: Pick<MigrationBlocker, 'code' | 'id' | 'root' | 'documents' | 'folders'>; migration: Migration; docs?: boolean }) {
  return (
    <div className={cls('mig-calm mig-blocker', blocker.code === 'in-commit' || blocker.code === 'busy' ? 'warn' : 'err')} data-code={blocker.code}>
      <Icon name={blocker.code === 'in-commit' || blocker.code === 'busy' ? 'warn' : 'close'} />
      <span>
        {blockerText(blocker, migration)}
        {docs && blocker.documents.length > 0 && <ProblemDocs docs={blocker.documents} />}
      </span>
    </div>
  );
}
function ProblemDocs({ docs }: { docs: MigrationProblemDoc[] }) {
  return (
    <span className="mig-problem-docs">
      {docs.slice(0, 3).map(doc => <span key={doc.html} className="mig-problem-doc" data-tip={doc.html} data-tip-delay={600}><b>{doc.title || baseName(doc.html)}</b>{t('：{0}', PROBLEM_SAID(doc.problem ?? '') ?? t('迁不了'))}</span>)}
      {docs.length > 3 && <span className="mig-problem-doc">{t('还有 {0} 篇', docs.length - 3)}</span>}
    </span>
  );
}

/* ---------------- 卡片 ---------------- */

function CardOverlay({ migration }: { migration: Migration }) {
  const overlay = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  // 焦点给卡片本身：打开时没有哪个按钮带着键盘焦点的底（4a-2 的修改：「收起」一打开就是灰的）
  useModalFocus(ref, () => ref.current);
  useDimFadesOut(overlay);
  useEffect(() => pushLayer(closeMigration), []);
  const status = statusOf(migration);
  const body = status === 'planned' ? <PlanCard migration={migration} />
    : status === 'running' ? <ProgressCard migration={migration} />
    : status === 'paused' ? <PausedCard migration={migration} />
    : status === 'failed' ? <FailedCard migration={migration} />
    : <DoneCard migration={migration} />;
  return (
    <div ref={overlay} className="mig-overlay" onPointerDown={e => { if (e.target === e.currentTarget) closeMigration(); }}>
      <div ref={ref} tabIndex={-1} className={cls('mig-card', status === 'planned' && 'wide')} role="dialog" aria-modal="true" aria-label={t('迁移')} data-status={status} data-migration={migration.id}>
        {body}
      </div>
    </div>
  );
}

/** 不带过来的一样在计划卡片上怎么叫：只说是哪一类（首页叫「首页」），名单和怎么装在 gallery migrate --status 里 */
const KIND_SAID = (each: { what: string; name: string }): string => (each.what === 'page' && each.name === 'home' ? t('首页') : ({
  component: t('自定义块'), page: t('自定义页'), extension: t('扩展'), preference: t('写作偏好'), preferences: t('写作偏好'), keys: t('联网块的密钥'),
} as Record<string, string>)[each.what] ?? each.what);
/** 一处来源不带过来的那一行：「自定义块、首页等 3 样，留在备份里」（最多说两类） */
function notTakenLine(items: NonNullable<MigrationSource['notTaken']>) {
  const kinds = [...new Set(items.map(KIND_SAID))];
  const said = kinds.slice(0, 2).join(t('、'));
  return kinds.length === items.length && kinds.length <= 2 ? t('{0}，留在备份里', said) : t('{0}等 {1} 样，留在备份里', said, items.length);
}

/**
 * 计划（Agent 用 gallery migrate 出的，或点「开始迁移」时被挡住的）：数量，新文件原地转换，备份的位置和「备份 + 暂存」一共要多少空间，页面层级，
 * 不带过来的（别的工作区的全局东西：一行），挡着的原因，下面逐篇：源 → 新文件，要留意的排在最前。没被挡住时主按钮「开始迁移」；
 * 要留意的（改名、同名、附件改名）不挡，迁完照实说在迁移报告那一行的数里（详细的在 gallery migrate --status）
 */
function PlanCard({ migration }: { migration: Migration }) {
  const [tab, setTab] = useState<'all' | 'warn' | 'err'>('all');
  const refused = useStore(migrationStore, s => (s.refused?.id === migration.id ? s.refused : null));
  const { counts, docs, backup } = migration;
  const warns = docs.filter(doc => doc.state === 'warn').length + migration.more;
  const errs = counts.notMigrated;
  const shown = tab === 'all' ? docs : docs.filter(doc => doc.state === tab);
  const numbers: [number, string][] = [[counts.documents, t('文档')], [counts.assets, t('附件')], [counts.history, t('历史版本')], [counts.annotations, t('篇有批注')], [counts.pages, t('自定义页')], [counts.links, t('处链接改写')]];
  const blockers = migration.blockers.length ? migration.blockers : migration.blocked ? [migration.blocked] : [];
  const stopped = blockers.length > 0 || Boolean(refused);
  const several = migration.sources.length > 1;
  const sub = migration.by === 'workbench' ? t('Gallery 出的计划 · {0}', whenOf(migration.created)) : t('用 gallery migrate 生成 · {0}', whenOf(migration.created));
  return (
    <>
      <Head badge={<Icon name="migrate" />} title={t('迁移计划：{0}', whatOf(migration))} sub={sub} />
      <div className="mig-counts">
        {numbers.filter(([value], index) => index === 0 || value > 0).map(([value, label]) => <span key={label}><b>{count(value)}</b>{label}</span>)}
      </div>
      <div>
        {migration.sources.map((source, index) => (
          <Kv key={`new:${source.root || index}`} label={index === 0 ? t('新文件') : ''} icon="folderClosed" value={source.root} tag={t('原地转换')} small={t('每篇一个 .html，附件在旁边的 assets/；旧的文档文件夹提交时移进备份')} />
        ))}
        {backup?.root && (
          <Kv label={t('备份')} icon="migArchive" value={backup.root}
            small={[t('备份 {0} + 暂存 {1}，共 {2}', sizeOf(backup.bytes), sizeOf(backup.staging), sizeOf(backup.bytes + backup.staging)), backup.free !== null ? freeOf(backup.root, backup.free) : ''].filter(Boolean).join(' · ')} />
        )}
        {migration.sources.map((source, index) => {
          const prefix = several ? t('「{0}」：', source.name) : '';
          const label = source.kind === 'workspace' ? t('页面层级') : t('侧栏');
          // 旧侧栏的嵌套照原样放（用户 2026-12-17：用户之前是怎么放置的那么迁移或就还是一模一样的）：子页面放进父页面旁边同名的文件夹
          const value = source.subpages ? t('有嵌套，子页面放进和父页面同名的文件夹')
            : source.kind === 'workspace' && source.register === 'add' ? t('没有嵌套，迁完后是侧栏里的一栏文件夹')
            : source.register === 'within' ? t('在已添加的文件夹「{0}」里，迁完就在那一栏', baseName(source.folder?.root))
            : source.register === 'add' ? t('迁完后是侧栏里的一栏文件夹')
            : t('这个文件夹没有添加到 Gallery，迁完后添加它就能打开');
          const where = source.default ? t('文件夹照常是「我的文档」那一栏')
            : source.register === 'within' ? t('在已添加的文件夹「{0}」里，迁完就在那一栏', baseName(source.folder?.root))
            : t('迁完后是侧栏里的一栏文件夹');
          const small = source.subpages ? `${t('{0} 篇子页面', source.subpages)} · ${where}` : undefined;
          return <Kv key={`side:${source.root || index}`} label={index === 0 ? label : ''} icon="stack" value={prefix + value} small={small} />;
        })}
        {migration.sources.filter(source => source.notTaken?.length).map((source, index) => (
          <Kv key={`left:${source.root || index}`} row="not-taken" label={index === 0 ? t('不带过来') : ''} icon="migArchive" value={(several ? t('「{0}」：', source.name) : '') + notTakenLine(source.notTaken!)}
            tip={t('这个文件夹不是默认工作区：它的自定义块、自定义页这些会改变 Gallery 在所有文件夹里的行为，不带过来。信得过它，迁完可以让 Agent 帮你装。')} />
        ))}
      </div>
      {blockers.map((blocker, index) => <Blocker key={`${blocker.code}:${index}`} blocker={blocker} migration={migration} docs={false} />)}
      {refused && !blockers.some(each => each.code === refused.reason) && <Blocker blocker={{ code: refused.reason, id: refused.other, root: null, documents: [], folders: [] }} migration={migration} />}
      <div className="mig-tabs" role="tablist">
        {([['all', t('全部'), counts.documents], ['warn', t('要留意'), warns], ['err', t('迁不了'), errs]] as const).map(([id, label, n]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={cls('mig-tab', tab === id && 'on')} data-tab={id} onClick={() => setTab(id)}>{label}<small>{count(n)}</small></button>
        ))}
      </div>
      <div className="mig-rows">
        <div className="mig-row head"><span>{t('文档')}</span><span>{t('新文件')}</span><span>{t('处理')}</span></div>
        {shown.map(doc => <DocRow key={doc.key} doc={doc} />)}
        {tab === 'all' && migration.plain > 0 && <div className="mig-row more"><span>{t('还有 {0} 篇，都正常', count(migration.plain))}</span><span /><span /></div>}
        {tab !== 'err' && migration.more > 0 && <div className="mig-row more"><span>{t('还有 {0} 篇要留意', count(migration.more))}</span><span /><span /></div>}
        {!shown.length && !(tab === 'all' && migration.plain) && <div className="mig-row more"><span>{tab === 'err' ? t('没有迁不了的') : t('没有要留意的')}</span><span /><span /></div>}
      </div>
      {stopped
        ? <Foot note={t('处理好以后重新出计划，也可以让 Agent 帮忙')}><Collapse /><CopyButton primary sentence={sentenceOf(migration)} /></Foot>
        : <Foot note={t('开始以后关掉窗口也不影响迁移')}><Collapse /><CopyButton sentence={sentenceOf(migration)} /><StartButton target={{ id: migration.id }} /></Foot>}
    </>
  );
}

/** 一篇：源（图标和标题）→ 新文件的名字，处理（正常、要留意的那一条、迁不了） */
function DocRow({ doc }: { doc: MigrationDoc }) {
  const emoji = doc.icon && !/^[/.]|[/\\]/.test(doc.icon) && [...doc.icon].length <= 4 ? doc.icon : null;
  const first = doc.notes[0];
  return (
    <div className="mig-row" data-state={doc.state} data-key={doc.key}>
      <span className="mig-src" data-tip={doc.from ?? undefined} data-tip-delay={doc.from ? 800 : undefined}>{emoji ? <span className="mig-emoji">{emoji}</span> : <span className="mig-page"><Icon name="page" /></span>}<span className="mig-cut">{doc.title}</span></span>
      <span className="mig-dst" data-tip={doc.to ?? undefined} data-tip-delay={doc.to ? 800 : undefined}>{doc.to ? <><Icon name="migArrow" /><span className="mig-cut">{doc.subpage ? doc.to : baseName(doc.to)}</span></> : '—'}</span>
      <span className={cls('mig-state', doc.state)} data-tip={noteTip(doc)}>
        {doc.state === 'ok' ? t('正常') : <><Icon name={doc.state === 'err' ? 'close' : 'warn'} /><span className="mig-cut">{first ? noteText(first) : ''}</span></>}
      </span>
    </div>
  );
}

// 卡片上的七步：清点、生成计划在出计划时就做完了；后面五步是状态文件的 step
const ORDER: (MigrationStep | 'found')[] = ['found', 'plan', 'backup', 'stage', 'verify', 'commit', 'keep'];
const stepLabel = (step: MigrationStep | 'found') => (step === 'found' ? t('清点') : STEP_SAID(step) ?? step);
const STEP_SAID = (key: string): string | undefined => ({ plan: t('生成计划'), backup: t('备份并校验'), stage: t('生成新文件'), verify: t('验证'), commit: t('提交'), keep: t('保留备份和报告')
} as Record<string, string>)[key];

/**
 * 进行中：步骤和进度；关掉窗口不影响迁移；只有「收起」，没有「停止」。迁的是工作区时照实说：迁完之前它的文档打不开（Gallery 不打开旧版的文档）
 */
function ProgressCard({ migration }: { migration: Migration }) {
  const name = sourceNameOf(migration);
  const at = Math.max(2, ORDER.indexOf(migration.step));
  const { progress, counts, backup } = migration;
  const moving = progress && progress.step === migration.step && progress.count > 0 ? progress : null;
  const small = (step: MigrationStep | 'found', state: 'done' | 'cur' | 'todo') => {
    if (step === 'found') return t('{0} 篇文档、{1} 个附件', count(counts.documents), count(counts.assets));
    if (step === 'plan') return migration.owner?.started ? t('{0} 开始执行', whenOf(migration.owner.started)) : '';
    if (step === 'backup' && state === 'done' && backup) return t('{0}，校验通过', sizeOf(backup.bytes));
    if (state === 'cur' && moving?.doc) return step === 'stage' ? t('正在生成：{0}', moving.doc) : moving.doc;
    return '';
  };
  // 还没写到 running 的（这个标签页刚让服务执行：statusOf）：执行者还没记下，按计划是谁出的说
  const step = STEP_SAID(migration.step) ?? migration.step;
  const workspace = migration.sources.some(source => source.kind === 'workspace');
  return (
    <>
      <Head badge={<Spinner size={20} />} tone="run" title={t('正在迁移「{0}」', name)} sub={(migration.owner ? migration.owner.by === 'workbench' : migration.by === 'workbench') ? t('正在迁移 · {0}', step) : t('gallery migrate 正在执行 · {0}', step)} />
      <div className="mig-steps">
        {ORDER.map((each, index) => {
          const state = index < at ? 'done' : index === at ? 'cur' : 'todo';
          const sub = small(each, state);
          return (
            <div key={each} className={cls('mig-step', state)} data-step={each} data-state={state}>
              <span className={cls('mig-dot', state)}>{state === 'done' ? <Icon name="check" /> : state === 'cur' ? <Spinner /> : null}</span>
              <div className="mig-st">
                {stepLabel(each)}
                {state === 'cur' && moving && <div className="mig-bar"><i style={{ width: `${Math.min(100, Math.round((moving.done / moving.count) * 100))}%` }} /></div>}
                {sub && <small>{sub}</small>}
              </div>
              <span className="mig-sr">{state === 'cur' && moving ? `${count(moving.done)} / ${count(moving.count)}` : ''}</span>
            </div>
          );
        })}
      </div>
      <div className="mig-calm"><Icon name="migInfo" /><span>{workspace
        ? t('关掉窗口不影响迁移。「{0}」迁完前打不开，别的文档照常编辑。', name)
        : t('关掉窗口不影响迁移。别的文档照常编辑。')}</span></div>
      <Foot><Collapse /></Foot>
    </>
  );
}

// 暂停的原因（按状态文件里的 code 说，不用命令行的中文；4a-1 评审）
const PAUSED_TITLE = (key: string): string | undefined => ({
  changed: t('迁移暂停了：有文件在外面被改过'), taken: t('迁移暂停了：新文件的名字被占了'), space: t('迁移暂停了：磁盘空间不够'), busy: t('迁移暂停了：有文件被别的程序占着'),
  permission: t('迁移暂停了：没有写入的权限'), locked: t('迁移暂停了：有文档正被另一个 Gallery 写着'), verify: t('迁移暂停了：转换以后和原文对不上'), backup: t('迁移暂停了：备份读回来对不上'),
  server: t('迁移暂停了：要通过正在运行的 Gallery 执行'), interrupted: t('迁移中断了：执行它的程序在中途结束了'), 'new-file': t('迁移暂停了：放好的新文件不见了或被改了'),
  problems: t('迁移没有开始：有文档迁不了'), 'holds-folder': t('迁移没有开始：和已经添加的文件夹重叠'), 'in-folder': t('迁移没有开始：文件夹在计划之后被添加了'),
  'backup-place': t('迁移没有开始：备份的位置不行'), 'in-commit': t('迁移没有开始：要等另一个迁移做完'),
} as Record<string, string>)[key];
const REASON_SAID = (key: string): string | undefined => ({
  changed: t('这些文件在出计划以后又被改过'), taken: t('新文件要用的名字已经有文件了'), space: t('磁盘剩下的空间不够备份和暂存'), busy: t('别的程序正占着这些文件'),
  permission: t('Gallery 没有写这些位置的权限'), locked: t('另一个 Gallery 进程正在写这些文档'), verify: t('转换出来的新文件和原文的结构对不上'), backup: t('备份里的副本读回来和原文件不一样'),
  server: t('Gallery 正在运行，迁移要交给它执行'), interrupted: t('执行迁移的程序在中途结束了（关机、结束了进程）'), 'new-file': t('提交时放好的新文件不见了或被改过，旧文件都还在，接着做会把它放回去'),
} as Record<string, string>)[key];
const BLOCKER_CODES = new Set(['problems', 'holds-folder', 'in-folder', 'backup-place', 'in-commit']);

/** 放心的几件事：停在哪一步，旧文件、新文件、备份各是什么样（和 gallery migrate 说的一样：已经做的不会重做，用户的文件没有丢） */
function reassurance(migration: Migration, changed: boolean): string[] {
  const step = migration.step;
  if (step === 'commit' || step === 'keep') return [t('已经做的不会重做，接着做就行'), t('备份完整，已校验'), t('原来的文件都在备份里')];
  const lines = [changed ? t('旧文件没有动过，这次修改也在') : t('旧文件没有动过')];
  if (step === 'stage' || step === 'verify') lines.push(t('新文件还在暂存区，没有生效'), t('备份完整，已校验'));
  else lines.push(t('已经做的不会重做'));
  return lines;
}

/**
 * 停下的迁移的按钮：接着做（引擎说 resume，不是要等另一个迁移的）是「继续迁移」（出错的是「再试一次」）；要重新出计划、只有一处来源、
 * 发现结果里还有它（还没提交，旧版内容都在原处）的是「重新迁移」（服务重新出计划，没被挡住就接着执行）；别的只有复制给 Agent 的话
 */
function StoppedActions({ migration, retry = false }: { migration: Migration; retry?: boolean }) {
  const found = useStore(migrationStore, s => s.found);
  const next = nextOf(migration);
  const sentence = sentenceOf(migration);
  if (next.action === 'resume' && (!next.id || next.id === migration.id)) return <><Collapse /><CopyButton sentence={sentence} /><StartButton target={{ id: migration.id }} label={retry ? t('再试一次') : t('继续迁移')} /></>;
  const source = next.action === 'replan' && migration.sources.length === 1 ? sourceIdOf(migration.sources[0].root, found) : null;
  if (source) return <><Collapse /><CopyButton sentence={sentence} /><StartButton target={{ source }} label={t('重新迁移')} tip={t('重新出计划，没有挡住的就接着迁移')} /></>;
  return <><Collapse /><CopyButton primary sentence={sentence} /></>;
}

/** 暂停：先说放心的几件事，再说是哪些文件；没开始就被挡住的照计划卡片那样说原因 */
function PausedCard({ migration }: { migration: Migration }) {
  const reason = reasonOf(migration);
  const code = reason?.code ?? '';
  const next = nextOf(migration);
  const step = STEP_SAID(migration.step) ?? migration.step;
  const files = reason?.files ?? [];
  const blocked = BLOCKER_CODES.has(code);
  const note = next.action === 'replan' ? t('会先重新出计划')
    : next.action === 'resume' && next.id && next.id !== migration.id ? t('先把那一个迁移做完')
    : t('处理好以后接着做');
  return (
    <>
      <Head badge={<Icon name="migPause" />} tone="warn" title={PAUSED_TITLE(code) ?? t('迁移暂停了')}
        sub={next.action === 'replan' ? t('{0} · 停在「{1}」，需要重新验证计划', whatOf(migration), step) : t('{0} · 停在「{1}」这一步', whatOf(migration), step)} />
      <div className="mig-okl">{reassurance(migration, code === 'changed').map(line => <div key={line}><Icon name="check" />{line}</div>)}</div>
      {blocked && reason
        ? <Blocker blocker={{ code, id: reason.id, root: migration.sources[0]?.root ?? null, documents: reason.documents, folders: reason.folders }} migration={migration} />
        : REASON_SAID(code) && <div className="mig-reason">{REASON_SAID(code)}</div>}
      <Files files={files} />
      <Foot note={note}><StoppedActions migration={migration} /></Foot>
    </>
  );
}

/** 原因里点到的文件：名字，下面一行它在哪个文件夹（完整路径是悬停提示）；最多三个，再多说还有几个 */
function Files({ files }: { files: string[] }) {
  if (!files.length) return null;
  return (
    <div className="mig-files">
      {files.slice(0, 3).map(file => (
        <div key={file} className="mig-box" data-tip={file} data-tip-delay={600}><Icon name="page" /><div className="mig-box-text"><div className="mig-box-t">{baseName(file)}</div><div className="mig-box-s">{t('在「{0}」里', baseName(file.replace(/[\\/]+[^\\/]*$/, '')))}</div></div></div>
      ))}
      {files.length > 3 && <div className="mig-more-files">{t('还有 {0} 个文件', files.length - 3)}</div>}
    </div>
  );
}

/** 出错：停在哪一步、为什么（按 code）、用户的文件没有丢；「再试一次」接着做，查原因也可以交给 Agent */
function FailedCard({ migration }: { migration: Migration }) {
  const code = migration.reason?.code ?? '';
  return (
    <>
      <Head badge={<Icon name="close" />} tone="err" title={t('迁移出错了')} sub={t('{0} · 停在「{1}」这一步', whatOf(migration), STEP_SAID(migration.step) ?? migration.step)} />
      <div className="mig-okl">
        <div><Icon name="check" />{t('已经做的不会重做，用户的文件没有丢')}</div>
        {migration.backup?.root && <div data-tip={migration.backup.root} data-tip-delay={600}><Icon name="check" />{t('原来的文件都在备份里')}</div>}
      </div>
      <div className="mig-reason">{REASON_SAID(code) ?? t('出了一个 Gallery 没有预料到的错误')}</div>
      <Files files={migration.reason?.files ?? []} />
      <Foot note={t('也可以让 Agent 查原因')}><StoppedActions migration={migration} retry /></Foot>
    </>
  );
}

/**
 * 完成（设计稿的完成卡片）：文件夹（名字，完整路径是悬停提示；旧侧栏的嵌套放成了几篇子页面）、「迁移报告」一行（只放几个数；右边是复制给 Agent 的话：让 Agent 用
 * gallery migrate --status 看完整的报告，告诉用户要留意什么，有没带过来的问要不要装）、备份（默认位置的标题写大小，用户自己指定的写文件夹名；「显示」；
 * 「复制清理的话」：清理也是交给 Agent 的一句话）。
 * 展开的报告不放在卡片里（用户 2026-12-10：“这个密密麻麻的大段文字是不会有人看的”）。数里不算 Gallery 自带的块包和内部记录（src/migrations/card.mjs quietOnCard）
 */
function DoneCard({ migration }: { migration: Migration }) {
  const folders = useStore(workspaceStore, s => s.folders);
  const result = migration.result;
  const documents = result?.documents ?? migration.counts.migrating;
  const left = migration.counts.notMigrated;
  const total = documents + left;
  // 主按钮「在侧栏里显示」：迁成的那一栏打开（旧版的嵌套是它里面的子页面，不再是合集）
  const shown = result?.folders.find(each => each.id) ?? null;
  const parts = [
    result?.renamed ? t('改名 {0} 篇', result.renamed) : '',
    result?.assetsRenamed ? t('附件改名 {0} 个', result.assetsRenamed) : '',
    result?.left ? t('留在原处的文件 {0} 个', result.left) : '',
    result?.history?.dropped ? t('没跟着迁的历史版本 {0} 个', result.history.dropped) : '',
    result?.notTaken ? t('有 {0} 样没带过来', result.notTaken) : '',
    left ? t('没迁 {0} 篇', left) : '',
  ].filter(Boolean);
  const backupRoot = result?.backup ?? migration.backup?.root ?? null;
  const cleared = Boolean(migration.backup?.cleared);
  const only = result?.backupOnlyShown ?? 0;
  // 备份放在默认位置时，标题写大小（机器编号的文件夹名用户看不懂）；用户用 --backup 指定了位置，才写那个文件夹的名字，大小留在下面一行
  const chosen = Boolean(migration.backup?.chosen);
  const bytes = migration.backup?.bytes ?? 0;
  const backupTitle = cleared ? t('备份已清理') : chosen ? t('备份在 {0}', baseName(backupRoot ?? '')) : bytes ? t('已备份 {0}', sizeOf(bytes)) : t('已备份');
  return (
    <>
      <Head badge={<Icon name="check" />} tone="ok" close="close" title={t('迁移完成')}
        sub={left ? t('{0} 篇里 {1} 篇已迁移，{2} 篇没迁，原样留在原处', count(total), count(documents), count(left)) : t('{0} 篇文档都已迁移', count(documents))} />
      <div className="mig-res-list">
        {result?.folders.filter(each => each.root).map(each => {
          const hidden = Boolean(each.id && folders[each.id]?.collection);
          const base = !each.id ? t('一篇一个 .html，附件在 assets/') : hidden ? t('一篇一个 .html，附件在 assets/ · 已登记，不在侧栏重复显示') : t('一篇一个 .html，附件在 assets/ · 已登记成本地文件夹');
          const small = each.subpages && each.id ? `${base} · ${t('{0} 篇子页面', each.subpages)}` : base;
          return (
            <div key={each.root} className="mig-res" data-hidden={hidden || undefined}><Icon name="folderClosed" /><span><span className="mig-cut mig-folder-name" data-tip={each.root ?? undefined} data-tip-delay={600}>{baseName(each.root)}</span><small>{small}</small></span>
              {each.id && <button type="button" className="dialog-btn small" data-tip={t('在文件夹中显示')} onClick={() => void revealFolder({ folder: each.id! })}>{t('显示@reveal')}</button>}</div>
          );
        })}
        <div className="mig-res mig-summary"><Icon name="migReport" /><span>{t('迁移报告')}<small>{parts.length ? parts.join(' · ') : t('没有要留意的')}</small></span>
          <CopyButton small sentence={reportSentence(migration)} /></div>
      </div>
      {backupRoot && (
        <div className="mig-box backup">
          <Icon name="migArchive" />
          <div className="mig-box-text">
            <div className="mig-box-t" data-tip={cleared ? undefined : backupRoot} data-tip-delay={600}>{backupTitle}</div>
            <div className="mig-box-s">{cleared ? t('迁移前的文件已经删掉了')
              : [chosen && bytes ? t('{0}。', sizeOf(bytes)) : '', t('用一段时间确认没问题，再让 Agent 清理。'), only ? t('有 {0} 项只在备份里，清理后就没有了。', only) : ''].filter(Boolean).join(language === 'en' ? ' ' : '')}</div>
          </div>
          {!cleared && (
            <span className="mig-box-a">
              <button type="button" className="dialog-btn small mig-reveal-backup" data-tip={t('在文件夹中显示')} onClick={() => void revealMigrationBackup(migration.id)}>{t('显示@reveal')}</button>
              <CopyButton small label={t('复制清理的话')} sentence={sentenceOf(migration)} />
            </span>
          )}
        </div>
      )}
      <Foot>
        <Collapse label={t('完成')} />
        {shown?.id && <button type="button" className="dialog-btn primary mig-open-main" onClick={() => { revealFolderDoc(shown.id!, ''); closeMigration(); }}>{t('在侧栏里显示')}</button>}
      </Foot>
    </>
  );
}

/** 收起以后的进行中：右下角一条小进度，点一下展开；用户照常编辑别的文档 */
function ProgressChip({ migration }: { migration: Migration }) {
  const { progress } = migration;
  const moving = progress && progress.step === migration.step && progress.count > 0 ? progress : null;
  return (
    <button type="button" className="mig-chip" data-migration={migration.id} data-tip={t('展开')} onClick={() => openMigration(migration.id)}>
      <span className="mig-chip-spin"><Spinner size={15} /></span>
      <span className="mig-cut">{t('迁移「{0}」', sourceNameOf(migration))}</span>
      {moving ? <><span className="mig-chip-bar"><i style={{ width: `${Math.min(100, Math.round((moving.done / moving.count) * 100))}%` }} /></span><span className="mig-chip-num">{count(moving.done)} / {count(moving.count)}</span></>
        : <span className="mig-chip-num">{STEP_SAID(migration.step) ?? migration.step}</span>}
      <span className="mig-chip-expand"><Icon name="migExpand" /></span>
    </button>
  );
}
