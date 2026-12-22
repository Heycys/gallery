// A code fence's info string (```python title="demo.py" showtitle=false wrap=false) as Gallery reads and writes it (0.5.2,
// notes 6.4): its first word is the language (GitHub's and Obsidian's one reading of it), unless that word is an attribute
// (holds "=": ``` title="notes.txt" has none); after it Gallery reads three attributes of its own, as Docusaurus, MkDocs and
// Expressive Code write a title: title="…" (also title='…' and title=word, the code block's title; title="" a title row of
// no words, which the kit shows as 代码块), showtitle=false (the title row hidden, its words kept) and wrap=false (its long
// lines scrolled, its author's). Every other word ({1,3}, showLineNumbers, a key of another tool's) is the file's own,
// kept byte for byte: a change writes only the characters it changes (editFenceInfo), a title's inside its quotes.
// The Markdown page's view (src/formats/markdown/render.mjs), its write-back (put.mjs, blocks.mjs), the copy and export
// (src/editor/page/clipboard/own/writers.mjs) and the paste of Markdown text (clipboard/import/markdown.mjs) share it.

const SPACE = /[ \t]/;
const KEY = /^([A-Za-z][\w-]*)=/;

/**
 * The words of an info string, each { start, end } (its source), and for an attribute key (lowercase), value (as written,
 * its quotes off), valueStart, valueEnd and quote ('"', "'" or "" bare).
 */
function wordsOf(info) {
  const words = [];
  let at = 0;
  while (at < info.length) {
    while (at < info.length && SPACE.test(info[at])) at++;
    if (at >= info.length) break;
    const start = at;
    const key = KEY.exec(info.slice(at));
    if (!key) {
      while (at < info.length && !SPACE.test(info[at])) at++;
      words.push({ start, end: at });
      continue;
    }
    let valueStart = at + key[0].length;
    let valueEnd;
    let quote = "";
    const mark = info[valueStart];
    const close = mark === '"' || mark === "'" ? info.indexOf(mark, valueStart + 1) : -1;
    if (close >= 0) {
      quote = mark;
      valueStart += 1;
      valueEnd = close;
      at = close + 1;
    } else {
      at = valueStart;
      while (at < info.length && !SPACE.test(info[at])) at++;
      valueEnd = at;
    }
    while (at < info.length && !SPACE.test(info[at])) at++; // what follows a closing quote up to a space (`title="x"}`): the word's
    words.push({ start, end: at, key: key[1].toLowerCase(), value: info.slice(valueStart, valueEnd), valueStart, valueEnd, quote });
  }
  return words;
}

/**
 * An info string read: { language, title, showTitle, wrap, rest, ranges }. `language` its first word, "" when it has none or
 * that word is an attribute; `title` the value of title= (null: no title of its own); `showTitle` false for showtitle=false;
 * `wrap` false for wrap=false; `rest` its other words, as written, a space between; `ranges` where each is in `info`:
 * language [start, end] or null, title { word: [start, end], value: [start, end], quote } or null, showTitle and wrap the
 * word's [start, end] or null. Each attribute's first word is the one read.
 */
export function readFenceInfo(info = "") {
  const text = String(info ?? "").replace(/[\r\n]+$/, "");
  const words = wordsOf(text);
  const first = words[0] && words[0].key === undefined && !text.slice(words[0].start, words[0].end).includes("=") ? words[0] : null;
  const attribute = (key) => words.find((word) => word.key === key) ?? null;
  const title = attribute("title");
  const shown = attribute("showtitle");
  const wraps = attribute("wrap");
  const ours = new Set([first, title, shown, wraps].filter(Boolean));
  return {
    language: first ? text.slice(first.start, first.end) : "",
    title: title ? title.value : null,
    showTitle: !(shown && shown.value.toLowerCase() === "false"),
    wrap: !(wraps && wraps.value.toLowerCase() === "false"),
    rest: words.filter((word) => !ours.has(word)).map((word) => text.slice(word.start, word.end)).join(" "),
    ranges: {
      language: first ? [first.start, first.end] : null,
      title: title ? { word: [title.start, title.end], value: [title.valueStart, title.valueEnd], quote: title.quote } : null,
      showTitle: shown ? [shown.start, shown.end] : null,
      wrap: wraps ? [wraps.start, wraps.end] : null,
    },
  };
}

