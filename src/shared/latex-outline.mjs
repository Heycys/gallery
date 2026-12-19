// The outline of a LaTeX source (docs/folders.md "LaTeX"): what the text page's 大纲 lists of a .tex (src/editor/page/text-view/
// md-outline.mjs, which draws it; the page reads it of the text as the reader types, nothing asked of the server), its sectioning
// commands by its lines, and of a .bib its entries. Pure: no import, a line at a time, so that a page reads a text of 20 MB by its
// lines without one string of it.
//
// A heading is \part, \chapter, \section, \subsection or \subsubsection (starred or not, a short title in brackets or not) followed by
// its title in braces, which may run on over the next lines (its braces nested); its level its command's, the outline's levels
// counted from the highest one the file has (an article's \section is 1, a book's \chapter is). The title is its words: \label,
// \index and \footnote taken out, \textbf{x} and its kind their words, ~ and \\ a space, at most TITLE_MOST characters. What is not
// read is what TeX does not read as the document's: a comment (% to the end of the line, \% not), the body of a verbatim, lstlisting,
// minted or comment environment, \verb|…|, and what \iffalse … \fi leaves out; nor a definition of the command (\renewcommand\section
// {…} in a class: the command's name followed by braces that are no title). A .dtx's documentation is its lines' text after their
// first % (`dtx`). A .bib's outline is its entries' keys (@article{knuth84, …: knuth84), @string, @preamble and @comment none, read
// as BibTeX reads them (src/editor/surface/lang-bibtex.mjs, the colors, read so too): an @ outside every entry begins one wherever it
// stands (a line `% @article{k1,` is an entry, % being nothing to BibTeX), an entry ends at its close (braces nested), @comment is the
// word alone (what follows read as outside every entry: an entry Ctrl+/ turned off, @comment{article{k1, …}}, none).

/** The headings an outline lists at most (the rest left out: `truncated`). */
export const LATEX_OUTLINE_MOST = 2000;
/** The characters of a title at most (an ellipsis after them). */
export const LATEX_TITLE_MOST = 200;

const LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4 };
// A title may run on over this many lines at most (a brace left open while the reader types closes nothing after it); a blank line,
// an environment's \begin or \end and another sectioning command at a line's start end it too (TeX takes no paragraph in a title).
const TITLE_LINES = 8;
const VERBATIM = /^(?:verbatim\*?|Verbatim\*?|BVerbatim|LVerbatim|lstlisting|minted|comment|filecontents\*?)$/;
// What comes before a sectioning command that defines it rather than uses it (\renewcommand\section{…}, \def\section{…}, \renewcommand{\section}{…}).
const DEFINING = /\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand|[gex]?def|let)\*?\s*\{?\s*$/;
// The tokens a line is read by: a \begin of a verbatim environment, a conditional, a \fi, a sectioning command.
const TOKENS = /\\begin\s*\{([^{}]*)\}|\\(iffalse|if[a-zA-Z@]*|fi)(?![a-zA-Z@])|\\(part|chapter|section|subsection|subsubsection)(?![a-zA-Z@])/g;
// A \verb run (\verb|…|, \verb*+…+): blanked before the line is read, its % no comment and its \section none.
const VERB = /\\verb\*?([^\sa-zA-Z*])(.*?)\1/g;
// A title that is a definition's parameter (\newcommand{\mysection}[1]{\section{#1}}): no heading.
const PARAMETER = /^(?:#+\d\s*)+$/;

/** Line `line` without its comment (from a % that no backslash escapes: \% is a percent sign, \\% a line break and a comment). */
export function uncommented(line) {
  for (let at = line.indexOf("%"); at >= 0; at = line.indexOf("%", at + 1)) {
    let slashes = 0;
    while (at - slashes - 1 >= 0 && line[at - slashes - 1] === "\\") slashes++;
    if (slashes % 2 === 0) return line.slice(0, at);
  }
  return line;
}

// A title's words (above).
function wordsOf(raw) {
  let text = raw;
  for (let round = 0; round < 3; round++) {
    text = text
      .replace(/\\(?:label|index|footnote|footnotemark|nocite|hypertarget)\*?(?:\[[^\]]*\])?\{[^{}]*\}/g, "")
      .replace(/\\(?:textbf|textit|textsl|textsc|texttt|textrm|textsf|textup|textmd|textnormal|emph|underline|mbox|hbox|text|uppercase|lowercase|MakeUppercase|MakeLowercase)\s*\{([^{}]*)\}/g, "$1");
  }
  text = text
    .replace(/\\(?:protect|noindent|centering|newline|linebreak|nolinebreak|hfill|quad|qquad)(?![a-zA-Z@])\s*/g, " ")
    .replace(/\\\\\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/\\(LaTeXe|LaTeX|TeX|XeLaTeX|LuaLaTeX|BibTeX)(?![a-zA-Z@])\s*(?:\{\})?/g, (_, name) => (name === "LaTeXe" ? "LaTeX2e" : name))
    .replace(/(?<!\\)[{}]/g, "")
    .replace(/\\([&%$#_{}])/g, "$1")
    .replace(/~/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > LATEX_TITLE_MOST ? `${text.slice(0, LATEX_TITLE_MOST - 1)}…` : text;
}

// From `at` (just after a sectioning command's name) of `line`: past a star and a short title in brackets to its title's opening
// brace: the index after that brace, or -1 (none on this line: no title, a definition's or a reference's name).
function titleStart(line, at) {
  let index = at;
  const skipSpace = () => {
    while (index < line.length && /\s/.test(line[index])) index++;
  };
  skipSpace();
  if (line[index] === "*") index++;
  skipSpace();
  if (line[index] === "[") {
    let depth = 0;
    for (; index < line.length; index++) {
      const ch = line[index];
      if (ch === "\\") index++;
      else if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === "]" && depth <= 0) break;
    }
    if (index >= line.length) return -1;
    index++;
    skipSpace();
  }
  return line[index] === "{" ? index + 1 : -1;
}

/**
 * A scanner of a LaTeX source's lines (`dtx`: a .dtx's, its documentation read after each line's first %): push(line) each line in
 * turn (without its line break); outline() { headings: [{ line (from 1), level (from 1), text }], truncated }.
 */
export function createLatexOutlineScanner({ dtx = false, most = LATEX_OUTLINE_MOST } = {}) {
  const found = [];
  let truncated = false;
  let number = 0;
  let verbatim = null; // the \end that closes the verbatim environment the lines are in
  let hidden = 0; // how deep in \iffalse … \fi the lines are (0: not)
  let open = null; // a title running on: { line, level, text, depth, lines }

  // Title text `piece` of the open heading, to its closing brace: the index after it in `piece`, or -1 (it runs on).
  function feed(piece) {
    for (let index = 0; index < piece.length; index++) {
      const ch = piece[index];
      if (ch === "\\") {
        open.text += piece.slice(index, index + 2);
        index++;
        continue;
      }
      if (ch === "{") open.depth++;
      else if (ch === "}" && --open.depth === 0) {
        finish();
        return index + 1;
      }
      open.text += ch;
    }
    open.text += " ";
    open.lines++;
    if (open.lines >= TITLE_LINES) finish();
    return -1;
  }
  function finish() {
    const text = wordsOf(open.text);
    if (PARAMETER.test(text)) {
      // a definition's
    } else if (found.length < most) found.push({ line: open.line, raw: open.level, text });
    else truncated = true;
    open = null;
  }

  // Line `text` (comment and \verb runs taken off) from index `from`.
  function read(text, from) {
    TOKENS.lastIndex = from;
    for (let match = TOKENS.exec(text); match; match = TOKENS.exec(text)) {
      const [whole, begun, conditional, command] = match;
      const after = match.index + whole.length;
      if (hidden) {
        if (conditional === "fi") hidden--;
        else if (conditional && !/^\s*\{/.test(text.slice(after))) hidden++;
        continue;
      }
      if (begun !== undefined) {
        const name = begun.trim();
        if (!VERBATIM.test(name)) continue;
        const end = `\\end{${name}}`;
        const closed = text.indexOf(end, after);
        if (closed < 0) {
          verbatim = end;
          return;
        }
        TOKENS.lastIndex = closed + end.length;
        continue;
      }
      if (conditional === "iffalse") {
        hidden = 1;
        continue;
      }
      if (command === undefined) continue;
      if (DEFINING.test(text.slice(0, match.index))) continue;
      const start = titleStart(text, after);
      if (start < 0) continue;
      open = { line: number, level: command, text: "", depth: 1, lines: 0 };
      const end = feed(text.slice(start));
      if (end < 0) return;
      TOKENS.lastIndex = start + end;
    }
  }

  return {
    push(line) {
      number++;
      if (truncated) return;
      let text = dtx && line.startsWith("%") ? line.slice(1) : line;
      if (verbatim) {
        const closed = text.indexOf(verbatim);
        if (closed < 0) return;
        text = text.slice(closed + verbatim.length);
        verbatim = null;
      }
      text = uncommented(text.replace(VERB, (run) => " ".repeat(run.length)));
      if (open && /^\s*(?:$|\\(?:begin|end|part|chapter|section|subsection|subsubsection)(?![a-zA-Z@]))/.test(text)) finish();
      if (open) {
        const end = feed(text);
        if (end < 0) return;
        read(text, end);
        return;
      }
      read(text, 0);
    },
    outline() {
      if (open) finish();
      const top = Math.min(...found.map((each) => LEVELS[each.raw]));
      return { headings: found.map((each) => ({ line: each.line, level: LEVELS[each.raw] - top + 1, text: each.text })), truncated };
    },
  };
}

/** The outline of LaTeX source `text` (createLatexOutlineScanner's, its lines split at any line break). */
export function latexOutline(text, options = {}) {
  const scanner = createLatexOutlineScanner(options);
  for (const line of String(text ?? "").split(/\r\n|\n|\r/)) scanner.push(line);
  return scanner.outline();
}

/**
 * The outline of a .bib: its entries, each { line, level: 1, text: its key } (a @string, a @preamble, a @comment none), read as BibTeX
 * reads them (above): an entry's start where its @ stands outside every entry, its close where its braces close; an entry's start at
 * the start of a line begins anew whatever was left open before it (as the colors take it: a brace left open while the reader types).
 * push(line) a line at a time; outline() { headings, truncated }.
 */
export function createBibOutlineScanner({ most = LATEX_OUTLINE_MOST } = {}) {
  const found = [];
  let truncated = false;
  let number = 0;
  let inside = null; // the entry read: { close, depth }
  const head = /@[ \t]*([A-Za-z][\w:.+-]*)\s*([{(])/y;
  const key = /\s*([^,\s{}()"#%=]*)/y;
  return {
    push(line) {
      number++;
      if (truncated) return;
      if (inside && /^@[ \t]*[A-Za-z]+[ \t]*[{(]/.test(line)) inside = null;
      let at = 0;
      while (at < line.length) {
        if (inside) {
          for (; at < line.length; at++) {
            const ch = line[at];
            if (ch === "{") inside.depth++;
            else if (ch === "}" && inside.depth > 0) inside.depth--;
            else if (ch === inside.close && inside.depth === 0) {
              inside = null;
              at++;
              break;
            }
          }
          continue;
        }
        const sign = line.indexOf("@", at);
        if (sign < 0) break;
        head.lastIndex = sign;
        const entry = head.exec(line);
        if (!entry) {
          at = sign + 1;
          continue;
        }
        at = head.lastIndex;
        const type = entry[1].toLowerCase();
        if (type === "comment") continue; // the word alone: what follows is outside every entry
        inside = { close: entry[2] === "{" ? "}" : ")", depth: 0 };
        if (type === "string" || type === "preamble") continue;
        key.lastIndex = at;
        const named = key.exec(line);
        if (found.length >= most) {
          truncated = true;
          return;
        }
        found.push({ line: number, level: 1, text: named?.[1] || `@${entry[1]}` });
      }
    },
    outline: () => ({ headings: found.slice(), truncated }),
  };
}
