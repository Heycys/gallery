import { defaultTreeAdapter, parse, serialize } from "parse5";
import { applyTextPlan, strictText, textBaseline } from "../../../src/core/formats.mjs";
import { NO_ADDRESS, countedTexts, readPage, removalOf, textHash } from "../../../src/formats/web-html/projection.mjs";
import { rngOf } from "../../fixtures/formats/generate.mjs";
import { byteEdits, judgeWrite, toBuffer, unitEdits } from "../format-corpus-kit.mjs";

// The judge of a plain page's text written back (MF-5a; tests/unit/web-html-put.mjs and tests/probes/web-html-put-fuzz.mjs): one
// operation on a page, the plan src/formats/web-html/put.mjs made of it, told as one of the corpus kit's three outcomes (correct,
// refused, corrupt) by checks of its own, apart from the planner's (which parses the page again too, and must not be the only
// one to say it did right). The text node an ordinal names is the projection's (countedTexts, the bridge's rule: what a browser
// shows is held to it apart, by the projection's own HTML parsed again); everything else here is the judge's:
//   - the bytes: every byte outside that text node's source (parse5's location of it in the file, the <title>'s inner range
//     for the title) as it was, through the kit's judgeWrite;
//   - the references: every character reference (an & with a name or a number) of the text's source still there as written, in
//     order, and none added but the new words' own (&amp;, &lt;); but an escape of an &, a < or a > (&amp;, &lt;, &gt;, &#38;…)
//     where the old source and the new differ (between their longest common start and end) may go, taken with the words it
//     stood for (W3's review #1: 撤销 of new words with an & or a < writes over the &amp; Gallery wrote);
//   - the page: the file written parsed again and serialized (parse5's serializer, the doctype's identifiers and the document's
//     mode besides) is the old page with that text's words alone changed (the node gone for no words; a <title>'s text added
//     for one that had none), and the list of every text of it (a template's content too) the same but that one;
//   - the line endings: a file whose line endings were all of one kind still has only that kind (a new line of a CRLF page
//     is CRLF); the byte-order mark is one of the bytes outside.
// A paragraph's operation (W4a: { op: "paragraph", ordinal, before: [], after: [] }) is judged as its texts' words written
// together (judgeTexts below): the texts ordinal, ordinal + 1, … by the judge's own count, the same rules for each of them. One
// that drops its emptied inline elements (hi-put: `drop`) is judged by judgeDropped: the paragraph by the judge's own reading,
// each element dropped one that held words and whose bytes are its own tokens alone, gone byte for byte with its tags, the
// texts brought side by side read as one.

const HTML = "http://www.w3.org/1999/xhtml";
// An escape of an &, a < or a > (Gallery's own escaping of a text's words; > as some files write it).
const ESCAPE = /^&(?:amp|AMP|lt|LT|gt|GT|#0*(?:38|60|62)(?![0-9])|#[xX]0*(?:26|3[cC]|3[eE])(?![0-9A-Fa-f]))/;
const REFERENCE = /&#?[0-9A-Za-z]+;?/g;
// Whether a text's new source `put` keeps the references (an & with a name or a number) of its old one `old` as written, in
// order, and adds none but &amp; and &lt; (how Gallery escapes a word): null, or why not. Where the two are the same (their
// longest common start and end, widened past any reference across either edge) the references are those bytes; where they
// differ, every reference of the old but an escape of an &, a < or a > (the change may take it whole) is in the new, in order,
// and each of the new but &amp; and &lt; is one of the old's (taken in order, the first it can be).
function referencesKept(old, put) {
  let start = 0;
  while (start < old.length && start < put.length && old[start] === put[start]) start++;
  let end = 0;
  while (end < old.length - start && end < put.length - start && old[old.length - 1 - end] === put[put.length - 1 - end]) end++;
  const olds = [...old.matchAll(REFERENCE)];
  const puts = [...put.matchAll(REFERENCE)];
  for (let moved = true; moved; ) {
    moved = false;
    for (const [list, length] of [[olds, old.length], [puts, put.length]]) {
      for (const match of list) {
        const last = match.index + match[0].length;
        if (match.index < start && start < last) {
          start = match.index;
          moved = true;
        }
        if (match.index < length - end && length - end < last) {
          end = Math.max(0, length - last);
          moved = true;
        }
      }
    }
    end = Math.min(end, old.length - start, put.length - start);
  }
  const within = (list, length) => list.filter((match) => match.index >= start && match.index + match[0].length <= length - end).map((match) => match[0]);
  const had = within(olds, old.length).map((reference) => ({ reference, free: ESCAPE.test(reference) }));
  let kept = 0;
  for (const reference of within(puts, put.length)) {
    if (reference === "&amp;" || reference === "&lt;") continue;
    let next = kept;
    while (next < had.length && had[next].reference !== reference && had[next].free) next++;
    if (next >= had.length || had[next].reference !== reference) return `a character reference written that the file had not there: ${reference}`;
    kept = next + 1;
  }
  const lost = had.slice(kept).find((each) => !each.free);
  return lost ? `a character reference of the file not kept as written: ${lost.reference}` : null;
}
const stripMark = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const doctypeOf = (document) => {
  const node = document.childNodes.find((child) => child.nodeName === "#documentType");
  return node ? `${node.name}|${node.publicId}|${node.systemId}` : "";
};
const allTexts = (root) => {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node.nodeName === "#text") out.push(node.value);
    const children = [...(node.childNodes ?? [])];
    if (node.content) children.push(node.content);
    for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]);
  }
  return out;
};
const firstTitle = (document) => {
  const stack = [document];
  while (stack.length) {
    const node = stack.pop();
    if (node.tagName === "title" && node.namespaceURI === HTML) return node;
    for (let index = (node.childNodes ?? []).length - 1; index >= 0; index--) stack.push(node.childNodes[index]);
  }
  return null;
};
const kinds = (text) => {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const cr = (text.match(/\r/g) ?? []).length - crlf;
  return [["lf", lf], ["crlf", crlf], ["cr", cr]].filter(([, count]) => count).map(([kind]) => kind);
};

/** The target of operation `operation` in page text `text` (no mark: stripMark'd): { node, element, start, end } (places of the stripped text), or null. */
function targetOf(document, operation) {
  if (operation.op === "title") {
    const element = firstTitle(document);
    if (!element) return null;
    const node = element.childNodes[0] ?? null;
    const location = element.sourceCodeLocation;
    if (!location?.startTag || !location.endTag) return null;
    return { node, element, start: location.startTag.endOffset, end: location.endTag.startOffset };
  }
  const node = countedTexts(document)[operation.ordinal];
  if (!node?.sourceCodeLocation) return node ? { node, start: null, end: null } : null;
  return { node, start: node.sourceCodeLocation.startOffset, end: node.sourceCodeLocation.endOffset };
}

