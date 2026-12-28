import { fileLanguage } from "../shared/file-language.mjs";
import { inLanguage, t } from "../shared/i18n/index.mjs";
import { MD_NOTES_WORDS } from "../shared/md-notes.mjs";
import { noteJson } from "../shared/note-json.mjs";
import { statusOf } from "../shared/note-status.mjs";
import { WEB_ELEMENT_KINDS, WEB_ELEMENT_KINDS_EN, webPathWords } from "../shared/web-notes.mjs";
import { findPreviewServer } from "../shared/preview-server.mjs";
import { projectBase } from "../shared/workspace-address.mjs";
import { commandArguments, RetiredError, slugRefusal, UsageError } from "./arguments.mjs";
import { olderSaid } from "./older-server.mjs";

// gallery notes | <file> | done <file> <id>… | remove <file> <id>…|--done|--all (./usage.mjs): the reader's 批注 of a Gallery
// document (a .html, by its path or its folder's address: its folder runtime's documents/<file id>/annotations.json;
// src/editor/annotations.mjs, docs/editor.md "Annotations"), listed, marked as acted on and removed. Each through the running
// server when there is one (the route the page writes them by: POST …/__gallery/edit/annotations, in the queue its saves go
// through, so that an open page shows it at once: a card goes grey, a removal offers 撤销), else by the light mount's runtime of
// that one file (./markdown-edits.mjs askHere). A plain web page's 批注 (MF-12: src/server/web-notes.mjs, docs/folders.md "Notes on
// a plain page") the same way: each with the words it is on, the words around them, the line of the file they are on (or why it
// has none: a script of the page's wrote them, the file changed and no longer has them). A Markdown file's (md-notes-cli: docs/folders.md
// "Notes on a Markdown file") the same way, the Gallery document's answer with the lines of the .md each is on (and whether they may
// have moved), the file itself never written; its note whose words are gone says where it was last, never moves to another line. A
// file of another format keeps no 批注 (said, exit 1); a word that names no file (a slug, an old workspace's address) is refused in one line (./arguments.mjs
// slugRefusal), exit 1.

const NOT_OURS = ["elsewhere", "token", "host", "origin", "unknown"];

// A Gallery document that is one .html, named by its path (3d; ./markdown-docs.mjs fileNamed): its 批注 its folder's runtime's
// (documents/<file id>/annotations.json), through the running server (GET …/__gallery/edit/annotations?as=notes, POST), else the
// light mount's runtime of that one file (./markdown-edits.mjs askHere).
let fileDoc = null;
// A server that took the request and gave no answer in `wait` ms may still write: never done here as well (the 3d review's low:
// a timeout fell back to this process's write, as ./markdown-edits.mjs askFolderEdits never does); one that answers as no Gallery
// server of this kind is said, not gone around. Only a server gone (nothing listens) or one that knows no such runtime here.
export async function askFileNotes(doc, body, { wait = 30000 } = {}) {
  const server = await findPreviewServer();
  if (server) {
    const host = `127.0.0.1:${server.port}`;
    const base = `http://${host}${projectBase(doc.project)}/__gallery/edit/annotations`;
    let response = null;
    try {
      response = body
        ? await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", Origin: `http://${host}`, "X-Gallery-Token": server.token }, body: JSON.stringify({ slug: doc.docId, ...body }), signal: AbortSignal.timeout(wait) })
        : await fetch(`${base}?slug=${encodeURIComponent(doc.docId)}&as=notes`, { headers: { "X-Gallery-Token": server.token }, signal: AbortSignal.timeout(wait) });
    } catch (error) {
      if (error.name === "TimeoutError") return { answer: { ok: false, reason: "timeout", message: `Gallery 的服务 ${Math.round(wait / 1000)} 秒内没有回答（它可能还在写）。过一会儿用 gallery notes 看看批注现在的样子` }, served: true };
      response = null; // nothing listens there any more: done here
    }
    if (response) {
      const answer = await response.json().catch(() => null);
      if (answer === null || typeof answer.ok !== "boolean") return { answer: { ok: false, reason: "older", message: olderSaid(server.port) }, served: true };
      if (!NOT_OURS.includes(answer.reason) && answer.reason !== "folder") return { answer, served: true };
    }
  }
  const { askHere } = await import("./markdown-edits.mjs");
  return { answer: await askHere(doc, "/__gallery/edit/annotations", { slug: doc.docId, ...(body ?? {}) }), served: false };
}

/** What the annotations say (`body` undefined: the list, else the change), and whether a server said it: { answer, served }. */
const ask = (slug, body) => askFileNotes(fileDoc, body);

function refused(answer, slug) {
  if (answer.reason === "missing") return `没有文档 ${slug}：gallery list 列出侧栏里的文件。`;
  if (answer.reason === "ids") return `没有这些批注：${answer.ids.join("、")}（gallery notes ${slug} 列出它们的 id）。什么也没改。`;
  return `没有成功：${answer.message ?? answer.reason ?? "没有回答"}。`;
}

const indent = (text, by) => String(text).split("\n").map((line, at) => (at === 0 ? line : `${by}${line}`)).join("\n");
const snippet = (text, most = 40) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length > most ? `${line.slice(0, most)}…` : line;
};

