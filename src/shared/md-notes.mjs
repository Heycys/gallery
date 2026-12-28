import { referenceHead } from "./line-reference.mjs";

// A Markdown file's 批注 (docs/folders.md "Notes on a Markdown file", docs/workbench.md "Annotations"), as the workbench says them: the
// small line of the list that says where in the .md each one is (mdLinesSaid), and what 复制批注 puts on the clipboard for a local Agent
// (mdNotesMarkdown), the same lines the way a copied reference of lines writes them (./line-reference.mjs: the file's path, the lines
// and, where the answer says which one, the version of the file). Pure: no page, no clipboard; the workbench (src/workbench/app/
// features/annotate/annotate.ts) passes the words through t(), as it does a Gallery document's and a plain page's.
//
// The server's answer is a Gallery document's with the lines of the .md in it (src/editor/annotations.mjs: `kind` "markdown"; each
// item's `lines` ({ start, end, exact }, from 1: the lines of the words, or of the block they are in where exact is false) and `stale`
// (the lines are of another version of the file than now); `why` where the file is shown as its text: "large", "encoding", "slow" or
// "heavy", its notes then listed as kept, none checked, each one's words looked for in its lines where it is UTF-8: found, the lines
// they are on now (those of its first and last character); else its lines as kept, `stale`: md-notes-raw). A note whose words the file no longer has
// (state "lost") or has in several places alike ("ambiguous") keeps the lines it was last at: said as that, never as where it is.

/** What the Markdown says, in the UI's language (the workbench passes them through t()). */
export const MD_NOTES_WORDS = {
  head: "以下是我对这份 Markdown 文件的批注，共 {0} 条。请逐条按“建议”修改源文件，只改它给出的行，不要往文件里加批注标记、注释或 id。每条给出它在源文件里的行号、批注的原文（页面上显示的字，Markdown 标记已去掉）和批注 id；标“整块”的，行号是它所在的整块。改好以后，用一条 `gallery notes done <文件> <批注 id>…` 把改好的一起标为已完成。",
  headOne: "以下是我对这份 Markdown 文件的一条批注。请按“建议”修改源文件，只改它给出的行，不要往文件里加批注标记、注释或 id。它给出在源文件里的行号、批注的原文（页面上显示的字，Markdown 标记已去掉）和批注 id；标“整块”的，行号是它所在的整块。改完运行 `gallery notes done <文件> <批注 id>`。",
  doc: "文档",
  source: "源文件",
  line: "第 {0} 行",
  span: "第 {0}–{1} 行",
  whole: "（整块）",
  block: "整块",
  last: "上次在{0}",
  lastParen: "（上次在{0}）",
  stale: "行号可能过期",
  staleSaid: "行号是上次算的，文件后来改过，可能已经不准：先用下面的原文在文件里核对，不要只凭行号改。",
  lost: "原文找不到了",
  lostSaid: "原文现在找不到了{0}：这段字已经改过或删掉，下面是批注时的原文。先问用户怎么办，不要凭旧行号改别处。",
  ambiguous: "有 {0} 处一样的字",
  ambiguousSaid: "文件里有 {0} 处一样的字，分不清是哪一处{1}。先问用户是哪一处，不要猜。",
  noLines: "没有行号：按下面的原文在文件里找。",
  unread: "这个文件现在只能看原文（{0}），没有重新核对批注的位置，行号是上次的：先用下面的原文在文件里核对，不要只凭行号改。",
  // (One past 2 MB, too slow or heavy: each looked for by its words in its lines, md-notes-raw; one not UTF-8 is not, `unread`.)
  unreadFound: "这个文件现在只能看原文（{0}），批注的位置是按原文在文件里找的：找到的给出原文所在的那几行；标“行号可能过期”的没找到，行号是上次的。先用下面的原文在文件里核对，不要只凭行号改。",
  whyLarge: "超过 2 MB",
  whyEncoding: "不是 UTF-8",
  whySlow: "读起来太费时或太复杂",
  suggestion: "建议",
  noteId: "批注 id",
  again: "上次没改好，我补充",
  edited: "我已经直接改过的（不用再改，也不要改回去）",
  editedLine: "第 {0} 行：「{1}」→「{2}」",
  editedWords: "「{0}」→「{1}」",
  editedMore: "还有 {0} 处，见源文件",
  editedUnsure: "我在 Gallery 里直接改过一些字，但这段时间的历史版本没有留全，说不准改了哪些，没有列出。改之前先读源文件现在的样子，不要按你手上的旧内容改回去。",
  colon: "：",
  comma: "，",
};

const fill = (text, ...values) => text.replace(/\{(\d+)\}/g, (whole, index) => (index < values.length ? String(values[index]) : whole));
const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ");

/**
 * The lines `lines` ({ start, end }) as the words say them: "第 12 行", or "第 12–14 行".
 * @param {{ start: number, end: number }} lines
 * @param {Record<string, string>} [words]
 */
export const mdLineSpan = (lines, words = MD_NOTES_WORDS) => {
  const w = { ...MD_NOTES_WORDS, ...words };
  return lines.end > lines.start ? fill(w.span, lines.start, lines.end) : fill(w.line, lines.start);
};