/**
 * The verdict (the kit's: { outcome, why }) of operation `operation` ({ op, ordinal?, before, after }) on page `before` (its
 * bytes) planned as `plan` (planTextEdit's answer). A refusal is refused (nothing is written by a refused plan); an accepted
 * plan is written (the core's applyTextPlan into the strict text, as the DocumentService writes it) and judged.
 */
export function judgePlan(before, operation, plan, { depth = 0 } = {}) {
  const was = toBuffer(before);
  if (plan?.refused) return judgeWrite({ before: was, after: was, edits: [], accepted: false });
  const corrupt = (why) => ({ outcome: "corrupt", why });
  if (!plan || plan.kind !== "units") return corrupt(`not a plan: ${JSON.stringify(plan)?.slice(0, 120)}`);
  let text;
  try {
    text = strictText(was);
  } catch {
    return corrupt("a plan of a file that is not UTF-8");
  }
  if (plan.edits.length === 0) return sameWords(operation) ? judgeWrite({ before: was, after: was, edits: [] }) : corrupt("no edits for words that changed");
  let written;
  try {
    written = Buffer.from(applyTextPlan(text, plan), "utf8");
    textBaseline(written); // strict again
  } catch (error) {
    return corrupt(`the plan does not apply: ${error.message}`);
  }
  return judgeWritten(was, operation, written, { depth });
}

/**
 * The verdict of operation `operation` on page `before` (its bytes) that a writer said it wrote, the file now `written` (its
 * bytes): judgePlan's rules (above) on what is on the disk, for a writer the test sees no plan of (the folder runtime's
 * route as the live preview writes, tests/unit/web-reasons.mjs). The same bytes for the same words are correct; the same bytes for other words corrupt.
 */
export function judgeWritten(before, operation, after, { depth = 0 } = {}) {
  if (operation.op === "attribute") return judgeAttribute(before, operation, after, depth);
  if (operation.op === "paragraph" && operation.drop?.length) return judgeDropped(before, operation, after);
  if (operation.op === "paragraph") return judgeTexts(before, operation.after.map((words, index) => ({ ordinal: operation.ordinal + index, before: operation.before[index], after: words })).filter((each) => each.before !== each.after), after);
  const was = toBuffer(before);
  const written = toBuffer(after);
  const corrupt = (why) => ({ outcome: "corrupt", why });
  let text;
  try {
    text = strictText(was);
    textBaseline(written);
  } catch {
    return corrupt("written, but a file that is not UTF-8 (before or after)");
  }
  if (Buffer.compare(was, written) === 0) return operation.before === operation.after ? judgeWrite({ before: was, after: was, edits: [] }) : corrupt("said written, nothing changed");
  const mark = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const oldDocument = parse(stripMark(text), { sourceCodeLocationInfo: true });
  const target = targetOf(oldDocument, operation);
  if (!target || target.start === null) return corrupt("accepted, but the judge finds no text with a source there");
  // The bytes: everything outside the node's source as it was.
  const baseline = textBaseline(was);
  const startByte = baseline.byteOf(target.start + mark);
  const endByte = baseline.byteOf(target.end + mark);
  const grown = written.length - was.length;
  const verdict = judgeWrite({ before: was, after: written, edits: [{ start: startByte, end: endByte, bytes: written.subarray(startByte, endByte + grown) }] });
  if (verdict.outcome !== "correct") return { outcome: "corrupt", why: `outside the text: ${verdict.why}` };
  // The references: every one the text's source had (an & with a name or a number) still there as written, in order (an escape
  // where the old and new differ may go), the only ones added those of the new words (&amp; and &lt;): referencesKept.
  const latin = (bytes) => Buffer.from(bytes).toString("latin1");
  const references = referencesKept(latin(was.subarray(startByte, endByte)), latin(written.subarray(startByte, endByte + grown)));
  if (references) return corrupt(references);
  // The page: the old one with those words alone.
  const newText = written.toString("utf8");
  if ((newText.charCodeAt(0) === 0xfeff ? 1 : 0) !== mark) return corrupt("the byte-order mark");
  const expected = parse(stripMark(text));
  const expectedTarget = operation.op === "title" ? { element: firstTitle(expected), node: firstTitle(expected).childNodes[0] ?? null } : { node: countedTexts(expected)[operation.ordinal] };
  if (operation.op === "title" && !expectedTarget.node) {
    if (operation.after !== "") expectedTarget.element.childNodes.push({ nodeName: "#text", value: operation.after, parentNode: expectedTarget.element });
  } else if (operation.after === "") {
    const siblings = expectedTarget.node.parentNode.childNodes;
    siblings.splice(siblings.indexOf(expectedTarget.node), 1);
  } else expectedTarget.node.value = operation.after;
  const actual = parse(stripMark(newText));
  if (expected.mode !== actual.mode) return corrupt(`the document's mode: ${expected.mode} -> ${actual.mode}`);
  if (doctypeOf(expected) !== doctypeOf(actual)) return corrupt("the doctype");
  const serialized = [serialize(expected), serialize(actual)];
  if (serialized[0] !== serialized[1]) {
    let at = 0;
    while (serialized[0][at] === serialized[1][at]) at++;
    return corrupt(`the page reads back otherwise at ${at}: ${JSON.stringify(serialized[0].slice(Math.max(0, at - 30), at + 30))} / ${JSON.stringify(serialized[1].slice(Math.max(0, at - 30), at + 30))}`);
  }
  const texts = [allTexts(expected), allTexts(actual)];
  if (texts[0].length !== texts[1].length || texts[0].some((value, index) => value !== texts[1][index])) return corrupt("the texts of the page are not the old ones with that one changed");
  // The line endings: one kind stays that kind.
  const was1 = kinds(text);
  const now = kinds(newText);
  if (was1.length === 1 && now.some((kind) => kind !== was1[0])) return corrupt(`its line endings were all ${was1[0]}, now ${now.join("+")}`);
  if (was1.length === 0 && now.some((kind) => kind !== "lf")) return corrupt(`a page with no line ending now has ${now.join("+")}`);
  return { outcome: "correct", why: "" };
}

// Whether operation `operation`'s words are the same before and after (a paragraph's: every one of them).
const sameWords = (operation) => (Array.isArray(operation.after) ? operation.after.every((words, index) => words === operation.before[index]) : operation.before === operation.after);
const MARKUP = /<[A-Za-z/!?]/;

