// A paragraph of a plain page, the run of words the 改字 card edits whole
// (docs/folders.md "A paragraph's words in one write", "Words changed where they stand"): what the file's reading
// (src/formats/web-html/paragraph.mjs paragraphOf: the write's own), the live preview's frame (src/server/web-notes-frame.mjs: a
// select's `run`, a paragraph's retext) and the edit in place (src/editor/page/web-inplace.mjs) agree on. Pure: no DOM, no Node.
//
// The run of a text: up from it while its parent is one of RUN_TAGS (an HTML element: bold, italic, a link, code, a line break
// and the like) not hidden by its own attributes (runHidden: `hidden`, a style of display: none; W4a's review: the card draws
// no attribute, so a hidden one's words would show there) whose whole subtree is texts and such elements alone ("pure"); the
// highest such node is the run's top. Then the top's siblings on either side as long as each is a text or a pure such element.
// Past RUN_TEXTS_MOST texts or RUN_NODES_MOST texts and elements, none (the text is edited alone). webRun reads it of any tree
// (the frame's DOM, the file's parse5 tree) and says what the frame tells the host of the page's paragraph (cleanRun): its
// signature (runSignature's: the tag names alone), a hash of each element's tag and attributes (`marks`, in document order: a
// script that put another bold of the same words in its place, or changed its attributes, shows otherwise than the file) and a
// hash of its words (`words`: a script that changed them shows them otherwise; the card says it holds the file's). runWritten
// says what a paragraph's structure is once a write that drops its emptied inline elements (put.mjs's `drop`) is shown.

/** The inline elements a paragraph runs through (HTML ones): the card draws these alone, by DOM methods, with no attribute. */
export const RUN_TAGS = Object.freeze(["strong", "b", "em", "i", "u", "s", "code", "a", "span", "sub", "sup", "mark", "br"]);
/** The most texts of a paragraph written as one (W4: put.mjs's paragraph operation, and of one plan in all). */
export const RUN_TEXTS_MOST = 64;
/** The most texts and elements of a paragraph given whole (a run of a few texts and a great many <br>s is not one). */
export const RUN_NODES_MOST = 256;
/** What webRun is handed (the frame carries it as JSON): the bounds above and RUN_TAGS as an object's keys. */
export const RUN_BOUNDS = Object.freeze({ texts: RUN_TEXTS_MOST, nodes: RUN_NODES_MOST, tags: Object.freeze(Object.fromEntries(RUN_TAGS.map((tag) => [tag, 1]))) });
/** The most characters of a run's signature (RUN_NODES_MOST elements of the longest tag, their start and end). */
export const RUN_SIGNATURE_MOST = RUN_NODES_MOST * 16;

/**
 * Whether an element of attributes `list` ([[name lowercased, value]…]) is hidden by them: `hidden` (any value), or a `style`
 * whose declarations say `display: none`. Self-contained (the frame carries it beside webRun).
 */
export function runHidden(list) {
  for (var i = 0; list && i < list.length; i++) {
    if (list[i][0] === "hidden") return true;
    if (list[i][0] === "style" && /(^|;)\s*display\s*:\s*none\s*(!\s*important\s*)?(;|$)/i.test(String(list[i][1]))) return true;
  }
  return false;
}

/**
 * The run (above) text `node` stands in, of a tree read by `read` ({ tag(node) (an element's local name lowercased, else null),
 * text(node) (a text's words, else null), html(node) (whether an element is an HTML one), attributes(element) ([[name
 * lowercased, value]…]), children(node) (an array-like), parent(node) }), `bounds` RUN_BOUNDS: { texts: [its text nodes, in
 * order], structure (paragraphOf's: each item a text's index or [tag, ...its items]), signature (runSignature's), marks (a 32-bit
 * FNV-1a of each element's tag and its attributes sorted by name, `style` too, in document order), words (one of its texts'
 * words) } or null (no text, no parent, past the bounds). Self-contained but for runHidden, which the frame carries beside it.
 */
