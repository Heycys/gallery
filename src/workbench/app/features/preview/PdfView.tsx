import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { choose, dialogShown } from '../../components/Dialog';
import { Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { closeTopLayer } from '../../lib/layers';
import { useStore } from '../../lib/store';
import { cls, MOD } from '../../lib/util';
import { toggleSidebar } from '../../state/sidebar';
import { desktopWindow } from '../../state/tabOpen';
import { themeOf, themeStore } from '../../state/theme';
import * as api from '../../workspace/api';
import { t } from '../../../../shared/i18n/index.mjs';
import { PDF_LIMITS } from '../../../../shared/pdf-messages.mjs';
import { openOutside } from '../preferences/update-check';
import { openQuickOpen, openSearch } from '../search/SearchModal';
import type { ViewerProps } from './FileView';
import { openPdfReader, type PdfFind, type PdfPanel, type PdfReader, type PdfScale, type PdfState } from './PdfFrameHost';
import { DEFAULT_PLACE, keepPlace, placeKey, readPlace, type PdfPlace } from './pdf-place';
import { noticeOnce, useStandingNotice } from './notices';
import './pdf.css';

/**
 * PDF 的视图（媒体查看 P5a、P5b，docs/workbench.md「File views」）：阅读器在沙盒源的一个框里（PdfFrameHost.ts、docs/render.md「The PDF reader」），这里是它的工具和状态：
 * - 顶栏右边（createPortal 进壳的 tools：每栏有自己的工具槽）：目录、缩略图两个开关（那一栏在框里、页的左边；文件没有目录时目录的开关是灰的）；页码框 `3 / 120`
 *   （回车跳，离开就还原）；−、比例（一张菜单：适合宽度、适合页面、实际大小、50%–400%）、＋；查找。
 * - 查找条：视图上面一行（样子照文本页的查找条）：边打边找，回车、Shift+回车、上下箭头换一个，`2 / 15`、没有找到，Esc 或 × 关上。Ctrl/⌘+F 打开，焦点在框里时由框转过来。
 *   焦点在工作台这一栏（不在输入框里）时 PageUp、PageDown 翻一页。
 * - 读到哪了：页、页里的哪里、比例、开着的那一栏，记在这个浏览器里（pdf-place.ts），关了再开回到那里（页数变少了就到最后一页）。
 * - 文件换了一版（戳变了）：看着的还是原来那一版，底部的提示条上站着「文件已更新 · 刷新」（notices.ts：和别的提示同一个位置，分屏时在这一栏下面；这一栏看不见时收起），
 *   点了照新的一版打开，回到原来的页、页里的位置、比例和那一栏；
 *   还没显示出东西的直接换；原来那一版已经读不到了（按段取的途中 412）也直接换。取字节的途中出错先再问一次 facts，戳没变才说读不出来。
 * - 有密码的：视图里一张卡片（密码框、取消、打开），不对说「密码不对」；密码只在这个视图开着时的内存里（换了一版时先拿它试一次），不记。取消就是出错页「这个 PDF 有密码」，
 *   给「输入密码」再问一次。
 * - 页上没有字（扫描件）：头一行下面一行灰字说不能查找和选字，可以关掉。
 * - 阅读器起不来（沙盒没起来、阅读页 load 以后 12 秒没说 ready、它把自己导航走了）：浏览器里（不是桌面版、浏览器自己能显示 PDF）换成浏览器自带的 PDF 阅读器
 *   （一个不带 sandbox 的框，地址是这一版的 entry-file），底部的提示条说一次「用浏览器自带的 PDF 阅读器显示」（几秒后收起；上面不再加一行，用户 2026-12-16）；
 *   桌面版和不能显示的浏览器是出错页「PDF 阅读器没能启动」。读不出来的文件不换，直接说读不出来。
 * - 打开得慢（半秒还没显示出来）时说「正在打开…」。
 * - PDF 里的外部链接先问一句再打开，地址写全，焦点在「取消」上。
 */
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const ZOOM_MENU = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const percent = (scale: number) => `${Math.round(scale * 100)}%`;
const QUERY_MOST = 200;
/** 多久还没显示出来就说「正在打开…」 */
const SLOW_MS = 500;
/** 读到的地方多久记一次（停下来以后） */
const KEEP_MS = 400;

let askingLink = false;
async function askToOpen(address: string) {
  // 框说的外链只在框有焦点时才到这里（PdfFrameHost.ts），还要读者刚按过：阅读器自己冒出来的不理。一次只问一个，问着的时候再来的丢掉；
  // 开着别的对话框也丢掉（choose 会把那个按取消关掉）。焦点给「取消」：问句弹出来时读者手上那一下回车、空格不替他答应
  if (askingLink || dialogShown() || (navigator.userActivation && !navigator.userActivation.isActive)) return;
  askingLink = true;
  let picked: string | null = null;
  try {
    picked = await choose({
      title: t('打开 PDF 里的链接？'), message: address, cancelId: 'cancel', focus: 'cancel',
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'open', label: t('打开'), primary: true }],
    });
  } finally {
    askingLink = false;
  }
  if (picked === 'open') openOutside(address);
}