// The words of what gallery notes prints on stdout, in the file language (MF-16c, the user's call of 2026-12-12: Chinese on a
// Chinese system, English on any other, GALLERY_LANGUAGE the other: ../shared/file-language.mjs fileLanguage, the one rule the
// command line goes by); its 问题 lines (stderr) stay Chinese as every command's, and --json's fields are the same in both.
const s = (count) => (count === 1 ? "" : "s");
// A Markdown file's words that the workbench's 复制批注 says too (src/shared/md-notes.mjs MD_NOTES_WORDS) are not written again here: they
// are that table's, in `code` ("zh": as written; "en": its entry of src/shared/i18n/en.mjs, as the workbench's t() finds it).
const mdIn = (code) => (key, ...values) => inLanguage(code, () => t(MD_NOTES_WORDS[key], ...values));
const mdZh = mdIn("zh");
const mdEn = mdIn("en");

const WORDS = {
  zh: {
    titled: (title) => `（${title}）`,
    none: (name) => `${name}没有批注。`,
    count: (name, all, done) => `${name}有 ${all} 条批注${done ? `，其中 ${done} 条已处理` : ""}：`,
    done: "  已处理",
    blocks: (ids, whole) => `块 ${ids.join("、")}${whole ? "（整块）" : ""}`,
    noBlock: "块：文件里还没有它的 id，按原文找",
    where: (heads) => `；位置：${heads.join(" › ")}`,
    lost: "找不到原来的位置：这段原文已经改过或删掉，批注还留着，用户会在 Gallery 里重新指定或删掉",
    unsure: (count) => `有几处分不清：文档里有 ${count} 处一样的字，分不清是哪一处，用户会在 Gallery 里指定`,
    quote: (quote) => `原文：「${quote}」`,
    wholeQuote: "原文：（整块，没有文字）",
    text: (text) => `建议：${text}`,
    source: (where) => `源码：${where}`,
    around: (prefix, quote, suffix) => `前后文：…${prefix}【${quote}】${suffix}…`,
    line: (line, column) => `第 ${line} 行${column ? `第 ${column} 列` : ""}`,
    gone: "文件改过，源码里找不到这段字了",
    unread: "源文件没有读（超过 2 MB、不是 UTF-8 或太费时），按原文和前后文找",
    scripted: "页面脚本生成的字，源码里没有（按原文和前后文找）",
    several: (of, which) => `（源码里有 ${of} 处一样的字，这是第 ${which} 处）`,
    moved: "（这段字改过，按原文和前后文核对）",
    ambiguous: (count) => `源码里有 ${count} 处一样的字，分不清是哪一处（没有行号，按原文和前后文找）`,
    next: (name) => `提示：改好的几条一起标：gallery notes done ${name} <id>…，页面上它们会变灰；用户要你删掉时才用 gallery notes remove。`,
    others: (count) => `提示：还有 ${count} 条 Gallery 文档的批注，这个文件现在读成普通网页（<head> 里没有 gallery:format）。把那一行放回去，它们就回来了。`,
    marked: (ids) => `已把 ${ids.length} 条批注标为已处理：${ids.join("、")}`,
    unmarked: (ids) => `已取消 ${ids.length} 条批注的已处理标记：${ids.join("、")}`,
    grey: "提示：页面上它们变灰；用户可以在批注菜单里一键删除已完成的，你不要删，除非用户要你删。",
    wroteHere: "提示：Gallery 没在运行，这次直接写了 annotations.json；页面下次打开时就是这样。",
    noneDone: (name) => `${name} 没有已处理的批注，什么也没删。`,
    noneToRemove: (name) => `${name} 没有批注，什么也没删。`,
    // Where each stands (W6: ../shared/note-status.mjs): open ones listed, the others counted (--all lists every one).
    openCount: (name, open, rest) => `${name}有 ${open} 条未处理的批注${rest ? `（另有 ${rest}，--all 全部列出）` : ""}：`,
    noneOpen: (name, rest) => `${name}没有未处理的批注（${rest}，--all 全部列出）。`,
    openIn: (count) => `有未处理的批注的 ${count} 篇（gallery notes <文件> 列出一篇的）：`,
    openHere: (file, open) => `${file}：${open} 条`,
    noneAnywhere: "没有哪一篇文档有未处理的批注。",
    allCount: (name, all, rest) => `${name}有 ${all} 条批注${rest ? `，其中 ${rest}` : ""}：`,
    resolved: (count) => `${count} 条已完成`,
    and: "、",
    status: { open: "", resolved: "  已完成" },
    again: (text) => `用户补充（上次没改好）：${text}`,
    nextReview: (name) => `提示：改好的几条一起标：gallery notes done ${name} <id>…，它们会进「已完成」；用户要你删掉时才用 gallery notes remove。`,
    reviewed: (ids) => `已把 ${ids.length} 条批注标为已完成：${ids.join("、")}`,
    reviewHint: "提示：页面上它们在「已完成」里，用户在页面上看你改了什么；用户恢复为未处理的，gallery notes 会再列出它们。",
    reopened: (ids) => `已把 ${ids.length} 条批注放回未处理：${ids.join("、")}`,
    noneResolved: (name) => `${name} 没有已完成的批注，什么也没删。`,
    removed: (name, count) => `已删除 ${name} 的 ${count} 条批注：`,
    undoOpen: "提示：页面开着时，用户会看到「已删除 N 条批注」和「撤销」，几秒内能放回来。",
    undoNone: "提示：Gallery 没在运行，这次直接写了 annotations.json；没有页面开着，也就没有地方撤销。",
    // An element's or an area's note of a plain page (W5).
    kinds: WEB_ELEMENT_KINDS,
    element: (named, path) => `元素：${named}${path ? `（页面上的路径 ${path}）` : ""}`,
    area: (named, path, x, y, w, h) => `区域：${named}${path ? `（页面上的路径 ${path}）` : ""}里的一块（从左边 ${x}、上边 ${y} 起，宽 ${w}、高 ${h}）`,
    elementWords: (quote) => `文字开头：「${quote}」`,
    scriptedWords: (list) => `其中${list}是页面脚本写的，源码里没有`,
    elementMoved: "（这个元素的字改过，按文字核对）",
    elementReaddressed: "（页面脚本改过它的地址，按其他属性核对）",
    elementUnread: "没有在源码里核对这个元素（页面上同类的元素太多、文件超过 2 MB、不是 UTF-8 或太费时），按选择器和文字找",
    elementAmbiguous: (count) => `源码里有 ${count} 个一样的元素，分不清是哪一个（没有行号，按选择器和文字找）`,
    elementScripted: "这个元素是页面脚本生成的，源码里没有（按选择器和文字找）",
    elementGone: "文件改过，源码里找不到这个元素了",
    // A Markdown file's (md-notes-cli): the lines of the .md each is on (said under 源码, as a plain page's line is), as the workbench's 复制批注 says them (src/shared/md-notes.mjs).
    mdSpan: (start, end) => (end > start ? `第 ${start}–${end} 行` : `第 ${start} 行`),
    mdWhere: (heads) => `位置：${heads.join(" › ")}`,
    mdWhole: "（整块）",
    mdStale: "（行号可能过期）",
    mdStaleSaid: mdZh("staleSaid"),
    mdNoLines: mdZh("noLines"),
    mdLost: (last) => `${mdZh("lostSaid", last ? mdZh("lastParen", last) : "")}批注还留着，用户会在 Gallery 里重新指定或删掉。`,
    mdUnsure: (count, last) => `${mdZh("ambiguousSaid", count, last ? mdZh("lastParen", last) : "")}用户会在 Gallery 里指定。`,
    mdUnread: (why) => `提示：${mdZh("unread", why)}`,
    mdUnreadFound: (why) => `提示：${mdZh("unreadFound", why)}`,
    mdWhy: (why) => mdZh(why === "large" ? "whyLarge" : why === "encoding" ? "whyEncoding" : "whySlow"),
    // A check of them that could not be made this time (md-notes-bound: past its time or memory in the worker): `unchecked`.
    mdUnchecked: (why) => `提示：这次没能核对批注的位置（${why === "failed" ? "核对出错" : "文件太大，核对超过了时间或内存"}），行号是上次算的，可能已经不准：先用下面的原文在文件里核对，不要只凭行号改。`,
    mdHow: "提示：按行号改源文件，只改它给出的行，不要往文件里加批注标记、注释或 id（批注存在 Gallery 的数据里，不在 .md 里）。",
  },
  en: {
    titled: (title) => ` (${title})`,
    none: (name) => `${name} has no annotations.`,
    count: (name, all, done) => `${name} has ${all} annotation${s(all)}${done ? `, ${done} of them done` : ""}:`,
    done: "  done",
    blocks: (ids, whole) => `blocks ${ids.join(", ")}${whole ? " (whole)" : ""}`,
    noBlock: "blocks: none of them has its id in the file yet: find it by its words",
    where: (heads) => `; under: ${heads.join(" › ")}`,
    lost: "no longer finds where it was: its words were rewritten or deleted; it stays, for the user to place again or delete in Gallery",
    unsure: (count) => `cannot tell which: the document has its words in ${count} places alike; the user picks one in Gallery`,
    quote: (quote) => `quote: “${quote}”`,
    wholeQuote: "quote: (whole blocks, no words)",
    text: (text) => `suggestion: ${text}`,
    source: (where) => `source: ${where}`,
    around: (prefix, quote, suffix) => `context: …${prefix}[${quote}]${suffix}…`,
    line: (line, column) => `line ${line}${column ? `, column ${column}` : ""}`,
    gone: "the file changed: its source no longer has these words",
    unread: "the source was not read (over 2 MB, not UTF-8 or too slow): find them by their words and the words around them",
    scripted: "words a script of the page writes, not in its source (find them by their words and the words around them)",
    several: (of, which) => ` (the source has these words at ${of} places: this is place ${which})`,
    moved: " (these words were changed: check them against the quote and the words around it)",
    ambiguous: (count) => `the source has these words at ${count} places and it can't tell which (no line: find them by their words and the words around them)`,
    next: (name) => `提示：mark the ones you have acted on together: gallery notes done ${name} <id>…: they go grey on the page. Use gallery notes remove only when the user asks you to delete.`,
    others: (count) => `提示：${count} more annotation${s(count)} of a Gallery document: this file reads as a plain page now (no gallery:format in its <head>). Put that line back and ${count === 1 ? "it comes" : "they come"} back.`,
    marked: (ids) => `Marked ${ids.length} annotation${s(ids.length)} done: ${ids.join(", ")}`,
    unmarked: (ids) => `Took the done mark off ${ids.length} annotation${s(ids.length)}: ${ids.join(", ")}`,
    grey: "提示：they go grey on the page; the user can delete the done ones at once from the annotations menu. Do not delete them unless the user asks you to.",
    wroteHere: "提示：Gallery is not running, so annotations.json was written directly; the page shows this the next time it opens.",
    noneDone: (name) => `${name} has no done annotations: nothing deleted.`,
    noneToRemove: (name) => `${name} has no annotations: nothing deleted.`,
    openCount: (name, open, rest) => `${name} has ${open} open annotation${s(open)}${rest ? ` (and ${rest}: --all lists every one)` : ""}:`,
    noneOpen: (name, rest) => `${name} has no open annotations (${rest}: --all lists every one).`,
    openIn: (count) => `${count} documents have open annotations (gallery notes <file> lists one's):`,
    openHere: (file, open) => `${file}: ${open}`,
    noneAnywhere: "No document has open annotations.",
    allCount: (name, all, rest) => `${name} has ${all} annotation${s(all)}${rest ? `, ${rest}` : ""}:`,
    resolved: (count) => `${count} completed`,
    and: ", ",
    status: { open: "", resolved: "  completed" },
    again: (text) => `the user added (not done right last time): ${text}`,
    nextReview: (name) => `提示：mark the ones you have acted on together: gallery notes done ${name} <id>…: they go to Completed. Use gallery notes remove only when the user asks you to delete.`,
    reviewed: (ids) => `Marked ${ids.length} annotation${s(ids.length)} completed: ${ids.join(", ")}`,
    reviewHint: "提示：the page lists them under Completed, and the user sees on the page what you changed; one the user restores to open is listed by gallery notes again.",
    reopened: (ids) => `Put ${ids.length} annotation${s(ids.length)} back to open: ${ids.join(", ")}`,
    noneResolved: (name) => `${name} has no completed annotations: nothing deleted.`,
    removed: (name, count) => `Deleted ${count} annotation${s(count)} of ${name}:`,
    undoOpen: "提示：with the page open, the user sees “N annotations deleted” with Undo, and can bring them back for a few seconds.",
    undoNone: "提示：Gallery is not running, so annotations.json was written directly; no page is open, so there is no Undo.",
    kinds: WEB_ELEMENT_KINDS_EN,
    element: (named, path) => `element: ${named}${path ? ` (on the page at ${path})` : ""}`,
    area: (named, path, x, y, w, h) => `area: a part of ${named}${path ? ` (on the page at ${path})` : ""} (from ${x} left, ${y} down, ${w} wide, ${h} high)`,
    elementWords: (quote) => `its words start: “${quote}”`,
    scriptedWords: (list) => `of them ${list} a script of the page writes, not in its source`,
    elementMoved: " (its words were changed: check them against its words)",
    elementReaddressed: " (a script of the page changed its address: check it by its other attributes)",
    elementUnread: "this element was not checked against the source (too many of its kind on the page, the file over 2 MB, not UTF-8 or too slow): find it by its selector and words",
    elementAmbiguous: (count) => `the source has ${count} elements alike and it can't tell which (no line: find it by its selector and words)`,
    elementScripted: "an element a script of the page makes, not in its source (find it by its selector and words)",
    elementGone: "the file changed: its source no longer has this element",
    mdSpan: (start, end) => (end > start ? `lines ${start}–${end}` : `line ${start}`),
    mdWhere: (heads) => `under: ${heads.join(" › ")}`,
    mdWhole: " (whole block)",
    mdStale: " (line numbers may be out of date)",
    mdStaleSaid: mdEn("staleSaid"),
    mdNoLines: mdEn("noLines"),
    mdLost: (last) => `${mdEn("lostSaid", last ? mdEn("lastParen", last) : "")} The note stays, for the user to place again or delete in Gallery.`,
    mdUnsure: (count, last) => `${mdEn("ambiguousSaid", count, last ? mdEn("lastParen", last) : "")} The user picks one in Gallery.`,
    mdUnread: (why) => `提示：${mdEn("unread", why)}`,
    mdUnreadFound: (why) => `提示：${mdEn("unreadFound", why)}`,
    mdWhy: (why) => mdEn(why === "large" ? "whyLarge" : why === "encoding" ? "whyEncoding" : "whySlow"),
    mdUnchecked: (why) => `提示：The notes' places could not be checked this time (${why === "failed" ? "the check failed" : "the file is large and the check took too long or too much memory"}), so the lines are the last ones and may be off: check them against the words below before you change anything, and don't go by the lines alone.`,
    mdHow: "提示：change the source file by the lines, only the lines each gives, and do not add note marks, comments or ids to it (the notes are kept in Gallery's data, not in the .md).",
  },
};
/** The words gallery notes prints in `language` ("zh" or "en"; the file language by default). */
const wordsIn = (language = fileLanguage()) => WORDS[language === "zh" ? "zh" : "en"];

