import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { LANGUAGES, language, t } from '../../../../shared/i18n/index.mjs';
import { Icon } from '../../components/Icon';
import { choose } from '../../components/Dialog';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { useStore } from '../../lib/store';
import { motionStore, setReduceMotion } from '../../lib/motion';
import { MOD } from '../../lib/util';
import { BACKDROPS, backdropStore, pickBackdrop } from '../../state/imageBackdrop';
import { setSidebarDensity, setSidebarWidth, sidebarStore, SIDEBAR_DEFAULT, SIDEBAR_MIN, SIDEBAR_MAX } from '../../state/sidebar';
import { setTheme, themeStore } from '../../state/theme';
import { destroyAllTrash, destroyReport, restoreReport, switchLanguage, trashDeleteBusy } from '../../workspace/commands';
import { refreshWorkspace, workspaceStore } from '../../workspace/store';
import { iconOfFile } from '../preview/kinds';
import { ChoiceGroup, Row, Switch, WidthSlider, outline, useOption, useOutlineWidth, useTrashLimit } from './SettingControls';
import { SkillInstall } from './SkillInstall';
import { refreshStartup, setStartup, startupStore } from './startup';
import { CopiesView } from './Copies';
import { openOutside } from './update-check';
import { UpdateResultView } from './Updates';
import { hasUpdate, updateStore } from './update-check';
import { openWritingPreferences, writingDialog } from './WritingPreferences';
import { openWelcome } from '../welcome/welcome';
import { changePreferences, preferencePreviews, onWorkspaceChange, type PreferencePreview } from '../../workspace/api';

export const themes = [
  { id: 'system', label: t('跟随系统') }, { id: 'light', label: t('浅色') }, { id: 'dark', label: t('深色') },
] as const;
export const densities = [
  { id: 'compact', label: t('紧凑') }, { id: 'regular', label: t('标准') }, { id: 'roomy', label: t('宽松') },
] as const;

// The panel and the search dropdown share the displayed descriptions, including live status.
export function useSettingHints() {
  const startup = useStore(startupStore);
  const systemMotion = useStore(motionStore, m => m.system);
  const hasTrash = useStore(workspaceStore, ws => !!ws.trash.length);
  const status = useStore(workspaceStore, ws => ws.status);
  const newer = useStore(updateStore, state => hasUpdate(state.result));
  return {
    density: t('调整文档之间的间距。'),
    motion: systemMotion
      ? t('系统已开启减少动态效果，工作台会跟随系统。')
      : t('减少主题切换、侧边栏和弹窗的过渡动画。'),
    outlineCollapsed: t('已打开目录的文档只显示窄条，悬停时展开。'),
    outlineWidth: t('窗口空间充足时，按此宽度展开。'),
    backdrop: t('查看透明图片时使用的底色。'),
    language: t('切换语言会重新载入工作台，文档内容保持原样。'),
    quietNotices: t('日常操作不再提示，只说需要你处理或你该知道的事'),
    startup: !startup.ready ? (startup.busy ? t('正在读取…') : t('开机自启动设置读取失败'))
      : startup.available ? t('登录系统后在后台启动 Gallery，不打开浏览器窗口')
      : t('开机自启动需要 Windows 或 macOS 上正式安装的 Gallery。'),
    association: t('每种格式现在用哪个应用打开，和怎么改用 Gallery'),
    openedFiles: t('侧栏里点开的文件不受影响。'),
    editFrame: t('点进一段文字时，在它周围显示蓝色虚线框'),
    showChanges: t('关闭后，当前待审阅的修改将被保留。'),
    showChangesAdded: t('关闭时查看修改前的文字，审阅结束后自动重新打开。'),
    showChangesRemoved: t('用删除线标出移除的文字。'),
    historyChanges: t('打开历史版本时，标出它与上一版的差异。'),
    writing: t('Agent 写报告时照着写的规则，每次写报告前都会先读'),
    updates: newer ? t('有新版本') : '',
    skill: t('把下面这段话发给你的 Agent。'),
    trashLimit: t('超过上限的项目直接移到系统回收站。'),
    trash: hasTrash ? t('清空时，项目会移到系统回收站。') : t('直接移到系统回收站的项目不会显示在这里。'),
    connection: status === 'ready' ? t('已连接') : status === 'loading' ? t('正在连接本地服务') : t('没有连上本地服务'),
  };
}
type PageProps = { hints: ReturnType<typeof useSettingHints> };

