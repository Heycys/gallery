import { LOCATE_LIMITS, WEB_ELEMENT_ATTRS, locateText, samePath, webAlign, webAround, webAttrValue, webElementPath, webElementWords, webHint, webLeftOver, webMark, webWordsRelation } from "../shared/web-locate.mjs";
import { RETEXT_MOST, SELECT_WHOLE_MOST, TEXT_LINES, TEXT_SKIPPED, WEB_ELEMENT_LIMITS, WEB_NOTE_LIMITS, webGlyphs } from "../shared/web-notes.mjs";
import { RUN_BOUNDS, runHidden, webRun } from "../shared/web-run.mjs";
import { framePicker } from "./web-pick-frame.mjs";
import { Z } from "../shared/layers.mjs";

// The frame's part of a plain page's 批注 (MF-12; docs/folders.md "Notes on a plain page"): put into the frame's script
// (./content-source.mjs frameScript), in the frame's own top page alone. It reads the page's words as they stand (its DOM, the
// scripts' words too: TEXT_SKIPPED and TEXT_LINES of ../shared/web-notes.mjs, the file's reading's own), and says to the host:
//   select { quote, prefix, suffix, hint, rects, view, whole?, run?, done? }   what the reader selected while 批注 is on (hi-pick: never
//                                                   otherwise; `done` at the end of a drag over words: the note's words) (its words, the CONTEXT characters of
//                                                   each side as a note keeps them: webAround, the hint of where they are
//                                                   among the page's words: webHint and the element's path, W2; where it
//                                                   stands in the frame's view; `whole` the words of the one text it is in,
//                                                   W3, SELECT_WHOLE_MOST at most: the 改字 card says where the page shows
//                                                   them otherwise than the file has them; `run` the paragraph its first
//                                                   words stand in, W4b: ../shared/web-run.mjs webRun's signature, marks and
//                                                   words, whether the page shows it as the file has it), { quote: "" } once nothing is, or
//                                                   Esc is pressed; at most every 120 ms, at each change of the selection and
//                                                   as it moves (the page scrolls); a selection longer than QUOTE_MOST, or of
//                                                   no words, is none
//   places { gen, view, places: [[key, at, rects, state, count]] }   where each anchor the host told it (find) is now, by
//                                                   ../shared/web-locate.mjs locateText in the page's words as they stand
//                                                   (the hint's place and path only where the host says it was taken on
//                                                   this version): `state` "found", "moved" (edited) or "ambiguous" (`count`
//                                                   places it cannot tell apart, its rects none: drawn nowhere), `at` where
//                                                   it starts in them (page order); those lost left out. Again as the page
//                                                   scrolls, changes size or changes (a mutation: its words read again), at
//                                                   most every 60 to 250 ms, and once a second, each time only when it changed
//   candidates { gen, list: [[key, [[at, rects, prefix, suffix, quote, hint]…]]] }   for those ambiguous, each place they could
//                                                   be at (20 at most), for a moved one the place it is at: its words there,
//                                                   their context and hint as a note made there would keep them (the reader's
//                                                   pick moves the note to it), where it stands; with each places that changed
//   picture { …a pick's }                           a picture double-clicked (换图, hi-pick: the host's file picker)
//   scrolling, scrolled                             a scroll began, and stopped a moment ago (the host's cards put away meanwhile)
//   bubble { key, rect, on | press }                the pointer over a note's bubble or off it, or a press on it (the layer, above)
//   hit { key }                                     a plain press on an anchor's marked words (none in a link or a field);
//                                                   key "" for a plain press elsewhere (a card the host shows put away)
//   retexted { id, ok }                             whether a retext was done (W3)
//   hover, pick, area, picking                      选取's (W5: ./web-pick-frame.mjs framePicker, carried here as written)
// and hears from the host:
//   find { gen, anchors: [[key, quote, prefix, suffix, hint, element?]] }   the anchors to find (the page's own words and the
//                                                   hint of where they were: never a note's text, its time or its id; a key of
//                                                   the moment; an element's or an area's, W5, its element: { target, tag,
//                                                   selector, attrs, more, digest, area? }, found by framePicker's locate, its
//                                                   place the element's box or the area's in it); none: nothing to find
//   picking { on }, level { step }, unpick          选取's (W5)
//   marks { list: [[key, number, flags]], spot }     what is drawn of the notes in the page (the layer, above: hi-pick 81, 82)
//   words { kinds }                                 the words of the kinds of element (the pick box's label)
//   reveal { key, index? }                          that anchor's words brought into the view (`index`: its candidate)
//   retext { id, quote, prefix, suffix, hint, before, after } | { id, ref, before, after }   (W3) words the reader changed with
//                                                   the 改字 card, written into the file already, shown where they stand: the
//                                                   one text whose words are `before` holding the selection's words (found
//                                                   as a note's are, as they are), or the one retext `ref` changed (撤销),
//                                                   made `after`; nothing done where it is not so (the host shows the page
//                                                   again then). A paragraph's (W4b): `before` and `after` lists, one string
//                                                   a text, and its `signature`: the texts of the paragraph the selection's
//                                                   first words stand in (webRun's, the selection's last words in it too, of
//                                                   that signature), each of them `before`, made `after` (撤销: those `ref`
//                                                   changed); with `written` (hi-put: a write that dropped its emptied
//                                                   inline elements, ../shared/web-run.mjs runWritten's signature), a
//                                                   paragraph of that signature too: the elements dropped and the texts
//                                                   emptied gone from the page already, its texts those whose `after` is
//                                                   not "", each its `before`, made its `after`
// Nothing of it changes the page but a retext (the reader's own words, the file's already: what the page shows of them). Its words are said to the host alone (the frame's `send`), which believes none of it beyond
// where to draw (../shared/web-notes.mjs cleanSelect, cleanPlaces, cleanHit).

const asSet = (list) => JSON.stringify(Object.fromEntries(list.map((name) => [name, 1])));

/** The frame's part (above): JavaScript run inside frameScript's function, where `send` and the host's messages are; its own
 * names in a function of their own (frameScript's `report` is its problems'), `heardNotes` alone declared in frameScript's. */
