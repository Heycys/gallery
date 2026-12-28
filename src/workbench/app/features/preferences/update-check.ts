import { createStore } from '../../lib/store';

/**
 * 设置 › 安装 Skill… 和 检查更新… 读的东西（桌面版计划 1.3、1.4、D4；docs/workbench.md「Install Skill and Check for updates」）：
 * - 这是哪个 Gallery：GET /__gallery/about（服务的版本、分发方式、这台电脑上能跑的 gallery 命令）；
 * - 有没有新版本：桌面版的窗口里问外壳（window.galleryDesktop.checkUpdates：主进程用 Electron 的 net.fetch 经系统代理查 GitHub，
 *   比的是外壳自己的版本，desktop/main/updates.cjs）；没有这个接口的（浏览器、外壳旧）问服务（GET /__gallery/updates，npm 的源、
 *   GitHub 或者不查，src/server/update-check.mjs）。两边答的是同一个形状（UpdateResult）。
 * 后台查（可自动更新的桌面版由外壳准备安装包）：工作台打开时一次，前台停留或回到这个标签页时最多一小时一次；真去问网络的
 * 通常一天一次，网络失败或尚无安装包时可提前重试，由答的那一边记着（服务：npm 的是 gallery --version 也用的缓存 update-check.json，GitHub 的记在内存里；外壳：userData/update-check.json）。
 */

export type Distribution = 'desktop' | 'npm' | 'npx' | 'dev';
export interface About {
  ok: boolean;
  version: string;
  distribution: Distribution;
  platform: string;
  arch: string;
  command: string;
  updates: { source: 'github' | 'npm' | 'none'; off: boolean };
}
export type UpdateState = 'newer' | 'noInstaller' | 'latest' | 'npx' | 'dev' | 'offline' | 'refused' | 'unknown' | 'off';
export interface UpdateResult {
  ok: boolean;
  source: 'github' | 'npm' | 'none';
  distribution: Distribution;
  /** 比的是哪个版本：桌面版的窗口里是外壳的，别处是服务的 */
  version: string;
  platform: string;
  arch: string;
  state: UpdateState;
  latest: string | null;
  /** npm 有新版本时：升级的命令 */
  command: string | null;
  /** 桌面版有新版本、也有本平台的安装包时：它的下载地址、名字、大小 */
  download: string | null;
  installer: string | null;
  size: number | null;
  /** 更新说明（那一版的发布页） */
  page: string | null;
  /** GitHub 的接口不让查、改从发布页查到的：没有安装包的校验值，应用内装不了，只能手动下载 */
  via?: 'page';
}

