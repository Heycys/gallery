import fs from "node:fs/promises";
import path from "node:path";
import { anchorsOf, checkMarkdown } from "../formats/markdown/bounded.mjs";
import { wikiParts } from "../formats/markdown/render.mjs";
import { blockAnchor, headingFor, inVault, linkTarget, vaultInner, vaultLinkTarget, wikiFile, wikiTarget } from "../server/folder-links.mjs";
import { filesNamed, scanFolder } from "../server/folder-scan.mjs";
import { folderKey } from "../shared/folders.mjs";
import { fileArgument, linesOf, passedSaid, readMarkdown, viewOptions } from "./markdown-docs.mjs";

// gallery check of Markdown files (stage P4a, docs/folders.md "The commands"; ./check.mjs hands them over): each file
// checked on its own, each finding with its line (<path>:<line>), FAIL / fix / note as gallery check says them for a
// Gallery document. What the file holds (src/formats/markdown/check.mjs: the front matter, what the view makes
// read-only, * beside Chinese punctuation, two kinds of line ending), and here what needs the disk: strict UTF-8 (a
// file that is not: FAIL, nothing else checked), over 2 MB or two names (a hard link: Gallery only shows it), and each
// link and picture it names looked for where the folder's runtime looks (src/server/folder-runtime.mjs resolve and
// pictureOf, folder-links.mjs): a relative path from the file's folder ("/…" from the folder's root, a vault's from its
// root too), an Obsidian vault's [[link]] by path then by name, its ![[picture]] in the file's folder, the root, its
// attachments folder, then the one file of that name. A web address is not asked for. Reads only. Before the findings, once, what Gallery
// keeps of each file's 批注 that it cannot place (md-notes-cli: ./natural.mjs previewFileNotes, as gallery check says it of a Gallery
// document: those whose words are gone or in several places alike, with the lines they were last at; how many are open), of the files
// that have 批注 alone.

const PICTURE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const decoded = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
const real = async (target) => fs.realpath(target).catch(() => null);
const exists = async (target) => Boolean(await fs.stat(target).catch(() => null));
const inside = (inner, outer) => {
  const [a, b] = [folderKey(inner), folderKey(outer)];
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
};
const shortly = (text, most = 40) => ([...String(text)].length > most ? `${[...String(text)].slice(0, most).join("")}…` : String(text));

/**
 * The findings of the links and pictures of Markdown document `doc` (`references`: referencesOf's; `view`: { headings, blocks }
 * of its view, the headings a #anchor of its own names, the block ids a vault's #^id of its own names): [{ level, start, end, message }].
 */
