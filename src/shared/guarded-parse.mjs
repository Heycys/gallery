import { Parser, Tokenizer, defaultTreeAdapter } from "parse5";

// parse5 held to bounds of its work (MF-5a's projection, src/formats/web-html/projection.mjs; MF-5b's review, its seventh: the
// identity of an .html, src/core/documents/identity.mjs, read on the server's own thread; md-fix-html: a Markdown file's HTML
// block, src/formats/markdown/sanitize.mjs, by guardedFragment and bounds of its own): a page made to be slow to parse
// (a tag of tens of thousands of attributes, elements nested or remade by the hundred thousand, elements put before a table
// by the hundred thousand) is stopped as soon as it is seen to be one, never parsed for seconds or minutes; one within the
// bounds is parsed as parse5 parses it. Bounds no ordinary page comes near:
//   - ATTRIBUTES_MOST attributes on one tag, counted by the tokenizer itself as it reads each (parse5 looks for each name among
//     the ones before it, so that the work of a tag grows as the square of them: 20,000 on one tag are 1.5 s), whatever the
//     tag stands in (a <select>'s dropped <plaintext>, a script's words the tree builder never makes raw text: exactly the
//     tags the tokenizer reads, none it does not);
//   - DEPTH_MOST elements open at once (each start tag looks down the open elements for a <p> to close: 100,000 <div>s nested
//     are two minutes; Chrome stops nesting at 512);
//   - CLONES_MOST elements made again of formatting left open (<p><font>x, a font of each size: the elements of a 300 KB page
//     run to millions);
//   - the tree's own insertions (a node put before a table, a node taken out) looked for from the end of its parent's children,
//     where the parser works (the default adapter's indexOf from the start is a square of a parent's hundreds of thousands of
//     children: foster parenting), and a <body>'s or <html>'s attributes merged by a set of their names;
//   - a node's children given to another all at once (the adoption agency's furthest block, a fragment's root: GuardedParser's
//     _adoptNodes), never one at a time from the front.

/** The most attributes on one tag of a page that is parsed (an ordinary tag has a few, a framework's a few dozen). */
export const ATTRIBUTES_MOST = 500;
/** The deepest nesting parsed (Chrome's parser stops nesting at 512 elements and puts the rest beside). */
export const DEPTH_MOST = 500;
/**
 * The most elements the parser makes again of formatting left open (the adoption agency's and the reconstruction's: an
 * unclosed <font> remade in each paragraph after it) before a page is no longer parsed: an old page with a few fonts left
 * open over some thousands of paragraphs makes tens of thousands; past this the tree's size has nothing to do with the
 * page's (each <p><font size=…>x of 26 bytes makes some hundreds).
 */
export const CLONES_MOST = 200_000;

/**
 * How far into a page its head is read for what it says of itself (identity.mjs identityParts, web-html's titleOf): a page
 * whose head is not closed by then (no </head> nor <body written within it) says nothing of itself there, never parsed
 * further for it (MF-5b's recheck, its sixth: a head held open by a <template> over 497 open elements, each of 2 MB of
 * stray end tags looking down all of them, was 1.3 s of the server's thread for each reading, and 64 MB read for it).
 */
export const HEAD_READ_MOST = 1024 * 1024;
/** Where page text `text`'s head ends as written: its first </head> or <body, or its length for neither. */
export const headCut = (text) => /<\/head\s*>|<body[\s>]/i.exec(text)?.index ?? text.length;

const WHY = { deep: `nested deeper than ${DEPTH_MOST} elements`, costly: "parsing it is far more work than its size asks" };

/** Why parse5 stopped: `reason` deep or costly. */
export class Unparsed extends Error {
  constructor(reason) {
    super(WHY[reason] ?? reason);
    this.reason = reason;
  }
}

