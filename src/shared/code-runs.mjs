// Inline code with a mark on part of its words, as Markdown writes it (the page editor writes such a code as one <code>
// holding the marks: src/editor/page/marks.mjs keepingCode). A Markdown code span holds words alone, so the code goes
// in runs, a run the words of one set of marks (bold, italic, strikethrough: those Markdown writes; a link, for a writer
// that writes links: `links`), each run a code of its own inside its marks, as the reference editor's export writes code beside
// other formats (its inlineMd: the code span innermost, then **, *, ~~); then a mark beside
// the same mark is one, so that the words before the code and its bold run are one bold: **文档是 `{ rootId, blo`**`cks }`
// (the reference editor's own writes **文档是 ****`…`**, four asterisks no reader closes), and a link over words and half a code one
// link: [文档是 `{ rootId, blo`](url)`cks }` (a link left inside a code span would be its words: `[{ rootId, blo](url)cks }`).
// GitHub reads it so; the words all stay, the marks too. DOM only (the clipboard's writer in the page, the export's writer in
// jsdom: src/transfer/markdown.mjs), on a copy the writer walks.

const MARKS = { strong: "strong", b: "strong", em: "em", i: "em", s: "s", del: "s", strike: "s" };
const INNER_FIRST = ["strong", "em", "s"];

/**
 * Whether `node` is inline code (a <code>) holding a mark Markdown writes (bold, italic, strikethrough) around some of its
 * words, or a link `links` (a writer's: whether it writes an <a> as a link) says is one.
 */
export const marksInCode = (node, links = null) => node.localName === "code"
  && (Boolean(node.querySelector("strong, b, em, i, s, del, strike")) || Boolean(links && [...node.querySelectorAll("a")].some(links)));

// Whether two elements have the same attributes.
const sameAttributes = (one, other) => one.attributes.length === other.attributes.length
  && [...one.attributes].every(({ name, value }) => other.getAttribute(name) === value);
// Whether two runs' links are one: none, or the same address where it stood (two <a> of it side by side one run, never two
// code spans side by side, which read as one with backticks in it).
const sameLink = (one, other) => (!one && !other) || (Boolean(one && other) && one.inside === other.inside && sameAttributes(one.element, other.element));

// The words of `code` in runs of the marks they stand in inside it: [{ text, marks, link }], `link` the <a> (one `links`
// says is written as one) they stand in and whether a mark inside the code is around it ({ element, inside }), or null.
function codeRuns(code, links) {
  const runs = [];
  const walk = (node, marks, link) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        if (!child.data) continue;
        const last = runs.at(-1);
        if (last && last.marks.join() === marks.join() && sameLink(last.link, link)) last.text += child.data;
        else runs.push({ text: child.data, marks, link });
      } else if (child.nodeType === 1) {
        if (child.localName === "a" && !link && links?.(child)) {
          walk(child, marks, { element: child, inside: marks.length > 0 });
          continue;
        }
        const mark = MARKS[child.localName];
        walk(child, mark && !marks.includes(mark) ? INNER_FIRST.filter((each) => each === mark || marks.includes(each)) : marks, link);
      }
    }
  };
  walk(code, [], null);
  return runs;
}


/**
 * In `root` (a copy a Markdown writer walks: a fragment or an element), each inline code holding marks (marksInCode) put
 * as a code of each run of its words inside the marks they stand in, then marks side by side of the same kind and no
 * attributes joined, in all of `root`, and a link made here joined to one beside it of the same address. `links`: whether
 * the writer writes an <a> as a link (the export's: one to an address; the clipboard's writes a link's words alone, none):
 * a run each of those too, the link around it. Returns `root`.
 */
export function splitMarkedCode(root, { links = null } = {}) {
  const codes = [...root.querySelectorAll("code")].filter((code) => marksInCode(code, links));
  if (codes.length === 0) return root;
  const doc = root.ownerDocument;
  const made = new Set(); // the links put around a run
  for (const code of codes) {
    code.replaceWith(...codeRuns(code, links).map(({ text, marks, link }) => {
      let node = code.cloneNode(false);
      node.textContent = text;
      const wrap = (wrapper) => {
        wrapper.append(node);
        node = wrapper;
      };
      const linked = () => {
        const element = link.element.cloneNode(false);
        made.add(element);
        wrap(element);
      };
      // (The link where it stood in the code: inside its marks, or around them.)
      if (link?.inside) linked();
      for (const mark of INNER_FIRST) if (marks.includes(mark)) wrap(doc.createElement(mark));
      if (link && !link.inside) linked();
      return node;
    }));
  }
  const joins = (child, next) => {
    if (next?.nodeType !== 1) return false;
    if (child.localName === "a") return next.localName === "a" && (made.has(child) || made.has(next)) && sameAttributes(child, next);
    const kind = MARKS[child.localName];
    return Boolean(kind) && MARKS[next.localName] === kind && child.attributes.length === 0 && next.attributes.length === 0;
  };
  const join = (parent) => {
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.nodeType !== 1) continue;
      for (let next = child.nextSibling; joins(child, next); next = child.nextSibling) {
        child.append(...next.childNodes);
        if (made.has(next)) made.add(child);
        next.remove();
      }
      join(child);
    }
  };
  join(root);
  return root;
}

/** A code span of `text`: fenced by one backtick more than the longest run of them in it, spaced where it must be. */
export function codeSpan(text) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  // (CommonMark takes one space off each end of words that begin and end with one, and are not spaces alone.)
  const pad = /^`|`$/.test(text) || (/^ /.test(text) && / $/.test(text) && /[^ ]/.test(text));
  return `${fence}${pad ? ` ${text} ` : text}${fence}`;
}
