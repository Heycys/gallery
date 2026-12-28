import { toast } from '../components/Toast';
import type { SessionConnection } from './connection';
import type { Reply, SaveReceipt } from './protocol';
import { can, focusedPane, isPending, paneConnection, paneState, panesShown, waitForPane, type PaneId } from './panes';
import { t } from '../../../shared/i18n/index.mjs';
import { closeVerdictAfter, closeVerdictNow, grantOf, receiptOf } from '../../../shared/save-receipt.mjs';
import { fileOfEntry } from '../../../shared/project-id.mjs';

/**
 * 离开、关闭、交接都按栏（分屏 SV2，docs/workbench.md「One session for each pane」）：下面的函数都可以给 pane（问哪一栏的页面），
 * 不给就是焦点栏（发起时的：中途焦点换走，问的、等的还是那一栏），单栏时和以前一样。关窗口问每一栏（closeWindow），换视图的交接问
 * 每一个显示着这个文件的栏（handOver）
 */

/**
 * prepare-close 还没回答的页面（按它的会话）和那个回答：回答之前再离开它（接连点了几份报告）不再发一次，
 * 报告区移除它之前也等这个（left）
 */
const leaving = new WeakMap<SessionConnection, Promise<unknown>>();
/** 已经照回答说过提示条的那几次 prepare-close（leaveReport、closeReport 一起等同一次回答时只说一遍；handOver 不说） */
const told = new WeakSet<Promise<Reply>>();

/** 离开一个页面时等它回答 prepare-close 的最长时间：浏览器里换文档（leaveReport）；桌面版关窗口、退出时等得久一些（closeReport） */
export const LEAVE_WITHIN = 1500;
export const CLOSE_WITHIN = 5000;

/**
 * 那一栏的普通网页正在原地改字（hi-inplace，D27）：它的字不进浏览器的崩溃缓冲，没回答时要说一句。普通网页的页面有 inplace 这个命令
 * （editor/page/web-page.mjs），会话的 flags.editing 是 true 就是在改（双击进了编辑，或者字正在存、没存上）
 */
const editingWeb = (pane: PaneId) => {
  const state = paneState(pane);
  return can('inplace', state) && state.flags.editing;
};

/**
 * 请显示着的页面交出还在等的修改（prepare-close），最多等 within 毫秒：浏览器里离开一篇（leaveReport）、桌面版关窗口（closeReport）和换视图（handOver）共用。
 * 同一个页面没回答之前只发一次（接连离开、离开的同时关窗口，都等那一次的回答）。
 * ending：系统正在结束会话（桌面版，Windows 注销、关机）：页面先把没写进文件的存进浏览器（编辑页的崩溃缓冲），再去交给服务。
 * hold：换视图的交接问的（B2，handOver）：页面交出还在等的修改，但不收摊（编辑页不把自己当成要走了），交接说不换时它照常可以编辑；真要换时 goTo 的 leaveReport 再问一次。
 * pane：问哪一栏显示着的页面。没有连着的页面时是 null
 */
function ask(within: number, ending: boolean, hold: boolean, pane: PaneId): Promise<Reply> | null {
  const conn = paneConnection(pane);
  if (!conn || !paneState(pane).connected) return null;
  let answer = leaving.get(conn) as Promise<Reply> | undefined;
  if (!answer) {
    answer = conn.command('prepare-close', ending ? { ending: true } : hold ? { hold: true } : {}, within).finally(() => leaving.delete(conn));
    leaving.set(conn, answer);
  }
  return answer;
}

/**
 * 页面要走了（离开、关窗口），它回答说有字没能留下（回执是 unstored 并说了原因）：提示条说一句，同一次回答只说一遍。
 * webEditing：问的时候普通网页正在改字（它的字不进浏览器）
 */
function tell(answer: Promise<Reply>, webEditing: boolean) {
  if (told.has(answer)) return;
  told.add(answer);
  void answer.then((said) => { const one = telling(said, webEditing); if (one) say([one]); }, () => {});
}

/** 要说的一句：提示条的字，没留下的字（能下载的：words、name）；没有可下载的（说不准）时 words 是 null */
interface Telling { text: string; words: string | null; name: string }

/**
 * 说一句提示条：有能下载的字时带「下载成文件」（30 秒）。分屏关窗口时两栏都有（closeWindow）：提示条一次只有一条，说能下载的那一栏的
 * （焦点栏在前），下面一行说另一栏的也有，「下载成文件」把每一栏的都下载下来
 */