/**
 * Where a Markdown note is, in a few words, for the workbench's list: its lines ("第 12 行", "第 12–14 行（整块）" where they are of
 * its whole block and not of its words, then "行号可能过期" where `stale`), or, one whose words are not in the file now (`found`
 * false: lost, ambiguous), "上次在第 12 行". "" for a note with no lines (none worked out yet, a document that is not a Markdown file's).
 * `lines`: { start, end, exact } or null.
 * @param {{ lines?: { start: number, end: number, exact?: boolean } | null, found?: boolean, stale?: boolean }} [place]
 * @param {Record<string, string>} [words]
 */
export function mdLinesSaid({ lines = null, found = true, stale = false } = {}, words = MD_NOTES_WORDS) {
  const w = { ...MD_NOTES_WORDS, ...words };
  if (!lines || !Number.isInteger(lines.start) || !Number.isInteger(lines.end)) return "";
  const span = mdLineSpan(lines, w);
  if (!found) return fill(w.last, span);
  return `${span}${lines.exact === false ? w.whole : ""}${stale ? ` · ${w.stale}` : ""}`;
}

// The words for why a file is shown as its text (the answer's `why`).
const rawSaid = (why, w) => (why === "large" ? w.whyLarge : why === "encoding" ? w.whyEncoding : w.whySlow);

/**
 * 复制批注's Markdown of a Markdown file for a local Agent: a line saying what it is and what not to write into the file, the file's
 * title and path, then each note in page order, headed the way a copied reference of lines is (the path, ":", the lines, the version
 * of the file where the answer gives it, then 整块 where the lines are of the block, 行号可能过期 where they may have moved), the
 * words the note is on quoted, then its suggestion with what the reader added sending it back. A note whose words are gone ("lost")
 * says so and where it was last; one in several places alike ("ambiguous") says so; one whose lines may be out of date, or whose
 * file is shown as its text (`why`), says to check them by the words. Before the notes, the words the reader changed in Gallery since
 * the notes were last copied (`edited`: [{ line?, before, after }], `editedMore`; `editedUnsure`: not all versions kept), none: no
 * such part. No block id is ever written: a Markdown file has none. data: { title, path, items: [{ quote, text, lines, stale, state?,
 * count?, again?, id? }], version?, why?, edited?, editedMore?, editedUnsure? }.
 * @param {{ title: string, path: string, items: any[], version?: string | null, why?: string | null, edited?: { line?: number, before: string, after: string }[], editedMore?: number, editedUnsure?: boolean }} data
 * @param {Record<string, string>} [words]
 */
export function mdNotesMarkdown({ title, path, items, version = null, why = null, edited = [], editedMore = 0, editedUnsure = false }, words = MD_NOTES_WORDS) {
  const w = { ...MD_NOTES_WORDS, ...words };
  const out = [items.length === 1 && w.headOne ? w.headOne : fill(w.head, items.length), "", `- ${w.doc}${w.colon}${title}`, `- ${w.source}${w.colon}${path}`];
  // (Past 2 MB, too slow or heavy: each looked for by its words in its lines, one not found there said out of date; not UTF-8: none.)
  const looked = why && why !== "encoding";
  if (why) out.push("", fill(looked && w.unreadFound ? w.unreadFound : w.unread, rawSaid(why, w)));
  if (editedUnsure && edited.length === 0) out.push("", `## ${w.edited}`, "", w.editedUnsure);
  else if (edited.length > 0) {
    out.push("", `## ${w.edited}`, "");
    for (const edit of edited) out.push(`- ${Number.isInteger(edit.line) ? fill(w.editedLine, edit.line, oneLine(edit.before), oneLine(edit.after)) : fill(w.editedWords, oneLine(edit.before), oneLine(edit.after))}`);
    if (editedMore > 0) out.push(`- ${fill(w.editedMore, editedMore)}`);
  }
  items.forEach((item, index) => {
    const lines = item.lines && Number.isInteger(item.lines.start) && Number.isInteger(item.lines.end) ? item.lines : null;
    const last = lines ? fill(w.lastParen, mdLineSpan(lines, w)) : "";
    // The first line: where it is as a copied reference of lines says it; a note not found, where it was last, in the sentence under.
    let heading = path;
    if (item.state === "lost") heading = `${path} · ${w.lost}`;
    else if (item.state === "ambiguous") heading = `${path} · ${fill(w.ambiguous, item.count ?? 2)}`;
    else if (lines) {
      const extra = [lines.exact === false ? w.block : "", item.stale && (!why || looked) ? w.stale : ""].filter(Boolean).join(" · ");
      heading = referenceHead({ path, version, draft: null, extra: extra || null }, { startLine: lines.start, endLine: lines.end });
    }
    out.push("", `## ${index + 1}. ${heading}`);
    const said = item.state === "lost" ? fill(w.lostSaid, last)
      : item.state === "ambiguous" ? fill(w.ambiguousSaid, item.count ?? 2, last)
        : !lines ? w.noLines : item.stale && !why ? w.staleSaid : "";
    if (said) out.push("", said);
    if (item.id) out.push("", `${w.noteId}${w.colon}${item.id}`);
    out.push("");
    for (const line of String(item.quote ?? "").split("\n")) out.push(`> ${line}`);
    const told = String(item.text ?? "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
    out.push("", `${w.suggestion}${w.colon}${told[0] ?? ""}`);
    for (const line of told.slice(1)) out.push("", line);
    const added = String(item.again ?? "").replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean);
    if (added.length > 0) out.push("", `${w.again}${w.colon}${added[0]}`, ...added.slice(1).flatMap((line) => ["", line]));
  });
  return `${out.join("\n")}\n`;
}
