import { paneShowing, paneState, paneStore, type PaneId } from '../../session/panes';

/**
 * 跟着显示一份文档（slug）的那一栏（历史版本对话框，SV8，docs/workbench.md「What a pane started stays with that pane」）：
 * 那一栏显示过它、现在换成了别的（或那一栏关上了）时，分屏的另一栏显示着它就改跟那一栏（moved），否则说一声 gone。
 * 还没显示出它（打开时页面还在载入）的那一栏换来换去不算。同一份文档在那一栏重新载入（Agent 写了文件、恢复了一个版本）时，
 * 会话先摘下、马上挂上新页面（panes.ts attachSession），中间那一下没有页面：等这一轮做完再看，挂上的还是它就不算换了页。
 * 返回停止跟的函数
 */
export function followPane(slug: string, pane: PaneId, { moved, gone }: { moved: (pane: PaneId) => void; gone: (pane: PaneId) => void }): () => void {
  let bound = pane;
  let seen = paneState(bound).slug === slug;
  let stopped = false;
  let off = () => {};
  const check = () => {
    if (stopped) return;
    if (paneState(bound).slug === slug) { seen = true; return; }
    if (!seen) return;
    const other = paneShowing(slug);
    if (other) { bound = other; watch(); moved(other); return; }
    stopped = true;
    off();
    gone(bound);
  };
  const watch = () => {
    off();
    off = paneStore(bound).subscribe(() => {
      if (paneState(bound).slug === slug) { seen = true; return; }
      queueMicrotask(check);
    });
  };
  watch();
  return () => { stopped = true; off(); };
}
