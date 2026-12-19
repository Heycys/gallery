// The frame's part of 选取 (W5; docs/folders.md "Elements
// and areas"): put into the frame's script beside its 批注 part (./web-notes-frame.mjs frameNotes carries framePicker as written:
// its source text put in the page, so it is self-contained, every name it uses its own or `api`'s). While the host says the
// reader picks (`picking`), every press, move and click in the page is the reader's to pick with, none the page's (window's
// capture listeners, the frame script's first: preventDefault and stopImmediatePropagation, so a link does not go and the page's
// own listeners hear nothing; its embedded frames, <iframe>, <frame>, <embed>, <object>, take no pointer while it picks, so a
// press over one is the page's to pick with and its own document hears none, W5's review #1); a wheel turn over the element
// picked, and ↑ ↓, change it to the box round it or back; Esc is said to the host, whose ladder takes a step back (hi-pick, 3.5).
// A double-click on words hands them to editing in place (hi-pick, D21: ./web-inplace-frame.mjs, through `api.pressed` and
// `api.doubled`): its first press asks whether they edit (as a press outside 选取 does), the second keeps the pick and its level,
// the double-click decides; where they edit, 选取 goes quiet (`hands.quiet`: no message, the host ends it as it hears the edit
// begun), else the pick stays as it was.
// It says to the host (each message the host's ../shared/web-notes.mjs cleans: cleanHover, cleanPick, cleanAreaMessage):
//   pick { id, rect, view, level, levels, quote, prefix, suffix, hint, element, words?, image?, link? } | { id: 0 }   the element picked
//                                                    (`id` the same while it is the same element at the same level, said again
//                                                    as it moves; 0: none): its anchor's parts as an element note keeps them
//                                                    (its words' start, the context, the hint: which of how many elements of
//                                                    its tag and words it is and its path; the element: tag, kind, a selector
//                                                    found to be its alone, a few attributes, its mark), `words` the select of
//                                                    its words where they are text alone (the 改字 card's), `image` an <img>,
//                                                    `link` an HTML <a> of an href (改链接's)
//   area { id, rect, view, done: true, quote, …, element, area }   an area drawn (a drag), once let go,
//                                                    the element round it (the smallest round its middle whose box holds nine
//                                                    tenths of it; none: the nearest round all that is at its corners and its
//                                                    middle, the body at most, W5's review #2) and its place in that element's
//                                                    box (parts of its width and height, -1 to 2, at most 2 wide: else the next
//                                                    one out, the body's cut to those bounds)
//   escape { picked }                                Esc pressed in the page while it is on (`picked`: an element or an area is):
//                                                    the host's ladder takes one step back (the page may say it too: harmless)
// What is under the pointer, the pick and an area being drawn are drawn in the page itself (hi-pick, 81 of the user's 2026-12-18:
// frameNotes' layer, through `api.drawn` and `state()`), never told the host. Over words nothing is picked: a press there is the
// browser's to select them (the page hearing none of it), its end said (`api.selected`: the note's words, frameNotes' select).
// It hears picking { on }, level { step } (↑ ↓ pressed in the host's page), unpick (the host put the pick away). Its selectors
// are only ever its own to use again (a find of an element note): the host never runs them, the server never reads them.
//
// The element under the pointer: the topmost one there that is the page's to pick (not the root or the body, not one of no box,
// hidden or see-through, not a layer over the whole view that shows nothing: a page's own overlay catching the pointer; an
// SVG's drawing its outermost <svg>; over an embedded frame, the frame where nothing else is drawn over it). The boxes round it: its ancestors of a box of their own (one of the same box as the one
// inside it is not another). Its selector: its id (one that does not look made by a program), an attribute that names it, its
// tag and classes, then those with :nth-of-type, then a chain from its parent's; each tried in the page and taken only where it
// selects that element alone.

/**
 * The picker (above), made in the frame: `api` { send, view() ({ w, h }), read, skip (webMark's), most ({ words, levels }),
 * attrs (WEB_ELEMENT_ATTRS), contextOf(element) ({ prefix, suffix }), wordsOf(element) (the select of its words, or null),
 * marksOf(element) (webMark's of it and those round it: the hint's marks), webElementPath, webMark, webElementWords,
 * webWordsRelation, webAttrValue, samePath, pressed?(event, hands, count), doubled?(event, hands) (the reader's press, the
 * count-th of a run, and double-click while it is on: editing in place's, hi-pick; `hands` { quiet() (off without a word), elementOf(id) (the element of a pick id,
 * of the last few, while it is in the page), fresh(id) (that pick read and said again) }) }. Returns { heard(message) (picking, level, unpick: true when it was one),
 * locate(anchor) (an element note's [key, quote, prefix, suffix, hint, element]: { state, el?, count? }), rectOf(element, area)
 * ([x, y, w, h]), on() }.
 */