/** 浏览器自带的 PDF 阅读器能不能用：桌面版的窗口没开插件；浏览器自己说不能显示 PDF 的（设成了下载）也不用，免得替读者存一份副本 */
const nativeReader = () => !(window as Window & { galleryDesktop?: unknown }).galleryDesktop && (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled !== false;

export function PdfView({ id, rel, name, facts, preview, active, fail, refresh, tools, tell }: ViewerProps) {
  const box = useRef<HTMLDivElement>(null);
  const nativeBox = useRef<HTMLDivElement>(null);
  const reader = useRef<PdfReader | null>(null);
  const [state, setState] = useState<PdfState | null>(null);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<PdfFind | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const theme = themeOf(useStore(themeStore));
  // 读到的地方：开着时跟着阅读器说的走，换了一版、下一次打开都照它
  const key = placeKey(id, rel);
  const place = useRef<PdfPlace>(readPlace(key) ?? { ...DEFAULT_PLACE });
  const [panel, setPanel] = useState<PdfPanel | null>(place.current.panel);
  // 阅读器打开的是哪一版（戳）；新的一版来了先问
  const [held, setHeld] = useState(preview.stamp);
  const [locked, setLocked] = useState<{ wrong: boolean; trying: boolean } | null>(null);
  const [native, setNative] = useState(false);
  const [slow, setSlow] = useState(false);
  // 读者给过的密码（只在这个视图开着时）
  const password = useRef<string | null>(null);
  const asked = useRef({ finding, query });
  asked.current = { finding, query };
  const latest = useRef({ fail, refresh, theme, state });
  latest.current = { fail, refresh, theme, state };
  const changed = preview.stamp !== held;
  // 页数告诉顶栏的「···」底部（元信息）
  const pages = state?.pages;
  useEffect(() => { if (pages) tell({ pages }); }, [pages, tell]);

  // 记下读到的地方：停下来 KEEP_MS 以后，和卸下时
  const keeping = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepSoon = useCallback(() => {
    clearTimeout(keeping.current);
    keeping.current = setTimeout(() => keepPlace(key, place.current), KEEP_MS);
  }, [key]);
  useEffect(() => () => { if (keeping.current !== undefined) { clearTimeout(keeping.current); keepPlace(key, place.current); } }, [key]);

  const openFind = useCallback(() => {
    setFinding(true);
    // 已经开着：焦点回到框里、字全选，接着打就是重新找
    requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); });
  }, []);
  const closeFind = useCallback(() => {
    setFinding(false);
    setFound(null);
    reader.current?.closeFind();
    reader.current?.focus();
  }, []);

  useEffect(() => {
    if (native) return undefined;
    let live = true;
    let first = true;
    // 这一次打开问过密码没有；问的第一次先拿读者刚才给过的试（换了一版时），不对就当没给过
    let askedOnce = false;
    let auto = false;
    setState(null);
    setLocked(null);
    setSlow(false);
    const slowly = setTimeout(() => { if (live) setSlow(true); }, SLOW_MS);
    const opened = openPdfReader(box.current!, {
      frame: api.pdfReader, file: api.folderEntryFile(id, rel, held), size: facts.size, theme: latest.current.theme, ...place.current,
      words: { page: t('第 {0} 页', '{0}'), outline: t('目录'), thumbs: t('缩略图') }, title: name,
      onState: next => {
        place.current = { page: next.page, at: next.at, scale: next.mode ?? next.scale, panel: place.current.panel };
        keepSoon();
        clearTimeout(slowly);
        setLocked(null);
        // 只是在同一页里往下滚了：不重画工具
        setState(was => (was && was.page === next.page && was.pages === next.pages && was.scale === next.scale && was.mode === next.mode && was.outline === next.outline && was.text === next.text ? was : next));
        if (first && asked.current.finding && asked.current.query) opened.find(asked.current.query); // 换了一版，查找条还开着：照样标出来
        first = false;
      },
      onFind: next => setFound(was => (next.state === 'busy' && was && next.total === 0 ? was : next)), // 还在读时先留着上一次的数，不闪
      onLink: address => void askToOpen(address),
      onKey: key => {
        if (key === 'Mod+F') openFind();
        else if (key === 'Mod+K') openSearch();
        else if (key === 'Mod+\\') toggleSidebar();
        else if (key === 'Mod+P') { if (desktopWindow()) openQuickOpen(); }
        else if (asked.current.finding) closeFind();
        else closeTopLayer();
      },
      onLocked: wrong => {
        if (!live) return;
        clearTimeout(slowly);
        const firstAsk = !askedOnce;
        askedOnce = true;
        if (firstAsk && password.current !== null) { auto = true; opened.unlock(password.current); return; }
        if (auto) { auto = false; password.current = null; setLocked({ wrong: false, trying: false }); return; }
        setLocked({ wrong, trying: false });
      },
      onTrouble: kind => {
        if (!live) return;
        clearTimeout(slowly);
        setState(null);
        setLocked(null);
        if (kind === 'start') { if (nativeReader()) setNative(true); else latest.current.fail({ kind: 'reader' }); }
        else if (kind === 'broken') latest.current.fail({ kind });
        // 取字节的途中出错：换了一版就照新的一版开（原来那一版已经读不到了）；没换（或问不到了：外壳自己说）才是读不出来
        else {
          void latest.current.refresh().then(fresh => {
            if (!live) return;
            const stamp = fresh?.preview?.stamp;
            if (stamp && stamp !== held) setHeld(stamp);
            else if (fresh) latest.current.fail({ kind: 'broken' });
          });
        }
      },
    });
    reader.current = opened;
    return () => {
      live = false;
      clearTimeout(slowly);
      opened.close();
      if (reader.current === opened) reader.current = null;
    };
    // 大小跟着戳走，名字跟着路径走
  }, [id, rel, held, native, closeFind, openFind, keepSoon]);

  // 新的一版来了，还没显示出东西（还在开、在问密码）：直接换上，不问
  useEffect(() => { if (changed && !state && !native) setHeld(preview.stamp); }, [changed, state, native, preview.stamp]);

  useEffect(() => { reader.current?.setTheme(theme); }, [theme]);

  const pickPanel = (next: PdfPanel) => {
    const now = panel === next ? null : next;
    setPanel(now);
    place.current = { ...place.current, panel: now };
    keepSoon();
    reader.current?.setPanel(now);
  };

  // 焦点在工作台里时的 Ctrl/⌘+F（分屏时只给焦点那一栏）；PageUp、PageDown 翻一页（不在输入框里）
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (!box.current?.closest('.report-pane')?.classList.contains('focused')) return;
      if ((event.key === 'PageUp' || event.key === 'PageDown') && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        const now = latest.current.state;
        if (!now || target?.closest('input, textarea, [contenteditable="true"], .menu, .dialog')) return;
        event.preventDefault();
        reader.current?.goTo(Math.max(1, Math.min(now.pages, now.page + (event.key === 'PageDown' ? 1 : -1))));
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f') return;
      event.preventDefault();
      openFind();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, openFind]);

  const look = (words: string, how?: { again?: boolean; back?: boolean }) => {
    if (words) reader.current?.find(words, how);
    else { reader.current?.closeFind(); setFound(null); }
  };
  useEffect(() => { if (finding && asked.current.query) look(asked.current.query); }, [finding]);

  const reload = () => setHeld(preview.stamp);
  const giveUp = () => {
    password.current = null;
    fail({ kind: 'password', action: { label: t('输入密码'), again: true } });
  };
  const unlock = (words: string) => {
    password.current = words;
    setLocked(was => (was ? { wrong: false, trying: true } : was));
    reader.current?.unlock(words);
  };

  const scanned = state?.text === false;
  // 文件已更新 · 刷新：底部的提示条上站着，直到点了刷新、又换回原来那一版，或这一栏看不见、视图卸下
  useStandingNotice(changed && Boolean(state || native) && active, t('文件已更新'), { action: t('刷新'), onAction: reload, where: () => box.current ?? nativeBox.current });
  // 改用浏览器自带的阅读器：说一次（这一栏看得见的时候）
  const toldNative = useRef(false);
  useEffect(() => {
    if (!native || !active || toldNative.current) return;
    toldNative.current = true;
    noticeOnce(t('用浏览器自带的 PDF 阅读器显示'), nativeBox.current);
  }, [native, active]);
  // 没有文字层（扫描件）：也是一行的提示，底部的提示条说一次（这一栏看得见的时候；同一份文件开着时不再说，再打开再说）
  const toldScanned = useRef('');
  useEffect(() => {
    const file = `${id}/${rel}`;
    if (!scanned || native || !active || toldScanned.current === file) return;
    toldScanned.current = file;
    noticeOnce(t('这个 PDF 没有文字层（可能是扫描件），不能查找和选字'), box.current);
  }, [scanned, native, active, id, rel]);
  return (
    <>
      {tools && state && !native && createPortal(<PdfTools state={state} reader={reader} panel={panel} onPanel={pickPanel} finding={finding} onFind={() => (finding ? closeFind() : openFind())} ownerKey={`pdf:zoom:${id}/${rel}`} />, tools)}
      {finding && !native && (
        <FindBar field={field} query={query} found={found} onClose={closeFind}
          onQuery={words => { setQuery(words); look(words); }}
          onStep={back => look(query, { again: true, back })} />
      )}
      {native ? (
        <div className="pdf-view pdf-native-view" ref={nativeBox} data-changed={changed ? '' : undefined}>
          <iframe key={held} className="pdf-native" src={api.folderEntryFile(id, rel, held)} title={name} referrerPolicy="no-referrer" />
        </div>
      ) : (
        <div className="pdf-view" ref={box} data-changed={changed ? '' : undefined} data-page={state?.page} data-pages={state?.pages} data-mode={state?.mode ?? undefined} data-panel={state ? panel ?? undefined : undefined} data-text={state?.text == null ? undefined : String(state.text)}>
          {slow && !state && !locked && <p className="pdf-wait" role="status">{t('正在打开…')}</p>}
          {locked && <PasswordCard name={name} wrong={locked.wrong} trying={locked.trying} onUnlock={unlock} onCancel={giveUp} />}
        </div>
      )}
    </>
  );
}

