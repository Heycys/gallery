import { useCallback, useEffect, useRef, useState, type ComponentType, type MouseEvent } from 'react';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import type { PaneId } from '../../state/split';
import { closeTab, fileParts } from '../../state/navigation';
import { docTabs, tabsStore } from '../../state/tabs';
import * as api from '../../workspace/api';
import { folderPathOf, revealFolderPath } from '../../workspace/commands';
import { sizeSaid } from '../../../../shared/media.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import { FileInfo } from '../report/FileInfo';
import { splitName } from '../sidebar/SidebarFolder';
import { openWithSystem } from './actions';
import { dropFileHead, fileBarStore, fileMenuEntries, noteFileHead, type ViewerFacts } from './FileBar';
import { FileFacts } from './FileFacts';
import { previewOfName, type PreviewRow } from './kinds';
import { ImageView } from './ImageView';
import { MediaView } from './MediaView';
import { PdfView } from './PdfView';
import { FilePlaceholder } from './Placeholders';
import { useFileFacts } from './useFileFacts';
import './preview.css';

/**
 * 文件视图（媒体查看 P3，docs/workbench.md「File views」）：工作台里看一个文件的那块区域，一栏一份（features/report/ReportView.tsx PaneView）。
 * 是一个壳，各视图管自己：名字说它是预览类（图片、PDF、音频、视频：src/shared/format-rows.mjs PREVIEWS）的，按行上的 viewer 选 VIEWERS 里的视图；
 * 别的（未知文件、链接、文件夹）照旧是「全部文件」的信息页（FileInfo.tsx）。壳管的：
 * - facts（useFileFacts.ts：读、听它那一层的变化、灰着的层定时问、过期的回答不盖新的），把它和它的戳交给视图；
 * - 顶栏（用户 2026-12-16：单标签、多标签都只有一行顶栏，不在下面再放一行头）：顶栏是 FileBar.tsx 的 FileTopbar（面包屑或标签条、视图的工具、···），
 *   这里只把这一栏的文件、facts、视图说的（页数、时长、视频的尺寸：tell）记进 fileBarStore（顶栏照它那一栏的读），视图拿到它那一栏的顶栏的工具槽（tools；
 *   分屏时每栏一条顶栏，用户 2026-12-18 第 88 条，两栏的工具各在各的顶栏上）。看图全屏时顶栏被盖住：视图自己铺满窗口的那一层上面多一行（FileHead：种类图标、文件名、工具、···），工具挪到那里；
 * - 出错页（一种说法、一组按钮，也写大小、时间、位置）：missing 不在原处了（开着两个以上标签时「关闭标签页」）；large 超过上限（服务器从文件头读的像素、或字节，
 *   不解码）；broken 读不出来（开头的字节不是这一种，或视图解不出来）；codec 编码放不了、reader 阅读器没起来、password 有密码（音视频、PDF 的视图说的）；后几种和 large 给「用默认程序打开」
 *   「在文件夹中显示」。视图说的出错跟着那一版：文件换了一版（戳变了）就再让视图试一次。
 * 切走标签就卸下（文件标签不当热页）：视图在卸下时放掉它拿着的东西。active：这一栏看得见（分屏折叠时藏起来的另一栏不是）；pane：哪一栏
 */

/**
 * 一个视图收到的：文件夹 id、相对路径、名字、它那一行、facts（带 preview）、看不看得见；fail 说它处理不了（壳换成出错页），refresh 再读一次 facts；
 * tools 是放它的工具的地方（它那一栏的顶栏右边的槽，全屏时是视图自己那一行；折叠时藏着的那一栏的顶栏不显示，槽在也看不见）；tell 把它读出来的元信息（页数、时长、视频的尺寸）告诉顶栏的「···」；
 * onFull 说它进出全屏（看图：全屏时壳在视图上面画自己的一行，工具挪过去）
 */
export interface ViewerProps {
  id: string;
  rel: string;
  name: string;
  row: PreviewRow;
  facts: api.EntryFacts;
  preview: api.PreviewFacts;
  active: boolean;
  fail: (trouble: ViewerTrouble) => void;
  refresh: () => Promise<api.EntryFacts | null>;
  tools: HTMLElement | null;
  tell: (facts: ViewerFacts) => void;
  onFull?: (on: boolean) => void;
}
/**
 * 视图说的出错：broken 读不出来、codec 编码放不了、reader 阅读器没起来、password 有密码（PDF：读者在密码卡片上点了取消）；action 是视图另给的一个按钮
 * （PDF 的「输入密码」）：run 是它要做的，again 是点了以后让视图再试一次（壳拿掉出错页、重新挂上视图）
 */
export interface ViewerTrouble { kind: 'broken' | 'codec' | 'reader' | 'password'; action?: { label: string; run?: () => void; again?: boolean } }
type Trouble = ViewerTrouble | { kind: 'missing' } | { kind: 'large'; large: 'bytes' | 'pixels' } | { kind: 'unread'; message: string };