function say(list: Telling[]) {
  const kept = list.filter(({ words }) => words !== null);
  const first = kept[0] ?? list[0];
  if (!first) return;
  if (!kept.length) { toast(first.text, { tone: 'error', duration: 8000 }); return; }
  const more = kept.length > 1 ? { detail: t('另一栏的「{0}」也有，一起下载。', kept[1].name) } : {};
  toast(first.text, { tone: 'error', ...more, action: t('下载成文件'), onAction: () => { for (const { words, name } of kept) downloadWords(words!, name); }, duration: 30000 });
}

/** 页面的回答 said 要说的那一句（tell、tellOne）；没有要说的时 null */
function telling(said: Reply, webEditing: boolean): Telling | null {
  // 纯文本页存不进浏览器（存储满了或被禁用）：读者没写进文件的字没能留下。页面随后就走了，它的字只在这个回答里：
  // 提示条说一句，给「下载成文件」（提示条留 30 秒）
  // 普通网页改字没存进文件的字（被拒、文件在外面改了、改字卡片里还没存的）：同样给「下载成文件」（reason 是 unsaved）；
  // 已经发出、还没回答的（unsure），和 1.5 秒内没回答的编辑中的网页（timeout），说一句可能有字没存进文件（MF-5b 复核第二条）
  const receipt = receiptOf(said);
  if (receipt.reason === 'unsure' || (receipt.reason === 'timeout' && webEditing)) return { text: t('刚才那个网页可能有字没存进文件。'), words: null, name: '' };
  // Excel 工作簿还在往文件里写（大的要几秒）：剩下的已经交给服务，页面不在了它也接着写（writing），写没写成这里等不到
  if (receipt.reason === 'writing') return { text: t('刚才那个工作簿还在保存，改动可能没有全部写进文件。'), words: null, name: '' };
  // 表格（CSV、JSONL）页面卡片上的修改（写不进去的、外部改过的那一行的）：页面不另存，随页面走（cards）：同样给「下载成文件」；
  // Excel 工作簿没写进文件的改动（Excel 正开着它、卡片上的）也一样（cells）
  if (receipt.outcome !== 'unstored' || !['unkept', 'unsaved', 'cards', 'cells'].includes(receipt.reason)) return null;
  const text = receipt.reason === 'unsaved' ? t('刚才那个网页有一段字没存进文件。')
    : receipt.reason === 'cells' ? t('刚才那个工作簿还有改动没写进文件。')
    : receipt.reason === 'cards' ? t('刚才那个文件的卡片上还有修改没写进文件。')
    : t('刚才那个文件还有没写进文件的字，这个浏览器存不下它们（存储空间满了，或被禁用）。');
  return { text, words: receipt.text, name: receipt.name ?? 'text.txt' };
}

/** 页面要走了：请它交出还在等的修改（ask），它说有字没能留下时提示条说一句（tell） */
function prepareClose(within: number, ending: boolean, pane: PaneId): Promise<Reply> | null {
  const webEditing = editingWeb(pane);
  const answer = ask(within, ending, false, pane);
  if (answer) tell(answer, webEditing);
  return answer;
}

/** 没有连着的页面时的回执：没有在等的修改，也没有版本可说 */
const NO_PAGE: SaveReceipt = { outcome: 'nothing', version: null, stored: true, reason: '', text: null, name: null };

/**
 * 离开当前报告之前（切换报告、新建、删除、关闭窗口……）：请报告页先把还在等的修改保存掉，得到它的回执（SaveReceipt，src/shared/save-receipt.mjs：
 * outcome 是 written、stored、held、unstored、nothing 之一，version 是它最后确认的文件版本）。
 * 不拦人、也不问读者：来不及保存的修改留在浏览器里（崩溃缓冲），下次打开这份报告时自动写回；
 * 冲突也不拦人，下次打开时列出读者的文字；什么都没留下的字，提示条说一句（tell）。所以这里只等它一下（最多 1.5 秒），回执只是告诉调用的人。
 * 切换报告时不等这个回答就开始载入下一份（navigation.ts），报告区等它回答了才移除这个页面（ReportView 用 left）。
 * 没有连着的页面：nothing（NO_PAGE）。pane：离开哪一栏的页面（不给是焦点栏）
 */
export async function leaveReport(within = LEAVE_WITHIN, { pane = focusedPane() }: { pane?: PaneId } = {}): Promise<SaveReceipt> {
  const answer = prepareClose(within, false, pane);
  return answer ? receiptOf(await answer.catch((): Reply => ({ ok: false, reason: 'gone' }))) : NO_PAGE;
}

