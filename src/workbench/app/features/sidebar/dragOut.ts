import { toast } from '../../components/Toast';
import { bindPane, can, panesShown, paneState } from '../../session/panes';
import { folderPathOf } from '../../workspace/commands';
import { workspaceStore } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 侧栏的一行拖出窗口（0.5.2，用户 2026-12-21：“类似vscode或zed，文件是可以按住移动到别的资源管理器或别的软件，例如聊天软件进行发送的”；
 * docs/workbench.md「Dragging rows out of the window」，docs/desktop.md「Dragging files out」）。窗口里照旧是 useTreeDnd.ts 自己的指针拖动（影子、徽标、
 * 插入线、分屏的蓝框一点不变）；照 Zed：
 * - 桌面版（外壳有 prepareFileDrag、startFileDrag：apiVersion 4）：拖起来那一刻把这几项的完整路径交给外壳核对（只拖得出登记的文件夹里的；
 *   名字像密钥的、点开头的不拖出），指针按着键出了窗口就交给系统，变成带着真实文件的系统拖动（文件夹整个、多选的整批），放进资源管理器、访达、桌面是复制，
 *   放进聊天软件和从资源管理器拖一个文件一样。没松手又拖回这个窗口：认出是自己交出去的那几个文件（listenOwn：个数，松开时比路径），接着算侧栏自己的拖动，
 *   松开照常是移动、插页面块、分屏打开。
 * - 网页版：浏览器带不出这样的文件（只有按下就开始的浏览器拖动，一次一个文件，Chromium 做的聊天软件多半还不接），出了窗口影子淡下去，
 *   在外面松开什么都不改，这个页面里第一次时底部说一句怎么办（webHintOnce）。
 * 这里是和外壳打交道的几样（找外壳、算路径、比路径、认回来的文件、说的话），拖动的状态在 useTreeDnd.ts。
 */

/** 外壳核对的回答：{ id, paths: 核对后的真实路径 } 或 { refused: 原因, name?: 没过的那一项的名字 } */
export type Prepared = { id: string; paths: string[] } | { refused: string; name?: string };
/** 外壳开始系统拖动的回答：Windows 拖动结束才回 ended；macOS 开始就回 started；没开始 refused */
export interface Started { ended?: boolean; started?: boolean; refused?: string }

interface Shell {
  prepareFileDrag?: (paths: string[]) => Promise<Prepared | null>;
  startFileDrag?: (id: string) => Promise<Started | null>;
  pathForFile?: (file: File) => string;
  platform?: string;
}
export interface DragOutShell {
  prepare(paths: string[]): Promise<Prepared | null>;
  start(id: string): Promise<Started | null>;
  /** 拖进来的一个文件在电脑上的路径（外壳的 pathForFile）；拿不到时 "" */
  pathOf(file: File): string;
  platform: string;
}