export function webRun(node, read, bounds) {
  var hash = function (h, value) { for (var i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); } return h; };
  var inline = function (each) {
    var tag = read.tag(each);
    return tag !== null && read.html(each) && Object.prototype.hasOwnProperty.call(bounds.tags, tag) && !runHidden(read.attributes(each));
  };
  // The texts and elements of the subtree of `start` added to `count`: true, false (anything else in it), "crowded" (past the bounds).
  var measure = function (start, count) {
    var stack = [start];
    while (stack.length) {
      var each = stack.pop();
      if (read.text(each) !== null) count.texts++;
      else if (inline(each)) { var children = read.children(each) || []; for (var c = children.length - 1; c >= 0; c--) stack.push(children[c]); }
      else return false;
      count.nodes++;
      if (count.texts > bounds.texts || count.nodes > bounds.nodes) return "crowded";
    }
    return true;
  };
  if (!node || read.text(node) === null) return null;
  var top = node;
  var parent = read.parent(top);
  var pure;
  while (parent && inline(parent)) {
    pure = measure(parent, { texts: 0, nodes: 0 });
    if (pure === "crowded") return null;
    if (!pure) break;
    top = parent;
    parent = read.parent(parent);
  }
  if (!parent) return null;
  var siblings = read.children(parent) || [];
  var at = -1;
  for (var s = 0; s < siblings.length; s++) if (siblings[s] === top) { at = s; break; }
  if (at < 0) return null;
  var count = { texts: 0, nodes: 0 };
  if (measure(top, count) !== true) return null;
  var from = at, to = at, step, index;
  for (step = -1; step <= 1; step += 2) {
    for (index = at + step; index >= 0 && index < siblings.length; index += step) {
      pure = measure(siblings[index], count);
      if (pure === "crowded") return null;
      if (!pure) break;
      if (step < 0) from = index; else to = index;
    }
  }
  var texts = [], marks = [], signature = "", words = 0x811c9dc5;
  var build = function (list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (read.text(item) !== null) {
        out.push(texts.length);
        texts.push(item);
        signature += "#";
        words = hash(hash(words, "\u0001"), read.text(item));
        continue;
      }
      var tag = read.tag(item);
      var own = (read.attributes(item) || []).slice().sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
      var h = hash(0x811c9dc5, "t:" + tag);
      for (var a = 0; a < own.length; a++) h = hash(hash(h, "\u0002"), String(own[a][0]) + "=" + String(own[a][1]));
      marks.push(h >>> 0);
      signature += "<" + tag + ">";
      out.push([tag].concat(build(read.children(item) || [])));
      signature += "</" + tag + ">";
    }
    return out;
  };
  var run = [];
  for (index = from; index <= to; index++) run.push(siblings[index]);
  var structure = build(run);
  return { texts: texts, structure: structure, signature: signature, marks: marks, words: words >>> 0 };
}

/**
 * The signature of a run's structure (webRun's, paragraphOf's): a text "#", an element "<tag>" its items "</tag>" (a line break
 * "<br></br>"). Throws for what is no such structure.
 */
export function runSignature(structure) {
  let out = "";
  const stack = [...structure].reverse();
  while (stack.length) {
    const item = stack.pop();
    if (typeof item === "string") out += item; // an end tag, pushed below
    else if (typeof item === "number") out += "#";
    else if (Array.isArray(item) && typeof item[0] === "string") {
      out += `<${item[0]}>`;
      stack.push(`</${item[0]}>`);
      for (let index = item.length - 1; index >= 1; index--) stack.push(item[index]);
    } else throw new TypeError("not a paragraph's structure");
  }
  return out;
}

/**
 * A paragraph's structure (paragraphOf's, webRun's) as a write of words `after` (one string a text) dropping its elements `drop`
 * leaves it (put.mjs's paragraph operation, docs/folders.md "A paragraph's words in one write": `drop` the places of the elements
 * among its elements in document order, the order of the signature's <tag>s, ascending): the elements dropped and the texts
 * emptied taken out. { kept (the index of each text still there, in order: those whose words are not ""), structure (its texts
 * numbered again, 0, 1, …), signature (runSignature's: the page once its DOM is so, each text a node of its own: what a retext's
 * `written` is), joined (the signature of the file read again, texts side by side one) }, or null for a drop the structure has
 * not (a place past its elements, not ascending, an element dropped holding a text whose words are not "", one but a <br> that
 * holds no text at all (an anchor's target, an icon: no word of the reader's emptied there), or inside another one dropped: the
 * outer alone named).
 */
