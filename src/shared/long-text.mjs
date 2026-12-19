// Long words in a JSONL's record, read where they stand (docs/folders.md "Reading long words"):
// a string of a few paragraphs (an AI log's message, a pasted source file, a
// Markdown answer) does not fit a table's cell or a tree's line, so the viewer offers a reading panel that shows it as plain
// words, as code, as Markdown, or, for an array of { role, content } messages, as a dialogue. Pure: the viewer's page
// (src/editor/page/data-view/long-text.mjs), the server's route (src/server/folder-runtime.mjs) and the tests share it.
//
// A value is a tree of shared/json-tree.mjs: ["s", "words"] a string, ["a", [value, …]] an array, ["o", [[key, value], …]]
// an object. Nothing here makes markup: what it hands back is words and numbers.

/** A string longer than this many characters (or of more than one line) is offered 展开阅读. */
export const LONG_CHARS = 200;
/** The most characters of a string the panel shows (the rest said; 复制原文 copies all of it). */
export const SHOW_MOST = 1_000_000;
/** The most messages of a dialogue the panel draws (the rest said). */
export const MESSAGES_MOST = 2000;
/** What the server renders as Markdown: characters of one text, texts and characters of one request, the time one request may take. */
export const MARKDOWN_MOST = 100_000;
export const BATCH_ITEMS = 25;
export const BATCH_CHARS = 300_000;
export const RENDER_MS = 4000;
/** The most bytes of HTML one answer of the route carries, counted as its JSON carries them (UTF-8, a backslash two, a lone surrogate
 * six): a text whose HTML does not fit in what is left of it is answered { error: "room" } (MF-10's review: a request of 243 KB was
 * answered with 143 MB). */
export const ANSWER_MOST = 4_000_000;
/** The most characters of HTML the panel takes in for one drawing: each request asks for no more than what is left of it (`most`, bytes:
 * never fewer than its characters), and the page takes in none past it; the message that does not fit and those after it stay words (said). */
export const READ_MOST = 4_000_000;
/** The ways to show words, and the order the panel's switch lists them. */
export const KINDS = Object.freeze(["text", "code", "markdown"]);

/** Whether `text` is long enough to read in a panel: past LONG_CHARS characters, or of more than one line (a last line ending is none). */
export const isLong = (text) => typeof text === "string" && (text.length > LONG_CHARS || /[\r\n]/.test(text.replace(/[\r\n\s]+$/, "")));

/** The first `most` characters of `text`, never cutting a character in two: { text, total (its length), cut (whether it was cut) }. */
export function cutAt(text, most = SHOW_MOST) {
  const words = String(text ?? "");
  if (words.length <= most) return { text: words, total: words.length, cut: false };
  let end = most;
  const last = words.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--; // a high surrogate whose low half is past the cut
  return { text: words.slice(0, end), total: words.length, cut: true };
}

/** The first `most` characters of `text` for the Markdown render, cut at the end of a line when one is near the cut. */
export function markdownPart(text, most = MARKDOWN_MOST) {
  const { text: head, total, cut } = cutAt(text, most);
  if (!cut) return { text: head, total, cut };
  const line = head.lastIndexOf("\n");
  return { text: line > most * 0.8 ? head.slice(0, line) : head, total, cut };
}

/**
 * The messages of value `node` when it is a dialogue: an array of objects each with a `role` and a `content` that are
 * strings (other keys, `name` or `tool_call_id`, are no hindrance; a `content` that is null, as a message that calls a
 * tool has, reads as no words), else null. Each of { role, content, place } (`place`: the message's place in the array).
 */
export function dialogueOf(node) {
  if (node?.[0] !== "a") return null;
  const items = node[1];
  if (!items.length || items.length > 20_000) return null;
  const messages = [];
  for (let place = 0; place < items.length; place++) {
    const item = items[place];
    if (item?.[0] !== "o") return null;
    let role = null;
    let content = null;
    for (const [key, value] of item[1]) {
      if (key !== "role" && key !== "content") continue;
      if (key === "role") {
        if (role !== null || value?.[0] !== "s") return null;
        role = value[1];
      } else {
        if (content !== null) return null;
        if (value?.[0] === "z") content = "";
        else if (value?.[0] === "s") content = value[1];
        else return null;
      }
    }
    if (role === null || content === null) return null;
    messages.push({ role, content, place });
  }
  return messages;
}

const offered = new WeakMap(); // a value (a tree's array) -> what it offers: a table draws a cell again at every scroll

/** What value `node` offers: "text" (a string long enough), "dialogue" (messages), or null. */
export function readableOf(node) {
  if (!node || typeof node !== "object") return null;
  if (offered.has(node)) return offered.get(node);
  const kind = node[0] === "s" ? (isLong(node[1]) ? "text" : null) : dialogueOf(node) ? "dialogue" : null;
  offered.set(node, kind);
  return kind;
}

