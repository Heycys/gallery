import { parseDocumentRef, refText } from '../../../../shared/document-ref.mjs';
import { BLOCKS_MOST, cutWords, saveOf } from '../../../../shared/presence.mjs';
import { fileOfEntry, isFolderEntry } from '../../../../shared/project-id.mjs';
import { editToken } from '../../workspace/api';
import { exportFile, type ExportFormat } from '../../workspace/transfer';
import { PANE_IDS, focusedPane, paneState, paneStore } from '../../session/panes';
import { savedIn } from '../../session/guard';

/**
 * 扩展读文档、批注和选中的字（0.5.2，skills/gallery/references/extensions.md「Documents, notes and the selection」，
 * docs/workbench.md「Extensions: documents, notes and the selection」）：api.documents、api.notes、api.selection 在这里做，
 * runtime.tsx 只把它们放进 api。读的是服务的 GET /__gallery/documents/resolve、list、notes（src/server/document-api.mjs，带令牌），
 * 回答里没有绝对路径。引用的写法认 shared/document-ref.mjs 的那几种（onRoute 给的 route 原样传回来也行）；不给引用时是当前路由的文档。
 * 失败一律回 { ok: false, reason }，不抛：连不上服务、令牌不对是 offline；引用不认得是 ref；找不到是 missing；旧工作区的对不上迁移记录是 rebind。
 */

/** 路由里的文档（route.document）：当前打开的是本地文件夹里的文档、或单独打开的文件时有，别的（首页、自定义页、扩展的页）是 null */
export interface DocumentRoute { ref: string; fileId: string; folder: string | null; loose: boolean; format: string | null }
type Failure = { ok: false; reason: string; message?: string; version?: string | null };
type Answer = { ok: true; [field: string]: unknown } | Failure;
type Resolved = { ok: true; ref: string; fileId: string; version: string | null; format: string | null; [field: string]: unknown };

/** 条目 entry（~fp-<文件夹 id>/<文件 id>；单独打开的文件两段是同一个 id）的 route.document；format 是工作台列表里它的格式 */
export function routeDocument(entry: string | null | undefined, format: string | null | undefined): DocumentRoute | null {
  if (!isFolderEntry(entry)) return null;
  const fileId = fileOfEntry(entry)!;
  const folder = entry!.slice(1, entry!.indexOf('/'));
  const loose = folder === `fp-${fileId}`;
  return { ref: entry!, fileId, folder: loose ? null : folder, loose, format: format ?? null };
}

const offline: Failure = { ok: false, reason: 'offline' };

/** 服务的 GET /__gallery/documents/<route>：令牌失效时刷新再试一次；连不上、令牌一直不对、回答不是 JSON 都是 offline */
async function ask(route: 'resolve' | 'list' | 'notes', query: Record<string, string>): Promise<Answer> {
  for (const fresh of [false, true]) {
    const token = await editToken(fresh).catch(() => null);
    if (!token) return offline;
    const response = await fetch(`/__gallery/documents/${route}?${new URLSearchParams(query)}`, { headers: { 'X-Gallery-Token': token }, cache: 'no-store' }).catch(() => null);
    const body = response ? await response.json().catch(() => null) : null;
    if (!body || typeof body.ok !== 'boolean') return offline;
    if (response!.status === 403) { if (!fresh && body.reason === 'token') continue; return offline; }
    return body;
  }
  return offline;
}

/** value（扩展给的引用；不给是当前路由的文档 current）说成服务认的 ?ref=，或者失败 */
function refOf(value: unknown, current: () => DocumentRoute | null): string | Failure {
  if (value === undefined || value === null) return current()?.ref ?? { ok: false, reason: 'ref', message: 'No document is open' };
  const words = refText(parseDocumentRef(value));
  return words ?? { ok: false, reason: 'ref' };
}

/** 一栏开着这一篇时它的保存状态：{ saved, conflict }，没开着是 null */
/** 这一栏开着的是不是这个文件（按文件 id 比，同 session/guard.ts 的 shows：栏的条目和回答的 ref 写法不同也认得） */
const showsFile = (slug: string | null, fileId: string) => slug !== null && fileOfEntry(slug) === fileId;

