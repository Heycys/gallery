import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { language, t } from '../../../../shared/i18n/index.mjs';
import { currentDocument, navStore } from '../../state/navigation';
import { folderPathOf } from '../../workspace/commands';
import { workspaceStore } from '../../workspace/store';
import { iconOfFile } from '../preview/kinds';
import { Row } from './SettingControls';
import './assoc.css';

/**
 * 设置 › 文件关联（桌面版的窗口里才有；0.5.2 排查记录 4.2，原来的「默认打开方式…」卡片；docs/workbench.md「Install Skill and Check for updates」，
 * docs/desktop.md「Opening files from the system」）：一页，按格式列出扩展名、系统现在用哪个应用打开它、Gallery 能不能打开它，
 * 说清「仅这个文件」和「所有同类文件」的区别和在系统里怎么改，可以重新检测。**只读、只指路**：Gallery 从不自己写默认程序，也不碰系统记着的
 * 用户的选择；Windows 上的按钮只是打开系统自己的「默认应用」设置页。外壳给的东西（window.galleryDesktop.fileTypes(language, file)，
 * desktop/main/assoc.cjs）：{ platform, registered, types: [{ ext, name, icon }], canOpenSettings, defaults: { ok, exts: { [ext]: { type,
 * app: { name, gallery } | null, offered } }, file } | null }。外壳没有这个函数（浏览器、旧的外壳）：设置里没有这一类。
 * - 一行是一种格式（类型的名字相同的扩展名，.md 和 .markdown 是一行）。系统把几个扩展名记成同一种类型（macOS 的 UTI 相同）时，行下写
 *   “系统视为同一类型，一起设置”；分开记的（Windows 每个扩展名一个）写“每个扩展名分别设置”。默认应用相同时写一个，不同时逐个扩展名写。
 * - 当前标签开着这类文件时（只在 macOS：系统能给一份文件单独指定应用）：这份文件实际用什么打开、这一类的默认是什么，不同时说是这份文件单独选的。
 * - 切回窗口时（从访达、系统设置回来）自己再读一次；「重新检测」随时读。
 * 钩子：[data-setting="association"][data-state]、.assoc-intro、.assoc-table tr[data-exts]、.assoc-scope、.assoc-app、.assoc-gallery[data-gallery]、
 * .assoc-file[data-own]、.assoc-steps、.assoc-recheck、.assoc-defaults
 * 这一页最上面还有一行设置（0.5.2 窗口方案 2.3，排查记录 4.3「从访达打开文件时可选独立小窗口」，OpenedFiles）：系统交来的文件开在主窗口的新标签页，
 * 还是独立的小窗口（windowKind.ts）；外壳有 openedFiles 时才有。钩子：[data-setting="openedFiles"]、.opened-files-select
 */

