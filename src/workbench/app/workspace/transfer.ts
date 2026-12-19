import { draftCommand, editToken } from './api';
import { projectBase } from "../../../shared/workspace-address.mjs";
import { draftParts } from './store';
import { t, told } from '../../../shared/i18n/index.mjs';

/**
 * 导入、导出接口：服务的 /__gallery/transfer/*（src/transfer/service.mjs，规格见 docs/workbench.md「Import and export」）：上传在应用宿主，
 * 导出、整页的 Markdown、导入成文档在文档所在文件夹的运行时（/~fp-<文件夹 id>/__gallery/transfer/*）。
 * 和工作区接口一样带令牌、校验 Host、Origin；出错时抛出服务器给的说明，用界面的语言（told）。
 */

export type ExportFormat = 'pdf' | 'html' | 'markdown' | 'docx';
export type ExportContent = 'everything' | 'no_files';
export type Paper = 'A4' | 'A3' | 'Letter' | 'Legal' | 'Tabloid';
export interface ExportOptions { format: ExportFormat; content: ExportContent; subpages: boolean; folders: boolean; paper: Paper; scale: number }

const offline = () => new Error(t('没有连上 Gallery 的本地服务：运行 gallery open 启动它。'));

// 带令牌请求同一个服务；draft 是文件夹的 id（fp-…），路径前缀选它的运行时，不给时是应用宿主（上传）。
// 令牌失效时刷新后重试一次。markdown 和 import 复用 draftCommand。
async function send(name: string, init: RequestInit & { query?: Record<string, string> }, draft?: string): Promise<Response> {
  const url = `${draft ? projectBase(draft) : ''}/__gallery/transfer/${name}${init.query ? `?${new URLSearchParams(init.query)}` : ''}`;
  for (const fresh of [false, true]) {
    const token = await editToken(fresh);
    const response = await fetch(url, { ...init, headers: { ...init.headers, 'X-Gallery-Token': token } }).catch(() => { throw offline(); });
    if (response.status === 403 && !fresh) {
      const body = await response.clone().json().catch(() => null);
      if (body?.reason === 'token') continue;
    }
    return response;
  }
  throw offline();
}

/** 出错的回答：服务器的说明，用界面的语言（told；例如 check：导出前的检查没有通过，哪一页、第一处、共几处），reason 带着 */
async function failure(response: Response): Promise<Error & { reason?: string }> {
  const body = await response.json().catch(() => null);
  return Object.assign(new Error(told(body) ?? t('操作没有成功（HTTP {0}）', response.status)), { reason: body?.reason as string | undefined });
}

/** 导出：服务器做好的文件（单页 PDF 是 PDF 本身，Word 是 .docx 本身，其余是 zip）和它的文件名 */
export async function exportFile(slug: string, options: ExportOptions): Promise<{ name: string; blob: Blob }> {
  // 回答是文件本身（出错时才是 JSON），所以不走 api.ts 的 post()
  const draft = draftParts(slug);
  if (!draft) throw new Error(t('找不到这份文档'));
  const ask = (asked: ExportOptions) => send('export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ws: draft.ws, slug: draft.slug, options: asked }) }, draft.ws);
  const response = await ask(options);
  if (!response.ok) {
    const error = await failure(response);
    // 桌面版、这台电脑上没有 Chrome 或 Edge（reason browser）：同样的导出要 HTML，交给桌面版自己的窗口印成 PDF（desktop/main/pdf.cjs，
    // docs/desktop.md「A PDF with no Chrome or Edge」）；多个文件（zip）或者没有这个接口时照旧报错
    const printPdf = desktopPrinter();
    if (options.format === 'pdf' && error.reason === 'browser' && printPdf) {
      const page = await ask({ ...options, format: 'html' });
      if (!page.ok) throw await failure(page);
      const name = decodeURIComponent(page.headers.get('X-File-Name') ?? '');
      if (!/\.html?$/i.test(name)) throw error;
      const bytes = await printPdf({ html: await page.text(), paper: options.paper, scale: options.scale });
      return { name: name.replace(/\.html?$/i, '.pdf'), blob: new Blob([bytes], { type: 'application/pdf' }) };
    }
    throw error;
  }
  const name = decodeURIComponent(response.headers.get('X-File-Name') ?? 'Export.zip');
  return { name, blob: await response.blob() };
}

type PrintPdf = (options: { html: string; paper: string; scale: number }) => Promise<Uint8Array<ArrayBuffer>>;
/** 桌面版的 printPdf（desktop/preload.cjs，D5）：没有（浏览器里、较早的桌面版）是 null */
function desktopPrinter(): PrintPdf | null {
  const api = (window as Window & { galleryDesktop?: { printPdf?: unknown } }).galleryDesktop;
  return typeof api?.printPdf === 'function' ? (api.printPdf as PrintPdf) : null;
}

/** 整页的 Markdown（复制页面内容）：用保存过的源文件转换，图片、文件链接到本地服务的地址 */
export async function pageMarkdown(slug: string): Promise<string> {
  const draft = draftParts(slug);
  if (!draft) throw new Error(t('找不到这份文档'));
  return (await draftCommand<{ text: string }>(draft.ws, 'markdown', { slug: draft.slug })).text;
}

/**
 * 整页的富文本（复制为富文本：commands.ts copyPageRich）：Gallery 文档、Markdown 用保存过的源文件转成别的程序粘贴的 HTML 和文字
 * （src/server/folder-rich.mjs：图片、图表的图嵌在 HTML 里），notes 说图表、图片、公式成了什么（src/shared/rich-notes.mjs 说给读者）
 */
export async function pageRich(slug: string): Promise<{ html: string; text: string; notes?: Record<string, unknown> }> {
  const draft = draftParts(slug);
  if (!draft) throw new Error(t('找不到这份文档'));
  return draftCommand<{ html: string; text: string; notes?: Record<string, unknown> }>(draft.ws, 'rich', { slug: draft.slug });
}

/**
 * 上传一个要导入的文件（原样作为请求体，最大 5GB）到应用宿主，返回它在服务器上的编号（导入到文件夹时交给那个文件夹的运行时：commands.ts importIntoFolder）。
 * name：它在拖进来、选的文件夹里的路径（「资料/img/点.png」，服务器按它找每一页的图片），单独选的文件是它的文件名
 */
export async function uploadFile(file: File, name = file.name): Promise<string> {
  const response = await send('upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, query: { name } });
  if (!response.ok) throw await failure(response);
  return (await response.json()).id as string;
}
