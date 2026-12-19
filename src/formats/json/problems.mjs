import { DEPTH_MOST, parseJson } from "../../shared/json-tree.mjs";

// A JSON syntax problem in words: what `gallery check` says of a
// .json that does not read (src/cli/plain-docs.mjs checkTextFiles), as ../yaml/problems.mjs says a YAML's. Read by the parser the
// JSON page reads it with (src/shared/json-tree.mjs parseJson: it stops at the first problem, so a file has one at a time), the
// place counted as the page counts it (src/editor/page/text-view/json-said.mjs lineColumn: a CRLF, a CR or an LF one line break,
// from 1) and said in the page's words (json-said.mjs brokenSaid, each a t() of the same Chinese: tests/unit/folder-commands.mjs
// checks they are the same), with what to do for the mistakes an Agent makes most (a comma after the last item, a comment, single
// quotes, a key or a word not quoted). Pure.

export const JSON_PROBLEM_WORDS = Object.freeze({
  end: "文件在值写完之前就结束了",
  unexpected: "这里不该是「{0}」",
  trailing: "值写完了，后面还有别的字",
  control: "字符串里有没转义的控制字符",
  escape: "反斜杠后面不是 JSON 认得的转义",
  number: "数字的写法 JSON 不认",
});
const GENERAL = "这里读不下去";

/** Where place `at` of `text` is: { line, column }, from 1 (a CRLF, a CR or an LF one line break; json-said.mjs lineColumn's count). */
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

// A character as a line says it: a control character by its escape, any other as it is.
const charSaid = (char) => (/^[\u0000-\u001f\u007f]$/.test(char) ? `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}` : char);
// The character before place `at` that is no white space ("" at the start).
const before = (text, at) => {
  for (let index = at - 1; index >= 0; index--) if (!/\s/.test(text[index])) return text[index];
  return "";
};

/**
 * The words of a problem parseJson found in `text` (its `error`: { reason, at, char }): the page's words, then what to do where
 * the mistake is a common one.
 */
export function jsonProblemWords(text, error) {
  const base = JSON_PROBLEM_WORDS[error?.reason]?.replace("{0}", charSaid(error.char ?? "")) ?? GENERAL;
  if (error?.reason === "end") return `${base}：有括号或引号没有闭合`;
  if (error?.reason === "trailing") return `${base}：一个 JSON 文件只放一个值（几个值放进一个数组，或者改用一行一个值的 .jsonl）`;
  if (error?.reason !== "unexpected") return base;
  const char = error.char ?? "";
  if ((char === "}" || char === "]") && before(text, error.at) === ",") return `${base}：最后一项后面不能有逗号`;
  if (char === "/") return `${base}：JSON 里不能写注释`;
  if (char === "'") return `${base}：字符串和键要用双引号`;
  if (/^[\p{L}_$]$/u.test(char)) return `${base}：字符串和键要加双引号（true、false、null 小写）`;
  return base;
}

/**
 * The syntax of JSON text `text` (no BOM) checked: null when it reads; { line, column, words } where it stops; { empty: true,
 * words } for a text of white space alone; { deep: true } for one nested past DEPTH_MOST that the engine's own JSON.parse reads
 * (no error; the page's tree cannot show it); one past it that JSON.parse refuses, where its message says (else line 1).
 */
export function jsonSyntax(text) {
  if (!text.trim()) return { line: 1, column: 1, empty: true, words: "文件是空的，还不是 JSON：至少写一个值（比如 {}）" };
  const read = parseJson(text);
  if (!read.error) return null;
  if (read.error.reason !== "deep") return { ...lineColumn(text, read.error.at), words: jsonProblemWords(text, read.error) };
  try {
    JSON.parse(text);
    return { deep: true, words: `嵌套超过 ${DEPTH_MOST} 层：没有语法错误，Gallery 的树显示不了它，只能在文本里看和改` };
  } catch (error) {
    const at = Number(/\bposition (\d+)/.exec(String(error?.message))?.[1] ?? 0);
    return { ...lineColumn(text, at), words: `${GENERAL}（${String(error?.message ?? "").slice(0, 200)}）` };
  }
}
