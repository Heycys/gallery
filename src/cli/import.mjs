import { existsSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { IMPORT_EXT, kindOf } from "../shared/import-types.mjs";
import { commandArguments, openAsked, UsageError } from "./arguments.mjs";
import { AGENT_LINE, USER_LINE, browserLine, previewSkipped, serverFor, serverLine } from "./server-process.mjs";
import { assetsDirectory, dataDirectory } from "../shared/gallery-paths.mjs";
import { folderKey, foldersEnabled, readFolders, rootReplaced } from "../shared/folders.mjs";
import { pageLink } from "../shared/page-links.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { folderProjectId } from "../shared/project-id.mjs";
import { projectBase } from "../shared/workspace-address.mjs";

// gallery import <file> ["<title>"] [--to <folder> | --to <file.html>] (./usage.mjs; 5a-E; docs/folders.md "Importing"), by the
// code the workbench's 导入 makes documents with (../transfer/folder-import.mjs): the file made Gallery documents of a folder, each one .html (its head the format's, a new gallery:id), its pictures
// in assets/ beside it, named by its title (" 2", " 3"… where taken), never over a file; a file of several pages (a zip, a Notion
// export) one document a page, a page's pages in a folder named as its file is. Where: --to's folder, or the .html --to names (the
// first document's file: refused when there), else 我的文档 (the default folder, while it is registered). In a registered folder
// with a server to be had (found or started, as gallery new <file.html> has one; with --no-preview only one running), the server
// writes them (src/server/folder-runtime.mjs /__gallery/folder/import: the sidebar knows them at once); else this process writes
// them as a person would (../transfer/folder-import.mjs importIntoDirectory), the server finding them as it reads the folder, and a
// folder not added is said with how to add it. Then what it made, what it could not bring as the file has it (by line), the next
// step and, with a server, the addresses (the user's last). Markdown (.md, .markdown, .mdx, .txt, .text) is read with the pictures
// it links to by relative addresses found beside it; every other kind the import takes (.html, .csv, .docx, .pdf, .epub, .zip) as
// the workbench reads an upload. A title that starts with "-" and a letter would be read as an option: put "--" before the
// arguments (gallery import -- notes.md "-Q3 回顾").

const TAKEN = Object.values(IMPORT_EXT).flat().join(" ");

const PIECES = [
  [/<section class="doc-section"/g, "节"], [/<h[2-4][\s>]/g, "个标题"], [/<p[\s>]/g, "段"], [/<(?:ul|ol)[\s>]/g, "个列表"],
  [/<table\b/g, "个表格"], [/class="doc-math-(?:inline|block)"/g, "个公式"], [/<div class="doc-code"/g, "个代码块"],
  [/<figure class="doc-image"/g, "张图片"], [/<ol class="doc-flow"/g, "个流程"], [/<li id="fn-\d+"/g, "个脚注"],
];
// What a document made of the import holds, counted in its file (the HTML blocks kept as written as the import says).
const piecesOf = (text, made) => {
  const said = PIECES.map(([pattern, word]) => [(text.match(pattern) ?? []).length, word]).filter(([count]) => count > 0).map(([count, word]) => `${count} ${word}`);
  const flows = (text.match(/<ol class="doc-flow"/g) ?? []).length, notes = /<li id="fn-\d+"/.test(text) ? 1 : 0;
  const raws = made.raws - flows - notes;
  if (raws > 0) said.push(`${raws} 个照原样留着的 HTML 块`);
  return said.length ? said.join("、") : "只有标题";
};
// How one of Gallery's own exports came back (../transfer/import.mjs: own, exact, carried, trusted, inert).
const cameBack = (made) => [
  made.exact ? "原样带回：导出的文件带着它的源文件，导出以后没改过" : made.carried ? "从页面倒推：导出以后文件被改过，按现在的页面写回" : "从页面倒推：文件里没有这个 Gallery 认得的源文件（0.3.1 以前的导出，或者带的东西坏了）",
  ...(made.trusted ? [] : [made.inert ? `不是这台电脑导出的：其中会运行的代码（脚本、事件属性、javascript: 地址、框里自带的页面）去掉了 ${made.inert} 处，它自己画的图表不会显示` : "不是这台电脑导出的：里面没有会运行的代码"]),
];

// The registered folder holding `directory` (its real path; the deepest one): { id (fp-…), root, relative ("" its root) }, null
// (none, or folders turned off: GALLERY_FOLDERS=0), or { refused }.
function folderHolding(directory) {
  if (!foldersEnabled()) return null;
  const real = (target) => { try { return realpathSync.native(target); } catch { return path.resolve(target); } };
  const key = folderKey(directory);
  const holding = readFolders().folders.map((entry) => ({ entry, root: real(entry.root) }))
    .filter(({ root }) => { const outer = folderKey(root); return key === outer || key.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep); })
    .sort((a, b) => b.root.length - a.root.length)[0];
  if (!holding) return null;
  if (rootReplaced(holding.entry)) return { refused: `本地文件夹 ${holding.entry.root} 现在是另一个文件夹了：在侧栏里那一栏选「接回」或「重新添加」以后再来。` };
  return { id: folderProjectId(holding.entry.id), root: holding.root, relative: path.relative(holding.root, directory).split(path.sep).join("/") };
}

