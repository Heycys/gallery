import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { IMPORT_EXT } from '../../../../shared/import-types.mjs';
import { chosenFolderFiles, droppedFiles, folderImportSet } from '../../../../shared/dropped-files.mjs';
import { Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { closePopover, openMenu, usePopoverOwner } from '../../components/Popover';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { useModalFocus } from '../../lib/modalFocus';
import { toast } from '../../components/Toast';
import { createStore, useStore } from '../../lib/store';
import { cls, storage } from '../../lib/util';
import { exportPage, importIntoFolder } from '../../workspace/commands';
import { columnShown, draftParts, workspaceStore } from '../../workspace/store';
import { foldersStore, loadLevel } from '../../state/folders';
import type { ExportContent, ExportFormat, Paper } from '../../workspace/transfer';
import { canPickFolder, chooseExportFolder, exportFolder, writable, type DirectoryHandle } from '../../workspace/exportFolder';
import './transfer.css';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 导出、导入两个对话框。
 * 导出：宽 320、内边距 24；导出格式、页面内容，PDF 还有页面格式和比例百分比（10 到 200 之间，超出时在取消按钮左侧出红字、
 *   导出按钮不可用）；有子页面的页面（旁边同名的文件夹里有侧栏列出的文档，docs/folders.md「Subpages」）还有「包含子页面」，
 *   默认关、不记：开了导出成一个压缩包，照磁盘上的样子放这一页和那个文件夹（服务器的 subpages-export.mjs）；取消 + 导出。
 *   记住上次的格式和纸张。下拉菜单贴在按钮下方 4px、右对齐、宽 180、不打勾；开关 30×18，200ms 过渡。
 *   保存到：浏览器下载，或选过的文件夹（workspace/exportFolder.ts：系统的选文件夹窗口，记在本机，导出直接写进去），
 *   记住上次选的哪个。
 * 格式是 PDF、HTML、Markdown、Word（.docx：和复制为富文本同一种读法，图片、图表的图都在文件里，src/transfer/rich/word.mjs；没有纸张、比例那几行）：没有数据库，所以没有 CSV 和数据库视图，也没有评论。
 * 0.4.3 的「为子页面创建文件夹」没有了：带子页面的压缩包总是照磁盘上的样子放（子页面就在页面同名的文件夹里）。
 * 导入（5a-E，docs/folders.md「Importing」）：拖放或选择文件（导入认得的格式，ZIP 最大 5GB），样子是工作台的对话框，一块：
 *   首行“导入到 [文件夹 ⌄]”（点它用 Gallery 的菜单换成别的文件夹的根目录），一个拖放区（点它也能选文件），一行说明；每个文件成为那里的一篇 Gallery 文档。
 *   文件夹那一行和栏的 ··· 里的「导入」导入到那里，未选位置时默认导入到「我的文档」。
 *   整个对话框都能拖文件进来，拖着时拖放区变蓝。打开时焦点在「选择文件」上（回车、空格选文件）。
 * 两个都是对话框（lib/modalFocus.ts）：Tab 在里面转，关上时焦点回到打开前的地方；关上时后面的遮罩淡出（lib/afterimage.ts）。
 */

/** 导入到本地文件夹：id 是它的 fp- 编号，dir 是里面的文件夹（相对路径，根是空串） */
/** under：一页的文件 id（导入成它的子页面，S3：dir 是它的同名文件夹，可能还没有） */
type Into = { id: string; dir: string; under?: string };
type Open = { kind: 'export'; slug: string } | { kind: 'import'; into: Into } | null;
const transferStore = createStore<Open>(null);
const close = () => transferStore.set(null);

/**
 * Gallery 和 Markdown 共用四种导出格式。
 */
export const openExport = (slug: string) => { closePopover(); transferStore.set({ kind: 'export', slug }); };
/**
 * 打开导入对话框（侧栏空白处右键的「导入为 Gallery 文档…」，2026-12-17 以前是设置里的「导入」）：导入到「我的文档」，它不在（没登记、找不到）时导入到侧栏里第一个文件夹，
 * 对话框里照旧能换；一个文件夹也没有时没有这一项（canImport）
 */
export const openImport = () => {
  closePopover();
  const into = importPlaces()[0];
  if (into) transferStore.set({ kind: 'import', into: { id: into, dir: '' } });
};
/** 有没有能导入进去的文件夹（侧栏空白处的「导入为 Gallery 文档…」只在有的时候出现） */
export const canImport = () => importPlaces().length > 0;
/** 打开导入对话框，导入到本地文件夹 id 里的 dir（文件夹那一行、栏头、一页那一行的 ＋ 里的「导入为 Gallery 文档…」） */
export const openFolderImport = (id: string, dir: string, under?: string) => { closePopover(); transferStore.set({ kind: 'import', into: { id, dir, ...(under ? { under } : {}) } }); };
/** 能导入进去的文件夹：侧栏里显示着、找得到的（单独打开的文件、被换掉的不算），「我的文档」排第一 */
function importPlaces(ws = workspaceStore.get()) {
  const mine = ws.unified?.default?.id ?? null;
  const ids = ws.meta.groups.flatMap(group => group.folder && columnShown(group, ws) ? [group.folder] : []).filter(id => ws.folders[id] && ws.folders[id].there !== false && !ws.folders[id].loose && !ws.folders[id].replaced);
  return [...new Set(mine && ids.includes(mine) ? [mine, ...ids] : ids)];
}

export function TransferHost() {
  const open = useStore(transferStore);
  if (!open) return null;
  return createPortal(<TransferOverlay key={open.kind === 'export' ? `export:${open.slug}` : `import:${open.into.id}/${open.into.dir}`} open={open} />, document.body);
}

function TransferOverlay({ open }: { open: NonNullable<Open> }) {
  const overlay = useRef<HTMLDivElement>(null);
  useDimFadesOut(overlay);
  return (
    <div ref={overlay} className="xf-overlay" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
      {open.kind === 'export' ? <ExportDialog slug={open.slug} /> : <ImportDialog into={open.into} />}
    </div>
  );
}

/* ---------------- 导出 ---------------- */

const KEY = 'workbench:export-options';
const FORMATS: [ExportFormat, string][] = [['pdf', 'PDF'], ['html', 'HTML'], ['markdown', 'Markdown'], ['docx', 'Word']];
const CONTENTS: [ExportContent, string][] = [['everything', t('所有内容')], ['no_files', t('文件和图片除外')]];
const PAPERS: [Paper, string][][] = [[['A4', 'A4'], ['A3', 'A3']], [['Letter', 'Letter'], ['Legal', 'Legal'], ['Tabloid', 'Tabloid']]];
const scaleOK = (value: number) => value > 0.1 && value < 2;
const pressed = (e: KeyboardEvent, keys = ['Enter', ' ']) => keys.includes(e.key);

/**
 * 这一页有没有子页面（「包含子页面」那一行出不出）：侧栏读到的那一层里它那一行的 kids（同名文件夹里有列出的文档）。侧栏里找不到这一行的
 * 当它没有：侧栏不列它的（按路径打开的、.gitignore 写了的）没有这一行；它那一层还没读过的（从收藏、合集打开，文件夹收着），对话框打开时
 * 读一次那一层（unreadLevel），读到了再看。单独打开的文件没有子页面
 */
function mayHaveSubpages(slug: string) {
  const parts = draftParts(slug);
  if (!parts) return false;
  const folder = workspaceStore.get().folders[parts.ws];
  if (!folder || folder.loose) return false;
  const levels = Object.values(foldersStore.get().levels[parts.ws] ?? {});
  for (const level of levels) {
    if (typeof level !== 'object' || !('documents' in level)) continue;
    const row = level.documents.find(doc => doc.id === parts.slug);
    if (row) return (row.kids?.count ?? 0) > 0;
  }
  return false;
}
/** 这一页在侧栏里的那一层还没读过时：[那一栏, 那一层]；读过了、不是文件夹里的文档时 null */
function unreadLevel(slug: string): [string, string] | null {
  const parts = draftParts(slug);
  const report = workspaceStore.get().reports[slug];
  if (!parts || report?.kind !== 'folder' || report.workspace !== parts.ws || workspaceStore.get().folders[parts.ws]?.loose) return null;
  const rel = report.rel ?? '';
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const level = foldersStore.get().levels[parts.ws]?.[dir];
  return level === undefined ? [parts.ws, dir] : null;
}

function ExportDialog({ slug }: { slug: string }) {
  const saved = storage.get<{ format?: ExportFormat; paper?: Paper; place?: 'download' | 'folder' }>(KEY) ?? {};
  const [format, setFormat] = useState<ExportFormat>(FORMATS.some(([value]) => value === saved.format) ? saved.format! : 'markdown');
  const [paper, setPaper] = useState<Paper>(PAPERS.flat().some(([value]) => value === saved.paper) ? saved.paper! : 'A4');
  const [content, setContent] = useState<ExportContent>('everything');
  const [scaleText, setScaleText] = useState('100');
  const percent = scaleText.trim().replace(/\s*[%％]$/, '').replace(',', '.');
  const scale = /^\d+(?:\.\d*)?$/.test(percent) ? Number(percent) / 100 : NaN;
  const [folder, setFolder] = useState<DirectoryHandle | null>(null);
  const [toFolder, setToFolder] = useState(saved.place === 'folder');
  const [hasSubpages, setHasSubpages] = useState(() => mayHaveSubpages(slug));
  useEffect(() => {
    const unread = hasSubpages ? null : unreadLevel(slug);
    if (!unread) return;
    let live = true;
    void loadLevel(...unread).then(() => { if (live) setHasSubpages(mayHaveSubpages(slug)); });
    return () => { live = false; };
  }, []);
  const [subpages, setSubpages] = useState(false);
  useEffect(() => { void exportFolder().then(handle => { setFolder(handle); if (!handle) setToFolder(false); }); }, []);
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref, () => ref.current?.querySelector<HTMLElement>('[role="button"]'));
  useEffect(() => pushLayer(close), []);
  const valid = format !== 'pdf' || scaleOK(scale);
  // 写进文件夹前要有它的权限（浏览器重开后得在这次点击里再问）；没给就改为浏览器下载
  const run = async () => {
    if (!valid) return;
    storage.set(KEY, { format, paper, place: toFolder && folder ? 'folder' : 'download' });
    const target = toFolder && folder && (await writable(folder)) ? folder : null;
    close();
    void exportPage(slug, { format, content, subpages: hasSubpages && subpages, folders: false, paper, scale: format === 'pdf' ? scale : 1 }, { folder: target, refused: toFolder && folder && !target ? folder.name : undefined });
  };
  const place = (value: string) => {
    if (value === 'download') setToFolder(false);
    else if (value === 'folder') setToFolder(true);
    else void chooseExportFolder().then(handle => { if (handle) { setFolder(handle); setToFolder(true); } });
  };
  const label = (list: [string, string][], value: string) => list.find(([v]) => v === value)?.[1] ?? value;
  return (
    <div className="xf-export" role="dialog" aria-modal="true" aria-label={t('导出')} ref={ref}>
      <SelectRow label={t('导出格式')} value={label(FORMATS, format)} groups={[FORMATS]} onPick={v => setFormat(v as ExportFormat)} />
      <SelectRow label={t('页面内容')} value={label(CONTENTS, content)} groups={[CONTENTS]} onPick={v => setContent(v as ExportContent)} />
      {format === 'pdf' && (
        <>
          <SelectRow label={t('页面格式')} value={paper} groups={PAPERS} onPick={v => setPaper(v as Paper)} />
          <div className="xf-row xf-scale-row">
            <div className="xf-label">{t('比例百分比')}</div>
            <input
              className="xf-scale"
              type="text"
              inputMode="decimal"
              aria-label={t('比例百分比')}
              aria-invalid={!valid}
              aria-describedby={valid ? undefined : 'xf-scale-error'}
              value={scaleText}
              onChange={e => setScaleText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void run(); }}
            />
          </div>
        </>
      )}
      {hasSubpages && (
        <div className="xf-row">
          <div className="xf-label" id="xf-subpages">{t('包含子页面')}</div>
          <div
            role="switch"
            tabIndex={0}
            aria-checked={subpages}
            aria-labelledby="xf-subpages"
            className={cls('mi-switch xf-switch', subpages && 'on')}
            onClick={() => setSubpages(on => !on)}
            onKeyDown={e => { if (pressed(e)) { e.preventDefault(); setSubpages(on => !on); } }}
          >
            <span />
          </div>
        </div>
      )}
      {canPickFolder && (
        <SelectRow
          label={t('保存到')}
          value={toFolder && folder ? folder.name : t('浏览器下载')}
          groups={[[['download', t('浏览器下载')], ...(folder ? [['folder', folder.name] as [string, string]] : [])], [['choose', t('选择文件夹…')]]]}
          onPick={place}
        />
      )}
      <div className="xf-actions">
        {!valid && <span className="xf-error" role="status" id="xf-scale-error">{t('10% < 比例 < 200%')}</span>}
        <button type="button" className="xf-btn gray" onClick={close}>{t('取消')}</button>
        <button type="button" className="xf-btn blue" aria-disabled={!valid || undefined} disabled={!valid} onClick={() => void run()}>{t('导出')}</button>
      </div>
    </div>
  );
}

