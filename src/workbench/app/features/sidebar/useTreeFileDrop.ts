import { useEffect, type RefObject } from 'react';
import { hideToast, renameToast, toast, toastShown } from '../../components/Toast';
import { folderKey } from '../../state/folders';
import { allFilesOf, openSection, setExpandedKey, treeStore } from '../../state/tree';
import { revealRow, turnsToAll } from '../../state/treeModel';
import { folderDrop, type FolderDropped } from '../../workspace/api';
import { uploadFile } from '../../workspace/transfer';
import { droppedTree } from '../../../../shared/dropped-files.mjs';
import { t, told } from '../../../../shared/i18n/index.mjs';

/**
 * 从系统（资源管理器、访达）把文件、文件夹拖进侧栏的文件树（tree-drop，用户 2026-12-18 第 76 条：“我把文件拖进左侧的文件树，会自动添加进去，
 * 就像vscode一样，同样可以拖进去里面的子文件夹，或者停留在文件夹时自动展开等等这种拖拽插入特性；不需要提示直接移入即可”；docs/workbench.md
 * 「Files dropped into the sidebar」）。浏览器自己的拖放（HTML5，dataTransfer 里有 Files），和侧栏里拖动一行（useTreeDnd.ts，指针事件）互不相干；
 * 网页版和桌面版是同一套（桌面版外壳 desktop/preload.cjs 只接页面没接的：这里接了就 preventDefault）。
 * - 落点和侧栏里拖动文件的一样：落在文件夹那一行上放进那个文件夹，落在文件那一行上放进它所在的文件夹，落在一栏的标题上或那一栏的空白处放进这一栏的根；
 *   目标文件夹那一行（根是标题的字那一块）铺淡蓝（.drop-inside，和侧栏里拖动的同一个样子，不加边框）。收藏、合集、单独打开的文件、扩展的栏、
 *   旧版工作区那一节、灰着的（被文件夹的规则跳过的）不接：光标是“不能放”，松开什么都不做。侧栏外面（编辑区、顶栏）照原来的行为，这里不管。
 * - 停在收着的文件夹上 700ms 自动展开（侧栏里拖动用的同一个时长），停在收着的一栏的标题上 700ms 展开那一栏。
 * - 松开：复制进去（原文件不动、不转换格式），重名加「 2」「 3」，不覆盖（服务器：src/server/folder-drop.mjs、document-lifecycle.mjs dropIn）；
 *   每个文件先像「导入」一样上传（transfer.ts uploadFile），再一个拖进来的东西一次请求放进去。不问、不说“已添加”；超过 1 秒还没放完，底部安静地出
 *   进度（放完就收起）；放不进的（名字这台电脑不许、被文件夹的规则跳过、太多太大、读不出来）在底部说是哪些、为什么。
 * - 放完那一项在侧栏里亮出来：展开它所在的文件夹、滚到看得见、选中（行上 data-dropped，淡蓝底和多选的选中一样，键盘焦点在它上面），不打开；
 *   下一次在哪里按下（点进文档的框里也算）就不亮了。放进去的文件这一栏的「文档」不列（比如 .zip）时，底部说一句点栏底的「其他文件」能看到。
 * - 侧栏收着时，拖着文件碰到窗口左边缘那一条，侧栏浮出来（和光标停在那里一样快），在边缘和侧栏上不收回，出了侧栏、放下、取消以后收回
 *   （Sidebar.tsx onFilesOver，state/sidebar.ts filesOverSidebar；0.5.2）。
 */

/** 一个拖进来的东西最多多少项、多大（服务器的 DROP_MOST；一个文件上传最多 5 GB，一整个文件夹也按这个算） */
const DROP_MOST = 20000;
const SIZE_MOST = 5 * 1024 ** 3;
/** 停在收着的文件夹上多久展开（侧栏里拖动的同一个时长，useTreeDnd.ts） */
const OPEN_AFTER = 700;
/** 超过多久还没放完出进度 */
const PROGRESS_AFTER = 1000;
/** 同时上传几个 */
const UPLOADS_AT_ONCE = 4;
/** 放完以后等它那一行出现最多多久 */
const REVEAL_WAIT = 6000;

/** 亮着的那一项不亮了（reveal 记下怎么收） */
let unlitDropped = () => {};

interface Spot { folder: string; dir: string; section: string; lit: Element; open?: () => void; openKey?: string }