/**
 * 桌面版关窗口、退出、关机之前（desktop.ts，外壳的 onPrepareClose；docs/desktop.md「Closing, quitting, shutting down」）：
 * 和 leaveReport 一样请页面交出还在等的修改，再等它们真的写进文件，合起来最多 within 毫秒（连不上本地服务时不再等）。照回执回答外壳
 * （src/shared/save-receipt.mjs closeVerdictNow、closeVerdictAfter）：
 * - { saved: true }：没有在等的了（都在文件里；reason 是 held 时，还有卡片，卡片上的字页面说存在这台电脑上，下次打开时还在）；
 * - { saved: false, kept, reason }：还有字没写进文件，kept 说它们是不是留在这台电脑上（编辑页的崩溃缓冲、纯文本页留下的字，下次打开时写回）：
 *   回执是 unstored 并说了原因的，马上回答，没有留下：纯文本页存不下（unkept）、普通网页改字没存进去的（unsaved）、表格页卡片上的（cards）；
 *   说不准的（unsure：已经发出、还没回答；timeout：页面没及时回答）外壳说“可能”；
 *   其余的等页面的保存走完：还在等保存的（offline：连不上服务；pending：文件一直在变、时间到了）和还有卡片的（conflicts），只有回执说存进了这个浏览器
 *   （stored：编辑页的崩溃缓冲写进去了，纯文本页留下了）才算留下；页面没说（没有缓冲的页面，旧页面），算没有留下（D3 评审的 #0）。
 * 外壳照这个决定直接关，还是先问读者（「仍然关闭」「取消」）；回答里另带回执的 outcome（外壳不看）。
 * ending：系统正在结束会话，页面先存进浏览器（prepareClose）。
 * quiet：不照回执说提示条（关标签时，state/tabGuard.ts：读者可能点「取消」留下这一页，字还在页面上；真关的时候 goTo 的 leaveReport 再问一次、照常说）。
 * pane：问哪一栏的页面（不给是焦点栏；问的、等的都是发起时的那一栏）。关整个窗口用 closeWindow（每一栏都问）
 */
export interface CloseVerdict { saved: boolean; kept: boolean; reason: string; outcome?: string }
export async function closeReport(within = CLOSE_WITHIN, { ending = false, quiet = false, pane = focusedPane() }: { ending?: boolean; quiet?: boolean; pane?: PaneId } = {}): Promise<CloseVerdict> {
  const started = Date.now();
  const webEditing = editingWeb(pane);
  const asked = quiet ? ask(within, ending, false, pane) : prepareClose(within, ending, pane);
  if (!asked) return { saved: true, kept: true, reason: '', outcome: NO_PAGE.outcome };
  const receipt = receiptOf(await asked.catch((): Reply => ({ ok: false, reason: 'gone' })));
  const now = closeVerdictNow(receipt, { webEditing });
  if (now) return { ...now, outcome: receipt.outcome };
  // 页面回答了以后它的保存还在走（编辑页只等自己一秒）：等到没有在等的修改，或者连不上服务（再等也存不进）
  const rest = Math.max(0, within - (Date.now() - started));
  await waitForPane(pane, state => !isPending(state) || state.flags.offline, rest);
  const state = paneState(pane);
  // 页面没及时回答（timeout）：它说没说存进浏览器都不知道，外壳说“可能”（不管连没连上服务）
  return { ...closeVerdictAfter(receipt, { pending: isPending(state), offline: state.flags.offline, conflicts: state.flags.conflicts }), outcome: receipt.outcome };
}

/** 关窗口的那几种情形（desktop/main/close.cjs closeCase）：都写进文件、留在这台电脑上、哪里都没有、说不准 */
export type CloseCase = 'go' | 'kept' | 'lost' | 'silent';

/** 页面没法说准的两个原因（close.cjs UNSURE）：没及时回答，发出去的修改还没有回音 */
const UNSURE = new Set(['timeout', 'unsure']);

/** closeReport 的判断落到哪一种（和 close.cjs closeCase 一样读：saved 是 go；说不准的是 silent；其余看 kept） */
export function closeCaseOf(verdict: CloseVerdict): CloseCase {
  if (verdict.saved) return 'go';
  if (UNSURE.has(verdict.reason)) return 'silent';
  return verdict.kept ? 'kept' : 'lost';
}

