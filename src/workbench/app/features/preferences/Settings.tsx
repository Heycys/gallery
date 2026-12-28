import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../../shared/i18n/index.mjs';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { reduceMotion } from '../../lib/motion';
import { useModalFocus } from '../../lib/modalFocus';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { BACKDROPS } from '../../state/imageBackdrop';
import { closeSettings, openSettings, settingsSection, type SettingsSection } from '../../state/settings';
import { holdPeek } from '../../state/sidebar';
import { workspaceStore } from '../../workspace/store';
import { ExtensionSettings, extensionHint } from '../extensions/ExtensionSettings';
import { ComponentSettings } from './ComponentSettings';
import { FileAssocSettings, hasFileAssoc, hasOpenedFiles, openedFilesLabel } from './FileAssoc';
import { Agent, Appearance, Editing, Files, General, Reading, Skill, About, themes, densities, useSettingHints } from './SettingsPages';
import { hasUpdate, updateStore } from './update-check';
import './settings.css';

type Field = [field: string, label: string, option?: string];
type Section = { id: SettingsSection; icon: IconName; name: string; fields: Field[] };
const choices = (field: string, items: readonly { id: string; label: string }[]): Field[] =>
  items.map(({ id, label }) => [field, label, id]);
const sections: Section[] = [
  { id: 'appearance', icon: 'sun', name: t('外观'), fields: [
    ['theme', t('主题')], ...choices('theme', themes),
    ['density', t('列表密度')], ...choices('density', densities), ['width', t('侧栏宽度')], ['width', t('侧边栏')],
    ['motion', t('减少动态效果')], ['motion', t('动画')],
  ] },
  { id: 'general', icon: 'sliders', name: t('常规'), fields: [
    ['language', t('界面语言')], ['quietNotices', t('减少通知')], ['startup', t('开机自启动')], ['shortcut-settings', t('常用快捷键')],
    ['shortcut-search', t('搜索文档')], ['shortcut-sidebar', t('切换侧边栏')],
  ] },
  // 文件关联（桌面版的窗口里才有，FileAssoc.tsx）：每种格式现在的默认应用、Gallery 能不能打开、怎么改；最上面一行是系统交来的文件开在哪
  // （「从资源管理器打开的文件」，0.5.2，外壳有 openedFiles 时）
  ...(hasFileAssoc() || hasOpenedFiles() ? [{ id: 'association', icon: 'link', name: t('文件关联'), fields: [
    ...(hasOpenedFiles() ? [['openedFiles', openedFilesLabel()], ['openedFiles', t('独立小窗口')], ['openedFiles', t('小窗口')]] as Field[] : []),
    ...(hasFileAssoc() ? [['association', t('默认应用')], ['association', t('默认打开方式')], ['association', t('打开方式')], ['association', t('重新检测')]] as Field[] : []),
  ] } as Section] : []),
  { id: 'reading', icon: 'outline', name: t('阅读与预览'), fields: [
    ['outlineCollapsed', t('收起目录')], ['outlineWidth', t('目录宽度')], ['outlineWidth', t('文档目录')],
    ['backdrop', t('图片背景')], ...choices('backdrop', BACKDROPS),
  ] },
  { id: 'editing', icon: 'filePen', name: t('编辑与变更'), fields: [
    ['editFrame', t('显示编辑框')], ['showChanges', t('显示变更')], ['showChangesAdded', t('标出新增内容')],
    ['showChangesRemoved', t('标出删除内容')], ['historyChanges', t('历史版本对比')],
  ] },
  { id: 'agent', icon: 'fileText', name: t('写作偏好'), fields: [['writing', t('编辑偏好')], ['writing', t('写作与 Agent')]] },
  { id: 'components', icon: 'blocks', name: t('组件列表'), fields: [['builtin', t('内置块')], ['newBlocks', t('自动记忆新建偏好')], ['newBlocks', t('新建块的默认样式')], ['custom', t('自定义块')], ['import', t('导入块包')], ['iconTheme', t('文件图标')], ['iconTheme', t('文件图标主题')]] },
  { id: 'extensions', icon: 'puzzle', name: t('扩展列表'), fields: [['install', t('安装扩展')], ['', t('扩展设置')], ['', t('拓展列表')]] },
  { id: 'files', icon: 'trash', name: t('回收区'), fields: [['trashLimit', t('单项保留上限')], ['trash', t('恢复')], ['trash', t('移到系统回收站')], ['trash', t('清空回收区')]] },
  { id: 'skill', icon: 'ai', name: t('安装 Skill'), fields: [['skill', t('安装 Skill')], ['skill', 'Agent Skill']] },
  { id: 'about', icon: 'migInfo', name: t('关于 Gallery'), fields: [
    ['updates', t('检查更新')], ['updates', t('版本更新')], ['updates', t('版本')], ['connection', t('本地服务')], ['feedback', t('问题反馈')], ['feedback', 'GitHub Issues'], ['welcome', t('入门引导')],
  ] },
];
const pages = { appearance: Appearance, general: General, reading: Reading, editing: Editing, agent: Agent, components: ComponentSettings,
  extensions: ExtensionSettings, files: Files, association: FileAssocSettings, skill: Skill, about: About };

