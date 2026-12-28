import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { folderKey, readFolders, rootReplaced } from "../shared/folders.mjs";
import { inLanguage, told } from "../shared/i18n/index.mjs";
import { folderProjectId } from "../shared/project-id.mjs";
import { RetiredError, UsageError, commandArguments, slugRefusal } from "./arguments.mjs";
import { askingFolder } from "./folder-ask.mjs";
import { fileNamed } from "./markdown-docs.mjs";

// gallery move <file or folder> <folder or new path> [--with-folder|--without-folder] [--json] (./usage.mjs; docs/folders.md "The
// commands"; since the skill's review of 0.5.5: an Agent asked to rename a data file and keep a report's link had to look for what links
// to it by itself): the sidebar's 重命名 and 移动到… for an Agent, by their own routes (POST …/__gallery/folder/rename, or move with the new
// name and the folders to be made, one request: all of it done or nothing), so that the other documents' links are written for where it
// went, and its id, 批注, history and icon go with it. In one column of the sidebar: into another one the reader drags it (the question
// that move asks is theirs), and a file in none is the Agent's own tools' to move. Links are always followed (an Agent asked for a move
// has no use of broken ones); what Gallery never writes (a plain page's links, some of a vault's front matter) is named for the Agent to
// change, and a folder not read whole is said to be, with the old name to look for: never "no other document links to it" then. A page's
// folder with files of others' in it (the sidebar asks) is the user's to decide: nothing done, the two options said.

const real = (target) => {
  try {
    return realpathSync.native(target);
  } catch {
    return null;
  }
};
const posix = (relative) => relative.split(path.sep).join("/");
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const nameOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const said = (answer) => inLanguage("zh", () => told(answer)) ?? answer?.message ?? answer?.reason ?? "没有回答";
const isDirectory = (target) => fs.stat(target).then((stat) => stat.isDirectory(), () => false);

/** `target` (absolute, there or not) by the real path of what of it is there, the rest as written. */
function realPlace(target) {
  const rest = [];
  for (let at = target; ; at = path.dirname(at)) {
    const found = real(at);
    if (found) return path.join(found, ...rest);
    rest.unshift(path.basename(at));
    if (path.dirname(at) === at) return target;
  }
}

/** The sidebar's folder that holds `target` (real, absolute), the deepest: { entry, project, root, relative }, or null. */
function columnOf(target) {
  const inside = (root) => folderKey(target) === folderKey(root) || folderKey(target).startsWith(folderKey(root).endsWith(path.sep) ? folderKey(root) : folderKey(root) + path.sep);
  const held = readFolders().folders.map((entry) => ({ entry, root: real(entry.root) ?? entry.root })).filter(({ root }) => inside(root)).sort((a, b) => b.root.length - a.root.length)[0];
  return held ? { entry: held.entry, project: folderProjectId(held.entry.id), root: held.root, relative: posix(path.relative(held.root, target)) } : null;
}

// A word of a command line as it is typed again.
const typed = (word) => (/^[\p{L}\p{N}._\\/:~+-]+$/u.test(word) ? word : `"${word}"`);

// How many of the documents whose links were written are named (--json: all).
const NAMED = 10;

const OWN_TOOLS = "用你自己的文件工具移动它，再对链接到它的文档运行 gallery check";

