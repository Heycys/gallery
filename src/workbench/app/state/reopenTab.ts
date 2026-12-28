import { toast } from '../components/Toast';
import { workspaceStore } from '../workspace/store';
import { closedTabs, type ClosedTab } from './closedTabs';
import { switchTab, there, type Current } from './navigation';
import { otherSlot, splitStore } from './split';
import { closeSide, focusPane, keysTo, pairedSourcePane } from './splitNav';
import { entryNow } from './tabFiles';
import { tabHistory } from './tabHistory';
import { docTabs, sameTarget, type TabTarget } from './tabs';
import { t } from '../../../shared/i18n/index.mjs';

/**
 * 「重新打开关闭的标签页」（0.5.5；docs/workbench.md「Closed tabs opened again」）：顶栏空白处的右键菜单（features/topbar/barMenu.tsx）
 * 和桌面版的菜单（文件，Ctrl/⌘+Shift+T：desktop.ts）。浏览器版没有键：这个键浏览器留给它自己的标签页，页面收不到。
 * 一次一个，从最近关的开始（state/closedTabs.ts）：放回原来的位置，分屏还在时放回原来那一侧，读者回到关的时候那里，桌面版它自己的返回、前进也在。
 * 已经又打开着的跳过；文件改了名、移到别的文件夹的照样打开（按文件 id 问服务器：tabFiles.ts entryNow）；找不到了的跳过、说一句，接着打开再前一个
 */

const isOpen = (target: TabTarget) => docTabs.tabOf(target) !== null;

/** 现在有没有能重新打开的（菜单里灰不灰） */
export const canReopen = () => closedTabs.any(isOpen);

/** target 现在在哪：在的是它（文件夹里的文档换了条目时是新的），找不到了 null，说不准（文件夹还没读完）时 undefined */
async function nowAt(target: Current): Promise<Current | null | undefined> {
  if (there(workspaceStore.get(), target)) return target;
  if (target.kind !== 'document') return null;
  const slug = await entryNow(target.slug);
  if (slug) return { ...target, slug };
  return slug === undefined ? undefined : null;
}

/** 放回标签里、换过去；没成（别的标签正交接着，换不过去）时 false */
async function putBack(closed: ClosedTab, target: Current): Promise<boolean> {
  // 同一个文件的两种视图并排时只有一个标签：先收起源码那一栏（和打开别的文件时一样：navigation.ts goTo）
  const paired = pairedSourcePane();
  if (paired && !(await closeSide(paired))) return false;
  const split = splitStore.get();
  const pane = closed.side === 'left' ? split.left : closed.side === 'right' ? otherSlot(split.left) : split.focus;
  if (split.other && pane !== split.focus && focusPane(pane)) keysTo(pane);
  const tab = docTabs.insert(target, closed);
  if (closed.steps && sameTarget(closed.target, target)) tabHistory.seed(tab.id, closed.steps.list, closed.steps.at);
  if (await switchTab(tab.id)) return true;
  docTabs.close(tab.id);
  return false;
}

async function reopen(): Promise<boolean> {
  const gone: ClosedTab[] = [];
  let opened = false;
  while (!opened) {
    const closed = closedTabs.take(isOpen);
    if (!closed) break;
    let target: Current | null | undefined;
    try {
      target = await nowAt(closed.target);
    } catch (error) {
      closedTabs.put(closed);
      toast((error as Error).message, { tone: 'error' });
      return false;
    }
    if (target === undefined) {
      closedTabs.put(closed);
      toast(t('文件夹还在读取，稍后再试'));
      return false;
    }
    if (!target) gone.push(closed);
    else if (!isOpen(target)) {
      opened = await putBack(closed, target);
      if (!opened) { closedTabs.put(closed); break; }
    }
  }
  if (gone.length === 1) toast(t('「{0}」找不到了，没有重新打开', gone[0].title || t('这个标签页')));
  else if (gone.length) toast(t('有 {0} 个标签页的内容找不到了，没有重新打开', gone.length));
  return opened;
}

let last: Promise<unknown> = Promise.resolve();
/** 重新打开最近关掉的那一个标签；接连按的一个接一个来。打开了 true */
export function reopenClosedTab(): Promise<boolean> {
  const next = last.then(reopen);
  last = next.catch(() => {});
  return next;
}