// Which of Gallery's own folders `directory` (a real path) is in or holds: its data folder, its asset folder (~/.gallery, GALLERY_ASSETS_DIR:
// the blocks, pages and 写作偏好 whose code and words Gallery trusts), said as the reason it is refused; null for neither. As 添加文件夹 refuses
// them (shared/folders.mjs folderRefusal data, assets), gallery import --to refuses them (the security review of 5a-E).
function gallerysOwn(directory) {
  const real = (target) => { try { return realpathSync.native(target); } catch { return path.resolve(target); } };
  const within = (inner, outer) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  const key = folderKey(directory);
  for (const [place, said] of [[dataDirectory(), "Gallery 自己存数据的文件夹"], [assetsDirectory(), "Gallery 存放全局资产的文件夹"]]) {
    const own = folderKey(real(place));
    if (key === own) return `它是${said}`;
    if (within(key, own)) return `它在${said}（${real(place)}）里面`;
    if (within(own, key)) return `它装着${said}（${real(place)}）`;
  }
  return null;
}

// A request of the running server: its JSON answer (as ./gallery-file.mjs asks one).
async function askServer({ port, token }, route, body) {
  const host = `127.0.0.1:${port}`;
  const response = await fetch(`http://${host}${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": token }, body: JSON.stringify(body), signal: AbortSignal.timeout(10 * 60_000) }).catch((error) => ({ failed: error }));
  if (response.failed) return { ok: false, reason: "server", message: `端口 ${port} 上的 Gallery 服务没有回答（${response.failed.message}）` };
  return (await response.json().catch(() => null)) ?? { ok: false, reason: "answer", message: `端口 ${port} 上的 Gallery 服务给的回答读不懂（旧版的服务：gallery stop，再运行这条命令）` };
}

function stop(line) {
  console.error(`问题：${line}`);
  process.exitCode = 1;
}

export async function run(argv) {
  const { positional, options, values } = commandArguments({ options: ["--no-preview", "--no-browser", "--open"], values: ["--to"], argv });
  const [file, named] = positional;
  if (positional.length < 1 || positional.length > 2 || !file) throw new UsageError("Name the file; then the first document's title, if you choose it (no slug: --to names the folder, or the .html, it goes to).");
  if (!kindOf(file)) throw new UsageError(`Not a kind of file gallery import takes: ${file} (${TAKEN}).`);
  const open = openAsked(options);
  const source = path.resolve(file);
  if (!(await fs.stat(source).then((stat) => stat.isFile(), () => false))) return stop(`没有这个文件：${source}`);
  const { defaultFolderFacts } = await import("../server/default-folder.mjs");
  const { nameRefusal } = await import("../server/document-lifecycle.mjs");
  const { importIntoDirectory, inertPlaces, missingPictures, pageFacts } = await import("../transfer/folder-import.mjs");

  // Where the documents go: --to's folder or .html, else 我的文档.
  let directory;
  let name = null;
  const to = values.get("--to")?.trim().replace(/^["'](.*)["']$/, "$1");
  if (to) {
    const target = path.resolve(to);
    if (/\.html?$/i.test(target)) {
      directory = path.dirname(target);
      name = path.basename(target);
      const refused = nameRefusal(name);
      if (refused) return stop(`${name}：${refused}`);
    } else directory = target;
  } else {
    const facts = defaultFolderFacts();
    if (!facts.id) {
      return stop(facts.old
        ? `「我的文档」（${facts.root}）还是旧版 Gallery 的布局、没有迁移：先用 gallery migrate 迁移，或者用 --to 说导入到哪个文件夹。`
        : `「我的文档」（${facts.root}）不在侧栏里了：用 --to 说导入到哪个文件夹（侧栏里没有的，先 gallery folder add <文件夹>）。`);
    }
    directory = facts.root;
  }
  if (!(await fs.stat(directory).then((stat) => stat.isDirectory(), () => false))) return stop(`没有这个文件夹：${directory}`);
  directory = await fs.realpath(directory);
  const own = gallerysOwn(directory);
  if (own) return stop(`不能导入到 ${directory}：${own}。换一个文件夹。`);
  if (name && existsSync(path.join(directory, name))) return stop(`${path.join(directory, name)} 已经有了：gallery import 不会覆盖它（换个名字，或者 --to 只给文件夹）。`);
  const folder = folderHolding(directory);
  if (folder?.refused) return stop(folder.refused);
  // 5a-S: never into a place its folder's column does not list (./markdown-docs.mjs leftOutLine: a build's output, node_modules and
  // the rest, a dot name, .gitignore, the folder's settings), as gallery new refuses one: with a server (whose route refuses it as no
  // folder it lists) or without (written here, it would be listed nowhere).
  if (folder) {
    const { leftOutLine } = await import("./markdown-docs.mjs");
    const refused = await leftOutLine(folder, [folder.relative, name ?? "x.html"].filter(Boolean).join("/"), (instead) => `导入到这里的文档侧栏不列出，Agent 改了 Gallery 也听不到。${instead ? `换个地方，例如 --to "${name ? instead.file : instead.folder}"。` : "换个名字或文件夹。"}`, { file: Boolean(name) });
    if (refused) return stop(refused);
  }
  const title = named?.trim() ? named.replace(/\s+/g, " ").trim() : null;
  const from = path.basename(source);

  // The server: in a registered folder, found or started (with --no-preview, one running alone).
  let server = null;
  let problem = null;
  if (folder) {
    if (previewSkipped(options)) {
      const found = await findPreviewServer({ answering: true });
      if (found) server = { port: found.port, token: found.token, result: null };
    } else {
      const result = await serverFor({ command: `gallery import ${from}` });
      if (result.ok) server = { port: result.port, token: (await findPreviewServer())?.token ?? "", result };
      else problem = result.message;
    }
  }

  let made;
  let answer;
  if (folder && server) {
    answer = await askServer(server, `${projectBase(folder.id)}/__gallery/folder/import`, { dir: folder.relative, path: source, ...(name ? { name } : {}), ...(title ? { title } : {}) });
    if (!answer.ok) return stop(answer.reason === "convert" ? `${from} 读不出来：${answer.message}` : (answer.message ?? answer.reason));
    made = answer.made.map((each) => ({ ...each, file: path.join(folder.root, ...each.relative.split("/")) }));
  } else {
    try {
      const done = await importIntoDirectory(directory, { file: source, name, title, folder });
      made = done.made.map(({ page, ...each }) => ({ ...each, ...pageFacts(page) }));
      answer = { skipped: done.skipped, missing: missingPictures(done.pages), inert: inertPlaces(done.pages) };
    } catch (error) {
      if (error.status === 409) return stop(error.message);
      return stop(`${from} 读不出来：${error.message}`);
    }
  }
  if (!made.length) return stop(`${from} 里没有能读成页面的东西${answer.skipped?.length ? `（没有导入：${answer.skipped.join("、")}）` : ""}。`);

  // What each document holds, and what it could not bring.
  const texts = await Promise.all(made.map((each) => fs.readFile(each.file, "utf8").catch(() => "")));
  const where = folder ? `（本地文件夹 ${folder.root}）` : "";
  if (made.length === 1) {
    const [one] = made;
    console.log(`从 ${from} 导入了 Gallery 文档：${one.file}${where}`);
    console.log(`标题：${one.title}`);
    if (one.own) for (const line of cameBack(one)) console.log(line);
    else if (one.inert) console.log(`去掉了会运行的代码：照原样留着的 HTML 里有脚本、事件属性、javascript: 地址或框里自带的页面，去掉了 ${one.inert} 处`);
    console.log(`内容：${piecesOf(texts[0], one)}${one.files ? `（${one.files} 个文件在 ${path.join(path.dirname(one.file), "assets")}）` : ""}`);
    if (one.notes.length) {
      console.log(`没能照原样带过来的（${one.notes.length}）：`);
      for (const note of one.notes) console.log(`  ${note.line ? `第 ${note.line} 行：` : ""}${note.text}`);
    }
  } else {
    console.log(`从 ${from} 导入了 ${made.length} 篇 Gallery 文档${where}（下一层的放在和上一层同名的文件夹里）：`);
    for (const [index, each] of made.entries()) {
      console.log(`${"  ".repeat(each.depth + 1)}${each.file}  ${each.title}`);
      console.log(`${"  ".repeat(each.depth + 2)}内容：${piecesOf(texts[index], each)}${each.files ? `（${each.files} 个文件在它旁边的 assets/）` : ""}`);
    }
    const notes = made.flatMap((each) => each.notes.map((note) => `  ${each.name}：${note.line ? `第 ${note.line} 行：` : ""}${note.text}`));
    if (notes.length) console.log(`没能照原样带过来的（${notes.length}）：\n${notes.join("\n")}`);
    const inert = made.filter((each) => (each.own ? !each.trusted : each.inert > 0));
    if (inert.length) console.log(`去掉了会运行的代码（不是这台电脑导出的，或照原样留着的 HTML 里有脚本、事件属性、javascript: 地址）：${inert.map((each) => `${each.name} ${each.inert} 处`).join("、")}`);
  }
  if (answer.skipped?.length) console.log(`${from} 里没有导入的（${answer.skipped.length}）：${answer.skipped.join("、")}`);
  if (answer.missing?.length) console.log(`没找到的图片（${answer.missing.length}）：${answer.missing.join("、")}（把图片和文件放在一起，或者整个文件夹压缩成 .zip 再导入）`);
  if (!folder) {
    console.log(`提示：${directory} 不在已经添加的文件夹里，侧栏里看不到这些文档。`);
    console.log(`  要放进侧栏：gallery folder add ${directory}；只打开这一篇：gallery open ${made[0].file}`);
  }
  if (problem) console.error(`问题：${problem}（文档已经写好；Gallery 的服务起来以后用 gallery open ${made[0].file} 打开它）`);
  const check = `gallery check ${made.map((each) => (/\s/.test(each.file) ? `"${each.file}"` : each.file)).join(" ")}`;
  if (!(folder && server)) {
    console.log(`下一步：照 Gallery skill 把 ${made[0].file}${made.length > 1 ? "（和别的几篇）" : ""} 改成用户要的样子，写完运行 ${check}。`);
    return;
  }
  // The addresses, the user's last (as gallery new <file.html> gives them).
  const [first] = answer.docs ?? [];
  const lines = first ? [
    `${AGENT_LINE}http://127.0.0.1:${server.port}${projectBase(folder.id)}/generated/${first.id}.html?agent`,
    `${USER_LINE}http://127.0.0.1:${server.port}/#~${folder.id}/${pageLink({ slug: first.id, title: path.basename(first.name ?? "").replace(/\.html?$/i, "") })}`,
  ] : [];
  const news = server.result ? serverLine(server.result) : null;
  if (news) console.log(news);
  console.log(lines.length
    ? `下一步：先把这个地址发给用户：${lines.at(-1).slice(USER_LINE.length)}；然后照 Gallery skill 把 ${made[0].file} 改成用户要的样子，写完运行 ${check}。`
    : `下一步：照 Gallery skill 把 ${made[0].file} 改成用户要的样子，写完运行 ${check}。`);
  for (const line of lines) console.log(line);
  if (open && lines.length) console.log(await browserLine(lines, options));
}