/** 一行“标签 …… 当前值 ⌄”：点按钮在它下方 4px、右对齐弹出下拉菜单 */
function SelectRow({ label, value, groups, onPick }: { label: string; value: string; groups: [string, string][][]; onPick: (value: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const owner = `export-${label}`;
  const open = usePopoverOwner(owner);
  const show = () => {
    const entries: MenuEntry[] = groups.flatMap((group, i) => [
      ...(i ? [{ kind: 'sep' } as const] : []),
      ...group.map(([v, text]) => ({ label: text, check: text === value, onSelect: () => onPick(v) })),
    ]);
    openMenu(ref.current!, entries, { ownerKey: owner, placement: 'bottom-end', className: 'menu-select' });
  };
  return (
    <div className="xf-row">
      <div className="xf-label">{label}</div>
      <div
        ref={ref}
        role="button"
        tabIndex={0}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} ${value}`}
        className={cls('xf-select', open && 'open')}
        onClick={show}
        onKeyDown={e => { if (pressed(e, ['Enter', ' ', 'ArrowDown'])) { e.preventDefault(); show(); } }}
      >
        <span>{value}</span>
        <Icon name="selectArrows" />
      </div>
    </div>
  );
}

/* ---------------- 导入 ---------------- */

// 选文件时可选的类型：能导入的，再加上图片（和 Markdown 一起选，它引用的图片就一起进来）
const ACCEPT = [...Object.values(IMPORT_EXT).flat(), 'image/*'].join(',');

function ImportDialog({ into: first }: { into: Into }) {
  const [dragging, setDragging] = useState(false);
  const [into, setInto] = useState(first);
  const depth = useRef(0);
  const ws = useStore(workspaceStore);
  const dialog = useRef<HTMLDivElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  useModalFocus(dialog, () => choose.current);
  useEffect(() => pushLayer(close), []);
  const start = (files: File[]) => {
    close();
    void importIntoFolder(files, into.id, into.dir, into.under);
  };
  // 一个文件夹（拖进来的、「选择文件夹」选的，import-pictures）：每个文件带着它在文件夹里的路径，要做成页面的和它们写到的图片一起导入
  // （src/shared/dropped-files.mjs folderImportSet：别的图片不上传；按路径找图片，子文件夹里同名的不会认错）
  const startFolder = (read: Promise<{ files: { file: File; path: string }[]; over: boolean }>) => {
    close();
    const { id, dir, under } = into;
    void (async () => {
      let files;
      try {
        files = (await read).files;
      } catch (error) {
        toast(t('导入失败：{0}', (error as Error).message), { tone: 'error', duration: 6000 });
        return;
      }
      const set = await folderImportSet(files);
      if (!set.pages) { toast(t('文件夹里没有能导入的文件')); return; }
      void importIntoFolder(set.chosen, id, dir, under, { folder: true, over: set.over });
    })();
  };
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = ACCEPT;
    input.addEventListener('change', () => { if (input.files?.length) start([...input.files]); });
    input.click();
  };
  const pickFolder = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.webkitdirectory = true;
    input.addEventListener('change', () => { if (input.files?.length) startFolder(Promise.resolve({ files: chosenFolderFiles([...input.files]), over: false })); });
    input.click();
  };
  const hasFiles = (e: React.DragEvent) => e.dataTransfer?.types.includes('Files');
  const folderName = (id: string) => ws.folders[id]?.name ?? id;
  return (
    <div
      ref={dialog}
      className="xf-import"
      role="dialog"
      aria-modal="true"
      aria-label={t('导入')}
      onDragEnter={e => { if (hasFiles(e)) { e.preventDefault(); depth.current += 1; setDragging(true); } }}
      onDragLeave={() => { depth.current -= 1; if (depth.current <= 0) { depth.current = 0; setDragging(false); } }}
      onDragOver={e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
      onDrop={e => {
        if (!e.dataTransfer?.files.length) return;
        e.preventDefault();
        depth.current = 0;
        setDragging(false);
        // 拖进来的里有文件夹：趁这次拖放还在，先拿到每一项的 entry（之后读它的文件不再要这次事件）
        const entries = [...e.dataTransfer.items].map(item => (item.kind === 'file' ? item.webkitGetAsEntry?.() ?? null : null));
        if (entries.some(entry => entry?.isDirectory)) startFolder(droppedFiles(entries));
        else start([...e.dataTransfer.files]);
      }}
    >
      <div className="xf-import-head">
        <FolderPick into={into} name={folderName} places={importPlaces(ws)} onPick={id => setInto({ id, dir: '' })} />
      </div>
      {/* 拖放区是一块普通的区域（点空白处照旧选文件），里面「选择文件」「选择文件夹」是两个并列的真按钮（import-pictures 检查：按钮里不套按钮）；
          一句话里两个按钮的位置照各语言的语序（{0}、{1}），英文的空格是真空格 */}
      <div className={cls('xf-drop', dragging && 'dragging')} onClick={pick}>
        <Icon name="upload" />
        <div className="xf-drop-main">
          {t('拖放文件或文件夹到这里，或{0}、{1}').split(/(\{[01]\})/).map((part: string, at: number) => (
            part === '{0}' ? <button key={at} ref={choose} type="button" className="xf-choose" aria-label={t('选择文件')} onClick={e => { e.stopPropagation(); pick(); }}>{t('选择文件@drop')}</button>
              : part === '{1}' ? <button key={at} type="button" className="xf-choose xf-choose-folder" aria-label={t('选择文件夹')} onClick={e => { e.stopPropagation(); pickFolder(); }}>{t('选择文件夹@drop')}</button>
                : part
          ))}
        </div>
        <div className="xf-drop-kinds">{t('Markdown、HTML、Word、PDF、EPUB、CSV 或 ZIP')}</div>
      </div>
      <div className="xf-import-note">{t('每个文件成为这里的一篇 Gallery 文档（单个 .html），图片放在它旁边的 assets/；ZIP 最大 5GB')}</div>
    </div>
  );
}

/** “导入到 [文件夹 / 里面的文件夹 ⌄]”：点它弹出 Gallery 的菜单，换成别的文件夹（它的根目录）；只有这一个文件夹时不能点 */
function FolderPick({ into, name, places, onPick }: { into: Into; name: (id: string) => string; places: string[]; onPick: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const owner = 'import-into';
  const open = usePopoverOwner(owner);
  const others = places.filter(id => id !== into.id || into.dir);
  const label = into.dir ? `${name(into.id)} / ${into.dir}` : name(into.id);
  const show = () => {
    if (!others.length) return;
    const entries: MenuEntry[] = places.map(id => ({ icon: 'folder' as const, label: name(id), tip: workspaceStore.get().folders[id]?.root, onSelect: () => onPick(id) }));
    openMenu(ref.current!, entries, { ownerKey: owner, placement: 'bottom-start', className: 'menu-select' });
  };
  return (
    <div className="xf-import-where xf-where-pick">
      <span>{t('导入到')}</span>
      <div
        ref={ref}
        role="button"
        tabIndex={others.length ? 0 : -1}
        aria-haspopup={others.length ? 'menu' : undefined}
        aria-expanded={others.length ? open : undefined}
        aria-label={t('导入到哪个文件夹：{0}', label)}
        data-folder={into.id}
        className={cls('xf-select', 'xf-where', open && 'open', !others.length && 'fixed')}
        onClick={show}
        onKeyDown={e => { if (pressed(e, ['Enter', ' ', 'ArrowDown'])) { e.preventDefault(); show(); } }}
      >
        <Icon name="folder" />
        <span className="xf-where-name">{label}</span>
        {!!others.length && <Icon name="selectArrows" />}
      </div>
    </div>
  );
}