// A miniature of Gallery's own sidebar and page. The system sample shows both palettes.
function Paper() {
  return <span className="mini-gallery" aria-hidden="true">
    <span className="mini-rail"><i /><i /><i /><i /></span>
    <span className="mini-doc"><b /><i /><i /><i /><i /></span>
  </span>;
}

export function Appearance({ hints }: PageProps) {
  const theme = useStore(themeStore, s => s.picked ?? 'system');
  const { density, width } = useStore(sidebarStore);
  const motion = useStore(motionStore);
  const changed = theme !== 'system' || density !== 'regular' || width !== SIDEBAR_DEFAULT || motion.reduced;
  const reset = () => {
    setTheme(null); setSidebarDensity('regular'); setSidebarWidth(SIDEBAR_DEFAULT); setReduceMotion(false);
  };
  return <>
    <div className="theme-setting" data-setting="theme" style={{
      '--rail-share': 100 * width / (660 + width) + '%',
      // 预览里条目的间隔跟着列表密度（侧栏的行 24、26、30：sidebar.css）
      '--rail-gap': { compact: '2px', regular: '3px', roomy: '5px' }[density],
    } as CSSProperties}>
      <h3>{t('主题')}</h3>
      <ChoiceGroup label={t('主题')} options={themes} value={theme} change={id => setTheme(id === 'system' ? null : id)}
        preview={id => <span className="theme-preview"><Paper />{id === 'system' && <Paper />}</span>} />
    </div>
    <div className="setting-group">
      <h3>{t('侧边栏')}</h3>
      <Row field="density" label={t('列表密度')} hint={hints.density}>
        <ChoiceGroup label={t('列表密度')} options={densities} value={density} change={setSidebarDensity} />
      </Row>
      <Row field="width" label={t('侧栏宽度')}>
        <WidthSlider label={t('侧栏宽度')} min={SIDEBAR_MIN} max={SIDEBAR_MAX} width={width} change={setSidebarWidth} />
      </Row>
    </div>
    <div className="setting-group">
      <Switch field="motion" label={t('减少动态效果')} hint={hints.motion}
        on={motion.reduced || motion.system} change={setReduceMotion} disabled={motion.system} />
    </div>
    <div className="settings-bottom">
      <button type="button" className="settings-reset dialog-btn" disabled={!changed} onClick={reset}><Icon name="restore" />{t('恢复默认外观')}</button>
    </div>
  </>;
}

export function Reading({ hints }: PageProps) {
  const [collapsed, setCollapsed] = useOption('outlineCollapsed');
  const [width, setWidth] = useOutlineWidth();
  const backdrop = useStore(backdropStore);
  const changed = collapsed || width !== outline.initial || backdrop !== 'checker';
  const reset = () => {
    setCollapsed(false); setWidth(outline.initial); pickBackdrop('checker');
  };
  return <>
    <div className="setting-group">
      <h3>{t('文档目录')}</h3>
      <div className="outline-sample" aria-hidden="true">
        <div className="outline-sheet"><b /><i /><i /><i /></div>
        <div className={collapsed ? 'outline-strip' : 'outline-list'} style={{ width: collapsed ? '6%' : width / 10 + '%' }}>
          <i /><i /><i /><i /><i />
        </div>
      </div>
      <Switch field="outlineCollapsed" label={t('收起目录')} hint={hints.outlineCollapsed}
        on={collapsed} change={setCollapsed} />
      <Row field="outlineWidth" label={t('目录宽度')} hint={hints.outlineWidth}>
        <WidthSlider label={t('目录宽度')} min={outline.min} max={outline.max} width={width} change={setWidth} />
      </Row>
    </div>
    <div className="setting-group">
      <h3>{t('预览')}</h3>
      <Row field="backdrop" label={t('图片背景')} hint={hints.backdrop}>
        <ChoiceGroup label={t('图片背景')} options={BACKDROPS} value={backdrop} change={pickBackdrop} />
      </Row>
    </div>
    <div className="settings-bottom">
      <button type="button" className="settings-reset dialog-btn" disabled={!changed} onClick={reset}><Icon name="restore" />{t('恢复默认阅读设置')}</button>
    </div>
  </>;
}

