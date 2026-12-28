import { toast } from '../../components/Toast';
import { can } from '../../session/sessionStore';
import { paneFrame } from '../../session/frames';
import { bindFocused, bindPane, focusedPane, panesShown, paneState, type PaneHandle } from '../../session/panes';
import { editToken, restoreAnnotationsDraft } from '../../workspace/api';
import { draftParts } from '../../workspace/store';
import { annotationsMarkdown } from '../../../../shared/annotations.mjs';
import { webNotesMarkdown } from '../../../../shared/web-notes.mjs';
import { mdLinesSaid, mdNotesMarkdown } from '../../../../shared/md-notes.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 批注列表（顶栏 ☆ 左边的按钮，docs/workbench.md「批注」）：写批注在报告页里随时可以（editor/page/annotate/：格式工具栏的批注按钮、
 * 块右边的按钮、块菜单、快捷键），报告页也一直画着它们（正文右边的卡片，放不下时的小图标，和文字上的标记），这里管的是已有的批注：列出来，定位过去，复制，全部删除。
 * 批注存在 <工作区>/<slug>/annotations.json；有地方时正文左移给卡片让位，目录不受它影响（editor/page/margin.mjs）。
 * 列表、定位、复制、全部删除都经报告页去做（会话命令 annotations），复制和删除时它先存好还在打的字；撤销按删除时那份报告的 slug 直接交给 dev:local（那时打开的可能已经是另一份）。
 * 文件夹里的文档的批注由它的文件夹的运行时管（同一服务，路径前缀选它）；撤销也写回那里。
 * 分屏（SV8）：列表是焦点栏那一页的，下面的动作在发起时绑定那一栏的页面（bindFocused 的句柄）：等页面回答的时候读者点进了另一栏，
 * 命令、计数、提示条（在那一栏下方）都还是发起的那一栏的；那一栏换了页面，命令回 gone，不发给新页面
 */

/**
 * 没有东西可批注时的快捷键：等于点一下按钮。焦点也像点击那样到按钮上：焦点留在报告页里时，工作台不知道那里的按下，列表就关不上了。
 * 一条批注也没有时没有按钮，说一声怎么写
 */
export function pressAnnotate() {
  // 分屏时每栏一条顶栏（第 88 条）：按焦点栏那一条上的
  const button = document.querySelector<HTMLButtonElement>(`.report-pane[data-pane="${focusedPane()}"] .annot-btn`) ?? document.querySelector<HTMLButtonElement>('.annot-btn');
  if (!button) { toast(t('还没有批注。选中文字或点块右边的按钮来写')); return; }
  button.focus({ preventScroll: true });
  button.click();
}

/** 批注列表的一行：建议（正在卡片里清空的那条是空的），和它的原文（块的批注是块的文字；图片这样没有文字的块是空的） */
export interface AnnotationRow {
  id: string; text: string; quote: string;
  /** 已完成（W6、W7：status 是 resolved；0.4 的文档里 Agent 用 gallery notes done 标过的也读成它）：列表里字是灰的，卡片也灰着 */ done?: boolean;
  /** 页面里找不到原文了（普通网页 MF-12；Gallery 文档 W7：原文改过或删掉，批注还留着）：列表里单独一组「找不到原来的位置」 */ lost?: boolean;
  /** 普通网页的批注原文改过（W2）：照样标在页面上，列表里说一声 */ moved?: boolean;
  /** 页面上有几处一样的字、分不清是哪一处（普通网页 W2、Gallery 文档 W7）：几处；列表里单独一组「有几处分不清」。普通网页的还有框里报的那几处（第几处、前后的字） */
  ambiguous?: number;
  candidates?: { index: number; around: string }[];
  /** 处理状态（W6，shared/note-status.mjs；W7 起 Gallery 文档的也有）：未处理、已完成（Agent 说改好了，或读者标的）；带着它的批注列表分两栏 */ status?: NoteStatus;
  /** 读者点「没改好」时补的一句（W6，2026-12-16 以前的）：下次复制给 Agent 时跟在建议后面 */ again?: string;
  /** 能重新指定位置（Gallery 文档的页面上没画出来的那些，W7）：这一行是个子菜单，重新指定位置、删除这条批注 */ placeable?: boolean;
  /** Markdown 文件的批注（md-annotate）：它在 .md 里的行（从 1 起；exact 为 false 时是它所在整块的行），还没算出来的是 null；找不到、分不清的是上次的行 */
  lines?: { start: number; end: number; exact: boolean } | null;
  /** 这些行是文件另一版的（文件后来改过），或文件只能看原文：行号可能已经过期 */ stale?: boolean;
}