export function frameNotes() {
  const most = { quote: WEB_NOTE_LIMITS.quote, raw: WEB_NOTE_LIMITS.quote * 4, context: WEB_NOTE_LIMITS.context * 8, rects: WEB_NOTE_LIMITS.rects, anchors: WEB_NOTE_LIMITS.notes, key: WEB_NOTE_LIMITS.key, whole: SELECT_WHOLE_MOST, retext: RETEXT_MOST };
  return `
  // ---------- 批注 (MF-12): the page's words as they stand, what the reader selected, where the host's anchors are ----------
  // A function of its own, so that none of its names is one of frameScript's (its report, later, said): heardNotes alone out.
  var heardNotes = (function () {
  var NOTE_SKIP = ${asSet(TEXT_SKIPPED)}, NOTE_LINES = ${asSet(TEXT_LINES)}, NOTE_MOST = ${JSON.stringify(most)};
  var webGlyphs = ${webGlyphs.toString()};
  var webAlign = ${webAlign.toString()};
  var locateText = ${locateText.toString()};
  var webHint = ${webHint.toString()};
  var webAround = ${webAround.toString()};
  var webElementPath = ${webElementPath.toString()};
  var samePath = ${samePath.toString()};
  var webMark = ${webMark.toString()};
  var webAttrValue = ${webAttrValue.toString()};
  var webElementWords = ${webElementWords.toString()};
  var webLeftOver = ${webLeftOver.toString()};
  var webWordsRelation = ${webWordsRelation.toString()};
  var runHidden = ${runHidden.toString()};
  var webRun = ${webRun.toString()};
  var RUN_BOUNDS = ${JSON.stringify(RUN_BOUNDS)};
  // The DOM as webMark reads a tree (its tags and attribute names lowercased, as the file's parse5 tree is read: ../formats/web-html/twins.mjs).
  var NOTE_READ = {
    tag: function (node) { return node && node.nodeType === 1 ? String(node.localName).toLowerCase() : null; },
    text: function (node) { return node && node.nodeType === 3 ? node.data : null; },
    attributes: function (node) { var out = [], list = node.attributes || [], i; for (i = 0; i < list.length; i++) out.push([String(list[i].name).toLowerCase(), list[i].value]); return out; },
    children: function (node) { return node.childNodes || []; }
  };
  // The DOM as webRun reads a tree (W4b: as ../formats/web-html/target.mjs reads the file's).
  var RUN_READ = {
    tag: NOTE_READ.tag, text: NOTE_READ.text, attributes: NOTE_READ.attributes, children: NOTE_READ.children,
    html: function (node) { return Boolean(node) && node.nodeType === 1 && node.namespaceURI === "http://www.w3.org/1999/xhtml"; },
    parent: function (node) { return node.parentNode || null; }
  };
  var has = function (map, name) { return Object.prototype.hasOwnProperty.call(map, name); };
  var model = null, dirty = true, anchors = [], found = {}, gen = -1, lastPlaces = "", lastCandidates = "", lastDrawn = "", builds = 0, lastSelect = "", selectAgain = false, noteTimer = 0, selectTimer = 0, observer = null;
  var retexted = []; // [[id, [node…]]]: the texts the last retexts changed (W3: 撤销 changes them back), 8 at most
  // The page's words: its text nodes in order (none in a skipped element), a line break where a line's element starts and ends.
  var build = function () {
    var root = document.body || document.documentElement, text = "", nodes = [], starts = [];
    var stack = root ? [root] : [], node, child;
    while (stack.length && text.length < 5000000 && nodes.length < 400000) {
      node = stack.pop();
      if (node === 0) { text += "\\n"; continue; }
      if (node.nodeType === 3) { starts.push(text.length); nodes.push(node); text += node.data; continue; }
      if (node.nodeType !== 1 || has(NOTE_SKIP, String(node.localName).toLowerCase())) continue;
      if (has(NOTE_LINES, String(node.localName).toLowerCase())) { text += "\\n"; stack.push(0); }
      for (child = node.lastChild; child; child = child.previousSibling) stack.push(child);
    }
    // What aligning edited words may cost on this reading of the page, all anchors together (a page of many: those last lost).
    builds++;
    model = { text: text, nodes: nodes, starts: starts, glyphs: null, budget: { cells: ${LOCATE_LIMITS.cells / 2} } };
    found = {};
    dirty = false;
    return model;
  };
  var fresh = function () { return dirty || !model ? build() : model; };
  // The text node at place \`index\` of the page's words (the last starting at or before it) and the place in it.
  var nodeOf = function (index, end) {
    var starts = model.starts, low = 0, high = starts.length - 1, pick = -1, middle;
    var at = end ? index - 1 : index;
    while (low <= high) { middle = (low + high) >> 1; if (starts[middle] <= at) { pick = middle; low = middle + 1; } else high = middle - 1; }
    if (pick < 0) return null;
    var node = model.nodes[pick], offset = index - starts[pick];
    if (offset > node.data.length) offset = node.data.length;
    if (!end && offset >= node.data.length && pick + 1 < model.nodes.length) return { node: model.nodes[pick + 1], offset: 0, at: pick + 1 };
    return { node: node, offset: offset, at: pick };
  };
  // The rects of the words from \`start\` to \`end\` of the page's words, text node by text node (never an element's box), those on one
  // line joined, NOTE_MOST.rects at most: [[x, y, w, h]] in the frame's view.
  var rectsOf = function (start, end) {
    var first = nodeOf(start, false), last = nodeOf(end, true), raw = [], rects = [], range, list, rect, i, j;
    if (!first || !last) return rects;
    for (i = first.at; i <= last.at && raw.length < 400; i++) {
      var node = model.nodes[i];
      range = document.createRange();
      try {
        range.setStart(node, i === first.at ? first.offset : 0);
        range.setEnd(node, i === last.at ? last.offset : node.data.length);
      } catch (e) { continue; }
      list = typeof range.getClientRects === "function" ? range.getClientRects() : [];
      for (j = 0; j < list.length && raw.length < 400; j++) {
        rect = list[j];
        if (rect.width > 0.5 && rect.height > 0.5) raw.push([rect.left, rect.top, rect.width, rect.height]);
      }
    }
    for (i = 0; i < raw.length; i++) {
      var r = raw[i], last2 = rects[rects.length - 1];
      if (last2 && Math.abs(last2[1] - r[1]) < 2 && Math.abs(last2[3] - r[3]) < 2 && r[0] >= last2[0] - 1 && r[0] <= last2[0] + last2[2] + 2) {
        last2[2] = Math.max(last2[2], r[0] + r[2] - last2[0]);
        continue;
      }
      if (rects.length >= NOTE_MOST.rects) break;
      rects.push([r[0], r[1], r[2], r[3]]);
    }
    for (i = 0; i < rects.length; i++) for (j = 0; j < 4; j++) rects[i][j] = Math.round(rects[i][j] * 2) / 2;
    return rects;
  };
  // The path of the element holding the page's words at place \`index\` of them (its text node's parent), or null.
  var pathAt = function (index) {
    var at = nodeOf(index, false);
    return at && at.node.parentElement ? webElementPath(at.node.parentElement) : null;
  };
  // What the element at the end of a path is and each one round it is, its own first (webMark: ${LOCATE_LIMITS.marks} at most, up to the
  // body, the first ${LOCATE_LIMITS.digests} with a digest, those round them their features alone; \`memo\` an element's mark once per reading,
  // with its digest and without): what tells it from another element of the same words a script put in its place.
  var marksOf = function (element, memo) {
    var marks = [], node = element, digest = true, mark, want, held;
    for (; node && node.nodeType === 1 && marks.length < ${LOCATE_LIMITS.marks}; node = node.parentElement) {
      var name = String(node.localName).toLowerCase();
      if (name === "body" || name === "html") break;
      want = digest && marks.length < ${LOCATE_LIMITS.digests};
      held = memo ? memo.get(node) : null;
      if (!held) { held = [null, null]; if (memo) memo.set(node, held); }
      mark = want ? held[1] || (held[1] = webMark(node, NOTE_READ, NOTE_SKIP, true)) : held[0] || (held[0] = held[1] ? [null, held[1][1]] : webMark(node, NOTE_READ, NOTE_SKIP, false));
      // Past the digest's bound once, past it for every element round this one too.
      if (want && mark[0] === null) digest = false;
      marks.push(mark);
    }
    return marks;
  };
  // The hint of words from \`start\` to \`end\` of the page's words (its first character not white at or after \`start\`) with the
  // path of its element, its marks and which of the element's texts it is (W3's review): what a note made there keeps of where
  // it is, or null.
  var hintOf = function (start, end, prefix, suffix, memo) {
    if (!model.glyphs) model.glyphs = webGlyphs(model.text);
    var hint = webHint(model.glyphs, start, model.text.slice(start, end), prefix, suffix);
    if (!hint) return null;
    var g = model.glyphs.at, low = 0, high = g.length, middle;
    while (low < high) { middle = (low + high) >> 1; if (g[middle] < start) low = middle + 1; else high = middle; }
    var at = low < g.length ? nodeOf(g[low], false) : null;
    var element = at && at.node.parentElement;
    hint.path = element ? webElementPath(element) : null;
    if (element) {
      hint.marks = marksOf(element, memo);
      // Which of its element's texts it is (W3's review: two texts of one element the path does not tell apart).
      var texts = 0;
      for (var child = element.firstChild; child && child !== at.node; child = child.nextSibling) if (child.nodeType === 3) texts++;
      if (child) hint.text = texts;
    }
    return hint;
  };
  var viewNow = function () { var root = document.documentElement; return { w: (root && root.clientWidth) || innerWidth, h: (root && root.clientHeight) || innerHeight }; };
  // What the reader selected, in the page's words: { quote, prefix, suffix, rects }, or null (nothing, no words, too long).
  var selected = function () {
    var selection = typeof getSelection === "function" ? getSelection() : null;
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    var span = spanOf(selection.getRangeAt(0));
    return span ? selectOf(span.start, span.end) : null;
  };
  // Where range \`range\` is in the page's words: { start, end }, or null (none of them).
  var spanOf = function (range) {
    fresh();
    var nodes = model.nodes, low = 0, high = nodes.length - 1, first = nodes.length, last = -1, middle;
    // The first text node whose end is not before the selection's start, the last whose start is not after its end.
    while (low <= high) { middle = (low + high) >> 1; if (range.comparePoint(nodes[middle], nodes[middle].data.length) < 0) low = middle + 1; else { first = middle; high = middle - 1; } }
    low = 0; high = nodes.length - 1;
    while (low <= high) { middle = (low + high) >> 1; if (range.comparePoint(nodes[middle], 0) > 0) high = middle - 1; else { last = middle; low = middle + 1; } }
    if (first > last) return null;
    var start = model.starts[first] + (nodes[first] === range.startContainer ? range.startOffset : 0);
    var end = nodes[last] === range.endContainer ? model.starts[last] + range.endOffset : model.starts[last] + nodes[last].data.length;
    return end > start ? { start: start, end: end } : null;
  };
  // The words from \`start\` to \`end\` of the page's as a selection of them says them: { quote, prefix, suffix, hint, rects, whole }, or null.
  var selectOf = function (start, end) {
    var quote = model.text.slice(start, end);
    if (!quote.replace(/\\s+/g, "") || quote.length > NOTE_MOST.raw || quote.replace(/\\s+/g, " ").trim().length > NOTE_MOST.quote) return null;
    var rects = rectsOf(start, end);
    if (!rects.length) return null;
    var around = webAround(model.text, start, end);
    var one = nodeOf(start, false), tail = nodeOf(end, true), whole = null;
    if (one && tail && one.at === tail.at && one.node.data.length <= NOTE_MOST.whole) whole = one.node.data;
    return { quote: quote, prefix: around.prefix, suffix: around.suffix, hint: hintOf(start, end, around.prefix, around.suffix), rects: rects, whole: whole, run: runAt(start) };
  };
  // The paragraph the words from START of the page's words stand in (their first character not white: the text the server
  // finds them starting in), as the frame tells it (W4b: webRun's signature, marks and words), or null.
  var runAt = function (start) {
    if (!model.glyphs) model.glyphs = webGlyphs(model.text);
    var g = model.glyphs.at, low = 0, high = g.length, middle;
    while (low < high) { middle = (low + high) >> 1; if (g[middle] < start) low = middle + 1; else high = middle; }
    var at = low < g.length ? nodeOf(g[low], false) : null;
    var run = at ? webRun(at.node, RUN_READ, RUN_BOUNDS) : null;
    return run ? { signature: run.signature, marks: run.marks, words: run.words } : null;
  };
  // Said only while annotating is on (hi-pick, 80 of the user's 2026-12-18: a selection of the page's own words is nothing of Gallery's
  // otherwise); \`done\` at the end of a drag over words (the picker's): the note's words, its card opened by them.
  // Actions that focus an input, move a note or open the file picker go through the editor's private port.
  // The page's own postMessage must never stand in for a reader's gesture.
  var gesture = function (message) {
    if (typeof inplace === "object" && inplace && inplace.gesture) inplace.gesture(message);
  };
  var selectNow = function (done) {
    var now = null;
    if (picker.on()) try { now = selected(); } catch (e) { now = null; }
    if (!now) {
      if (lastSelect && lastSelect !== "none") { lastSelect = "none"; gesture({ type: "select", quote: "" }); }
      return;
    }
    var message = { type: "select", quote: now.quote, prefix: now.prefix, suffix: now.suffix, hint: now.hint, rects: now.rects, view: viewNow() };
    if (now.whole !== null) message.whole = now.whole;
    if (now.run) message.run = now.run;
    if (done === true) message.done = true;
    var said = JSON.stringify(message);
    if (said === lastSelect && !selectAgain) return;
    selectAgain = false;
    lastSelect = said;
    gesture(message);
  };
  // ---------- what is drawn in the page itself (hi-pick: 81 and 82 of the user's 2026-12-18) ----------
  // The notes' marks, their numbered bubbles, the annotating tool's boxes (the element under the pointer, the one picked, an area drawn), the
  // places an ambiguous note could be at and the flash where a caret comes are drawn here, in the page, so that they move with
  // its words in the very frame they move (a scroll of the window, of a box of the page's, a page that moves them itself): the
  // host's drawing over the frame came a frame or more behind. The words of a note are marked by CSS highlights (no node of
  // the page's touched, nothing laid out again); everything else is in a layer of its own: one element of Gallery's after the
  // page's <body>, absolutely placed at the page's origin (it scrolls with the page natively), at layers.mjs' note level, in a closed
  // shadow root (the page's styles never reach in, its scripts never see what is drawn), placed again in the very scroll event
  // of a box that scrolls inside the page. Every event on it (a bubble's hover and press) is heard at the window's capture phase
  // and stopped: the page hears none. Told by the host (marks: which anchors are drawn, each its number and whether its card is
  // open, resolved, fading; never a note's text); its bubbles say to the host bubble { key, rect, on } and bubble { key, rect,
  // press } (the host's card by it).
  var HL = { mark: "gallery-note", hot: "gallery-note-hot", done: "gallery-note-done" };
  var BUBBLE = 22;
  var BLUE = "35 131 226", AMBER = "222 160 0";
  var LAYER_CSS = ":host { all: initial !important; position: absolute !important; left: 0 !important; top: 0 !important; width: 0 !important; height: 0 !important; overflow: visible !important; z-index: ${Z.note} !important; pointer-events: none !important; display: block !important; }" +
    ".b { position: absolute; left: 0; top: 0; box-sizing: border-box; pointer-events: none; border-radius: 3px; }" +
    ".b[hidden] { display: none; }" +
    ".note { background: rgb(255 212 0 / 5%); box-shadow: inset 0 0 0 1.5px rgb(" + AMBER + " / 85%); }" +
    ".note.text { background: rgb(255 212 0 / 14%); box-shadow: inset 0 -2px 0 rgb(232 174 0 / 70%); border-radius: 1px; }" +
    ".note.area { box-shadow: none; outline: 1.5px dashed rgb(" + AMBER + " / 90%); outline-offset: -1.5px; }" +
    ".note.hot { background: rgb(255 212 0 / 14%); } .note.text.hot { background: rgb(255 212 0 / 34%); } .note.done { opacity: .45; }" +
    ".spot { outline: 1.5px dashed rgb(" + AMBER + " / 85%); outline-offset: 1px; border-radius: 2px; }" +
    ".spot.on { background: rgb(255 212 0 / 22%); outline-style: solid; }" +
    ".tag { position: absolute; left: -2px; top: -18px; padding: 0 4px; border-radius: 4px; background: rgb(" + AMBER + "); color: #fff; white-space: nowrap; font: 600 11px/16px system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; }" +
    ".hover { box-shadow: 0 0 0 1px rgb(" + BLUE + " / 85%); background: rgb(" + BLUE + " / 4%); }" +
    ".picked { box-shadow: 0 0 0 1.5px rgb(" + BLUE + "); background: rgb(" + BLUE + " / 7%); }" +
    ".drag, .picked.area { box-shadow: none; outline: 1.5px dashed rgb(" + BLUE + "); outline-offset: -1.5px; background: rgb(" + BLUE + " / 6%); }" +
    ".label { position: absolute; left: -1px; bottom: 100%; margin-bottom: 3px; padding: 0 5px; border-radius: 4px; background: rgb(" + BLUE + "); color: #fff; white-space: nowrap; font: 500 11px/17px system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; }" +
    ".hover.inside .label { bottom: auto; top: 2px; left: 2px; margin: 0; }" +
    ".bubble { position: absolute; left: 0; top: 0; width: " + BUBBLE + "px; height: " + BUBBLE + "px; pointer-events: auto; cursor: pointer; color: rgb(" + AMBER + "); }" +
    ".bubble[hidden] { display: none; } .bubble:hover, .bubble.hot { color: rgb(190 132 0); }" +
    ".bubble svg { position: absolute; left: 0; top: 0; width: " + BUBBLE + "px; height: " + BUBBLE + "px; fill: currentColor; }" +
    ".bubble span { position: absolute; left: 1px; top: 0; width: " + (BUBBLE - 1) + "px; color: #fff; text-align: center; font: 600 11px/" + (BUBBLE - 1) + "px system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; letter-spacing: -0.2px; }" +
    ".bubble span.long { font-size: 9px; letter-spacing: -0.4px; }" +
    ".b.note, .bubble { transition: opacity 160ms ease-out; } @media (prefers-reduced-motion: reduce) { .b.note, .bubble { transition: none; } }" +
    ".flash { position: absolute; left: 0; top: 0; pointer-events: none; border-radius: 1px; background: rgb(255 196 0 / 55%); opacity: 0; }" +
    "@media print { :host { display: none !important; } }";
  // The bubble of a note (icons.mjs's speech bubble filled, as the annotate card's marker is: its outer edge), its number in it.
  var BUBBLE_PATH = "M10 17.425A7.425 7.425 0 1 0 2.575 10v5.25a2.175 2.175 0 0 0 2.175 2.175z";
  var layerHost = null, layerRoot = null, layerBox = null, hlSheet = null;
  var marksWant = [], spotWant = null, byKey = {}, drawnNotes = [], kinds = null;
  var pools = { note: [], bubble: [], spot: [] }, pickNodes = null, bubbleOver = null, layerTimer = 0;
  var highlights = function () { return typeof CSS !== "undefined" && CSS && CSS.highlights && typeof Highlight === "function" ? CSS.highlights : null; };
  var adopt = function (css) {
    try {
      if (typeof CSSStyleSheet !== "function" || !document.adoptedStyleSheets || typeof CSSStyleSheet.prototype.replaceSync !== "function") return null;
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      return sheet;
    } catch (e) { return null; }
  };
  var ensureLayer = function () {
    var root = document.documentElement;
    if (!root) return false;
    if (!layerHost) {
      try {
        layerHost = document.createElement("gallery-marks");
        layerRoot = layerHost.attachShadow({ mode: "closed" });
      } catch (e) { layerHost = null; return false; }
      var sheet = adopt(LAYER_CSS);
      if (sheet) layerRoot.adoptedStyleSheets = [sheet];
      else { var style = document.createElement("style"); style.textContent = LAYER_CSS; layerRoot.appendChild(style); }
      layerBox = document.createElement("div");
      layerRoot.appendChild(layerBox);
    }
    if (layerHost.parentNode !== root) root.appendChild(layerHost);
    return true;
  };
  var nodeIn = function (list, i, make) {
    var node = list[i];
    if (!node) { node = list[i] = make(); layerBox.appendChild(node); }
    node.hidden = false;
    return node;
  };
  var plainBox = function () { var node = document.createElement("div"); node.className = "b"; return node; };
  var bubbleNode = function () {
    var node = document.createElement("div");
    node.className = "bubble";
    node.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="' + BUBBLE_PATH + '"/></svg><span></span>';
    return node;
  };
  var put = function (node, x, y, w, h) {
    node.style.transform = "translate(" + Math.round(x * 2) / 2 + "px," + Math.round(y * 2) / 2 + "px)";
    if (w !== undefined) { node.style.width = Math.max(1, w) + "px"; node.style.height = Math.max(1, h) + "px"; }
  };
  // The words of a note: a live range over them (it follows the page's own changes until they are read again).
  var rangeOfSpot = function (start, end) {
    var first = nodeOf(start, false), last = nodeOf(end, true);
    if (!first || !last) return null;
    var range = document.createRange();
    try { range.setStart(first.node, first.offset); range.setEnd(last.node, last.offset); } catch (e) { return null; }
    return range;
  };
  // Which anchors are drawn and how (the host's marks, each found as the places are), their highlights set: at each marks and places.
  var drawNotes = function () {
    drawnNotes = [];
    var hl = highlights(), mark = [], hot = [], done = [];
    if (marksWant.length) {
      fresh();
      if (!model.glyphs) model.glyphs = webGlyphs(model.text);
    }
    for (var i = 0; i < marksWant.length; i++) {
      var want = marksWant[i], anchor = byKey[want[0]];
      if (!anchor) continue;
      var spot = spotOf(anchor);
      if (spot.state !== "found" && spot.state !== "moved") continue;
      var entry = { key: want[0], n: want[1], hot: (want[2] & 1) === 1, done: (want[2] & 2) === 2, going: (want[2] & 4) === 4, el: null, area: null, range: null };
      if (anchor[5]) {
        if (!spot.el || !spot.el.isConnected) continue;
        entry.el = spot.el;
        entry.area = anchor[5].area;
      } else {
        entry.range = rangeOfSpot(spot.start, spot.end);
        if (!entry.range) continue;
        (entry.hot ? hot : entry.done ? done : mark).push(entry.range);
      }
      drawnNotes.push(entry);
    }
    if (hl) {
      var set = function (name, list, priority) {
        if (!list.length) { hl.delete(name); return; }
        var made = new Highlight();
        for (var k = 0; k < list.length; k++) made.add(list[k]);
        made.priority = priority;
        hl.set(name, made);
      };
      if ((mark.length || hot.length || done.length) && !hlSheet) {
        hlSheet = adopt("::highlight(" + HL.mark + ") { background-color: rgb(255 212 0 / 14%); text-decoration: underline 2px rgb(232 174 0 / 70%); }" +
          "::highlight(" + HL.done + ") { background-color: rgb(255 212 0 / 7%); text-decoration: underline 2px rgb(232 174 0 / 35%); }" +
          "::highlight(" + HL.hot + ") { background-color: rgb(255 212 0 / 34%); text-decoration: underline 2px rgb(222 160 0 / 90%); }" +
          "@media print { ::highlight(" + HL.mark + "), ::highlight(" + HL.hot + "), ::highlight(" + HL.done + ") { background-color: transparent; text-decoration: none; } }");
        if (hlSheet) try { document.adoptedStyleSheets = Array.prototype.slice.call(document.adoptedStyleSheets).concat([hlSheet]); } catch (e) {}
      }
      set(HL.mark, mark, 0);
      set(HL.done, done, 1);
      set(HL.hot, hot, 2);
    }
    placeLayer();
  };
  // Where each thing drawn stands now (layer coordinates: the window's, less the layer's own origin): at each draw, and in the very
  // scroll event of a box of the page's that scrolls (the window's scroll moves the layer with the page by itself).
  var placeLayer = function () {
    layerTimer = 0;
    var state = picker.state(), hl = highlights();
    var any = drawnNotes.length || state.hover || state.current || state.drag || spotWant;
    if (!any && !layerHost) return;
    if (!ensureLayer()) return;
    var origin = layerHost.getBoundingClientRect(), ox = origin.left, oy = origin.top, view = viewNow();
    var used = { note: 0, bubble: 0, spot: 0 }, stack = [], i, j, r;
    for (i = 0; i < drawnNotes.length; i++) {
      var entry = drawnNotes[i], first = null;
      if (entry.el) {
        if (!entry.el.isConnected) continue;
        r = picker.rectOf(entry.el, entry.area);
        if (r[2] < 0.5 || r[3] < 0.5) continue;
        var box = nodeIn(pools.note, used.note++, plainBox);
        box.className = "b note" + (entry.area ? " area" : "") + (entry.hot ? " hot" : "") + (entry.done ? " done" : "");
        put(box, r[0] - ox, r[1] - oy, r[2], r[3]);
        box.style.opacity = entry.going ? "0" : "";
        first = { top: r[1], height: Math.min(r[3], 40) };
      } else {
        var list = entry.range.getClientRects();
        for (j = 0; j < list.length; j++) {
          if (list[j].width < 0.5 || list[j].height < 0.5) continue;
          if (!first) first = { top: list[j].top, height: list[j].height };
          if (hl || used.note >= 2000) break;
          // No CSS highlights in this browser: the marked words drawn as boxes in the layer instead.
          var text = nodeIn(pools.note, used.note++, plainBox);
          text.className = "b note text" + (entry.hot ? " hot" : "") + (entry.done ? " done" : "");
          put(text, list[j].left - ox, list[j].top - oy, list[j].width, list[j].height);
          text.style.opacity = entry.going ? "0" : "";
        }
      }
      if (first && entry.n > 0) stack.push({ entry: entry, ideal: first.top + (first.height - BUBBLE) / 2 });
    }
    // The bubbles at the view's right edge (a page's scroll bar left alone), each by its words' first line, none over another.
    stack.sort(function (a, b) { return a.ideal - b.ideal; });
    var floor = -Infinity, right = view.w - BUBBLE - 6;
    for (i = 0; i < stack.length; i++) {
      var top = Math.max(stack[i].ideal, floor);
      floor = top + BUBBLE + 4;
      var bubble = nodeIn(pools.bubble, used.bubble++, bubbleNode);
      var e = stack[i].entry, label = bubble.lastChild, words = String(e.n);
      if (label.textContent !== words) label.textContent = words;
      label.className = words.length > 2 ? "long" : "";
      bubble.className = "bubble" + (e.hot ? " hot" : "");
      bubble.setAttribute("data-key", e.key);
      bubble.style.opacity = e.going ? "0" : "";
      put(bubble, right - ox, top - oy);
    }
    // The places the open card's note could be at (W2), dashed and numbered as its card lists them.
    var spotFound = spotWant && byKey[spotWant[0]] && has(found, spotWant[0]) ? found[spotWant[0]] : null;
    if (spotFound && spotFound.state === "ambiguous") {
      for (i = 0; i < spotFound.candidates.length && i < 20; i++) {
        var rects = rectsOf(spotFound.candidates[i].start, spotFound.candidates[i].end);
        for (j = 0; j < rects.length && j < 8; j++) {
          var spotNode = nodeIn(pools.spot, used.spot++, function () { var node = plainBox(); node.appendChild(document.createElement("span")); return node; });
          spotNode.className = "b spot" + (spotWant[1] === i ? " on" : "");
          spotNode.firstChild.className = j === 0 ? "tag" : "";
          spotNode.firstChild.textContent = j === 0 ? String(i + 1) : "";
          put(spotNode, rects[j][0] - ox, rects[j][1] - oy, rects[j][2], rects[j][3]);
        }
      }
    }
    for (var name in used) for (i = used[name]; i < pools[name].length; i++) pools[name][i].hidden = true;
    // The annotating tool's boxes (W5): the element under the pointer (its kind at its top left), the one picked or the area, an area being drawn.
    if (!pickNodes) {
      pickNodes = { hover: plainBox(), picked: plainBox(), drag: plainBox(), label: document.createElement("span") };
      pickNodes.label.className = "label";
      pickNodes.hover.appendChild(pickNodes.label);
      layerBox.appendChild(pickNodes.picked);
      layerBox.appendChild(pickNodes.drag);
      layerBox.appendChild(pickNodes.hover);
    }
    var at = function (node, rect, cls) {
      node.hidden = !rect || rect[2] < 0.5 || rect[3] < 0.5;
      if (node.hidden) return;
      node.className = "b " + cls;
      put(node, rect[0] - ox, rect[1] - oy, rect[2], rect[3]);
    };
    var hoverRect = state.hover ? picker.rectOf(state.hover, null) : null;
    at(pickNodes.hover, hoverRect, "hover" + (hoverRect && hoverRect[1] < 22 ? " inside" : ""));
    if (hoverRect) {
      var kind = picker.kindOf(state.hover), word = kinds && typeof kinds[kind] === "string" ? kinds[kind] : kind, tag = picker.tagOf(state.hover);
      var said = kind === "card" || kind === "group" || kind === "element" ? word + " \\u00b7 " + tag : word;
      if (pickNodes.label.textContent !== said) pickNodes.label.textContent = said;
    }
    at(pickNodes.picked, state.current ? picker.rectOf(state.current.element, state.current.area) : null, "picked" + (state.current && state.current.area ? " area" : ""));
    at(pickNodes.drag, state.drag, "drag");
  };
  var drawSoon = function () { if (!layerTimer) layerTimer = setTimeout(placeLayer, 0); };
  // The yellow flash where a caret comes (83 of the user's 2026-12-18: a translucent yellow line, a quick fade in and out): a
  // little wider than the caret, as tall as it, 120 ms in and 250 ms out, at (x, y, h) of the window; then gone.
  var flashAt = function (x, y, h) {
    if (!(h > 0) || !ensureLayer()) return;
    var origin = layerHost.getBoundingClientRect(), node = document.createElement("div");
    node.className = "flash";
    node.style.width = "3px";
    node.style.height = Math.round(h) + "px";
    put(node, x - 1.5 - origin.left, y - origin.top);
    layerBox.appendChild(node);
    var gone = function () { if (node.parentNode) node.parentNode.removeChild(node); };
    try {
      var run = node.animate([{ opacity: 0 }, { opacity: 1, offset: 0.324 }, { opacity: 0 }], { duration: 370, easing: "ease-out" });
      run.onfinish = gone;
      run.oncancel = gone;
    } catch (e) { setTimeout(gone, 370); }
  };
  // A bubble under (x, y) of the window (the layer's own: hit by its box), or null.
  var bubbleAt = function (x, y) {
    for (var i = 0; i < pools.bubble.length; i++) {
      var node = pools.bubble[i];
      if (node.hidden) continue;
      var box = node.getBoundingClientRect();
      if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) return node;
    }
    return null;
  };
  var rectWords = function (box) { return [Math.round(box.left * 2) / 2, Math.round(box.top * 2) / 2, Math.round(box.width * 2) / 2, Math.round(box.height * 2) / 2]; };
  var overBubble = function (node) {
    if (node === bubbleOver) return;
    if (bubbleOver) gesture({ type: "bubble", key: bubbleOver.getAttribute("data-key") || "", rect: rectWords(bubbleOver.getBoundingClientRect()), on: false });
    bubbleOver = node;
    if (node) gesture({ type: "bubble", key: node.getAttribute("data-key") || "", rect: rectWords(node.getBoundingClientRect()), on: true });
  };
  // Every event on the layer is Gallery's: heard first (the frame script's listeners are the window's first) and stopped there.
  ["pointerdown", "pointerup", "pointermove", "pointerover", "pointerout", "mousedown", "mouseup", "mousemove", "mouseover", "mouseout", "click", "dblclick", "auxclick", "contextmenu", "dragstart", "selectstart"].forEach(function (type) {
    addEventListener(type, function (event) {
      if (!event.isTrusted) return;
      var on = layerHost && event.target === layerHost;
      if (type === "pointermove" || type === "pointerover" || type === "pointerout") {
        var node = on ? bubbleAt(event.clientX, event.clientY) : null;
        if (type !== "pointerout" || !event.relatedTarget) overBubble(type === "pointerout" ? null : node);
      }
      if (!on) return;
      event.stopImmediatePropagation();
      if (type !== "pointermove" && type !== "mousemove" && type !== "pointerover" && type !== "pointerout" && type !== "mouseover" && type !== "mouseout") event.preventDefault();
      if (type === "click" && event.button === 0) {
        var pressed = bubbleAt(event.clientX, event.clientY);
        if (pressed) gesture({ type: "bubble", key: pressed.getAttribute("data-key") || "", rect: rectWords(pressed.getBoundingClientRect()), press: true });
      }
    }, { capture: true, passive: false });
  });
  // A scroll (the window's, or of a box of the page's): the layer placed again at once; the host told it started (its cards, drawn over
  // the frame, put away while it goes: they cannot follow it in the same frame) and, a moment after it stopped, that it did.
  var scrolling = false, scrollQuiet = 0;
  addEventListener("scroll", function () {
    if (layerHost) placeLayer();
    if (!scrolling) { scrolling = true; gesture({ type: "scrolling" }); }
    clearTimeout(scrollQuiet);
    scrollQuiet = setTimeout(function () { scrolling = false; report(); gesture({ type: "scrolled" }); }, 140);
  }, { capture: true, passive: true });
  // ---------- 选取 (W5): ./web-pick-frame.mjs ----------
  // Where element \`element\` starts in the page's words: the first of its texts' (or the next after it).
  var atOf = function (element) {
    fresh();
    var nodes = model.nodes, low = 0, high = nodes.length;
    while (low < high) { var middle = (low + high) >> 1; if (element.compareDocumentPosition(nodes[middle]) & 2) low = middle + 1; else high = middle; }
    return low < nodes.length ? model.starts[low] : model.text.length;
  };
  var elementSpan = function (element) {
    var range = document.createRange();
    range.selectNodeContents(element);
    return spanOf(range);
  };
  // The words round an element's (an element note's context).
  var contextOf = function (element) {
    var span = elementSpan(element), at = span ? span.start : atOf(element);
    var around = webAround(model.text, at, span ? span.end : at);
    return { prefix: around.prefix, suffix: around.suffix };
  };
  // An element's words as a selection of all of them says them (white space at their ends left out): 改字's.
  var wordsOfElement = function (element) {
    var span = elementSpan(element);
    if (!span) return null;
    var start = span.start, end = span.end, blank = function (at) { var code = model.text.charCodeAt(at); return code === 32 || (code >= 9 && code <= 13) || code === 160; };
    while (start < end && blank(start)) start++;
    while (end > start && blank(end - 1)) end--;
    var now = end > start ? selectOf(start, end) : null;
    if (!now) return null;
    var message = { quote: now.quote, prefix: now.prefix, suffix: now.suffix, hint: now.hint, rects: now.rects, view: viewNow() };
    if (now.whole !== null) message.whole = now.whole;
    return message;
  };
  var picker = (${framePicker.toString()})({
    send: gesture, view: viewNow, read: NOTE_READ, skip: NOTE_SKIP, most: ${JSON.stringify({ words: WEB_ELEMENT_LIMITS.words, levels: WEB_ELEMENT_LIMITS.levels })}, attrs: ${JSON.stringify(WEB_ELEMENT_ATTRS)},
    contextOf: contextOf, wordsOf: wordsOfElement, marksOf: function (element) { return marksOf(element, null); }, webElementPath: webElementPath, webMark: webMark, webElementWords: webElementWords, webWordsRelation: webWordsRelation, webAttrValue: webAttrValue, samePath: samePath,
    // A press and a double-click while it picks: editing in place's (hi-pick, D21; frameInplace's part, declared after this one in
    // frameScript's function: there by the time the reader presses).
    pressed: function (event, hands, count) { if (typeof inplace === "object" && inplace && inplace.pickPress) inplace.pickPress(event, hands, count); },
    doubled: function (event, hands) { if (typeof inplace === "object" && inplace && inplace.pickDouble) inplace.pickDouble(event, hands); },
    // What it draws, drawn (the layer above); a drag over words ended (their select, done); the pick put away (the words selected
    // for it too); a picture double-clicked (its picture changed: the host's file picker, hi-pick 80).
    drawn: function () { placeLayer(); },
    selected: function () { selectAgain = true; selectNow(true); },
    unselect: function () {
      if (!lastSelect || lastSelect === "none") return;
      // Leaving annotation mode removes the drag highlight, never an editing caret.
      try { var selection = getSelection(); if (selection && !selection.isCollapsed) selection.removeAllRanges(); } catch (e) {}
    },
    picture: function (element) { var message = picker.own(element); message.type = "picture"; gesture(message); }
  });
  // Where an anchor is in the page's words as they stand (locateText's answer, kept until they are read again; an element's, W5: framePicker's).
  var spotOf = function (anchor) {
    if (!has(found, anchor[0]) && anchor[5]) found[anchor[0]] = picker.locate(anchor);
    if (!has(found, anchor[0])) {
      var hint = anchor[4];
      var hintAt = hint && hint.path ? function (start) { return samePath(pathAt(model.glyphs.at[start]), hint.path); } : null;
      found[anchor[0]] = locateText(model.glyphs, { quote: anchor[1], prefix: anchor[2], suffix: anchor[3], hint: hint }, { fuzzy: true, hintAt: hintAt, budget: model.budget });
    }
    return found[anchor[0]];
  };
  // Where each anchor is now: [[key, at, rects, state, count]], those found or moved with a rect, those ambiguous with none.
  var placesNow = function () {
    fresh();
    if (!model.glyphs) model.glyphs = webGlyphs(model.text);
    var out = [], anchor, spot, rects;
    for (var i = 0; i < anchors.length; i++) {
      anchor = anchors[i];
      spot = spotOf(anchor);
      if (anchor[5]) {
        // An element's or an area's (W5): its box, or the area's in it.
        if (spot.state === "ambiguous") { out.push([anchor[0], spot.el ? atOf(spot.el) : 0, [], "ambiguous", Math.min(spot.count, ${LOCATE_LIMITS.hits})]); continue; }
        if ((spot.state !== "found" && spot.state !== "moved") || !spot.el.isConnected) continue;
        rects = picker.rectOf(spot.el, anchor[5].area);
        if (rects[2] > 0.5 && rects[3] > 0.5) out.push([anchor[0], atOf(spot.el), [rects], spot.state, 1]);
        continue;
      }
      if (spot.state === "ambiguous") { out.push([anchor[0], spot.candidates.length ? spot.candidates[0].start : 0, [], "ambiguous", Math.min(spot.count, ${LOCATE_LIMITS.hits})]); continue; }
      if (spot.state !== "found" && spot.state !== "moved") continue;
      rects = rectsOf(spot.start, spot.end);
      if (rects.length) out.push([anchor[0], spot.start, rects, spot.state, 1]);
    }
    return out;
  };
  // The places each ambiguous anchor could be at, and the one a moved one is at: [[key, [[at, rects, prefix, suffix, quote,
  // hint]…]]], 200 places in all at most.
  var candidatesNow = function () {
    var out = [], all = 0, anchor, spot, list, place, around, i, j, memo = typeof Map === "function" ? new Map() : null;
    for (i = 0; i < anchors.length && all < 200; i++) {
      anchor = anchors[i];
      spot = has(found, anchor[0]) ? found[anchor[0]] : null;
      if (!spot || anchor[5] || (spot.state !== "ambiguous" && spot.state !== "moved")) continue;
      list = [];
      for (j = 0; j < spot.candidates.length && j < 20 && all < 200; j++, all++) {
        place = spot.candidates[j];
        around = webAround(model.text, place.start, place.end);
        list.push([place.start, rectsOf(place.start, place.end).slice(0, 8), around.prefix, around.suffix, model.text.slice(place.start, place.end).slice(0, NOTE_MOST.raw), hintOf(place.start, place.end, around.prefix, around.suffix, memo)]);
      }
      out.push([anchor[0], list]);
    }
    return out;
  };
  var report = function () {
    noteTimer = 0;
    if (anchors.length || gen >= 0) {
      var places = [], candidates = [];
      try { places = anchors.length ? placesNow() : []; candidates = anchors.length ? candidatesNow() : []; } catch (e) { places = []; candidates = []; }
      var message = { type: "places", gen: gen, view: viewNow(), places: places };
      var said = JSON.stringify(message);
      if (said !== lastPlaces) { lastPlaces = said; send(message); }
      var told = JSON.stringify(candidates);
      if (told !== lastCandidates) { lastCandidates = told; send({ type: "candidates", gen: gen, list: candidates }); }
      // Its marks set again only where what is found changed (a reading of the page anew, a place or a state): a scroll moves none.
      var drawnSig = builds + JSON.stringify(places.map(function (place) { return [place[0], place[1], place[3]]; }));
      if (drawnSig !== lastDrawn) { lastDrawn = drawnSig; drawNotes(); } else if (layerHost) placeLayer();
    }
    if (lastSelect && lastSelect !== "none") selectNow();
  };
  var later = function (ms) { if (!noteTimer) noteTimer = setTimeout(report, ms); };
  // A record of the layer's own (it put after the page's <body>, or put back): no change of the page's.
  var layerOwn = function (record) {
    if (!layerHost) return false;
    var parent = record.target.parentNode, nodes = record.type === "childList" && parent && parent.nodeType === 9 ? Array.prototype.slice.call(record.addedNodes).concat(Array.prototype.slice.call(record.removedNodes)) : null;
    return Boolean(nodes) && nodes.length === 1 && nodes[0] === layerHost;
  };
  var watch = function () {
    if (observer || typeof MutationObserver !== "function" || !document.documentElement) return;
    observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) if (records[i].type !== "attributes" && !layerOwn(records[i])) { dirty = true; break; }
      if (anchors.length || (lastSelect && lastSelect !== "none")) later(dirty ? 250 : 120);
    });
    observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true, attributes: true });
  };
  // The hint the host told with an anchor (numbers in their bounds, a path of plain steps), or null.
  var hintFrom = function (raw) {
    if (!raw || typeof raw !== "object") return null;
    var count = function (value, low, high) { return typeof value === "number" && value === Math.floor(value) && value >= low && value <= high; };
    if (!count(raw.of, 1, ${LOCATE_LIMITS.hits}) || !count(raw.rival, -1, 64) || !count(raw.reach, -1, 64)) return null;
    var hint = { of: raw.of, rival: raw.rival, reach: raw.reach };
    if (count(raw.occurrence, 0, raw.of - 1)) hint.occurrence = raw.occurrence;
    if (Array.isArray(raw.path) && raw.path.length <= ${LOCATE_LIMITS.path}) {
      var path = [];
      for (var i = 0; i < raw.path.length; i++) {
        var step = raw.path[i];
        if (!Array.isArray(step) || typeof step[0] !== "string" || step[0].length > 64 || !count(step[1], 0, 1000000)) return hint;
        path.push([step[0], step[1]]);
      }
      hint.path = path;
    }
    return hint;
  };
  // An element note's element the host told (W5): its tag, selector, attributes (each a short string), area (finite numbers), or null.
  var elementFrom = function (raw) {
    if (!raw || typeof raw !== "object" || typeof raw.tag !== "string" || !/^[a-z][a-z0-9._-]{0,63}$/.test(raw.tag)) return null;
    if (raw.selector !== null && (typeof raw.selector !== "string" || raw.selector.length > ${WEB_ELEMENT_LIMITS.selector})) return null;
    var attrs = {}, given = raw.attrs && typeof raw.attrs === "object" ? raw.attrs : {}, names = ${JSON.stringify(WEB_ELEMENT_ATTRS)};
    for (var i = 0; i < names.length; i++) {
      if (!has(given, names[i])) continue;
      if (typeof given[names[i]] !== "string" || given[names[i]].length > ${WEB_ELEMENT_LIMITS.attr}) return null;
      attrs[names[i]] = given[names[i]];
    }
    var area = null, finite = function (value) { return typeof value === "number" && isFinite(value) && value >= -1 && value <= 2; };
    if (raw.area != null) {
      if (!finite(raw.area.x) || !finite(raw.area.y) || !finite(raw.area.w) || !finite(raw.area.h)) return null;
      area = { x: raw.area.x, y: raw.area.y, w: raw.area.w, h: raw.area.h };
    }
    return { tag: raw.tag, selector: raw.selector, attrs: attrs, more: raw.more === true, digest: typeof raw.digest === "number" && raw.digest >= 0 && raw.digest <= 4294967295 ? raw.digest : null, area: area };
  };
  // A retext (W3, above): the one text holding the words, or the one a retext changed, made \`after\` where its words are \`before\`.
  // A paragraph's (W4b): the texts of the paragraph its first words stand in, each made the after of its place where all of them
  // are the before of theirs.
  var retext = function (message) {
    var text = function (value, most) { return typeof value === "string" && value.length <= most; };
    var many = Array.isArray(message.before), befores, afters, i, total = 0;
    if (many) {
      befores = message.before;
      afters = message.after;
      if (!Array.isArray(afters) || befores.length < 1 || befores.length > RUN_BOUNDS.texts || afters.length !== befores.length) return false;
      for (i = 0; i < befores.length; i++) {
        if (typeof befores[i] !== "string" || typeof afters[i] !== "string") return false;
        total += befores[i].length + afters[i].length;
      }
      if (total > NOTE_MOST.retext * 2) return false;
    } else {
      if (!text(message.before, NOTE_MOST.retext) || !text(message.after, NOTE_MOST.retext)) return false;
      befores = [message.before];
      afters = [message.after];
    }
    var nodes = null;
    if (typeof message.ref === "number") {
      for (i = 0; i < retexted.length; i++) if (retexted[i][0] === message.ref) nodes = retexted[i][1];
    } else {
      if (!text(message.quote, NOTE_MOST.raw) || !text(message.prefix, NOTE_MOST.context) || !text(message.suffix, NOTE_MOST.context)) return false;
      fresh();
      if (!model.glyphs) model.glyphs = webGlyphs(model.text);
      var hint = hintFrom(message.hint);
      var hintAt = hint && hint.path ? function (start) { return samePath(pathAt(model.glyphs.at[start]), hint.path); } : null;
      var spot = locateText(model.glyphs, { quote: message.quote, prefix: message.prefix, suffix: message.suffix, hint: hint }, { fuzzy: false, hintAt: hintAt });
      if (spot.state !== "found") return false;
      var first = nodeOf(spot.start, false), last = nodeOf(spot.end, true);
      if (!first || !last) return false;
      if (many) {
        var run = typeof message.signature === "string" ? webRun(first.node, RUN_READ, RUN_BOUNDS) : null;
        if (!run || run.texts.indexOf(last.node) < 0) return false;
        if (run.signature !== message.signature) {
          // A write that dropped elements (hi-put): the page shows the paragraph as \`written\` says already (the elements dropped
          // and the texts emptied gone from it), its texts those whose after is not "", in order.
          if (typeof message.written !== "string" || message.written.length > RUN_BOUNDS.nodes * 16 || run.signature !== message.written) return false;
          var keptBefore = [], keptAfter = [];
          for (i = 0; i < befores.length; i++) if (afters[i] !== "") { keptBefore.push(befores[i]); keptAfter.push(afters[i]); }
          befores = keptBefore;
          afters = keptAfter;
        }
        nodes = run.texts;
      } else {
        if (first.at !== last.at) return false;
        nodes = [first.node];
      }
    }
    if (!nodes || nodes.length !== befores.length) return false;
    for (i = 0; i < nodes.length; i++) if (!nodes[i] || !nodes[i].isConnected || nodes[i].data !== befores[i]) return false;
    for (i = 0; i < nodes.length; i++) if (nodes[i].data !== afters[i]) nodes[i].data = afters[i];
    dirty = true;
    retexted.push([message.id, nodes]);
    if (retexted.length > 8) retexted.shift();
    return true;
  };
  // The words of a place at the middle of what shows of them (the user's of 2026-12-17, docs/folders.md "Where each stands"): the
  // element holding them is centred first, then by their own lines (an element taller than the window leaves them anywhere), in
  // the nearest box that scrolls them, else the window; taller than that, their start 35% down, in sight.
  var centreWords = function (start, end, element) {
    var rects = rectsOf(start, end), top = Infinity, bottom = -Infinity, i;
    if (!rects.length) return;
    for (i = 0; i < rects.length; i++) { top = Math.min(top, rects[i][1]); bottom = Math.max(bottom, rects[i][1] + rects[i][3]); }
    var box = element.parentElement, scroller = null;
    while (box && box !== document.body && box !== document.documentElement) {
      var overflow = getComputedStyle(box).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && box.scrollHeight > box.clientHeight + 1) { scroller = box; break; }
      box = box.parentElement;
    }
    var area = { top: 0, bottom: document.documentElement.clientHeight };
    if (scroller) {
      var rect = scroller.getBoundingClientRect();
      area = { top: Math.max(0, rect.top + scroller.clientTop), bottom: Math.min(area.bottom, rect.top + scroller.clientTop + scroller.clientHeight) };
    }
    var height = area.bottom - area.top;
    var by = bottom - top <= height ? (top + bottom) / 2 - (area.top + area.bottom) / 2 : top - (area.top + height * 0.35);
    if (Math.abs(by) < 1) return;
    if (scroller) scroller.scrollBy({ top: by, behavior: "instant" });
    else window.scrollBy({ top: by, behavior: "instant" });
  };
  var heardNotes = function (message) {
    if (picker.heard(message)) return;
    if (message.type === "retext") {
      var done = false;
      if (typeof message.id === "number" && message.id === Math.floor(message.id)) {
        try { done = retext(message); } catch (e) { done = false; }
        send({ type: "retexted", id: message.id, ok: done });
      }
      return;
    }
    if (message.type === "find") {
      var list = message.anchors;
      if (!Array.isArray(list) || list.length > NOTE_MOST.anchors || typeof message.gen !== "number" || message.gen !== Math.floor(message.gen)) return;
      var next = [];
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        if (!Array.isArray(a) || typeof a[0] !== "string" || a[0].length > NOTE_MOST.key || typeof a[1] !== "string" || a[1].length > NOTE_MOST.raw || typeof a[2] !== "string" || typeof a[3] !== "string") return;
        var element = a[5] === undefined || a[5] === null ? null : elementFrom(a[5]);
        if (a[5] != null && !element) return;
        next.push([a[0], a[1], a[2].slice(-NOTE_MOST.context), a[3].slice(0, NOTE_MOST.context), hintFrom(a[4]), element]);
      }
      anchors = next;
      byKey = {};
      for (var b = 0; b < next.length; b++) byKey[next[b][0]] = next[b];
      gen = message.gen;
      found = {};
      lastDrawn = "";
      lastPlaces = "";
      lastCandidates = "";
      watch();
      later(0);
    } else if (message.type === "marks") {
      // What the host draws of its notes (hi-pick 82): [[key, number, flags (1 its card open, 2 resolved, 4 fading out)]], and the
      // places of the one whose card is open (W2): [key, the candidate picked or -1].
      var wanted = message.list, keep = [];
      if (!Array.isArray(wanted) || wanted.length > NOTE_MOST.anchors) return;
      for (var m = 0; m < wanted.length; m++) {
        var w = wanted[m];
        if (!Array.isArray(w) || typeof w[0] !== "string" || w[0].length > NOTE_MOST.key || typeof w[1] !== "number" || !(w[1] >= 0 && w[1] <= 100000) || typeof w[2] !== "number") return;
        keep.push([w[0], Math.floor(w[1]), w[2] & 7]);
      }
      marksWant = keep;
      spotWant = Array.isArray(message.spot) && typeof message.spot[0] === "string" && typeof message.spot[1] === "number" ? [message.spot[0], Math.floor(message.spot[1])] : null;
      try { drawNotes(); } catch (e) {}
    } else if (message.type === "words" && message.kinds && typeof message.kinds === "object") {
      // The words of the kinds of element (the box's label: the host's language), each a short string.
      var names = {};
      for (var name in message.kinds) if (has(message.kinds, name) && typeof message.kinds[name] === "string" && message.kinds[name].length <= 40) names[name] = message.kinds[name];
      kinds = names;
    } else if (message.type === "reveal" && typeof message.key === "string") {
      try {
        placesNow();
        var spot = has(found, message.key) ? found[message.key] : null;
        var index = typeof message.index === "number" ? message.index : -1;
        var place = spot && (index >= 0 ? spot.candidates[index] : spot.state === "found" || spot.state === "moved" ? spot : null);
        var at = place && !place.el && nodeOf(place.start, false);
        var element = spot && spot.el && (spot.state === "found" || spot.state === "moved") ? spot.el : at && at.node.parentElement;
        if (element && element.scrollIntoView) element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        if (element && place && !place.el) centreWords(place.start, place.end, element);
      } catch (e) {}
      later(60);
    }
  };
  // Esc: the host's pill by the selection put away (the selection stays the page's; made again, it is said again).
  addEventListener("keydown", function (event) {
    if (event.key === "Escape" && lastSelect && lastSelect !== "none") { lastSelect = "none"; gesture({ type: "select", quote: "" }); }
  }, true);
  // A selection made again (the same words too: the host took the last one for a note) is said again; one only moved by a scroll, once it changed.
  document.addEventListener("selectionchange", function () { selectAgain = true; if (!selectTimer) selectTimer = setTimeout(function () { selectTimer = 0; selectNow(); }, 120); });
  addEventListener("scroll", function () { if (anchors.length || (lastSelect && lastSelect !== "none")) later(60); }, { capture: true, passive: true });
  addEventListener("resize", function () { if (anchors.length || (lastSelect && lastSelect !== "none")) later(80); });
  addEventListener("load", function () { if (anchors.length) { dirty = true; later(60); } }, true);
  setInterval(function () { if (anchors.length || (lastSelect && lastSelect !== "none")) later(0); }, 1000);
  // A picture double-clicked (hi-pick, 80 of the user's 2026-12-18: a new picture chosen at once): said to the host (its file picker opens
  // on it), the page's own double-click none of it. Words being edited aside (a press there is the caret's).
  addEventListener("dblclick", function (event) {
    if (!event.isTrusted || event.button !== 0 || picker.on()) return;
    var target = event.target;
    if (!target || target.nodeType !== 1 || picker.tagOf(target) !== "img" || target.namespaceURI !== "http://www.w3.org/1999/xhtml") return;
    if (typeof inplace === "object" && inplace && inplace.editing && inplace.editing()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    var message = picker.own(target);
    message.type = "picture";
    gesture(message);
  }, true);
  // A plain press on an anchor's marked words (none on a link, a button or a field: the page's own). The second press of a
  // double-click is none: it edits the words where they stand (hi-inplace D31: the card the first press opened goes as the caret
  // comes, never opened again by the second, whose word may reach the host after the edit's).
  addEventListener("click", function (event) {
    if (event.defaultPrevented || event.button !== 0 || event.detail > 1 || !anchors.length) return;
    var selection = typeof getSelection === "function" ? getSelection() : null;
    if (selection && !selection.isCollapsed) return;
    var target = event.target;
    if (target && target.closest && target.closest("a[href], button, input, select, textarea, label, summary, [contenteditable]")) return;
    var places = [];
    try { places = placesNow(); } catch (e) { return; }
    for (var i = 0; i < places.length; i++) {
      if (!marksWant.some(function (want) { return want[0] === places[i][0]; })) continue; // not drawn (已完成): the open one on the same words
      for (var j = 0; j < places[i][2].length; j++) {
        var r = places[i][2][j];
        if (event.clientX >= r[0] && event.clientX <= r[0] + r[2] && event.clientY >= r[1] && event.clientY <= r[1] + r[3]) { send({ type: "hit", key: places[i][0] }); return; }
      }
    }
    send({ type: "hit", key: "" });
  });
  // What editing in place uses of this part (web-inplace-frame.mjs): the flash where its caret comes, an element said as a pick
  // of its own and the element of one, the layer (its own coming no change of the page's).
  heardNotes.hands = { flash: flashAt, own: function (element) { return picker.own(element); }, elementOf: function (id) { return picker.elementOf(id); }, layer: function () { return layerHost; } };
  return heardNotes;
  })();
`;
}