/** Whether a title can stand in an info string (one line; never both kinds of quote: no escape reads back in every tool). */
export const titleFits = (title) => typeof title === "string" && !/[\r\n]/.test(title) && !(title.includes('"') && title.includes("'"));

/**
 * Why words cannot be a Markdown page's code block's title (typed or pasted into one): "backtick" (a fence of backticks
 * cannot hold one; the page lets none in), "quotes" (both kinds: no quoting reads back in every tool), or null.
 */
export const titleRefusal = (words) => (words.includes("`") ? "backtick" : words.includes('"') && words.includes("'") ? "quotes" : null);

/**
 * A title made one an info string can hold, as a copy or an export writes it: its lines one line, its double quotes single ones
 * where it holds both kinds (what a paste into a Markdown page brings too: src/shared/degrade.mjs).
 */
export function fitTitle(title) {
  const words = String(title).replace(/\s*[\r\n]+\s*/g, " ");
  return titleFits(words) ? words : words.replaceAll('"', "'");
}

/** A title's value as an info string writes it: in double quotes, in single ones when it holds a double; null when it holds both. */
function quoted(title) {
  if (!titleFits(title)) return null;
  return title.includes('"') ? `'${title}'` : `"${title}"`;
}

/**
 * Info string `info` with what `want` changes ({ language, title, showTitle, wrap }: a value left undefined keeps the file's;
 * language "" none; title null none; showTitle and wrap booleans), each change where it is: a language word replaced, put in
 * first or taken out (the attributes after it stay: ``` title="x" reads none); a title's value replaced inside its quotes
 * (its quotes changed only where the new words need it), the word put in last or taken out with the space before it;
 * showtitle=false and wrap=false put in last or taken out. Where it is to have no language, a word of no "=" that the changes
 * leave first ({1,3} after a language taken out) goes too, up to the first attribute: it would be read as the language. Every
 * other byte as it was; an info string of spaces alone is "".
 * Null where the change cannot be written (a title of two lines, or of both kinds of quote).
 */