/**
 * The verdict of the texts `changes` ([{ ordinal, after }]: by the judge's count, countedTexts, each once) of page `before` (its
 * bytes) written together, the file now `after` (its bytes): judgeWritten's rules for each (W4a). The bytes: the file now is the
 * old one with each text's source replaced by words of its own and nothing else (every byte between them, before the first and
 * after the last as it was), told apart by the rule that a text's source ends where markup starts (a "<" and a letter, "/", "!"
 * or "?") and that no written words hold markup (a < escaped); each one's references kept as written in order, none added but
 * &amp; and &lt;; the page parsed again the old one with those words alone (a text emptied gone); the line endings of one kind.
 */
export function judgeTexts(before, changes, after) {
  const was = toBuffer(before);
  const written = toBuffer(after);
  const corrupt = (why) => ({ outcome: "corrupt", why });
  let text;
  try {
    text = strictText(was);
    textBaseline(written);
  } catch {
    return corrupt("written, but a file that is not UTF-8 (before or after)");
  }
  const newText = written.toString("utf8");
  if (Buffer.compare(was, written) === 0) return changes.length ? corrupt("said written, nothing changed") : judgeWrite({ before: was, after: was, edits: [] });
  const mark = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if ((newText.charCodeAt(0) === 0xfeff ? 1 : 0) !== mark) return corrupt("the byte-order mark");
  const counted = countedTexts(parse(stripMark(text), { sourceCodeLocationInfo: true }));
  const targets = [];
  for (const change of [...changes].sort((a, b) => a.ordinal - b.ordinal)) {
    const node = counted[change.ordinal];
    if (!node?.sourceCodeLocation) return corrupt(`accepted, but the judge finds no text ${change.ordinal} with a source`);
    targets.push({ ...change, start: node.sourceCodeLocation.startOffset + mark, end: node.sourceCodeLocation.endOffset + mark });
  }
  // The bytes, a text at a time: what is between them as it was, each one's words free of markup and of new references.
  let at = 0; // in the new text
  let from = 0; // in the old one
  for (const [index, target] of targets.entries()) {
    const kept = text.slice(from, target.start);
    if (!newText.startsWith(kept, at)) return corrupt(`outside the texts: the bytes before text ${target.ordinal} are not as they were`);
    at += kept.length;
    const next = index + 1 < targets.length ? text.slice(target.end, targets[index + 1].start) : text.slice(target.end);
    let end;
    if (index + 1 < targets.length) {
      if (!MARKUP.test(next.slice(0, 2))) return corrupt(`the judge's rule: text ${target.ordinal} not followed by markup`);
      const found = MARKUP.exec(newText.slice(at));
      end = found ? at + found.index : -1;
    } else end = newText.endsWith(next) ? newText.length - next.length : -1;
    if (end < at) return corrupt(`outside the texts: the bytes after text ${target.ordinal} are not as they were`);
    const put = newText.slice(at, end);
    if (MARKUP.test(put)) return corrupt(`text ${target.ordinal} written with markup: ${JSON.stringify(put.slice(0, 60))}`);
    const references = referencesKept(text.slice(target.start, target.end), put);
    if (references) return corrupt(references);
    at = end;
    from = target.end;
  }
  // The page: the old one with those words alone.
  const expected = parse(stripMark(text));
  const nodes = countedTexts(expected);
  const gone = [];
  for (const { ordinal, after: words } of targets) {
    if (words === "") gone.push(nodes[ordinal]);
    else nodes[ordinal].value = words;
  }
  for (const node of gone) node.parentNode.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
  const actual = parse(stripMark(newText));
  if (expected.mode !== actual.mode) return corrupt(`the document's mode: ${expected.mode} -> ${actual.mode}`);
  if (doctypeOf(expected) !== doctypeOf(actual)) return corrupt("the doctype");
  const serialized = [serialize(expected), serialize(actual)];
  if (serialized[0] !== serialized[1]) {
    let place = 0;
    while (serialized[0][place] === serialized[1][place]) place++;
    return corrupt(`the page reads back otherwise at ${place}: ${JSON.stringify(serialized[0].slice(Math.max(0, place - 30), place + 30))} / ${JSON.stringify(serialized[1].slice(Math.max(0, place - 30), place + 30))}`);
  }
  const texts = [allTexts(expected), allTexts(actual)];
  if (texts[0].length !== texts[1].length || texts[0].some((value, index) => value !== texts[1][index])) return corrupt("the texts of the page are not the old ones with those changed");
  const was1 = kinds(text);
  const now = kinds(newText);
  if (was1.length === 1 && now.some((kind) => kind !== was1[0])) return corrupt(`its line endings were all ${was1[0]}, now ${now.join("+")}`);
  if (was1.length === 0 && now.some((kind) => kind !== "lf")) return corrupt(`a page with no line ending now has ${now.join("+")}`);
  return { outcome: "correct", why: "" };
}

// ---------- a paragraph's emptied inline elements dropped (hi-put) ----------
// The judge's own reading of a paragraph (docs/folders.md "A paragraph's words in one write"): up from its first text while the
// parent is an inline element of the list, not hidden by its attributes, whose whole subtree is texts and such elements; then
// the top's siblings on either side while each is one.
const RUN_TAGS = new Set(["strong", "b", "em", "i", "u", "s", "code", "a", "span", "sub", "sup", "mark", "br"]);
const hiddenOwn = (node) => (node.attrs ?? []).some((attr) => !attr.namespace && (attr.name === "hidden" || (attr.name === "style" && /(^|;)\s*display\s*:\s*none\s*(!\s*important\s*)?(;|$)/i.test(attr.value))));
const runElement = (node) => typeof node?.tagName === "string" && node.namespaceURI === HTML && RUN_TAGS.has(node.tagName) && !node.content && !hiddenOwn(node);
const pureNode = (node) => node.nodeName === "#text" || (runElement(node) && (node.childNodes ?? []).every(pureNode));
function judgedRun(document, ordinal) {
  let top = countedTexts(document)[ordinal];
  if (!top) return null;
  while (top.parentNode && runElement(top.parentNode) && pureNode(top.parentNode)) top = top.parentNode;
  const siblings = top.parentNode?.childNodes ?? [top];
  let from = siblings.indexOf(top);
  let to = from;
  while (from > 0 && pureNode(siblings[from - 1])) from--;
  while (to < siblings.length - 1 && pureNode(siblings[to + 1])) to++;
  return siblings.slice(from, to + 1);
}
// The texts and the elements of run `nodes`, in document order, and its signature.
function judgedParts(nodes) {
  const texts = [];
  const elements = [];
  let signature = "";
  const walk = (list) => {
    for (const node of list) {
      if (node.nodeName === "#text") {
        texts.push(node);
        signature += "#";
        continue;
      }
      const element = { node, texts: [] };
      elements.push(element);
      signature += `<${node.tagName}>`;
      const first = texts.length;
      walk(node.childNodes ?? []);
      element.texts = texts.slice(first);
      signature += `</${node.tagName}>`;
    }
  };
  walk(nodes);
  return { texts, elements, signature };
}