/** 几种情形从好到坏：都存住了、留在这台电脑上、说不准、丢了 */
const CASE_RANK: Record<CloseCase, number> = { go: 0, kept: 1, silent: 2, lost: 3 };
/** 回执的 outcome 从好到坏（两栏取更坏的那个；外壳不看，日志和测试看） */
const OUTCOME_RANK: Record<string, number> = { written: 0, nothing: 1, stored: 2, held: 3, unstored: 4 };

/**
 * 几栏的判断合成一个（closeWindow）：取更坏的那一种（closeCaseOf：go < kept < silent < lost），外壳照它读出的情形和读一栏时一样：
 * saved 要每栏都 saved，kept 要每栏都 kept，reason 是最坏的那一栏的（都存住了时有 held 就是 held），outcome 取最坏的（written < nothing < stored < held < unstored）
 */
export function worseVerdict(verdicts: CloseVerdict[]): CloseVerdict {
  if (!verdicts.length) return { saved: true, kept: true, reason: '', outcome: NO_PAGE.outcome };
  const worst = verdicts.reduce((one, each) => (CASE_RANK[closeCaseOf(each)] > CASE_RANK[closeCaseOf(one)] ? each : one));
  const saved = verdicts.every(each => each.saved);
  const outcome = verdicts.reduce<string | undefined>((one, each) => ((OUTCOME_RANK[each.outcome ?? ''] ?? -1) > (OUTCOME_RANK[one ?? ''] ?? -1) ? each.outcome : one), undefined);
  return {
    saved,
    kept: verdicts.every(each => each.kept),
    reason: saved ? (verdicts.some(each => each.reason === 'held') ? 'held' : '') : worst.reason,
    ...(outcome !== undefined ? { outcome } : {}),
  };
}

/**
 * 桌面版关窗口、退出、关机之前（desktop.ts，外壳的 onPrepareClose）：窗口里每一栏显示着的页面都问（closeReport，同时问、各自最多 within 毫秒），
 * 合成一个判断（worseVerdict：取更坏的）回答外壳。提示条只说一次（say）：两栏都有没留下的字时，说焦点栏的，「下载成文件」把两栏的都下载下来；
 * 只有一栏有时说它的。
 * 读者在外壳的对话框里点「取消」时，哪一栏的页面都没被关，字都还在页面上，之后照常保存（和单栏一样，页面只是交出了还在等的修改）。
 * 只有一栏（或没有页面）时就是那一栏的 closeReport，和分屏之前一样
 */
export async function closeWindow(within = CLOSE_WITHIN, { ending = false }: { ending?: boolean } = {}): Promise<CloseVerdict> {
  const shown = panesShown();
  if (shown.length < 2) return closeReport(within, { ending, ...(shown.length ? { pane: shown[0] } : {}) });
  // 先各问一次（同一个页面没回答之前只发一次：下面的 closeReport 等的就是这一次），回答都来了再挑一句说
  const asked = shown.map(pane => ({ webEditing: editingWeb(pane), answer: ask(within, ending, false, pane) }));
  void tellOne(asked);
  return worseVerdict(await Promise.all(shown.map(pane => closeReport(within, { ending, quiet: true, pane }))));
}

/** 几栏的回答合成一条提示条说（say，焦点栏在前）；回答都来了才说，已经说过的（同一次回答）不再说 */
async function tellOne(asked: { webEditing: boolean; answer: Promise<Reply> | null }[]) {
  const said = await Promise.all(asked.map(({ answer }) => (answer ? answer.catch((): Reply => ({ ok: false, reason: 'gone' })) : null)));
  const list = asked.flatMap(({ answer, webEditing }, index) => {
    const one = answer && said[index] && !told.has(answer) ? telling(said[index]!, webEditing) : null;
    if (one) told.add(answer!);
    return one ? [one] : [];
  });
  say(list);
}

/**
 * 会话的 slug（显示着的页面的键）是不是文件 file 的页面：文件夹里的文档的键是侧栏的条目 ~fp-<文件夹 id>/<文件 id>（ReportView 照它挂会话），
 * 比它的文件 id（条目的前半段跨文件夹移动后会变，src/shared/project-id.mjs FOLDER_ENTRY）；别的键（自定义页的 @<slug>）整条比
 */
const shows = (slug: string | null, file: string) => slug !== null && (fileOfEntry(slug) ?? slug) === file;

