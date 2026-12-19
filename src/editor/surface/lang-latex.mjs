import { StreamLanguage } from "@codemirror/language";
import { stex, stexMath } from "@codemirror/legacy-modes/mode/stex";

// TeX's colors on the text surface (a .tex, .ltx, .sty, .cls, .dtx, .ins: the latex row of src/shared/format-rows.mjs; docs/render.md
// "The text surface"), CodeMirror's legacy stex mode with what a reader of a LaTeX source would take for a mistake of its own put
// right around it, so that a page of Chinese prose and formulas reads in calm colors:
//   - a command (\section, \frac, \\, \%, \'e) the tag's color, an environment's name, a label's, a citation's key the keyword's,
//     a comment (% to the end of the line, \% not) the comment's, braces and brackets the punctuation's;
//   - math ($…$, $$…$$, \(…\), \[…\], and the body of an equation, align, gather and the rest of amsmath's, which stex took for
//     text) its letters in the string's color, its numbers the number's; a character stex does not know in math (a Chinese word in
//     \text{}, a period, \|, \\) no error: stex marked each red;
//   - no red at all: a brace closed that stex saw no opening of (a .sty's \iffalse{\fi, a group opened by \bgroup) is the file's
//     business, which no compile here checks;
//   - a digit of the prose plain (stex gave "2024 年" the keyword's color), and a % right after it the comment it is ("50% of" is
//     50 and a comment in TeX: shown so, the reader sees what they wrote);
//   - the body of a verbatim, Verbatim, lstlisting or minted environment, \verb|…|, \lstinline|…|, and a \url's or \href's address
//     as they are: a % or a $ in them starts no comment and no math (a comment environment's body the comment's color).
// Ctrl+/ comments lines with % (stex's commentTokens). Its tokens are held by tests/unit/latex-files.mjs.

// The math environments whose body is math (stex reads math only between $, \( \) and \[ \]).
const MATH = new Set(["equation", "equation*", "align", "align*", "alignat", "alignat*", "flalign", "flalign*", "gather", "gather*", "multline", "multline*", "eqnarray", "eqnarray*", "displaymath", "math", "dmath", "dmath*", "dgroup", "dgroup*"]);
// The environments whose body is its characters as they are (the style of it: null, the text's own color).
const VERBATIM = new Map([
  ...["verbatim", "verbatim*", "Verbatim", "Verbatim*", "BVerbatim", "LVerbatim", "lstlisting", "minted", "filecontents", "filecontents*", "alltt"].map((name) => [name, null]),
  ["comment", "comment"],
]);
// The commands whose next {…} is an address (a %, a #, a ~ in it are its own).
const ADDRESSES = new Set(["\\url", "\\href", "\\path"]);
// The commands followed by a run of code between two of one character (\verb|x|, \verb*+x+, \lstinline!x!).
const INLINE = new Set(["\\verb", "\\lstinline"]);
// What stex calls a math letter, shown in the string's color (the language's colors are the theme's: no new one).
const MATH_LETTER = "string";
// stex's own state of the text (its `normal`, as a fresh state has it): a backslash and a character that is no letter is a command.
const NORMAL = stex.startState().f;
const escaped = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// stex's style of a token made calm (above): `math` whether it was read as math.
function calm(stream, style, tex) {
  if (style === "error") {
    // \| \\ \, in math: the command they are.
    if (stream.current() === "\\" && !stream.eol()) {
      stream.next();
      return "tag";
    }
    return null;
  }
  if (style === "variableName.special") return MATH_LETTER;
  if (style === "atom" && tex && /^\d/.test(stream.current())) {
    // A digit stex read with what follows it: a % ends the number (the comment it starts is the next token's).
    const cut = stream.current().indexOf("%");
    if (cut > 0) stream.backUp(stream.current().length - cut);
    // A number of the prose plain; one in a command's argument (\documentclass[12pt], \cite{2019a}) the argument's color.
    const plug = tex.cmdState.findLast((each) => each.name !== "DEFAULT");
    return plug?.styleIdentifier() ? style : null;
  }
  return style;
}