// What of the bytes [from, to) of `source` (an element's dropped, `node` that element of `document`, both parse5's with their
// places) is no token of the element's own, said in words, or "": a tag of an element not in it there (hi-put's review: a stray
// </form> in a <b>, which parse5 takes for the form's end tag); a byte that no tag, text or comment of it covers (a token the
// parser dropped, or took elsewhere); a text of it whose bytes hold a token's start (two texts the parser joined across one).
function foreignBytes(document, node, from, to, source) {
  const own = new Set();
  const covered = [];
  const stack = [node];
  while (stack.length) {
    const each = stack.pop();
    own.add(each);
    const place = each.sourceCodeLocation;
    if (each.nodeName === "#text" || each.nodeName === "#comment") {
      if (!place) return `a ${each.nodeName} of it with no place`;
      if (each.nodeName === "#text" && /<[A-Za-z/!?]/.test(source.slice(place.startOffset, place.endOffset))) return `a token inside its text ${JSON.stringify(source.slice(place.startOffset, place.endOffset).slice(0, 40))}`;
      covered.push([place.startOffset, place.endOffset]);
    } else {
      for (const tag of [place?.startTag, place?.endTag]) if (tag) covered.push([tag.startOffset, tag.endOffset]);
    }
    for (const child of each.childNodes ?? []) stack.push(child);
  }
  const all = [document];
  while (all.length) {
    const each = all.pop();
    if (!own.has(each)) {
      const place = each.sourceCodeLocation;
      for (const [name, tag] of [["start", place?.startTag], ["end", place?.endTag]]) {
        if (tag && tag.startOffset < to && tag.endOffset > from) return `the ${name} tag of a <${each.tagName}> not in it: ${JSON.stringify(source.slice(tag.startOffset, tag.endOffset))}`;
      }
    }
    for (const child of each.childNodes ?? []) all.push(child);
    if (each.content) all.push(each.content);
  }
  covered.sort((a, b) => a[0] - b[0]);
  let at = from;
  for (const [start, end] of covered) {
    if (end <= at) continue;
    if (start > at) return `bytes no token of it covers: ${JSON.stringify(source.slice(at, start).slice(0, 40))}`;
    at = end;
  }
  return at < to ? `bytes no token of it covers: ${JSON.stringify(source.slice(at, to).slice(0, 40))}` : "";
}

/**
 * The verdict of paragraph operation `operation` with `drop` (hi-put: the places of its emptied inline elements among its
 * elements, dropped) on page `before` (its bytes), the file now `after` (its bytes): the paragraph found by the judge's own
 * reading (its signature the operation's); every byte before the paragraph's first node and after its last as it was; in it,
 * each element dropped one that held words (a <br> none) and whose bytes are its own tokens alone (foreignBytes: no other
 * element's tag, no byte none of its tags, texts and comments cover), gone from its start tag's first byte to its end tag's
 * last (a <br> its tag), each text changed (not in one
 * dropped) written with words of no markup that keep its references as written (texts brought side by side by a drop judged as
 * one), everything else as it was; the page parsed again the old one with those elements out, those words changed (a text
 * emptied gone) and texts side by side one; the line endings of one kind.
 */
