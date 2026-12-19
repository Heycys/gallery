import { t } from '../../../shared/i18n/index.mjs';
import { toast } from '../components/Toast';
import { downloadWords, handOver } from '../session/guard';
import { sessionStore } from '../session/sessionStore';
import { fileOfEntry } from '../../../shared/project-id.mjs';
import { handResult, handed, handing, stayWords, type HandView } from './doc-sessions';
import { tabKey, type TabTarget } from './tabs';

/**
 * 同一个文件换视图时的交接（B2，docs/workbench.md「One view writes at a time」）：navigation.ts 的 goTo 在换之前调 handFace。
 * 1. 离开的页面先结束输入法组合、单元格编辑、块事务，交出还在等的修改（handOver：prepare-close 带 hold，页面不收摊；在途的批次等它写进，最多 5 秒）；
 * 2. 照回执（shared/handover.mjs handGrant）：edit，照常换，下一页打开时读文件现在的样子（交接中 Agent 写了，它读到的就是 Agent 的，不用旧基线）；
 *    read（有字只留在这个浏览器里），换过去只读并说明（doc-sessions.ts 记下交给下一页：源码页的 data-hand，文档视图地址带 ?hold=）；
 *    stay（有卡片没定、什么都没留下、页面没回答），不换，提示条说为什么；
 * 3. 只是换视图，什么都不写：交接只请页面交出已经在等的修改。
 * 离开的页面不在编辑（只读的源码页、只读的文档页）时它没有编辑权可交，照 edit 换。
 */

/** 两个打开的东西是不是同一个文件的两个视图（文件 id 相同，视图不同） */
export function faceChange(from: TabTarget | null | undefined, to: TabTarget): boolean {
  if (from?.kind !== 'document' || to.kind !== 'document') return false;
  const file = fileOfEntry(from.slug) ?? from.slug;
  return file === (fileOfEntry(to.slug) ?? to.slug) && (from.face ?? null) !== (to.face ?? null);
}

/** 上一次交接说了不换（followAddress 照它不说“没有找到这个页面”）：取走 */
let refused = false;
export function takeRefused() {
  const was = refused;
  refused = false;
  return was;
}

/** 从 from 换到同一个文件的 to 之前交接：可以换是 true（edit、read），不换是 false（stay，提示条说过了） */
export async function handFace(from: TabTarget, to: TabTarget): Promise<boolean> {
  const file = fileOfEntry(to.slug) ?? to.slug;
  const fromView = (from.face ?? 'document') as HandView;
  const toView = (to.face ?? 'document') as HandView;
  // 问的时候离开的那一页在不在编辑（会话的 flags.editing；显示着的不是它时 handOver 不问它）
  const state = sessionStore.get();
  const editing = state.flags.editing !== false;
  handing(file);
  let result;
  try {
    const hand = await handOver(from.slug, toView);
    result = handResult(hand.receipt, { editing, shown: hand.asked });
    if (result.grant === 'stay') {
      handing(null);
      refused = true;
      const receipt = hand.receipt;
      const words = stayWords(receipt, fromView, toView);
      const text = receipt.text;
      toast(words, text ? { tone: 'error', action: t('下载成文件'), onAction: () => downloadWords(text, receipt.name ?? 'text.txt'), duration: 30000 } : { tone: 'error', duration: 8000 });
      return false;
    }
  } catch {
    handing(null);
    return true;
  }
  handed(tabKey(to), fromView, result.grant as 'edit' | 'read', result.why);
  return true;
}
