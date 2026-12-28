import { preference, trashLimitMB, type PREFERENCES } from '../../../../shared/preferences.mjs';
import { language } from '../../../../shared/i18n/index.mjs';
import { motionStore, setReduceMotion } from '../../lib/motion';
import { backdropStore, pickBackdrop, type Backdrop } from '../../state/imageBackdrop';
import { setSidebarDensity, setSidebarWidth, sidebarStore, type SidebarDensity } from '../../state/sidebar';
import { desktopWindow } from '../../state/tabOpen';
import { setTheme, themeStore, type Theme } from '../../state/theme';
import * as api from '../../workspace/api';
import { switchLanguage } from '../../workspace/commands';
import { changePreference, outline } from './SettingControls';

/**
 * 只存在这个浏览器（或桌面版窗口）里的设置，由 gallery settings 改（docs/workbench.md「Settings for an Agent」，词表在 src/shared/window-settings.mjs）：
 * 用户请 Agent 改列表密度、主题这些时，命令告诉服务器，服务器在工作台的事件流上说一声，这一页用「设置」里的开关调的同一批函数改好，
 * 再把改完以后的全部值答回去。别的标签页照 storage 事件自己跟上。换语言要重新载入，所以先答再换。
 */
type Part = { read: () => string; set: (word: string) => void };
type Flag = { [K in keyof typeof PREFERENCES]: (typeof PREFERENCES)[K] extends boolean ? K : never }[keyof typeof PREFERENCES];
const flag = (name: Flag): Part => ({ read: () => (preference(name) ? 'on' : 'off'), set: word => changePreference(name, word === 'on') });
const PARTS: Record<string, Part> = {
  theme: { read: () => themeStore.get().picked ?? 'system', set: word => setTheme(word === 'system' ? null : word as Theme) },
  density: { read: () => sidebarStore.get().density, set: word => setSidebarDensity(word as SidebarDensity) },
  'sidebar-width': { read: () => String(Math.round(sidebarStore.get().width)), set: word => setSidebarWidth(Number(word)) },
  motion: { read: () => (motionStore.get().reduced ? 'on' : 'off'), set: word => setReduceMotion(word === 'on') },
  'outline-collapsed': flag('outlineCollapsed'),
  'outline-width': {
    read: () => String(Math.round(Number(preference('outlineWidth'))) || outline.initial),
    set: word => changePreference('outlineWidth', Number(word) === outline.initial ? 0 : Number(word)),
  },
  backdrop: { read: () => backdropStore.get(), set: word => pickBackdrop(word as Backdrop) },
  language: { read: () => language, set: () => {} },
  'quiet-notices': flag('quietNotices'),
  'edit-frame': flag('editFrame'),
  'show-changes': flag('showChanges'),
  'show-added': flag('showChangesAdded'),
  'show-removed': flag('showChangesRemoved'),
  'history-changes': flag('historyChanges'),
  'remember-blocks': flag('rememberNewBlocks'),
  'trash-limit': { read: () => String(trashLimitMB()), set: word => changePreference('trashLimitMB', Number(word)) },
};

/** App 启动时开始听；返回的函数停下 */
export function followWindowSettings(): () => void {
  return api.onSettingsAsked((id, set) => {
    for (const [key, word] of Object.entries(set)) PARTS[key]?.set(word);
    const values = Object.fromEntries(Object.entries(PARTS).map(([key, part]) => [key, key === 'language' && set.language ? set.language : part.read()]));
    void api.post('window-settings', { answer: id, app: desktopWindow() ? 'desktop' : 'browser', values }).catch(() => {})
      .then(() => (set.language ? switchLanguage(set.language) : undefined)).catch(() => {});
  });
}
