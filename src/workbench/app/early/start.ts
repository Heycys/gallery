import { devicePx } from '../lib/devicePx';
import { miniWindow } from '../windowKind';
import { projectHash, splitDocumentHash } from '../../../shared/page-address.mjs';
import { shortPageId } from '../../../shared/page-links.mjs';
import { isFolderId } from '../../../shared/project-id.mjs';
import { KEYS, NEW_KEYS } from '../../../shared/renamed-storage.mjs';
import { projectBase } from '../../../shared/workspace-address.mjs';
import type { Early, EarlyDoc } from './types';

/**
 * 工作台的 HTML 一到就跑的一小段（docs/workbench.md「Starting」）：写在页面 <head> 最前面（src/workbench/early-script.mjs 打成一段放进去，
 * 发行版和 dev:local 一样），不等工作台自己的脚本下载、运行、画第一帧。它做三件，做完就把结果交给工作台（window.galleryEarly，early/taken.ts 取）：
 * - 读者选过的外观写上 data-theme：脚本来之前的那几帧就是它，选了深色的不先白一下；
 * - 先问目录（GET outline），工作台第一次读目录就用这一份；它排在文档前面，文档大、服务器要算一会儿时，侧栏不跟着等；
 * - 地址说的是文件夹里的一篇文档：问它是哪一篇（和 state/folders.ts learnFolderAddress 问的一样），马上开始载入它的页面，框先藏着、
 *   放在它将来的位置、一样大；工作台打开的就是它时把这个框挪进报告区（moveBefore，页面不重新载入），不是就丢掉。
 * 另一个窗口移过来的标签（?handoff=<id>，state/windowHandoff.ts）也这样：读者的位置从交接记录里读，一开始就给页面（data-view，和报告区自己建的框一样）；
 * 外壳为拖出来的标签备着的窗口（?waiting=<id>）也是，页面先载入好，标签交来时换上；记录里的版本是那个窗口存好以后的，交来时版本、位置变了就不用
 * 这一页（early/taken.ts keepEarly）。?waiting= 没有记录的只问目录，不载入文档。
 * 拿不准的都不做，照原来的走：没问到、找不到、浏览器没有 moveBefore。
 */

const stored = (key: string): unknown => {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; }
};
const ask = async (address: string) => (await fetch(address, { cache: 'no-store' })).json();
/** 问不到时是 null：工作台自己再问一次，照它的规矩说 */
const quietly = <T>(answer: Promise<T>): Promise<T | null> => answer.catch(() => null);

const picked = stored(KEYS.theme);
if (picked === 'light' || picked === 'dark') document.documentElement.setAttribute('data-theme', picked);

const raw = (() => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } })();
const { hash, face } = splitDocumentHash(raw);
const query = new URLSearchParams(location.search);
const waits = query.get('waiting');
const handoff = query.get('handoff') ?? waits;
const record = handoff ? stored(NEW_KEYS.handoff + handoff) as { view?: unknown } | null : null;
const early: Early = { outline: quietly(ask('/__gallery/workspace/outline')), hash, doc: null, page: null, waits };
window.galleryEarly = early;

/** 地址说的那一篇：文件夹、它的链接、服务器说它是哪个文件；不是文件夹里的文档、没有它时 null */
async function find(): Promise<EarlyDoc | null> {
  const page = shortPageId(hash);
  const at = projectHash(page ? (await ask(`/__gallery/workspace/resolve?page=${page}`)).entry ?? '' : hash);
  if (!at || !isFolderId(at.project)) return null;
  const answer = await ask(`${projectBase(at.project)}/__gallery/folder/doc?id=${encodeURIComponent(at.name)}`);
  return answer.ok && typeof answer.doc?.id === 'string' ? { folder: at.project, link: at.name, doc: answer.doc } : null;
}

/** 报告区将来的位置（侧栏右边、顶栏下面）：换过去时页面不重排；差一点（沙盒的横幅）也只是多排一次 */
function place() {
  const sidebar = stored(KEYS.sidebar) as { expanded?: unknown; width?: unknown } | null;
  const beside = !miniWindow() && !matchMedia('(max-width: 768px)').matches && sidebar?.expanded !== false;
  const width = typeof sidebar?.width === 'number' && Number.isFinite(sidebar.width) ? Math.min(480, Math.max(216, sidebar.width)) : 270;
  return { left: beside ? devicePx(width) : 0, top: devicePx(44, undefined, 2) };
}

function load({ folder, doc }: EarlyDoc) {
  if (early.over) return;
  // 解析到 <body> 之前就问到了：等它
  if (!document.body) { setTimeout(() => load({ folder, link: '', doc }), 0); return; }
  const frame = document.createElement('iframe');
  // 带块的地址是文档视图；格式没有这个视图时工作台载入的是另一个地址，这个框就丢掉（taken.ts）
  const block = hash.replace(/^~[^/]*\//, '').includes('/');
  const url = `${projectBase(folder)}/generated/${encodeURIComponent(doc.id)}.html${face && !block ? `?view=${face}` : ''}`;
  const { left, top } = place();
  const spot = record?.view ? JSON.stringify(record.view) : null;
  if (spot) {
    // 和 ReportView makeFrame 回到读者的位置时一样：在后台回到那里、画好了再显示，光标等焦点回到页面时再回来
    frame.setAttribute('data-view', spot);
    frame.setAttribute('data-pending', '');
    frame.setAttribute('data-no-focus', '');
  }
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:calc(100vw - ${left}px);height:calc(100vh - ${top}px);border:0;opacity:0;pointer-events:none`;
  // 页面说的话（ready、状态）留着，工作台接手以后照原样再给它一遍
  const heard: MessageEvent[] = [];
  const hear = (event: MessageEvent) => { if (event.source && event.source === frame.contentWindow) heard.push(event); };
  addEventListener('message', hear);
  early.page = { url, view: spot, frame, heard, unhear: () => removeEventListener('message', hear) };
  frame.src = url;
  document.body.append(frame);
}

if (hash && !hash.startsWith('@') && (waits === null || record)) {
  early.doc = quietly(find());
  if ('moveBefore' in Element.prototype) early.begun = early.doc.then(found => { if (found) load(found); });
}
