import { useEffect } from 'react';
import { closeTopLayer } from './lib/layers';
import { openSettings, settingsSection } from './state/settings';
import { closePopover } from './components/Popover';
import { saveReport } from './session/guard';
import { can, sessionStore } from './session/sessionStore';
import { toggleSidebar } from './state/sidebar';
import { openQuickOpenToSide, toggleQuickOpen, toggleSearch } from './features/search/SearchModal';
import { pressAnnotate } from './features/annotate/annotate';
import { splitStore } from './state/split';
import { focusSide } from './state/splitNav';
import { desktopWindow } from './state/tabOpen';

/**
 * 工作台的全局快捷键（焦点在工作台时）：
 * - Ctrl/⌘ + \  收起 / 展开侧栏（不带 Shift、Alt：Ctrl/⌘ + Shift + \ 是向右分屏，Ctrl/⌘ + Alt + \ 是编辑器的清除格式）
 * - Ctrl/⌘ + Shift + \  向右分屏…（分屏 SV5：快速打开选一个文件开在右侧；桌面版、浏览器版都有，不是浏览器的键；桌面版的菜单先拿这个键，这里是外壳没拿到时的后备）
 * - Ctrl/⌘ + 1、2  聚焦左侧、右侧（只在桌面版、分屏时，同上的后备；浏览器里它们换浏览器的标签页，不拿：用户 2026-12-17 第 46 条，Ctrl/⌘+T、W、Tab 同样不拿）
 * - Ctrl/⌘ + K  搜索报告
 * - Ctrl/⌘ + P  快速打开（只在桌面版：浏览器里 Ctrl+P 是浏览器的打印；桌面版的菜单先拿这个键，这里是外壳没拿到时的后备）
 * - Ctrl/⌘ + S  立即保存当前报告还在等的修改（报告页本来就会自动保存）
 * - Ctrl/⌘ + Alt + M  打开或关上批注列表，等于点一下批注按钮（打开着的报告能批注时；焦点在报告页里、有东西可批注时报告页自己用它）
 * - Esc         关闭最上层浮层
 * 焦点在报告 iframe 里时，按键归报告页；Ctrl+\ 和 Ctrl+K（桌面版里还有 Ctrl+P）由报告页按会话协议转回来（见 ReportView 的 KEYS）。
 */
export function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.defaultPrevented || e.isComposing) return;
      if (settingsSection.get()) {
        if (e.key === 'Escape' && closeTopLayer()) e.preventDefault();
        if (mod && (e.key === ',' || e.key.toLowerCase() === 'k')) e.preventDefault();
        return;
      }
      if (mod && !e.altKey && !e.shiftKey && e.key === ',' && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault();
        closePopover();
        openSettings();
        return;
      }
      const backslash = e.key === '\\' || e.code === 'Backslash';
      if (mod && backslash && e.shiftKey && !e.altKey) {
        e.preventDefault();
        openQuickOpenToSide();
        return;
      }
      if (mod && backslash && !e.shiftKey && !e.altKey) { e.preventDefault(); toggleSidebar(); return; }
      if (mod && !e.shiftKey && !e.altKey && (e.code === 'Digit1' || e.code === 'Digit2') && desktopWindow() && splitStore.get().other) { e.preventDefault(); focusSide(e.code === 'Digit1' ? 'left' : 'right'); return; }
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); toggleSearch(); return; }
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p' && desktopWindow()) { e.preventDefault(); toggleQuickOpen(); return; }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (can('save', sessionStore.get())) void saveReport();
        return;
      }
      if (mod && e.altKey && !e.shiftKey && e.code === 'KeyM') {
        if (can('annotate', sessionStore.get())) { e.preventDefault(); pressAnnotate(); }
        return;
      }
      if (e.key === 'Escape' && closeTopLayer()) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