/**
 * 各预览类的视图（行上的 viewer）：图片是看图（ImageView.tsx，P4），PDF 是 PdfView.tsx（P5a），音频、视频是 MediaView.tsx（P6）；P3 先放的占位
 * （一张写着大小、时间、位置和两个按钮的卡片）只给没有视图的种类（壳、出错、刷新、释放都是现成的）
 */
export const VIEWERS: Record<string, ComponentType<ViewerProps>> = {
  image: ImageView,
  pdf: PdfView,
  audio: MediaView,
  video: MediaView,
};
/**
 * 留着上一版的视图（看图，ImageView.tsx）：显示过一版以后，新的一版开头的字节不像这一种（写到一半、写坏了）时不先换成出错页，
 * 由视图自己说（仍显示上一版），下一版好了再换上；第一版就不像的，视图对壳说 broken，出错页照常
 */
const KEEPS_LAST = new Set(['image']);

/** 一个文件的一栏：预览类进文件视图，别的进信息页（FileInfo.tsx） */
export function FileView({ slug, active, pane = 'a' }: { slug: string; active: boolean; pane?: PaneId }) {
  const { id, rel } = fileParts(slug);
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const row = previewOfName(name);
  if (!row) return <FileInfo slug={slug} />;
  return <PreviewView key={slug} slug={slug} id={id} rel={rel} name={name} row={row} active={active} pane={pane} />;
}

const NOTHING_TOLD: ViewerFacts = {};

function PreviewView({ slug, id, rel, name, row, active, pane }: { slug: string; id: string; rel: string; name: string; row: PreviewRow; active: boolean; pane: PaneId }) {
  const { state, refresh } = useFileFacts(id, rel, active);
  // 工具放哪：放它那一栏的顶栏的槽（FileBar.tsx；每栏一条顶栏），全屏时放视图自己那一行（own）
  const slot = useStore(fileBarStore, bar => bar.slots[pane] ?? null);
  const [own, setOwn] = useState<HTMLElement | null>(null);
  // 看图全屏着（视图说的；视图换成出错页时就不算了）
  const [full, setFull] = useState(false);
  // 视图读出来的元信息（页数、时长、视频的尺寸）：换了一版的文件，视图会再说一次
  const [told, setTold] = useState<ViewerFacts>(NOTHING_TOLD);
  const tell = useCallback((facts: ViewerFacts) => setTold(was => ({ ...was, ...facts })), []);
  // 视图说的出错，记着是哪一版的（文件换了一版就再试）
  const [said, setSaid] = useState<{ trouble: ViewerTrouble; stamp: string } | null>(null);
  const facts = state.status === 'ready' ? state.facts : state.status === 'missing' ? state.last : null;
  const preview = state.status === 'ready' ? state.facts.preview ?? null : null;
  const stamp = preview?.stamp ?? '';
  const stampRef = useRef(stamp);
  stampRef.current = stamp;
  useEffect(() => { if (said && said.stamp !== stamp) setSaid(null); }, [said, stamp]);
  // 记给顶栏（这一栏的文件、facts、是否不在原处、视图说的）；卸下时拿掉
  const gone = state.status === 'missing';
  const shownFacts = gone ? null : facts;
  useEffect(() => { noteFileHead(pane, { slug, facts: shownFacts, gone, told }); }, [pane, slug, shownFacts, gone, told]);
  useEffect(() => () => dropFileHead(pane, slug), [pane, slug]);

  // 名字是预览类、它却是链接、文件夹或别的（facts 里没有 preview）：信息页照旧说它是什么
  if (state.status === 'ready' && (state.facts.kind !== 'file' || !state.facts.preview)) return <FileInfo slug={slug} />;

  const trouble: Trouble | null = state.status === 'missing' ? { kind: 'missing' }
    : state.status === 'error' ? { kind: 'unread', message: state.message }
    : preview?.large ? { kind: 'large', large: preview.large }
    : preview && !preview.looks && !KEEPS_LAST.has(row.viewer) ? { kind: 'broken' }
    : said && said.stamp === stamp ? said.trouble
    : null;
  const Viewer = VIEWERS[row.viewer] ?? FilePlaceholder;
  const viewing = state.status !== 'loading' && !trouble && Boolean(facts && preview);
  const fullNow = full && viewing;
  const tools = fullNow ? own : slot;
  const fail = (raised: ViewerTrouble) => setSaid({ trouble: raised, stamp: stampRef.current });
  return (
    <div className="file-view" data-file={rel} data-kind={row.id} data-state={state.status} data-trouble={trouble?.kind}>
      {fullNow && <FileHead slug={slug} name={name} icon={row.icon as IconName} setTools={setOwn} pane={pane} />}
      <div className="file-view-body">
        {state.status === 'loading' ? <div className="file-view-wait" />
          : trouble ? <FileTrouble id={id} rel={rel} slug={slug} row={row} facts={facts} trouble={trouble} onAgain={() => setSaid(null)} />
          : facts && preview ? <Viewer id={id} rel={rel} name={name} row={row} facts={facts} preview={preview} active={active} fail={fail} refresh={refresh} tools={tools} tell={tell} onFull={setFull} /> : null}
      </div>
    </div>
  );
}

