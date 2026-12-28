import { startExtensions } from './features/extensions/runtime';
import { refreshStartup } from './features/preferences/startup';
import { SettingsHost } from './features/preferences/Settings';
import { useEffect } from 'react';
import { DialogHost } from './components/Dialog';
import { PopoverHost } from './components/Popover';
import { toast, ToastHost } from './components/Toast';
import { TooltipHost } from './components/Tooltip';
import { ReportView } from './features/report/ReportView';
import { CollectionMissing, FavoriteMissing } from './features/report/CollectionMissing';
import { SearchModal } from './features/search/SearchModal';
import { TransferHost } from './features/transfer/TransferDialogs';
import { AgentSendHost } from './features/annotate/AgentSend';
import { WritingPreferencesHost } from './features/preferences/WritingPreferences';
import { followCopies } from './features/preferences/copies-state';
import { followUpdateCheck } from './features/preferences/update-check';
import { PresentationHost } from './features/present/Presentation';
import { IsolatedPreviewHost } from './features/isolated/IsolatedPreview';
import { HistoryHost } from './features/history/HistoryDialog';
import { MigrationHost } from './features/migration/MigrationCard';
import { WelcomeHost } from './features/welcome/WelcomeTour';
import { followWelcome } from './features/welcome/welcome';
import { Sidebar } from './features/sidebar/Sidebar';
import { onBarBlankMenu } from './features/topbar/barMenu';
import { useStore } from './lib/store';
import { cls } from './lib/util';
import { anyPending } from './session/panes';
import { useGlobalShortcuts } from './shortcuts';
import { sidebarStore } from './state/sidebar';
import { followUpdates } from './state/updates';
import { followWorkspace } from './workspace/live';
import { followWindowSettings } from './features/preferences/windowSettings';
import { followDesktop } from './desktop';
import { miniWindow } from './windowKind';
import { refreshWorkspace, workspaceStore } from './workspace/store';
import { followLanguage } from './workspace/commands';
import { t } from '../../shared/i18n/index.mjs';

function supportsEditing() {
  const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands;
  if (brands?.length) return brands.some(b => b.brand === 'Chromium');
  const ua = navigator.userAgent;
  if (/\b(Chrome|Chromium|Edg)\//.test(ua)) return true;
  // iPadOS can request a desktop site and identify itself as a Mac.
  return /Macintosh.*Version\/[\d.]+ Safari\//.test(ua) && navigator.maxTouchPoints < 2;
}

/**
 * 工作台布局：侧栏（报告目录）+ 主区（顶栏 + 报告 iframe）；各种浮层挂在最外层。
 * React 只管工作台；报告正文由 iframe 里报告页自己的编辑器管理。
 * 桌面版的小窗口（windowKind.ts，0.5.2）没有侧栏：不画它（连同左边缘浮出的感应条），顶栏照侧栏收起的样子，左头是返回箭头（Topbar.tsx）
 */
export function App() {
  const sb = useStore(sidebarStore);
  const sandbox = useStore(workspaceStore, state => state.sandbox);
  const mini = miniWindow();
  const collapsed = mini || sb.mobile || !sb.expanded;
  useGlobalShortcuts();

  useEffect(() => {
    void refreshWorkspace();
    void refreshStartup().catch(error => toast(error.message, { tone: 'error' }));
    void startExtensions().catch(error => toast(error.message, { tone: 'error' }));
    if (!supportsEditing()) toast(t('这个浏览器里可以阅读。要编辑，请用桌面版 Chrome、Edge 或 macOS 上的 Safari 打开这个地址。'), { duration: 15000 });
    // 回到这个标签页时重新读取报告列表（Agent 可能新建或修改了报告）
    let last = 0;
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 2000) return;
      last = Date.now();
      void refreshWorkspace();
      void refreshStartup().catch(() => {});
    };
    // 关闭 / 刷新工作台时，哪一栏的报告还有修改在等保存就提示（它们也在浏览器的崩溃缓冲里；分屏时两栏都看：anyPending）。
    // 桌面版的窗口里外壳先问过（desktop.ts，关窗口、退出之前请页面交出还在等的修改），这一下只在别的离开（重新载入）时由外壳替它问
    const onBeforeUnload = (e: BeforeUnloadEvent) => { if (anyPending()) e.preventDefault(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('beforeunload', onBeforeUnload);
    // 工作台之外的改动（Agent 的 gallery 命令、别的标签页）：服务器说了就重新读，不用重新载入
    const unfollow = followWorkspace();
    // 别人（Agent）改了别的页面：侧栏里它那一行的蓝点，底部一句提示（state/updates.ts）
    const unfollowUpdates = followUpdates();
    // 设置旁的更新入口。长时间在前台或回到这个标签页时，每小时至多查一次本地缓存。
    const unfollowUpdateCheck = followUpdateCheck();
    // 桌面版和命令行的版本不一样时，设置旁的提醒：文档画出来、浏览器空下来以后问一次（features/preferences/copies-state.ts）
    const unfollowCopies = followCopies();
    // 桌面版的窗口里：关窗口、退出之前先交出还在等的修改；菜单的「新建文档」「添加文件夹…」「检查更新…」（desktop.ts）；浏览器里什么都不做
    const unfollowDesktop = followDesktop();
    // 别的标签页、桌面版的别的窗口换了界面的语言（设置 › 语言）：这一页也照新的语言重新载入（workspace/commands.ts followLanguage）
    const unfollowLanguage = followLanguage();
    // 用户请 Agent 改只存在这个浏览器里的设置（主题、列表密度……）：gallery settings 经服务器请这一页改（features/preferences/windowSettings.ts）
    const unfollowSettings = followWindowSettings();
    // 入门引导：这台电脑上还没看过这一版的，工作台画出来以后在正中出一次（features/welcome/welcome.ts）
    const unfollowWelcome = followWelcome();
    return () => {
      unfollowWelcome();
      unfollowSettings();
      unfollowLanguage();
      unfollowDesktop();
      unfollow();
      unfollowUpdates();
      unfollowUpdateCheck();
      unfollowCopies();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  return (
    <>
      <div className={cls('app', collapsed && 'sb-collapsed', !mini && !sb.mobile && !sb.expanded && 'peekable')}>
        {!mini && <Sidebar />}
        <main className="main" onContextMenu={onBarBlankMenu}>
          {sandbox && <div className="sandbox-banner" title={sandbox}>{t('沙盒')}</div>}
          <ReportView />
          <CollectionMissing />
          <FavoriteMissing />
        </main>
      </div>
      <PopoverHost />
      <SearchModal />
      <TransferHost />
      <AgentSendHost />
      <WritingPreferencesHost />
      <SettingsHost />
      <PresentationHost />
      <IsolatedPreviewHost />
      <HistoryHost />
      <MigrationHost />
      <WelcomeHost />
      <DialogHost />
      <TooltipHost />
      <ToastHost />
    </>
  );
}