/** 一行批注在列表的哪一栏：页面说的状态；旧数据里的「待你确认」（review）和 0.4 的 done 都算已完成（shared/note-status.mjs statusOf） */
export const noteStatus = (row: AnnotationRow): NoteStatus => (row.status === 'open' ? 'open' : row.status === 'resolved' || (row.status as string | undefined) === 'review' || row.done ? 'resolved' : 'open');

/** 这一页的批注，按页面顺序（报告页没回答时是空的）；here：哪一栏的页面（不给是焦点栏） */
export async function listAnnotations(here: PaneHandle = bindFocused()): Promise<AnnotationRow[]> {
  const answer = await here.command('annotations', { action: 'list' });
  return answer.ok ? (answer.items as AnnotationRow[]) : [];
}

// 列表里最后定位过去的那一页（列表关上时告诉它一声：listClosed）
let located: ReturnType<typeof bindFocused> | null = null;

/**
 * 定位到一条批注：报告页展开藏着它的折叠块、选项卡，把它滚到页面显示区域的上下正中，显示它的卡片，不拿走焦点；列表不关
 * （用户 2026-12-17：“点击已完成的项后，右上角的批注列表选项卡不应该直接退出，而且保持在那里”，未处理的也一样）。
 * 焦点不在报告页里，工作台里的下一次按下（列表里的另一行也算）它听不到，这里告诉它一声
 */
export function locateAnnotation(id: string) {
  const here = bindFocused();
  located = here;
  // note, not id: the command's own id is its answer's (connection.ts)
  void here.command('annotations', { action: 'locate', note: id, ...listOver(paneFrame(here.pane)) });
  addEventListener('pointerdown', () => { void here.command('annotations', { action: 'away' }); }, { capture: true, once: true });
}

/**
 * 开着的列表在那一栏页面的框里盖着的那一块（框里的坐标）：列表不关以后，页面让点出来的那张卡片让开它，被它压着的标记、卡片先收起来，
 * 列表关上（listClosed、按在别处）再回原处（2026-12-17 的视觉检查：宽布局下点出来的卡片几乎整张压在列表下面，「恢复为未处理」看不见）。
 * 列表不在这一栏的框上时什么也不带
 */
function listOver(frame: HTMLIFrameElement | null): { cover?: { left: number; top: number; right: number; bottom: number } } {
  const list = document.querySelector('.annot-list');
  if (!list || !frame) return {};
  const box = list.getBoundingClientRect();
  const at = frame.getBoundingClientRect();
  const left = box.left - at.left - frame.clientLeft;
  const top = box.top - at.top - frame.clientTop;
  const cover = { left, top, right: left + box.width, bottom: top + box.height };
  if (cover.right <= 0 || cover.bottom <= 0 || cover.left >= frame.clientWidth || cover.top >= frame.clientHeight) return {};
  return { cover };
}

/**
 * 批注列表关上了（Esc 等；按在工作台里的，上面那一下按下已经说过了）：从列表里打开的已完成的那条收起来，不再留在原文旁边；
 * 未处理的那张卡片留着，等读者按在别处（和以前点一行、列表随之关上以后一样，比如关上列表再点卡片里的「第 2 处」）。
 * 按进报告页关上的（焦点在页面的框上）不说：那一下按在哪里页面自己知道，按在那张卡片上的不该让它走
 */
export function listClosed() {
  const here = located;
  located = null;
  if (!here?.alive() || document.activeElement instanceof HTMLIFrameElement) return;
  void here.command('annotations', { action: 'away', closed: true });
}

/**
 * 重新指定位置（W7）：报告页把这条批注挂到读者接下来选中的字或块上（分不清的那种先把几处一样的标出来，点一处就是那一处），
 * 批注的字和已完成的标记都不变；页面不认（普通网页的批注、页面没回答）时说一声
 */