/** The class a message's look is chosen by: a fixed word, never the role's own (a role is whatever the file says). */
export function roleKind(role) {
  const word = String(role ?? "").trim().toLowerCase();
  if (word === "user" || word === "human") return "user";
  if (word === "assistant" || word === "ai" || word === "model" || word === "bot") return "assistant";
  if (word === "system" || word === "developer") return "system";
  if (word === "tool" || word === "function") return "tool";
  return "other";
}

// ---------- which way to show words: a guess the reader may overrule ----------

// How many characters the guess reads (the rest says nothing the first part does not).
const SAMPLE = 50_000;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/m;
const HEADING = /^ {0,3}#{1,6}[ \t]+\S/gm;
const BULLET = /^ {0,6}(?:[-*+]|\d{1,3}[.)])[ \t]+\S/gm;
const QUOTE = /^ {0,3}>[ \t]?\S/gm;
const TABLE = /^[ \t]*\|.+\|[ \t]*\r?\n[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/m;
const BOLD = /(?:\*\*|__)(?=\S)[^*_\n]+?(?<=\S)(?:\*\*|__)/;
// A link: its words hold no "[" and its address none either, each of a bounded length, so that the scan from a "[" ends at the next
// one and the scans never overlap (MF-10's review: words of any character but "]" read on from every "[" to the line's end, the
// guess of 50,000 of them a second on the page's main thread).
const LINK = /\[[^[\]\n]{1,500}\]\((?:https?:\/\/|\/|#)[^)\s[]{0,2000}\)/;
const INLINE_CODE = /`[^`\n]+`/g;
const KEYWORD = /^[ \t]*(?:def |class |function[ (*]|const |let |var |import |from \S+ import |export |public |private |protected |static |#include|package |using |namespace |async |await |return\b|if \(|for \(|while \(|elif |else:|try:|catch\b|SELECT |INSERT |UPDATE |DELETE |CREATE TABLE|func |fn |struct |impl )/gm;
const BRACE_END = /(?:[{};]|\)\s*:|=>|\)\s*\{)\s*$/;
const MARKUP = /^\s*<(?:!doctype|html|head|body|\?xml|svg|[a-z][\w:-]*(?:\s[^<>]*)?>)/i;
const DIFF = /^(?:diff --git |@@ -\d+(?:,\d+)? \+\d+|--- [^\n]+\n\+\+\+ )/m;

const count = (pattern, text) => text.match(pattern)?.length ?? 0;

/** How much of `text` reads as Markdown (≥ 2: it is) and as code (≥ 2: it is): the two scores of guessKind. */
export function scoresOf(text) {
  const sample = text.length > SAMPLE ? text.slice(0, SAMPLE) : text;
  const lines = sample.split(/\r?\n/);
  const filled = lines.filter((line) => line.trim() !== "");
  let markdown = 0;
  let code = 0;
  let strong = false; // a fence or a table: Markdown whatever else it holds
  if (FENCE.test(sample)) {
    markdown += 2;
    strong = true;
  }
  if (TABLE.test(sample)) {
    markdown += 2;
    strong = true;
  }
  const headings = count(HEADING, sample);
  if (headings) markdown += headings >= 2 ? 2 : 1;
  const bullets = count(BULLET, sample);
  if (bullets >= 2) markdown += bullets >= 3 ? 2 : 1;
  if (count(QUOTE, sample) >= 2) markdown += 1;
  if (BOLD.test(sample)) markdown += 1;
  if (LINK.test(sample)) markdown += 1;
  if (count(INLINE_CODE, sample) >= 2) markdown += 1;

  const head = sample.trimStart();
  if (/^[{[]/.test(head) && text.length <= SHOW_MOST) {
    try {
      JSON.parse(text);
      code += 3;
    } catch {}
  }
  if (MARKUP.test(sample) && /<\/[a-z]/i.test(sample)) code += 3;
  if (DIFF.test(sample) || /^#!\//.test(head)) code += 3;
  if (filled.length >= 3) {
    if (filled.filter((line) => BRACE_END.test(line)).length >= filled.length * 0.3) code += 2;
    const keywords = count(KEYWORD, sample);
    if (keywords >= 2) code += 2;
    else if (keywords === 1) code += 1;
    if (filled.filter((line) => /^(?: {2,}|\t)\S/.test(line)).length >= filled.length * 0.3) code += 1;
  }
  return { markdown, code, strong };
}

/**
 * Which way to show `text` at first: "markdown" (a fence or a table, or what reads as Markdown at least as much as code),
 * "code" (JSON, markup, a diff, source: what reads as code), else "text". The reader switches it with the panel's three
 * buttons; this is only where it starts.
 */
export function guessKind(text) {
  const words = String(text ?? "");
  const { markdown, code, strong } = scoresOf(words);
  if (strong) return "markdown";
  if (code >= 2 && code >= markdown) return "code";
  if (markdown >= 2) return "markdown";
  return "text";
}
