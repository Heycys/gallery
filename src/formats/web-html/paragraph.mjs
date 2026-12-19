import { RUN_NODES_MOST, RUN_TAGS, RUN_TEXTS_MOST, runHidden, runSignature } from "../../shared/web-run.mjs";

// A paragraph of a plain web page whose words are written together (docs/folders.md "A paragraph's words in one write"): the run of words a text node stands in, through the inline elements
// the edit card draws (INLINE_TAGS: bold, italic, links, code, line breaks and the like), between what is no such run (a block
// element, a picture, a comment, any other element). Pure: it reads readPage's tree (./projection.mjs), never the disk.
//
// The run of a text node: up from it while its parent is an inline element (an HTML one of INLINE_TAGS) whose whole subtree is
// texts and inline elements alone ("pure"); the highest such node is the run's top, its parent the container (a <p>, an <li>, a
// <td>, a heading, a <div>, or an inline element that is not pure: an <a> with a picture in it). Then the top's siblings on
// either side as long as each is a text or a pure inline element: the run is those siblings, in order. The texts of a run are
// consecutive in the table's count (./projection.mjs COUNTED: nothing between them that the count skips), its first one's
// ordinal the paragraph's. A run of more than PARAGRAPH_TEXTS_MOST texts, or of more than PARAGRAPH_NODES_MOST texts and
// elements (a line of a thousand <br>s), is not given whole (`whole` false, `cut` "crowded"): its text is given alone, edited a
// text at a time as before.
//
// What the edit card is given of it (paragraphOf, plain data a worker can post): each text's ordinal and words (the file's, as
// the table reads them: references decoded, line ends as LF), whether it edits and why not (the table's reason), and the
// structure (structure below): the tag names alone, no attribute (the card draws nothing of the page's but its words and
// these). The signature (signatureOf) is what the card holds its own DOM to before it saves (an element Chrome took out of a
// contenteditable, a <strong> whose words were all deleted, changes it) and what put.mjs holds the paragraph in the file to.
// The tags, the bounds and what hides an element are ../../shared/web-run.mjs's, the frame's and the card's alike (W4b): an
// element hidden by its own attributes (`hidden`, a style of display: none) is no part of a run, its words never drawn in the
// card as if they showed (W4a's review). paragraphRun gives the planner the run's nodes besides: the elements a write drops
// (put.mjs's `drop`, hi-put) are found among them by their places in document order.

const HTML = "http://www.w3.org/1999/xhtml";

/** The inline elements a paragraph runs through (HTML ones): the edit card draws these alone, by DOM methods, with no attribute. */
export const INLINE_TAGS = RUN_TAGS;
/** The most texts of a paragraph written as one (W4: put.mjs's paragraph operation, and of one plan in all). */
export const PARAGRAPH_TEXTS_MOST = RUN_TEXTS_MOST;
/** The most texts and elements of a paragraph given whole (a run of a few texts and a great many <br>s is not one). */
export const PARAGRAPH_NODES_MOST = RUN_NODES_MOST;

const INLINE = new Set(INLINE_TAGS);
const isText = (node) => node?.nodeName === "#text";
// An element's attributes as the frame's DOM says them ([[name lowercased, value]…]: a prefixed one "xlink:href").
const attributesOf = (node) => (node.attrs ?? []).map((attr) => [(attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name).toLowerCase(), attr.value]);
const isInline = (node) => typeof node?.tagName === "string" && node.namespaceURI === HTML && INLINE.has(node.tagName) && !runHidden(attributesOf(node));

// The texts and elements of the subtree of `node` (a text or an inline element) added to `count` ({ texts, nodes }), or false
// when it holds anything else (a comment, another element: no part of a run), or "crowded" when the count goes past the bounds
// on the way (what is past them is not looked at).
function measure(node, count) {
  const stack = [node];
  while (stack.length) {
    const each = stack.pop();
    if (isText(each)) count.texts += 1;
    else if (isInline(each) && !each.content) {
      const children = each.childNodes ?? [];
      for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
    } else return false;
    count.nodes += 1;
    if (count.texts > PARAGRAPH_TEXTS_MOST || count.nodes > PARAGRAPH_NODES_MOST) return "crowded";
  }
  return true;
}

/**
 * The structure of nodes `nodes` (a run: texts and pure inline elements, in order), its texts pushed to `texts` in document
 * order: a list of items, each a text's index in `texts` (a number) or an element as [tag name, ...its items].
 */