export async function placeAnnotation(id: string) {
  const here = bindFocused();
  const answer = await here.command('annotations', { action: 'place', note: id }); // note, not id: a command's own id is the message's id (connection.ts)
  if (!answer.ok) { toast(t('这条批注不能在这里重新指定位置'), { tone: 'error', pane: here.pane }); return; }
  // 接下来读者在页面里选字、按 Esc：焦点给页面（列表关了以后焦点还在工作台上，Esc 页面听不到）；发起的那一栏的页面
  if (here.alive()) paneFrame(here.pane)?.focus({ preventScroll: true });
}

/** 删除列表里的一条（页面上没画出来的那些：找不到原来的位置、分不清的）：和卡片上的删除一样，提示里带撤销 */
export async function removeAnnotation(id: string) {
  const here = bindFocused();
  const answer = await here.command('annotations', { action: 'remove', note: id });
  if (!answer.ok) toast(t('没有删除批注'), { tone: 'error', pane: here.pane });
}

/** 普通网页的批注挂到分不清的那几处里的第 index 处（W2）：页面把批注的锚点换成那一处的字，批注的字和状态不变 */
export function pickAnnotation(id: string, index: number) {
  // note，不用 id：命令自己的 id 是回复认它的（connection.ts），批注的 id 盖上去回复就对不上，等到超时说“没有挂上”（W6 顺手改的）
  const here = bindFocused();
  void here.command('annotations', { action: 'pick', note: id, index }).then(answer => { if (!answer.ok) toast(t('批注没有挂上'), { pane: here.pane }); });
}

/**
 * 复制批注的 Markdown 用界面的语言（shared/annotations.mjs annotationsMarkdown）；count：几条。英文的开头按条数说（en.mjs 里是函数），
 * 所以条数在这里就交给 t()，不留 {0} 给后面填（原来英文界面复制出来是 “These are my undefined annotations”，2026-12-16 notes-align 查出）
 */
const words = (count: number) => ({
  head: t('以下是我对这份文档的批注，共 {0} 条。请逐条按“建议”修改底稿；每条给出它在文档里的位置、块的 data-block-id、批注的原文和批注 id。改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。', count),
  headOne: t('以下是我对这份文档的一条批注。请按“建议”修改底稿；它给出在文档里的位置、块的 data-block-id、批注的原文和批注 id。改完运行 `gallery notes done <文件> <批注 id>`。'),
  report: t('文档@doc'),
  source: t('底稿'),
  block: t('块'),
  whole: t('（整块）'),
  noId: t('（还没有 id，按原文找）'),
  noteId: t('批注 id'),
  suggestion: t('建议@note'),
  body: t('正文'),
  top: t('页首'),
  lost: t('（找不到原来的位置了：这段原文已经改过或删掉，下面是批注时的原文）'),
  ambiguous: t('（文档里有 {0} 处一样的字，分不清是哪一处）'),
  again: t('上次没改好，我补充'),
  edited: t('我已经直接改过的（不用再改，也不要改回去）'),
  editedBlock: t('块 {0}：「{1}」→「{2}」'),
  editedMore: t('还有 {0} 处，见底稿'),
  editedUnsure: t('我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全，说不准改了哪些，没有列出。改之前先读底稿现在的样子，不要按你手上的旧内容改回去。'),
  colon: t('：'),
  comma: t('，'),
});

interface CopyData { title: string; path: string; items: { id?: string; where: string[]; top?: boolean; blocks: string[]; whole: boolean; quote: string; text: string; state?: string; count?: number; again?: string }[];
  /** 读者上次复制以后在 Gallery 里自己改过的字（W7，按块）：写在批注前面，Agent 不要改回去；editedUnsure：历史版本没有留全，说不准（W7b 的评审） */ edited?: { block: string; before: string; after: string }[]; editedMore?: number; editedUnsure?: boolean }
/** 普通网页的复制批注（MF-12）：每条的原文、前后文、源文件行号（页面脚本生成的字没有）和建议 */
interface WebCopyData { kind: 'web'; title: string; path: string; items: { id?: string; quote: string; prefix: string; suffix: string; line: number | null; state: string; count?: number; occurrence?: number; of?: number; text: string; again?: string;
  /** 元素和区域的批注（W5）：哪种元素、它的选择器、页面上的路径、区域在它里面的位置、源文件里没有的（页面脚本写的）字 */ target?: 'element' | 'area'; element?: { kind: string; tag: string; selector: string | null }; path?: [string, number][] | null; area?: { x: number; y: number; w: number; h: number }; more?: boolean; scripted?: string[];
    /** 页面脚本改过它的地址（src、href），按其他属性找到的（W5 的评审） */ readdressed?: boolean }[];
  /** 读者上次复制以后在 Gallery 里自己改过的字（W6）：写在批注前面，Agent 不要改回去；editedUnsure 同上 */ edited?: { line: number; before: string; after: string }[]; editedMore?: number; editedUnsure?: boolean }