export function framePicker(api) {
  var SVG_NS = "http://www.w3.org/2000/svg";
  var NOT_PICKED = { html: 1, body: 1, head: 1, script: 1, style: 1, noscript: 1, template: 1, title: 1, datalist: 1, meta: 1, link: 1, br: 1, wbr: 1, option: 1, optgroup: 1, source: 1, track: 1, param: 1 };
  var TEXT_KINDS = { heading: 1, paragraph: 1, button: 1, link: 1, cell: 1, item: 1, quote: 1 };
  var NAMING = ["data-testid", "data-test", "data-cy", "data-qa", "aria-label", "name", "role", "alt", "title"];
  var has = function (map, name) { return Object.prototype.hasOwnProperty.call(map, name); };
  var on = false, hovered = null, stack = [], level = 0, serial = 0, current = null, currentSaid = "", press = null, drag = null, dragTo = null, wheelAt = 0, timer = 0, presses = 0, lastDown = null, texting = false;
  // The elements of the last few picks by their id (a write's change of its address put in place: hi-pick D34, elementOf).
  var recent = [];
  var tagOf = function (element) { return String((element && element.localName) || "").toLowerCase(); };
  var round = function (value) { return Math.round(value * 2) / 2; };
  var seeThrough = function (style) { return (style.backgroundColor === "transparent" || /^rgba\([^)]*,\s*0\)$/.test(style.backgroundColor)) && style.backgroundImage === "none"; };
  var pickable = function (element) {
    if (!element || element.nodeType !== 1) return false;
    var name = tagOf(element);
    if (has(NOT_PICKED, name) || !/^[a-z][a-z0-9._-]{0,63}$/.test(name)) return false;
    var box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    var style = getComputedStyle(element);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) < 0.05) return false;
    if ((style.position === "fixed" || style.position === "absolute") && box.width >= innerWidth * 0.9 && box.height >= innerHeight * 0.9 && seeThrough(style)) return false;
    return true;
  };
  var outermostSvg = function (element) {
    while (element && element.namespaceURI === SVG_NS && element.parentElement && element.parentElement.namespaceURI === SVG_NS) element = element.parentElement;
    return element;
  };
  // ---------- embedded frames (W5's review #1) ----------
  // While it picks, the page's embedded frames take no pointer (a constructed sheet, adopted: no node of the page's touched;
  // else a <style> of its own): a press over one is the outer page's, heard here, and its own document hears none. The point's
  // frame is then found by its box: the last one there whose box holds the point, where what is drawn topmost there is it or
  // holds it (another element drawn over it is what is there).
  var EMBEDS = "iframe, frame, embed, object", shield = null;
  // A drag that starts on a link's or a picture's words selects them (hi-pick, 80 of the user's 2026-12-18), never drags the link.
  var SHIELD = EMBEDS + " { pointer-events: none !important; } a, img { -webkit-user-drag: none !important; } a { user-select: text !important; cursor: text !important; }";
  var shieldOn = function (yes) {
    try {
      if (yes && !shield) {
        if (typeof CSSStyleSheet === "function" && document.adoptedStyleSheets && typeof CSSStyleSheet.prototype.replaceSync === "function") {
          shield = new CSSStyleSheet();
          shield.replaceSync(SHIELD);
          document.adoptedStyleSheets = Array.prototype.slice.call(document.adoptedStyleSheets).concat([shield]);
        } else {
          shield = document.createElement("style");
          shield.textContent = SHIELD;
          (document.head || document.documentElement).appendChild(shield);
        }
      } else if (!yes && shield) {
        if (shield.nodeType === 1) shield.remove();
        else document.adoptedStyleSheets = Array.prototype.filter.call(document.adoptedStyleSheets, function (sheet) { return sheet !== shield; });
        shield = null;
      }
    } catch (e) {}
  };
  var embedAt = function (x, y, top) {
    var list = document.querySelectorAll(EMBEDS), found = null;
    for (var i = 0; i < list.length; i++) {
      var box = list[i].getBoundingClientRect();
      if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) continue;
      if (top && top !== list[i] && !top.contains(list[i])) continue;
      found = list[i];
    }
    return found;
  };
  var pickAt = function (x, y) {
    var list = typeof document.elementsFromPoint === "function" ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)];
    if (shield) {
      var embed = embedAt(x, y, list[0] || null);
      if (embed && pickable(embed)) return embed;
    }
    for (var i = 0; i < list.length; i++) {
      var element = outermostSvg(list[i]);
      if (pickable(element)) return element;
    }
    return null;
  };
  // Whether (x, y) is over words the reader may select (hi-pick, 80 of the user's 2026-12-18: the pointer an I-beam there, no
  // box drawn, a drag selects them as the browser does and its end is a note's words): a text's glyphs under it, of an HTML element
  // not in a button, a field or a skipped element, nothing drawn over them, their element's words selectable.
  var NO_TEXT = { button: 1, input: 1, select: 1, textarea: 1, option: 1, optgroup: 1 };
  var textAt = function (x, y) {
    var node = null;
    try {
      if (typeof document.caretPositionFromPoint === "function") { var spot = document.caretPositionFromPoint(x, y); node = spot ? spot.offsetNode : null; }
      else if (typeof document.caretRangeFromPoint === "function") { var range0 = document.caretRangeFromPoint(x, y); node = range0 ? range0.startContainer : null; }
    } catch (e) { return false; }
    if (!node || node.nodeType !== 3 || !/\S/.test(node.data)) return false;
    var parent = node.parentElement;
    if (!parent || parent.namespaceURI !== "http://www.w3.org/1999/xhtml") return false;
    var range = document.createRange(), inside = false;
    range.selectNodeContents(node);
    var rects = range.getClientRects();
    for (var i = 0; i < rects.length; i++) if (x >= rects[i].left - 1 && x <= rects[i].right + 1 && y >= rects[i].top - 1 && y <= rects[i].bottom + 1) { inside = true; break; }
    if (!inside) return false;
    var hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === parent || hit.contains(parent))) return false;
    for (var el = parent; el && el.nodeType === 1; el = el.parentElement) if (has(NO_TEXT, tagOf(el)) || has(api.skip, tagOf(el))) return false;
    var style = getComputedStyle(parent);
    return style.userSelect !== "none" && style.webkitUserSelect !== "none";
  };
  var sameBox = function (a, b) { return Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1; };
  var levelsOf = function (element) {
    var out = [], last = null;
    for (var node = element; node && node.nodeType === 1 && out.length < api.most.levels; node = node.parentElement) {
      if (!pickable(node)) continue;
      var box = node.getBoundingClientRect();
      if (last && sameBox(box, last)) continue;
      out.push(node);
      last = box;
    }
    return out;
  };
  var kindOf = function (element) {
    var name = tagOf(element);
    if (name === "body") return "group"; // an area's over the whole page (W5's review #2)
    if (name === "img" || name === "picture" || name === "svg" || name === "canvas") return "image";
    if (name === "video" || name === "audio") return "video";
    if (name === "button" || (name === "input" && /^(button|submit|reset|image)$/i.test(element.type || ""))) return "button";
    if (name === "a") return "link";
    if (/^h[1-6]$/.test(name)) return "heading";
    if (name === "p") return "paragraph";
    if (name === "ul" || name === "ol" || name === "dl" || name === "menu") return "list";
    if (name === "li" || name === "dt" || name === "dd") return "item";
    if (name === "table") return "table";
    if (name === "td" || name === "th") return "cell";
    if (name === "pre" || name === "code") return "code";
    if (name === "blockquote") return "quote";
    if (name === "input" || name === "textarea" || name === "select") return "field";
    var style = getComputedStyle(element);
    var drawn = !seeThrough(style) || (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== "none") || (style.boxShadow && style.boxShadow !== "none");
    var classes = typeof element.className === "string" ? element.className : "";
    if (element.children.length && (drawn || /(^|[-_\s])(card|tile|panel)([-_\s]|$)/i.test(classes))) return "card";
    if (/^(section|article|aside|main|header|footer|nav|div|form|figure|fieldset|details)$/.test(name)) return "group";
    return "element";
  };
  // ---------- its selector (above) ----------
  var escape = function (value) { return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(value) : null; };
  var uniquely = function (selector, element) {
    try {
      var list = document.querySelectorAll(selector);
      return list.length === 1 && list[0] === element;
    } catch (e) {
      return false;
    }
  };
  var steadyId = function (id) { return Boolean(id) && id.length <= 64 && !/^[0-9]/.test(id) && !/[0-9a-f]{8,}|[0-9]{4,}|^:|^ember[0-9]|^radix-|^headlessui-/i.test(id); };
  var steadyClass = function (name) { return Boolean(name) && name.length <= 32 && !/[0-9a-f]{6,}|[0-9]{4,}|__|^css-|^sc-|^jsx-|^svelte-/i.test(name); };
  var nthOf = function (element) {
    var index = 1, count = 0, name = tagOf(element), parent = element.parentElement;
    if (!parent) return "";
    for (var child = parent.firstElementChild; child; child = child.nextElementSibling) {
      if (tagOf(child) !== name) continue;
      count++;
      if (child === element) index = count;
    }
    return count > 1 ? ":nth-of-type(" + index + ")" : "";
  };
  var classesOf = function (element) {
    var out = "", list = element.classList || [];
    for (var i = 0, taken = 0; i < list.length && taken < 2; i++) {
      if (!steadyClass(list[i])) continue;
      var name = escape(list[i]);
      if (name === null) return "";
      out += "." + name;
      taken++;
    }
    return out;
  };
  // The element's own selector (its id, a naming attribute, its tag and classes), or its step in a chain (with :nth-of-type).
  var ownSelector = function (element) {
    var name = tagOf(element);
    if (steadyId(element.id) && escape(element.id) !== null && uniquely("#" + escape(element.id), element)) return "#" + escape(element.id);
    for (var i = 0; i < NAMING.length; i++) {
      var value = element.getAttribute(NAMING[i]);
      if (!value || value.length > 80 || /["\\\n\r`]/.test(value)) continue;
      var named = name + "[" + NAMING[i] + "=\"" + value + "\"]";
      if (uniquely(named, element)) return named;
    }
    var classed = name + classesOf(element);
    if (uniquely(classed, element)) return classed;
    return null;
  };
  var selectorOf = function (element) {
    if (typeof element.getAttribute !== "function" || escape("a") === null) return null;
    var own = ownSelector(element);
    if (own) return own.length <= 256 ? own : null;
    var chain = "";
    for (var node = element, depth = 0; node && node.nodeType === 1 && depth < 12; node = node.parentElement, depth++) {
      var name = tagOf(node);
      if (name === "body" || name === "html") return null;
      var step = depth > 0 ? ownSelector(node) : null;
      var piece = step || name + classesOf(node) + nthOf(node);
      chain = chain ? piece + " > " + chain : piece;
      if (chain.length > 256) return null;
      if (uniquely(chain, element)) return chain;
    }
    return null;
  };
  // ---------- what a pick says ----------
  var attrsOf = function (element) {
    var out = {};
    for (var i = 0; i < api.attrs.length; i++) {
      var raw = element.getAttribute ? element.getAttribute(api.attrs[i]) : null;
      if (raw === null || raw === undefined) continue;
      var value = api.webAttrValue(api.attrs[i], raw);
      if (value) out[api.attrs[i]] = value;
    }
    return out;
  };
  var wordsIn = function (element, most) { return api.webElementWords(element, api.read, api.skip, most); };
  // Which of how many elements of its tag and words it is (1000 of them at most looked at), and its path.
  var hintOf = function (element, name, words) {
    var all = document.getElementsByTagName(name), occurrence = 0, of = 0;
    if (all.length <= 1000) {
      for (var i = 0; i < all.length; i++) {
        if (all[i] === element) {
          occurrence = of;
          of++;
          continue;
        }
        var other = wordsIn(all[i], api.most.words);
        if (other.squashed === words.squashed && other.more === words.more) of++;
      }
    }
    if (of < 1) {
      of = 1;
      occurrence = 0;
    }
    return { occurrence: occurrence, of: of, rival: -1, reach: -1, path: api.webElementPath(element) };
  };
  var plainText = function (element) {
    return !element.querySelector("p, div, ul, ol, li, table, section, article, aside, header, footer, h1, h2, h3, h4, h5, h6, blockquote, pre, img, video, svg, canvas, iframe, figure, form, input, textarea, select");
  };
  var describe = function (element, type) {
    var name = tagOf(element), kind = kindOf(element);
    var words = wordsIn(element, api.most.words);
    var context = api.contextOf(element);
    var mark = api.webMark(element, api.read, api.skip, true);
    var hint = hintOf(element, name, words);
    // What it is and what those round it are (W5's review #0: the server tells it from another element of its words by these, never by its path alone).
    hint.marks = api.marksOf(element);
    var message = { type: type, quote: words.display, prefix: context.prefix, suffix: context.suffix, hint: hint, element: { tag: name, kind: kind, selector: selectorOf(element), attrs: attrsOf(element), mark: mark } };
    if (words.more) message.element.more = true;
    if (type === "pick") {
      if (has(TEXT_KINDS, kind) && words.squashed && plainText(element)) {
        var select = null;
        try { select = api.wordsOf(element); } catch (e) { select = null; }
        if (select) message.words = select;
      }
      if (name === "img") message.image = true;
      if (name === "a" && element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.hasAttribute("href")) message.link = true;
    }
    return message;
  };
  /** An element's box in the frame's view, or an area's of it ([x, y, w, h], to half a pixel). */
  var rectOf = function (element, area) {
    var box = element.getBoundingClientRect();
    if (area) return [round(box.left + area.x * box.width), round(box.top + area.y * box.height), round(area.w * box.width), round(area.h * box.height)];
    return [round(box.left), round(box.top), round(box.width), round(box.height)];
  };
  // ---------- saying it ----------
  // The element under the pointer, drawn in the page (hi-pick, 81 of the user's 2026-12-18: its box follows the page's scroll in the
  // same frame): the page's own layer of marks (frameNotes'), told it changed.
  var sayHover = function () { if (api.drawn) api.drawn(); };
  // The element picked (or the area drawn) said again as it moves (the same id): its message made once, its rect each time.
  var sayCurrent = function () {
    if (current && !current.element.isConnected) current = null;
    if (!current) {
      if (currentSaid !== "none") {
        currentSaid = "none";
        api.send({ type: "pick", id: 0 });
        if (api.drawn) api.drawn();
      }
      return;
    }
    if (!current.message) {
      current.message = describe(current.element, current.area ? "area" : "pick");
      current.message.id = serial;
      recent.push({ id: serial, element: current.element });
      if (recent.length > 8) recent.shift();
      if (current.area) {
        current.message.done = true;
        current.message.area = current.area;
      } else {
        current.message.level = level;
        current.message.levels = stack.length;
      }
    }
    current.message.rect = rectOf(current.element, current.area);
    current.message.view = api.view();
    var said = JSON.stringify([current.message.type, current.message.id, current.message.rect, current.message.view]);
    if (said === currentSaid) return;
    currentSaid = said;
    api.send(current.message);
    if (api.drawn) api.drawn();
  };
  var later = function () {
    if (!timer) timer = setTimeout(function () {
      timer = 0;
      if (!on && !current) return;
      sayHover();
      sayCurrent();
    }, 40);
  };
  var pickNow = function (x, y) {
    var element = pickAt(x, y);
    if (!element) {
      stack = [];
      current = null;
      return sayCurrent();
    }
    stack = levelsOf(element);
    level = 0;
    serial++;
    current = { element: stack[0] || element, area: null, message: null };
    sayCurrent();
  };
  var step = function (delta) {
    if (!current || current.area || stack.length < 2) return;
    var next = Math.max(0, Math.min(stack.length - 1, level + delta));
    if (next === level) return;
    level = next;
    serial++;
    current = { element: stack[level], area: null, message: null };
    sayCurrent();
  };
  var areaNow = function (x0, y0, x1, y1) {
    var left = Math.min(x0, x1), top = Math.min(y0, y1), width = Math.abs(x1 - x0), height = Math.abs(y1 - y0);
    if (width < 6 || height < 6) return;
    var inner = pickAt(left + width / 2, top + height / 2), round_ = null;
    for (var node = inner; node && node.nodeType === 1; node = node.parentElement) {
      if (!pickable(node)) continue;
      var box = node.getBoundingClientRect();
      var across = Math.max(0, Math.min(box.right, left + width) - Math.max(box.left, left));
      var down = Math.max(0, Math.min(box.bottom, top + height) - Math.max(box.top, top));
      if (across * down >= width * height * 0.9) {
        round_ = node;
        break;
      }
    }
    var body = document.body;
    if (!body) return;
    // None round its middle holds it (blocks side by side in the body, its middle in a gap between them): the nearest element
    // round all that is at its corners and its middle, the body at most.
    if (!round_) {
      var points = [[left, top], [left + width, top], [left, top + height], [left + width, top + height], [left + width / 2, top + height / 2]];
      for (var p = 0; p < points.length; p++) {
        var at = pickAt(Math.max(0, Math.min(innerWidth - 1, points[p][0])), Math.max(0, Math.min(innerHeight - 1, points[p][1]))) || body;
        while (round_ && round_ !== body && round_ !== at && !round_.contains(at)) round_ = round_.parentElement || body;
        if (!round_) round_ = at;
      }
    }
    // Its place in the box of that one, or of the first one out whose box takes it within the bounds (-1 to 2, at most 2 wide and
    // high); the body's, cut to them, at the last.
    var place = function (node, cut) {
      var frame = node.getBoundingClientRect();
      if (frame.width < 1 || frame.height < 1) return null;
      var spot = { x: (left - frame.left) / frame.width, y: (top - frame.top) / frame.height, w: width / frame.width, h: height / frame.height };
      if (cut) return { x: Math.max(-1, Math.min(2, spot.x)), y: Math.max(-1, Math.min(2, spot.y)), w: Math.min(2, spot.w), h: Math.min(2, spot.h) };
      return spot.x >= -1 && spot.x <= 2 && spot.y >= -1 && spot.y <= 2 && spot.w <= 2 && spot.h <= 2 ? spot : null;
    };
    var element = null, area = null;
    for (var node2 = round_ || body; node2; node2 = node2 === body ? null : node2.parentElement || body) {
      if (node2 !== body && !pickable(node2)) continue;
      area = place(node2, node2 === body);
      if (area) {
        element = node2;
        break;
      }
    }
    if (!element) return;
    stack = [];
    serial++;
    current = { element: element, area: area, message: null };
    sayCurrent();
  };
  // ---------- the page's events, while it is on ----------
  var stop = function (event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // A press on words (texting, hi-pick 80): the page hears none of it, but the browser's own selecting goes on (its press, its
  // moves, its release kept from no default); the second press of a double-click selects no word (its mousedown's default kept from it).
  var SOFT = { pointerdown: 1, pointermove: 1, pointerup: 1, mousedown: 1, mousemove: 1, mouseup: 1, selectstart: 1 };
  var listen = function (type, handle) {
    addEventListener(type, function (event) {
      if (!on || !event.isTrusted) return;
      if (type === "pointerdown") texting = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && textAt(event.clientX, event.clientY);
      if (texting && has(SOFT, type) && !(type === "mousedown" && event.detail >= 2)) event.stopImmediatePropagation();
      else stop(event);
      if (handle) handle(event);
    }, { capture: true, passive: false });
  };
  listen("pointerdown", function (event) {
    if (event.button !== 0) return;
    // Which press of a run of them it is (a pointerdown's detail is 0, and the mouse's own events do not come once it is
    // cancelled): within the system's double-click time and a few px of the last, the next.
    presses = lastDown && event.timeStamp - lastDown.t < 500 && Math.abs(event.clientX - lastDown.x) <= 4 && Math.abs(event.clientY - lastDown.y) <= 4 ? presses + 1 : 1;
    lastDown = { t: event.timeStamp, x: event.clientX, y: event.clientY };
    // Start a new range even when the drag begins inside or next to the previous text selection.
    if (texting && api.unselect) api.unselect();
    press = { x: event.clientX, y: event.clientY, text: texting };
    drag = null;
    dragTo = null;
    if (texting && hovered) {
      hovered = null;
      sayHover();
    }
    if (api.pressed) api.pressed(event, hands, presses);
  });
  listen("pointermove", function (event) {
    if (press && press.text) return; // words being selected: the browser's
    if (press && (event.buttons & 1) && !drag && Math.abs(event.clientX - press.x) + Math.abs(event.clientY - press.y) >= 6) drag = { x: press.x, y: press.y };
    if (drag) {
      dragTo = { x: event.clientX, y: event.clientY };
      sayHover();
      return;
    }
    // Over words: no box (the pointer an I-beam, a drag selects them); else the element there.
    var element = textAt(event.clientX, event.clientY) ? null : pickAt(event.clientX, event.clientY);
    if (element !== hovered) {
      hovered = element;
      sayHover();
    }
  });
  listen("pointerup", function (event) {
    var was = drag, from = press;
    press = null;
    drag = null;
    dragTo = null;
    if (from && from.text) {
      // Words selected (a drag over them): the note's words, said at once (frameNotes' select, done); a press alone selects none.
      if (event.button === 0 && api.selected) setTimeout(api.selected, 0);
      return;
    }
    if (was) {
      areaNow(was.x, was.y, event.clientX, event.clientY);
      sayHover();
    } else if (from && event.button === 0) {
      // The second press of a double-click on the element picked (the words of it, or of one inside it): the pick and its level kept.
      if (presses >= 2 && current && !current.area && stack.length && current.element.isConnected) {
        var under = pickAt(event.clientX, event.clientY);
        if (under && (under === stack[0] || stack[0].contains(under) || under.contains(stack[0]))) return;
      }
      pickNow(event.clientX, event.clientY);
    }
  });
  // The double-click: a picture's is 换图's (hi-pick, 80: the picture chosen at once), words' editing in place's (above, with each
  // press); the page's never.
  listen("dblclick", function (event) {
    if (event.button !== 0) return;
    var element = pickAt(event.clientX, event.clientY);
    if (element && tagOf(element) === "img" && element.namespaceURI === "http://www.w3.org/1999/xhtml" && api.picture) return api.picture(element);
    if (api.doubled) api.doubled(event, hands);
  });
  ["mousedown", "mouseup", "mousemove", "mouseover", "mouseout", "pointerover", "pointerout", "click", "auxclick", "contextmenu", "touchstart", "touchmove", "touchend", "selectstart", "dragstart", "submit"].forEach(function (type) { listen(type, null); });
  addEventListener("wheel", function (event) {
    if (!on || !event.isTrusted || !current || current.area || stack.length < 2) return;
    var box = current.element.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) return;
    stop(event);
    var now = Date.now();
    if (now - wheelAt < 150 || !event.deltaY) return;
    wheelAt = now;
    step(event.deltaY < 0 ? 1 : -1);
  }, { capture: true, passive: false });
  addEventListener("keydown", function (event) {
    if (!on || !event.isTrusted) return;
    if (event.key === "Escape") {
      // One step back of the host's ladder (3.5): a card, the pick, then 批注 itself; the page hears it only once it is off.
      stop(event);
      if (!event.isComposing) api.send({ type: "escape", picked: Boolean(current) });
    } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && current && !current.area && !event.altKey && !event.ctrlKey && !event.metaKey) {
      stop(event);
      step(event.key === "ArrowUp" ? 1 : -1);
    }
  }, true);
  addEventListener("scroll", function () { if (on || current) later(); }, { capture: true, passive: true });
  addEventListener("resize", function () { if (on || current) later(); });
  setInterval(function () { if (current) sayCurrent(); }, 1000);

  // ---------- an element note found again (a find's) ----------
  // The element at the end of path `path` ([[tag, index]…] from the body, as webElementPath says it), or null.
  var atPath = function (path) {
    var node = document.body;
    for (var i = 0; i < path.length && node; i++) {
      var seen = -1, next = null;
      for (var child = node.firstElementChild; child; child = child.nextElementSibling) {
        if (tagOf(child) !== path[i][0]) continue;
        if (++seen === path[i][1]) {
          next = child;
          break;
        }
      }
      node = next;
    }
    return node;
  };
  var squash = function (value) { return String(value == null ? "" : value).replace(/[\s​﻿]+/g, ""); };
  var locate = function (anchor) {
    var element = anchor[5], hint = anchor[4];
    var page = squash(anchor[1]).slice(0, api.most.words), more = element.more === true;
    var agree = function (node, strict) {
      for (var name in element.attrs) {
        if (!has(element.attrs, name)) continue;
        var raw = node.getAttribute(name);
        if (raw === null) {
          if (strict) return false;
          continue;
        }
        if (api.webAttrValue(name, raw) !== element.attrs[name]) return false;
      }
      return true;
    };
    var relation = function (node) { return api.webWordsRelation(page, more, wordsIn(node, more ? page.length : page.length * 2 + 2)).relation; };
    // What it is (its digest, where the note kept one): a selector, like a path, says only where (W5's review #0: a script that
    // put another element of the same words there, a carousel's clone, a pinned one, leaves both as they were).
    var digest = typeof element.digest === "number" ? element.digest : null;
    var itself = function (node) { return digest === null || api.webMark(node, api.read, api.skip, true)[0] === digest; };
    if (element.tag === "body") return document.body ? { state: "found", el: document.body } : { state: "lost" }; // an area over the whole page
    if (element.selector) {
      try {
        var list = document.querySelectorAll(element.selector);
        if (list.length === 1 && tagOf(list[0]) === element.tag && agree(list[0], true) && relation(list[0]) === "exact" && itself(list[0])) return { state: "found", el: list[0] };
      } catch (e) {}
    }
    var all = document.getElementsByTagName(element.tag);
    if (all.length > 1000) {
      // Many of its tag (a table of many cells, W5's review #3): the one at its path, where it is the note's all through.
      var there = hint && hint.path ? atPath(hint.path) : null;
      if (there && tagOf(there) === element.tag && agree(there, true) && relation(there) === "exact" && digest !== null && itself(there)) return { state: "found", el: there };
      return { state: "lost" };
    }
    // Those of its words (whatever their attributes: as the hint's `of` counted them), and of them those whose attributes agree.
    var exact = [], near = [], exactAll = [], nearAll = [];
    for (var i = 0; i < all.length; i++) {
      var node = all[i];
      var said = relation(node);
      if (said === "none") continue;
      (said === "exact" ? exactAll : nearAll).push(node);
      if (!agree(node, false)) continue;
      if (said === "exact" && agree(node, true)) exact.push(node);
      else near.push(node);
    }
    // Of several, the one its digest names; else where it was, only where the page holds as many of them as when it was picked
    // (a script that added or took one moves every place after it); else none.
    var told = function (several, peers) {
      if (several.length === 1) return several[0];
      var pool = several, same = [], k;
      if (digest !== null) {
        for (k = 0; k < several.length; k++) if (itself(several[k])) same.push(several[k]);
        if (same.length === 1) return same[0];
        if (same.length > 1) pool = same;
      }
      if (!hint || typeof hint.occurrence !== "number" || hint.of !== peers.length) return null;
      var at = peers[hint.occurrence];
      return pool.indexOf(at) >= 0 ? at : null;
    };
    var one;
    if (exact.length) {
      one = told(exact, exactAll);
      return one ? { state: "found", el: one } : { state: "ambiguous", count: exact.length, el: exact[0] };
    }
    if (near.length) {
      one = told(near, nearAll);
      return one ? { state: "moved", el: one } : { state: "ambiguous", count: near.length, el: near[0] };
    }
    if (element.attrs && element.attrs.id) {
      var named = document.getElementById(element.attrs.id);
      if (named && tagOf(named) === element.tag) return { state: "moved", el: named };
    }
    return { state: "lost" };
  };

  // What editing in place is handed (above): 选取 off without a word (the host ends it as it hears the edit begun, D21), and the
  // element of a pick by its id.
  var quiet = function () {
    on = false;
    shieldOn(false);
    hovered = null;
    press = null;
    drag = null;
    dragTo = null;
    texting = false;
    stack = [];
    current = null;
    currentSaid = "none";
    sayHover();
  };
  var elementOf = function (id) {
    for (var i = recent.length - 1; i >= 0; i--) if (recent[i].id === id) return recent[i].element.isConnected ? recent[i].element : null;
    return null;
  };
  // The pick of id `id` read again and said (its attributes changed in place: an address written, D34), where it is the one picked.
  var fresh = function (id) {
    if (!current || current.area || !current.message || current.message.id !== id) return;
    current.message = null;
    currentSaid = "";
    sayCurrent();
  };
  var hands = { quiet: quiet, elementOf: elementOf, fresh: fresh };
  // An element said as a pick of its own (hi-pick, 80: a picture double-clicked, a link the caret is in): its anchor's parts, a new id
  // (the element of it kept among the last few: elementOf), its box.
  var own = function (element) {
    serial++;
    var message = describe(element, "pick");
    message.id = serial;
    message.rect = rectOf(element);
    message.view = api.view();
    message.level = 0;
    message.levels = 1;
    recent.push({ id: serial, element: element });
    if (recent.length > 8) recent.shift();
    return message;
  };

  return {
    heard: function (message) {
      if (message.type === "picking") {
        on = message.on === true;
        shieldOn(on);
        hovered = null;
        press = null;
        drag = null;
        dragTo = null;
        texting = false;
        if (!on) {
          if (api.unselect) api.unselect();
          stack = [];
          current = null;
        }
        sayHover();
        sayCurrent();
        return true;
      }
      if (message.type === "level") {
        if (on && (message.step === 1 || message.step === -1)) step(message.step);
        return true;
      }
      if (message.type === "unpick") {
        // Closing the previous card must not remove a newer pick, e.g. after an arrow changed levels.
        if (message.id && (!current || !current.message || message.id !== current.message.id)) return true;
        stack = [];
        current = null;
        currentSaid = "none";
        if (api.unselect) api.unselect();
        sayHover();
        return true;
      }
      return false;
    },
    locate: locate,
    rectOf: rectOf,
    on: function () { return on; },
    own: own,
    elementOf: elementOf,
    kindOf: kindOf,
    tagOf: tagOf,
    // What is drawn of it (frameNotes' layer): the element under the pointer, the one picked (or the area), an area being drawn.
    state: function () {
      return {
        hover: on && !drag && hovered && hovered.isConnected ? hovered : null,
        current: current && current.element.isConnected ? current : null,
        drag: on && drag && dragTo ? [Math.min(drag.x, dragTo.x), Math.min(drag.y, dragTo.y), Math.abs(dragTo.x - drag.x), Math.abs(dragTo.y - drag.y)] : null
      };
    },
  };
}