function structureOf(nodes, texts) {
  return nodes.map((node) => {
    if (isText(node)) return texts.push(node) - 1;
    return [node.tagName, ...structureOf(node.childNodes ?? [], texts)];
  });
}

/**
 * The signature of a paragraph's structure (paragraphOf's `structure`): a text "#", an element "<tag>" its items "</tag>"
 * (a line break "<br></br>"). The tag names alone: two paragraphs of the same signature differ in their words and attributes.
 */
export const signatureOf = (structure) => runSignature(structure);

/**
 * The paragraph text `ordinal` of page `page` (readPage's) stands in (above), or null for an ordinal the table has not:
 * { ordinal (its first text's), whole (false: a run past the bounds, `cut` "crowded", and the text given alone), container
 * (the tag name of the element it stands in, an HTML one's, else null), texts: [{ ordinal, words, editable, reason? }] (in
 * order), structure (signatureOf's), signature, editable (every text of it edits), reason? (the first one's that does not) }.
 * Plain data (no node of the tree): what a worker posts as the edit target's answer.
 */
export function paragraphOf(page, ordinal) {
  return paragraphRun(page, ordinal)?.found ?? null;
}

/**
 * paragraphOf's answer for text `ordinal` of page `page` (`found`), with the nodes of the tree it is of (`nodes`: the run's,
 * the container's children from the first to the last, in order; for one not given whole, the text alone), or null: what
 * put.mjs's paragraph operation finds the elements it drops by (their places among the run's elements in document order, the
 * signature's <tag>s). Not plain data: for the planner alone, never posted.
 */
export function paragraphRun(page, ordinal) {
  const entry = Number.isInteger(ordinal) && ordinal >= 0 ? page?.texts?.[ordinal] : undefined;
  if (!entry) return null;
  const alone = (cut) => answer(page, entry, [entry.node], entry.node.parentNode, cut);
  // Up the inline elements around the text while each is pure (and the run within the bounds).
  let top = entry.node;
  let parent = top.parentNode;
  while (parent && isInline(parent) && !parent.content) {
    const pure = measure(parent, { texts: 0, nodes: 0 });
    if (pure === "crowded") return alone("crowded");
    if (!pure) break;
    top = parent;
    parent = parent.parentNode;
  }
  if (!parent) return alone(null);
  // Its siblings on either side, while each is a text or a pure inline element.
  const siblings = parent.childNodes ?? [];
  const at = siblings.indexOf(top);
  if (at < 0) return alone(null);
  const count = { texts: 0, nodes: 0 };
  if (measure(top, count) !== true) return alone("crowded");
  let from = at;
  let to = at;
  for (const step of [-1, 1]) {
    for (let index = at + step; index >= 0 && index < siblings.length; index += step) {
      const pure = measure(siblings[index], count);
      if (pure === "crowded") return alone("crowded");
      if (!pure) break;
      if (step < 0) from = index;
      else to = index;
    }
  }
  return answer(page, entry, siblings.slice(from, to + 1), parent, null);
}

// The answer of paragraphRun for text `entry` (the table's) in the run `nodes` of `container` (`cut` why it is the text alone, or
// null): the run's texts held to the table's count, one after another (else the text alone: a run the count reads otherwise is none).
function answer(page, entry, nodes, container, cut) {
  const texts = [];
  const structure = structureOf(nodes, texts);
  const first = entry.ordinal - texts.indexOf(entry.node);
  const rows = texts.map((node, index) => page.texts[first + index]);
  if (first < 0 || first > entry.ordinal || rows.some((row, index) => row?.node !== texts[index])) return answer(page, entry, [entry.node], entry.node.parentNode, "parser");
  const blocked = rows.find((row) => !row.editable);
  return { nodes, found: {
    ordinal: first,
    whole: cut === null,
    ...(cut ? { cut } : {}),
    container: typeof container?.tagName === "string" && container.namespaceURI === HTML ? container.tagName : null,
    texts: rows.map((row) => ({ ordinal: row.ordinal, words: row.value, editable: row.editable, ...(row.reason ? { reason: row.reason } : {}) })),
    structure,
    signature: signatureOf(structure),
    editable: !blocked,
    ...(blocked ? { reason: blocked.reason ?? "parser" } : {}),
  } };
}