export function judgeDropped(before, operation, after) {
  const was = toBuffer(before);
  const written = toBuffer(after);
  const corrupt = (why) => ({ outcome: "corrupt", why });
  let text;
  try {
    text = strictText(was);
    textBaseline(written);
  } catch {
    return corrupt("written, but a file that is not UTF-8 (before or after)");
  }
  const newText = written.toString("utf8");
  if (Buffer.compare(was, written) === 0) return corrupt("said written, nothing changed (an element dropped)");
  const mark = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  if ((newText.charCodeAt(0) === 0xfeff ? 1 : 0) !== mark) return corrupt("the byte-order mark");
  const located = parse(stripMark(text), { sourceCodeLocationInfo: true });
  const nodes = judgedRun(located, operation.ordinal);
  if (!nodes) return corrupt(`accepted, but the judge finds no text ${operation.ordinal}`);
  const { texts, elements, signature } = judgedParts(nodes);
  if (signature !== operation.signature || texts.length !== operation.before.length) return corrupt(`accepted, but the judge's paragraph is ${signature}, not ${operation.signature}`);
  // The places: each element dropped (its own tags), each text changed outside them.
  const regions = [];
  const inside = new Set();
  for (const place of operation.drop) {
    const element = elements[place];
    const location = element?.node.sourceCodeLocation;
    const last = element?.node.tagName === "br" ? location?.startTag : location?.endTag;
    if (!location?.startTag || !last) return corrupt(`accepted a drop of element ${place}, which the judge finds no tags of`);
    if (element.texts.some((node) => operation.after[texts.indexOf(node)] !== "")) return corrupt(`accepted a drop of element ${place}, which keeps words`);
    if (element.node.tagName !== "br" && !element.texts.length) return corrupt(`accepted a drop of element ${place}, a <${element.node.tagName}> that held no words`);
    const foreign = foreignBytes(located, element.node, location.startTag.startOffset, last.endOffset, stripMark(text));
    if (foreign) return corrupt(`accepted a drop of element ${place}, whose bytes hold ${foreign}`);
    for (const node of element.texts) inside.add(node);
    regions.push({ kind: "drop", start: location.startTag.startOffset + mark, end: last.endOffset + mark });
  }
  for (const [index, node] of texts.entries()) {
    if (inside.has(node) || operation.after[index] === operation.before[index]) continue;
    if (!node.sourceCodeLocation) return corrupt(`accepted, but text ${index} of the paragraph has no source`);
    regions.push({ kind: "text", start: node.sourceCodeLocation.startOffset + mark, end: node.sourceCodeLocation.endOffset + mark });
  }
  regions.sort((a, b) => a.start - b.start);
  if (regions.some((region, index) => index > 0 && regions[index - 1].end > region.start)) return corrupt("the judge's places overlap");
  // The bytes before the paragraph and after it.
  if (!nodes[0].sourceCodeLocation || !nodes.at(-1).sourceCodeLocation) return corrupt("accepted, but the judge finds no place of the paragraph's ends");
  const from = nodes[0].sourceCodeLocation.startOffset + mark;
  const to = nodes.at(-1).sourceCodeLocation.endOffset + mark;
  const tail = text.length - to;
  if (!newText.startsWith(text.slice(0, from)) || !newText.endsWith(text.slice(to)) || newText.length - tail < from) return corrupt("outside the paragraph: its bytes before it or after it are not as they were");
  const region = newText.slice(from, newText.length - tail);
  // In it: what is kept, what is written (texts side by side, or with kept words of no markup between them, judged as one).
  let tokens = [];
  let at = from;
  for (const each of regions) {
    tokens.push({ kind: "keep", old: text.slice(at, each.start) });
    if (each.kind === "text") tokens.push({ kind: "text", old: text.slice(each.start, each.end) });
    at = each.end;
  }
  tokens.push({ kind: "keep", old: text.slice(at, to) });
  for (let changed = true; changed; ) {
    changed = false;
    const kept = tokens.filter((token) => token.kind === "text" || token.old !== "");
    if (kept.length !== tokens.length) changed = true;
    const merged = [];
    for (const token of kept) {
      const last = merged.at(-1);
      if (last && last.kind === token.kind) {
        last.old += token.old;
        changed = true;
      } else merged.push({ ...token });
    }
    tokens = merged;
    for (let index = 1; index + 1 < tokens.length; index++) {
      if (tokens[index].kind === "keep" && !MARKUP.test(tokens[index].old) && tokens[index - 1].kind === "text" && tokens[index + 1].kind === "text") {
        tokens.splice(index - 1, 3, { kind: "text", old: tokens[index - 1].old + tokens[index].old + tokens[index + 1].old });
        changed = true;
        break;
      }
    }
  }
  let place = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.kind === "keep") {
      if (!region.startsWith(token.old, place)) return corrupt(`in the paragraph: ${JSON.stringify(token.old.slice(0, 40))} not kept as it was`);
      place += token.old.length;
      continue;
    }
    const next = tokens[index + 1];
    let end;
    if (!next) end = region.length;
    else if (index + 2 === tokens.length) end = region.length - next.old.length;
    else {
      const markup = MARKUP.exec(next.old);
      const found = markup ? MARKUP.exec(region.slice(place)) : null;
      end = found ? place + found.index - markup.index : -1;
    }
    if (end < place) return corrupt("in the paragraph: the words written do not end where the bytes kept start");
    const put = region.slice(place, end);
    if (MARKUP.test(put)) return corrupt(`words written with markup: ${JSON.stringify(put.slice(0, 60))}`);
    const references = referencesKept(token.old, put);
    if (references) return corrupt(references);
    place = end;
  }
  if (place !== region.length) return corrupt("in the paragraph: more written than the words and the bytes kept");
  // The page: the old one with those elements out, those words changed, texts side by side one.
  const expected = parse(stripMark(text));
  const again = judgedParts(judgedRun(expected, operation.ordinal));
  const parents = new Set();
  for (const [index, node] of again.texts.entries()) {
    if (operation.after[index] === "") node.parentNode.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
    else node.value = operation.after[index];
  }
  for (const place of operation.drop) {
    const { node } = again.elements[place];
    parents.add(node.parentNode);
    node.parentNode.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
  }
  for (const parent of parents) {
    const list = [];
    for (const child of parent.childNodes) {
      if (child.nodeName === "#text" && list.at(-1)?.nodeName === "#text") list.at(-1).value += child.value;
      else list.push(child);
    }
    parent.childNodes = list;
  }
  const actual = parse(stripMark(newText));
  if (expected.mode !== actual.mode) return corrupt(`the document's mode: ${expected.mode} -> ${actual.mode}`);
  if (doctypeOf(expected) !== doctypeOf(actual)) return corrupt("the doctype");
  const serialized = [serialize(expected), serialize(actual)];
  if (serialized[0] !== serialized[1]) {
    let differ = 0;
    while (serialized[0][differ] === serialized[1][differ]) differ++;
    return corrupt(`the page reads back otherwise at ${differ}: ${JSON.stringify(serialized[0].slice(Math.max(0, differ - 30), differ + 30))} / ${JSON.stringify(serialized[1].slice(Math.max(0, differ - 30), differ + 30))}`);
  }
  const all = [allTexts(expected), allTexts(actual)];
  if (all[0].length !== all[1].length || all[0].some((value, index) => value !== all[1][index])) return corrupt("the texts of the page are not the old ones with those changed");
  const was1 = kinds(text);
  const now = kinds(newText);
  if (was1.length === 1 && now.some((kind) => kind !== was1[0])) return corrupt(`its line endings were all ${was1[0]}, now ${now.join("+")}`);
  if (was1.length === 0 && now.some((kind) => kind !== "lf")) return corrupt(`a page with no line ending now has ${now.join("+")}`);
  return { outcome: "correct", why: "" };
}

// ---------- a picture's or a link's address (MF-11) ----------
// A tree adapter that gives each element an attribute list of its own, as a browser's DOM does (MF-11's review M1: parse5's
// own hands the elements it makes again of one start tag, a link left open, the token's one list, so a write of one link's
// address reads back as the others' too and a judge on its trees would never see them change).
const OWN_ATTRIBUTES = { ...defaultTreeAdapter, createElement: (tagName, namespaceURI, attrs) => defaultTreeAdapter.createElement(tagName, namespaceURI, attrs.map((attr) => ({ ...attr }))) };
const parseOwn = (html, options = {}) => parse(html, { ...options, treeAdapter: OWN_ATTRIBUTES });
const ELEMENTS = { image: { tag: "img", name: "src", shown: "src" }, link: { tag: "a", name: "href", shown: "data-gallery-href" } };
/** The HTML <img> and <a> elements of parse5 tree `root` the bridge counts, by the judge's own walk (document order, never in a
 * template's content, a <script>, an HTML <select>, or an element the projection takes out whole): { image: [], link: [] }. */