export function General({ hints }: PageProps) {
  const startup = useStore(startupStore);
  const [quiet, setQuiet] = useOption('quietNotices');
  const unavailable = startup.ready && !startup.available;
  const [changing, setChanging] = useState(false);
  const languageButton = useRef<HTMLButtonElement>(null);
  const languageName = LANGUAGES[language as keyof typeof LANGUAGES];
  const languageMenu = usePopoverOwner('settings-language');
  const changeLanguage = (value: string) => {
    if (changing || value === language) return;
    setChanging(true);
    void switchLanguage(value).catch(error => { setChanging(false); toast(error.message, { tone: 'error' }); });
  };
  const selectLanguage = () => openMenu(languageButton.current!, Object.entries(LANGUAGES).map(([code, name]) => ({
    label: name, check: code === language, onSelect: () => changeLanguage(code),
  })), { ownerKey: 'settings-language', placement: 'bottom-end', className: 'menu-select' });
  return <>
    <div className="setting-group">
      <h3>{t('界面')}</h3>
      <Row field="language" label={t('界面语言')} hint={hints.language}>
        <button ref={languageButton} className={'setting-select xf-select' + (languageMenu ? ' open' : '')} type="button"
          aria-label={t('界面语言') + ' ' + languageName} aria-haspopup="menu" aria-expanded={languageMenu}
          disabled={changing} onClick={selectLanguage}
          onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); selectLanguage(); } }}>
          <span>{languageName}</span><Icon name="selectArrows" />
        </button>
      </Row>
      <Switch field="quietNotices" label={t('减少通知')} hint={hints.quietNotices} on={quiet} change={setQuiet} />
    </div>
    <div className="setting-group">
      <h3>{t('系统')}</h3>
      {!startup.ready && !startup.busy
        ? <Row field="startup" label={t('开机自启动')} hint={hints.startup}>
          <button className="setting-action dialog-btn" onClick={() => void refreshStartup().catch(error => toast(error.message, { tone: 'error' }))}>{t('重试')}</button>
        </Row>
        : <Switch field="startup" label={t('开机自启动')} hint={hints.startup}
          on={startup.enabled} change={setStartup} busy={startup.busy} disabled={unavailable || !startup.ready} />}
    </div>
    <div className="setting-group settings-keys">
      <h3>{t('常用快捷键')}</h3>
      <Row field="shortcut-settings" label={t('设置')}><kbd>{MOD},</kbd></Row>
      <Row field="shortcut-search" label={t('搜索文档')}><kbd>{MOD}K</kbd></Row>
      <Row field="shortcut-sidebar" label={t('切换侧边栏')}><kbd>{MOD}\</kbd></Row>
    </div>
  </>;
}