/** 有密码的 PDF：视图里一张卡片，密码框（不记）、取消、打开（淡蓝主按钮）；不对时说「密码不对」，框清空、拿回焦点 */
function PasswordCard({ name, wrong, trying, onUnlock, onCancel }: { name: string; wrong: boolean; trying: boolean; onUnlock: (password: string) => void; onCancel: () => void }) {
  const [words, setWords] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (wrong) setWords('');
    if (!trying) requestAnimationFrame(() => input.current?.focus());
  }, [wrong, trying]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!trying) onUnlock(words);
  };
  return (
    <div className="file-info pdf-locked">
      <form className="file-info-body" onSubmit={submit} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); onCancel(); } }}>
        <span className="file-info-icon"><Icon name="migLock" /></span>
        <p className="file-info-said file-trouble-said">{t('这个 PDF 有密码')}</p>
        <p className="file-info-said">{t('输入密码才能打开「{0}」。密码不会被记下。', name)}</p>
        <input ref={input} className="g-input pdf-password" type="password" autoComplete="off" spellCheck={false} maxLength={PDF_LIMITS.password} placeholder={t('密码')} aria-label={t('密码')} aria-invalid={wrong || undefined}
          value={words} disabled={trying} onChange={event => setWords(event.currentTarget.value)} />
        <p className="pdf-password-wrong" role="alert">{wrong ? t('密码不对') : ''}</p>
        <div className="file-info-actions">
          <button type="button" className="dialog-btn" onClick={onCancel}><span>{t('取消')}</span></button>
          <button type="submit" className="dialog-btn primary" disabled={trying}><span>{t('打开')}</span></button>
        </div>
      </form>
    </div>
  );
}

