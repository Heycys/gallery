import { StreamLanguage } from "@codemirror/language";

// A BibTeX style's colors on the text surface (a .bst: the latex row of src/shared/format-rows.mjs; docs/render.md "The text
// surface"), Gallery's own small mode: its commands (ENTRY, FUNCTION, MACRO, READ, EXECUTE, ITERATE, SORT…) the keyword's color, a
// built-in function (add.period$, write$) the function's, a function's name quoted ('skip$) the keyword's, a string the string's,
// an integer (#1) the number's, the operators the operator's, braces the punctuation's, % to the end of the line the comment's
// (Ctrl+/ comments lines with it). Held by tests/unit/latex-files.mjs.

const COMMANDS = new Set(["entry", "execute", "function", "integers", "iterate", "macro", "read", "reverse", "sort", "strings"]);

/** The BibTeX style language's stream mode (above). Exported for its tests. */
export const bstMode = {
  name: "bst",
  startState: () => ({}),
  token(stream) {
    if (stream.eatSpace()) return null;
    const ch = stream.peek();
    if (ch === "%") {
      stream.skipToEnd();
      return "comment";
    }
    if (ch === '"') {
      stream.next();
      if (stream.skipTo('"')) stream.next();
      else stream.skipToEnd();
      return "string";
    }
    if (ch === "{" || ch === "}") {
      stream.next();
      return "brace";
    }
    if (stream.match(/^#[+-]?\d+/)) return "number";
    if (stream.match(/^'[^\s{}%"]+/)) return "atom";
    if (stream.match(/^(?::=|[+\-*<>=])(?=[\s{}%]|$)/)) return "operator";
    if (stream.match(/^[^\s{}%"]+/)) {
      const word = stream.current();
      if (COMMANDS.has(word.toLowerCase())) return "keyword";
      return word.endsWith("$") ? "variableName.function" : null;
    }
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "%" } },
};

export const language = () => StreamLanguage.define(bstMode);