export function Editing({ hints }: PageProps) {
  const [frame, setFrame] = useOption('editFrame');
  const [changes, setChanges] = useOption('showChanges');
  const [added, setAdded] = useOption('showChangesAdded');
  const [removed, setRemoved] = useOption('showChangesRemoved');
  const [history, setHistory] = useOption('historyChanges');
  const toggleChanges = async (on: boolean) => {
    if (on || await choose({
      title: t('关闭显示变更？'),
      message: t('已打开的文档如果有待审阅的变更，Gallery 会保留这些修改并结束审阅。'),
      cancelId: 'cancel', focus: 'cancel',
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'off', label: t('保留修改并关闭'), primary: true }],
    }) === 'off') setChanges(on);
  };
  return <>
    <div className="setting-group">
      <h3>{t('编辑预览')}</h3>
      <div className="settings-sample" aria-label={t('编辑预览')}>
        <p className={frame ? 'is-framed' : ''}>
          {t('设计评审安排在')}
          {changes && added && removed && <del>{t('周三')}</del>}
          {changes ? (added ? <ins>{t('周五')}</ins> : t('周三')) : t('周五')}{t('下午。')}
        </p>
      </div>
      <Switch field="editFrame" label={t('显示编辑框')} hint={hints.editFrame} on={frame} change={setFrame} />
    </div>
    <div className="setting-group">
      <h3>{t('Agent 变更')}</h3>
      <Switch field="showChanges" label={t('显示变更')} hint={hints.showChanges} on={changes} change={toggleChanges} />
      <Switch field="showChangesAdded" label={t('标出新增内容')} hint={hints.showChangesAdded} on={added} change={setAdded} disabled={!changes} />
      <Switch field="showChangesRemoved" label={t('标出删除内容')} hint={hints.showChangesRemoved} on={removed} change={setRemoved} disabled={!changes} />
    </div>
    <div className="setting-group">
      <Switch field="historyChanges" label={t('历史版本对比')} hint={hints.historyChanges} on={history} change={setHistory} />
    </div>
  </>;
}