/** Markdown 文件的复制批注（md-annotate）：每条的原文、建议和它在 .md 里的行；找不到、分不清的说上次在哪一行，行号可能过期的说一声 */
interface MdCopyData { kind: 'markdown'; title: string; path: string; version?: string; why?: string; items: { quote: string; text: string; lines: { start: number; end: number; exact: boolean } | null; stale?: boolean; state?: string; count?: number; again?: string; id?: string }[];
  /** 读者上次复制以后在 Gallery 里自己改过的字（按块，没有行号）：写在批注前面，Agent 不要改回去；editedUnsure 同上 */ edited?: { line?: number; before: string; after: string }[]; editedMore?: number; editedUnsure?: boolean }

/** Markdown 文件的批注用界面的语言：列表里每条的行号小字和复制给 Agent 的字（shared/md-notes.mjs） */
const mdWords = () => ({
  head: t('以下是我对这份 Markdown 文件的批注，共 {0} 条。请逐条按“建议”修改源文件，只改它给出的行，不要往文件里加批注标记、注释或 id。每条给出它在源文件里的行号、批注的原文（页面上显示的字，Markdown 标记已去掉）和批注 id；标“整块”的，行号是它所在的整块。改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。'),
  headOne: t('以下是我对这份 Markdown 文件的一条批注。请按“建议”修改源文件，只改它给出的行，不要往文件里加批注标记、注释或 id。它给出在源文件里的行号、批注的原文（页面上显示的字，Markdown 标记已去掉）和批注 id；标“整块”的，行号是它所在的整块。改完运行 `gallery notes done <文件> <批注 id>`。'),
  doc: t('文档@doc'),
  source: t('源文件'),
  line: t('第 {0} 行@line'),
  span: t('第 {0}–{1} 行@line'),
  whole: t('（整块）'),
  block: t('整块@line'),
  last: t('上次在{0}'),
  lastParen: t('（上次在{0}）'),
  stale: t('行号可能过期'),
  staleSaid: t('行号是上次算的，文件后来改过，可能已经不准：先用下面的原文在文件里核对，不要只凭行号改。'),
  lost: t('原文找不到了'),
  lostSaid: t('原文现在找不到了{0}：这段字已经改过或删掉，下面是批注时的原文。先问用户怎么办，不要凭旧行号改别处。'),
  ambiguous: t('有 {0} 处一样的字'),
  ambiguousSaid: t('文件里有 {0} 处一样的字，分不清是哪一处{1}。先问用户是哪一处，不要猜。'),
  noLines: t('没有行号：按下面的原文在文件里找。'),
  unread: t('这个文件现在只能看原文（{0}），没有重新核对批注的位置，行号是上次的：先用下面的原文在文件里核对，不要只凭行号改。'),
  unreadFound: t('这个文件现在只能看原文（{0}），批注的位置是按原文在文件里找的：找到的给出原文所在的那几行；标“行号可能过期”的没找到，行号是上次的。先用下面的原文在文件里核对，不要只凭行号改。'),
  whyLarge: t('超过 2 MB'),
  whyEncoding: t('不是 UTF-8'),
  whySlow: t('读起来太费时或太复杂'),
  suggestion: t('建议@note'),
  noteId: t('批注 id'),
  again: t('上次没改好，我补充'),
  edited: t('我已经直接改过的（不用再改，也不要改回去）'),
  editedLine: t('第 {0} 行：「{1}」→「{2}」'),
  editedWords: t('「{0}」→「{1}」'),
  editedMore: t('还有 {0} 处，见源文件'),
  editedUnsure: t('我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全，说不准改了哪些，没有列出。改之前先读源文件现在的样子，不要按你手上的旧内容改回去。'),
  colon: t('：'),
  comma: t('，'),
});

