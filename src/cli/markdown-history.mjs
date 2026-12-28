import { listVersionsIn, readVersionIn, versionNamed } from "../editor/history.mjs";
import { hashOf } from "../editor/source.mjs";
import { blockSaid, countsSaid, kindName } from "./history.mjs";
import { askFolderEdits } from "./markdown-edits.mjs";
import { TEXT_HISTORY_LIMIT } from "../shared/text-tiers.mjs";
import { fileArgument, linesOf, numberedLines, readMarkdown, textEdits, textKind } from "./markdown-docs.mjs";

// gallery history of a local folder's Markdown document (stage P4a, docs/folders.md "The commands"; ./history.mjs hands
// it over): the versions the folder's edit service kept of the .md (src/editor/history.mjs, in <data>/folders/<id>/state/
// history/<doc id>/, each the file's whole text), read from there. Of one it kept versions of, what the file holds now is
// taken first (5a-I: the folder's edit service lists them, its listHistory keeping a text no version holds yet as one of its
// own: an Agent's write while no server ran, or of a document not open, a version at once, never only at the next gallery
// set; through the running server, else the light mount's runtime; a data folder this process may not write: the list as it
// is); one it kept none of is said so, nothing written. Who made each says
// what the folder's page says: 用户 (the reader's edits on the page), 外部 (a write of another program's: an Agent's,
// Obsidian's, git's; Gallery cannot tell which); --show <version> prints one, its lines numbered. Stage P4b: --restore
// <version> writes one back as the workspace's command does (./history.mjs restore: through the running server, else by
// the folder's own runtime, ./markdown-edits.mjs; what the file was kept as a version first, the restore a write from
// outside, under review on the page), and --changes <version> says what one changed of the one before it, block by block.