export function runWritten(structure, after, drop = []) {
  if (!Array.isArray(structure) || !Array.isArray(after) || !Array.isArray(drop)) return null;
  for (let index = 0; index < drop.length; index++) if (!Number.isSafeInteger(drop[index]) || drop[index] < 0 || (index > 0 && drop[index] <= drop[index - 1])) return null;
  const dropped = new Set(drop);
  const kept = [];
  let element = -1;
  let wrong = false;
  // Whether an element's items hold a text, at any depth.
  const holdsText = (item) => item.slice(1).some((each) => typeof each === "number" || (Array.isArray(each) && holdsText(each)));
  // The items of `items` written (`gone`: inside an element dropped, none of them kept, each text's words "").
  const walk = (items, gone) => {
    const out = [];
    for (const item of items) {
      if (typeof item === "number") {
        if (gone) wrong ||= after[item] !== "";
        else if (after[item] !== "") out.push(kept.push(item) - 1);
        continue;
      }
      element += 1;
      if (gone && dropped.has(element)) wrong = true; // the outer alone named
      // One dropped held words (a text in it; a paragraph's texts are never empty in the file): but a <br>, none (put.mjs's rule).
      if (!gone && dropped.has(element) && item[0] !== "br" && !holdsText(item)) wrong = true;
      const goes = gone || dropped.has(element);
      const inner = walk(item.slice(1), goes);
      if (!goes) out.push([item[0], ...inner]);
    }
    return out;
  };
  // Texts side by side made one (as a parser reads them), each list in turn.
  const join = (items) => items.reduce((out, item) => {
    if (typeof item !== "number") out.push([item[0], ...join(item.slice(1))]);
    else if (typeof out.at(-1) !== "number") out.push(item);
    return out;
  }, []);
  try {
    const written = walk(structure, false);
    if (wrong || drop.some((place) => place > element)) return null;
    return { kept, structure: written, signature: runSignature(written), joined: runSignature(join(written)) };
  } catch {
    return null; // no structure of a paragraph's (runSignature's)
  }
}

const SIGNATURE = /^(?:#|<\/?[a-z]{1,6}>)*$/;
// Whether each tag of signature `signature` (SIGNATURE's) is one of RUN_TAGS.
const runTagsOnly = (signature) => [...signature.matchAll(/<\/?([a-z]+)>/g)].every((match) => Object.hasOwn(RUN_BOUNDS.tags, match[1]));
const hashed = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 0xffffffff;
/**
 * The frame's word of the paragraph a selection starts in (a select's `run`: webRun's signature, marks and words), its fields of
 * the right kinds and in their bounds (a signature of RUN_TAGS alone): { signature, marks, words }, or null.
 */
export function cleanRun(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { signature, marks, words } = raw;
  if (typeof signature !== "string" || !signature || signature.length > RUN_SIGNATURE_MOST || !SIGNATURE.test(signature) || !runTagsOnly(signature)) return null;
  if (!Array.isArray(marks) || marks.length > RUN_NODES_MOST || !marks.every(hashed) || !hashed(words)) return null;
  return { signature, marks: [...marks], words };
}

/**
 * Whether a paragraph's structure (an edit target's, the server's: plain data a page cannot be trusted to have made well) is one
 * the card can draw: items each a text's index (0, 1, … in order, each once, `count` of them) or [tag of RUN_TAGS, ...items] (a
 * line break none), no two texts side by side (a DOM holds them as one, normalized: whose words would be whose), RUN_NODES_MOST
 * nodes at most, nested 64 deep at most; and its signature `signature`.
 */
export function runStructureOk(structure, count, signature) {
  if (!Array.isArray(structure) || !Number.isSafeInteger(count) || count < 1 || count > RUN_TEXTS_MOST) return false;
  let next = 0;
  let nodes = 0;
  const walk = (items, depth) => {
    if (!Array.isArray(items) || depth > 64) return false;
    for (const [index, item] of items.entries()) {
      if (++nodes > RUN_NODES_MOST) return false;
      if (typeof item === "number") {
        if (item !== next || typeof items[index + 1] === "number") return false;
        next++;
      } else if (Array.isArray(item) && typeof item[0] === "string" && Object.hasOwn(RUN_BOUNDS.tags, item[0])) {
        if (item[0] === "br" && item.length !== 1) return false;
        if (!walk(item.slice(1), depth + 1)) return false;
      } else return false;
    }
    return true;
  };
  if (!walk(structure, 0) || next !== count) return false;
  try {
    return runSignature(structure) === signature;
  } catch {
    return false;
  }
}