/**
 * Markdown 文件的批注在列表里的行号小字（md-annotate）：「第 12 行」「第 12–14 行（整块）」，行号可能过期的加「行号可能过期」，
 * 找不到、分不清的写「上次在第 12 行」；没有行号的（Gallery 文档、网页的批注，还没算出来的）没有。tip：行号不准时一句说明，悬停显示
 */
export function rowPlace(row: AnnotationRow): { text: string; tip?: string } | null {
  if (!row.lines) return null;
  const found = !row.lost && !row.ambiguous;
  const text = mdLinesSaid({ lines: row.lines, found, stale: found && row.stale === true }, mdWords());
  if (!text) return null;
  if (!found) return { text, tip: t('原文现在找不到，这是它上次在的行；批注不会凭行号挪到别处') };
  return { text, tip: row.stale ? t('行号是上次算的，文件后来改过，可能已经不准') : undefined };
}

/** 普通网页的复制批注用界面的语言（shared/web-notes.mjs webNotesMarkdown） */
const webWords = () => ({
  head: t('以下是我对这个网页的批注，共 {0} 条。请逐条按“建议”修改源文件；每条给出批注的原文、它在源文件里的行号（页面脚本生成的字没有行号，按原文和前后文找）和批注 id。改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。'),
  headOne: t('以下是我对这个网页的一条批注。请按“建议”修改源文件；它给出批注的原文、它在源文件里的行号（页面脚本生成的字没有行号，按原文和前后文找）和批注 id。改完运行 `gallery notes done <文件> <批注 id>`。'),
  page: t('网页'),
  source: t('源文件'),
  line: t('第 {0} 行@text'),
  several: t('（源文件里有 {0} 处一样的字，这是第 {1} 处）'),
  moved: t('（这段字改过，按原文和前后文核对）'),
  ambiguous: t('源文件里有 {0} 处一样的字，分不清是哪一处（没有行号，按原文和前后文找）'),
  dynamic: t('页面脚本生成的字（源文件里没有）'),
  gone: t('源文件改过，里面找不到这段字了'),
  unread: t('源文件没有读（超过 2 MB、不是 UTF-8 或太费时），按原文和前后文找'),
  context: t('前后文'),
  suggestion: t('建议@note'),
  noteId: t('批注 id'),
  colon: t('：'),
  again: t('上次没改好，我补充'),
  edited: t('我已经直接改过的（不用再改，也不要改回去）'),
  editedLine: t('第 {0} 行：「{1}」→「{2}」'),
  editedMore: t('还有 {0} 处，见源文件'),
  editedUnsure: t('我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全，说不准改了哪些，没有列出。改之前先读源文件现在的样子，不要按你手上的旧内容改回去。'),
  // 元素和区域的批注（W5）
  element: t('元素：{0}'),
  area: t('区域：{0}里的一块（从左边 {1}、上边 {2} 起，宽 {3}、高 {4}）'),
  pagePath: t('（页面上的路径 {0}）'),
  sourceLine: t('源文件第 {0} 行'),
  comma: t('，'),
  and: t('、'),
  elementWords: t('文字开头'),
  elementMoved: t('（这个元素的字改过，按文字核对）'),
  elementReaddressed: t('（页面脚本改过它的地址，按其他属性核对）'),
  elementUnread: t('没有在源文件里核对这个元素（页面上同类的元素太多、文件超过 2 MB、不是 UTF-8 或太费时），按选择器和文字找'),
  elementAmbiguous: t('源文件里有 {0} 个一样的元素，分不清是哪一个（没有行号，按选择器和文字找）'),
  elementDynamic: t('这个元素是页面脚本生成的，源文件里没有（按选择器和文字找）'),
  elementGone: t('源文件改过，里面找不到这个元素了'),
  scripted: t('其中{0}是页面脚本写的，源文件里没有'),
  'kind:card': t('卡片'),
  'kind:group': t('区块'),
  'kind:image': t('图片'),
  'kind:video': t('视频'),
  'kind:button': t('按钮'),
  'kind:link': t('链接'),
  'kind:heading': t('标题'),
  'kind:paragraph': t('段落'),
  'kind:list': t('列表'),
  'kind:item': t('列表项'),
  'kind:table': t('表格'),
  'kind:cell': t('单元格'),
  'kind:code': t('代码'),
  'kind:quote': t('引用'),
  'kind:field': t('输入框'),
  'kind:element': t('元素'),
});