// The tokenizer that counts each attribute name of a tag as it reads it (duplicates too: parse5 looks each one up all the same).
class CountingTokenizer extends Tokenizer {
  _leaveAttrName() {
    const token = this.currentToken;
    if (token) {
      token.galleryNames = (token.galleryNames ?? 0) + 1;
      if (token.galleryNames > ATTRIBUTES_MOST) throw new Unparsed("costly");
    }
    super._leaveAttrName();
  }
}
// The parser with that tokenizer (parse5's own Parser otherwise: its static parse builds one of this class), and its children
// moved all at once. parse5 moves a node's children to another (_adoptNodes: the adoption agency's furthest block, a misnested
// <b><div>…</b>, its children given to the formatting element made again; getFragment's root, its children given to the
// fragment) one at a time, the first of them each time, detached by the adapter: the square of their number, uncounted by any
// bound above (a comment, a <br>, a short <p> each: 160,000 comments in a <div> under a <b> closed too soon, 1.1 MB, were 37 s
// of the server's thread, md-fix-html's review 2026-12-12). Here the donor's list is handed over whole: the recipient is always
// one just made and empty (parse5 8.0.1's two callers), so the order and the tree are parse5's own (tests/unit/markdown-sanitize.mjs).
class GuardedParser extends Parser {
  constructor(options, document, fragmentContext) {
    super(options, document, fragmentContext);
    this.tokenizer = new CountingTokenizer(this.options, this);
    this._setContextModes(fragmentContext ?? this.document, this.fragmentContextID); // what the constructor told the tokenizer it replaced
  }
  _adoptNodes(donor, recipient) {
    const children = donor.childNodes;
    donor.childNodes = [];
    for (const child of children) {
      child.parentNode = recipient;
      recipient.childNodes.push(child);
    }
  }
}
// parse5's own parser of the shape the two above replace parts of: a parser of another shape is an error said aloud, never a
// slower or other path (package.json pins 8.0.1; tests/unit/markdown-sanitize.mjs holds it).
const shaped = () => {
  if (typeof Parser.prototype._adoptNodes !== "function" || typeof Parser.prototype.getFragment !== "function" || typeof Parser.prototype._setContextModes !== "function" || typeof Tokenizer.prototype._leaveAttrName !== "function") {
    throw new Error("parse5's parser is no longer the one guarded-parse.mjs reads (parse5 8.0.1: _adoptNodes, getFragment, _setContextModes, the tokenizer's _leaveAttrName)");
  }
};

/**
 * The tree adapter a page is built with (above): the default one, its insertions linear, a <body>'s or <html>'s attributes
 * merged by a set of their names, and the work bounded (Unparsed: deep, costly). `onPush(element)`, `onPop(element)`: told
 * after each element is put on the stack of open elements (its start tag's place known) and before it is taken off (its end's
 * known); either may throw to stop the parse (guardedParse's `stop`). `created(document)`: told the document it builds.
 * `depth` (DEPTH_MOST unless smaller) and `elements` (none unless given): the most elements open at once and the most made
 * in all, clones and the parser's own among them (guardedFragment's, a Markdown file's HTML block: md-fix-html 2026-12-12).
 */
export function guardedAdapter({ onPush = null, onPop = null, created = null, depth = DEPTH_MOST, elements = Infinity } = {}) {
  let open = 0;
  let clones = 0;
  let count = 0;
  const made = new Set(); // the attribute lists of the tags already made into an element: one met again is a clone (a Set: a WeakSet doubles a parse's time)
  const names = new WeakMap(); // an element whose attributes were merged -> their names
  const insertBefore = (parent, node, reference) => {
    parent.childNodes.splice(parent.childNodes.lastIndexOf(reference), 0, node);
    node.parentNode = parent;
  };
  return {
    ...defaultTreeAdapter,
    createDocument() {
      const document = defaultTreeAdapter.createDocument();
      created?.(document);
      return document;
    },
    createElement(tagName, namespaceURI, attrs) {
      if (++count > elements) throw new Unparsed("costly");
      if (made.has(attrs)) {
        if (++clones > CLONES_MOST) throw new Unparsed("costly");
      } else made.add(attrs);
      return defaultTreeAdapter.createElement(tagName, namespaceURI, attrs);
    },
    onItemPush(element) {
      if (++open > Math.min(depth, DEPTH_MOST)) throw new Unparsed("deep");
      onPush?.(element);
    },
    onItemPop(element) {
      open -= 1;
      onPop?.(element);
    },
    insertBefore,
    insertTextBefore(parent, text, reference) {
      const index = parent.childNodes.lastIndexOf(reference);
      const before = parent.childNodes[index - 1];
      if (before && before.nodeName === "#text") before.value += text;
      else insertBefore(parent, defaultTreeAdapter.createTextNode(text), reference);
    },
    detachNode(node) {
      if (!node.parentNode) return;
      const siblings = node.parentNode.childNodes;
      siblings.splice(siblings.lastIndexOf(node), 1);
      node.parentNode = null;
    },
    adoptAttributes(recipient, attrs) {
      if (!names.has(recipient)) names.set(recipient, new Set(recipient.attrs.map((attr) => attr.name)));
      const known = names.get(recipient);
      for (const attr of attrs) {
        if (known.has(attr.name)) continue;
        known.add(attr.name);
        recipient.attrs.push(attr);
      }
      if (recipient.attrs.length > ATTRIBUTES_MOST) throw new Unparsed("costly");
    },
  };
}