export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--json", "--with-folder", "--without-folder"], argv });
  if (positional.length !== 2) throw new UsageError("Name a file or a folder, then where it goes: gallery move <file or folder> <folder/ or new path>.");
  if (options.has("--with-folder") && options.has("--without-folder")) throw new UsageError("--with-folder and --without-folder do not go together.");
  const [named, wanted] = positional;
  const fail = (line) => {
    console.error(`问题：${line}`);
    process.exitCode = 1;
  };

  // What moves: a folder below a column's root, or a file its column lists as a document.
  let source;
  let doc = null;
  if (await isDirectory(path.resolve(named))) {
    source = columnOf(real(path.resolve(named)) ?? path.resolve(named));
    if (!source) return fail(`${path.resolve(named)} 不在侧栏的文件夹里：${OWN_TOOLS}。`);
    if (source.relative === "") return fail(`${source.root} 是侧栏里的一栏，不能移动或改名：请用户自己来（在系统里改名以后，侧栏那一栏会认出来）。`);
    if (rootReplaced(source.entry)) return fail(`本地文件夹 ${source.entry.root} 现在是另一个文件夹了：在侧栏里那一栏选「接回」或「重新添加」以后再来。`);
  } else {
    doc = await fileNamed(named, { bytes: true });
    if (!doc) {
      if (await fs.stat(path.resolve(named)).then((stat) => stat.isFile(), () => false)) return fail(`${path.resolve(named)} 不是 Gallery 当文档列出的文件：${OWN_TOOLS}。`);
      if (/[\\/.]/.test(named)) return fail(`没有这个文件或文件夹：${path.resolve(named)}`);
      throw new RetiredError(slugRefusal(named));
    }
    if (doc.refused) return fail(doc.refused);
    await doc.mount?.close?.().catch(() => {}); // the light mount fileNamed took the file in by (no server): the folder's runtime moves it
    if (doc.scope !== "folder" || !doc.docId) return fail(`${doc.file} 不在侧栏的文件夹里：${OWN_TOOLS}。`);
    source = columnOf(real(doc.file) ?? doc.file);
    if (!source) return fail(`${doc.file} 不在侧栏的文件夹里：${OWN_TOOLS}。`);
  }

  // Where it goes: into a folder (there, or written with a slash after it), else to that very path.
  // The last part of a new path is kept as written: a name changed in its case alone is a new name (its real path is the old one).
  const place = realPlace(path.resolve(wanted));
  const into = folderKey(place) !== folderKey(path.join(source.root, ...source.relative.split("/"))) && (/[\\/]$/.test(wanted) || (await isDirectory(place)));
  const target = into ? path.join(place, nameOf(source.relative)) : path.join(realPlace(path.dirname(path.resolve(wanted))), path.basename(path.resolve(wanted)));
  const name = path.basename(target);
  if (doc && !into && path.extname(name).toLowerCase() !== path.extname(source.relative).toLowerCase()) {
    if (!path.extname(name)) throw new UsageError(`No folder ${wanted} there: a folder to be made ends with / (${wanted}/), a new name has the file's extension (${wanted}${path.extname(source.relative)}).`);
    return fail(`改名不改格式：${nameOf(source.relative)} 的扩展名要留着（转换格式是用户在侧栏里的「转换为」，或 gallery import）。`);
  }
  const goes = columnOf(target);
  if (!goes || goes.project !== source.project) return fail(`${path.dirname(target)} 不在同一个侧栏文件夹「${path.basename(source.root)}」（${source.root}）里：请用户在侧栏里拖过去（链接会跟着改），或者${OWN_TOOLS}。`);
  const from = source.relative;
  const [dir, to] = [parentOf(goes.relative), goes.relative];
  if (to === from) return void console.log(`${from} 已经在那里了，没有要改的。`);
  // Said before a folder of the way is made or anything moves.
  if (folderKey(target) !== folderKey(path.join(source.root, ...from.split("/"))) && (await fs.stat(target).then(() => true, () => false))) return fail(`没有移动（${from}）：已经有 ${to} 了，不会盖掉它。`);

  // One request for all of it: what cannot be done is refused before anything is.
  const stays = dir === parentOf(from);
  const did = stays ? "改名" : "移动";
  const done = await askingFolder({ project: source.project, root: source.root, needs: "move" }, (ask) => ask(`/__gallery/folder/${stays ? "rename" : "move"}`, {
    ...(doc ? { slug: doc.docId } : { dir: from }), ...(stays ? { name } : { to: dir, make: true, ...(name === nameOf(from) ? {} : { name }) }),
    links: "update", folder: options.has("--with-folder") ? "with" : options.has("--without-folder") ? "without" : null, wait: true,
  }));
  if (done?.reason === "late") return fail(`不知道${did}有没有做完（${from}）：${said(done)}`);
  if (!done?.ok) return fail(`没有${did}（${from}）：${done?.named ? `「${done.named}」：` : ""}${said(done)}${done?.left ? `（${path.join(source.root, ...done.left.split("/"))}）` : ""}`);
  if (done.ask === "mixed") {
    fail(`没有${did}（${from}）：和它同名的文件夹「${done.folder}」里除了子页面，还有${done.cut ? "很多" : ` ${done.others} 个`}别的文件${done.names.length ? `（例如 ${done.names.join("、")}）` : ""}，文件夹改了名字或位置，别的程序和代码可能就找不到它们了。`);
    console.error("下一步：问用户，文件夹要不要跟着它一起，再运行其中一条：");
    for (const [option, what] of [["--with-folder", `文件夹一起${did}`], ["--without-folder", `只${stays ? "改这一个文件的名字" : "移动这一个文件"}，文件夹留在原处（里面的子页面也不跟着）`]]) console.error(`  gallery move ${typed(named)} ${typed(wanted)} ${option}   ${what}`);
    return;
  }
  // Where it is now is the server's word, never worked out here.
  const now = done.to ?? done.doc?.path ?? done.dir;
  const file = path.join(source.root, ...now.split("/"));
  if (now === from) return void console.log(`${from} 已经在那里了，没有要改的。`);
  const { updated = 0, relinked = [], missed = [], propsLeft = [], unread = [], unreadCount = 0 } = done;
  const [partial, reading, subpages] = [Boolean(done.partial || unreadCount), Boolean(done.reading), Boolean(done.folder)];
  if (options.has("--json")) return void console.log(JSON.stringify({ folder: { id: source.project, path: source.root }, from, to: now, file, updated, relinked, missed, propsLeft, subpages, partial, reading, unread }, null, 2));
  console.log(`${parentOf(now) === parentOf(from) ? "改名了" : nameOf(from) === nameOf(now) ? "移动了" : "移动并改名了"}：${from} → ${now}（${file}）${subpages ? "，子页面的文件夹一起" : ""}`);
  console.log(`${updated ? `${updated} 篇文档里指向它的链接跟着改了${relinked.length ? `（${relinked.slice(0, NAMED).join("、")}${relinked.length > NAMED ? `，还有 ${relinked.length - NAMED} 篇` : ""}）` : ""}` : partial ? "读到的文档里没有链接到它的" : missed.length + propsLeft.length ? "没有别的链接要改" : "没有别的文档链接到它"}；它的地址、批注和历史不变。`);
  if (partial) {
    const old = doc ? nameOf(from).replace(/\.(?:md|markdown)$/i, "") : nameOf(from);
    const escaped = encodeURI(old);
    const where = reading ? "这个文件夹还没有读完" : unread.length ? `这个文件夹里有读不到的地方（${unread.join("、")}${unreadCount > unread.length ? ` 等 ${unreadCount} 个文件夹` : ""}）` : "这个文件夹里有读不到的地方，或者有文件当时读不到";
    console.log(`提示：${where}，那里的文档可能还链接着旧的位置：用你自己的搜索在 ${source.root} 里找旧名字「${old}」${escaped === old ? "" : `（地址里也可能写成 ${escaped}）`}，找到的链接你来改。`);
  }
  if (missed.length) console.log(`提示：这几个文件里的链接 Gallery 没有改（普通网页和不是 UTF-8 的文件它不改；地址里有空格又没写成 %20 的，Markdown 里不算链接；或者文件当时读不到），你来改：${missed.join("、")}`);
  if (propsLeft.length) console.log(`提示：这几篇的属性（front matter）里的链接没有改，你来改：${propsLeft.join("、")}`);
}
