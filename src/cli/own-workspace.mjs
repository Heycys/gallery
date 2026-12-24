import path from "node:path";
import { NEW_DESCRIPTION, fileWords } from "../shared/file-language.mjs";
import { canonicalRoot, folderId, folderKey, foldersFile, readFolders } from "../shared/folders.mjs";
import { assetsDirectory, globalPlaces } from "../shared/gallery-paths.mjs";
import { defaultFolderPath } from "../shared/places.mjs";
import { defaultFolderMark, oldLayoutOf } from "../server/default-folder.mjs";

// What a command says of where things are (0.5.0: no workspace; docs/folders.md "One entry"): 我的文档 (the default folder,
// registered as any folder: its state, myDocumentsState) and the asset folder (~/.gallery: the custom blocks, pages, extensions,
// 写作偏好), and a new document named by its path (gallery new "<我的文档>/新文档.html": newDocumentFile), never by a slug.
// Each reads the environment it is given (`env`, process.env by default), so that a caller with another (gallery doctor's
// examine, a test) reads 我的文档 and the registry where that environment names them.

/**
 * What 我的文档 is now: { root, state, reason?, other?, lost? } (`state` "registered"; "coming": no server has started yet, the first one makes it
 * (src/server/default-folder.mjs ensureDefaultFolder: no mark yet); "old": an old workspace there, not migrated; "removed": the user
 * took it off the sidebar (the registry's forgotten folders hold it, or the mark says so); "refused": Gallery's first start could not
 * register it (the mark's `reason` and `other`: folderRefusal's, or "file"); "unregistered": never registered at this path (the first start
 * marked another default folder: GALLERY_DEFAULT_WORKSPACE named another then), or, with `lost`, its registration lost (the mark names
 * it, the registry holds it nowhere: the user removed nothing).
 * 5a-H (14th): "removed" is said only of what the user did.
 */
export function myDocumentsState({ env = process.env } = {}) {
  const root = defaultFolderPath({ env });
  const registry = readFolders({ file: foldersFile({ env }) });
  if (folderId(root, { registry })) return { root, state: "registered" };
  const mark = defaultFolderMark({ file: globalPlaces({ env }).settings });
  if (!mark) return { root, state: oldLayoutOf(root) ? "old" : "coming" };
  const keys = new Set([folderKey(root), folderKey(canonicalRoot(root) ?? root)]);
  const named = (folder) => typeof folder === "string" && (keys.has(folderKey(folder)) || keys.has(folderKey(canonicalRoot(folder) ?? folder)));
  const here = named(mark.root);
  if (registry.forgotten.some((entry) => named(entry.root)) || (here && mark.how === "removed")) return { root, state: "removed" };
  if (here && mark.how === "refused") return { root, state: "refused", reason: typeof mark.reason === "string" ? mark.reason : null, ...(typeof mark.other === "string" ? { other: mark.other } : {}) };
  if (oldLayoutOf(root)) return { root, state: "old" };
  return here ? { root, state: "unregistered", lost: true } : { root, state: "unregistered" };
}

// Why Gallery's first start could not register 我的文档 (the mark's reason: shared/folders.mjs folderRefusal's), in a few words.
const REFUSED = {
  file: "那里是一个文件，不是文件夹",
  missing: "找不到它，或者读不了它",
  overlap: "它和一个已经添加的文件夹互相包含", // (a mark of before 0.5.4, which does not say which of the two is inside the other)
  around: "它在一个已经添加的文件夹里面，那一栏里就有它",
  inside: "它里面有文件夹已经单独添加了，先移除那一栏再添加它，历史版本和批注会跟过来",
  home: "它是整个用户文件夹",
  drive: "它是整个磁盘",
  data: "它是 Gallery 存数据的文件夹",
  assets: "它是 Gallery 存放全局资产的文件夹",
  workspace: "它是旧版 Gallery 的工作区",
  legacy: "它是旧版 Gallery 的文件夹",
};
/** Why 我的文档 is not in the sidebar, as a state of myDocumentsState says it (not "registered", "coming" nor "old"): words to follow 我的文档：. */
export function notListedSaid({ root, state, reason: why = null, other = null, lost = false }) {
  const reason = why === "overlap" && REFUSED[other] ? other : why;
  if (state === "removed") return `已从侧栏移除（用户移除的；${root} 里的文件还在，用户要时 gallery folder add "${root}" 放回侧栏）`;
  if (state === "refused") return `没有放进侧栏：${root}${reason && REFUSED[reason] ? ` ${REFUSED[reason]}` : " Gallery 第一次启动时没能添加它"}`;
  if (lost) return `${root} 不在侧栏里（不是用户移除的：本机的文件夹登记里没有它了；用户要时 gallery folder add "${root}" 放回侧栏）`;
  return `${root} 还没有放进侧栏（从没登记过：Gallery 第一次启动时用的是另一个默认文件夹；用户要时 gallery folder add "${root}" 添加它）`;
}

/** The file a new document may be: 我的文档's 新文档.html (New document.html), or `<folder>` in a folder to add first. */
export function newDocumentFile({ env = process.env } = {}) {
  const { root, state } = myDocumentsState({ env });
  const folder = state === "registered" || state === "coming" ? root : null;
  const name = `${fileWords(NEW_DESCRIPTION)}.html`;
  return folder ? path.join(folder, name) : `<folder>${path.sep}${name}`;
}

/** The line that says where 我的文档 is, or that there is none. */
export function myDocumentsLine({ env = process.env } = {}) {
  const facts = myDocumentsState({ env });
  const { root: folder, state } = facts;
  if (state === "registered") return `我的文档：${folder}`;
  if (state === "coming") return `我的文档：${folder}（Gallery 第一次启动时建好）`;
  if (state === "old") return `我的文档：${folder}（还是旧版 Gallery 的格式：gallery migrate 迁移成新格式）`;
  return `我的文档：${notListedSaid(facts)}`;
}

/** Where a --json of gallery block list, block pack list and page list says the blocks and pages are: { assets } (the asset folder, ~/.gallery: 5a-H, 5th). */
export const whereJson = () => ({ assets: assetsDirectory() });

/** The line that says where the global things are (custom blocks, pages, extensions, 写作偏好). */
export const assetsLine = () => `Gallery 资产：${assetsDirectory()}`;