/** TeX's stream mode (CodeMirror's legacy stex around: above). Exported for its tests. */
export const latexMode = {
  name: "latex",
  startState: () => ({ tex: stex.startState(), math: null, verbatim: null, pending: null, literal: -1, literalStyle: null, address: false }),
  copyState: (state) => ({
    tex: stex.copyState(state.tex),
    math: state.math ? { end: state.math.end, state: stexMath.copyState(state.math.state) } : null,
    verbatim: state.verbatim,
    pending: state.pending,
    literal: state.literal,
    literalStyle: state.literalStyle,
    address: state.address,
  }),
  token(stream, state) {
    // What a line knew of its own places (a \begin's end, a \verb's run) is that line's.
    if (stream.sol()) {
      state.pending = null;
      state.literal = -1;
      state.address = false;
    }
    if (state.literal > stream.pos) {
      stream.pos = state.literal;
      state.literal = -1;
      return state.literalStyle;
    }
    // A verbatim environment's body: up to its \end, which TeX reads again.
    if (state.verbatim) {
      const at = stream.string.indexOf(state.verbatim.end, stream.pos);
      if (at !== stream.pos) {
        if (at < 0) stream.skipToEnd();
        else stream.pos = at;
        return state.verbatim.style;
      }
      state.verbatim = null;
    }
    // A math environment's body: math up to its \end.
    if (state.math) {
      if (stream.match(state.math.end, false)) state.math = null;
      else return calm(stream, stexMath.token(stream, state.math.state), null);
    }
    // A backslash and a character that is no letter (\' \" \^ \~ \. \- \  \]): a command, as \% and \\ are (stex's \[ and \( start math).
    if (state.tex.f === NORMAL && stream.match(/^\\[^a-zA-Z@\xc0-῿⁠-￿[(]/)) return "tag";
    const style = calm(stream, stex.token(stream, state.tex), state.tex);
    const text = stream.current();
    if (style === "tag") {
      if (text === "\\begin") {
        const named = /^\s*\{([A-Za-z@]+\*?)\}/.exec(stream.string.slice(stream.pos));
        const name = named?.[1];
        if (name && (MATH.has(name) || VERBATIM.has(name))) state.pending = { at: stream.pos + named[0].length, name };
      } else if (INLINE.has(text)) {
        const run = /^\*?([^\sa-zA-Z*[])/.exec(stream.string.slice(stream.pos));
        if (run) {
          const close = run[1] === "{" ? "}" : run[1];
          const end = stream.string.indexOf(close, stream.pos + run[0].length);
          state.literal = end < 0 ? stream.string.length : end + 1;
          state.literalStyle = null;
        }
      } else if (ADDRESSES.has(text)) state.address = true;
    } else if (state.address && text === "{" && style === "bracket") {
      // An address's braces: what is in them as it is (to its closing brace, which TeX reads again).
      state.address = false;
      const end = stream.string.indexOf("}", stream.pos);
      if (end !== stream.pos) {
        state.literal = end < 0 ? stream.string.length : end;
        state.literalStyle = MATH_LETTER;
      }
    } else if (state.address && style !== null) state.address = false; // something else after the command: no address
    // The \begin of an environment of math or verbatim read to its closing brace: its body is that environment's.
    if (state.pending && stream.pos >= state.pending.at) {
      const { name } = state.pending;
      state.pending = null;
      if (MATH.has(name)) state.math = { end: new RegExp(`^\\\\end\\s*\\{${escaped(name)}\\}`), state: stexMath.startState() };
      else state.verbatim = { end: `\\end{${name}}`, style: VERBATIM.get(name) };
    }
    return style;
  },
  blankLine(state) {
    stex.blankLine(state.tex);
    if (state.math) state.math.state = stexMath.startState();
  },
  languageData: { commentTokens: { line: "%" } },
};

export const language = () => StreamLanguage.define(latexMode);