/** 预加载给的桌面接口（desktop/preload.cjs，D1）：只用里面有的函数，没有就照浏览器的做法（计划 1.2：工作台可能比外壳新） */
export interface UpdateInstall {
  phase: 'idle' | 'manual' | 'downloading' | 'ready' | 'restarting' | 'error';
  latest?: string;
  percent?: number;
  /** 0.5.5 起的外壳：下载了多少、一共多大（字节），照现在的速度要等很久 */
  bytes?: number;
  size?: number;
  slow?: boolean;
  /** 下载完了，macOS 正在检查（0.5.5 起） */
  checking?: boolean;
  reason?: string;
}
interface DesktopApi {
  apiVersion?: number;
  version?: string;
  platform?: string;
  arch?: string;
  skillCommand?: () => Promise<string | null>;
  checkUpdates?: (options?: { now?: boolean }) => Promise<UpdateResult>;
  installUpdate?: (action: 'status' | 'download' | 'install', latest?: string) => Promise<UpdateInstall>;
  openExternal?: (url: string) => Promise<unknown> | unknown;
}
export const desktopApi = (): DesktopApi | null => {
  const api = (window as Window & { galleryDesktop?: DesktopApi }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};

let aboutAsked: Promise<About> | null = null;
/** GET /__gallery/about：答过一次就记着（服务换了版本时工作台会重新载入）；失败的不记，下次再问 */
export function readAbout(): Promise<About> {
  aboutAsked ??= fetch('/__gallery/about').then(async response => {
    if (!response.ok) throw new Error(String(response.status));
    return (await response.json()) as About;
  });
  aboutAsked.catch(() => { aboutAsked = null; });
  return aboutAsked;
}

const shaped = (value: unknown): value is UpdateResult => Boolean(value) && typeof value === 'object' && typeof (value as UpdateResult).state === 'string' && (value as UpdateResult).ok === true;

/** 问一次有没有新版本：now 是点了「检查更新…」（马上去问网络），否则是后台的（答记着的）。问不到当成没连上 */
export async function checkUpdates({ now = false }: { now?: boolean } = {}): Promise<UpdateResult> {
  const desktop = desktopApi();
  if (typeof desktop?.checkUpdates === 'function') {
    const answer = await Promise.resolve(desktop.checkUpdates({ now })).catch(() => null);
    if (shaped(answer)) return answer;
  }
  const response = await fetch(`/__gallery/updates${now ? '?now=1' : ''}`);
  const answer = await response.json().catch(() => null);
  if (!response.ok || !shaped(answer)) throw new Error(String(response.status));
  return answer;
}

/** 设置入口和关于页面共享已查到的结果。 */
export const updateStore = createStore<{ result: UpdateResult | null; version: string | null }>({ result: null, version: null });
/** 有可以装的新版本：桌面版有本平台的安装包，npm 有新版本 */
export const hasUpdate = (result: UpdateResult | null) => result?.state === 'newer';

// The shell owns one installer for all windows. Keep observing it after Settings
// closes, including a quit cancelled by the normal unsaved-edits check.
export const installStore = createStore<UpdateInstall | null>(null);
let serial = 0;
let acting = false;
export async function requestInstall(action: 'status' | 'download' | 'install', latest?: string) {
  const native = desktopApi()?.installUpdate;
  if (!native) { installStore.set(null); return null; }
  if (acting) return installStore.get();
  const mine = ++serial;
  acting = action !== 'status';
  let next: UpdateInstall;
  try { next = await native(action, latest); }
  catch { next = { phase: 'error', reason: 'network', latest }; }
  if (mine === serial) {
    acting = false;
    installStore.set(next);
  }
  return installStore.get();
}

/** 「检查更新…」右边写的版本：桌面版的窗口里是外壳的，别处是服务的 */
export const currentVersion = (about: About | null) => desktopApi()?.version ?? about?.version ?? null;

const HOUR = 60 * 60 * 1000;
let lastBackground = 0;
let generation = 0;
/** 后台查一次（最多一小时一次；GALLERY_NO_UPDATE_CHECK、CI 关掉的不查），结果放进 updateStore */
export async function backgroundCheck({ force = false }: { force?: boolean } = {}) {
  if (!force && Date.now() - lastBackground < HOUR) {
    await requestInstall('status');
    return;
  }
  lastBackground = Date.now();
  const mine = ++generation;
  let result: UpdateResult | undefined;
  try {
    const about = await readAbout();
    updateStore.set(state => ({ ...state, version: currentVersion(about) }));
    // Another startup effect (StrictMode) or an explicit check already took over.
    if (mine !== generation || (about.updates.off && !desktopApi()?.checkUpdates)) return;
    result = await checkUpdates();
  } catch {
    // A local installer can still be ready even with the service or feed offline.
  }
  // The shell may already be downloading. Read its status before exposing the
  // new result so the manual fallback never flashes while a download starts.
  await requestInstall('status');
  if (result && mine === generation) updateStore.set(state => ({ ...state, result }));
}

/** 手动检查优先于尚未返回的后台检查。 */
export const noteResult = (result: UpdateResult) => {
  generation++;
  updateStore.set(state => ({ ...state, result }));
};

/** 长时间在前台也检查本地缓存。联网频率由桌面外壳或服务的缓存控制。 */
export function followUpdateCheck(): () => void {
  let poll: number | undefined;
  const status = () => {
    if (document.visibilityState === 'visible') void requestInstall('status');
  };
  const schedule = () => {
    window.clearTimeout(poll);
    const phase = installStore.get()?.phase;
    if (phase === 'downloading' || phase === 'restarting') poll = window.setTimeout(status, 600);
  };
  const unsubscribe = installStore.subscribe(schedule);
  void backgroundCheck({ force: true });
  const onVisible = () => { if (document.visibilityState === 'visible') void backgroundCheck(); };
  window.addEventListener('focus', status);
  document.addEventListener('visibilitychange', onVisible);
  const timer = window.setInterval(onVisible, HOUR);
  return () => {
    unsubscribe();
    window.clearTimeout(poll);
    window.removeEventListener('focus', status);
    document.removeEventListener('visibilitychange', onVisible);
    window.clearInterval(timer);
  };
}

/** 在系统浏览器里打开一个地址：桌面版交给外壳（openExternal），浏览器里开一个新标签页 */
export function openOutside(url: string) {
  const desktop = desktopApi();
  if (typeof desktop?.openExternal === 'function') {
    void Promise.resolve(desktop.openExternal(url)).catch(() => window.open(url, '_blank', 'noopener,noreferrer'));
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
