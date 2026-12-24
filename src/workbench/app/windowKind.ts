/**
 * 这个窗口是不是桌面版的小窗口（0.5.2 窗口方案 2.3，docs/workbench.md「The small window」，docs/desktop.md「The small window」）：
 * 外壳在开窗口时定（preload 的 galleryDesktop.windowKind，"main" 或 "mini"，页面改不了），系统交来的文件按设置开在这里
 * （设置 › 文件关联 ›「从资源管理器打开的文件」，FileAssoc.tsx OpenedFiles）。小窗口里没有侧栏、不浮出、不写侧栏的存储（state/sidebar.ts），
 * 侧栏按钮的位置是返回箭头（Topbar.tsx backToMain：把活动标签移到主窗口，state/windowHandoff.ts），不出欢迎卡片（welcome.ts），
 * 不听外壳菜单的「添加文件夹…」（desktop.ts）。
 * 和 tabOpen.ts 的 desktopWindow() 一样每次问；单独一个文件、什么都不引：state/sidebar.ts 在模块载入时就要问（它的初值），
 * 放进 tabOpen.ts 会让 sidebar.ts 和 navigation.ts 互相引用
 */
export function miniWindow(): boolean {
  const api = (window as Window & { galleryDesktop?: { windowKind?: unknown } }).galleryDesktop;
  return Boolean(api && typeof api === 'object' && api.windowKind === 'mini');
}

/**
 * 这个窗口是不是外壳为正在拖出来的标签备着的主窗口（0.5.4，docs/desktop.md「The main window made ready for a tab」）：地址带着 ?waiting=
 * （state/windowHandoff.ts readyNewWindow 给的），看不见，什么都不打开（那篇文档的页面照 # 先在后台载入：early/start.ts），等着外壳把那个标签的地址交来。打开了什么（或没打开成）就把它从地址上去掉
 * （stopWaiting），从此是一个普通的主窗口
 */
export function waitingWindow(): boolean {
  try { return new URLSearchParams(location.search).has('waiting'); } catch { return false; }
}

/** 不再等：从地址上去掉 ?waiting=（别的查询参数、# 照旧） */
export function stopWaiting() {
  try {
    const params = new URLSearchParams(location.search);
    if (!params.has('waiting')) return;
    params.delete('waiting');
    const rest = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  } catch { /* 沙箱环境不支持 */ }
}