function openOf(fileId: string) {
  const pane = PANE_IDS.find(id => { const state = paneState(id); return showsFile(state.slug, fileId) && state.connected; });
  if (!pane) return null;
  const flags = paneState(pane).flags;
  return { saved: saveOf(flags) === 'saved', conflict: (flags?.conflicts ?? 0) > 0 };
}

async function resolve(value: unknown, current: () => DocumentRoute | null): Promise<Answer> {
  const ref = refOf(value, current);
  if (typeof ref !== 'string') return ref;
  const answer = await ask('resolve', { ref });
  return answer.ok ? { ...answer, open: openOf(String(answer.fileId)) } : answer;
}

const FORMATS: ExportFormat[] = ['html', 'markdown', 'pdf', 'docx'];

/**
 * 导出（api.documents.export）：给了 version 而文件已不是这一版，回 reason version 和现在的版本；然后照「导出」的路走：开着它的栏先存好
 * （commands.ts exportPage 那两行），存完它若已是另一版也回 version；导出（workspace/transfer.ts exportFile，选项是导出对话框的默认），
 * 导完再比一次版本，导出的这段时间里文件又变了也回 version（导出的可能是两版混着的）。成功时 { ok, ref, name, blob, version }
 */
async function exportDocument(value: unknown, options: { format?: unknown; version?: unknown } | undefined, current: () => DocumentRoute | null): Promise<Answer> {
  const format = options?.format ?? 'html';
  if (!FORMATS.includes(format as ExportFormat)) return { ok: false, reason: 'format', message: `format is one of ${FORMATS.join(', ')}` };
  const wanted = typeof options?.version === 'string' ? options.version : null;
  const first = await resolve(value, current);
  if (!first.ok) return first;
  const ref = String(first.ref);
  if (wanted && first.version !== wanted) return { ok: false, reason: 'version', version: (first.version as string | null) ?? null };
  for (const pane of PANE_IDS) {
    const slug = paneState(pane).slug;
    if (slug !== null && showsFile(slug, String(first.fileId)) && !(await savedIn(pane, slug))) return { ok: false, reason: 'unsaved' };
  }
  const before = await ask('resolve', { ref });
  if (!before.ok) return before;
  const version = (before as Resolved).version ?? null;
  if (wanted && version !== wanted) return { ok: false, reason: 'version', version };
  let made: { name: string; blob: Blob };
  try {
    made = await exportFile(ref, { format: format as ExportFormat, content: 'everything', subpages: false, folders: true, paper: 'A4', scale: 1 });
  } catch (error) {
    return { ok: false, reason: (error as { reason?: string }).reason ?? 'export', message: (error as Error).message };
  }
  const after = await ask('resolve', { ref });
  if (!after.ok) return after;
  if ((after as Resolved).version !== version) return { ok: false, reason: 'version', version: (after as Resolved).version ?? null };
  return { ok: true, ref, name: made.name, blob: made.blob, version };
}

/** 选中的字（api.selection.current）：只在用户手势里给（没有 navigator.userActivation 的浏览器当它是），只给焦点栏那一篇 */
async function currentSelection(value: unknown): Promise<Answer> {
  const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  if (activation && !activation.isActive) return { ok: false, reason: 'gesture' };
  const state = paneState(focusedPane());
  const entry = state.slug;
  if (!isFolderEntry(entry)) return { ok: false, reason: 'none' };
  if (value !== undefined && value !== null) {
    const parsed = parseDocumentRef(value);
    if (!parsed) return { ok: false, reason: 'ref' };
    let fileId = parsed.kind === 'file' ? parsed.fileId : null;
    if (fileId !== fileOfEntry(entry)) {
      const found = await ask('resolve', { ref: refText(parsed)! });
      if (!found.ok) return found;
      fileId = String(found.fileId);
    }
    if (fileId !== fileOfEntry(entry)) return { ok: false, reason: 'other' };
  }
  const selection = state.focus?.selection;
  if (!selection) return { ok: false, reason: 'empty' };
  const words = cutWords(selection.text);
  return {
    ok: true, ref: entry!, kind: selection.kind, text: words.text, truncated: words.more, blocks: (selection.blocks ?? []).slice(0, BLOCKS_MOST),
    ...(selection.lines ? { lines: selection.lines } : {}), ...(selection.version ? { version: selection.version } : {}),
  };
}