// Whether a list's notes say where each stands (W6: a `status`, ../shared/note-status.mjs; a plain page's always, a Gallery
// document's once it keeps one): then the open ones are what is listed, the others counted (`hidden`) unless --all.
const staged = (list) => Boolean(list.hidden) || list.items.some((item) => typeof item.status === "string");

// The head line of a document's or a plain page's annotations, or the line that says it has none. Staged (W6): `hidden`
// { resolved } (how many the list leaves out: open ones alone listed), or none (every one listed).
function headLines(slug, list, words) {
  const name = `${slug}${list.title && list.title !== slug ? words.titled(list.title) : ""}`;
  if (!staged(list)) {
    if (list.items.length === 0) return [words.none(name)];
    return [words.count(name, list.items.length, list.items.filter((item) => item.done).length)];
  }
  const counted = list.hidden ?? { resolved: list.items.filter((item) => statusOf(item) === "resolved").length };
  const rest = counted.resolved ? words.resolved(counted.resolved) : "";
  if (!list.hidden) return [list.items.length === 0 ? words.none(name) : words.allCount(name, list.items.length, rest)];
  if (list.items.length > 0) return [words.openCount(name, list.items.length, rest)];
  return [rest ? words.noneOpen(name, rest) : words.none(name)];
}
// An item's number line: its id, and where it stands (staged: W6) or that it is done.
const idLine = (item, at, words) => `${at + 1}. ${item.id}${typeof item.status === "string" ? words.status[statusOf(item)] ?? "" : item.done ? words.done : ""}`;
// The hint after the list: what gallery notes done does to them (staged: 已完成), where any is open.
const nextLine = (slug, list, words) => (staged(list) ? (list.items.some((item) => statusOf(item) === "open") ? words.nextReview(slug) : null) : list.items.some((item) => !item.done) ? words.next(slug) : null);