export function editFenceInfo(info = "", want = {}) {
  const text = String(info ?? "").replace(/[\r\n]+$/, "");
  const read = readFenceInfo(text);
  const edits = []; // { start, end, text, order }: applied from the back, those at one place in order
  let first = ""; // a language put in where there was none: before the rest once it is written
  let appended = 0;
  const append = (words) => edits.push({ start: text.trimEnd().length, end: text.trimEnd().length, text: ` ${words}`, order: 10 + appended++ });
  // A word taken out with the spaces before it (or, first, after it).
  const takeOut = ([start, end]) => {
    let from = start;
    while (from > 0 && SPACE.test(text[from - 1])) from--;
    let to = end;
    if (from === 0) while (to < text.length && SPACE.test(text[to])) to++;
    edits.push({ start: from, end: to, text: "", order: 0 });
  };
  if (want.language !== undefined && want.language !== read.language) {
    if (read.ranges.language) {
      if (want.language) edits.push({ start: read.ranges.language[0], end: read.ranges.language[1], text: want.language, order: 0 });
      else edits.push({ start: read.ranges.language[0], end: read.ranges.language[1], text: "", order: 0 });
    } else if (want.language) first = want.language;
  }
  if (want.title !== undefined && want.title !== read.title) {
    const range = read.ranges.title;
    if (want.title === null) {
      if (range) takeOut(range.word);
    } else if (!titleFits(want.title)) return null;
    else if (range) {
      const bare = range.quote === "" && want.title !== "" && !/[\s"'=`]/.test(want.title);
      if (bare || (range.quote && !want.title.includes(range.quote))) edits.push({ start: range.value[0], end: range.value[1], text: want.title, order: 0 });
      else {
        const shift = range.quote ? 1 : 0;
        edits.push({ start: range.value[0] - shift, end: range.value[1] + shift, text: quoted(want.title), order: 0 });
      }
    } else append(`title=${quoted(want.title)}`);
  }
  if (want.showTitle !== undefined && want.showTitle !== read.showTitle) {
    if (want.showTitle) takeOut(read.ranges.showTitle);
    else if (read.ranges.showTitle) {
      // showtitle=true (or any other value) written as false.
      const word = text.slice(read.ranges.showTitle[0], read.ranges.showTitle[1]);
      const key = KEY.exec(word)[0];
      edits.push({ start: read.ranges.showTitle[0] + key.length, end: read.ranges.showTitle[1], text: "false", order: 0 });
    } else append("showtitle=false");
  }
  if (want.wrap !== undefined && want.wrap !== read.wrap) {
    if (want.wrap) takeOut(read.ranges.wrap);
    else if (read.ranges.wrap) {
      const word = text.slice(read.ranges.wrap[0], read.ranges.wrap[1]);
      const key = KEY.exec(word)[0];
      edits.push({ start: read.ranges.wrap[0] + key.length, end: read.ranges.wrap[1], text: "false", order: 0 });
    } else append("wrap=false");
  }
  // From the back; a removal that reaches into one applied after it (two words taken out, the first's spaces after it the
  // second's before it: title="" showtitle=false with no language) stops where that one starts, its spaces gone already.
  let out = text;
  let floor = Infinity;
  for (const edit of edits.sort((a, b) => b.start - a.start || b.order - a.order)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(Math.max(edit.start, Math.min(edit.end, floor)));
    floor = Math.min(floor, edit.start);
  }
  // To have no language: a word of no "=" left first ({1,3}, showLineNumbers after a language or a title taken out) would be read
  // as one (the write's check refused ```js {1,3} turned 自动识别, which before 0.5.2 lost its whole info string): out with each,
  // and the spaces after it, up to the first attribute.
  if (!first && !(want.language ?? read.language)) {
    for (let now = readFenceInfo(out); now.language; now = readFenceInfo(out)) {
      let to = now.ranges.language[1];
      while (to < out.length && SPACE.test(out[to])) to++;
      out = out.slice(0, now.ranges.language[0]) + out.slice(to);
    }
  }
  if (first) out = !out.trim() ? first : SPACE.test(out[0]) ? first + out : `${first} ${out}`;
  return out.trim() ? out : "";
}

/**
 * A new info string of `want` ({ language, title, showTitle, wrap }: as editFenceInfo takes them): `python title="demo.py"`,
 * ` title="notes.txt"` (no language: a space first, so that a reader sees the fence's first word is none). `lossy`: a title of
 * both kinds of quote written with its double quotes made single ones and its lines one (what a copy or an export writes; the
 * page never lets the reader type it: put.mjs), else null for it.
 */
export function fenceInfo({ language = "", title = null, showTitle = true, wrap = true } = {}, { lossy = false } = {}) {
  const words = lossy && typeof title === "string" ? fitTitle(title) : title;
  return editFenceInfo("", { language, title: words, showTitle: words === null ? true : showTitle, wrap });
}

/**
 * The part of info string `before` that changes to make `after`: { start, end, text } (the bytes from start to end replaced by
 * text), the common head and tail of the two kept; null when they are the same.
 */
export function infoChange(before, after) {
  if (before === after) return null;
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let tail = 0;
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return { start: head, end: before.length - tail, text: after.slice(head, after.length - tail) };
}

/**
 * The opening fence of a fenced code block whose source starts at `at` in Markdown `md` (the spaces before it skipped): { fence
 * (where its run starts), run (its backticks or tildes), infoStart, infoEnd (its info string's place, up to its line's end),
 * info }; null for a block of no fence (an indented one).
 */
export function openingFence(md, at) {
  let fence = at;
  while (md[fence] === " ") fence++;
  const mark = md[fence];
  if (mark !== "`" && mark !== "~") return null;
  let end = fence;
  while (md[end] === mark) end++;
  if (end - fence < 3) return null;
  let infoEnd = end;
  while (infoEnd < md.length && md[infoEnd] !== "\n" && md[infoEnd] !== "\r") infoEnd++;
  return { fence, run: md.slice(fence, end), infoStart: end, infoEnd, info: md.slice(end, infoEnd) };
}
