// What the text surface's legacy-mode languages (CodeMirror's `@codemirror/legacy-modes`: Go, Rust, Java, C and the rest of the code
// files' languages, ./lang-go.mjs…; docs/folders.md "Code files", "Its colours") share: a stream mode made calm.
//
// A legacy mode is a line-by-line tokenizer of the old CodeMirror 5 kind, not a syntax tree: it names what it reads with the
// words of that time ("keyword", "def", "variable-2", "builtin", "error"…), which the surface's `HIGHLIGHT` (./index.mjs) turns into
// the code block's token colours by their tags. Gallery changes no colour for them (the style is the page's, every language's
// alike: a theme follows), so a language is held to it here, in its own module:
//   - a token the mode calls an error is plain: a toy tokenizer takes a stray character, a string it cannot close, a name it has
//     never met for a mistake, and a file being typed is never right for long; Gallery checks no code, and a red that is no error
//     teaches the reader to ignore red;
//   - a token the style gives no colour but the language means one for is named by a word the style knows (`rename`: INI's
//     `header` is a keyword, a Ruby constant a type's name…), the mode's own word kept for every other;
//   - no indentation of the mode's (`indent`): they count in CodeMirror's unit of two spaces, so that Enter inside a Java file of four
//     spaces or a Go file of tabs would write two spaces, and Ctrl+Alt+\ would re-indent a selection by them: a highlighter that
//     changes what a file looks like when it is typed in is no highlighter. Enter keeps the line's own indentation, as it does on
//     every file shown plain (a .txt, a Makefile, a .go until this).
// The mode's own state and its comment tokens (Ctrl+/) are the mode's. Tests: tests/unit/code-languages.mjs.

/** The styles a legacy mode may call a token that is no more than a mistake it thinks it sees. */
const MISTAKES = new Set(["error", "invalid"]);

/**
 * Stream mode `mode` with each token's style made calm (above): `rename` an object of the mode's style words and the words that
 * replace them (a mode's style may be several words, "keyword strong": each renamed alone, or the whole style at once: a key of
 * several words, as Rust's "string special", which CodeMirror would read as two tags, the second a modifier with nothing to
 * modify), an error dropped. `languageData` more of the mode's own language data (Ctrl+/'s `commentTokens`: a mode that has none),
 * put over its own.
 */
export function calm(mode, { rename = {}, languageData = null } = {}) {
  // A style's calm form, made once for each (a file of a million tokens names a dozen styles).
  const made = new Map();
  const named = (style) => {
    if (Object.hasOwn(rename, style)) return rename[style];
    const words = style.split(" ").filter(Boolean).flatMap((word) => {
      if (MISTAKES.has(word)) return [];
      return Object.hasOwn(rename, word) ? (rename[word] === null ? [] : [rename[word]]) : [word];
    });
    return words.length ? words.join(" ") : null;
  };
  const { indent: _indent, ...rest } = mode;
  return {
    ...rest,
    token(stream, state) {
      const style = mode.token(stream, state);
      if (!style) return null;
      if (!made.has(style)) made.set(style, named(String(style)));
      return made.get(style);
    },
    languageData: languageData ? { ...mode.languageData, ...languageData } : mode.languageData,
  };
}
