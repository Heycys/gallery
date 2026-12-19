import { TEXT_LINES, TEXT_SKIPPED } from "../shared/web-notes.mjs";
import { RUN_BOUNDS } from "../shared/web-run.mjs";

// The frame's part of a plain page's words edited where they stand (docs/folders.md "Words edited where they stand"): put into
// the frame's script (./content-source.mjs frameScript) after the notes' part, in the frame's own top page alone. A double-click
// on words of a paragraph puts the caret there, in the page as it is, nothing drawn round it; Enter, a press elsewhere or Gallery's
// own interface saves, Esc puts the words back. The host page (src/editor/page/web-inplace.mjs) decides everything that reaches
// the file; this part only reads and changes the page:
//   - A private channel: the host's first MessagePort, taken in the capture phase of the window's first "message" listener (the
//     frame script runs before the page's, frameScript's `first`), never seen by the page; every message of this part goes by it.
//   - What the page could change is read by the methods kept as the script starts (Reflect.apply over the prototypes' own
//     functions and getters): a page that replaces String's, Array's or the DOM's methods afterwards changes nothing read here.
//     The frame hands the host raw data alone (the words and tags of the paragraph pressed, where in it, the page's words, the
//     element's path); the host works out the paragraph (webRun), its anchor and what the file says (the target route).
//   - At the first press (a trusted mousedown of the left button, no modifier) on words that could be edited, the frame asks
//     (`ask`), and records the paragraph's nodes, its styles and where its words are. A double-click selects no word (83 of the
//     user's 2026-12-18: its second press kept from it, the page's own fields aside; on the same text, the page unchanged meanwhile,
//     the page's second click kept from it too: a link's, a button's, whose first press was the page's as ever); the
//     double-click puts the caret where it was pressed in the same task (or, the answer not in, once it comes within 800 ms),
//     never a caret taken back: an answer of no, or none in time, says why (nothing selected). The caret comes with a flash, a
//     yellow line drawn by the notes' layer (web-notes-frame.mjs). While words are edited, the link the caret is in is said
//     (`link`: its address in a line under it, the host's).
//   - Entering: contenteditable="true" on the nearest element that is not inline (never <body> or <html>), focus without a
//     scroll, the transitions and animations that start cancelled, every property of the pinned list that changed (on it, the
//     elements round it, its first descendants) pinned back inline with !important, then each word of it and of what follows it
//     measured again: anything moved, everything put back (the host says why).
//   - While editing, the page hears nothing of the reader's keys, input, clipboard, focus or selection (each stopped at the
//     window's capture phase, its default kept), the selection kept inside the words that may change, an input the page's
//     beforeinput would have formatted refused, a paste taken as plain words; a change of the page's own to those words ends it
//     (the reader's words offered to copy).
//   - Saving: the frame hands the host the words as they stand and leaves editing at once (the words stay); the host answers
//     `saved` (the nodes put back as they were, each text its words, those of a drop gone), `revert` (the words before) or
//     `keep` (not saved: they stay, 重试).
// It never edits on a message of the page's, a synthetic event, or a port but the first; after document.open() (its listeners
// gone) it edits no more.

const asSet = (list) => JSON.stringify(Object.fromEntries(list.map((name) => [name, 1])));
// The properties read before and after editing starts, and pinned back where they changed (docs/folders.md "Nothing moves").
export const PINNED = Object.freeze([
  "display", "position", "top", "right", "bottom", "left", "float", "width", "height", "min-width", "min-height", "max-width", "max-height", "box-sizing",
  "margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "font-family", "font-size", "font-weight", "font-style", "font-stretch",
  "font-variant", "letter-spacing", "word-spacing", "line-height", "text-indent", "text-align", "text-transform", "white-space-collapse", "text-wrap-mode",
  "overflow-wrap", "word-break", "line-break", "-webkit-line-break", "transform", "translate", "scale", "zoom", "vertical-align", "text-overflow", "tab-size",
  "outline-style", "outline-width", "outline-color", "outline-offset", "box-shadow", "background-color", "background-image",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "color", "text-decoration-line", "text-decoration-color", "caret-color",
]);
// Of them, those read on the element's descendants too (a page's [contenteditable] * rule): what moves words.
export const PINNED_INSIDE = Object.freeze(["display", "margin-left", "margin-right", "padding-left", "padding-right", "font-size", "font-weight", "letter-spacing", "word-spacing", "line-height", "white-space-collapse", "text-wrap-mode", "overflow-wrap", "word-break", "line-break", "color", "background-color", "box-shadow", "outline-style"]);
/** The bounds of what the frame reads: a paragraph's nodes handed over, descendants pinned, words measured, elements before it looked at (isolable). */
export const INPLACE_BOUNDS = Object.freeze({ tree: 4000, inside: 200, measured: 300, wait: 800, ancestors: 64, before: 6000 });