const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer && [...e.dataTransfer.types].includes('Files'));
const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** 光标下（el）是哪一栏的哪个文件夹；不接的地方 null */
function spotAt(el: Element | null): Spot | null {
  const section = el?.closest<HTMLElement>('.section[data-folder]');
  if (!el || !section || section.dataset.migStatus) return null;
  const folder = section.dataset.folder!;
  const key = section.dataset.section ?? '';
  const head = section.querySelector<HTMLElement>(':scope > .sec-head');
  const root = (): Spot | null => (head ? { folder, dir: '', section: key, lit: head, ...(section.classList.contains('expanded') ? {} : { open: () => openSection(key), openKey: `section:${key}` }) } : null);
  if (el.closest('.sec-head')) return root();
  const row = el.closest<HTMLElement>('.row');
  if (!row) return root();
  if (row.classList.contains('entry-dim')) return null;
  const path = row.dataset.path;
  if (path === undefined) return root();
  if (row.classList.contains('folder-dir')) {
    const collapsed = row.getAttribute('aria-expanded') !== 'true';
    return { folder, dir: path, section: key, lit: row, ...(collapsed ? { open: () => setExpandedKey(folderKey(folder, path), true), openKey: `dir:${folder}:${path}` } : {}) };
  }
  if (row.classList.contains('folder-doc') || row.classList.contains('entry-file')) {
    const dir = parentOf(path);
    if (!dir) return root();
    const holder = section.querySelector<HTMLElement>(`.row.folder-dir[data-path="${CSS.escape(dir)}"]`);
    const base = root();
    return holder ? { folder, dir, section: key, lit: holder } : base && { ...base, dir };
  }
  return root();
}

export function useTreeFileDrop(scrollRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    let lit: Element | null = null;
    let openTimer = 0;
    let openKey = '';
    const unlight = () => {
      lit?.classList.remove('drop-inside');
      lit = null;
      clearTimeout(openTimer);
      openKey = '';
    };
    const show = (spot: Spot | null) => {
      if (spot?.lit !== lit) {
        lit?.classList.remove('drop-inside');
        lit = spot?.lit ?? null;
        lit?.classList.add('drop-inside');
      }
      if ((spot?.openKey ?? '') === openKey) return;
      clearTimeout(openTimer);
      openKey = spot?.openKey ?? '';
      if (spot?.open) openTimer = window.setTimeout(spot.open, OPEN_AFTER);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      unlitDropped(); // 又拖进来一批：上一次亮着的那一项不再亮，免得和这次的落点一起是两处蓝
      e.preventDefault(); // 侧栏里不接的地方也不让浏览器打开文件、桌面版外壳打开文件：光标是“不能放”
      const spot = spotAt(e.target instanceof Element ? e.target : null);
      e.dataTransfer!.dropEffect = spot ? 'copy' : 'none';
      show(spot);
    };
    const onLeave = (e: DragEvent) => {
      if (!(e.relatedTarget instanceof Node && box.contains(e.relatedTarget))) unlight();
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      const spot = spotAt(e.target instanceof Element ? e.target : null);
      unlight();
      if (!spot) return;
      // 拖放的事件一结束就读不到了：这里先拿到每一项的 entry（文件夹靠它读里面的）
      const entries = [...e.dataTransfer!.items].filter(item => item.kind === 'file').map(item => item.webkitGetAsEntry());
      void putIn(spot, entries);
    };
    // dragenter 也算：Chrome 换到一个新的元素上时只发 dragenter、dragleave，下一次移动才发 dragover，进来那一下就该亮
    box.addEventListener('dragenter', onOver);
    box.addEventListener('dragover', onOver);
    box.addEventListener('dragleave', onLeave);
    box.addEventListener('drop', onDrop);
    return () => {
      unlight();
      box.removeEventListener('dragenter', onOver);
      box.removeEventListener('dragover', onOver);
      box.removeEventListener('dragleave', onLeave);
      box.removeEventListener('drop', onDrop);
    };
  }, [scrollRef]);
}

