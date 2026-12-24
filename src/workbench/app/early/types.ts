import type { FolderEntryDoc } from '../workspace/types';

/** 工作台的脚本来之前就开始了的（early/start.ts），交给它的样子（early/taken.ts 取） */
export interface EarlyDoc { folder: string; link: string; doc: FolderEntryDoc & { dir: string } }
export interface EarlyPage {
  url: string;
  /** 一开始就交给这一页的读者的位置（交接记录里的 view，JSON），没有时 null */
  view: string | null;
  frame: HTMLIFrameElement;
  /** 页面已经说过的（会话的消息），按先后 */
  heard: MessageEvent[];
  unhear: () => void;
}
export interface Early {
  /** 目录的回答（GET outline），没问到是 null */
  outline: Promise<unknown> | null;
  /** 地址（拿掉视图和行）；doc 是它说的那一篇，没有、没问到是 null */
  hash: string;
  doc: Promise<EarlyDoc | null> | null;
  /** 已经在载入的那一页 */
  page: EarlyPage | null;
  /** 那一页开始载入了，或者知道不会有了；不打算提前载入时没有 */
  begun?: Promise<unknown>;
  /** 工作台不要了（显示了别的）：还没开始载入的也不再开始 */
  over?: boolean;
  /** 地址带着 ?waiting=：外壳备着的窗口（windowKind.ts waitingWindow）；已经在载入的那一页一直留到标签交来。值是照哪一次交接载入的（它的 id） */
  waits?: string | null;
}

declare global {
  interface Window { galleryEarly?: Early }
}