interface AppInfo { name: string; gallery: boolean }
interface ExtFacts { type: string; app: AppInfo | null; offered: boolean | null }
interface Defaults { ok: boolean; exts: Record<string, ExtFacts>; file: { name: string; ext: string; app: AppInfo | null } | null }
export interface FileTypes {
  platform: string;
  registered: boolean | null;
  types: { ext: string; name: string; icon?: string }[];
  canOpenSettings: boolean;
  defaults?: Defaults | null;
}
interface AssocApi {
  fileTypes?: (language?: string, file?: string | null) => Promise<FileTypes | null>;
  openDefaultApps?: () => Promise<boolean>;
}
const assocApi = (): AssocApi | null => {
  const api = (window as Window & { galleryDesktop?: AssocApi }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};
/** 外壳有读这件事的函数时才有这一类（计划 1.2：工作台可能比外壳新，也可能旧） */
export const hasFileAssoc = () => typeof assocApi()?.fileTypes === 'function';

type OpenedWay = 'tab' | 'mini';
interface OpenedApi {
  platform?: string;
  openedFiles?: () => Promise<OpenedWay>;
  setOpenedFiles?: (way: OpenedWay) => Promise<boolean>;
}
const openedApi = (): OpenedApi | null => {
  const api = (window as Window & { galleryDesktop?: OpenedApi }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};
/** 外壳能说、能改系统交来的文件去哪时（0.5.2 的外壳，desktop:opened-files）才有那一行设置 */
export const hasOpenedFiles = () => typeof openedApi()?.openedFiles === 'function';
/** 那一行的名字：系统的文件管理器叫什么（macOS 访达，Windows 资源管理器，别的「系统」） */
export function openedFilesLabel(): string {
  const platform = openedApi()?.platform;
  return platform === 'darwin' ? t('从访达打开的文件') : platform === 'win32' ? t('从资源管理器打开的文件') : t('从系统打开的文件');
}
const OPENED_WAYS: readonly { id: OpenedWay; label: () => string }[] = [
  { id: 'tab', label: () => t('在主窗口的新标签页打开') },
  { id: 'mini', label: () => t('在独立小窗口打开') },
];

/**
 * 「从资源管理器打开的文件」（macOS「从访达打开的文件」，Linux「从系统打开的文件」）：从系统的文件管理器双击、「打开方式」交给 Gallery 的文件
 * 开在主窗口的新标签页（默认，0.5.2 以前就是这样），还是独立的小窗口（没有侧栏，返回箭头回到主窗口：windowKind.ts）。存在外壳的 desktop.json
 * （desktop/main/index.cjs desktop:set-opened-files），外壳只管系统交来的：「打开文件…」、拖进窗口、侧栏里点开的照旧。
 * 两个选项用 Gallery 自己的菜单卡片（和「界面语言」一样，不用浏览器自带的下拉框）
 */
function OpenedFiles({ hint }: { hint: string }) {
  const [way, setWay] = useState<OpenedWay | null>(null);
  const [saving, setSaving] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menuOpen = usePopoverOwner('settings-opened-files');
  useEffect(() => {
    let live = true;
    Promise.resolve(openedApi()?.openedFiles?.()).then(
      answer => { if (live) setWay(answer === 'mini' ? 'mini' : 'tab'); },
      () => { if (live) setWay('tab'); },
    );
    return () => { live = false; };
  }, []);
  const label = openedFilesLabel();
  const current = OPENED_WAYS.find(option => option.id === way)?.label() ?? t('正在读取…');
  const change = (next: OpenedWay) => {
    if (saving || next === way) return;
    const before = way;
    setWay(next);
    setSaving(true);
    const failed = () => { setWay(before); toast(t('没能改这个设置。'), { tone: 'error' }); };
    Promise.resolve(openedApi()?.setOpenedFiles?.(next)).then(done => { if (done !== true) failed(); }, failed).finally(() => setSaving(false));
  };
  const select = () => {
    if (!button.current || way === null) return;
    openMenu(button.current, OPENED_WAYS.map(option => ({ label: option.label(), check: option.id === way, onSelect: () => change(option.id) })),
      { ownerKey: 'settings-opened-files', placement: 'bottom-end', className: 'menu-select opened-files-menu' });
  };
  return (
    <div className="setting-group">
      <Row field="openedFiles" label={label} hint={hint}>
        <button ref={button} className={'setting-select xf-select opened-files-select' + (menuOpen ? ' open' : '')} type="button"
          aria-label={label + ' ' + current} aria-haspopup="menu" aria-expanded={menuOpen} data-value={way ?? undefined}
          disabled={way === null || saving} onClick={select}
          onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); select(); } }}>
          <span>{current}</span><Icon name="selectArrows" />
        </button>
      </Row>
    </div>
  );
}

type State = 'loading' | 'registered' | 'unknown' | 'unregistered' | 'mac' | 'macSource' | 'other' | 'failed';
export const stateOf = (info: FileTypes | null, failed: boolean): State => {
  if (failed || (info && !Array.isArray(info.types))) return 'failed';
  if (!info) return 'loading';
  if (info.platform === 'win32') return info.registered === true ? 'registered' : info.registered === false ? 'unregistered' : 'unknown';
  if (info.platform === 'darwin') return info.registered ? 'mac' : 'macSource';
  return 'other';
};