/** The lines that say a document's annotations, in `language` (the file language by default). */
export function noteLines(slug, list, language = fileLanguage()) {
  const words = wordsIn(language);
  const lines = headLines(slug, list, words);
  if (list.items.length === 0) return lines;
  list.items.forEach((item, at) => {
    lines.push(idLine(item, at, words));
    const blocks = item.blocks.length ? words.blocks(item.blocks, item.whole) : words.noBlock;
    if (item.state === "lost") lines.push(`   ${words.lost}`);
    else lines.push(`   ${blocks}${item.where?.length ? words.where(item.where) : ""}`);
    if (item.state === "ambiguous") lines.push(`   ${words.unsure(item.count ?? 2)}`); // a Gallery document's (W7); a plain page's `ambiguous` is its source's (W2)
    lines.push(`   ${item.quote ? words.quote(indent(item.quote, "   ")) : words.wholeQuote}`);
    lines.push(`   ${words.text(indent(item.text, "   "))}`);
    if (item.again) lines.push(`   ${words.again(indent(item.again, "   "))}`);
  });
  const next = nextLine(slug, list, words);
  if (next) lines.push(next);
  return lines;
}

/**
 * Where a plain page's note is in its file, in words (its line, which of several places of the same words and that they were
 * edited where so: W2; or why it has none: of several places it cannot tell which), in `language`.
 */