const SHORT = 8;
const pad = (value) => String(value).padStart(2, "0");
const localTime = (iso) => {
  const at = new Date(iso);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`;
};
const WHO = { reader: "用户", agent: "外部" };
const JSON_WHO = { reader: "user", agent: "outside" };
const padColumns = (text, columns) => text + " ".repeat(Math.max(0, columns - [...text].reduce((width, character) => width + (/[⺀-￯]/.test(character) ? 2 : 1), 0)));
// A block of a change for --json, as ./history.mjs says it: { change, kind, name, tag, id, text, title? } (5a-I: the title's
// `title: true` was left out, the D-unit's CHANGES_SAY_TITLE).
const jsonBlock = ({ change, kind, name, tag, id, text, title }) => ({ change, kind, name: kindName({ kind, title, name }), tag, id, text, ...(title ? { title } : {}) });

/** What made a version of a .md, in the words its list says. */
export function madeSaid({ kind, by, from }, first) {
  if (kind === null) return first ? "最早的样子" : "改动";
  return {
    commit: "页面上的修改",
    write: by === null ? "最早的样子" : "外部改了文件",
    revert: "撤回了外部修改",
    undo: "撤销了撤回或恢复",
    restore: `恢复到 ${from ? from.slice(-16, -16 + SHORT) : "更早的版本"}`,
    rename: "改了标题",
    "page-icon": "换了图标",
    info: "改了描述或版式",
    look: "保存了文档版式",
    tidy: "整理了格式",
    convert: "转换了格式",
    source: "在源码视图里改的",
    links: "更新了链接（改名时）",
  }[kind] ?? "改动";
}

// An answer that is no success, as the commands say it (./history.mjs failed's words, the folder's), exit 1.
function refused(answer, what) {
  const why = {
    missing: "这个文件不在了",
    version: "没有这个版本（gallery history 列出有哪些）",
    ambiguous: `这几个开头相同，多给几位：${(answer?.candidates ?? []).map((id) => id.slice(-16, -16 + SHORT)).join("、")}`,
    busy: "文件一直在变（有程序正在写？），什么也没写；稍后再运行一次",
    changed: "文件刚刚又在外部改过；再运行一次",
    timeout: "Gallery 服务没有及时回答，它可能还会写：先 gallery history 看一眼再说",
  }[answer?.reason] ?? answer?.message ?? answer?.reason ?? "没有回答";
  console.error(`问题：${what}：${why}。`);
  process.exitCode = 1;
}

// --restore <version>: that version written as the file, as the workbench's 恢复 writes it (a document's or a data file's a
// write from outside: the page shows it as 外部修改 to keep or take back; a plain text file keeps no review, MF-8's review: its
// open page simply shows the version's text, the restore taken back by restoring the version it kept first).
async function restoreVersion(doc, ref, { json, name }) {
  const answer = await askFolderEdits(doc, "history", { action: "restore", version: ref, agent: true });
  if (!answer?.ok) return refused(answer, `没有恢复 ${doc.relative}`);
  const short = (id) => id.slice(-16).slice(0, SHORT);
  const document = { file: doc.file, folder: doc.root, path: doc.relative, doc: doc.docId };
  if (json) {
    console.log(JSON.stringify({
      document, restored: answer.restored, same: answer.same === true,
      ...(answer.same ? {} : { kept: answer.kept ?? null, id: answer.made ?? null, counts: answer.counts ?? null, blocks: (answer.blocks ?? []).map(jsonBlock), ...(answer.more ? { more: answer.more } : {}), ...(answer.notes?.length ? { notes: answer.notes } : {}) }),
    }, null, 2));
    return;
  }
  const named = `${short(answer.restored)}${answer.restoredAt ? `（${localTime(answer.restoredAt)}）` : ""}`;
  if (answer.same) return void console.log(`${doc.relative} 现在就是版本 ${named} 的样子：什么也没写。`);
  const reviewed = !textKind(doc.format); // a plain text file keeps no review of what is written from outside
  const counts = answer.counts ? countsSaid(answer.counts, { taken: true }) : "";
  console.log(`恢复了 ${doc.relative} 到版本 ${named}${counts ? `（${counts}）` : ""}${reviewed || answer.blocks?.length ? "：" : "。"}`);
  for (const block of answer.blocks ?? []) console.log(`  ${blockSaid(block, { taken: true })}`);
  if (answer.more) console.log(`  还有 ${answer.more} 块`);
  console.log(reviewed ? "打开着的页面马上显示恢复后的样子（这是外部修改：用户可以在页面底部确认或撤回）。" : "打开着的页面马上换成恢复后的文字。");
  if (answer.kept) console.log(`提示：恢复前的样子存成了版本 ${short(answer.kept)}；要撤回这次恢复：gallery history ${name} --restore ${short(answer.kept)}`);
  // Written, a version of it not kept (the disk full, the data folder not writable: Medium 1 of Astra's review of 2026-12-12).
  for (const note of answer.notes ?? []) console.log(`提示：${note}`);
}

// --changes <version>: what it changed of the one kept before it, every block with its words (./history.mjs changes's).
async function versionChanges(doc, ref, { json }) {
  const answer = await askFolderEdits(doc, "history", { action: "changes", version: ref });
  if (!answer?.ok) return refused(answer, `没能比较 ${doc.relative} 的这个版本`);
  const short = (id) => id.slice(-16).slice(0, SHORT);
  if (json) {
    console.log(JSON.stringify({
      document: { file: doc.file, folder: doc.root, path: doc.relative, doc: doc.docId },
      version: { id: answer.id, version: answer.version, short: answer.version.slice(0, SHORT), time: answer.time, by: JSON_WHO[answer.by] ?? null, kind: answer.kind, current: answer.current }, previous: answer.previous,
      counts: answer.counts, blocks: answer.blocks.map(({ change, kind, tag, id, text, title, texts, whole }) => ({ change, kind, name: kindName({ kind, title }), tag, id, text, ...(title ? { title } : {}), ...(texts ? { texts } : {}), ...(whole ? { whole } : {}) })),
    }, null, 2));
    return;
  }
  const said = `${short(answer.id)}（${localTime(answer.time)}，${WHO[answer.by] ?? "未知"}，${madeSaid(answer, answer.previous === null)}）`;
  if (answer.previous === null) return void console.log(`${doc.relative} 的版本 ${said}是最早存下的，没有上一版可比。`);
  console.log(`${doc.relative} 的版本 ${said}和上一版 ${short(answer.previous)} 比：${countsSaid(answer.counts)}${answer.current ? "（它就是现在的样子）" : ""}`);
  const line = (text) => text.replace(/\n/g, " / ");
  for (const block of answer.blocks) {
    const head = blockSaid({ ...block, text: "" });
    if (block.change !== "changed") console.log(`  ${head}：${line(block.text) || "（没有字）"}`);
    else {
      console.log(`  ${head}：`);
      for (const { before, now } of block.texts ?? []) {
        console.log(`    原来：${line(before) || "（空）"}`);
        console.log(`    现在：${line(now) || "（空）"}`);
      }
    }
  }
}

/** gallery history for Markdown document `doc` (./markdown-docs.mjs markdownNamed's): `values` --show, --restore, --changes; `json`. */
export async function markdownHistory(doc, { values, json }) {
  // How the commands it says name the file: by its path, as gallery history takes any file's (a plain text file's too since MF-16a;
  // MF-8's review named one by its folder's address, when no command took its path).
  const name = fileArgument(doc);
  if (!doc.docId) {
    console.error(`问题：${doc.root ? `侧栏不列出 ${doc.relative}，Gallery 没有存它的版本` : `${doc.file} 不在已添加的本地文件夹里，Gallery 没有存它的版本`}。`);
    process.exitCode = 1;
    return;
  }
  // A plain text file whose row does not edit (MF-1: read only on the text surface; none since MF-7 and MF-8) keeps no versions
  // at all (not "none yet": its page writes nothing, so nothing is ever kept, MF-1's review): its list says so (--json: none),
  // --show, --changes and --restore refused (exit 1); nothing read. A .txt or .log (MF-3), a .json (MF-7) and a YAML (MF-8, D20):
  // edited on their page, their versions kept as a plain page's, are listed, shown and restored as a data file's, below.
  const kind = textEdits(doc.format) ? null : textKind(doc.format);
  if (kind) {
    const said = `${doc.relative} 是${kind}，Gallery 只照原文显示它：文本文件不存历史版本。`;
    if (values.has("--show") || values.has("--changes") || values.has("--restore")) {
      console.error(`问题：${said}什么也没写。`);
      process.exitCode = 1;
      return;
    }
    if (json) return void console.log(JSON.stringify({ document: { file: doc.file, folder: doc.root, path: doc.relative, doc: doc.docId }, current: null, versions: [], history: false }, null, 2));
    return void console.log(said);
  }
  // --changes says a version block by block: a document of blocks' (Markdown, Gallery); a plain page's or a data file's versions
  // are its text's, read whole with --show (3d: by what the format can).
  if (values.has("--changes") && doc.format !== "markdown" && doc.format !== "gallery-html") {
    console.error(`问题：${doc.relative} 是${doc.format === "web-html" ? "普通网页" : textKind(doc.format) ?? "数据文件"}，它的版本是整份文字，不按块比较：gallery history ${name} --show <版本> 打出那一版的原文。`);
    process.exitCode = 1;
    return;
  }
  if (values.has("--restore")) return restoreVersion(doc, values.get("--restore"), { json, name });
  if (values.has("--changes")) return versionChanges(doc, values.get("--changes"), { json });
  const directory = doc.states.for(doc.docId).history;
  let versions = await listVersionsIn(directory);
  // A document Gallery kept versions of: what the file holds now taken first (see above). One it kept none of stays so,
  // nothing written (还没有存下的版本, as before 5a-I). A Gallery document's list says what each version changed, block by
  // block, as its engine works it out (`all`: every one; 0.4.3's workspace document's list did, the D-unit's LINE_LIST_COUNTS);
  // a Markdown document's its versions alone, as stage P4a's.
  const gallery = doc.format === "gallery-html";
  let asked = null;
  if (versions.length > 0 && (doc.format === "markdown" || gallery)) {
    asked = await askFolderEdits(doc, "history", { action: "versions", ...(gallery ? { all: true } : {}) }).catch(() => null);
    versions = await listVersionsIn(directory);
  }
  const changed = new Map(gallery && asked?.ok && Array.isArray(asked.versions) ? asked.versions.map((each) => [each.id, each]) : []);
  // What the file holds now, to mark the version it is: read up to 2 MB only (a file past it keeps no version of what it is now;
  // read whole it was memory for nothing, and past V8's longest string a crash: MF-8's review).
  const read = await readMarkdown(doc.file, { limit: TEXT_HISTORY_LIMIT });
  const current = read && !read.problem ? hashOf(read.text) : null;
  const document = { file: doc.file, folder: doc.root, path: doc.relative, doc: doc.docId };
  if (values.has("--show")) {
    const found = versionNamed(versions, values.get("--show"));
    if (found.refused) {
      console.error(`问题：${found.refused === "ambiguous" ? `这几个开头相同，多给几位：${found.candidates.map((id) => id.slice(-16, -16 + SHORT)).join("、")}` : `${doc.relative} 没有这个版本（gallery history ${name} 列出有哪些）`}。`);
      process.exitCode = 1;
      return;
    }
    const text = await readVersionIn(directory, found.version.id);
    if (text === null) {
      console.error(`问题：版本 ${found.version.version.slice(0, SHORT)} 的文件读不出来了。`);
      process.exitCode = 1;
      return;
    }
    const md = text.replace(/^﻿/, "");
    if (json) return void console.log(JSON.stringify({ document, version: { id: found.version.id, version: found.version.version, short: found.version.version.slice(0, SHORT), time: found.version.time, by: JSON_WHO[found.version.by] ?? null, kind: found.version.kind, current: found.version.version === current }, text: md }, null, 2));
    const lines = linesOf(md);
    const first = versions.indexOf(found.version) === 0;
    console.log(`${doc.relative} 的版本 ${found.version.version.slice(0, SHORT)}（${localTime(found.version.time)}，${WHO[found.version.by] ?? "未知"}，${madeSaid(found.version, first)}${found.version.version === current ? "，就是现在的样子" : ""}），${lines.count} 行：`);
    console.log("");
    for (const line of numberedLines(lines)) console.log(line);
    return;
  }
  const newest = [...versions].reverse();
  if (json) {
    const told = (id) => {
      const facts = changed.get(id);
      return gallery ? { counts: facts?.counts ?? null, blocks: (facts?.blocks ?? []).map(jsonBlock), ...(facts?.more ? { more: facts.more } : {}) } : {};
    };
    console.log(JSON.stringify({ document, current, versions: newest.map(({ id, time, version, by, kind, from }) => ({ id, version, short: version.slice(0, SHORT), time, by: JSON_WHO[by] ?? null, kind, ...(from ? { from } : {}), current: version === current, ...told(id) })) }, null, 2));
    return;
  }
  if (!newest.length) {
    console.log(`${doc.relative} 还没有存下的版本：Gallery 在页面上打开它、或被 gallery new、read、check、notes、open、set 指名以后才开始存（侧栏不列出的文件，read 和 check 不算）。`);
    return;
  }
  console.log(`${doc.relative} 的历史版本，最新的在前，共 ${newest.length} 个：`);
  newest.forEach((version, at) => {
    const first = at === newest.length - 1;
    const facts = changed.get(version.id);
    const said = first || !facts?.counts ? madeSaid(version, first) : `${madeSaid(version, false)}：${countsSaid(facts.counts)}`;
    console.log(`  ${version.version.slice(0, SHORT)}  ${localTime(version.time)}  ${padColumns(WHO[version.by] ?? "未知", 6)}  ${said}${version.version === current ? "（现在的样子）" : ""}`);
    if (first) return;
    for (const block of facts?.blocks ?? []) console.log(`            ${blockSaid(block)}`);
    if (facts?.more) console.log(`            还有 ${facts.more} 块`);
  });
  console.log(`提示：gallery history ${name} --show <版本> 打出那一版的原文（带行号），--restore <版本> 恢复到那一版（恢复前的样子先存成一个版本）。`);
}
