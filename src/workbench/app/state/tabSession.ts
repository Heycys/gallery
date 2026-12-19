import { NEW_KEYS } from '../../../shared/renamed-storage.mjs';
import { workspaceStore } from '../workspace/store';
import { holdForTabs, openAddress, restoreTabs } from './navigation';
import { savedSplit, splitStore } from './split';
import { docTabs, tabsStore, type SavedTabs } from './tabs';

/**
 * 窗口的标签留到下一次（TB8；docs/workbench.md「Tabs kept across a restart」，docs/desktop.md「Tabs kept across a restart」）：
 * - 标签一变、窗口的地址一变（约 0.4 秒合成一次）：标签的样子（state/tabs.ts serialize：种类、键、视图、标题、离开时的位置，最多 50 个、256 KB）
 *   写进这个窗口的 sessionStorage（NEW_KEYS.tabs），再交给外壳（galleryDesktop.saveTabs）：外壳只收工作台自己的页面给的，规范化以后整份写进
 *   数据文件夹的 desktop/session.json，一个窗口一份；页面离开时（重新载入、关窗口）当场再写一次；
 * - 页面载入：重新载入（Ctrl+R、F5：导航的种类是 reload；浏览器的后退、前进回到这一页 back_forward 也算）从 sessionStorage 恢复；别的（应用重启、后台服务回来以后外壳重新载入它）问外壳要
 *   （galleryDesktop.takeTabs：外壳自己载入的页面才给，别的给 null），问的时候地址先不打开（navigation.ts holdForTabs，最多 1.5 秒）。
 *   恢复只换标签（另发 id），活动的那一页照它自己的规矩开（地址就是它的，外壳载入的就是活动标签的地址：先只载它，别的标签点到时才载）；
 *   别的标签记着的位置不过期，换过去时回到那里；文件不在了的标签变灰（state/tabFiles.ts、TabMissing.tsx）；
 * - 外壳从系统打开的文件（文件 › 打开文件…、第二次启动、拖进窗口、Finder）：外壳把工作台的地址交过来（galleryDesktop.onOpenAddress），
 *   在新标签里打开、开着的换过去（navigation.ts openAddress）；几个文件一起打开时都进这个窗口的标签。
 * - 分屏（docs/workbench.md「Split view」）跟着标签一起存（SavedTabs 可选的 split：另一栏的标签、左右、比例），恢复时两栏都载入（navigation.ts restoreTabs）；
 *   比工作台旧的主进程读不出它时丢掉，恢复成单栏。
 * 浏览器版（用户 2026-12-17 第 47 条：刷新恢复本来就写进了 sessionStorage）没有外壳：标签、分屏照样写进这个浏览器标签页的 sessionStorage，重新载入时恢复；
 * 关掉浏览器标签页、另开一个的不恢复（sessionStorage 跟着浏览器标签页走），也没有系统打开的文件。外壳没有这几个函数（比工作台旧的桌面版）时也照这样：
 * 重启只开一个标签，打开的文件换掉窗口的地址
 */

interface TabShell {
  saveTabs?: (saved: SavedTabs | null) => boolean;
  takeTabs?: () => Promise<unknown>;
  onOpenAddress?: (handler: (address: string) => void) => () => void;
}

const KEY = NEW_KEYS.tabs;
/** 标签、地址变了以后多久交一次（毫秒） */
const SAVE_AFTER = 400;

const shell = (): TabShell | null => {
  const api = (window as Window & { galleryDesktop?: TabShell }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};

/** 这一次载入是不是重新载入（Ctrl+R、F5、location.reload），或浏览器的后退、前进回到这一页（浏览器版：去了别的网站再后退回来，页面不在往返缓存里时重新载入） */
function reloaded() {
  try {
    const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return entry?.type === 'reload' || entry?.type === 'back_forward';
  } catch {
    return false;
  }
}

function readStored(): unknown {
  try {
    const text = sessionStorage.getItem(KEY);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** 问外壳要的标签等完（最多 HOLD 毫秒） */
let restoring: Promise<unknown> = Promise.resolve();
const HOLD = 1500;

/** 工作台准备好了（列表读到、恢复的标签等完）以后 */
async function whenReady(): Promise<void> {
  await restoring;
  if (workspaceStore.get().status === 'ready') return;
  return new Promise(resolve => {
    const stop = workspaceStore.subscribe(() => {
      if (workspaceStore.get().status !== 'ready') return;
      stop();
      resolve();
    });
  });
}

let started = false;

/** 恢复标签、标签变了就留下（桌面版、浏览器版都是），桌面版再把外壳打开的文件开成标签（App 渲染之前，main.tsx） */
export function startTabSession() {
  if (started) return;
  started = true;
  const api = shell();

  // 恢复：重新载入的从这个窗口的 sessionStorage，别的问外壳
  const stored = reloaded() ? readStored() : null;
  if (stored) restoreTabs(stored);
  else if (typeof api?.takeTabs === 'function') {
    let asked: Promise<unknown>;
    try { asked = Promise.resolve(api.takeTabs()); } catch { asked = Promise.resolve(null); }
    const restored = asked.then(saved => { if (saved) restoreTabs(saved); }, () => {});
    restoring = Promise.race([restored, new Promise(resolve => setTimeout(resolve, HOLD))]);
    holdForTabs(restored);
  }

  // 留下：标签、窗口的地址变了（pushState、replaceState 也算：Navigation API 的 currententrychange）以后合成一次
  let timer = 0;
  let last = '';
  const save = () => {
    window.clearTimeout(timer);
    timer = 0;
    const saved = docTabs.serialize(savedSplit(splitStore.get(), tabsStore.get()));
    const text = saved ? JSON.stringify(saved) : '';
    try {
      if (text) sessionStorage.setItem(KEY, text);
      else sessionStorage.removeItem(KEY);
    } catch { /* 存储满了、被禁用：外壳那一份照交 */ }
    if (!saved || typeof api?.saveTabs !== 'function') return;
    // 一样的不再交（地址变了、标签没变时外壳自己从窗口读地址），外壳那边的地址照样跟着窗口
    const shown = `${text}\n${location.hash}`;
    if (shown === last) return;
    last = shown;
    try { api.saveTabs(saved); } catch { /* 外壳不认：下一次重启只开一个标签 */ }
  };
  const soon = () => { if (!timer) timer = window.setTimeout(save, SAVE_AFTER); };
  docTabs.store.subscribe(soon);
  splitStore.subscribe(soon);
  window.addEventListener('hashchange', soon);
  (window as Window & { navigation?: EventTarget }).navigation?.addEventListener?.('currententrychange', soon);
  // 页面要走了（重新载入、关窗口）：当场写一次
  window.addEventListener('pagehide', () => { if (timer) save(); });

  // 外壳从系统打开的文件：等工作台准备好（恢复的标签也等完）再开成标签，一个打开完再开下一个（几个一起来时都要开：
  // 一个接一个的打开里后来的会作废先前的那个，navigation.ts openPage）
  if (typeof api?.onOpenAddress === 'function') {
    let queue: Promise<unknown> = Promise.resolve();
    try {
      api.onOpenAddress(address => {
        queue = queue.then(whenReady).then(() => openAddress(String(address))).catch(() => {});
      });
    } catch { /* 外壳不认：打开的文件照旧换掉窗口的地址 */ }
  }
}
