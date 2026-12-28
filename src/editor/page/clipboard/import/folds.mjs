import { BODY_END, cutText, headAt, mayHoldFolds, scanFolds } from "../../../../shared/markdown-folds.mjs";
import { mayHoldBoxes } from "../../../../shared/markdown-forms.mjs";
export { layoutAlone } from "../../../../shared/markdown-folds.mjs";

// The folds (`<details>`) of Markdown text read line by line (markdown.mjs: a paste's, the older import's), found as the page of a Markdown
// file finds them (src/shared/markdown-folds.mjs): its summary where the author wrote it, its body right under it, all of it on a
// line, one after another, `</details>` in code none. partFolds puts each fold's opening and closing on lines of their own, each after
// a mark; readFold reads the lines between two marks. One that is not closed, or a tag alone, gets no mark: its line is read as the
// words or the HTML it is, and never takes what stands after it.
// A paste's containers are found by the same scan (`boxes`: `::: tip 标题` … `:::`, `!!! note "标题"` and its body four columns in, whose
// lines come without those columns; `asides`: Notion's `<aside>`), each parted so between two marks of their own.

/** What stands before a fold's opening, and before its closing, in the lines partFolds gives (noncharacters, which no text holds). */
export const FOLD_OPENS = String.fromCharCode(0xfdd0);
export const FOLD_CLOSES = String.fromCharCode(0xfdd1);
// The same of a container's (a body written by its indentation ends with its closing's mark alone).
const BOX_OPENS = String.fromCharCode(0xfdd4);
const BOX_CLOSES = String.fromCharCode(0xfdd5);
const MARKS = new RegExp(`[${FOLD_OPENS}${FOLD_CLOSES}${BOX_OPENS}${BOX_CLOSES}]`, "g");

/**
 * Markdown text (its line ends LF) with its folds parted (`boxes`, `asides`: its containers and its <aside>s too): { text, lineAt } (the line
 * of the text given that a line of `text` is, both from 0: a note's), `lineAt` null for a text of none.
 */
export function partFolds(text, { boxes = false, asides = false } = {}) {
  if (!mayHoldFolds(text) && !(boxes && mayHoldBoxes(text)) && !(asides && /<\/aside/i.test(text))) return { text, lineAt: null };
  const scan = scanFolds(text, { boxes, asides });
  // (The quotes of a title are read with it: markdown.mjs.)
  const cuts = scan.cuts.filter((cut) => !cut.quote);
  const put = [];
  const taken = new Set(cuts.filter((cut) => cut.text).map((cut) => cut.at));
  // The mark `opens` before the opening at `at`, and whether it could be put there.
  const marked = (at, opens) => {
    // (An item of a list whose first block it is, `- <details>`: the item of no words a page export writes, the fold under it.)
    const before = text.slice(text.lastIndexOf("\n", at - 1) + 1, at);
    const alone = taken.has(at) || /^[ \t>]*$/.test(before);
    if (!alone && /^[ \t>]*\[\^/.test(before)) return false; // a footnote's, which holds words
    put.push({ at, remove: 0, text: `${alone ? "" : `&nbsp;\n${before.replace(/[^\s>]/g, " ")}`}${opens}` });
    return true;
  };
  for (const tag of scan.tags) {
    if (tag.kind !== "open" || !tag.closing) continue;
    const [opens, closes] = /^<aside/i.test(text.slice(tag.at, tag.at + 6)) ? [BOX_OPENS, BOX_CLOSES] : [FOLD_OPENS, FOLD_CLOSES];
    if (marked(tag.at, opens)) put.push({ at: tag.closing.at, remove: 0, text: closes });
  }
  const ended = new Set(); // the cuts that end a body written by its indentation, whose container is marked
  for (const { at, close } of scan.boxes) {
    if (!marked(at, BOX_OPENS)) continue;
    if (close.cut) ended.add(close.cut);
    else put.push({ at: close.at, remove: 0, text: BOX_CLOSES });
  }
  if (!put.length) return { text, lineAt: null };
  const all = [...cuts.map((cut) => (cut.end ? { ...cut, text: cut.text.replace(BODY_END, ended.has(cut) ? BOX_CLOSES : "") } : cut)), ...put]
    .map((cut, order) => ({ ...cut, order })).sort((a, b) => a.at - b.at || a.remove - b.remove || a.order - b.order);
  const cut = cutText(text.replace(MARKS, " "), all);
  let starts = null;
  return {
    text: cut.text,
    lineAt(line) {
      if (!starts) {
        starts = [];
        let [at, from, count] = [0, 0, 0];
        for (const each of cut.text.split("\n")) {
          const place = cut.back(at);
          for (let end = text.indexOf("\n", from); end >= 0 && end < place; end = text.indexOf("\n", from)) {
            from = end + 1;
            count++;
          }
          starts.push(count);
          at += each.length + 1;
        }
      }
      return starts[Math.min(line, starts.length - 1)];
    },
  };
}

/** Whether a line (trimmed) opens a fold, or closes one, of those partFolds marked. */
export const opensFold = (line) => line[0] === FOLD_OPENS;
export const closesFold = (line) => line[0] === FOLD_CLOSES;
/** The same of a container. */
export const opensBox = (line) => line[0] === BOX_OPENS;
export const closesBox = (line) => line[0] === BOX_CLOSES;

/** The words of `value` (a string, or block specs) without a mark that was read as words (none should be). */
export function unmarkedFolds(value) {
  if (typeof value === "string") return value.replace(MARKS, "");
  if (Array.isArray(value)) return value.map(unmarkedFolds);
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([name, each]) => [name, unmarkedFolds(each)])) : value;
}