async function referenceFindings(doc, references, view) {
  const root = doc.root ?? doc.base;
  const realRoot = (await real(root)) ?? root;
  const from = doc.root ? doc.relative : path.relative(root, doc.file).split(path.sep).join("/");
  const dir = path.dirname(doc.file);
  const findings = [];
  const add = (level, reference, message) => findings.push({ level, start: reference.start, end: reference.end, message });
  // A folder of a vault added alone (K2 of the Obsidian alignment: the dialect's `vault`): its path in the vault, a path from the
  // root read from the vault's as the runtime reads it (folder-links.mjs vaultInner, inVault).
  const inner = vaultInner(root, doc.dialect?.vault);
  const vaultAbove = Boolean(inner);
  // Path `parts` from the root, at the folder's root (a vault above's: into the folder, its path in the vault taken off, or null).
  const fromRoot = (parts) => {
    if (!inner) return path.join(root, ...parts);
    const worked = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!worked.length) return null;
        worked.pop();
      } else worked.push(part);
    }
    const inside = inVault(worked.join("/"), inner);
    return inside === null ? null : path.join(root, ...inside.split("/"));
  };
  // The Markdown documents of the folder (a wikilink's by name), read once a wikilink asks.
  let documents = null;
  const documentsOf = async () => (documents ??= [...(await scanFolder(root, { settings: doc.settings ?? {} })).docs.keys()].map((relative) => ({ id: relative, path: relative })));
  // The headings and the block ids of another .md (a link's #anchor, a vault's #^id): its view's, read once each.
  const anchors = new Map();
  const anchorsIn = async (relative) => {
    if (!anchors.has(relative)) {
      const read = await readMarkdown(path.join(root, ...relative.split("/")));
      anchors.set(relative, read && !read.problem ? anchorsOf(read.text, { ...viewOptions(doc), name: path.posix.basename(relative) }) : null);
    }
    return anchors.get(relative);
  };
  // A file of the folder (no folder) at a path from its root, still in it; the paths of the folder's files of a name (a wikilink's
  // file, a vault's Markdown link read as Obsidian reads one: folder-links.mjs wikiFile, vaultLinkTarget, as the runtime finds them,
  // a vault above's `inner` as its resolve and its pages' link-status give it).
  const fileFinding = {
    isFile: async (relative) => {
      const found = await real(path.join(root, ...relative.split("/")));
      return Boolean(found && inside(found, realRoot) && (await fs.stat(found).catch(() => null))?.isFile());
    },
    named: (name) => filesNamed(root, name, { settings: doc.settings ?? {} }),
    inner,
  };
  // A #anchor the document it leads to has no heading of (a vault's: no block of that #^id, no heading under a heading of
  // #A#B either: the page's own rules, folder-links.mjs blockFor and headingFor's `nested`), said: a click opens the document's top.
  const vault = Boolean(doc.dialect?.obsidian);
  const anchorMissing = async (reference, relative, anchor, wiki = false) => {
    if (!anchor) return;
    const there = relative === null ? view : await anchorsIn(relative);
    if (!there) return;
    const where = relative === null ? "这篇" : ` ${relative} `;
    const opens = relative === null ? "这篇" : "那篇";
    if (vault && blockAnchor(anchor)) {
      const id = anchor.trim().slice(1).trim();
      if (!(there.blocks ?? []).includes(id)) add("note", reference, `「${shortly(reference.target)}」的 #${shortly(anchor, 30)} 在${where}里找不到这个块（块 id 写在段落、列表项那一行的末尾，或者块后面单独一行）：点了只打开${opens}的开头`);
      return;
    }
    if (there.headings && !headingFor(there.headings, anchor, { wiki, nested: vault })) add("note", reference, `「${shortly(reference.target)}」的 #${shortly(anchor, 30)} 在${where}里找不到对应的标题：点了只打开${opens}的开头`);
  };
  // A picture of the file's: the candidates the media route tries, the first that is there and inside the folder.
  const pictureAt = async (written, wiki) => {
    const parts = written.split(/[\\/]/).filter(Boolean);
    const candidates = [written.startsWith("/") ? fromRoot(parts) : path.resolve(dir, ...written.split(/[\\/]/))];
    if (wiki || doc.dialect?.obsidian) candidates.push(fromRoot(parts));
    if (wiki && doc.dialect?.attachments) {
      const at = doc.dialect.attachments;
      candidates.push(at.startsWith("./") ? path.resolve(dir, at, ...parts) : path.join(root, ...at.split(/[\\/]/).filter(Boolean), ...parts));
    }
    let outside = null;
    for (const candidate of candidates) {
      if (candidate === null) continue;
      const found = await real(candidate);
      if (found && inside(found, realRoot)) return { found };
      if (found) outside ??= found;
    }
    if (wiki && parts.length === 1) {
      const named = await filesNamed(root, parts[0], { settings: doc.settings ?? {} });
      if (named.length === 1) return { found: path.join(root, ...named[0].split("/")) };
      if (named.length > 1) return { ambiguous: named };
    }
    return { outside, candidate: candidates[0], vault: vaultAbove && candidates[0] === null };
  };

  // A folder of a vault added alone: a [[link]], an embed or a path from the root not in the folder may be the vault's elsewhere,
  // which Gallery never reads: a note (nothing to fix), never a fix.
  for (const reference of references) {
    const { kind, target } = reference;
    if (kind === "wikilink" || (kind === "embed" && !PICTURE.test(wikiParts(target).target))) {
      const found = wikiTarget(await documentsOf(), from, target, { inner });
      // No note of that name: a file of the folder written with its ending ([[图.png]], [[资料.pdf]]), as Obsidian finds one.
      const other = found.missing !== undefined ? await wikiFile(from, target, fileFinding) : null;
      if (other?.ambiguous) add("note", reference, `[[${shortly(target)}]] 有 ${other.ambiguous.length} 个同名的文件（${other.ambiguous.slice(0, 3).join("、")}）：写上它所在的文件夹，Gallery 才知道点开哪一个`);
      else if (other) continue;
      else if (found.missing !== undefined && vaultAbove) add("note", reference, `[[${shortly(target)}]] 在这个文件夹里找不到：这个文件夹在 Obsidian 库里，它可能是库里别处的笔记，Gallery 只在添加的文件夹里找，点不开`);
      else if (found.missing !== undefined) add("fix", reference, `[[${shortly(target)}]] 找不到这篇（照 Obsidian 的找法：先按路径，再按文件名）`);
      else if (found.ambiguous) add("note", reference, `[[${shortly(target)}]] 有 ${found.ambiguous.length} 篇同名（${found.ambiguous.slice(0, 3).join("、")}）：写上它所在的文件夹，Gallery 才知道点开哪一篇`);
      else await anchorMissing(reference, found.doc ? found.doc.path : null, found.heading, true);
      continue;
    }
    if (kind === "embed") {
      const { target: written } = wikiParts(target);
      const found = await pictureAt(written, true);
      if (found.ambiguous) add("note", reference, `![[${shortly(target)}]] 有 ${found.ambiguous.length} 张同名的图（${found.ambiguous.slice(0, 3).join("、")}）：写上它所在的文件夹`);
      else if (!found.found && vaultAbove) add("note", reference, `![[${shortly(target)}]] 的图在这个文件夹里找不到：这个文件夹在 Obsidian 库里，它可能在库里别处，Gallery 只在添加的文件夹里找，不显示它`);
      else if (!found.found) add("fix", reference, `![[${shortly(target)}]] 的图找不到（这篇的文件夹、库的根、附件文件夹里都没有，也没有唯一一张同名的图）`);
      continue;
    }
    // A Markdown link, a picture or a reference's definition: its address as written.
    const address = String(target ?? "").trim();
    if (!address || address.startsWith("//")) continue;
    if (SCHEME.test(address)) {
      if (!/^(?:https?|mailto):/i.test(address)) add("note", reference, `「${shortly(address)}」不是 http、https 或 mailto 的地址：Gallery 显示成不能点的字`);
      continue;
    }
    const written = decoded(address.split(/[?#]/)[0]);
    const picture = kind === "image" || (kind === "definition" && PICTURE.test(written));
    if (picture && written) {
      const found = await pictureAt(written, false);
      if (found.found) continue;
      if (found.vault) add("note", reference, `图片「${shortly(address)}」从 Obsidian 库的根读不在这个文件夹里：它可能在库里别处，Gallery 只在添加的文件夹里找，不显示它`);
      else if (found.outside) add("note", reference, `图片「${shortly(address)}」在本地文件夹外面：Gallery 不显示它`);
      else add("fix", reference, `图片「${shortly(address)}」的文件不存在（${path.relative(dir, found.candidate).split(path.sep).join("/") || written}）`);
      continue;
    }
    const link = linkTarget(from, address, { inner });
    if (link.kind === "path" && link.path === "") {
      await anchorMissing(reference, null, link.anchor);
      continue;
    }
    if (link.kind === "outside" && vaultAbove && written.startsWith("/")) {
      add("note", reference, `链接「${shortly(address)}」从 Obsidian 库的根读不在这个文件夹里：它可能是库里别处的文件，Gallery 只在添加的文件夹里找，点不开`);
      continue;
    }
    if (link.kind === "outside") {
      const there = await exists(path.resolve(dir, written));
      add(there ? "note" : "fix", reference, there ? `链接「${shortly(address)}」指向本地文件夹外面：Gallery 里点不开` : `链接「${shortly(address)}」指向的 ${written} 不存在`);
      continue;
    }
    if (link.kind !== "path") continue;
    const absolute = path.join(root, ...link.path.split("/"));
    const found = await real(absolute);
    if (!found) {
      // A vault reads it as Obsidian does, as a wikilink's target (.md left out, the one of its name in any folder), as the page does.
      const read = doc.dialect?.obsidian ? await vaultLinkTarget(await documentsOf(), from, address, fileFinding) : null;
      if (read?.ambiguous) add("note", reference, `链接「${shortly(address)}」有 ${read.ambiguous.length} 个同名的（${read.ambiguous.slice(0, 3).join("、")}）：写上它所在的文件夹，Gallery 才知道点开哪一个`);
      else if (read?.doc) await anchorMissing(reference, read.doc.path, link.anchor);
      // A vault above's, read as Obsidian reads it and found nowhere in the folder: the vault's elsewhere, maybe, as a [[link]] (a note).
      else if (!read && vaultAbove) add("note", reference, `链接「${shortly(address)}」在这个文件夹里找不到：这个文件夹在 Obsidian 库里，它可能是库里别处的文件，Gallery 只在添加的文件夹里找，点不开`);
      else if (!read) add("fix", reference, `链接「${shortly(address)}」指向的 ${link.path} 不存在`);
      continue;
    }
    if (/\.(?:md|markdown)$/i.test(link.path)) await anchorMissing(reference, link.path, link.anchor);
  }
  return findings;
}

const rank = { fail: 0, fix: 1, note: 2 };

/**
 * gallery check of the Markdown documents `docs` (./markdown-docs.mjs markdownNamed's), as ./check.mjs prints a
 * check: FAIL (stderr), fix and note lines, OK for a file with nothing, the count, 下一步. Exit 1 when one fails, unless
 * `allow` (--allow-failures).
 */
export async function checkMarkdownFiles(docs, { allow = false } = {}) {
  const failed = [];
  const out = { fix: 0, note: 0 };
  const { previewFileNotes } = await import("./natural.mjs");
  await previewFileNotes(docs.filter((doc) => doc.docId).map((doc) => ({ file: doc.file, fileId: doc.docId, project: doc.project, markdown: doc })));
  for (const doc of docs) {
    const name = doc.root ? doc.relative : fileArgument(doc);
    const read = await readMarkdown(doc.file);
    const findings = [];
    if (!read) findings.push({ level: "fail", line: 1, endLine: 1, message: "读不了这个文件" });
    else if (read.problem === "encoding") {
      const at = read.md.indexOf("�");
      const line = at < 0 ? 1 : linesOf(read.md).lineOf(at);
      findings.push({ level: "fail", line, endLine: line, message: `不是 UTF-8（第 ${line} 行起有按 UTF-8 读不出的字）：Gallery 只能看、不能改它，GitHub 上会乱码；用 UTF-8 重新保存` });
    } else {
      const lines = linesOf(read.md);
      // Read in a worker within a time (src/formats/markdown/bounded.mjs): a file past it is said so, nothing else of it checked.
      const checked = checkMarkdown(read.text, viewOptions(doc), doc.dialect ?? {});
      const placed = (finding) => ({ ...finding, ...lines.rangeOf(finding.start, finding.end) });
      if (checked.costly) findings.push({ level: "note", line: 1, endLine: 1, message: `Gallery 读这个 Markdown 超过了 ${Math.round(checked.costly.limit / 1000)} 秒（或者太占内存），没有检查里面的内容：页面上只读显示它的原文，不能改。多半是同一段里成千上万个嵌套的 * 或 _、[ 或 ]；把这样的地方改掉，或者把文件拆成几个，就能编辑` });
      else {
        // Its page too large to edit (its view past the page's weight in the server's thread: bounded.mjs pageMost): said, and checked as any.
        if (checked.large) findings.push({ level: "note", line: 1, endLine: 1, message: "这个 Markdown 文件太大（块太多），Gallery 在页面上编辑它会太慢、太占内存：页面上只读显示它的原文，不能改。拆成几个小一点的文件就能编辑" });
        findings.push(...checked.findings.map(placed));
        findings.push(...(await referenceFindings(doc, checked.references, { headings: checked.headings, blocks: checked.blocks })).map(placed));
      }
      if (read.problem === "large") findings.push({ level: "note", line: 1, endLine: 1, message: "文件超过 2 MB：Gallery 只能看、不能改它" });
      if (read.stat.nlink > 1) findings.push({ level: "note", line: 1, endLine: 1, message: "这个文件有不止一个名字（硬链接）：Gallery 只能看、不能改它" });
    }
    if (doc.root && doc.passed) findings.push({ level: "note", line: 1, endLine: 1, message: `侧栏不列出这篇：${passedSaid(doc.passed)}` });
    findings.sort((a, b) => rank[a.level] - rank[b.level] || a.line - b.line);
    const at = (finding) => `${name}:${finding.line}${finding.endLine > finding.line ? `-${finding.endLine}` : ""}`;
    const fails = findings.filter((finding) => finding.level === "fail");
    if (fails.length) {
      failed.push(name);
      console.error(`\nFAIL ${name}: ${fails.length} problem${fails.length === 1 ? "" : "s"}`);
      for (const finding of fails) console.error(`  - ${at(finding)}: ${finding.message}`);
    } else console.log(`OK   ${name}`);
    for (const finding of findings.filter((each) => each.level !== "fail")) {
      out[finding.level]++;
      console.log(`${finding.level} ${at(finding)}: ${finding.message}`);
    }
  }
  const passed = docs.length - failed.length;
  console.log(`Checked ${docs.length} Markdown file${docs.length === 1 ? "" : "s"}: ${passed} passed, ${failed.length} failed.`);
  if (failed.length) {
    console.error(`\n${failed.length} file${failed.length === 1 ? "" : "s"} failed: ${failed.join(", ")}`);
    if (!allow) process.exitCode = 1;
    return;
  }
  const advice = out.note ? ` (the note line${out.note === 1 ? "" : "s"} above: advice, change what applies)` : "";
  if (out.fix) console.log(`下一步：nothing failed, but first do what the ${out.fix === 1 ? "fix line above says" : `${out.fix} fix lines above say`} and run gallery check again`);
  else console.log(`下一步：nothing failed${advice}: hand over, briefly (a small edit: a sentence or two)`);
}