/** 复制给 Agent 的那段字（annotationsText）：Markdown、几条、写进去的批注 id（页面顺序） */
export interface AnnotationsText { text: string; count: number; ids: string[] }

/**
 * 给本地 Agent 的那段 Markdown（复制批注、复制这一条给 Agent、发送给 Agent… 都用它）：发起的那一栏 here 的报告页先存好还在打的字，
 * dev:local 对着底稿查过一遍（字已经删掉的批注不写），按页面顺序写成说明、标题、底稿路径，每条的位置、块的 id、原文和建议，用界面的语言。
 * ids 不给：未处理的全部（页面的 copy）；只有一个：那一条，不管它的状态（copyOne）；几个：未处理的里按这些 id 挑出来再写，开头的“共 N 条”跟着变
 * （发送给 Agent 的勾选，0.5.2）。每问一次服务记一次“复制过”，下次的“我已经直接改过的”从这一刻算，所以一次复制、一次发送只问一次。
 * 页面不答、还有没存上的批注时抛出读者看的话
 */
export async function annotationsText(here: PaneHandle, ids?: string[]): Promise<AnnotationsText> {
  const one = ids?.length === 1 ? ids[0] : null;
  const answer = await here.command('annotations', one ? { action: 'copyOne', note: one } : { action: 'copy' }, 30000);
  // 普通网页还有批注没存上（W1）：这次不复制，说有几条，剪贴板不动
  if (!answer.ok && answer.reason === 'unsaved') throw new Error(t('有 {0} 条批注还没存上，先在卡片里重试', answer.count as number));
  if (!answer.ok) throw new Error(answer.reason === 'offline' ? t('没有连上本地服务') : answer.reason === 'gone' ? t('页面换了，没有读到批注') : t('没有读到批注'));
  const whole = answer.data as CopyData | WebCopyData | MdCopyData;
  const wanted = ids && !one ? new Set(ids) : null;
  const data = (wanted ? { ...whole, items: (whole.items as { id?: string }[]).filter(item => typeof item.id === 'string' && wanted.has(item.id)) } : whole) as CopyData | WebCopyData | MdCopyData;
  const count = data.items.length;
  const listed = (data.items as { id?: string }[]).flatMap(item => (typeof item.id === 'string' ? [item.id] : []));
  if ('kind' in data && data.kind === 'web') return { text: webNotesMarkdown(data, webWords()), count, ids: listed };
  if ('kind' in data && data.kind === 'markdown') return { text: mdNotesMarkdown(data, mdWords()), count, ids: listed };
  return { text: annotationsMarkdown(data as CopyData, words(count)), count, ids: listed };
}

/**
 * 复制批注（id：只复制这一条，列表里一行的「复制这一条给 Agent」，W6；ids：发送给 Agent… 里勾着的那几条，它的「复制」）：写的是 annotationsText 那段。
 * 和复制页面内容一样，在点的那一刻就开始写剪贴板。提示总会显示（减少通知时也显示）。here：发起的那一栏（不给是焦点栏）
 */
export function copyAnnotations(id?: string, { here = bindFocused(), ids }: { here?: PaneHandle; ids?: string[] } = {}) {
  // 页面回答之前读者点进了另一栏：复制的、说的还是这一栏的（SV8）
  let failed: Error | null = null;
  let count = 0;
  const text = annotationsText(here, id ? [id] : ids).then(made => { count = made.count; return made.text; }).catch((error: Error) => { failed = error; throw error; });
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })])
    : text.then(value => navigator.clipboard.writeText(value));
  return written.then(
    () => { toast(count === 1 ? t('已复制 1 条批注') : t('已复制 {0} 条批注', count), { pane: here.pane }); return true; },
    (error: Error) => { toast(t('没有复制：{0}', (failed ?? error).message), { tone: 'error', duration: 5000, pane: here.pane }); return false; },
  );
}

/** 显示着 slug 那份文档、答得了 annotate 的每一栏的页面重读批注（撤销全部删除以后：哪一栏显示着它都要，不只是焦点栏，SV8） */
function refreshShowing(slug: string) {
  for (const pane of panesShown()) if (paneState(pane).slug === slug && can('annotate', paneState(pane))) void bindPane(pane).command('annotate', { refresh: true });
}

