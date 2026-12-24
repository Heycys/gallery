import type { EarlyDoc } from './types';

/**
 * 接下工作台的脚本来之前就开始了的（early/start.ts，docs/workbench.md「Starting」）。每一样只接一次；没有的（没开始、没问到、旧的页面）给 null，
 * 工作台照原来的走（null 当场就给，不隔一拍：之后每一次读的先后和没有这一份时一样）。
 */
const early = globalThis.window?.galleryEarly ?? null; // 单元测试在 Node 里载入 api.ts

/** 目录的第一份回答：服务器说好的才算，不然照 ask 自己去问 */
export function earlyOutline<T extends { ok: boolean }>(ask: () => Promise<T>): Promise<T> {
  const asked = early?.outline;
  if (!asked) return ask();
  early.outline = null;
  return asked.then(body => (body as T | null)?.ok ? body as T : ask());
}

/** 地址 hash 说的那一篇（文件夹、链接、服务器说的事实），已经问过的话 */
export function earlyDoc(hash: string): Promise<EarlyDoc | null> | null {
  const asked = early?.hash === hash ? early.doc : null;
  if (!asked) return null;
  early!.doc = null;
  return asked;
}

/** 工作台画第一帧之前最多让这么久 */
const YIELD = 40;
/**
 * 提前要载入的那一页开始了没有：还没有时，工作台的第一次渲染让它先走（问它是哪一篇的回答往往这时刚到，渲染一占住主线程，它就要多等几十毫秒）。
 * 没有这一页时 null，当场就画；服务器慢时最多让 YIELD
 */
export function earlyBegun(): Promise<unknown> | null {
  const begun = early?.begun;
  return begun ? Promise.race([begun, new Promise(resolve => setTimeout(resolve, YIELD))]) : null;
}

/** 一直没人接的（打不开、没连上服务）最多留这么久 */
const KEEP = 10000;
const drop = () => {
  if (!early) return;
  early.over = true;
  early.page?.unhear();
  early.page?.frame.remove();
  early.page = null;
};
const waits = early?.waits ?? null;
if (early && waits === null) setTimeout(drop, KEEP);

/**
 * 备着的窗口接下了交接 id 的标签（state/windowHandoff.ts takeHandoff）：已经在载入（或者正要载入）的那一页是照这一次交接的就留着，最多再留 KEEP；
 * 不是（备着窗口以后那个标签又存了字、换了位置，或者交来的是别的标签）就丢掉，页面照原来的重新载入，不先露出旧的内容。别的窗口里什么都不做
 */
export function keepEarly(id: string) {
  if (waits === null) return;
  if (waits !== id) drop();
  else setTimeout(drop, KEEP);
}

/**
 * 报告区要的第一页就是已经在载入的那一页（地址一样，要一开始就交给它的位置 left 也一样）：把它的框挪进 view，页面不重新载入，它说过的话随后照原样
 * 再说一遍（接上会话以后）。要的是别的（url 为 null 也是：这一页有自己的规矩，不能用现成的），或者这一页已经说了要重新载入（它的文件在这期间改了，
 * 显示的是旧的内容：普通网页自己不跟着变）时丢掉它，答 null
 */
export function earlyPage(url: string | null, view: HTMLElement, left: unknown = null): HTMLIFrameElement | null {
  const page = early?.page;
  if (!page || page.url !== url || page.view !== (left ? JSON.stringify(left) : null) || !view.isConnected || page.heard.some(({ data }) => data?.type === 'reload')) { drop(); return null; }
  const { frame, heard } = page;
  try {
    (view as HTMLElement & { moveBefore(node: Node, child: Node | null): void }).moveBefore(frame, null);
  } catch { drop(); return null; }
  early!.page = null;
  early!.over = true;
  frame.removeAttribute('style');
  frame.removeAttribute('aria-hidden');
  queueMicrotask(() => {
    page.unhear();
    for (const { data, origin, source } of heard) window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
  });
  return frame;
}