/** 顶栏上的工具：目录、缩略图、页码、比例、查找 */
function PdfTools({ state, reader, panel, onPanel, finding, onFind, ownerKey }: { state: PdfState; reader: { current: PdfReader | null }; panel: PdfPanel | null; onPanel: (panel: PdfPanel) => void; finding: boolean; onFind: () => void; ownerKey: string }) {
  const [typed, setTyped] = useState<string | null>(null);
  const zoomOpen = usePopoverOwner(ownerKey);
  const { page, pages, scale, mode } = state;
  const jump = (event: FormEvent) => {
    event.preventDefault();
    const wanted = Number.parseInt(typed ?? '', 10);
    if (Number.isFinite(wanted)) reader.current?.goTo(Math.max(1, Math.min(pages, wanted)));
    setTyped(null);
    reader.current?.focus();
  };
  // 下一档：比现在大（小）一点点以上的第一个
  const larger = ZOOM_STEPS.find(step => step > scale + 0.005);
  const smaller = [...ZOOM_STEPS].reverse().find(step => step < scale - 0.005);
  const set = (next: PdfScale) => reader.current?.setScale(next);
  const entries = (): MenuEntry[] => [
    { label: t('适合宽度'), check: mode === 'page-width', onSelect: () => set('page-width') },
    { label: t('适合页面'), check: mode === 'page-fit', onSelect: () => set('page-fit') },
    { label: t('实际大小'), check: mode === 'page-actual', onSelect: () => set('page-actual') },
    { kind: 'sep' },
    ...ZOOM_MENU.map((each): MenuEntry => ({ label: percent(each), check: !mode && Math.abs(each - scale) < 0.005, onSelect: () => set(each) })),
  ];
  const contents = panel === 'outline' && state.outline;
  return (
    <>
      <span className="pdf-panels">
        <button type="button" data-file-fold="outline" className={cls('icon-btn', contents && 'menu-open')} disabled={!state.outline} data-tip={state.outline ? t('目录') : t('这个 PDF 没有目录')} aria-label={t('目录')} aria-pressed={contents} onClick={() => onPanel('outline')}><Icon name="outline" /></button>
        <button type="button" data-file-fold="thumbs" className={cls('icon-btn', panel === 'thumbs' && 'menu-open')} data-tip={t('缩略图')} aria-label={t('缩略图')} aria-pressed={panel === 'thumbs'} onClick={() => onPanel('thumbs')}><Icon name="thumbs" /></button>
      </span>
      <form className="pdf-page" onSubmit={jump}>
        <input className="pdf-page-field" inputMode="numeric" autoComplete="off" aria-label={t('页码')} value={typed ?? String(page)} style={{ width: `${Math.max(2, String(pages).length) + 2}ch` }}
          onFocus={event => event.currentTarget.select()} onChange={event => setTyped(event.currentTarget.value.replace(/\D/g, '').slice(0, 7))} onBlur={() => setTyped(null)}
          onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setTyped(null); reader.current?.focus(); } }} />
        <span className="pdf-pages">/ {pages}</span>
      </form>
      <button type="button" data-file-fold="minusLg" className="icon-btn" disabled={smaller === undefined} data-tip={t('缩小')} aria-label={t('缩小')} onClick={() => smaller !== undefined && set(smaller)}><Icon name="minusLg" /></button>
      <button type="button" className={cls('pdf-zoom', zoomOpen && 'menu-open')} data-tip={t('缩放')} aria-label={t('缩放')} aria-haspopup="menu" aria-expanded={zoomOpen}
        onClick={event => openMenu(event.currentTarget, entries(), { placement: 'bottom-end', ownerKey })}>{percent(scale)}</button>
      <button type="button" data-file-fold="plusLg" className="icon-btn" disabled={larger === undefined} data-tip={t('放大')} aria-label={t('放大')} onClick={() => larger !== undefined && set(larger)}><Icon name="plusLg" /></button>
      <button type="button" data-file-fold="search" className={cls('icon-btn', finding && 'menu-open')} data-tip={t('查找')} data-sub={`${MOD}F`} aria-label={t('查找')} aria-pressed={finding} onClick={onFind}><Icon name="search" /></button>
    </>
  );
}