/** Thrown by a `stop` hook (guardedParse's): the tree as built so far is what the caller wants. */
const STOP = Symbol("stop");

/**
 * Text `text` parsed by parse5 as a page within the bounds above (`options` parse5's: sourceCodeLocationInfo, onParseError):
 * { document }, or { reason } (deep, costly) when parsing it is past them. `stop`: { onPush(element, stop), onPop(element,
 * stop) }, each given a `stop()` that ends the parse there: { document, stopped: true } then, the tree as far as it was built
 * (what a caller reads of it is complete by then: a <head> popped, a <main> pushed).
 */
export function guardedParse(text, options = {}, stop = null) {
  shaped();
  let document = null;
  const halt = () => {
    throw STOP;
  };
  const treeAdapter = guardedAdapter({
    created: (made) => { document = made; },
    onPush: stop?.onPush ? (element) => stop.onPush(element, halt) : null,
    onPop: stop?.onPop ? (element) => stop.onPop(element, halt) : null,
  });
  try {
    return { document: GuardedParser.parse(String(text), { ...options, treeAdapter }) };
  } catch (error) {
    if (error === STOP) return { document, stopped: true };
    if (error instanceof Unparsed) return { reason: error.reason };
    throw error;
  }
}

/**
 * HTML `text` parsed by parse5 as what element `context` holds (parseFragment's reading, its tree the same node for node),
 * within the bounds above and the caller's `bounds` ({ depth, elements }: guardedAdapter's): { fragment } (a document
 * fragment of the nodes at its top), or { reason } (deep, costly) when the parse is past them, stopped where it was seen to
 * be (never the tree built first and measured after: each start tag looks down the open elements, so a nest is the square
 * of its depth before anything is built of it). `options`: parse5's (sourceCodeLocationInfo).
 *
 * Its fragment is getFragment()'s, the root's children handed over all at once (GuardedParser's _adoptNodes: parse5's own
 * moves them one at a time, the first each time, and 150,000 <span>s side by side, 2 MB, were 7 to 30 s, all of it there:
 * md-perf-server, Astra's 2.3, 2026-12-11). This reads parse5 8.0.1 where its own parseFragment does
 * (Parser.getFragmentParser, the parser's tokenizer written to, getFragment): package.json pins it, and a parser of another
 * shape is an error here, never a slower path (tests/unit/markdown-sanitize.mjs holds the two trees alike, and the time).
 */
export function guardedFragment(context, text, options = {}, bounds = {}) {
  shaped();
  const treeAdapter = guardedAdapter(bounds);
  const parser = GuardedParser.getFragmentParser(context, { ...options, treeAdapter });
  const root = treeAdapter.getFirstChild(parser.document);
  if (!(parser.tokenizer instanceof CountingTokenizer) || !root || treeAdapter.getTagName(root) !== "html" || treeAdapter.getChildNodes(root).length !== 0) {
    throw new Error("parse5's fragment parser is no longer the one guarded-parse.mjs reads (parse5 8.0.1: a root <html> under its document, its tokenizer ours)");
  }
  try {
    parser.tokenizer.write(String(text), true);
  } catch (error) {
    if (error instanceof Unparsed) return { reason: error.reason };
    throw error;
  }
  return { fragment: parser.getFragment() };
}
