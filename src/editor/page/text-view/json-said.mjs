import { t, told } from "../../../shared/i18n/index.mjs";
import { DEPTH_MOST } from "../../../shared/json-tree.mjs";

// The JSON page's words (./json.mjs, MF-7; docs/folders.md "Plain text") that need no page: where a text stops reading as JSON,
// and why an edit of the tree was not written. Apart from json.mjs so that tests/unit/json-edits.mjs reads them in Node.

const bodyOf = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
/**
 * Whether a refusal (its reason, the server's words) is of a request past the route's body (src/server/request-check.mjs: 413,
 * reason "body" with its words TOO_LARGE; a body of no known shape says none): 再写一次 would send it again (MF-7's recheck #1).
 */
export const tooLarge = (reason, message) => reason === "body" && typeof message === "string" && message !== "";

/** Where place `at` of `text` is: { line, column }, from 1 (a CRLF, a CR or an LF one line break). */
export function lineColumn(text, at) {
  let line = 1;
  let start = 0;
  for (let index = 0; index < at && index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === 10 || (code === 13 && text.charCodeAt(index + 1) !== 10)) {
      line++;
      start = index + 1;
    }
  }
  return { line, column: at - start + 1 };
}

/**
 * Why text `text` does not read as JSON (`error`, parseJson's), in the reader's words: { words, line, column } (a syntax error,
 * where it stops), { words, deep: true } (nested past DEPTH_MOST: no error, the tree cannot show it), { words, empty: true }.
 */
export function brokenSaid(text, error) {
  if (error?.reason === "deep") return { deep: true, words: t("这个 JSON 嵌套超过 {0} 层，树显示不了。它没有语法错误，可以在文本里看和改。", DEPTH_MOST) };
  if (!bodyOf(text).trim()) return { empty: true, words: t("这个文件是空的，还不是 JSON。在文本里写一个值（比如 {}），就能切到树。") };
  const { line, column } = lineColumn(text, error?.at ?? 0);
  const what = {
    end: () => t("文件在值写完之前就结束了"),
    unexpected: () => t("这里不该是「{0}」", error.char),
    trailing: () => t("值写完了，后面还有别的字"),
    control: () => t("字符串里有没转义的控制字符"),
    escape: () => t("反斜杠后面不是 JSON 认得的转义"),
    number: () => t("数字的写法 JSON 不认"),
  }[error?.reason]?.() ?? t("这里读不下去");
  return { line, column, words: t("JSON 语法错误：第 {0} 行第 {1} 列，{2}。", line, column, what) };
}

/** Why an edit of the tree was not written (src/shared/json-edits.mjs JSON_EDIT_REFUSALS, the route's), in the reader's words. */
export function treeRefusalSaid(reason, message = null) {
  switch (reason) {
    case "changed": return t("文件刚被别的程序改过，这些修改没有写进去。");
    case "duplicate-key": return t("这一层已经有这个键了，键名不能重复。");
    case "empty-key": return t("键名不能为空。");
    case "path": return t("要改的地方已经不在了。");
    case "value": return t("有内容的对象或数组不能整个换掉：改它里面的项，或者删掉它。");
    // A request past the route's body: the server's words (这次的修改太大…), never "no JSON value" (MF-7's recheck #1).
    case "body": if (tooLarge(reason, message)) return t("改动没有写进文件：{0}", told({ message }));
    // falls through
    case "node": return t("这不是一个 JSON 值，没有写进去。");
    case "bad": return t("文件现在不是合法的 JSON，树改不了它：请在文本里修。");
    case "large": return t("改完以后这个文件会超过 20 MB，Gallery 没有写进去。删掉一些内容后再试一次。");
    // A tree's edit of a file past 10 MB (src/shared/text-tiers.mjs JSON_TREE_LIMIT: grown past it since the tree was shown).
    case "tree-large": return t("这个文件超过 10 MB，树只能看，改动没有写进去：请在文本里改。");
    case "missing": return t("这个文件已经不在了（被删掉或挪走），改动没有写进去。");
    case "format": return t("这个文件现在不能在 Gallery 里改，改动没有写进去。");
    case "units":
    case "check": return t("这一处改动没法照原样写回这个文件，Gallery 没有写进去。");
    default: return message ? t("改动没有写进文件：{0}", message) : t("改动没有写进文件。");
  }
}