/** 批注变化时多久取一次（窗口看得见时） */
export const NOTES_POLL = 3000;

/**
 * api.notes.onChange：先取一次就回调，之后窗口看得见时每 NOTES_POLL 毫秒取一次，版本、批注的 id 或状态变了才回调；开着这一篇的栏里批注数变了、
 * 窗口又看得见了，立刻取一次。取不到（连不上）不回调，下一次补上。返回取消订阅
 */
function watchNotes(value: unknown, callback: (answer: Answer) => void, current: () => DocumentRoute | null): () => void {
  const ref = refOf(value, current);
  if (typeof ref !== 'string') { queueMicrotask(() => callback(ref)); return () => {}; }
  let stopped = false, seen: string | null = null, canonical = '', busy = false, again = false;
  const take = async () => {
    if (stopped) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      const answer = await ask('notes', { ref });
      if (stopped || answer.reason === 'offline') return;
      if (answer.ok) canonical = String(answer.fileId);
      const key = answer.ok ? JSON.stringify([answer.version, (answer.notes as { id: string; status?: string; done?: boolean }[]).map(note => [note.id, note.status ?? note.done])]) : JSON.stringify([answer.reason]);
      if (key === seen) return;
      seen = key;
      callback(answer);
    } finally {
      busy = false;
      if (again && !stopped) { again = false; void take(); }
    }
  };
  const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void take(); }, NOTES_POLL);
  const visible = () => { if (document.visibilityState === 'visible') void take(); };
  document.addEventListener('visibilitychange', visible);
  // 开着它的栏里批注数变了：立刻取一次
  const counts = new Map<string, number | undefined>();
  const offs = PANE_IDS.map(pane => paneStore(pane).subscribe(() => {
    const state = paneState(pane);
    const count = canonical && showsFile(state.slug, canonical) ? state.annotations : undefined;
    if (count !== undefined && counts.has(pane) && counts.get(pane) !== count) void take();
    counts.set(pane, count);
  }));
  void take();
  return () => { stopped = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', visible); offs.forEach(off => off()); };
}

/**
 * 一个扩展的 api.documents、api.notes、api.selection。current：当前路由的文档；report：扩展的回调抛的错（照 onRoute 记成扩展的错）；
 * hold：订阅的取消交给扩展的清理（停用、卸载时一起取消），返回扩展调的那个取消
 */
export function documentsApi({ current, report, hold }: { current: () => DocumentRoute | null; report: (error: unknown) => void; hold: (off: () => void) => () => void }) {
  return {
    documents: Object.freeze({
      resolve: (ref?: unknown) => resolve(ref, current),
      list: (options: { folder?: string; cursor?: string; limit?: number } = {}) => ask('list', Object.fromEntries(Object.entries({ folder: options.folder, cursor: options.cursor, limit: options.limit === undefined ? undefined : String(options.limit) }).filter(([, value]) => typeof value === 'string')) as Record<string, string>),
      export: (ref: unknown, options?: { format?: unknown; version?: unknown }) => exportDocument(ref, options, current),
    }),
    notes: Object.freeze({
      list: async (ref?: unknown) => { const words = refOf(ref, current); return typeof words === 'string' ? ask('notes', { ref: words }) : words; },
      onChange: (ref: unknown, callback: (answer: Answer) => void) => {
        if (typeof callback !== 'function') throw new TypeError('api.notes.onChange(ref, callback): callback is a function');
        return hold(watchNotes(ref, answer => { try { callback(answer); } catch (error) { report(error); } }, current));
      },
    }),
    selection: Object.freeze({ current: (ref?: unknown) => currentSelection(ref) }),
  };
}
