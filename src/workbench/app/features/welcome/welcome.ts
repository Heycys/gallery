import { createStore } from '../../lib/store';
import { closeSettings } from '../../state/settings';
import { markWelcome, welcomeFacts } from '../../workspace/api';
import { workspaceStore } from '../../workspace/store';
import { miniWindow, waitingWindow } from '../../windowKind';

/**
 * 入门引导（0.5.0，用户 2026-12-19；docs/workbench.md「The welcome tour」）：工作台正中的一张卡片，四页，左右翻。
 * 每台电脑出一次：0.5.0 及以后的工作台第一次打开时，新装的和升级上来的一样。看过没有记在数据文件夹（服务端，shared/welcome.mjs：
 * hints.json 的 welcomeTour，带引导的版本），同一台电脑上网页版和桌面版只出一次；以后的版本把引导的版本加一就能再出一次。
 * 怎么关都算看过了（×、Esc、最后一页的「开始使用」）。设置 › 关于 Gallery 里可以再看一遍（openWelcome）。
 * 不出的地方：别人的框里（嵌入宿主的面板）、单独查看一个文件的窗口（#~pv-…）、演示（?present）、桌面版的小窗口（windowKind.ts：系统交来的文件，
 * 快速看一眼的地方；不记成看过，留给主窗口）、外壳为拖出来的标签备着的窗口（waitingWindow）；沙盒、GALLERY_NO_WELCOME（测试）由服务说不出。
 */
export const welcomeStore = createStore<{ open: boolean; version: number | null; opened: number }>({ open: false, version: null, opened: 0 });

/** 这个页面里不出引导：在别人的框里，单独查看一个文件（#~pv-），带着 ?present 来演示，桌面版的小窗口、为拖出来的标签备着的窗口 */
export function elsewhere(): boolean {
  if (miniWindow() || waitingWindow()) return true;
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  return location.hash.startsWith('#~pv-') || new URLSearchParams(location.search).has('present');
}

/** 侧栏读好了（工作台画出来了）再出：没连上服务就不出 */
export function workbenchDrawn(): Promise<boolean> {
  return new Promise(resolve => {
    const look = () => {
      const { status } = workspaceStore.get();
      if (status === 'loading') return false;
      stop();
      resolve(status === 'ready');
      return true;
    };
    const stop = workspaceStore.subscribe(() => { look(); });
    look();
  });
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** 别的对话框开着（迁移卡片、设置、搜索……）：等它关上再出，不叠两层 */
async function noOtherDialog(cancelled: () => boolean): Promise<boolean> {
  while (!cancelled()) {
    if (!document.querySelector('[aria-modal="true"], .modal')) return true;
    await sleep(600);
  }
  return false;
}

/** 工作台打开时（App.tsx）：问服务要不要出，要的话等工作台画出来、停一下再出。返回的函数取消还没出的 */
export function followWelcome(): () => void {
  let cancelled = false;
  if (elsewhere()) return () => {};
  void (async () => {
    const facts = await welcomeFacts().catch(() => null);
    if (!facts?.show || cancelled) return;
    if (!(await workbenchDrawn()) || cancelled) return;
    // 先让读者看见工作台一眼，再淡入卡片；别的对话框开着就等它关上
    await sleep(450);
    if (!(await noOtherDialog(() => cancelled)) || elsewhere() || welcomeStore.get().open) return;
    welcomeStore.set(state => ({ open: true, version: facts.version, opened: state.opened + 1 }));
  })();
  return () => { cancelled = true; };
}

/** 设置 › 关于 Gallery 的「再看一遍」：关上设置，从第一页出 */
export function openWelcome() {
  closeSettings();
  welcomeStore.set(state => ({ open: true, version: state.version, opened: state.opened + 1 }));
}

/** 关上（×、Esc、「开始使用」）：记成看过了；记不下（服务没连上）也关，下次打开工作台再出 */
export function closeWelcome() {
  const { open, version } = welcomeStore.get();
  if (!open) return;
  welcomeStore.set(state => ({ ...state, open: false }));
  void markWelcome(version ?? undefined).catch(() => {});
}