/**
 * handOver 问显示着文件 file 的页面：显示着的不是它（或者没有页面）是 null；显示着它、页面没连上时（它自己重新载入，新页面还没说 ready），
 * 先等它连上（最多 within 毫秒）再问，等不到就当它没回答：时间到了是 timeout，中途换成了别的页面是 gone（都是 stay：旧页面可能刚把字存进浏览器）。
 * pane：问的是哪一栏
 */
async function askShowing(file: string, within: number, pane: PaneId): Promise<Reply | null> {
  const started = Date.now();
  if (!shows(paneState(pane).slug, file)) return null;
  if (!paneState(pane).connected) {
    await waitForPane(pane, state => !shows(state.slug, file) || state.connected, within);
    const state = paneState(pane);
    if (!shows(state.slug, file)) return { ok: false, reason: 'gone' };
    if (!state.connected) return { ok: false, reason: 'timeout' };
  }
  const answer = ask(Math.max(0, within - (Date.now() - started)), false, true, pane);
  return answer ? answer.catch((): Reply => ({ ok: false, reason: 'gone' })) : { ok: false, reason: 'gone' };
}

/** 显示着文件 file 的栏（焦点栏在前） */
const showingPanes = (file: string) => panesShown().filter(pane => shows(paneState(pane).slug, file));

/**
 * 换视图时严格的交接（B2 用：同一个文件从文档视图换到源码视图，或者反过来；docs/workbench.md「Handing a file over」）：fileId 是要交出的文件的 id
 * （FileRegistry 的；给的是它在侧栏的条目 ~fp-<文件夹 id>/<文件 id> 也认，取其中的文件 id，结果里的 fileId 是文件 id），
 * to 是要换去的视图（文档 document、源码 source……，记在结果里，给文档会话用）。和 leaveReport 不同，它等页面的保存走完、拿到确认版本再说：
 * 请显示着这个文件的页面交出还在等的修改（prepare-close，不说提示条：留下的话页面还在；页面没连上时先等它连上，askShowing），
 * 回执是 stored、而且连着服务时，等它的保存走完（合起来最多 within 毫秒），写完了再问一次，拿到它留下的版本。照回执（src/shared/save-receipt.mjs grantOf）回答：
 * - edit：读者的字都在文件里，版本是 receipt.version：下一个视图可以编辑，打开时文件已经不是这个版本（交接中 Agent 写了）就重读，不用旧基线提交；
 * - read：有字只在这台电脑上（stored），或者页面说不出版本：下一个视图只读；
 * - stay：有卡片（held）、什么都没留下（unstored）、页面没回答（没连上、等不到它连上的也算）：不换。
 * 显示着的不是这个文件（或者没有页面）：这个窗口里没有谁拿着它的编辑权，edit，回执是 NO_PAGE（没有版本：下一个视图自己读），asked 是 false。
 * 问的时候带 hold（ask）：页面交出修改但不收摊，说不换时它还能接着编辑（B2）。
 * 分屏时问每一个显示着这个文件的栏（同时问），取最坏的那一栏的结果（stay 比 read 坏，read 比 edit 坏）；给了 pane 时只问那一栏
 */
/**
 * wrote：交的时候那一栏有在等或在途的写（第一次的回执是 written 或 stored，或者最后的是 written）；sent：那一栏最后一次往文件里写是什么时候发出的
 * （页面的回答带 sent 的：源码、原文页，这个窗口的时钟；不说的 0）。分屏换写的那一栏时（state/splitHand.ts）编辑页照它们等那一次写的消息
 */
export interface Handover { fileId: string; to: string; grant: 'edit' | 'read' | 'stay'; receipt: SaveReceipt; asked: boolean; wrote?: boolean; sent?: number }
const GRANT_RANK: Record<Handover['grant'], number> = { edit: 0, read: 1, stay: 2 };
export async function handOver(fileId: string, to: string, within = CLOSE_WITHIN, { pane }: { pane?: PaneId } = {}): Promise<Handover> {
  const file = fileOfEntry(fileId) ?? fileId;
  const given = (await Promise.all((pane ? [pane] : showingPanes(file)).map(each => handOverIn(file, to, within, each)))).filter((each): each is Handover => each !== null);
  if (!given.length) return { fileId: file, to, grant: 'edit', receipt: NO_PAGE, asked: false };
  return given.reduce((one, each) => (GRANT_RANK[each.grant] > GRANT_RANK[one.grant] ? each : one));
}