const desktopApi = (): Shell | null => {
  const api = (window as Window & { galleryDesktop?: Shell }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};

/** 在桌面版的窗口里（外壳新旧都算）：网页版的那句话只在浏览器里说 */
export const isDesktop = () => desktopApi() !== null;

/** 桌面版、外壳有拖出的两个函数时它们的包装；网页版、外壳太旧（服务比外壳新）时 null，照网页版的做法 */
export function dragOutShell(): DragOutShell | null {
  const api = desktopApi();
  if (!api || typeof api.prepareFileDrag !== 'function' || typeof api.startFileDrag !== 'function') return null;
  return {
    prepare: paths => Promise.resolve().then(() => api.prepareFileDrag!(paths)).catch(() => null),
    start: id => Promise.resolve().then(() => api.startFileDrag!(id)).catch(() => null),
    pathOf: file => {
      try {
        return typeof api.pathForFile === 'function' ? api.pathForFile(file) || '' : '';
      } catch {
        return '';
      }
    },
    platform: typeof api.platform === 'string' ? api.platform : '',
  };
}

/** 外壳核对过了 */
export const preparedOk = (answer: Prepared | null | undefined): answer is { id: string; paths: string[] } => Boolean(answer && 'id' in answer && Array.isArray(answer.paths));

/** 一点在不在窗口（页面的可见区域）外面：桌面版的顶栏就是窗口的标题栏，也算里面 */
export const outsideWindow = (x: number, y: number) => x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight;

/** 这次拖动带得出去的东西，useTreeDnd.ts 按拖的是什么给 */
export type OutSource =
  /** 本地文件夹那一栏里的一行（文档、文件夹，「全部文件」里的其他文件）：哪一栏（fp- id）、相对路径 */
  | { kind: 'row'; folder: string; path: string }
  /** 多选的整批：那一栏、每一项的相对路径 */
  | { kind: 'many'; folder: string; paths: Iterable<string> }
  /** 收藏、合集里的一篇：它的条目（~fp-<文件夹 id>/<文件 id>） */
  | { kind: 'entry'; entry: string };

/** 拖出去的那几项在电脑上的完整路径（和它们的行菜单「复制路径」是同一个）；有一项算不出（文件夹没登记、条目还没读到）时 null */
export function outPaths(source: OutSource): string[] | null {
  if (source.kind === 'row') {
    const full = source.path ? folderPathOf(source.folder, source.path) : null;
    return full ? [full] : null;
  }
  if (source.kind === 'many') {
    const all = [...source.paths].map(each => (each ? folderPathOf(source.folder, each) : null));
    return all.length && all.every(Boolean) ? (all as string[]) : null;
  }
  const report = workspaceStore.get().reports[source.entry];
  const full = report?.workspace?.startsWith('fp-') && report.rel ? folderPathOf(report.workspace, report.rel) : null;
  return full ? [full] : null;
}

/** 一个路径怎么比：NFC；Windows 不分大小写、统一反斜杠；去掉结尾的分隔符 */
export function pathKey(file: string, platform: string) {
  const text = file.normalize('NFC');
  if (platform === 'win32') return text.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return text.replace(/\/+$/, '');
}
/** 两组路径是不是同一些（个数一样，每一个都在另一组里） */
export function samePaths(a: readonly string[], b: readonly string[], platform: string) {
  if (a.length !== b.length || !a.length) return false;
  const keys = new Set(b.map(each => pathKey(each, platform)));
  return keys.size === b.length && a.every(each => each && keys.has(pathKey(each, platform)));
}

/**
 * 拖着的东西如果正开在某一栏里（它自己，或者在拖着的文件夹里），让那一栏存一次（会话的 save 命令，演示视图开始时用的也是它）：拖到别的程序的是磁盘上的文件，
 * 刚打的字要先在里面。不等它
 */
export function saveShowing(paths: readonly string[], platform: string) {
  const sep = platform === 'win32' ? '\\' : '/';
  const keys = paths.map(each => pathKey(each, platform));
  for (const pane of panesShown()) {
    const state = paneState(pane);
    if (!state.slug || !can('save', state)) continue;
    const report = workspaceStore.get().reports[state.slug];
    const file = report?.workspace && report.rel ? folderPathOf(report.workspace, report.rel) : null;
    if (!file) continue;
    const key = pathKey(file, platform);
    if (keys.some(each => key === each || key.startsWith(each + sep))) void bindPane(pane).command('save').catch(() => {});
  }
}

/**
 * 外壳没让拖出去时，在窗口外松开说的话（多选里有一项没过就整批不拖出，说的是那一项）。外壳读不懂文件夹登记（registry）、页面不是工作台（sender）、
 * 测试时不开始（testing）：什么也不说，看到的和网页版一样
 */
export function sayRefused(refused: string, name = '') {
  const it = name || t('这一项');
  if (refused === 'missing') toast(t('没能拖出去：「{0}」已经不在了', it));
  else if (refused === 'outside') toast(t('没能拖出去：「{0}」不在添加的文件夹里', it));
  else if (refused === 'secret' || refused === 'hidden') {
    toast(refused === 'secret' ? t('没能拖出去：「{0}」可能存着密钥', it) : t('没能拖出去：「{0}」是隐藏的，或在隐藏的文件夹里', it), {
      detail: t('Gallery 不把这类文件直接交给别的程序。确实要发的话，点这一行菜单里的「在文件夹中显示」，从那里拖。'),
    });
  } else if (refused === 'many') toast(t('没能拖出去：一次最多拖出 500 项'));
  else if (refused === 'kind') toast(t('没能拖出去：「{0}」不是普通的文件或文件夹', it));
  else if (refused === 'path' || refused === 'device' || refused === 'links') toast(t('没能拖出去：「{0}」的路径读不了', it));
}

/** 网页版在窗口外松开：这个页面里第一次时说一句（记在内存里，不写存储） */
let hinted = false;
export function webHintOnce() {
  if (hinted) return;
  hinted = true;
  toast(t('网页版不能把文件直接拖到别的程序。'), { detail: t('可以在这一行的菜单里点「在文件夹中显示」，从那里拖；桌面版可以直接拖出去。') });
}

/** 认回来的文件时要做的：拖动还在（alive）时把位置交给侧栏的拖动；返回那一点有没有落点（dropEffect） */
export interface OwnDrop {
  paths: readonly string[];
  platform: string;
  pathOf: (file: File) => string;
  alive: () => boolean;
  over: (x: number, y: number) => boolean;
  leave: () => void;
  drop: (x: number, y: number) => void;
  /** 拖动还在时松开的是别的文件（macOS 上没察觉到上一次已经结束，紧接着从访达拖来的）：自己的那次当已经结束，这一次交给原来的处理 */
  foreign: () => void;
}

/**
 * 交出去的那几个文件被拖回这个窗口：在 window 的捕获阶段先接住（侧栏的 tree-drop、外壳 preload 的“打开文件”、drop-guard 都在后面，停了传播就收不到，
 * 不会被复制一份、当附件或打开）。拖动途中只看得到个数：个数一样的当成自己的；松开时把每个文件换成路径（外壳的 pathForFile）和交出去的比，
 * 一样才算，不一样的照外来的处理。拖动已经结束、还在等的那一会儿（alive 为 false）：只在松开时认，认出来的什么都不做（不会多出副本），
 * 途中不拦（外来的照常显示落点）。返回拆掉的函数
 */
export function listenOwn(own: OwnDrop): () => void {
  const files = (e: DragEvent) => [...(e.dataTransfer?.items ?? [])].filter(item => item.kind === 'file').length;
  const carries = (e: DragEvent) => Boolean(e.isTrusted && e.dataTransfer && [...e.dataTransfer.types].includes('Files'));
  const counted = (e: DragEvent) => carries(e) && files(e) === own.paths.length;
  const onOver = (e: DragEvent) => {
    if (!own.alive() || !counted(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const takes = own.over(e.clientX, e.clientY);
    if (e.dataTransfer) e.dataTransfer.dropEffect = takes ? 'copy' : 'none';
  };
  const onLeave = (e: DragEvent) => {
    if (!own.alive() || !counted(e)) return;
    e.stopPropagation();
    // 出了窗口（Chrome 在拖出页面时 relatedTarget 是 null）：落点收起来；在页面里换元素不算
    if (e.relatedTarget === null) own.leave();
  };
  const onDrop = (e: DragEvent) => {
    if (!carries(e)) return;
    const dropped = [...(e.dataTransfer?.files ?? [])].map(file => own.pathOf(file));
    if (!samePaths(dropped, own.paths, own.platform)) {
      if (own.alive()) own.foreign();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (own.alive()) own.drop(e.clientX, e.clientY);
  };
  window.addEventListener('dragenter', onOver, true);
  window.addEventListener('dragover', onOver, true);
  window.addEventListener('dragleave', onLeave, true);
  window.addEventListener('drop', onDrop, true);
  return () => {
    window.removeEventListener('dragenter', onOver, true);
    window.removeEventListener('dragover', onOver, true);
    window.removeEventListener('dragleave', onLeave, true);
    window.removeEventListener('drop', onDrop, true);
  };
}