/** 拖进来的东西读出来、上传、一个一个放进 spot；放不进的说，放完亮出最后放进去的那一项 */
async function putIn(spot: Spot, entries: (FileSystemEntry | null)[]) {
  const started = Date.now();
  let progress = 0;
  let total = 0;
  let sent = 0;
  const say = () => {
    if (Date.now() - started < PROGRESS_AFTER) return;
    const words = total ? t('正在放进来：{0} / {1} 个文件', sent, total) : t('正在读取拖进来的文件…');
    if (progress && toastShown(progress)) renameToast(progress, words);
    else if (!progress) progress = toast(words, { duration: Infinity });
  };
  const ticker = window.setInterval(say, 250);
  const refused: { path: string; why: string }[] = [];
  const placed: FolderDropped[] = [];
  try {
    const things = [];
    for (const entry of entries) {
      if (!entry) continue;
      try {
        things.push(await droppedTree(entry, { most: DROP_MOST }));
      } catch {
        refused.push({ path: entry.name, why: t('读不出来') });
      }
    }
    total = things.reduce((sum, thing) => sum + thing.files.length, 0);
    for (const thing of things) {
      if (thing.over || thing.files.length + thing.dirs.length > DROP_MOST) {
        refused.push({ path: thing.name, why: t('里面的东西太多了（一次最多 {0} 项）', DROP_MOST) });
        continue;
      }
      // 点开头的（.DS_Store、.env）这一栏不列：不上传就说（和服务器 nameRefusal 同一句；别的名字的规矩只在服务器查）
      if (thing.name.startsWith('.')) {
        refused.push({ path: thing.name, why: t('名字不能以点开头（Gallery 不列出这样的文件）') });
        continue;
      }
      if (thing.size > SIZE_MOST) {
        refused.push({ path: thing.name, why: t('太大了（一次最多 5 GB）') });
        continue;
      }
      for (const path of thing.unread) refused.push({ path, why: t('读不出来') });
      try {
        const items: ({ path: string; upload: string } | { path: string; dir: true })[] = thing.kind === 'dir' ? [{ path: thing.name, dir: true }, ...thing.dirs.map(path => ({ path, dir: true as const }))] : [];
        const queue = [...thing.files];
        const uploads: { path: string; upload: string }[] = [];
        await Promise.all(Array.from({ length: Math.min(UPLOADS_AT_ONCE, queue.length) }, async () => {
          for (let next = queue.shift(); next; next = queue.shift()) {
            uploads.push({ path: next.path, upload: await uploadFile(next.file, nameOf(next.path)) });
            sent++;
          }
        }));
        const done = await folderDrop(spot.folder, spot.dir, [...items, ...uploads]);
        placed.push(done);
        for (const each of done.left) refused.push({ path: each.path, why: told(each) ?? '' });
      } catch (error) {
        refused.push({ path: thing.name, why: error instanceof Error ? error.message : String(error) });
      }
    }
  } finally {
    clearInterval(ticker);
    if (progress) hideToast(progress);
  }
  const last = placed.at(-1);
  if (last) void reveal(spot, last);
  if (refused.length) {
    const shown = refused.slice(0, 3).map(each => t('{0}：{1}', each.path, each.why));
    if (refused.length > 3) shown.push(t('还有 {0} 项', refused.length - 3));
    toast(t('{0} 项没有放进来', refused.length), { tone: 'error', duration: 8000, detail: shown.join(t('；')) });
  } else if (last?.kind === 'file' && !last.docId && !allFilesOf(treeStore.get(), spot.folder) && !turnsToAll(spot.folder)) {
    toast(t('「{0}」放进来了：这一栏只列文档，点栏底的「其他文件」能看到它', last.name), { duration: 6000 });
  }
}

/**
 * 放进来的那一项在侧栏里亮出来：这一栏打开、它所在的文件夹展开、等它那一层读到（这一栏的行模型里有了路径是它的那一行，state/treeModel.ts revealRow：
 * 等 store 里的层，不轮询页面，至多 6 秒）、滚到看得见、选中（不打开）；下一次按下就不亮了。
 * 也给它那一行的 key（文档 doc:<文件 id>，文件夹 dir:<路径>，「全部文件」里别的文件 file:<路径>）：那一层分页读着、它在还没读到的那一页里时（0.5.2 文件树 ⑤）
 * revealRow 按 key 问服务器它在哪、读那一页
 */
async function reveal(spot: Spot, done: FolderDropped) {
  const all = allFilesOf(treeStore.get(), spot.folder);
  const key = done.kind === 'dir' ? `dir:${done.path}` : done.docId ? `doc:${done.docId}` : all ? `file:${done.path}` : undefined;
  const row = await revealRow(spot.folder, { path: done.path, ...(key ? { key } : {}) }, { expand: true, wait: REVEAL_WAIT });
  if (!row) return;
  unlitDropped();
  row.setAttribute('data-dropped', '');
  row.focus({ preventScroll: true });
  const lit = row;
  // 按在工作台里任何地方（捕获阶段，在行自己的处理之前），或者点进文档的框里（框里的按下传不到这里：窗口失去焦点、焦点落在框上）；
  // 切到别的程序再回来不算
  const off = () => {
    lit.removeAttribute('data-dropped');
    window.removeEventListener('pointerdown', off, true);
    window.removeEventListener('blur', blurred);
    unlitDropped = () => {};
  };
  unlitDropped = off;
  const blurred = () => setTimeout(() => {
    if (document.activeElement instanceof HTMLIFrameElement) off();
  }, 0);
  window.addEventListener('pointerdown', off, true);
  window.addEventListener('blur', blurred);
}