function matched(label: string, query: string) {
  const i = label.toLowerCase().indexOf(query);
  return i < 0 ? label : <>{label.slice(0, i)}<mark>{label.slice(i, i + query.length)}</mark>{label.slice(i + query.length)}</>;
}

function matchedExcerpt(text: string, query: string) {
  const at = text.toLowerCase().indexOf(query);
  // Keep late matches visible even in long English descriptions.
  return matched(at > 18 ? '…' + text.slice(at - 12) : text, query);
}

function highlight(target: HTMLElement) {
  const tint = 'rgba(246, 202, 68, .24)';
  target.getAnimations().find(animation => animation.id === 'setting-found')?.cancel();
  const on = { backgroundColor: tint, boxShadow: '0 0 0 5px ' + tint };
  const off = { backgroundColor: 'transparent', boxShadow: '0 0 0 5px transparent' };
  target.animate(reduceMotion() ? [on, on] : [
    off, { ...on, offset: .18 }, { ...on, offset: .48 }, off,
  ], { id: 'setting-found', duration: 1450, easing: 'ease-out' });
}

export function SettingsHost() {
  const section = useStore(settingsSection);
  return section && createPortal(<SettingsWindow section={section} />, document.body);
}

function SettingsWindow({ section }: { section: SettingsSection }) {
  const overlay = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusInRail = useRef(false);
  const [nav, setNav] = useState(false);
  const [candidate, setCandidate] = useState(section);
  const [filter, setFilter] = useState('');
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState<SettingsSection[]>([]);
  const pendingTarget = useRef<MutationObserver | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [componentListKey, setComponentListKey] = useState(0);
  const newer = useStore(updateStore, u => hasUpdate(u.result));
  const count = useStore(workspaceStore, ws => ws.trash.length);
  const page = sections.find(s => s.id === section)!;
  const Page = pages[section];
  const hints = useSettingHints();
  const descriptions: Record<string, string> = { ...hints, install: extensionHint };
  const query = filter.trim().toLowerCase();
  const hits = query ? sections.flatMap(group => {
    const labels: Field[] = [['', group.name], ...group.fields];
    const found = new Set<string>();
    // Prefer an exact label/choice match to the explanation of the same field.
    // Hidden categories are searchable without opening them or fetching their contents.
    const collect = (byHint: boolean) => labels.flatMap(([field, label, option]) => {
      const hint = descriptions[field] ?? '';
      if (found.has(field) || !(byHint ? hint : label).toLowerCase().includes(query)) return [];
      found.add(field);
      return [{ group, field, label, option: byHint ? undefined : option, hint, more: 0 }];
    });
    const matches = [...collect(false), ...collect(true)];
    const limit = matches[0]?.label === group.name ? 4 : 3;
    if (matches.length <= limit || expanded.includes(group.id)) return matches;
    return [...matches.slice(0, limit), { ...matches[limit], more: matches.length - limit }];
  }) : [];
  const activeIndex = Math.max(0, Math.min(index, hits.length - 1));
  const currentTab = () => dialog.current?.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
  const compact = () => window.matchMedia('(max-width: 680px)').matches;
  const mobileBack = () => dialog.current?.querySelector<HTMLButtonElement>('.settings-back');
  const clear = () => { setFilter(''); setIndex(0); setExpanded([]); };
  useEffect(() => () => pendingTarget.current?.disconnect(), []);
  // Wait for the new controls to mount, but never take focus back from the
  // browser, a different field or another dialog in the meantime.
  const afterPaneChange = (focus: () => void) => {
    const previous = document.activeElement;
    requestAnimationFrame(() => {
      if (!dialog.current || !document.hasFocus()) return;
      if (document.activeElement === previous || document.activeElement === document.body) focus();
    });
  };
  const showNav = () => {
    setCandidate(section);
    setNav(true);
    afterPaneChange(() => currentTab()?.focus());
  };
  const choose = (id: SettingsSection, field?: string, option?: string) => {
    pendingTarget.current?.disconnect();
    // A search result for a list heading or Import can also be picked inside a pack.
    if (id === 'components' && body.current?.querySelector('.comp-pack-view')) setComponentListKey(key => key + 1);
    openSettings(id);
    setCandidate(id);
    setNav(false);
    clear();
    afterPaneChange(() => {
      const pane = body.current;
      const locate = () => {
        const target = field && pane?.querySelector<HTMLElement>('[data-setting="' + field + '"]');
        if (!target) return false;
        const selector = option ? '[data-value="' + option + '"]' : 'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), select';
        const control = target.matches('button, .settings-trash') ? target : target.querySelector<HTMLElement>(selector);
        (control ?? target).focus({ preventScroll: true });
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
        highlight(target);
        return true;
      };
      if (locate()) return;
      (compact() ? mobileBack() : currentTab())?.focus();
      if (field && pane && pane.querySelector('[aria-busy=true]')) {
        const previous = document.activeElement;
        const observer = new MutationObserver(() => {
          if (previous !== document.activeElement || !document.hasFocus() || locate() || !pane.querySelector('[aria-busy=true]')) observer.disconnect();
        });
        observer.observe(pane, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] });
        pendingTarget.current = observer;
      }
    });
  };
  const pick = (hit: typeof hits[number]) => {
    if (hit.more) { setExpanded(list => [...list, hit.group.id]); input.current?.focus(); }
    else choose(hit.group.id, hit.field, hit.option);
  };
  useModalFocus(dialog, () => compact() ? mobileBack() : currentTab());
  useDimFadesOut(overlay);
  useEffect(() => holdPeek(), []);
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 680px)');
    // Retain focus and the current query when resizing between split and single pane views.
    const resize = () => {
      const inRail = focusInRail.current;
      setNav(narrow.matches && inRail);
      if (!document.hasFocus() || (document.activeElement !== document.body && !dialog.current?.contains(document.activeElement))) return;
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (!document.hasFocus() || (now !== document.body && now?.getClientRects().length)) return;
        if (inRail) (currentTab() ?? input.current)?.focus();
        else (narrow.matches ? mobileBack() : currentTab() ?? input.current)?.focus();
      });
    };
    narrow.addEventListener('change', resize);
    return () => narrow.removeEventListener('change', resize);
  }, []);
  // Keep one layer throughout navigation. Any confirmation or file picker opened inside it comes first.
  const escape = useRef(closeSettings);
  escape.current = () => {
    if (filter) { clear(); input.current?.focus(); }
    else if (nav && compact()) { setNav(false); afterPaneChange(() => mobileBack()?.focus()); }
    else closeSettings();
  };
  useLayoutEffect(() => pushLayer(() => escape.current()), []);
  useLayoutEffect(() => { setScrolled(false); }, [section]);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('.settings-hits [aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, query, expanded]);
  const onNav = (e: KeyboardEvent) => {
    const from = sections.findIndex(s => s.id === (e.target as HTMLElement).dataset.settingsTab);
    if (from < 0) return;
    const target = ({ ArrowUp: from - 1, ArrowDown: from + 1, Home: 0, End: sections.length - 1 } as Record<string, number>)[e.key];
    if (target === undefined || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    focusInRail.current = true;
    const next = sections[(target + sections.length) % sections.length];
    if (compact()) {
      setCandidate(next.id);
      dialog.current?.querySelector<HTMLElement>('[data-settings-tab="' + next.id + '"]')?.focus();
    } else choose(next.id);
  };
  const onSearch = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' && !query) { e.preventDefault(); currentTab()?.focus(); return; }
    if (!hits.length) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex(i => (i + (e.key === 'ArrowUp' ? -1 : 1) + hits.length) % hits.length);
    }
    if (e.key === 'Enter') { e.preventDefault(); const hit = hits[activeIndex]; if (hit) pick(hit); }
  };
  return (
    <div ref={overlay} className="modal settings-overlay" onPointerDown={e => { if (e.target === e.currentTarget) closeSettings(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-label={t('设置')} className={cls('settings-shell', nav && 'show-nav')}
        onPointerDownCapture={e => { if (filter && !(e.target as Element).closest('.settings-search, .settings-hits')) clear(); }}
        onFocusCapture={e => {
          // A pointer selects the page. Only keep the rail open for keyboard navigation or search.
          focusInRail.current = e.target.matches('[data-settings-tab]')
            ? e.target.matches(':focus-visible') : !!e.target.closest('.settings-rail');
        }}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault(); setNav(compact());
            afterPaneChange(() => { input.current?.focus(); input.current?.select(); });
          }
        }}>
        <div className="settings-rail">
          <div className="settings-heading"><h2>{t('设置')}</h2><CloseButton /></div>
          <div className="settings-search">
            <Icon name="search" />
            <input ref={input} type="text" inputMode="search" role="combobox" autoComplete="off" spellCheck={false}
              aria-label={t('搜索设置')} placeholder={t('搜索设置')} aria-expanded={!!query} aria-autocomplete="list"
              aria-controls={query ? 'settings-results' : undefined} aria-activedescendant={hits.length ? 'setting-hit-' + activeIndex : undefined}
              value={filter} onChange={e => { setFilter(e.target.value); setIndex(0); setExpanded([]); }}
              onKeyDown={e => { if (e.key === 'Tab' && filter) clear(); else onSearch(e); }} />
            {filter && <button type="button" aria-label={t('清除搜索')} onClick={() => { clear(); input.current?.focus(); }}><Icon name="close" /></button>}
          </div>
          {query &&
            <div className="settings-hits" id="settings-results" role="listbox" aria-label={t('搜索设置')}>
              {sections.map(group => {
                const start = hits.findIndex(h => h.group === group);
                if (start < 0) return null;
                return <div key={group.id} role="group" aria-label={group.name}>
                  {hits[start].label !== group.name && <div className="hit-group"><Icon name={group.icon} />{group.name}</div>}
                  {hits.filter(h => h.group === group).map((hit, offset) => {
                    const i = start + offset;
                    const heading = hit.label === group.name;
                    return <button type="button" key={hit.field + hit.label} role="option" id={'setting-hit-' + i}
                      className={cls(heading && 'hit-group', !!hit.more && 'hit-more')}
                      tabIndex={-1} aria-selected={activeIndex === i} onMouseMove={() => setIndex(i)}
                      onMouseDown={e => e.preventDefault()} onClick={() => pick(hit)}>
                      {heading && <Icon name={group.icon} />}
                      <span>{hit.more ? t('另有 {0} 项', hit.more) : matched(hit.label, query)}</span>
                      {!hit.more && hit.hint && <small>{matchedExcerpt(hit.hint, query)}</small>}
                    </button>;
                  })}
                </div>;
              })}
              {!hits.length && <p className="settings-none" role="status">{t('没有匹配的设置')}</p>}
            </div>}
            <div className="settings-tabs" role="tablist" aria-label={t('设置')} aria-orientation="vertical" onKeyDown={onNav}>
              {sections.map(s => <button key={s.id} id={'settings-tab-' + s.id} type="button" role="tab"
                data-settings-tab={s.id} aria-controls="settings-page" aria-selected={section === s.id}
                tabIndex={(nav ? candidate : section) === s.id ? 0 : -1} onClick={e => {
                  focusInRail.current = e.detail === 0;
                  choose(s.id);
                }}>
                <span className="settings-icon"><Icon name={s.icon} /></span>
                <span>{s.name}</span>
                {s.id === 'files' && !!count && <small>{count}</small>}
                {s.id === 'about' && newer && <span className="ws-dot update" aria-label={t('有新版本')} />}
              </button>)}
            </div>
        </div>
        <section id="settings-page" role="tabpanel" aria-label={page.name} className="settings-page">
          <div className={cls('settings-heading', scrolled && 'scrolled')}>
            <button type="button" className="settings-back" onClick={showNav} aria-label={t('设置分类')}>
              <Icon name="chevronLeft" /><span className="settings-back-label">{t('设置')}</span>
            </button>
            <h2>{page.name}</h2><CloseButton />
          </div>
          <div key={section} ref={body} className="settings-scroll" onScroll={e => setScrolled(e.currentTarget.scrollTop > 1)}>
            <Page key={componentListKey} hints={hints} />
          </div>
        </section>
      </div>
    </div>
  );
}

function CloseButton() {
  return <button type="button" className="icon-btn settings-close" aria-label={t('关闭')} data-tip={t('关闭')} data-sub="Esc" onClick={closeSettings}><Icon name="close" /></button>;
}