/** 撤销全部删除：按那份文档的条目交给它的文件夹的运行时（换了文档也放回原来那份）；打开着的正是它，就让它重读 */
async function restoreAnnotations(slug: string, items: unknown[]) {
  // 文件夹里的文档：放回它的文件夹的运行时（slug 是条目 ~fp-<文件夹 id>/<文件 id>）
  const draft = draftParts(slug);
  if (draft) {
    try {
      await restoreAnnotationsDraft(draft.ws, draft.slug, items);
    } catch { toast(t('没有恢复批注'), { tone: 'error' }); return; }
    refreshShowing(slug);
    return;
  }
  const post = async (fresh: boolean) => {
    const token = await editToken(fresh).catch(() => '');
    const response = await fetch('/__gallery/edit/annotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': token },
      body: JSON.stringify({ slug, restore: items }),
    }).catch(() => null);
    return (await response?.json().catch(() => null)) ?? { ok: false, reason: 'offline' };
  };
  let answer = await post(false);
  if (!answer.ok && answer.reason === 'token') answer = await post(true); // 服务器换了令牌：重新取一次
  if (!answer.ok) { toast(t('没有恢复批注'), { tone: 'error' }); return; }
  refreshShowing(slug);
}

/** 批注删掉了：提示说几条，里面带撤销（不弹确认框）；提示总会显示（它带着撤销）。pane：在哪一栏删的（提示条在那一栏下方） */
export function offerAnnotations(slug: string | null, removed: unknown[], pane?: string) {
  toast(removed.length === 1 ? t('已删除 1 条批注') : t('已删除 {0} 条批注', removed.length), {
    ...(pane ? { pane } : {}),
    action: t('撤销'),
    duration: 6000,
    onAction: () => { if (slug) void restoreAnnotations(slug, removed); },
  });
}

/**
 * 删除已完成：已完成的那些，其余不动（报告页先存好还在打的字）；和全部删除一样提示，里面带撤销。
 * 没有已完成的时候菜单里没有这一行，这里不会被调用。
 */
export async function deleteDoneAnnotations() {
  const here = bindFocused();
  const slug = here.slug;
  const answer = await here.command('annotations', { action: 'clearDone' });
  if (!answer.ok) { toast(t('没有删除批注'), { tone: 'error', pane: here.pane }); return; }
  offerAnnotations(draftParts(slug ?? '') ? slug : (answer.slug as string | undefined) ?? slug, (answer.removed as unknown[]) ?? [], here.pane);
}

/** 全部删除：这一页的全部批注（报告页先存好还在打的字） */
export async function deleteAnnotations() {
  const here = bindFocused();
  const slug = here.slug;
  const answer = await here.command('annotations', { action: 'clear' });
  if (!answer.ok) { toast(t('没有删除批注'), { tone: 'error', pane: here.pane }); return; }
  // 文件夹里的文档的页面答的是它的文件 id；撤销要的是条目（~fp-<文件夹 id>/<文件 id>），打开着的会话的 slug
  offerAnnotations(draftParts(slug ?? '') ? slug : (answer.slug as string | undefined) ?? slug, (answer.removed as unknown[]) ?? [], here.pane);
}

// ---------- 处理状态（W6，shared/note-status.mjs；docs/workbench.md「批注」）：未处理、已完成 ----------
// 都经报告页去做（会话命令 annotations），它先存好还在打的字；批注的 id 放在 note 里（命令自己的 id 是回复认它的，connection.ts）。
// 2026-12-16 起没有「待你确认」：Agent 说改好了（gallery notes done）就是已完成，改得对不对看文档自己的 Agent 修改审阅

export type NoteStatus = 'open' | 'resolved';

/** 标为已完成：这条批注不用 Agent 再改了 */
export async function resolveAnnotation(id: string) {
  const here = bindFocused();
  const answer = await here.command('annotations', { action: 'resolve', note: id });
  if (!answer.ok) toast(t('批注的状态没有改成'), { tone: 'error', pane: here.pane });
  return answer.ok;
}

/** 恢复为未处理（again：补的一句，可以不写）：回到未处理，下次复制批注时交给 Agent */
export async function reopenAnnotation(id: string, again = '') {
  const here = bindFocused();
  const answer = await here.command('annotations', { action: 'reopen', note: id, again });
  if (!answer.ok) toast(t('批注的状态没有改成'), { tone: 'error', pane: here.pane });
  return answer.ok;
}