/** handOver 问一栏：那一栏显示着的不是这个文件（或者没有页面）时 null */
async function handOverIn(file: string, to: string, within: number, pane: PaneId): Promise<Handover | null> {
  const started = Date.now();
  const first = await askShowing(file, within, pane);
  if (!first) return null;
  let receipt = receiptOf(first);
  let last: Reply = first;
  const firstOutcome = receipt.outcome;
  if (receipt.outcome === 'stored' && !paneState(pane).flags.offline) {
    const rest = () => Math.max(0, within - (Date.now() - started));
    await waitForPane(pane, state => !shows(state.slug, file) || !isPending(state) || state.flags.offline, rest());
    const state = paneState(pane);
    // 再问只问还连着的这个页面；这时它没连上（又在重新载入）、换了页面，留着第一次的 stored（字至少在浏览器里）
    const again = shows(state.slug, file) && state.connected && !isPending(state) && !state.flags.offline && rest() > 0 ? ask(rest(), false, true, pane) : null;
    if (again) {
      last = await again.catch((): Reply => ({ ok: false, reason: 'gone' }));
      receipt = receiptOf(last);
    }
  }
  const sent = [last.sent, first.sent].find((one): one is number => typeof one === 'number' && Number.isFinite(one)) ?? 0;
  const wrote = firstOutcome === 'written' || firstOutcome === 'stored' || receipt.outcome === 'written';
  return { fileId: file, to, grant: grantOf(receipt), receipt, asked: true, wrote, sent };
}

/** 没能留在浏览器里的字（name 是它那个文件的名字）存成浏览器下载的一个文件：「文件名（没写进文件的改动 时间）.扩展名」 */
export function downloadWords(words: string, name: string) {
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '.txt'];
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
  const url = URL.createObjectURL(new Blob([words], { type: 'text/plain;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: t('{0}（没写进文件的改动 {1}）{2}', stem, stamp, extension) });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** 这个会话的页面回答了 prepare-close（没有在等的：马上） */
export const left = (conn: SessionConnection): Promise<unknown> => leaving.get(conn) ?? Promise.resolve();

const OUTCOMES: Record<string, string> = {
  offline: t('没有连上本地服务：修改暂存在浏览器里，连上后自动保存'),
  busy: t('文件一直在变化（例如 Agent 正在写入），稍后会自动再保存'),
  error: t('自动保存已停止，请查看文档里的提示'),
  excel: t('Excel 正开着这个文件，改动还没存进去。先关掉 Excel，再试一次'), // （工作簿的页面答的：sheet-view/index.mjs save）
};

/**
 * 立即保存当前报告还在等的修改（Ctrl+S，导出之前）；没保存成功时提示原因。pane：保存哪一栏的页面（不给是焦点栏，发起时的：savedIn）。
 * 提示条在那一栏下方（分屏 SV8：存得慢时读者已经点进了另一栏，说的还是发起的那一栏；单栏时照旧在窗口正中）
 */
export async function saveReport({ pane }: { pane?: PaneId } = {}): Promise<boolean> {
  const at = pane ?? focusedPane();
  const conn = paneConnection(at);
  const answer: Reply = conn ? await conn.command('save', {}, 30000) : { ok: false, reason: 'offline' };
  if (answer.ok) return true;
  toast(OUTCOMES[String(answer.outcome ?? answer.reason)] ?? t('没有保存成功，请在文档里查看提示'), { pane: at });
  return false;
}

/**
 * pane 那一栏显示着的 slug（文档的条目）的页面先把还在等的修改存进文件，等它存完（saveReport 的 pane，最多 30 秒）：存下了是 true，
 * 存不进是 false（saveReport 说原因，调用的就不往下做）。那一栏的页面还没连上时（刚打开、正在重新载入）先等它连上（最多 within 毫秒）；
 * 一直没连上、那一栏显示着的不是它、页面不能存（没有 save）的，里面没有读者打的字要存，是 true。
 * 转换为 › 和它的撤销用（workspace/commands.ts savedFirst：焦点栏、分屏的另一栏显示着它的都要）：原文件要进回收站、转换出的文件要删，
 * 字得先在文件里；只离开（leaveReport：最多等 1.5 秒，回执怎样都往下走）不够，保存慢过 1.5 秒时字就不在转换出的文件里
 */
export async function savedIn(pane: PaneId, slug: string, within = 3000): Promise<boolean> {
  await waitForPane(pane, state => state.slug === slug && state.connected, within);
  const state = paneState(pane);
  if (state.slug !== slug || !can('save', state)) return true;
  return saveReport({ pane });
}