export const webSourceWords = (item, language = fileLanguage()) => {
  const words = wordsIn(language);
  if (item.target === "element" || item.target === "area") {
    if (item.line) return `${words.line(item.line, item.column)}${item.state === "moved" ? (item.readdressed ? words.elementReaddressed : words.elementMoved) : ""}`;
    return item.state === "ambiguous" ? words.elementAmbiguous(item.count ?? 2) : item.state === "gone" ? words.elementGone : item.state === "unread" ? words.elementUnread : words.elementScripted;
  }
  if (item.line) return `${words.line(item.line, item.column)}${item.of > 1 && Number.isInteger(item.occurrence) ? words.several(item.of, item.occurrence + 1) : ""}${item.state === "moved" ? words.moved : ""}`;
  return item.state === "ambiguous" ? words.ambiguous(item.count ?? 2) : item.state === "gone" ? words.gone : item.state === "unread" ? words.unread : words.scripted;
};

/**
 * The lines that say a plain page's annotations (MF-12), in `language` (the file language by default): each saying where it
 * stands (W6: an item of before, its done, read as ../shared/note-status.mjs reads it); `hidden` as headLines.
 */
export function webNoteLines(slug, listed, language = fileLanguage()) {
  const words = wordsIn(language);
  const list = { ...listed, items: listed.items.map((item) => (typeof item.status === "string" ? item : { ...item, status: statusOf(item) })) };
  const lines = headLines(slug, list, words);
  if (list.items.length === 0) return lines;
  list.items.forEach((item, at) => {
    lines.push(idLine(item, at, words));
    if (item.target === "element" || item.target === "area") {
      // An element's or an area's (W5): what it is and where on the page, its line, the words it starts with, a script's among them.
      const element = item.element ?? {};
      const named = `${words.kinds[element.kind] ?? words.kinds.element}${element.selector ? ` \`${element.selector}\`` : ""}`;
      const path = Array.isArray(item.path) && item.path.length ? webPathWords(item.path) : "";
      const percent = (value) => `${Math.round(value * 100)}%`;
      lines.push(`   ${item.target === "area" && item.area ? words.area(named, path, percent(item.area.x), percent(item.area.y), percent(item.area.w), percent(item.area.h)) : words.element(named, path)}`);
      lines.push(`   ${words.source(webSourceWords(item, language))}`);
      if (item.quote) lines.push(`   ${words.elementWords(`${String(item.quote).replace(/\s+/g, " ")}${item.more ? "…" : ""}`)}`);
      if (Array.isArray(item.scripted) && item.scripted.length) lines.push(`   ${words.scriptedWords(item.scripted.map((each) => (language === "zh" ? `「${each}」` : `“${each}”`)).join(words.and))}`);
      lines.push(`   ${words.text(indent(item.text, "   "))}`);
      if (item.again) lines.push(`   ${words.again(indent(item.again, "   "))}`);
      return;
    }
    lines.push(`   ${words.source(webSourceWords(item, language))}`);
    lines.push(`   ${words.quote(indent(item.quote, "   "))}`);
    if (item.prefix || item.suffix) lines.push(`   ${words.around(item.prefix, String(item.quote).replace(/\n/g, " "), item.suffix)}`);
    lines.push(`   ${words.text(indent(item.text, "   "))}`);
    if (item.again) lines.push(`   ${words.again(indent(item.again, "   "))}`);
  });
  const next = nextLine(slug, list, words);
  if (next) lines.push(next);
  return lines;
}

/**
 * The lines of a Markdown file's annotations (md-notes-cli), in `language` (the file language by default): as a Gallery document's,
 * each with the lines of the .md it is on (`lines`: { start, end, exact }, from 1; exact: the lines of its words, else of the whole
 * block they are in; `stale`: of another version of the file than now) said under 源码 as a plain page's line is, and not the
 * blocks (a Markdown file has no data-block-id: its blocks' ids are Gallery's own, never written into it); one whose words are gone
 * (`state` "lost") or in several places alike ("ambiguous") says so with the lines it was last at, never as where it is; `why`
 * where the file is shown as its text (its notes then not checked, each looked for by its words in its lines: one not found its last
 * lines, `stale`; md-notes-raw), `unchecked` where their check could
 * not be made this time (md-notes-bound: the same said of them, its reason). `hidden` as headLines.
 */
export function markdownNoteLines(slug, listed, language = fileLanguage()) {
  const words = wordsIn(language);
  const { why = null, unchecked = null, ...rest } = listed;
  const list = { ...rest, items: listed.items.map((item) => (typeof item.status === "string" ? item : { ...item, status: statusOf(item) })) };
  const lines = headLines(slug, list, words);
  if (list.items.length === 0) return lines;
  if (why) lines.push(why === "encoding" ? words.mdUnread(words.mdWhy(why)) : words.mdUnreadFound(words.mdWhy(why)));
  else if (unchecked) lines.push(words.mdUnchecked(unchecked));
  const spanOf = (place) => (place && Number.isInteger(place.start) && Number.isInteger(place.end) ? words.mdSpan(place.start, place.end) : "");
  list.items.forEach((item, at) => {
    lines.push(idLine(item, at, words));
    const span = spanOf(item.lines);
    if (item.state === "lost") lines.push(`   ${words.mdLost(span)}`);
    else if (item.state === "ambiguous") lines.push(`   ${words.mdUnsure(item.count ?? 2, span)}`);
    else if (!span) lines.push(`   ${words.mdNoLines}`);
    else {
      // (A file shown as its text, `why`: past 2 MB, too slow or heavy, each looked for by its words in its lines, one not found
      // there said out of date, the sentence said once above; not UTF-8, none looked for: none said so one by one.)
      const stale = item.stale && !unchecked && why !== "encoding";
      lines.push(`   ${words.source(`${span}${item.lines.exact === false ? words.mdWhole : ""}${stale ? words.mdStale : ""}`)}`);
      if (stale && !why) lines.push(`   ${words.mdStaleSaid}`);
    }
    if (item.where?.length) lines.push(`   ${words.mdWhere(item.where)}`);
    lines.push(`   ${item.quote ? words.quote(indent(item.quote, "   ")) : words.wholeQuote}`);
    lines.push(`   ${words.text(indent(item.text, "   "))}`);
    if (item.again) lines.push(`   ${words.again(indent(item.again, "   "))}`);
  });
  lines.push(words.mdHow);
  const next = nextLine(slug, list, words);
  if (next) lines.push(next);
  return lines;
}

// The notes a list prints (W6): where they say where each stands, the open ones unless `all`, the others counted (`hidden`).
function shownOf(items, all) {
  if (all || !items.some((item) => typeof item.status === "string")) return { items };
  const count = (status) => items.filter((item) => statusOf(item) === status).length;
  return { items: items.filter((item) => statusOf(item) === "open"), hidden: { resolved: count("resolved") } };
}

// gallery notes with no file: the documents that have open 批注, [{ file, open }], those with the newest first (which one the reader
// spoke of is often not said). Each document's annotations.json is read as it is, its file found by its record: one gone, thrown away
// or in a folder taken out of the sidebar is not listed.
async function openAnywhere() {
  const [{ sharedFileRegistry }, { DOCUMENTS_FOLDER }, { dataDirectory }, { folderRoot }, { readdir, readFile, stat }, path] = await Promise.all([import("../server/file-registry.mjs"), import("../core/documents/state.mjs"), import("../shared/gallery-paths.mjs"), import("../shared/folders.mjs"), import("node:fs/promises"), import("node:path")]);
  const kept = path.join(dataDirectory(), DOCUMENTS_FOLDER);
  const found = [];
  for (const id of await readdir(kept).catch(() => [])) {
    const items = await readFile(path.join(kept, id, "annotations.json"), "utf8").then((text) => JSON.parse(text)?.items, () => null);
    const open = Array.isArray(items) ? items.filter((item) => statusOf(item) === "open") : [];
    if (!open.length) continue;
    const record = sharedFileRegistry().get(id);
    const root = record?.folderId ? folderRoot(record.folderId) : "";
    if (record?.state !== "present" || root === null) continue;
    const file = path.resolve(root, record.relativePath);
    if (await stat(file).then((each) => each.isFile(), () => false)) found.push({ file, open: open.length, newest: open.map((item) => String(item.updated ?? item.created ?? "")).sort().at(-1) });
  }
  return found.sort((a, b) => (a.newest < b.newest ? 1 : a.newest > b.newest ? -1 : a.file < b.file ? -1 : 1)).map(({ file, open }) => ({ file, open }));
}

// They are listed; the only one's 批注 at once (nothing else could be meant).
async function listAnywhere(json) {
  const documents = await openAnywhere();
  if (json) return void console.log(JSON.stringify({ documents }, null, 2));
  const words = wordsIn();
  if (!documents.length) return void console.log(words.noneAnywhere);
  if (documents.length === 1) return list(await namedOf(documents[0].file), false);
  console.log(words.openIn(documents.length));
  for (const { file, open } of documents) console.log(words.openHere(file, open));
}

async function list(slug, json, all = false) {
  const { answer } = await ask(slug);
  if (!answer.ok) {
    console.error(refused(answer, slug));
    process.exit(1);
  }
  // A plain page's (MF-12): its words, the words around them, where they are in the file and why not, all of it with --json.
  if (answer.kind === "web") {
    const shown = shownOf(answer.items, all);
    // An element's or an area's (W5): what it is (its kind, tag, selector), the path it was at on the page, an area's place in it.
    const notes = shown.items.map((item) => noteJson("web", item));
    if (json) return void console.log(JSON.stringify({ document: slug, kind: "web", title: answer.title, file: fileDoc?.file ?? answer.path, notes, ...(shown.hidden?.resolved ? { hidden: shown.hidden } : {}), ...(answer.others ? { galleryNotes: answer.others } : {}) }, null, 2));
    for (const line of webNoteLines(slug, { title: answer.title, ...shown })) console.log(line);
    // A Gallery document's notes kept in its state while the file reads as a plain page (its <head> lost gallery:format): said.
    if (answer.others) console.log(wordsIn().others(answer.others));
    return;
  }
  // A Markdown file's (md-notes-cli): a Gallery document's, with the lines of the .md each is on (`lines`, `stale`; `why` where the file is
  // shown as its text, `unchecked` where their check could not be made this time: md-notes-bound) and the version of the file as it is now (what gallery read --format json says: the lines are of it unless a note is `stale`).
  if (answer.kind === "markdown") {
    const shown = shownOf(answer.items, all);
    if (json) {
      const read = answer.why ? null : await (await import("./markdown-docs.mjs")).readMarkdown(fileDoc.file).catch(() => null);
      const { versionOfRead } = await import("./locate.mjs");
      const notes = shown.items.map((item) => noteJson("markdown", item));
      return void console.log(JSON.stringify({ document: slug, kind: "markdown", title: answer.title, file: fileDoc?.file ?? answer.path, version: versionOfRead(read), ...(answer.why ? { why: answer.why } : {}), ...(answer.unchecked ? { unchecked: answer.unchecked } : {}), notes, ...(shown.hidden?.resolved ? { hidden: shown.hidden } : {}) }, null, 2));
    }
    for (const line of markdownNoteLines(slug, { title: answer.title, ...shown, ...(answer.why ? { why: answer.why } : {}), ...(answer.unchecked ? { unchecked: answer.unchecked } : {}) })) console.log(line);
    return;
  }
  const shown = shownOf(answer.items, all);
  // `place`: "found", or "lost" (its words gone) or "ambiguous" (in `count` places alike), kept all the same (W7); `status` where it
  // stands in being acted on (W7 as a plain page's W6; `done` only from a server of before, whose notes keep none): shared/note-json.mjs,
  // what an extension's GET /__gallery/documents/notes answers too.
  const notes = shown.items.map((item) => noteJson("gallery-html", item));
  // A file's "file" is the file itself (5a-C2: the folder runtime's answer names the edit service's place of it in the data folder).
  if (json) return void console.log(JSON.stringify({ document: slug, title: answer.title, file: fileDoc?.file ?? answer.path, notes, ...(shown.hidden?.resolved ? { hidden: shown.hidden } : {}) }, null, 2));
  for (const line of noteLines(slug, { title: answer.title, ...shown })) console.log(line);
}

async function done(slug, ids, undo, json) {
  const { answer, served } = await ask(slug, { [undo ? "undone" : "done"]: ids });
  if (!answer.ok) {
    console.error(refused(answer, slug));
    process.exit(1);
  }
  if (json) return void console.log(JSON.stringify({ document: slug, [undo ? "undone" : "done"]: ids }, null, 2));
  const words = wordsIn();
  // Notes that say where each stands (W6: a plain page's; W7: a Gallery document's): done puts them in 已完成 (no step for the
  // user to confirm since 2026-12-16), --undo puts them back to open; else (a server of before, whose notes keep no status) done
  // marks them, the page greys them.
  if (answer.kind === "web" || answer.items?.some((item) => typeof item.status === "string")) {
    console.log(undo ? words.reopened(ids) : words.reviewed(ids));
    if (!undo) console.log(words.reviewHint);
  } else {
    console.log(undo ? words.unmarked(ids) : words.marked(ids));
    if (!undo) console.log(words.grey);
  }
  if (!served) console.log(words.wroteHere);
}

async function remove(slug, mode, ids, json) {
  const body = mode === "ids" ? { removeIds: ids } : mode === "done" ? { removeDone: true } : { clear: true };
  const { answer, served } = await ask(slug, { ...body, by: "command" });
  if (!answer.ok) {
    console.error(refused(answer, slug));
    process.exit(1);
  }
  const removed = answer.removed ?? [];
  // Notes that say where each stands (W6, W7): those left or those taken (all of them taken: none left to say it).
  const staged = answer.kind === "web" || [...(answer.items ?? []), ...removed].some((item) => typeof item.status === "string");
  if (json) return void console.log(JSON.stringify({ document: slug, removed: removed.map((item) => ({ id: item.id, text: item.text, quote: item.anchor?.quote ?? "", ...(staged ? { status: statusOf(item) } : { done: item.done === true }) })) }, null, 2));
  const words = wordsIn();
  // --done takes the resolved ones (W6) where the notes say where each stands.
  if (removed.length === 0) return void console.log(mode === "done" ? (staged ? words.noneResolved(slug) : words.noneDone(slug)) : words.noneToRemove(slug));
  console.log(words.removed(slug, removed.length));
  for (const item of removed) console.log(`  ${item.id}  ${snippet(item.text)}`);
  console.log(served ? words.undoOpen : words.undoNone);
}

// The document a word names: a file by its path or its folder's address (3d: a Gallery document that is one .html, a plain page, or,
// since md-notes-cli, a Markdown file; another format refused, it keeps no 批注: a plain text file by its path too since MF-16c), the
// label the lines say it by. A file in no folder is opened by itself (registered in the loose shard) only when it is an .html or a .md,
// the kinds that keep 批注: another is refused with nothing kept of it.
async function namedOf(word) {
  const { fileNamed, fileArgument, textKind } = await import("./markdown-docs.mjs");
  const doc = await fileNamed(word, { loose: /\.(?:html?|md|markdown)["']?$/i.test(String(word ?? "").trim()) });
  if (!doc) throw new RetiredError(slugRefusal(word));
  if (doc.refused) {
    console.error(`问题：${doc.refused}`);
    process.exit(1);
  }
  if (doc.format !== "gallery-html" && doc.format !== "web-html" && doc.format !== "markdown") {
    const kind = { csv: "数据文件", jsonl: "数据文件" }[doc.format] ?? textKind(doc.format) ?? "这种文件";
    console.error(`问题：${fileArgument(doc)} 是${kind}：这种文件没有批注（批注只有 Gallery 文档、普通网页和 Markdown 有）。`);
    process.exit(1);
  }
  if (!doc.docId) {
    const { UNWRITABLE_SAID, unwritableData } = await import("../server/file-mount.mjs");
    const sandboxed = doc.passed ? null : await unwritableData();
    console.error(sandboxed ? `问题：${fileArgument(doc)}：${UNWRITABLE_SAID(sandboxed)}。` : `问题：侧栏不列出 ${fileArgument(doc)}，Gallery 没有它的批注。`);
    process.exit(1);
  }
  fileDoc = doc;
  // Kept by Gallery from now on, what it holds now among its versions (G10's mid 1: the Agent acts on the 批注 next, and gallery
  // history --restore, gallery revert of a Gallery document, take that back though no page of it was ever opened).
  const { keepFile } = await import("./markdown-edits.mjs");
  await keepFile(doc);
  return fileArgument(doc);
}

export async function run(argv) {
  const { positional, options } = commandArguments({ options: ["--json", "--done", "--all", "--undo"], argv });
  const json = options.has("--json");
  const [first, ...rest] = positional;
  const sub = (first === "done" || first === "remove") && positional.length > 1 ? first : null;
  if (sub === null) {
    if (positional.length > 1) throw new UsageError("Name one document: gallery notes <document>.");
    for (const option of ["--done", "--undo"]) if (options.has(option)) throw new UsageError(`${option} goes with gallery notes ${option === "--undo" ? "done" : "remove"}: gallery notes <document> only lists.`);
    if (first === undefined && options.has("--all")) throw new UsageError("--all lists every 批注 of one document: gallery notes <document> --all.");
    return first === undefined ? listAnywhere(json) : list(await namedOf(first), json, options.has("--all"));
  }
  const [name, ...ids] = rest;
  const slug = await namedOf(name);
  if (sub === "done") {
    for (const option of ["--done", "--all"]) if (options.has(option)) throw new UsageError(`${option} goes with gallery notes remove.`);
    if (ids.length === 0) throw new UsageError("Name the annotations to mark: gallery notes done <document> <id>… (gallery notes <document> lists their ids).");
    return done(slug, [...new Set(ids)], options.has("--undo"), json);
  }
  if (options.has("--undo")) throw new UsageError("--undo goes with gallery notes done.");
  const modes = [ids.length > 0 && "ids", options.has("--done") && "done", options.has("--all") && "all"].filter(Boolean);
  if (modes.length === 0) throw new UsageError("Say what to remove: gallery notes remove <document> <id>… | --done | --all.");
  if (modes.length > 1) throw new UsageError("Name ids, or --done, or --all: one of them.");
  return remove(slug, modes[0], [...new Set(ids)], json);
}