/** 当前标签开着的文件在电脑上的完整路径（文件夹里的文档），没有时 null：只问 macOS（它能给一份文件单独指定应用） */
function activeFile(): string | null {
  const key = currentDocument(navStore.get());
  const report = key ? workspaceStore.get().reports[key] : undefined;
  return report?.workspace && report.rel ? folderPathOf(report.workspace, report.rel) : null;
}

type GalleryState = 'default' | 'offered' | 'absent' | 'unknown';
export interface AssocRow {
  name: string;
  exts: string[];
  /** 系统记的类型：同一类型的扩展名一组 */
  kinds: string[][];
  /** 默认应用：应用相同的扩展名一组 */
  apps: { exts: string[]; app: AppInfo | null }[];
  gallery: GalleryState;
}

const appKey = (app: AppInfo | null) => (app ? `${app.gallery ? 1 : 0}:${app.name}` : '');
function groupBy<T>(exts: string[], key: (ext: string) => string, make: (ext: string) => T): { exts: string[]; value: T }[] {
  const groups: { key: string; exts: string[]; value: T }[] = [];
  for (const ext of exts) {
    const k = key(ext);
    const found = groups.find(group => group.key === k);
    if (found) found.exts.push(ext);
    else groups.push({ key: k, exts: [ext], value: make(ext) });
  }
  return groups;
}

/** 一种格式一行（类型的名字相同的扩展名），照名单的顺序 */
export function rowsOf(info: FileTypes): AssocRow[] {
  const facts = info.defaults?.ok ? info.defaults.exts : null;
  const names = [...new Set(info.types.map(one => one.name))];
  return names.map(name => {
    const exts = info.types.filter(one => one.name === name).map(one => one.ext);
    const fact = (ext: string): ExtFacts | null => facts?.[ext] ?? null;
    const kinds = groupBy(exts, ext => fact(ext)?.type || ext, () => null).map(group => group.exts);
    const apps = groupBy(exts, ext => appKey(fact(ext)?.app ?? null), ext => fact(ext)?.app ?? null).map(group => ({ exts: group.exts, app: group.value }));
    let gallery: GalleryState = 'unknown';
    if (facts && exts.every(ext => fact(ext)?.app?.gallery)) gallery = 'default';
    else if (info.registered === false) gallery = 'absent';
    else if (facts && exts.every(ext => fact(ext)?.offered === true)) gallery = 'offered';
    else if (facts && exts.some(ext => fact(ext)?.offered === false)) gallery = 'absent';
    else if (info.registered === true) gallery = 'offered';
    return { name, exts, kinds, apps, gallery };
  });
}

const GALLERY_WORDS: Record<GalleryState, () => string> = {
  default: () => t('已是默认'),
  offered: () => t('可以打开'),
  absent: () => t('未登记'),
  unknown: () => '—',
};

function AppName({ app, ok }: { app: AppInfo | null; ok: boolean }) {
  if (!ok) return <span className="assoc-none">{t('读不到')}</span>;
  if (!app) return <span className="assoc-none" data-tip={t('双击时系统会问用哪个应用打开')}>{t('没有默认应用')}</span>;
  return <span className={cls('assoc-name', app.gallery && 'is-gallery')}>{app.name}</span>;
}

/** 当前文件（macOS）：这份文件实际用什么打开，和这一类的默认值比 */
function CurrentFile({ info, rows }: { info: FileTypes; rows: AssocRow[] }) {
  const file = info.defaults?.ok ? info.defaults.file : null;
  if (!file) return null;
  const row = rows.find(one => one.exts.includes(file.ext));
  if (!row) return null;
  const kind = row.apps.find(group => group.exts.includes(file.ext))?.app ?? null;
  const own = appKey(file.app) !== appKey(kind);
  const app = file.app?.name ?? t('没有默认应用');
  const fallback = kind?.name ?? t('没有默认应用');
  return (
    <p className="assoc-file" data-own={own ? 'true' : 'false'}>
      <Icon name={iconOfFile(file.name)} />
      <span>{own
        ? t('当前文件「{0}」单独指定了用 {1} 打开；{2}的默认应用仍是 {3}。', file.name, app, row.name, fallback)
        : t('当前文件「{0}」用 {1} 打开，和{2}的默认应用一样。', file.name, app, row.name)}</span>
    </p>
  );
}