export function judgedElements(root) {
  const out = { image: [], link: [] };
  const walk = [root];
  while (walk.length) {
    const node = walk.pop();
    if (node !== root && typeof node.tagName === "string") {
      const name = node.tagName.toLowerCase();
      if (name === "script" || (name === "select" && node.namespaceURI === HTML) || removalOf(node)) continue;
      if (node.namespaceURI === HTML && name === "img") out.image.push(node);
      if (node.namespaceURI === HTML && name === "a") out.link.push(node);
    }
    const children = node.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index--) walk.push(children[index]);
  }
  return out;
}
/** The hashes of the addresses a browser's DOM of projection `html` holds (the frame's getAttribute of src, of data-gallery-href): { image, link }. */
export function chromeElements(html) {
  const found = judgedElements(parse(html));
  const hashOf = (kind) => found[kind].map((element) => {
    const attr = element.attrs.find((each) => !each.namespace && each.name === ELEMENTS[kind].shown);
    return attr ? textHash(attr.value) : NO_ADDRESS;
  });
  return { image: hashOf("image"), link: hashOf("link") };
}
// The first HTML <base>'s href in tree order (what a browser reads a relative address from), or null.
function baseOf(root) {
  const walk = [root];
  while (walk.length) {
    const node = walk.pop();
    if (node.tagName === "base" && node.namespaceURI === HTML) {
      const href = node.attrs.find((each) => !each.namespace && each.name === "href");
      if (href) return href.value;
    }
    const children = node.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index--) walk.push(children[index]);
  }
  return null;
}
/**
 * Whether `address` is one an element of `kind` may be given (the judge's reading, by the URL parser itself): a link's of no
 * scheme, or http, https, mailto, tel; a picture's of no scheme that stays under the folder's root (the page `depth` folders
 * below it), or http, https. Null when it may, else why not.
 */
export function addressRefused(kind, address, depth = 0) {
  // eslint-disable-next-line no-control-regex
  if (!address.trim() || /[\u0000-\u001f\u007f]/.test(address)) return "an empty address or one with a control character";
  if (!address.isWellFormed() || address.length > 8192) return "half of a pair, or longer than an address is written";
  // The URL parser takes C0 controls and spaces off its start (a no-break space is no space to it: a relative address).
  const scheme = /^[\u0000- ]*([A-Za-z][A-Za-z0-9+.-]*):/.exec(address)?.[1]?.toLowerCase() ?? null;
  const allowed = kind === "link" ? ["http", "https", "mailto", "tel"] : ["http", "https"];
  if (scheme !== null && !allowed.includes(scheme)) return `the scheme ${scheme}:`;
  if (kind === "link") return null;
  // Read from the page served (the preview's http: "http:../x.png" is relative there) and from the page opened from the disk
  // (MF-11's review M2: "C|/x.png" another drive's file there); a host of its own (//host/…) is a web address, or the disk's
  // UNC path (said, not refused: docs/folders.md "Not yet").
  const dirs = "d/".repeat(depth);
  let url;
  let file;
  try {
    url = new URL(address, `http://judge.invalid/root/${dirs}page.html`);
  } catch {
    return "no address the URL parser reads";
  }
  try {
    file = new URL(address, `file:///D:/root/${dirs}page.html`);
  } catch {
    file = null;
  }
  if (file && file.protocol === "file:" && file.host === "" && !file.pathname.startsWith("/D:/root/")) return `out of the folder from the disk: ${file.pathname}`;
  // A page served over https too ("https:/x.png" relative there).
  const secure = new URL(address, `https://judge.invalid/root/${dirs}page.html`);
  for (const each of [url, secure]) {
    if (each.host !== "judge.invalid") continue; // //host/…: a web address
    if (!each.pathname.startsWith("/root/") || /%2f|%5c/i.test(each.pathname)) return `out of the folder: ${each.pathname}`;
  }
  return null;
}