/** 查找条：一行，框、几分之几、上一个、下一个、× */
function FindBar({ field, query, found, onQuery, onStep, onClose }: { field: { current: HTMLInputElement | null }; query: string; found: PdfFind | null; onQuery: (words: string) => void; onStep: (back: boolean) => void; onClose: () => void }) {
  // 输入法没选好字以前不找（字先留在框里）
  const composing = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
    else if (event.key === 'Enter' && event.target === field.current) { event.preventDefault(); onStep(event.shiftKey); }
  };
  const said = !query ? '' : found?.state === 'missing' ? t('没有找到') : found && found.total > 0 ? `${found.current} / ${found.total}` : '';
  return (
    <div className="pdf-find" role="search" onKeyDown={onKeyDown}>
      <input ref={field} className="pdf-find-field" type="text" autoComplete="off" spellCheck={false} maxLength={QUERY_MOST} placeholder={t('查找')} aria-label={t('查找')} value={draft ?? query}
        onCompositionStart={event => { composing.current = true; setDraft(event.currentTarget.value); }}
        onCompositionEnd={event => { composing.current = false; setDraft(null); onQuery(event.currentTarget.value); }}
        onChange={event => { if (composing.current) setDraft(event.currentTarget.value); else onQuery(event.currentTarget.value); }} />
      <button type="button" className="icon-btn" disabled={!found?.total} data-tip={t('上一个')} aria-label={t('上一个')} onClick={() => onStep(true)}><Icon name="findUp" /></button>
      <button type="button" className="icon-btn" disabled={!found?.total} data-tip={t('下一个')} aria-label={t('下一个')} onClick={() => onStep(false)}><Icon name="findDown" /></button>
      <span className="pdf-find-count" aria-live="polite">{said}</span>
      <button type="button" className="icon-btn pdf-find-close" data-tip={t('关闭')} aria-label={t('关闭')} onClick={onClose}><Icon name="close" /></button>
    </div>
  );
}