function Steps({ platform }: { platform: string }) {
  if (platform === 'darwin') {
    return (
      <dl className="assoc-steps">
        <dt>{t('仅这个文件')}</dt>
        <dd>{t('在访达里选中文件，按 ⌘I 打开「显示简介」，在「打开方式」里选 Gallery。只有这份文件改用 Gallery，同类的其他文件不变。')}</dd>
        <dt>{t('所有同类文件')}</dt>
        <dd>{t('选好 Gallery 以后再点「全部更改…」并确认。这一类的文件，包括以后新建的，都会用 Gallery 打开；系统视为同一类型的扩展名一起改，其他格式的选择保持不变。')}</dd>
      </dl>
    );
  }
  return (
    <dl className="assoc-steps">
      <dt>{t('仅这一次')}</dt>
      <dd>{t('在文件资源管理器里右键文件，选「打开方式 › 选择其他应用」，选 Gallery 后点「仅一次」。Windows 按扩展名记默认应用，不能只给一份文件指定。')}</dd>
      <dt>{t('所有同类文件')}</dt>
      <dd>{t('同样选 Gallery 后点「始终」，或者在系统的默认应用设置里按扩展名选 Gallery。这个扩展名的文件都会用 Gallery 打开，其他格式的选择保持不变。')}</dd>
    </dl>
  );
}