export function Agent({ hints }: PageProps) {
  const editor = useStore(writingDialog);
  const [items, setItems] = useState<PreferencePreview[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [version, refresh] = useState(0);
  useEffect(() => {
    if (editor) return;
    let current = 0;
    const read = async () => {
      const turn = ++current;
      try {
        const response = await preferencePreviews();
        if (turn === current) { setItems(response.items); setError(''); }
      } catch (e) { if (turn === current) setError((e as Error).message); }
    };
    void read();
    const off = onWorkspaceChange(() => void read());
    return () => { ++current; off(); };
  }, [editor, version]);
  const toggle = async (item: PreferencePreview) => {
    if (busy) return;
    setBusy(item.id);
    try {
      const result = await changePreferences({ action: 'enabled', id: item.id, enabled: !item.enabled });
      const next = result.items.find(entry => entry.id === item.id);
      if (next) setItems(old => old?.map(v => v.id === item.id ? { ...v, enabled: next.enabled } : v) ?? null);
    } catch (e) { toast((e as Error).message, { tone: 'error' }); }
    finally { setBusy(''); }
  };
  return <>
    <div className="setting-group">
      <Row field="writing" label={t('写作偏好')} hint={hints.writing}>
        <button className="setting-action dialog-btn" onClick={() => openWritingPreferences()}>{t('编辑偏好')}<Icon name="chevron" /></button>
      </Row>
    </div>
    <div className="setting-group preference-list">
      {error ? <p className="comp-problem" role="alert">{error}
        <button className="dialog-btn" onClick={() => refresh(v => v + 1)}>{t('重试')}</button></p>
        : !items ? <p className="settings-wait" role="status">{t('正在读取…')}</p>
        : !items.length && <p className="settings-wait">{t('还没有写作偏好')}</p>}
      {items?.map(item => <div className="preference-line" key={item.id} role="group" aria-label={item.name}>
        <span className="preference-name">{item.name}</span>
        <button type="button" className="setting-switch" role="switch" aria-label={t('启用偏好：{0}', item.name)}
          aria-checked={item.enabled} aria-busy={busy === item.id} aria-disabled={!!busy} onClick={() => void toggle(item)}>
          <span className={'mi-switch' + (item.enabled ? ' on' : '')}><span /></span>
        </button>
        <p>{item.preview || t('暂无内容')}</p>
        <button type="button" className="dialog-btn" aria-label={t('编辑偏好：{0}', item.name)}
          onClick={() => openWritingPreferences(item.id)}>{t('编辑')}</button>
      </div>)}
    </div>
  </>;
}

export function Skill({ hints }: PageProps) {
  return <div className="setting-group" data-setting="skill" tabIndex={-1}>
      <h3>{t('安装 Skill')}</h3>
      <SkillInstall hint={hints.skill} />
    </div>;
}

const trashIcons = { page: 'board', 'folder-doc': 'fileText', 'folder-dir': 'folderClosed', 'folder-page': 'fileText' } as const;

export function Files({ hints }: PageProps) {
  const { trash, folders } = useStore(workspaceStore);
  const [limit, setLimit] = useTrashLimit();
  const busy = useStore(trashDeleteBusy);
  useEffect(() => {
    const refresh = () => void refreshWorkspace();
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  const hint = limit === '0' ? t('新删除的项目直接移到系统回收站。') : hints.trashLimit;
  return <>
    <div className="setting-group">
      <Row field="trashLimit" label={t('单项保留上限')} hint={hint}>
        <ChoiceGroup label={t('单项保留上限')} value={limit} change={setLimit} options={[
          { id: '10', label: '10 MB' }, { id: '100', label: '100 MB' }, { id: '0', label: t('不保留') },
        ]} />
      </Row>
    </div>
    <div className="setting-group settings-trash" data-setting="trash" tabIndex={-1}>
      {!!trash.length && <div className="trash-head">
        <p>{hints.trash}</p>
        <button className="trash-clear dialog-btn" disabled={busy} onClick={() => void destroyAllTrash()}>{t('清空回收区')}</button>
      </div>}
      {!trash.length ? <div className="settings-empty" role="status">
        <Icon name="trash" /><strong>{t('回收区是空的')}</strong>
        <p>{hints.trash}</p>
      </div> : trash.map(entry => {
        const folder = entry.folder && (folders[entry.folder]?.name ?? entry.folderName);
        const location = [folder, entry.path?.split('/').slice(0, -1).join('/')].filter(Boolean).join('/');
        return <div key={entry.id} className="trash-item" role="group" aria-label={entry.title}>
          <span className="settings-icon"><Icon name={entry.kind === 'folder-file' ? iconOfFile(entry.title) : trashIcons[entry.kind]} /></span>
          <div className="trash-name" data-tip={entry.path} data-tip-delay={600}>
            <span className="t">{entry.title}</span>
            {location && <small className="trash-where">{location}</small>}
          </div>
          <button aria-label={t('恢复')} className="setting-recover dialog-btn" disabled={busy} onClick={() => void restoreReport(entry.id)}>{t('恢复')}</button>
          <button className="icon-btn" aria-label={t('移到系统回收站')} disabled={busy} data-tip={t('移到系统回收站')} onClick={() => void destroyReport(entry.id)}><Icon name="trash" /></button>
        </div>;
      })}
    </div>
  </>;
}

/** 反馈的去处：公开仓库的 Issues（桌面版的「帮助 › 报告问题」也是它） */
const ISSUES_PAGE = 'https://github.com/Heycys/gallery/issues';

export function About({ hints }: PageProps) {
  const version = useStore(updateStore, state => state.version);
  return <div className="settings-about">
    <div className="settings-brand">
      <span>Gallery</span>{version && <small>v{version}</small>}
    </div>
    <UpdateResultView />
    <CopiesView />
    <div className="settings-service" data-setting="connection" tabIndex={-1}>
      <span>{t('本地服务')}</span><span>{hints.connection}</span>
    </div>
    <div className="settings-more">
      <button type="button" className="settings-feedback" data-setting="feedback" data-tip={t('在 GitHub 上提问题或建议')} onClick={() => openOutside(ISSUES_PAGE)}>
        <Icon name="annotate" /><span>{t('问题反馈')}</span>
      </button>
      {/* 入门引导（features/welcome/）：再看一遍，关上设置、从第一页出 */}
      <button type="button" className="settings-welcome" data-setting="welcome" onClick={openWelcome}>
        <Icon name="present" /><span>{t('再看一遍入门引导')}</span>
      </button>
    </div>
  </div>;
}