// The verdict of an attribute operation (judgeWritten's): everything outside the attribute's source as it was; no character
// reference added but Gallery's own escapes (&amp;, &quot;, &#39;); the page parsed again the old one with that address alone
// changed (its texts the same); an address of a kind the element takes.
function judgeAttribute(before, operation, after, depth) {
  const was = toBuffer(before);
  const written = toBuffer(after);
  const corrupt = (why) => ({ outcome: "corrupt", why });
  let text;
  try {
    text = strictText(was);
    textBaseline(written);
  } catch {
    return corrupt("written, but a file that is not UTF-8 (before or after)");
  }
  if (Buffer.compare(was, written) === 0) return operation.before === operation.after ? judgeWrite({ before: was, after: was, edits: [] }) : corrupt("said written, nothing changed");
  const kind = ELEMENTS[operation.kind];
  if (!kind) return corrupt(`an attribute operation of no kind: ${operation.kind}`);
  const refused = addressRefused(operation.kind, operation.after, depth);
  if (refused) return corrupt(`written, an address it must not take: ${refused}`);
  if (operation.kind === "image" && baseOf(parseOwn(stripMark(text))) !== null) return corrupt("a picture's address written on a page with a <base href> (its relative address read from there, not the page's folder)");
  const mark = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const element = judgedElements(parseOwn(stripMark(text), { sourceCodeLocationInfo: true }))[operation.kind][operation.ordinal];
  const location = element?.sourceCodeLocation?.attrs?.[kind.name];
  if (!location) return corrupt("accepted, but the judge finds no such attribute with a source");
  const baseline = textBaseline(was);
  const startByte = baseline.byteOf(location.startOffset + mark);
  const endByte = baseline.byteOf(location.endOffset + mark);
  const grown = written.length - was.length;
  const verdict = judgeWrite({ before: was, after: written, edits: [{ start: startByte, end: endByte, bytes: written.subarray(startByte, endByte + grown) }] });
  if (verdict.outcome !== "correct") return corrupt(`outside the attribute: ${verdict.why}`);
  const referencesOf = (bytes) => [...Buffer.from(bytes).toString("latin1").matchAll(/&#?[0-9A-Za-z]+;?/g)].map((match) => match[0]);
  const had = referencesOf(was.subarray(startByte, endByte));
  for (const reference of referencesOf(written.subarray(startByte, endByte + grown))) {
    const at = had.indexOf(reference);
    if (at >= 0) had.splice(at, 1);
    else if (!["&amp;", "&quot;", "&#39;"].includes(reference)) return corrupt(`a character reference written that the file had not there: ${reference}`);
  }
  const newText = written.toString("utf8");
  if ((newText.charCodeAt(0) === 0xfeff ? 1 : 0) !== mark) return corrupt("the byte-order mark");
  const expected = parseOwn(stripMark(text));
  const target = judgedElements(expected)[operation.kind][operation.ordinal];
  const attr = target?.attrs.find((each) => !each.namespace && each.name === kind.name);
  if (!attr) return corrupt("the judge's own reading has no such attribute");
  attr.value = operation.after;
  const actual = parseOwn(stripMark(newText));
  if (expected.mode !== actual.mode) return corrupt(`the document's mode: ${expected.mode} -> ${actual.mode}`);
  if (doctypeOf(expected) !== doctypeOf(actual)) return corrupt("the doctype");
  const serialized = [serialize(expected), serialize(actual)];
  if (serialized[0] !== serialized[1]) {
    let at = 0;
    while (serialized[0][at] === serialized[1][at]) at++;
    return corrupt(`the page reads back otherwise at ${at}: ${JSON.stringify(serialized[0].slice(Math.max(0, at - 30), at + 30))} / ${JSON.stringify(serialized[1].slice(Math.max(0, at - 30), at + 30))}`);
  }
  const texts = [allTexts(expected), allTexts(actual)];
  if (texts[0].length !== texts[1].length || texts[0].some((value, index) => value !== texts[1][index])) return corrupt("the texts of the page changed");
  return { outcome: "correct", why: "" };
}

// ---------- operations to try on a page ----------
// What a reader's new words may hold: plain words, Chinese, an emoji, what must be escaped (& and <), what looks like a
// reference once written next to one (amp;, in;, #), a newline, a non-breaking space, a line separator, nothing.
const SNIPPETS = ["X", "新词", "😀", " & ", "<b>", "a\nb", "\n", "&amp;", "&nbsp;", "amp;", "in;", "#38;", " ", "", "\u00a0", "\u2028", "&#", "&not", ">", "'\"", "tab\there", "<!--", "</p>", "]]>"];
// A picture's or a link's new address (MF-11): relative ones (Chinese, spaces, # and ?, encoded or not, .. inside and outside
// the folder, from the root), the web's, mail and phone, and the kinds refused (script, data, file, a control character).
const ADDRESSES = ["assets/image-0123456789ab.png", "图片/新 图.png", "a%20b.png", "x.png?v=1&w=2", "#top", "page.html#二", "../up.png", "../../out.png", "./a/../b.png", "a/%2e%2e/%2e%2e/c.png", "..\\x.png",
  "C|/Windows/win.ini", "d|", "http:../x.png", "HTTP:/x.png", "https:a.png",
  "/root.png", "//cdn.example.com/x.png", "https://example.com/a?b=1&c=2", "HTTP://EXAMPLE.COM", "mailto:a@b.c", "tel:+86 10 1234", "javascript:alert(1)", " JaVaScRiPt:alert(1)", "java\tscript:x",
  "data:image/png;base64,AAAA", "file:///C:/x.png", "vbscript:x", "ftp://x", "C:\\x.png", "", " ", "a\"b'c.png", "&amp;", "&copy=1", "q?a=1&amp=2", "😀.png", "a\nb.png"];
const ADDRESS_PARTS = ["x", "&", "&amp;", "\"", "'", " ", "#", "?", "%", "新", "=", ";", "&copy", "/../", "javascript:", ""];
const words = (text) => String(text).replace(/\r\n?/g, "\n"); // a field's value: line ends as LF, as a textarea gives them
const whole = (value, place) => (place > 0 && place < value.length && /[\udc00-\udfff]/.test(value[place]) && /[\ud800-\udbff]/.test(value[place - 1]) ? place - 1 : place);

// The decoded place of text entry `entry` (readPage's) at place `at` of the file's text: by its pieces for one that edits
// (inside a reference: its start; between a CR and its LF: before the CR), else in proportion.
function decodedPlace(text, entry, at, mark) {
  const value = entry.value;
  if (entry.pieces) {
    for (const piece of entry.pieces) {
      if (piece.kind === "dropped") continue;
      if (at <= piece.from) return piece.at;
      if (at >= piece.to) continue;
      if (piece.kind === "reference") return piece.at;
      let units = 0;
      for (let index = piece.from; index < at; index += text.charCodeAt(index) === 13 && text.charCodeAt(index + 1) === 10 ? 2 : 1) {
        if (text.charCodeAt(index) === 13 && text.charCodeAt(index + 1) === 10 && at === index + 1) break;
        units++;
      }
      return whole(value, piece.at + units);
    }
    return value.length;
  }
  const location = entry.node.sourceCodeLocation;
  if (!location) return 0;
  const span = Math.max(1, location.endOffset - location.startOffset);
  return whole(value, Math.max(0, Math.min(value.length, Math.round(((at - mark - location.startOffset) / span) * value.length))));
}

/**
 * Operations to try on page `bytes` (the kit's places first, then every text of it): the places unitEdits and byteEdits make
 * (the start, the end, either side of every line ending and of a character beyond the BMP, after the mark, anywhere), each made
 * an edit of the counted text whose source holds it (or the next one); then `perText` random edits of every counted text
 * (refused ones too: a style sheet's, an SVG's), the <title>'s, and one with words that are not the file's. Seeded: the same
 * every run.
 */
export function operationsFor(bytes, { seed = 1, count = 6, perText = 2 } = {}) {
  const random = rngOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const ops = [];
  let text = null;
  try {
    text = strictText(toBuffer(bytes));
  } catch {} // not UTF-8: any operation is refused, whatever it names
  const page = text === null ? null : readPage(text);
  if (!page?.ok) {
    for (const splices of byteEdits(bytes, { seed, count })) ops.push({ op: "text", ordinal: splices[0].start % 9, before: "", after: words(Buffer.from(splices[0].bytes).toString("utf8")) || "x" });
    ops.push({ op: "title", before: "", after: "标题" });
    return ops;
  }
  const texts = page.texts;
  const located = texts.filter((entry) => entry.node.sourceCodeLocation);
  const entryAt = (at) => located.find((entry) => at <= entry.node.sourceCodeLocation.endOffset + page.bom) ?? located.at(-1);
  const placed = (start, end, put) => {
    const entry = entryAt(start);
    if (!entry) return null;
    const from = decodedPlace(text, entry, start, page.bom);
    const to = Math.max(from, decodedPlace(text, entry, Math.max(start, end), page.bom));
    return { op: "text", ordinal: entry.ordinal, before: entry.value, after: entry.value.slice(0, from) + words(put) + entry.value.slice(to) };
  };
  const baseline = textBaseline(toBuffer(bytes));
  const indexAt = (byte) => {
    for (let at = byte; at >= 0; at--) {
      try {
        return baseline.indexOf(at);
      } catch {} // inside a character: the one it is in
    }
    return 0;
  };
  for (const list of unitEdits(text, { seed, count })) for (const edit of list) ops.push(placed(edit.start, edit.end, edit.text));
  for (const list of byteEdits(bytes, { seed: seed + 1, count })) for (const splice of list) ops.push(placed(indexAt(splice.start), indexAt(splice.end), new TextDecoder().decode(splice.bytes)));
  for (const entry of texts) {
    for (let made = 0; made < perText; made++) {
      const value = entry.value;
      const a = whole(value, Math.floor(random() * (value.length + 1)));
      const b = whole(value, Math.min(value.length, a + Math.floor(random() * 6)));
      const kind = random();
      const after = kind < 0.15 ? "" : kind < 0.3 ? value + pick(SNIPPETS) : kind < 0.4 ? pick(SNIPPETS) + value : value.slice(0, a) + pick(SNIPPETS) + value.slice(b);
      ops.push({ op: "text", ordinal: entry.ordinal, before: value, after });
    }
  }
  // A picture's and a link's address (MF-11): every one of them (refused ones too), given another address or one changed in part.
  for (const kind of ["image", "link"]) {
    for (const entry of page[kind === "image" ? "images" : "links"] ?? []) {
      for (let made = 0; made < perText; made++) {
        const value = entry.value ?? "";
        const a = whole(value, Math.floor(random() * (value.length + 1)));
        const b = whole(value, Math.min(value.length, a + Math.floor(random() * 6)));
        const choice = random();
        const after = choice < 0.45 ? pick(ADDRESSES) : choice < 0.85 ? value.slice(0, a) + pick(ADDRESS_PARTS) + value.slice(b) : value + pick(ADDRESS_PARTS);
        ops.push({ op: "attribute", kind, ordinal: entry.ordinal, before: value, after });
      }
    }
    const list = page[kind === "image" ? "images" : "links"] ?? [];
    if (list.length) ops.push({ op: "attribute", kind, ordinal: list.length - 1, before: `${list.at(-1).value ?? ""}旧`, after: "new.html" });
  }
  if (page.title) {
    const value = page.title.value;
    ops.push({ op: "title", before: value, after: `${value}！` }, { op: "title", before: value, after: pick(SNIPPETS) + value.slice(1) }, { op: "title", before: value, after: "" });
  } else ops.push({ op: "title", before: "", after: "标题" });
  if (texts.length) ops.push({ op: "text", ordinal: texts.length - 1, before: `${texts.at(-1).value}旧`, after: "新" });
  return ops.filter(Boolean);
}

// ---------- what a projection must not hold ----------
/** What projection HTML `html` holds that it must not (a list of words; none for a clean one), read off it parsed again by rules of
 * its own, apart from projection.mjs's cleaning: an element that runs, plugs in, rebases or reaches the network, a handler, a
 * script address in any attribute (as the URL parser reads one), a frame's source, a form's address, a ping, a nonce,
 * contenteditable. */
export function leftovers(html) {
  const found = [];
  const stack = [parse(html)];
  while (stack.length) {
    const node = stack.pop();
    if (typeof node.tagName === "string") {
      const name = node.tagName.toLowerCase();
      if (name === "script") found.push("script");
      if (node.namespaceURI === HTML && ["object", "embed", "applet", "portal", "fencedframe"].includes(name)) found.push(name);
      // A <meta>, a <base> and a <link> of any namespace (MF-5b's review, its third); an HTML style sheet's <link> alone stays.
      if (name === "meta" || name === "base") found.push(name);
      if (name === "link" && (node.namespaceURI !== HTML || !node.attrs.some((attr) => attr.name === "rel" && /^\s*(?:(?:alternate\s+)?stylesheet|stylesheet\s+alternate)\s*$/i.test(attr.value)))) found.push("link");
      // A link's address (MF-5b's review, its fourth: pressed, Chrome preconnects to it): an HTML <a>'s or <area>'s, an SVG <a>'s.
      const linkish = (node.namespaceURI === HTML && (name === "a" || name === "area")) || (node.namespaceURI === "http://www.w3.org/2000/svg" && name === "a");
      if (linkish && node.attrs.some((attr) => attr.name === "href" || attr.name === "xlink:href" || (attr.prefix === "xlink" && attr.name === "href"))) found.push(`${name}[href]`);
      if (node.namespaceURI === "http://www.w3.org/2000/svg" && ["animate", "set", "animatemotion", "animatetransform", "animatecolor"].includes(name)) found.push(`svg ${name}`);
      for (const attr of node.attrs) {
        const local = attr.name.toLowerCase();
        // The URL parser's reading: tab, LF and CR out anywhere, C0 controls and spaces off its start, the scheme in any case.
        let squeezed = [...attr.value].filter((char) => !["\t", "\n", "\r"].includes(char)).join("");
        while (squeezed && squeezed.charCodeAt(0) <= 0x20) squeezed = squeezed.slice(1);
        squeezed = squeezed.toLowerCase();
        if (local.startsWith("on")) found.push(`${name}[${local}]`);
        if (squeezed.startsWith("javascript:") || squeezed.startsWith("vbscript:")) found.push(`${name}[${local}]=script address`);
        if (["srcdoc", "action", "formaction", "ping", "nonce", "contenteditable", "interestfor"].includes(local)) found.push(`${name}[${local}]`);
        if (local === "src" && ["iframe", "frame"].includes(name)) found.push(`${name}[src]`);
      }
    }
    for (const child of node.childNodes ?? []) stack.push(child); // never push(...children): a page has hundreds of thousands
    if (node.content) stack.push(node.content);
  }
  return found;
}

/**
 * The hashes of the texts a browser's DOM of projection `html` holds by the table's rule (projection.mjs COUNTED), Chrome's way
 * of reading it imitated where parse5's differs: a <template shadowrootmode="open" | "closed"> attached to its parent element as
 * its shadow root, never a child (its content no text of the page), and the texts then beside each other one text node. What the
 * table must equal (tests/probes/web-html-chrome.mjs holds it to Chrome itself).
 */
export function chromeTexts(html) {
  const root = parse(html);
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node.content) stack.push(node.content);
    if (!node.childNodes) continue;
    const kept = [];
    for (const child of node.childNodes) {
      const mode = child.attrs?.find((attr) => attr.name === "shadowrootmode")?.value ?? "";
      if (child.tagName === "template" && child.namespaceURI === HTML && /^(open|closed)$/i.test(mode) && node.tagName && node.tagName !== "html") continue;
      const last = kept.at(-1);
      if (child.nodeName === "#text" && last?.nodeName === "#text") last.value += child.value;
      else {
        kept.push(child);
        stack.push(child);
      }
    }
    node.childNodes = kept;
  }
  return countedTexts(root).map((node) => textHash(node.value));
}