export function FileAssocSettings({ hints }: { hints?: { openedFiles?: string } } = {}) {
  const opened = hasOpenedFiles();
  const assoc = hasFileAssoc();
  const [info, setInfo] = useState<FileTypes | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  const turn = useRef(0);
  const started = useRef(0);
  // 当前标签换了（设置开着时一般不换）也再读一次：说的是那一份文件
  const current = useStore(navStore, nav => currentDocument(nav));
  const read = useCallback((fresh: boolean) => {
    if (!hasFileAssoc()) return;
    const mine = ++turn.current;
    started.current = Date.now();
    if (fresh) setInfo(null);
    setFailed(false);
    setBusy(true);
    const file = activeFile();
    Promise.resolve(assocApi()?.fileTypes?.(language, file)).then(answer => {
      if (mine !== turn.current) return;
      setBusy(false);
      if (answer && typeof answer === 'object') setInfo(answer);
      else setFailed(true);
    }, () => { if (mine === turn.current) { setBusy(false); setFailed(true); } });
  }, []);
  useEffect(() => {
    read(true);
    return () => { turn.current++; };
  }, [read, current]);
  // 从访达、系统设置切回来：再读一次（两次之间至少隔一秒半，读着的时候不再读）
  useEffect(() => {
    const again = () => { if (turn.current && Date.now() - started.current > 1500) read(false); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [read]);
  const state = stateOf(info, failed);
  const rows = info && state !== 'failed' && state !== 'other' ? rowsOf(info) : [];
  const ok = Boolean(info?.defaults?.ok);
  const asked = Boolean(info?.defaults);
  const platform = info?.platform ?? '';
  const settings = () => {
    setRefused(false);
    Promise.resolve(assocApi()?.openDefaultApps?.()).then(done => { if (done !== true) setRefused(true); }, () => setRefused(true));
  };
  const scopeOf = (row: AssocRow) => {
    if (row.exts.length < 2 || !ok) return null;
    if (platform === 'darwin') return row.kinds.length === 1 ? t('系统视为同一类型，一起设置') : t('系统分开记，要分别设置');
    return t('每个扩展名分别设置');
  };
  const intro = {
    registered: t('双击文件时用哪个应用打开，由系统按文件类型决定。Gallery 已经出现在系统「打开方式」的候选里，从不自己改默认应用。'),
    mac: t('双击文件时用哪个应用打开，由系统按文件类型决定。Gallery 已经出现在系统「打开方式」的候选里，从不自己改默认应用。'),
    unknown: t('没能读到 Gallery 有没有出现在系统「打开方式」的候选里。Gallery 从不自己改默认应用。'),
    unregistered: t('这一份 Gallery 没有登记到系统的「打开方式」里（从源码运行，或者安装时跳过了）。重新安装就会登记。'),
    macSource: t('这一份 Gallery 是从源码运行的，没有登记到系统的「打开方式」里。装上桌面版的安装包就会登记。'),
    other: t('这个系统上，Gallery 还没有登记到「打开方式」里。'),
  } as Record<string, string>;
  if (!assoc) return opened ? <OpenedFiles hint={hints?.openedFiles ?? t('侧栏里点开的文件不受影响。')} /> : null;
  return (
    <>
    {opened && <OpenedFiles hint={hints?.openedFiles ?? t('侧栏里点开的文件不受影响。')} />}
    <div className="assoc-page" data-setting="association" data-state={state} tabIndex={-1} aria-busy={busy}>
      {state === 'loading' && <p className="settings-wait" role="status">{t('正在读取…')}</p>}
      {state === 'failed' && (
        <div className="assoc-failed">
          <p className="assoc-intro">{t('没能读到系统里的登记情况，过一会儿再试。')}</p>
          <button type="button" className="dialog-btn setting-action assoc-recheck" onClick={() => read(true)}>{t('重试')}</button>
        </div>
      )}
      {intro[state] && <p className="assoc-intro">{intro[state]}</p>}
      {rows.length > 0 && (
        <div className="setting-group">
          {asked && !ok && <p className="assoc-warn" role="status">{t('没能读到系统现在的默认应用。')}</p>}
          {info && <CurrentFile info={info} rows={rows} />}
          <table className="assoc-table">
            <thead>
              <tr><th scope="col">{t('格式')}</th><th scope="col">{t('默认应用')}</th><th scope="col">Gallery</th></tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const scope = scopeOf(row);
                return (
                  <tr key={row.name} data-exts={row.exts.join(' ')}>
                    <td>
                      <div className="assoc-format">
                        <Icon name={iconOfFile('file' + row.exts[0])} />
                        <span>
                          <span className="assoc-type">{row.name}</span>
                          <span className="assoc-exts">{row.exts.join('  ')}</span>
                          {scope && <span className="assoc-scope">{scope}</span>}
                        </span>
                      </div>
                    </td>
                    <td className="assoc-app">
                      {!asked ? <span className="assoc-none">—</span>
                        : row.apps.length === 1 ? <AppName app={row.apps[0].app} ok={ok} />
                        : row.apps.map(group => (
                          <span key={group.exts.join()} className="assoc-app-line"><span className="assoc-ext">{group.exts.join(' ')}</span><AppName app={group.app} ok={ok} /></span>
                        ))}
                    </td>
                    <td className="assoc-gallery" data-gallery={row.gallery}>
                      <span>{row.gallery === 'default' && <Icon name="check" />}{GALLERY_WORDS[row.gallery]()}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="assoc-actions">
            <button type="button" className="dialog-btn setting-action assoc-recheck" disabled={busy} onClick={() => read(false)}>
              <Icon name="update" />{busy ? t('正在检测…') : t('重新检测')}
            </button>
            {info?.canOpenSettings && <button type="button" className="dialog-btn primary assoc-defaults" onClick={settings}>{t('打开系统的默认应用设置')}</button>}
          </div>
          {refused && <p className="assoc-warn">{t('没能打开系统的设置页。')}</p>}
        </div>
      )}
      {rows.length > 0 && (state === 'registered' || state === 'unknown' || state === 'mac') && (
        <div className="setting-group">
          <h3>{t('改用 Gallery 打开')}</h3>
          <Steps platform={platform} />
        </div>
      )}
    </div>
    </>
  );
}