// A fold's title is HTML's words: a backslash is one (`D:\\.cache`; not `\\(x\\)`, a formula of Gallery's own) and an underscore too
// (`__init__.py`), as the page of a Markdown file reads them (parse.mjs readTitle).
const [UNDERSCORE, BACKSLASH] = [String.fromCharCode(0xfdd2), String.fromCharCode(0xfdd3)];
const restored = (value) => (typeof value === "string" ? value.replaceAll(UNDERSCORE, "_").replaceAll(BACKSLASH, "\\") : Array.isArray(value) ? value.map(restored) : value);
/** A fold's title read by `read` (rich text of its HTML and its Markdown). */
export const readFoldTitle = (title, read) => restored(read(title.replaceAll("_", UNDERSCORE).replace(/\\(?![()])/g, BACKSLASH)));

const PARTED = /^\s*(?:<summary(?:\s(?:"[^"]*"|'[^']*'|[^"'<>])*)?>)?([\s\S]*?)<\/summary\s*>/i;
/**
 * The fold in `lines` from its marked opening to the line before its closing: { title (its summary's HTML on one line, or null for a fold of
 * none), body (its lines), skipped (how many of `lines` stand before the body's first) }.
 */
export function readFold(lines) {
  const text = lines.join("\n");
  const at = text.indexOf(FOLD_OPENS) + 1;
  const head = headAt(text, at);
  if (!head) return { title: null, body: lines.slice(1), skipped: 1 };
  let end = head.end;
  let title = head.summary ? text.slice(head.summary.start, head.summary.end) : null;
  if (title === null) {
    // Its summary after a blank line, or its words between blank lines (a heading there: GitHub's way to a big title).
    const parted = head.summaryOpen || /^\s*<summary(?=[\s>])/i.test(text.slice(end)) ? PARTED.exec(text.slice(end)) : null;
    if (parted && !parted[1].includes(FOLD_OPENS)) {
      title = parted[1].trim().replace(/^#{1,6}[ \t]+([^\n]*?)(?:[ \t]+#+)?$/, "$1");
      end += parted[0].length;
    }
  }
  const skipped = text.slice(0, end).split("\n").length - 1;
  return { title: title?.replace(/\s+/g, " ").trim() ?? null, body: text.slice(end).split("\n"), skipped };
}