/** The frame's part (above): JavaScript run inside frameScript's function, where `send` and `FIRST` are; `inplace` alone out. */
export function frameInplace() {
  return `
  // ---------- words edited where they stand (hi-inplace) ----------
  // A browser without one of the methods it keeps (an old one) edits nothing in place; the frame's other parts run all the same.
  // (isTrusted is an own property of each event that no page changes; startContainer and endContainer, in some browsers, too.)
  var inplace = (function () {
  try {
  var R = Reflect, apply = R.apply, own = Object.getOwnPropertyDescriptor, define = Object.defineProperty;
  var get = function (proto, name) { var d = own(proto, name); return d && d.get; };
  var ET = EventTarget.prototype, NP = Node.prototype, EP = Element.prototype, CD = CharacterData.prototype, EV = Event.prototype;
  var on = ET.addEventListener, off = ET.removeEventListener, fire = ET.dispatchEvent;
  var cancelEvent = EV.preventDefault, stopNow = EV.stopImmediatePropagation, stopUp = EV.stopPropagation;
  var gTrusted = function () { return this.isTrusted === true; }, gEvType = get(EV, "type"), gTarget = get(EV, "target"), gPrevented = get(EV, "defaultPrevented");
  var ME = MouseEvent.prototype, gButton = get(ME, "button"), gX = get(ME, "clientX"), gY = get(ME, "clientY"), gDetail = get(UIEvent.prototype, "detail");
  var gCtrl = get(ME, "ctrlKey"), gMeta = get(ME, "metaKey"), gAlt = get(ME, "altKey"), gShift = get(ME, "shiftKey");
  var KE = KeyboardEvent.prototype, gKey = get(KE, "key"), gCode = get(KE, "code"), gKCtrl = get(KE, "ctrlKey"), gKMeta = get(KE, "metaKey"), gKAlt = get(KE, "altKey"), gKShift = get(KE, "shiftKey"), gRepeat = get(KE, "repeat"), gComposing = get(KE, "isComposing");
  var IE = InputEvent.prototype, gInputType = get(IE, "inputType"), gIData = get(IE, "data"), targetRanges = IE.getTargetRanges;
  var gClip = get(ClipboardEvent.prototype, "clipboardData"), getData = DataTransfer.prototype.getData;
  var gPorts = get(MessageEvent.prototype, "ports"), gSource = get(MessageEvent.prototype, "source"), gOrigin = get(MessageEvent.prototype, "origin"), gData = get(MessageEvent.prototype, "data");
  var portPost = MessagePort.prototype.postMessage, portClose = MessagePort.prototype.close, portStart = MessagePort.prototype.start;
  var gType = get(NP, "nodeType"), gParent = get(NP, "parentNode"), gFirst = get(NP, "firstChild"), gNext = get(NP, "nextSibling"), gPrev = get(NP, "previousSibling"), gLast = get(NP, "lastChild"), gConnected = get(NP, "isConnected");
  var contains = NP.contains, insertBefore = NP.insertBefore, removeChild = NP.removeChild, normalize = NP.normalize, rootOf = NP.getRootNode, compare = NP.compareDocumentPosition;
  var gText = get(CD, "data"), sText = own(CD, "data").set;
  var gLocal = get(EP, "localName"), gNs = get(EP, "namespaceURI"), gAttrs = get(EP, "attributes"), gParentEl = get(NP, "parentElement"), gPrevEl = get(EP, "previousElementSibling");
  var getAttr = EP.getAttribute, setAttr = EP.setAttribute, removeAttr = EP.removeAttribute, hasAttr = EP.hasAttribute, rectsOfEl = EP.getClientRects, boxOf = EP.getBoundingClientRect, animsOf = EP.getAnimations;
  var gShadow = get(EP, "shadowRoot"), gEditable = get(HTMLElement.prototype, "isContentEditable"), focusEl = HTMLElement.prototype.focus, gStyle = get(HTMLElement.prototype, "style");
  var NM = NamedNodeMap.prototype, gLen = get(NM, "length"), itemOf = NM.item, gAName = get(Attr.prototype, "name"), gAValue = get(Attr.prototype, "value");
  var SD = CSSStyleDeclaration.prototype, propOf = SD.getPropertyValue, prioOf = SD.getPropertyPriority, setProp = SD.setProperty, removeProp = SD.removeProperty;
  var computed = window.getComputedStyle, selectionOf = window.getSelection, frameNow = window.requestAnimationFrame, later = window.setTimeout, stopLater = window.clearTimeout;
  var DOC = Document.prototype, caretPos = DOC.caretPositionFromPoint, caretRange = DOC.caretRangeFromPoint, hitAt = DOC.elementFromPoint, newRange = DOC.createRange, gActive = get(DOC, "activeElement"), docAnims = DOC.getAnimations, execCommand = DOC.execCommand;
  var CP = typeof CaretPosition === "function" ? CaretPosition.prototype : null, gOffNode = CP && get(CP, "offsetNode"), gOff = CP && get(CP, "offset");
  var RP = Range.prototype, setStart = RP.setStart, setEnd = RP.setEnd, rangeRects = RP.getClientRects, rangeBox = RP.getBoundingClientRect, rangeGet = function (name) { return get(AbstractRange.prototype, name) || get(RP, name) || function () { return this[name]; }; }, gSC = rangeGet("startContainer"), gSO = rangeGet("startOffset"), gEC = rangeGet("endContainer"), gEO = rangeGet("endOffset");
  var SP = Selection.prototype, gCount = get(SP, "rangeCount"), rangeAt = SP.getRangeAt, clearSel = SP.removeAllRanges, addRange = SP.addRange, collapseSel = SP.collapse, gAnchorN = get(SP, "anchorNode"), gAnchorO = get(SP, "anchorOffset"), gFocusN = get(SP, "focusNode"), gFocusO = get(SP, "focusOffset"), gCollapsed = get(SP, "isCollapsed");
  var MO = MutationObserver, observe = MO.prototype.observe, takeRecords = MO.prototype.takeRecords, disconnect = MO.prototype.disconnect;
  var MR = MutationRecord.prototype, gMType = get(MR, "type"), gMTarget = get(MR, "target"), gMAdded = get(MR, "addedNodes"), gMRemoved = get(MR, "removedNodes");
  var NL = NodeList.prototype, gNLen = get(NL, "length"), nlItem = NL.item;
  var WM = WeakMap, wmSet = WM.prototype.set, wmGet = WM.prototype.get, wmHas = WM.prototype.has;
  var cancelAnim = Animation.prototype.cancel;
  var charAt = String.prototype.charCodeAt, cut = String.prototype.slice, Rect = DOMRectReadOnly.prototype, gL = get(Rect, "left"), gT = get(Rect, "top"), gR = get(Rect, "right"), gB = get(Rect, "bottom"), RL = DOMRectList.prototype, gRLen = get(RL, "length"), rlItem = RL.item;
  var nowMs = performance.now.bind(performance), Ev = Event, mathAbs = Math.abs, mathMin = Math.min, toJSON = JSON.stringify;
  var getRandom = Crypto.prototype.getRandomValues, numText = Number.prototype.toString;
  var Str = String, lowerOf = String.prototype.toLowerCase, strReplace = String.prototype.replace, reTest = RegExp.prototype.test, hasOwn = Object.prototype.hasOwnProperty;
  var bare = Object.create, ownKeys = R.ownKeys, micro = typeof queueMicrotask === "function" ? queueMicrotask : null;
  var gBody = get(DOC, "body"), gRoot = get(DOC, "documentElement"), hasFocusOf = DOC.hasFocus;
  var gScrollW = get(EP, "scrollWidth"), gClientW = get(EP, "clientWidth");
  var MAC = /Mac|iPhone|iPad/.test(String(navigator.platform || ""));
  var c = function (fn, self, args) { return apply(fn, self, args || []); };
  var put = function (list, at, value) { define(list, at, { value: value, writable: true, enumerable: true, configurable: true }); };
  var add = function (list, value) { put(list, list.length, value); };
  var has = function (map, name) { return c(hasOwn, map, [name]); };
  var low = function (text) { return c(lowerOf, Str(text)); };
  var test = function (re, text) { return c(reTest, re, [text]); };
  // Every object of this part's own that is given fields after it is made (a press's, an edit's, a message): of no prototype, so
  // that no setter or getter a page puts on Object.prototype ever sees it (made from a literal's own fields alone).
  var rec = function (fields) { var out = bare(null), keys = ownKeys(fields), i; for (i = 0; i < keys.length; i++) out[keys[i]] = fields[keys[i]]; return out; };
  var bodyOf = function () { return c(gBody, document) || c(gRoot, document); };
  // An item of one of this part's own lists, or null past its end (an index never read off Array.prototype).
  var nth = function (list, i) { return typeof i === "number" && i >= 0 && i < list.length && has(list, i) ? list[i] : null; };
  var SKIP = ${asSet(TEXT_SKIPPED)}, LINES = ${asSet(TEXT_LINES)}, RUN = ${JSON.stringify(RUN_BOUNDS.tags)};
  var PINNED = ${JSON.stringify(PINNED)}, INSIDE = ${JSON.stringify(PINNED_INSIDE)}, B = ${JSON.stringify(INPLACE_BOUNDS)};
  var XHTML = "http://www.w3.org/1999/xhtml";
  var NOT_HERE = { a: 1, button: 1, summary: 1, label: 1, select: 1, option: 1, textarea: 1, input: 1, svg: 1, math: 1, canvas: 1, video: 1, audio: 1, iframe: 1, object: 1, embed: 1, img: 1, details: 0 };
  var ROLES = { button: 1, link: 1, tab: 1, menuitem: 1, checkbox: 1, "switch": 1, option: 1, radio: 1, slider: 1, textbox: 1 };
  // A double-click on the words of a link, a button, a summary or a label edits them too (hi-pick: D21 while the reader picks, where
  // no press is the page's; and since 84 of the user's 2026-12-18 outside it, where the first press is the page's as ever and the
  // second is kept from it: one that changed or moved the words, a link into the page, a fold, is said why).
  var PICK_HERE = { a: 1, button: 1, summary: 1, label: 1 }, PICK_ROLES = { button: 1, link: 1 };
  // This part's way to the notes' (web-notes-frame.mjs heardNotes.hands: the flash, an element said as a pick, the layer).
  var notesHands = function () { return typeof heardNotes === "function" && heardNotes.hands ? heardNotes.hands : null; };

  // ---------- reading ----------
  var tagOf = function (node) { return c(gType, node) === 1 ? Str(c(gLocal, node)) : null; };
  var attrsOf = function (node) {
    var out = [], map = c(gAttrs, node), n = c(gLen, map), i, a;
    for (i = 0; i < n && i < 64; i++) { a = c(itemOf, map, [i]); add(out, [Str(c(gAName, a)), Str(c(gAValue, a))]); }
    return out;
  };
  var hiddenOf = function (node) {
    var style = c(getAttr, node, ["style"]);
    if (c(hasAttr, node, ["hidden"])) return true;
    return style !== null && test(/(^|;)\\s*display\\s*:\\s*none/i, style);
  };
  var inline = function (node) { return c(gType, node) === 1 && c(gNs, node) === XHTML && has(RUN, Str(c(gLocal, node))) && !hiddenOf(node); };
  // The page's words (its text nodes in order, a line break where a line's element starts and ends: the notes' reading),
  // where text \`node\` starts in them; read again only after the page changed.
  var pageGen = 0, model = null;
  var readPage = function () {
    if (model && model.gen === pageGen) return model;
    var root = bodyOf(), text = "", nodes = [], starts = [], stack = [], node, child, name;
    if (root) add(stack, root);
    while (stack.length && text.length < 5000000 && nodes.length < 400000) {
      node = stack[stack.length - 1]; define(stack, "length", { value: stack.length - 1 });
      if (node === 0) { text += "\\n"; continue; }
      var type = c(gType, node);
      if (type === 3) { add(starts, text.length); add(nodes, node); text += c(gText, node); continue; }
      if (type !== 1) continue;
      name = low(c(gLocal, node));
      if (has(SKIP, name)) continue;
      if (has(LINES, name)) { text += "\\n"; add(stack, 0); }
      for (child = c(gLast, node); child; child = c(gPrev, child)) add(stack, child);
    }
    model = rec({ gen: pageGen, text: text, nodes: nodes, starts: starts, sent: false });
    return model;
  };
  var startOf = function (node) { var m = readPage(), i; for (i = 0; i < m.nodes.length; i++) if (m.nodes[i] === node) return m.starts[i]; return -1; };
  // The element path of \`element\` up to the body: [[tag, index among its tag's elements]...], as web-locate's webElementPath.
  var pathOf = function (element) {
    var steps = [], node, name, index, sib;
    for (node = element; node && c(gType, node) === 1; node = c(gParentEl, node)) {
      name = low(c(gLocal, node));
      if (name === "body" || name === "html") break;
      index = 0;
      for (sib = c(gPrevEl, node); sib; sib = c(gPrevEl, sib)) if (low(c(gLocal, sib)) === name) index++;
      add(steps, [name, index]);
      if (steps.length > B.ancestors) return null;
    }
    var out = [], i;
    for (i = steps.length - 1; i >= 0; i--) add(out, steps[i]);
    return out;
  };
  // The tree of \`base\`'s children as the host reads it (web-run's read over it): a text its words, an inline element (RUN's)
  // [tag, html, attrs, ...children], any other element [tag, html, attrs] (its children never part of a paragraph), anything
  // else 0; \`list\` each node numbered in that order (base itself 0).
  var treeOf = function (base, list) {
    var count = 0, cutShort = false;
    var walk = function (node) {
      var out = [], child, type, item;
      for (child = c(gFirst, node); child; child = c(gNext, child)) {
        if (++count > B.tree) { cutShort = true; break; }
        add(list, child);
        type = c(gType, child);
        if (type === 3) item = c(gText, child);
        else if (type === 1) {
          item = [low(c(gLocal, child)), c(gNs, child) === XHTML, attrsOf(child)];
          if (inline(child)) { var kids = walk(child), k; for (k = 0; k < kids.length; k++) add(item, kids[k]); }
        } else item = 0;
        add(out, item);
      }
      return out;
    };
    add(list, base);
    var tree = walk(base);
    return { tree: tree, cut: cutShort };
  };
  var numberOf = function (list, node) { for (var i = 0; i < list.length; i++) if (list[i] === node) return i; return -1; };
  // The numbers of a list's nodes (a WeakMap kept from the start: a page's own Map or Set never asked), for the many lookups
  // of an edit's end.
  var numbering = function (list) { var map = new WM(); for (var i = 0; i < list.length; i++) if (list[i]) c(wmSet, map, [list[i], i]); return map; };
  var numberIn = function (map, node) { var n = node ? c(wmGet, map, [node]) : undefined; return typeof n === "number" ? n : -1; };

  // ---------- where a press lands ----------
  var caretAt = function (x, y) {
    try {
      if (caretPos) { var p = c(caretPos, document, [x, y]); return p ? { node: c(gOffNode, p), offset: c(gOff, p) } : null; }
      var r = c(caretRange, document, [x, y]);
      return r ? { node: c(gSC, r), offset: c(gSO, r) } : null;
    } catch (e) { return null; }
  };
  var rectsOfText = function (node, from, to) {
    var range = c(newRange, document), out = [], list, n, i, r;
    try { c(setStart, range, [node, from]); c(setEnd, range, [node, to]); } catch (e) { return out; }
    list = c(rangeRects, range); n = c(gRLen, list);
    for (i = 0; i < n; i++) { r = c(rlItem, list, [i]); add(out, [c(gL, r), c(gT, r), c(gR, r), c(gB, r)]); }
    return out;
  };
  var blockOf = function (node) {
    for (var el = c(gParentEl, node); el; el = c(gParentEl, el)) {
      var d = c(propOf, c(computed, window, [el]), ["display"]);
      if (d !== "inline" && d !== "contents" && d !== "ruby" && d !== "ruby-text") return el;
    }
    return null;
  };
  // Where the press at (x, y) is on words that may be edited: { node, offset, base, block } or null (no words under it; a link,
  // a button, a field, SVG...; words of the page's own editing; words drawn by something over them).
  var pressAt = function (x, y, inPick) {
    var at = caretAt(x, y);
    if (!at || !at.node || c(gType, at.node) !== 3) return null;
    var words = c(gText, at.node), len = words.length, i, r, inside = false, lineEnd = false;
    if (!test(/\\S/, words)) return null;
    var rects = rectsOfText(at.node, 0, len);
    for (i = 0; i < rects.length; i++) { r = rects[i]; if (x >= r[0] - 1 && x <= r[2] + 1 && y >= r[1] - 1 && y <= r[3] + 1) { inside = true; break; } }
    var parent = c(gParentEl, at.node);
    if (!parent || c(rootOf, at.node) !== document) return null;
    var block = blockOf(at.node);
    if (!block) return null;
    if (!inside) {
      // Past the last glyph of a line, inside the block's own box: the caret at that line's end.
      var box = c(boxOf, block), last = rects.length ? rects[rects.length - 1] : null;
      if (last && y >= last[1] && y <= last[3] && x > last[2] && x <= c(gR, box) && at.offset === len) lineEnd = true;
      if (!lineEnd) return null;
    }
    var hit = c(hitAt, document, [x, y]);
    if (!hit || !(hit === parent || c(contains, hit, [parent]))) return null;
    for (var el = parent; el; el = c(gParentEl, el)) {
      var name = low(c(gLocal, el)), role = c(getAttr, el, ["role"]);
      if (c(gNs, el) !== XHTML || has(NOT_HERE, name) && NOT_HERE[name] && !has(PICK_HERE, name) || (role && has(ROLES, low(role)) && !has(PICK_ROLES, low(role)))) return null;
      if (c(gShadow, el) || c(gEditable, el) && !edit) return null;
      var style = c(computed, window, [el]);
      if (c(propOf, style, ["visibility"]) === "hidden" || c(propOf, style, ["opacity"]) === "0") return null;
      if (name === "body") break;
    }
    var base = parent;
    while (base && inline(base)) base = c(gParentEl, base);
    if (!base) return null;
    var baseName = low(c(gLocal, base));
    if (baseName === "body" || baseName === "html") return null;
    if (low(c(gLocal, block)) === "body" || block === c(gRoot, document)) return null;
    return { node: at.node, offset: at.offset, base: base, block: block };
  };

  // ---------- the channel ----------
  var port = null, dead = false, alive = "gallery-inplace-" + String(Math.random()).slice(2), heard = false;
  // The channel's key: random, in this closure alone, on every message this part sends over the port (never on one the host
  // sends). The host takes a message only with it: were the port ever to get out to the page, what the page sent on it would be
  // no word of this part's (no ask, no edit begun, no words), and nothing the host says over it tells the key.
  var KEY = "";
  try { var bits = c(getRandom, crypto, [new Uint32Array(4)]); for (var b = 0; b < 4; b++) KEY += c(numText, bits[b], [36]); } catch (e) { KEY = ""; }
  if (KEY.length < 16) throw new Error("no key");
  c(on, window, [alive, function () { heard = true; }]);
  // document.open() takes every listener of the window away: a page that called it edits no more.
  var stillHere = function () { heard = false; try { c(fire, window, [new Ev(alive)]); } catch (e) {} if (!heard) dead = true; return !dead; };
  var tell = function (message) { if (port) try { define(message, "key", { value: KEY, enumerable: true, writable: true, configurable: true }); c(portPost, port, [message]); } catch (e) {} };
  c(on, window, ["message", function (event) {
    if (!c(gTrusted, event)) return;
    var data = c(gData, event), ports = c(gPorts, event);
    if (!data || data.gallery !== "web-host" || data.type !== "port") return;
    if (c(gSource, event) !== host || c(gOrigin, event) !== HOST) return;
    c(stopNow, event);
    if (port || !ports || ports.length !== 1) { if (ports) for (var i = 0; i < ports.length; i++) try { c(portClose, ports[i]); } catch (e) {} return; }
    port = ports[0];
    if (model) model.sent = false;
    // Its listener added by the method kept, the port started by hand: never its onmessage set (a setter of the page's on
    // MessagePort.prototype would get the port).
    c(on, port, ["message", function (event) { heardHost(c(gData, event)); }]);
    try { c(portStart, port); } catch (e) {}
    tell({ type: "port", first: FIRST });
  }, true]);

  // ---------- the press, the double-click ----------
  var serial = 0, prep = null, edit = null, picking = false, lastEnd = null;
  // The reader's double-click waited on (its press, where), in this closure alone: never on an object the page could reach.
  var wantP = null, wantAt = null, wantTimer = 0;
  // While a trusted press of the reader's is dispatched (its pointerdown, mousedown, mouseup, click: from this part's first
  // listener in the window's capture phase to a microtask after its last one in the bubble phase), what the page changes is the
  // press's doing (D32: a tab it switched, a fold it opened).
  var pressing = false;
  ["pointerdown", "mousedown", "pointerup", "mouseup", "click"].forEach(function (type) {
    c(on, window, [type, function (event) { if (c(gTrusted, event)) { pressing = true; c(later, window, [function () { pressing = false; }, 0]); } }, true]);
    c(on, window, [type, function () { if (pressing && micro) micro(function () { pressing = false; }); }, false]);
  });
  // D32: a change of the page between the two presses of a double-click is no edit where the presses made it (a tab, a fold: any
  // node or words changed while one of them was dispatched), or where it is of the words pressed (their text, their block). A
  // clock that ticks elsewhere, a counter, a carousel change nothing here; one that moves the words pressed is found by their
  // boxes (the double-click compares them). Attributes are not watched: a page that moves things by their style alone (an
  // animation, a ticking transform) changes nothing. While words are edited: their element taken out of the document, or the
  // page written anew (document.open()), ends the edit (its words offered to copy).
  var related = function (record, p) {
    var t = c(gMTarget, record);
    return t === p.node || t === p.block || Boolean(t) && c(contains, p.block, [t]);
  };
  // The notes' layer put after the page's <body> (or put back): a record of Gallery's own, no change of the page's.
  var ourRecord = function (record) {
    var hands = notesHands(), layer = hands ? hands.layer() : null;
    if (!layer || c(gMType, record) !== "childList" || c(gMTarget, record) !== c(gRoot, document)) return false;
    var added = c(gMAdded, record), removed = c(gMRemoved, record);
    return c(gNLen, added) + c(gNLen, removed) === 1 && (c(nlItem, added, [0]) === layer || c(nlItem, removed, [0]) === layer);
  };
  var watcher = new MO(function (all) {
    var records = [];
    for (var r = 0; r < all.length; r++) if (!ourRecord(all[r])) add(records, all[r]);
    if (!records.length) return;
    pageGen++;
    if (edit && (!c(gConnected, edit.host) || !stillHere())) { finish("broken", "gone"); return; }
    if (!prep || prep.changed) return;
    if (pressing || !c(gConnected, prep.node)) { if (records.length) prep.changed = true; return; }
    for (var i = 0; i < records.length; i++) if (related(records[i], prep)) { prep.changed = true; return; }
  });
  try { c(observe, watcher, [document, { childList: true, characterData: true, subtree: true }]); } catch (e) {}
  // The page's own field or editable words (its typing, its selecting: never kept from it).
  var ownField = function (node) {
    for (var el = node && c(gType, node) === 3 ? c(gParentEl, node) : node; el && c(gType, el) === 1; el = c(gParentEl, el)) {
      var name = low(c(gLocal, el));
      if (name === "input" || name === "textarea" || name === "select" || name === "option" || c(gEditable, el)) return true;
    }
    return false;
  };
  // A link, a button, a summary or a label the words are in (a press of the page's: why a double-click there did not edit).
  var pressableOf = function (node) {
    for (var el = node && c(gType, node) === 3 ? c(gParentEl, node) : node; el && c(gType, el) === 1; el = c(gParentEl, el)) {
      var name = low(c(gLocal, el)), role = c(getAttr, el, ["role"]);
      if (has(PICK_HERE, name) || role && has(PICK_ROLES, low(role))) return true;
      if (name === "body") break;
    }
    return false;
  };
  var plainPress = function (event) { return c(gTrusted, event) && c(gButton, event) === 0 && !c(gCtrl, event) && !c(gMeta, event) && !c(gAlt, event) && !c(gShift, event); };
  var pinSnapshot = function (block, base) {
    var els = [], props = [], el, i, j, list = [];
    for (el = block; el && c(gType, el) === 1; el = c(gParentEl, el)) { add(els, el); add(props, PINNED); }
    var stack = [], node, kids = 0;
    for (node = c(gLast, block); node; node = c(gPrev, node)) add(stack, node);
    while (stack.length && kids < B.inside) {
      node = stack[stack.length - 1]; define(stack, "length", { value: stack.length - 1 });
      if (c(gType, node) !== 1) continue;
      kids++; add(els, node); add(props, INSIDE);
      for (var ch = c(gLast, node); ch; ch = c(gPrev, ch)) add(stack, ch);
    }
    for (i = 0; i < els.length; i++) {
      var style = c(computed, window, [els[i]]), values = [];
      for (j = 0; j < props[i].length; j++) add(values, c(propOf, style, [props[i][j]]));
      add(list, { el: els[i], props: props[i], values: values });
    }
    return list;
  };
  // Whether the element edited may be made a group of its own (isolation: isolate) while it is edited, nothing drawn otherwise.
  // Chrome draws the caret of an editable element in a layer of its own; what the page draws after it in its order and over its
  // box (the next cells of a table row, the next items of a flex row, the words below: one stretch of drawing) goes into a layer
  // above it, whose words lose their LCD antialiasing (grey and thin) until editing ends. A group of its own is drawn after
  // everything of the page's own flow, its caret too, so nothing comes over it (measured: 0 pixels changed where the layer made
  // 20 000 to 120 000). What that changes is only the order in which the element and what overlaps it are drawn, so it is set
  // only where nothing does: no element before it in the page's order drawn as a group or as positioned over its box, no float
  // over a box it draws, no descendant of its own z-index or blend, no table borders drawn over the backgrounds of its cell. And
  // only where Chrome draws nothing before it in a layer of its own already (a fixed or sticky element drawn among the page's
  // positioned ones, of z-index auto or 0; will-change, a 3D transform, a backdrop filter, a video, a canvas, a frame): there what
  // follows it is drawn in one layer with the page's background, words and all, LCD kept as the caret comes, and a group of its own
  // would be drawn apart from it, its own words grey (measured: cases 19 to 24 of the sample, after its sticky heading of z-index
  // auto). A sticky or fixed one of a z-index of its own (a page's header of z-index 5) is drawn after the group all the same, or
  // before it with the page's flow (below 0): the group changes nothing of it (measured: the user's report's sticky header, its
  // headings after it 0 pixels changed). Else editing goes on without it.
  var clear = function (style) {
    var bg = c(propOf, style, ["background-color"]);
    return (bg === "transparent" || test(/^rgba\\(.*,\\s*0\\)$/, bg)) && c(propOf, style, ["background-image"]) === "none";
  };
  var drawsBox = function (style) {
    if (!clear(style) || c(propOf, style, ["box-shadow"]) !== "none") return true;
    var sides = ["top", "right", "bottom", "left"];
    for (var i = 0; i < sides.length; i++) if (c(propOf, style, ["border-" + sides[i] + "-width"]) !== "0px") return true;
    return false;
  };
  var grouped = function (style) {
    var pos = c(propOf, style, ["position"]), z = c(propOf, style, ["z-index"]);
    return pos !== "static" && (z === "auto" || z === "0") || c(propOf, style, ["opacity"]) !== "1" || c(propOf, style, ["transform"]) !== "none" || c(propOf, style, ["filter"]) !== "none" || c(propOf, style, ["isolation"]) === "isolate" || c(propOf, style, ["mix-blend-mode"]) !== "normal";
  };
  // Whether Chrome draws an element in a layer of its own whatever overlaps it (what a page asks for one: will-change, a 3D
  // transform, a backdrop filter; what it draws so: video, canvas, a frame).
  var layered = function (node, s) {
    var tag = low(c(gLocal, node));
    if (tag === "video" || tag === "canvas" || tag === "iframe" || tag === "embed" || tag === "object") return true;
    var will = c(propOf, s, ["will-change"]);
    return (will !== "auto" && will !== "" && will !== "scroll-position" && will !== "contents") || test(/matrix3d|perspective/, c(propOf, s, ["transform"])) || c(propOf, s, ["perspective"]) !== "none" || (c(propOf, s, ["backdrop-filter"]) || "none") !== "none";
  };
  var meets = function (a, b) { return c(gL, a) < c(gR, b) && c(gL, b) < c(gR, a) && c(gT, a) < c(gB, b) && c(gT, b) < c(gB, a); };
  var isolable = function (host) {
    var style = c(computed, window, [host]);
    if (c(propOf, style, ["isolation"]) === "isolate") return false;
    var boxes = drawsBox(style), stack = [], node, count = 0, s, name;
    for (node = c(gLast, host); node; node = c(gPrev, node)) add(stack, node);
    while (stack.length) {
      node = stack[stack.length - 1]; define(stack, "length", { value: stack.length - 1 });
      if (c(gType, node) !== 1) continue;
      if (++count > B.inside) return false;
      s = c(computed, window, [node]);
      if (c(propOf, s, ["position"]) !== "static" && c(propOf, s, ["z-index"]) !== "auto" || c(propOf, s, ["mix-blend-mode"]) !== "normal") return false;
      if (!test(/^inline/, c(propOf, s, ["display"])) && drawsBox(s)) boxes = true;
      for (var ch = c(gLast, node); ch; ch = c(gPrev, ch)) add(stack, ch);
    }
    // A cell of a table whose borders collapse: the table draws them over its cells' backgrounds (the cell's, its row's, its group's).
    if (c(propOf, style, ["display"]) === "table-cell") {
      var up = host, collapsed = false, k;
      for (k = 0; k < 5 && up; k++, up = c(gParentEl, up)) { s = c(computed, window, [up]); name = c(propOf, s, ["display"]); if (name === "table" || name === "inline-table") { collapsed = c(propOf, s, ["border-collapse"]) === "collapse"; break; } }
      if (collapsed) for (up = host, k = 0; k < 3 && up; k++, up = c(gParentEl, up)) if (!clear(c(computed, window, [up]))) return false;
    }
    // What comes before it in the page's order (its ancestors aside): nothing drawn as a group or positioned that may come over it.
    var box = c(boxOf, host), seen = 0, root = bodyOf();
    if (!root) return false;
    stack = [];
    add(stack, root);
    while (stack.length) {
      node = stack[stack.length - 1]; define(stack, "length", { value: stack.length - 1 });
      if (node === host) return true;
      if (c(gType, node) !== 1) continue;
      if (++seen > B.before) return false;
      if (!c(contains, node, [host])) {
        s = c(computed, window, [node]);
        var pos = c(propOf, s, ["position"]);
        var zOf = c(propOf, s, ["z-index"]);
        if ((pos === "fixed" || pos === "sticky") && (zOf === "auto" || zOf === "0") || layered(node, s)) return false;
        if (grouped(s) && meets(c(boxOf, node), box)) return false;
        if (boxes && c(propOf, s, ["float"]) !== "none" && meets(c(boxOf, node), box)) return false;
      }
      for (var kid = c(gLast, node); kid; kid = c(gPrev, kid)) add(stack, kid);
    }
    return false;
  };
  // A line the page cuts short with an ellipsis (text-overflow): Chrome draws none in an element being edited, so the cut words
  // would show the moment editing starts: such a line is noted, not edited.
  var clippedOf = function (host) {
    var style = c(computed, window, [host]);
    return c(propOf, style, ["text-overflow"]) === "ellipsis" && c(gScrollW, host) > c(gClientW, host);
  };
  // The words measured: each text node of the block and of what follows it, its box (window coordinates).
  var measureOf = function (block) {
    var out = [], stack = [], node, count = 0, range = c(newRange, document);
    var push = function (n) { if (c(gType, n) === 3 && test(/\\S/, c(gText, n))) { try { c(setStart, range, [n, 0]); c(setEnd, range, [n, c(gText, n).length]); var r = c(rangeBox, range); add(out, [n, c(gL, r), c(gT, r), c(gR, r), c(gB, r)]); } catch (e) {} } };
    var walk = function (root) {
      add(stack, root);
      while (stack.length && count < B.measured) {
        node = stack[stack.length - 1]; define(stack, "length", { value: stack.length - 1 });
        count++;
        push(node);
        for (var ch = c(gLast, node); ch; ch = c(gPrev, ch)) add(stack, ch);
      }
    };
    walk(block);
    for (var up = block; up && up !== c(gBody, document); up = c(gParentEl, up)) { var next = c(gNext, up); while (next && c(gType, next) !== 1 && c(gType, next) !== 3) next = c(gNext, next); if (next) { walk(next); break; } }
    return out;
  };
  var sameMeasure = function (a) {
    var range = c(newRange, document);
    for (var i = 0; i < a.length; i++) {
      var m = a[i];
      if (!c(gConnected, m[0])) return false;
      try { c(setStart, range, [m[0], 0]); c(setEnd, range, [m[0], c(gText, m[0]).length]); } catch (e) { return false; }
      var r = c(rangeBox, range);
      if (c(gL, r) !== m[1] || c(gT, r) !== m[2] || c(gR, r) !== m[3] || c(gB, r) !== m[4]) return false;
    }
    return true;
  };
  c(on, window, ["mousedown", function (event) {
    var x = c(gX, event), y = c(gY, event);
    if (edit) {
      // A press while editing: in the words that may change, the caret's (the page hears nothing of it); elsewhere, save first.
      var target = c(gTarget, event);
      if (target && (target === edit.host || c(contains, edit.host, [target]))) {
        c(stopNow, event);
        var at = caretAt(x, y);
        if (!at || !inRun(at.node)) { c(cancelEvent, event); finish("save", "press"); }
        return;
      }
      finish("save", "press");
      return;
    }
    pressed(event, false);
  }, true]);
  // A press not while editing: outside picking (the window's own listener above), or while the reader picks (inPick, the
  // picker's: hi-pick, D21). Its first asks whether the words under it edit.
  var pressed = function (event, inPick, count) {
    var x = c(gX, event), y = c(gY, event), detail = inPick ? count : c(gDetail, event);
    if (!plainPress(event) || !port || dead || picking && !inPick) { prep = null; return; }
    if (detail >= 2) {
      // A page whose own script ran first (D30): said at the double-click; while picking, there too.
      if (!FIRST || inPick || detail > 2) return;
      // 83 of the user's 2026-12-18: a double-click selects no word (it is editing's). On the words pressed first, the page's second
      // click kept from it too (a link's, a button's: the first was the page's, D21's outside annotating); elsewhere on words (the page's
      // own fields aside) only no word selected.
      var again = pressAt(x, y);
      if (prep && again && again.node === prep.node && !prep.changed) { c(cancelEvent, event); prep.kept = true; }
      else if (wordsUnder(x, y) && !ownField(c(gTarget, event))) c(cancelEvent, event);
      return;
    }
    prep = null;
    if (!FIRST || !stillHere()) return;
    var t0 = nowMs(), found = pressAt(x, y, inPick);
    if (!found) return;
    var list = [], read = treeOf(found.base, list), m = readPage();
    var n = numberOf(list, found.node);
    if (n < 0) return;
    var parent = c(gParentEl, found.node), texts = 0;
    for (var ch = c(gFirst, parent); ch && ch !== found.node; ch = c(gNext, ch)) if (c(gType, ch) === 3) texts++;
    var id = ++serial;
    prep = rec({ id: id, node: found.node, offset: found.offset, base: found.base, block: found.block, list: list, cut: read.cut, changed: false, ok: null, t0: t0, kept: false,
      pins: null, measure: null, boxes: null, clipped: false, isolate: false, answered: 0, mode: null, texts: null, tops: null, parent: null, pick: Boolean(inPick) });
    var start = startOf(found.node);
    tell(rec({ type: "ask", id: id, tree: read.tree, cut: read.cut, at: n, offset: found.offset, start: start, path: pathOf(parent), text: texts, gen: m.gen, page: m.sent ? null : m.text }));
    m.sent = true;
    prep.pins = pinSnapshot(found.block, found.base);
    prep.measure = measureOf(found.block);
    prep.boxes = rectsOfText(found.node, 0, c(gText, found.node).length);
    prep.clipped = clippedOf(found.block);
    prep.isolate = !prep.clipped && isolable(found.block);
  };
  c(on, window, ["click", function (event) {
    if (edit || !c(gTrusted, event) || c(gDetail, event) !== 2 || !prep || !prep.kept || prep.pick) return;
    c(cancelEvent, event); c(stopNow, event);
  }, true]);
  // The double-click (83 of the user's 2026-12-18): no word selected, ever (the second press kept from it, above); words that edit
  // get the caret where it was (and the flash), any others none, and why is said.
  c(on, window, ["dblclick", function (event) {
    if (edit || picking || !plainPress(event) || !port || dead) return;
    var p = prep, x = c(gX, event), y = c(gY, event);
    if (!FIRST) { if (wordsUnder(x, y)) tell({ type: "refused", id: 0, reason: "first" }); return; }
    if (!p || p.pick) { prep = null; if (wordsUnder(x, y) && !ownField(c(gTarget, event))) tell(rec({ type: "refused", id: 0, reason: pressableOf(c(gTarget, event)) ? "press" : "here" })); return; }
    var at = pressAt(x, y);
    // The page changed the words pressed, or moved them, between the presses (D32; a link into the page, a fold its first press
    // opened: "press"): why not said.
    var moved = Boolean(at) && at.node === p.node && (p.changed || toJSON(rectsOfText(p.node, 0, c(gText, p.node).length)) !== toJSON(p.boxes));
    if (!at || at.node !== p.node || moved) { prep = null; if (p.ok !== false && (moved || wordsUnder(x, y))) tell(rec({ type: "refused", id: p.id, reason: pressableOf(p.node) ? "press" : "moved" })); return; }
    // A line cut short by an ellipsis: why not said.
    if (p.clipped) { prep = null; if (p.ok !== false) tell(rec({ type: "refused", id: p.id, reason: "clipped" })); else tell(rec({ type: "refused", id: p.id })); return; }
    if (p.ok === true) { c(cancelEvent, event); c(stopNow, event); enter(p, at, nowMs()); return; }
    if (p.ok === false) { prep = null; tell({ type: "refused", id: p.id }); return; }
    // Not answered yet: the caret only once it is (D11), why said past the wait.
    c(cancelEvent, event); c(stopNow, event);
    wantP = p; wantAt = at;
    c(stopLater, window, [wantTimer]);
    wantTimer = c(later, window, [function () { if (prep === p && wantP === p) { prep = null; wantP = null; wantAt = null; tell({ type: "slow", id: p.id }); } }, B.wait]);
  }, true]);
  // ---------- a double-click while the reader picks (hi-pick, D21) ----------
  // The picker's hands (web-pick-frame.mjs: quiet, elementOf), given with each press and double-click it hands over.
  var hands = null;
  // The picker's press is a pointerdown (its mouse events never come): which of a run it is, counted there.
  var pickPress = function (event, given, count) {
    if (given) hands = given;
    if (edit) return;
    pressed(event, true, count === count && count > 0 ? count : 1);
  };
  // Words under (x, y) at all (a text node's, not white space): a double-click on them that does not edit is said why.
  var wordsUnder = function (x, y) {
    var at = caretAt(x, y);
    if (!at || !at.node || c(gType, at.node) !== 3 || !test(/\\S/, c(gText, at.node))) return false;
    var rects = rectsOfText(at.node, 0, c(gText, at.node).length);
    for (var i = 0; i < rects.length; i++) if (x >= rects[i][0] - 1 && x <= rects[i][2] + 1 && y >= rects[i][1] - 1 && y <= rects[i][3] + 1) return true;
    return false;
  };
  var pickRefused = function (id, reason) { tell(rec({ type: "refused", id: id, reason: reason, pick: true })); };
  // Its words edit: the caret where it was (enter, the picker quiet as the caret comes); else picking stays as it was, the pick with it, and
  // why is said. Never a word selected (the picker's presses are no selection's), never the browser's own double-click.
  var pickDouble = function (event, given) {
    if (given) hands = given;
    if (edit || !c(gTrusted, event) || !plainPress(event) || !port || dead) return;
    var p = prep, x = c(gX, event), y = c(gY, event);
    if (!FIRST) { pickRefused(0, "first"); return; }
    var at = pressAt(x, y, true);
    if (!p || !p.pick) { if (wordsUnder(x, y)) pickRefused(0, "here"); return; }
    var moved = Boolean(at) && at.node === p.node && (p.changed || toJSON(rectsOfText(p.node, 0, c(gText, p.node).length)) !== toJSON(p.boxes));
    if (!at || at.node !== p.node || moved) { prep = null; if (moved) pickRefused(p.id, "moved"); else if (wordsUnder(x, y)) pickRefused(0, "here"); return; }
    if (p.clipped) { prep = null; pickRefused(p.id, p.ok !== false ? "clipped" : null); return; }
    if (p.ok === true) { enter(p, at, nowMs()); return; }
    if (p.ok === false) { prep = null; pickRefused(p.id, null); return; }
    wantP = p; wantAt = at;
    c(stopLater, window, [wantTimer]);
    wantTimer = c(later, window, [function () { if (prep === p && wantP === p) { prep = null; wantP = null; wantAt = null; tell(rec({ type: "slow", id: p.id, pick: true })); } }, B.wait]);
  };
  // ---------- editing ----------
  var observer = new MO(function (records) {
    // Records the reader's input took (the input listener's takeRecords) never come here: these are the page's.
    if (!edit) return;
    for (var i = 0; i < records.length; i++) {
      var type = c(gMType, records[i]);
      if (type === "characterData" || type === "childList") { finish("broken", "page"); return; }
    }
  });
  var inRun = function (node) {
    if (!edit || !node) return false;
    if (edit.mode === "node") return node === edit.texts[0];
    for (var i = 0; i < edit.tops.length; i++) if (node === edit.tops[i] || c(contains, edit.tops[i], [node])) return true;
    return false;
  };
  var inRegion = function (node, offset) {
    if (inRun(node)) return true;
    if (edit && edit.mode === "run" && node === edit.parent) { var i = 0, ch; for (ch = c(gFirst, node); ch && i < offset; ch = c(gNext, ch)) i++; var before = ch ? c(gPrev, ch) : c(gLast, node); return inRun(ch) || inRun(before); }
    return false;
  };
  var unpin = function (e) {
    for (var i = e.pinned.length - 1; i >= 0; i--) {
      var p = e.pinned[i], style = c(gStyle, p.el);
      if (p.value) c(setProp, style, [p.prop, p.value, p.prio]); else c(removeProp, style, [p.prop]);
    }
    for (i = 0; i < e.styled.length; i++) if (!c(getAttr, e.styled[i], ["style"])) c(removeAttr, e.styled[i], ["style"]);
  };
  var enter = function (p, at, t1) {
    prep = null;
    if (!stillHere() || !c(gConnected, p.node)) return;
    var host = p.block, pinned = [], styled = [], before = c(docAnims, document) || [], i, j;
    var e = rec({ id: p.id, host: host, node: p.node, pinned: pinned, styled: styled, mode: p.mode, texts: p.texts, tops: p.tops, parent: p.parent, list: p.list, cut: p.cut, numbers: numbering(p.list), snap: null, start: t1, typed: false, hadEditable: null, added: null, manual: false });
    // The nodes as they are (what Esc and a save put back), their words.
    e.snap = snapOf(e);
    var hadEditable = c(getAttr, host, ["contenteditable"]);
    c(setAttr, host, ["contenteditable", "true"]);
    var after = c(docAnims, document) || [];
    for (i = 0; i < after.length; i++) { var old = false; for (j = 0; j < before.length; j++) if (before[j] === after[i]) { old = true; break; } if (!old) try { c(cancelAnim, after[i]); } catch (x) {} }
    var pin = function (el, prop, value) {
      var style = c(gStyle, el);
      if (!c(getAttr, el, ["style"])) add(styled, el);
      add(pinned, { el: el, prop: prop, value: c(propOf, style, [prop]), prio: c(prioOf, style, [prop]) });
      c(setProp, style, [prop, value, "important"]);
    };
    var focusIt = function () { try { c(focusEl, host, [{ preventScroll: true }]); } catch (x) {} };
    // A group of its own while it is edited (isolable: the words after it keep their LCD antialiasing), set before the caret is.
    if (p.isolate) pin(host, "isolation", "isolate");
    focusIt();
    after = c(docAnims, document) || [];
    for (i = 0; i < after.length; i++) { var was = false; for (j = 0; j < before.length; j++) if (before[j] === after[i]) { was = true; break; } if (!was) try { c(cancelAnim, after[i]); } catch (x) {} }
    for (i = 0; i < p.pins.length; i++) {
      var s = p.pins[i], now = c(computed, window, [s.el]), changed = false;
      for (j = 0; j < s.props.length; j++) {
        var v = c(propOf, now, [s.props[j]]);
        if (v !== s.values[j]) { pin(s.el, s.props[j], s.values[j]); changed = true; }
      }
      if (changed) pin(s.el, "transition", "none");
      if (s.el === host && c(propOf, now, ["user-select"]) === "none") pin(host, "user-select", "text");
    }
    c(takeRecords, watcher);
    if (!sameMeasure(p.measure)) {
      unpin(e);
      if (hadEditable === null) c(removeAttr, host, ["contenteditable"]); else c(setAttr, host, ["contenteditable", hadEditable]);
      try { c(focusEl, bodyOf(), [{ preventScroll: true }]); } catch (x) {}
      c(takeRecords, watcher);
      if (p.pick) { pickRefused(p.id, "shift"); return; }
      tell({ type: "refused", id: p.id, reason: "shift" });
      return;
    }
    // The caret where the double-click was, and the flash there (83 of the user's 2026-12-18).
    var sel = c(selectionOf, window);
    try { c(collapseSel, sel, [at.node, at.offset]); } catch (x) {}
    flashCaret(at);
    e.hadEditable = hadEditable;
    edit = e;
    c(observe, observer, [host, { childList: true, characterData: true, subtree: true }]);
    // From picking (D21): the picker quiet in this very task, the host told with the edit begun (it ends picking, the pill and the
    // pick's box going in the task that hears it).
    if (p.pick) { picking = false; if (hands) try { hands.quiet(); } catch (x) {} }
    tell({ type: "entered", id: p.id, ms: nowMs() - t1, asked: p.answered ? p.answered - p.t0 : -1, pinned: pinned.length, pick: p.pick === true });
    linkEl = null;
    linkNow();
  };
  // The flash where the caret comes (the notes' layer draws it): a character's box beside it, its edge the caret's place.
  var flashCaret = function (at) {
    var hands = notesHands();
    if (!hands) return;
    try {
      var len = c(gText, at.node).length, before = at.offset > 0 && (at.offset >= len || test(/\\s/, c(cut, c(gText, at.node), [at.offset, at.offset + 1])));
      var from = before ? at.offset - 1 : at.offset, boxes = rectsOfText(at.node, from, mathMin(len, from + 1));
      if (!boxes.length) return;
      var box = boxes[boxes.length - 1];
      hands.flash(before ? box[2] : box[0], box[1], box[3] - box[1]);
    } catch (x) {}
  };
  // The link the caret is in while words are edited (hi-pick, 80 of the user's 2026-12-18: its address in a line under it, the
  // host's): said as a pick of its own (an element's anchor, its box) each time the caret goes into another, { id: 0 } out of one;
  // again a moment after a scroll (its box moved).
  var linkEl = null, linkTimer = 0;
  var linkOf = function (node) {
    for (var el = node && c(gType, node) === 3 ? c(gParentEl, node) : node; el && c(gType, el) === 1; el = c(gParentEl, el)) {
      var name = low(c(gLocal, el));
      if (name === "a" && c(gNs, el) === XHTML && c(hasAttr, el, ["href"])) return el;
      if (name === "body") break;
    }
    return null;
  };
  var sayLink = function (el, extra) {
    var hands = notesHands(), message = null;
    if (el && hands) try { message = hands.own(el); } catch (x) { message = null; }
    if (!message) message = rec({ id: 0 });
    message.type = "link";
    if (extra) message.again = extra;
    tell(message);
  };
  var linkNow = function () {
    var sel = c(selectionOf, window), node = edit && sel && c(gCount, sel) ? c(gFocusN, sel) : null;
    var el = node ? linkOf(node) : null;
    if (el === linkEl) return;
    linkEl = el;
    sayLink(el, 0);
  };
  c(on, window, ["scroll", function () {
    if (!edit || !linkEl) return;
    c(stopLater, window, [linkTimer]);
    linkTimer = c(later, window, [function () { if (edit && linkEl) sayLink(linkEl, 0); }, 160]);
  }, { capture: true, passive: true }]);
  // Every node of the run (its texts, its elements: their place in their parent) and each text's words.
  var snapOf = function (e) {
    var out = [], i, n;
    for (i = 0; i < e.list.length; i++) {
      n = e.list[i];
      if (!n) continue;
      add(out, { node: n, parent: c(gParent, n), next: c(gNext, n), text: c(gType, n) === 3 ? c(gText, n) : null });
    }
    return out;
  };
  // The run's nodes as they stand now: the host matches them to the structure ([number of a node of the snapshot or -1,
  // kind 0 text | 1 element | 2 other, words or tag, children]).
  var nowOf = function (e) {
    var walk = function (node) {
      var out = [], ch;
      for (ch = c(gFirst, node); ch; ch = c(gNext, ch)) {
        var type = c(gType, ch), n = numberIn(e.numbers, ch);
        if (type === 3) add(out, [n, 0, c(gText, ch)]);
        else if (type === 1) add(out, [n, 1, low(c(gLocal, ch)), walk(ch)]);
        else add(out, [n, 2]);
      }
      return out;
    };
    if (e.mode === "node") return [[numberIn(e.numbers, e.texts[0]), 0, c(gText, e.texts[0])]];
    return walk(e.parent);
  };
  // The nodes put back where they were (those of \`drop\` not), each text the words of \`words\` (number -> words), or its own.
  // What the browser added while editing (a <br> it put in an emptied block, a <span> or <font> of its own) goes too: the nodes
  // that were not there, among the children of the element round the words and of their inline elements (each listed whole by
  // treeOf, unless it was cut short), found as editing ends (addedOf), so that nothing the page adds after is touched.
  var addedOf = function (e) {
    var out = [], i, n, ch;
    if (e.cut) return out;
    for (i = 0; i < e.list.length; i++) {
      n = e.list[i];
      if (!n || c(gType, n) !== 1 || i > 0 && !inline(n) || !c(gConnected, n)) continue;
      for (ch = c(gFirst, n); ch; ch = c(gNext, ch)) if (numberIn(e.numbers, ch) < 0) add(out, [ch, n]);
    }
    return out;
  };
  var restore = function (e, drop, words) {
    var snap = e.snap, i, s, gone = bare(null), byNumber = bare(null);
    for (i = 0; drop && i < drop.length; i++) gone[drop[i]] = true;
    for (i = 0; i < snap.length; i++) byNumber[numberIn(e.numbers, snap[i].node)] = snap[i];
    // The node a node was before, those dropped passed over (the text before a link dropped goes before what came after it).
    var nextOf = function (entry) {
      var next = entry.next, k = 0, n;
      while (next && gone[(n = numberIn(e.numbers, next))] && k++ < snap.length) next = has(byNumber, n) ? byNumber[n].next : null;
      return next;
    };
    for (i = 0; e.added && i < e.added.length; i++) if (c(gParent, e.added[i][0]) === e.added[i][1]) try { c(removeChild, e.added[i][1], [e.added[i][0]]); } catch (x) {}
    e.added = null;
    for (i = snap.length - 1; i >= 0; i--) {
      s = snap[i];
      var n = numberIn(e.numbers, s.node);
      if (gone[n]) { if (c(gParent, s.node)) c(removeChild, c(gParent, s.node), [s.node]); continue; }
      var next = nextOf(s);
      if (s.parent && (c(gParent, s.node) !== s.parent || c(gNext, s.node) !== next)) {
        try { c(insertBefore, s.parent, [s.node, next && c(gParent, next) === s.parent ? next : null]); } catch (x) {}
      }
      if (s.text !== null) {
        var want = words && has(words, Str(n)) ? words[n] : s.text;
        if (c(gText, s.node) !== want) c(sText, s.node, [want]);
      }
    }
  };
  var leave = function (e) {
    c(disconnect, observer);
    unpin(e);
    if (e.hadEditable === null) c(removeAttr, e.host, ["contenteditable"]); else c(setAttr, e.host, ["contenteditable", e.hadEditable]);
    c(takeRecords, watcher);
  };
  // The one way editing ends: "save" (the words handed to the host), "abandon" (put back), "broken" (the page changed them: left as they are).
  var finish = function (how, why) {
    var e = edit;
    if (!e) return;
    edit = null;
    linkEl = null;
    var words = nowOf(e);
    c(takeRecords, observer);
    if (how !== "broken") e.added = addedOf(e);
    if (how === "abandon") restore(e, null, null);
    leave(e);
    var sel = c(selectionOf, window);
    if (how !== "broken") try { if (c(gActive, document) === e.host) c(clearSel, sel); } catch (x) {}
    lastEnd = e;
    tell({ type: how === "save" ? "words" : how, id: e.id, why: why, now: words });
  };
  // A page change while saving: the host's answer applied only where the nodes are still there.
  // A field of the host's message, its own alone (one it lacks never read off Object.prototype, where a page may have put a getter).
  var field = function (message, name) { return has(message, name) ? message[name] : undefined; };
  var listOf = function (value) { return value && typeof value === "object" && has(value, "length") ? value : []; };
  var heardHost = function (message) {
    if (!message || typeof message !== "object") return;
    var type = field(message, "type"), id = field(message, "id");
    // The page written anew (document.open(): this part's listeners gone): words being edited end, handed over to be offered.
    if (!stillHere()) { if (edit) finish("broken", "dead"); tell(rec({ type: "dead" })); return; }
    if (type === "ping") { tell(rec({ type: "pong" })); return; }
    if (type === "mode") { picking = field(message, "picking") === true; if (picking && edit) finish("save", "pick"); return; }
    if (type === "answer") {
      var p = prep;
      if (!p || p.id !== id) return;
      p.ok = field(message, "editable") === true;
      p.answered = nowMs();
      if (p.ok) {
        var texts = listOf(field(message, "texts")), tops = listOf(field(message, "tops")), node;
        p.mode = field(message, "mode") === "run" ? "run" : "node";
        p.texts = []; p.tops = [];
        for (var i = 0; i < texts.length; i++) if ((node = nth(p.list, texts[i]))) add(p.texts, node);
        for (i = 0; i < tops.length; i++) if ((node = nth(p.list, tops[i]))) add(p.tops, node);
        p.parent = nth(p.list, field(message, "parent"));
        if (!p.texts.length || p.mode === "run" && (!p.tops.length || !p.parent)) p.ok = false;
      }
      if (wantP === p) {
        c(stopLater, window, [wantTimer]);
        var want = wantAt;
        wantP = null; wantAt = null;
        if (p.ok && !p.changed && !p.clipped) enter(p, want, nowMs());
        else if (p.pick) { prep = null; pickRefused(p.id, p.clipped && p.ok ? "clipped" : p.changed ? "moved" : null); }
        else { prep = null; tell(rec({ type: "refused", id: p.id, reason: p.clipped && p.ok ? "clipped" : p.changed && pressableOf(p.node) ? "press" : null })); }
      }
      return;
    }
    // A picture's or a link's address written (hi-pick, D34): put in place on the element picked (its pick's id), where it is still
    // the one picked and still has the address written over; the page not loaded again (its scripts, its scroll as they are).
    if (type === "attr") {
      var nh = notesHands(), el = nh ? nh.elementOf(field(message, "pick")) : null, name = field(message, "name"), value = field(message, "value"), was = field(message, "before");
      var fits = Boolean(el) && c(gNs, el) === XHTML && typeof value === "string" && typeof was === "string" && (name === "src" && low(c(gLocal, el)) === "img" || name === "href" && low(c(gLocal, el)) === "a");
      if (fits && c(getAttr, el, [name]) === was) { c(setAttr, el, [name, value]); c(takeRecords, watcher); if (hands) try { hands.fresh(field(message, "pick")); } catch (x) {} tell(rec({ type: "attr-set", pick: field(message, "pick"), ok: true })); }
      else tell(rec({ type: "attr-set", pick: field(message, "pick"), ok: false }));
      return;
    }
    // The link of a pick said again (its words may have changed since: the host asks the file by them as they are now).
    if (type === "describe") { var nh2 = notesHands(), again = field(message, "pick"), one = nh2 ? nh2.elementOf(again) : null; sayLink(one, typeof again === "number" ? again : 0); return; }
    if (type === "save" && edit && edit.id === id) { finish("save", "host"); return; }
    if (type === "abandon" && edit && edit.id === id) { finish("abandon", "host"); return; }
    var e = lastEnd, drop = listOf(field(message, "drop")), words = field(message, "words");
    if (!words || typeof words !== "object") words = bare(null);
    if (!e || e.id !== id) return;
    if (type === "saved") { restore(e, drop, words); if (drop.length) { for (var j = 0; j < e.snap.length; j++) if (e.snap[j].parent && c(gConnected, e.snap[j].parent)) c(normalize, e.snap[j].parent); } e.snap = snapOf(e); c(takeRecords, watcher); tell({ type: "shown", id: e.id }); }
    else if (type === "revert") { restore(e, null, null); c(takeRecords, watcher); tell({ type: "shown", id: e.id }); }
    else if (type === "set") { restore(e, null, words); e.snap = snapOf(e); c(takeRecords, watcher); tell({ type: "shown", id: e.id }); }
  };

  // ---------- keys, input and the rest while editing ----------
  // Shift+Enter where line breaks are kept (D13): a plain \\n put into the text at the caret by hand, since in a <pre> Chrome's
  // insertText and insertLineBreak both put in a <br> (its own place and words: the reader's, the observer told so).
  var lineBreak = function () {
    var sel = c(selectionOf, window);
    if (!edit || !sel || !c(gCount, sel)) return;
    if (!c(gCollapsed, sel)) try { c(execCommand, document, ["delete", false]); } catch (x) {}
    var node = c(gFocusN, sel), at = c(gFocusO, sel);
    if (!node || c(gType, node) !== 3 || !inRun(node)) return;
    var words = c(gText, node);
    c(sText, node, [c(cut, words, [0, at]) + "\\n" + c(cut, words, [at])]);
    c(takeRecords, observer);
    try { c(collapseSel, sel, [node, at + 1]); } catch (x) {}
    edit.manual = true;
    if (!edit.typed) { edit.typed = true; tell({ type: "typed", id: edit.id }); }
  };
  var typedHere = function (words) {
    var sel = c(selectionOf, window);
    if (!edit || !words || !sel || !c(gCount, sel) || !c(gCollapsed, sel)) return;
    var node = c(gFocusN, sel), at = c(gFocusO, sel);
    if (!node || c(gType, node) !== 3 || !inRegion(node, at)) return;
    var text = c(gText, node);
    c(sText, node, [c(cut, text, [0, at]) + words + c(cut, text, [at])]);
    c(takeRecords, observer);
    try { c(collapseSel, sel, [node, at + words.length]); } catch (x) {}
    edit.manual = true;
    if (!edit.typed) { edit.typed = true; tell({ type: "typed", id: edit.id }); }
  };
  var KEEP_CTRL = { z: 1, y: 1, s: 1, a: 1, b: 1, i: 1, u: 1, c: 1, x: 1, v: 1, enter: 1 };
  var preLike = function () { var w = c(propOf, c(computed, window, [edit.host]), ["white-space-collapse"]); return w === "preserve" || w === "preserve-breaks" || w === "break-spaces"; };
  // The words edited are a button's or a summary's (their element, or one round them up to the element edited).
  var pressable = function () {
    var sel = c(selectionOf, window), node = sel && c(gCount, sel) ? c(gFocusN, sel) : null;
    for (var el = node && c(gType, node) === 3 ? c(gParentEl, node) : node; el; el = c(gParentEl, el)) {
      var n = low(c(gLocal, el));
      if (n === "button" || n === "summary") return true;
      if (el === edit.host) break;
    }
    return false;
  };
  var unchanged = function () { if (!edit) return true; var s = edit.snap; for (var i = 0; i < s.length; i++) if (s[i].text !== null && (c(gText, s[i].node) !== s[i].text || c(gParent, s[i].node) !== s[i].parent)) return false; return true; };
  var guard = function (type, handle) {
    c(on, window, [type, function (event) {
      if (!edit) return;
      var target = c(gTarget, event);
      if (type !== "selectionchange" && target !== window && target !== document && !(target === edit.host || (target && c(gType, target) && c(contains, edit.host, [target])))) {
        if (type === "focusin" || type === "keydown") { if (type === "focusin") finish("save", "focus"); }
        return;
      }
      if (handle) handle(event);
      c(stopNow, event);
    }, true]);
  };
  guard("keydown", function (event) {
    var key = Str(c(gKey, event)), lower = low(key), ctrl = c(gKCtrl, event) || c(gKMeta, event);
    if (c(gComposing, event) || key === "Process") return;
    if (key === "Escape") { c(cancelEvent, event); finish("abandon", "esc"); return; }
    if (key === "Enter") {
      if (c(gRepeat, event)) { c(cancelEvent, event); return; }
      c(cancelEvent, event);
      if (c(gKShift, event) && !ctrl) { if (preLike()) lineBreak(); return; }
      finish("save", "enter");
      return;
    }
    if (ctrl && lower === "s") { c(cancelEvent, event); finish("save", "keys"); return; }
    // A space in a button's or a summary's words (D21's measure: Chrome presses the button, opens the details, types none): typed.
    if (key === " " && !ctrl && !c(gKAlt, event) && pressable()) { c(cancelEvent, event); try { c(execCommand, document, ["insertText", false, " "]); } catch (x) {} return; }
    if (ctrl && (lower === "b" || lower === "i" || lower === "u")) { c(cancelEvent, event); return; }
    // Alt+Left/Right (D33): on macOS Option moves the caret by words (the browser's own); elsewhere no word of the text, but the
    // browser's back and forward: kept from it while words are edited.
    if (!MAC && c(gKAlt, event) && !ctrl && (key === "ArrowLeft" || key === "ArrowRight")) { c(cancelEvent, event); return; }
    if (ctrl && lower === "z" && !c(gKShift, event) && unchanged()) { c(cancelEvent, event); var e = edit; finish("abandon", "undo"); tell({ type: "undo-key", id: e.id }); return; }
    if (ctrl && !has(KEEP_CTRL, lower)) send({ type: "key", key: key, code: c(gCode, event), ctrlKey: c(gKCtrl, event), metaKey: c(gKMeta, event), altKey: c(gKAlt, event), shiftKey: c(gKShift, event) });
  });
  guard("keyup"); guard("keypress");
  var ALLOW = { insertText: 1, insertReplacementText: 1, insertCompositionText: 1, deleteByCut: 1, historyRedo: 1 };
  guard("beforeinput", function (event) {
    var type = Str(c(gInputType, event));
    var ok = has(ALLOW, type) || c(cut, type, [0, 6]) === "delete" || type === "historyUndo" && !unchanged();
    // After a line break put in by hand (lineBreak) the browser's own undo would undo at places that moved: none from then on.
    if (edit.manual && (type === "historyUndo" || type === "historyRedo")) ok = false;
    var outside = false;
    if (ok && type !== "insertCompositionText") {
      var ranges = c(targetRanges, event) || [];
      for (var i = 0; i < ranges.length; i++) if (!inRegion(c(gSC, ranges[i]), c(gSO, ranges[i])) || !inRegion(c(gEC, ranges[i]), c(gEO, ranges[i]))) { ok = false; outside = true; }
    }
    if (!ok) c(cancelEvent, event);
    // Words typed at the start of the text that may change, the browser putting them in the inline element before it (its target
    // range there): put in that text by hand, the caret after them (the browser's own undo none from then on, as after lineBreak).
    if (outside && type === "insertText") typedHere(Str(c(gIData, event) || ""));
  });
  guard("input", function () { c(takeRecords, observer); edit.typed = true; tell({ type: "typed", id: edit.id }); });
  guard("compositionstart", function () { clamp(); }); guard("compositionupdate"); guard("compositionend", function () { c(takeRecords, observer); clamp(); });
  guard("paste", function (event) {
    c(cancelEvent, event);
    var data = c(gClip, event), text = data ? c(getData, data, ["text/plain"]) : "";
    text = c(strReplace, Str(text), [/\\r\\n?/g, "\\n"]);
    if (!preLike()) text = c(strReplace, text, [/\\n+/g, " "]);
    // In a <pre> Chrome makes each \\n of insertText a <br> or a <div>: the lines typed one by one, a plain \\n put between.
    var from = 0, i;
    for (i = 0; i <= text.length; i++) {
      if (i < text.length && c(charAt, text, [i]) !== 10) continue;
      if (i > from) c(execCommand, document, ["insertText", false, c(cut, text, [from, i])]);
      if (i < text.length) lineBreak();
      from = i + 1;
    }
  });
  guard("copy"); guard("cut");
  guard("drop", function (event) { c(cancelEvent, event); }); guard("dragover", function (event) { c(cancelEvent, event); });
  guard("focusin"); guard("focusout", function () { c(later, window, [function () { if (edit && c(gActive, document) !== edit.host && !c(contains, edit.host, [c(gActive, document)])) { if (c(hasFocusOf, document)) finish("save", "focus"); } }, 0]); });
  guard("click", function (event) {
    var t = c(gTarget, event);
    // Up to the element edited and that one too (a button's or a summary's own words edited: D21, hi-pick).
    for (var el = t; el; el = el === edit.host ? null : c(gParentEl, el)) { var n = low(c(gLocal, el)); if (n === "a" || n === "button" || n === "summary" || n === "label" || n === "input" || n === "select") { c(cancelEvent, event); break; } }
  });
  guard("dblclick"); guard("mouseup"); guard("auxclick");
  // The selection kept inside the words that may change (D35).
  var clamp = function () {
    if (!edit) return;
    var sel = c(selectionOf, window);
    if (!sel || !c(gCount, sel)) return;
    var a = c(gAnchorN, sel), f = c(gFocusN, sel);
    if (inRegion(a, c(gAnchorO, sel)) && inRegion(f, c(gFocusO, sel))) return;
    var first = edit.texts[0], last = edit.texts[edit.texts.length - 1];
    var after = f && (c(compare, f, [last]) & 2);
    try { if (after) c(collapseSel, sel, [last, c(gText, last).length]); else c(collapseSel, sel, [first, 0]); } catch (x) {}
  };
  c(on, document, ["selectionchange", function (event) { if (!edit) return; clamp(); linkNow(); c(stopNow, event); }, true]);
  c(on, window, ["blur", function () { if (edit) tell({ type: "blur", id: edit.id }); }]);
  c(on, window, ["pagehide", function () { if (edit) finish("save", "leave"); }]);
  return { editing: function () { return Boolean(edit); }, pickPress: pickPress, pickDouble: pickDouble,
    gesture: function (data) { tell({ type: "gesture", data: data }); } };
  } catch (e) { return { editing: function () { return false; } }; }
  })();
`;
}