/**
 * 看图全屏时视图上面的一行（全屏时铺满窗口，顶栏被盖住）：种类图标、文件名（扩展名淡一点）、视图的工具（setTools：视图挪过来）、···（和顶栏的一份：FileBar.tsx fileMenuEntries）。
 * 平时没有这一行：顶栏就是它
 */
function FileHead({ slug, name, icon, setTools, pane }: { slug: string; name: string; icon: IconName; setTools: (node: HTMLElement | null) => void; pane: PaneId }) {
  const [stem, ext] = splitName(name);
  const ownerKey = `file-view:more:${slug}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const onMore = (event: MouseEvent<HTMLButtonElement>) => openMenu(event.currentTarget, fileMenuEntries(slug, pane), { placement: 'bottom-end', ownerKey });
  return (
    <div className="file-view-head">
      <span className="file-view-icon"><Icon name={icon} /></span>
      <span className="file-view-title">
        <span className="file-view-name" data-tip-cut="">{stem}{ext && <span className="file-view-ext">{ext}</span>}</span>
      </span>
      <span className="file-view-tools" ref={setTools} />
      <button type="button" className={cls('icon-btn', menuOpen && 'menu-open')} data-tip={t('更多操作')} aria-label={t('操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}>
        <Icon name="moreLg" />
      </button>
    </div>
  );
}

/** 出错页：一句说法，大小、时间、位置，和它的按钮（样子照「全部文件」的信息页：file-info.css） */
function FileTrouble({ id, rel, slug, row, facts, trouble, onAgain }: { id: string; rel: string; slug: string; row: PreviewRow; facts: api.EntryFacts | null; trouble: Trouble; onAgain: () => void }) {
  const count = useStore(tabsStore, state => state.tabs.length);
  const tab = docTabs.tabOf({ kind: 'file', slug });
  const full = folderPathOf(id, rel) ?? rel;
  const preview = facts?.preview;
  const said = trouble.kind === 'unread' ? t('这个文件读不出来：{0}', trouble.message)
    : trouble.kind === 'missing' ? t('这个文件已不在原处（被移走或删除了）')
    : trouble.kind === 'large' ? (trouble.large === 'pixels' && preview?.width && preview.height
      ? t('图片太大（{0} × {1}），这里只显示 8192 × 8192 以内的', preview.width, preview.height)
      : t('文件太大（{0}），超过 {1}', sizeSaid(facts?.size ?? 0), limitSaid(limitOf(row, rel))))
    : trouble.kind === 'broken' ? t('读不出来：文件可能已损坏，或者内容和扩展名对不上')
    : trouble.kind === 'codec' ? t('这个文件的编码这里放不了')
    : trouble.kind === 'password' ? t('这个 PDF 有密码')
    : t('PDF 阅读器没能启动');
  const own = trouble.kind !== 'missing' && trouble.kind !== 'unread';
  const action = 'action' in trouble ? trouble.action : undefined;
  return (
    <div className="file-info file-trouble" data-trouble={trouble.kind}>
      <div className="file-info-body">
        <span className={cls('file-info-icon', trouble.kind === 'missing' && 'tab-missing-icon')}><Icon name={trouble.kind === 'missing' ? 'fileMissing' : 'warn'} /></span>
        <p className="file-info-said file-trouble-said">{said}</p>
        {trouble.kind === 'missing' ? <p className="file-info-path file-info-gone">{full}</p> : facts ? <FileFacts className="file-info-facts" facts={facts} full={full} /> : null}
        <div className="file-info-actions">
          {action && <button type="button" className="dialog-btn" onClick={() => { action.run?.(); if (action.again) onAgain(); }}><span>{action.label}</span></button>}
          {own && <button type="button" className="dialog-btn" onClick={() => void openWithSystem(id, rel)}><Icon name="external" /><span>{t('用默认程序打开')}</span></button>}
          {trouble.kind !== 'missing' && <button type="button" className="dialog-btn" onClick={() => void revealFolderPath(id, rel)}><Icon name="folder" /><span>{t('在文件夹中显示')}</span></button>}
          {trouble.kind === 'missing' && count > 1 && tab && <button type="button" className="dialog-btn" onClick={() => void closeTab(tab.id)}><Icon name="close" /><span>{t('关闭标签页')}</span></button>}
        </div>
      </div>
    </div>
  );
}

// 这一种的字节上限（SVG 是它自己的那一个）
/** 上限的说法：整兆的写「20 MB」（和上传、命令的「最多 20 MB」一样），别的照大小的写法（sizeSaid） */
const limitSaid = (bytes: number) => (bytes > 0 && bytes % (1024 * 1024) === 0 ? `${bytes / 1024 / 1024} MB` : sizeSaid(bytes));
const limitOf = (row: PreviewRow, rel: string) => {
  const most = row.most as { bytes?: number; svgBytes?: number };
  return (rel.toLowerCase().endsWith('.svg') && most.svgBytes) || most.bytes || 0;
};
