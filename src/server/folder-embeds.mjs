import { parse } from "parse5";
import { blockIdsOf } from "../formats/markdown/block-ids.mjs";
import { commentSpans } from "../formats/markdown/obsidian-marks.mjs";
import { parseMarkdown, parseTree, syntaxOf } from "../formats/markdown/parse.mjs";
import { renderView } from "../formats/markdown/render.mjs";
import { DROPPED, safeHref, safeSrc } from "../formats/markdown/sanitize.mjs";
import { escapeAttribute, escapeText } from "../shared/escape.mjs";
import { folderPictureUrl } from "../shared/media.mjs";
import { REMOTE_OFF, remotePicture } from "../shared/remote-picture.mjs";
import { blockAnchor, blockFor, headingFor, wikiTarget } from "./folder-links.mjs";

// A vault's embeds of notes (docs/folders.md "Links", "Embeds of notes"; Obsidian alignment S10, E14 of the alignment table): on a
// vault's Markdown page an `![[笔记]]`, `![[笔记#小节]]` or `![[笔记#^id]]` is a read-only atom of its view (render.mjs: what the file
// says of it, written back as it is), which its page (editor/page/folder-embeds.mjs) shows opened, as Obsidian's reading view does:
// the note's words (the whole of it, the part under that heading, or that block) read only in a box under the atom's words. This
// is what the page asks the folder's runtime for (GET /__gallery/folder/embeds): what each embed of the page shows, made here of
// the embedded note's own view and nothing else, read as the runtime reads any document of the folder (its records alone: a note
// of the vault Gallery lists; never a file out of the folder).
//
// The HTML of a note shown so is its view's (the Markdown format's: already the safe preview's, sanitize.mjs, a file's HTML made
// safe as its own page shows it), read again here as a browser reads it (parse5) and built anew by hand, as sanitize.mjs builds
// a file's HTML: what sanitize.mjs drops whole (a script, a style, a frame, a form, an SVG…: DROPPED) goes with what it holds, an
// attribute of an event (on…), an id, contenteditable, srcset and any of Gallery's own marks (data-ge-…, data-doc-dev, the blocks'
// ids, the page's and the file's ids) never kept, a link's address kept as sanitize.mjs keeps one (safeHref), a picture's
// (safeSrc) shown through the folder's media route of the embedded note (its address as written in data-ge-src, as the
// page's own pictures: folder-view.mjs servedView), a picture of the web the folder's settings show none of their grey
// stand-in. Nothing of it is the page's file, nothing of it is written: the page shows it in nodes of its own (data-doc-dev).
//
// What a note shows in an embed is what Obsidian's reading view shows of it (Obsidian draws an embed so, in either view of the page:
// TR preview.embed, its words a .markdown-rendered), whatever the page shows of its own words (live preview's rules, the
// alignment's H1–H6): its comments none of it (`%%…%%` on one line and a block comment, H1 and H2; an HTML comment, H3), nor the
// markers of its block ids (`^id` at a paragraph's end, or alone on a line after a block: H5, H6). readingOf leaves them out of the
// note's view (its text blocks' characters, mapped to the file's, render.mjs; nothing of the view's own made again).
//
// An embed in the note shown is shown opened in it too, up to EMBED_DEEPEST levels below the page; one that would show again
// what holds it (the page itself, a note it is in, A in B in A: the same note and the same part of it) is not opened, nor one past
// those levels, nor one past EMBED_MOST notes opened for one page: a line in its box says why (`stop`). The links of a note shown
// that lead to nothing are marked (data-ge-missing), as they lead from that note (the kit draws them paler, as on its own page).
// A note read for one page is read once (its view, its reading of it), whatever parts of it the page shows; past the HTML the page
// may be shown in all (EMBED_HTML_MOST), no note more is read.
//
// A peek (0.5.2 双链, docs/folders.md "Links, peeks and backlinks": ./folder-peek.mjs) shows a note the same way, of any Markdown
// folder (`snippet`): the part a link leads to (its block, a heading's section, else the whole note) built as an embed's HTML
// is, its embeds none opened (links, as written), its HTML cut where it comes to `most` characters (the elements it is in closed).

/** The most levels of embeds shown opened below a page (its own embeds the first). */
export const EMBED_DEEPEST = 5;
/** The most notes shown opened for one page, at any level (an embed past them says so). */
export const EMBED_MOST = 60;
/** The most characters of HTML the notes shown for one page come to (one past them says so, as one past EMBED_MOST). */
export const EMBED_HTML_MOST = 2_000_000;
/** A note larger than this (its file's bytes) is not shown opened (its box says so): its own page shows it. */
export const EMBED_FILE_MOST = 512 * 1024;
// The most answers made for one page in all (the lines saying why one was not opened among them): past them an embed stays a link.
const PARTS_MOST = EMBED_MOST * 4;

const HTML = "http://www.w3.org/1999/xhtml";
const VOID = new Set(["area", "br", "col", "hr", "img", "wbr"]);
const WEB = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
// Attributes kept of an element of the view (the kit's classes, a table's spans, a picture's size, an ordered list's start…), and any
// data- attribute but Gallery's own marks (below); a style the view's own (sanitize.mjs keeps a colour and a fill of a vault's inline
// HTML, a picture's ratio) kept unless it names anything that loads or moves (url(, a position…).
const KEPT = new Set(["class", "href", "src", "alt", "title", "width", "height", "colspan", "rowspan", "align", "style", "start", "reversed", "type", "value", "open", "hidden", "lang", "dir", "datetime", "cite"]);
const OWN_MARKS = /^data-(?:ge-|doc-dev$|doc-id$|doc-file$|block-id$|md-model$)/;
const DATA = /^data-[a-z0-9][a-z0-9-]*$/;
const UNSAFE_STYLE = /url\s*\(|expression|@import|\\|javascript:|behavior|binding|position|image-set|element\s*\(/i;

/**
 * The embeds of a vault's pages, the folder's runtime's (folder-runtime.mjs): `answer(from, insides)` what the page of document
 * `from` shows of each embed `inside` (what stands between `![[` and `]]`, its atom's data-md-href).
 *   docs():               the folder's documents ({ id, path }: the store's list, what a wikilink finds)
 *   pathOf(id):           a document's path in the folder (posix), or null
 *   isMarkdown(id):       whether it is a Markdown document (only a note is shown opened: a Gallery document, a PDF stay links)
 *   read(id):             { view, full } (its Markdown view, the folder's dialect; full(): its view with its characters mapped, as
 *                         render.mjs makes one, where `view` maps none: the worker's light one) or { problem: "large" | "unreadable" }
 *   missingOf(id, links): which of { wiki, href } lead to nothing from it (folder-runtime.mjs missingOf)
 *   inner:                a folder of a vault added alone (folder-links.mjs vaultInner)
 *   remote:               whether the folder's settings show pictures of the web
 *   address(path):        a server's address as the page is served it (its folder's base before it: workspaceAddress)
 * Answers { embeds: { [inside]: key | null }, parts: { [key]: part }, read: Set of the ids read, self }: a part { kind: "note", from:
 * its document's id, html } or { kind: "stop", why: "self" | "cycle" | "deep" | "many" | "large" | "unreadable" | "section" | "block" };
 * an embed of a note's html that is shown opened carries its part's key in data-ge-embed-part. null: none shown (no note of that
 * name, several, one of another kind): the page keeps the link. `self`: whether a part of the page `from` itself is shown (its
 * `![[本页#小节]]`, `![[#小节]]`, at any level): the page then asks again as its own file changes too (folder-runtime.mjs embedsTold).
 */
export function createEmbeds({ docs, pathOf, isMarkdown, read, missingOf, inner = () => "", near = () => false, remote = () => true, address = (value) => value }) {
  async function answer(from, insides) {
    const state = { from, self: false, full: false, parts: {}, made: 0, opened: 0, size: 0, read: new Set([from]), views: new Map(), readings: new Map(), list: docs() };
    const embeds = {};
    const fromPath = pathOf(from);
    for (const inside of insides) embeds[inside] = fromPath === null ? null : await expand(from, fromPath, inside, [`${from}#`], 1, state);
    return { embeds, parts: state.parts, read: state.read, self: state.self };
  }

  const part = (state, value) => {
    if (state.made >= PARTS_MOST) return null;
    const key = `e${++state.made}`;
    state.parts[key] = value;
    return key;
  };

  // What embed `inside` of document `fromId` (at `fromPath`) shows, `chain` the notes and parts that hold it (the page's whole first).
  async function expand(fromId, fromPath, inside, chain, depth, state) {
    const found = wikiTarget(state.list, fromPath, inside, { inner: inner(), near: near() });
    if (found.ambiguous || found.missing !== undefined) return null;
    const targetId = found.doc ? found.doc.id : fromId;
    if (!isMarkdown(targetId)) return null;
    const sub = String(found.heading ?? "").trim();
    const key = `${targetId}#${sub}`;
    state.read.add(targetId);
    if (chain.includes(key)) return part(state, { kind: "stop", why: chain[0] === key ? "self" : "cycle" });
    if (targetId === state.from) state.self = true; // a part of the page itself (shown, or a line saying why: it may come to be there)
    if (depth > EMBED_DEEPEST) return part(state, { kind: "stop", why: "deep" });
    // Past the most notes, or once one did not fit in the HTML one page shows (EMBED_HTML_MOST): no note more read (nothing of it paid for).
    if (state.opened >= EMBED_MOST || state.full) return part(state, { kind: "stop", why: "many" });
    state.opened += 1;
    if (!state.views.has(targetId)) state.views.set(targetId, await Promise.resolve(read(targetId)).catch(() => ({ problem: "unreadable" })));
    const got = state.views.get(targetId);
    if (!got?.view) return part(state, { kind: "stop", why: got?.problem === "large" ? "large" : "unreadable" });
    // Its reading (its view read as a browser reads it, what Obsidian's reading view shows none of left out) once for every part;
    // of a view that maps none of its characters (the worker's light one) where there is something to leave out, the note's view
    // made with them first (`full`: the runtime's, its text read already).
    if (!state.readings.has(targetId)) {
      if (!mapped(got.view) && wantsReading(got.view) && typeof got.full === "function") {
        const made = await Promise.resolve().then(() => got.full()).catch(() => null);
        if (made?.text) got.view = made;
      }
      state.readings.set(targetId, readingOf(got.view));
    }
    const picked = pick(got.view, sub, state.readings.get(targetId));
    if (picked.missing) return part(state, { kind: "stop", why: picked.missing });
    const links = linksOf(picked.nodes);
    const missing = await Promise.resolve(missingOf(targetId, { wiki: links.wiki, href: links.href })).catch(() => null);
    const nested = new Map();
    const targetPath = pathOf(targetId) ?? fromPath;
    for (const atom of links.embeds) {
      const value = attribute(atom, "data-md-href") ?? "";
      nested.set(atom, value ? await expand(targetId, targetPath, value, [...chain, key], depth + 1, state) : null);
    }
    const html = (picked.title ? `<h1>${build(picked.title.childNodes, { targetId, missing, nested })}</h1>\n` : "") + build(picked.nodes, { targetId, missing, nested });
    if (state.size + html.length > EMBED_HTML_MOST) {
      state.full = true;
      return part(state, { kind: "stop", why: "many" });
    }
    state.size += html.length;
    return part(state, { kind: "note", from: targetId, html });
  }

  // A picture of the note `targetId` written `src` as its page serves it (folder-view.mjs servedView): its attributes' text.
  function picture(targetId, src, wiki) {
    if (WEB.test(src.trim())) {
      if (!remote() && remotePicture(src)) return ` src="${escapeAttribute(REMOTE_OFF)}" data-ge-src="${escapeAttribute(src)}" data-md-remote="" title="${escapeAttribute(src)}"`;
      return /^(?:https?:)?\/\//i.test(src.trim()) ? ` src="${escapeAttribute(src)}"` : "";
    }
    return ` src="${escapeAttribute(address(folderPictureUrl(targetId, src, wiki)))}" data-ge-src="${escapeAttribute(src)}"`;
  }

  // The HTML of `nodes` (parse5's) as above: `missing` the links that lead to nothing from the note, `nested` its embeds' keys.
  // `budget` (a peek's: { most, spent, cut }): no node started once `spent` and what is built come to `most` characters, a text cut
  // there (an ellipsis after it), the elements it is in closed; `cut` then true, `spent` counting what was built.
  function build(nodes, { targetId, missing, nested, budget = null }) {
    const gone = { wiki: new Set(missing?.wiki ?? []), href: new Set(missing?.href ?? []) };
    let out = "";
    const room = () => budget.most - budget.spent - out.length;
    const walk = (node) => {
      if (budget?.cut) return;
      if (budget && room() <= 0) return void (budget.cut = true);
      if (node.nodeName === "#text") {
        const text = escapeText(node.value);
        if (!budget || text.length <= room()) return void (out += text);
        let kept = "";
        for (const character of node.value) {
          const one = escapeText(character);
          if (kept.length + one.length > room()) break;
          kept += one;
        }
        out += `${kept}…`;
        budget.cut = true;
        return;
      }
      if (!node.tagName || node.namespaceURI !== HTML || DROPPED.has(node.tagName)) return;
      // An HTML comment of the note (a vault's page shows it faint, a block or an atom of it): Obsidian's reading view none.
      if (attribute(node, "data-md-kind") === "comment") return;
      const tag = node.tagName;
      let attributes = "";
      const wiki = node.attrs.some((each) => each.name === "data-md-wiki");
      for (const { name, value } of node.attrs) {
        if (name.startsWith("on") || OWN_MARKS.test(name) || !(KEPT.has(name) || DATA.test(name))) continue;
        if (name === "href" && !safeHref(value)) continue;
        if (name === "style" && (UNSAFE_STYLE.test(value) || value.length > 500)) continue;
        if (name === "src") {
          if (tag === "img" && safeSrc(value)) attributes += picture(targetId, value, wiki);
          continue;
        }
        attributes += ` ${name}="${escapeAttribute(value)}"`;
      }
      const href = attribute(node, "data-md-href");
      if (href !== null && gone.wiki.has(href)) attributes += ' data-ge-missing=""';
      if (tag === "a" && href === null && gone.href.has(attribute(node, "href") ?? "")) attributes += ' data-ge-missing=""';
      const key = nested.get(node);
      if (key) attributes += ` data-ge-embed-part="${escapeAttribute(key)}"`;
      // A peek's: an element whose start tag alone goes past what is left (a picture's alt, a link's title of thousands of
      // characters) not started, the HTML cut there (the review's: an alt of 200,000 "&" came to a million characters).
      if (budget && tag.length + attributes.length + 2 > room()) return void (budget.cut = true);
      out += `<${tag}${attributes}>`;
      if (VOID.has(tag)) return;
      for (const child of node.childNodes ?? []) walk(child);
      out += `</${tag}>`;
    };
    for (const node of nodes) walk(node);
    if (budget) budget.spent += out.length;
    return out;
  }

  /**
   * What a peek shows of Markdown document `targetId` (./folder-peek.mjs): { html, cut } (cut: its HTML stopped at `most`
   * characters) with `missing: "block"` where `block` names no block of it (the whole note shown), or { problem: "large" |
   * "unreadable" } (none read: too large, its view too costly, not read). `block` the block a link leads to as the folder's resolve
   * says it (a heading's id: its section; another block's: that block; "top" or none: the whole note, pickAt). Read as an embed
   * reads a note (`read`), built as an embed's part is (build), its embeds none opened: their links as written. `reading` (a
   * vault's): what Obsidian's reading view shows none of left out (readingOf); else its view as it is. `links` (a vault's): its
   * links that lead to nothing from it marked. `name`: the name its peek's head says, its big title then not said again.
   */
  async function snippet(targetId, { block = null, most = 6000, reading = true, links = true, name = null } = {}) {
    if (!isMarkdown(targetId)) return { problem: "unreadable" };
    const got = await Promise.resolve(read(targetId)).catch(() => ({ problem: "unreadable" }));
    if (!got?.view) return { problem: got?.problem === "large" ? "large" : "unreadable" };
    let view = got.view;
    if (reading && !mapped(view) && wantsReading(view) && typeof got.full === "function") {
      const made = await Promise.resolve().then(() => got.full()).catch(() => null);
      if (made?.text) view = made;
    }
    const main = reading ? readingOf(view) : firstOf(parse(String(view?.text ?? "")), "main");
    const picked = pickAt(view, block, main);
    const found = links ? linksOf(picked.nodes) : null;
    const missing = found && (found.wiki.length || found.href.length) ? await Promise.resolve(missingOf(targetId, { wiki: found.wiki, href: found.href })).catch(() => null) : null;
    const budget = { most, spent: 0, cut: false };
    const made = { targetId, missing, nested: new Map(), budget };
    const title = picked.title && wordsOf(picked.title).trim() !== String(name ?? "").trim() ? `<h1>${build(picked.title.childNodes, made)}</h1>\n` : "";
    const html = title + build(picked.nodes, made);
    return { html, cut: budget.cut, ...(picked.missing ? { missing: picked.missing } : {}) };
  }

  return { answer, snippet };
}

const attribute = (node, name) => node.attrs?.find((each) => each.name === name)?.value ?? null;
const elementsOf = (node) => (node?.childNodes ?? []).filter((child) => child.tagName);
const classOf = (node) => ` ${attribute(node, "class") ?? ""} `;
const LEVEL = /^h([1-6])$/;

/**
 * What of a note's view `view` an embed shows, `sub` what follows its `#` ("" the whole note): { nodes (parse5's elements), title (the
 * note's big title's heading, shown as an <h1> first, or null) } or { missing: "section" | "block" }. The whole note: its words without
 * its front matter, its big title shown where the note writes one (`# 标题` first; a title from its name or its front matter is
 * none of its words); a heading: it and what follows it up to the next heading of its level or above; a block (`^id`): that block
 * (an item in a list of its kind). `main`: the view's <main> as an embed shows it (readingOf's: read once for every part of a note).
 */
export function pick(view, sub, main = readingOf(view)) {
  const top = elementsOf(main);
  const header = top.find((each) => each.tagName === "header" && classOf(each).includes(" doc-header "));
  const body = top.filter((each) => each !== header);
  const title = view?.title?.source === "heading" && header ? elementsOf(header).find((each) => each.tagName === "h1") ?? null : null;
  const whole = { nodes: body, title };
  if (!sub) return whole;
  if (blockAnchor(sub)) {
    const block = blockFor(view, sub);
    if (block === null) return { missing: "block" };
    if (block === "top") return { nodes: [], title };
    const element = byBlock(main, block);
    if (!element) return { missing: "block" };
    return blockAlone(element);
  }
  const heading = headingFor(view?.headings ?? [], sub, { wiki: true, nested: true });
  if (!heading) return { missing: "section" };
  if (heading.title) return whole;
  const element = byBlock(main, heading.id);
  if (!element) return { missing: "section" };
  return sectionOf(body, element);
}

/**
 * What of a note's view `view` a peek shows (./folder-peek.mjs), `block` the block a link leads to as the folder's resolve says it
 * (folder-runtime.mjs resolve: a heading's id, a block's, "top" the big title, null none): a heading's section (pick's), another
 * block alone (pick's `^id`), else the whole note; { nodes, title } as pick's, `missing: "block"` with the whole note where no
 * block of `main` has that id (one in a comment its reading left out).
 */
export function pickAt(view, block, main = readingOf(view)) {
  const whole = pick(view, "", main);
  if (!block || block === "top") return whole;
  const element = byBlock(main, block);
  if (!element) return { ...whole, missing: "block" };
  if (LEVEL.test(element.tagName ?? "")) return sectionOf(elementsOf(main).filter((each) => !(each.tagName === "header" && classOf(each).includes(" doc-header "))), element);
  return blockAlone(element);
}

// A block shown alone (a `^id`'s): an item in a list of its kind, any other the element.
function blockAlone(element) {
  if (element.tagName === "li") {
    const list = element.parentNode?.tagName === "ol" ? "ol" : "ul";
    return { nodes: [{ nodeName: list, tagName: list, namespaceURI: HTML, attrs: [], childNodes: [element] }], title: null };
  }
  return { nodes: [element], title: null };
}

// A heading's section of `body` (the note's blocks, its header none): it and what follows it up to the next heading of its level or
// above, or its footnotes; a heading not among them (in a quote, a callout) alone.
function sectionOf(body, element) {
  const at = body.indexOf(element);
  if (at < 0) return { nodes: [element], title: null };
  const level = Number(LEVEL.exec(element.tagName)?.[1] ?? 6);
  const nodes = [element];
  for (const next of body.slice(at + 1)) {
    const depth = LEVEL.exec(next.tagName)?.[1];
    if (depth && Number(depth) <= level) break;
    if (next.tagName === "section" && classOf(next).includes(" doc-md-footnotes ")) break;
    nodes.push(next);
  }
  return { nodes, title: null };
}

// The words of a parse5 node (its text nodes').
const wordsOf = (node) => (node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(wordsOf).join(""));

// The first element of `node` named `tag` (parse5's), or null.
function firstOf(node, tag) {
  for (const child of node?.childNodes ?? []) {
    if (child.tagName === tag) return child;
    const found = child.tagName ? firstOf(child, tag) : null;
    if (found) return found;
  }
  return null;
}

/** A note's Markdown view made here, its characters mapped (the format's own: ../formats/markdown/index.mjs view), `text` its file's. */
export const noteView = (text, options = {}) => renderView(parseMarkdown(String(text ?? ""), syntaxOf(options?.dialect)), options);
// Whether a view maps its text blocks' characters to the file's (render.mjs's own; the worker's light one none).
const mapped = (view) => (view?.blocks ?? []).some((block) => Array.isArray(block.from));
// Whether a view holds what an embed leaves out (a comment's `%%`, a block id that names a block): its reading then maps them.
const wantsReading = (view) => typeof view?.md === "string" && (view.md.includes("%%") || blockIdsOf(view).length > 0);
// A block id's marker at the end of a line (../formats/markdown/block-ids.mjs reads one so).
const MARKER = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/;
// What the view's text blocks hold that is no character of theirs (render.mjs: an atom, a formula, a line break).
const atomic = (node) => node.tagName === "br" || / (?:doc-md-atom|doc-math-inline) /.test(classOf(node));

/**
 * What of a note's Markdown view `view` Obsidian's reading view reads as nothing: [from, to) of its source (`view.md`) each, in
 * order. Its comments (`%%…%%` on one line, a block comment: obsidian-marks.mjs commentSpans, read off the note's syntax tree, as
 * the view reads a #tag) and the markers of its block ids (each `^id` that names a block: blockIdsOf, from the white space before it
 * to its line's end; one alone on its line all of its paragraph). None for a view that maps none of its characters (no `md`).
 */
export function unreadOf(view) {
  const md = typeof view?.md === "string" ? view.md : null;
  if (md === null || !Array.isArray(view?.units)) return [];
  const spans = [];
  if (md.includes("%%")) {
    try {
      // Its tree the view's own (each unit's node, render.mjs: none read again), else read here.
      const top = view.units.filter((unit) => unit.parent === null);
      const tree = top.length > 0 && top.every((unit) => unit.node) ? { type: "root", children: top.map((unit) => unit.node) } : parseTree(md, null, { obsidian: true });
      spans.push(...commentSpans(md, tree));
    } catch {}
  }
  for (const { at } of blockIdsOf(view)) {
    const start = Math.max(md.lastIndexOf("\n", at - 1), md.lastIndexOf("\r", at - 1)) + 1;
    const found = MARKER.exec(md.slice(start, at));
    if (found) spans.push([start + found.index, at]);
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

/**
 * The <main> of a note's Markdown view `view` (parse5's), as an embed shows it: what Obsidian's reading view reads as nothing left
 * out (unreadOf). A text block's characters (the view's `blocks`: each mapped to its source, render.mjs) that lie in one go, and
 * an atom of it that does (a wikilink in a comment); an element of it then left with nothing (a format around a comment), a
 * paragraph left with nothing (one that was a comment, a block id's marker alone), and a block of the note that lies in a comment
 * whole (a block comment's paragraphs, a list in one). A text block whose characters the walk does not find as the view counted
 * them (an atom it took for words) is left as it is. Its HTML comments go as the embed is built (build: data-md-kind="comment").
 */
export function readingOf(view) {
  const spans = unreadOf(view);
  const document = parse(String(view?.text ?? ""), { sourceCodeLocationInfo: spans.length > 0 });
  const main = firstOf(document, "main");
  if (main && spans.length > 0) leaveOut(main, view, spans);
  return main;
}

// The text blocks of `view` read in `main` (parse5's, with its source's places), what lies in `spans` taken out (readingOf).
function leaveOut(main, view, spans) {
  // Whether source offset `at` lies in one of `spans` (sorted, none inside another: the last that starts at or before it).
  const unread = (at) => {
    if (typeof at !== "number" || at < 0) return false;
    let [from, to] = [0, spans.length];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (spans[middle][0] <= at) from = middle + 1;
      else to = middle;
    }
    return from > 0 && at < spans[from - 1][1];
  };
  const inside = (from, to) => from >= 0 && to > from && spans.some(([start, end]) => start <= from && to <= end);
  // The page's own: its text, its atoms (none inside another), and the elements by where their content starts.
  const items = []; // { node, at, atom }
  const byStart = new Map();
  const walk = (node, inAtom) => {
    for (const child of node.childNodes ?? []) {
      const at = child.sourceCodeLocation?.startOffset ?? -1;
      if (child.nodeName === "#text") {
        if (!inAtom) items.push({ node: child, at, atom: false });
        continue;
      }
      if (!child.tagName) continue;
      const own = !inAtom && atomic(child);
      if (own) items.push({ node: child, at, atom: true });
      const content = child.sourceCodeLocation?.startTag?.endOffset;
      if (content !== undefined) byStart.set(content, child);
      walk(child, inAtom || own);
    }
  };
  walk(main, false);
  const first = (at) => {
    let [from, to] = [0, items.length];
    while (from < to) {
      const middle = (from + to) >> 1;
      if (items[middle].at < at) from = middle + 1;
      else to = middle;
    }
    return from;
  };
  const emptied = new Set();
  const gone = (node) => {
    const parent = node.parentNode;
    if (!parent) return;
    parent.childNodes.splice(parent.childNodes.indexOf(node), 1);
    node.parentNode = null;
    emptied.add(parent);
  };
  const hollow = (node) => (node.childNodes ?? []).every((child) => (child.nodeName === "#text" ? !child.value.trim() : !child.tagName ? true : !atomic(child) && child.tagName !== "img" && hollow(child)));
  for (const block of view.blocks ?? []) {
    if (block.kind !== "text" || !Array.isArray(block.from) || !block.from.some(unread)) continue;
    const own = [];
    for (let at = first(block.at); at < items.length && items[at].at < block.end; at++) own.push(items[at]);
    const texts = own.filter((each) => !each.atom);
    const atoms = own.filter((each) => each.atom);
    if (texts.reduce((sum, each) => sum + each.node.value.length, 0) !== block.from.length) continue;
    let index = 0;
    for (const { node } of texts) {
      let kept = "";
      for (const character of node.value) {
        // (A character of two units counts two in the view's map, as it does in a JavaScript string.)
        if (!unread(block.from[index])) kept += character;
        index += character.length;
      }
      if (kept === node.value) continue;
      node.value = kept;
      if (!kept) gone(node);
    }
    // (A cell's list's tags and pictures are items of its map but no atoms: render.mjs cellWords, cellPictureOf.)
    const placed = (block.atomAt ?? []).filter((item) => item.kind !== "cell-list" && item.kind !== "cell-picture");
    if (atoms.length === placed.length) atoms.forEach(({ node }, at) => inside(placed[at].start, placed[at].end) && gone(node));
    const host = byStart.get(block.at);
    // What was left with nothing (a format around a comment's words), up to the block's own element; a paragraph so, all of it.
    for (const node of [...emptied]) {
      for (let at = node; at && at !== host && at.parentNode && hollow(at) && !at.attrs?.some((each) => each.name === "data-block-id"); ) {
        const parent = at.parentNode;
        gone(at);
        at = parent;
      }
    }
    emptied.clear();
    if (host?.tagName === "p" && host.parentNode && hollow(host)) gone(host);
  }
  // A block of the note in a comment whole (a block comment's paragraphs and lists): none of it.
  const whole = new Set((view.units ?? []).filter((unit) => unit.id && inside(unit.start, unit.end)).map((unit) => unit.id));
  if (whole.size > 0) {
    const drop = (node) => {
      for (const child of [...(node.childNodes ?? [])]) {
        if (!child.tagName) continue;
        if (whole.has(attribute(child, "data-block-id") ?? "")) gone(child);
        else drop(child);
      }
    };
    drop(main);
  }
}

// The element of `root` whose data-block-id is `id`, or null.
function byBlock(root, id) {
  const stack = [...(root?.childNodes ?? [])];
  while (stack.length) {
    const node = stack.shift();
    if (!node.tagName) continue;
    if (attribute(node, "data-block-id") === id) return node;
    stack.unshift(...(node.childNodes ?? []));
  }
  return null;
}

// The links of `nodes`: its atoms' wikilinks' and embeds' insides (`wiki`), its internal Markdown links' addresses (`href`: no scheme,
// no "//", no anchor alone), and its embeds of notes (`embeds`: atoms of kind embed naming a target, its pictures none).
function linksOf(nodes) {
  const wiki = new Set();
  const href = new Set();
  const embeds = [];
  const stack = [...nodes].reverse();
  while (stack.length) {
    const node = stack.pop();
    if (!node?.tagName) continue;
    const target = attribute(node, "data-md-href");
    if (target !== null) {
      wiki.add(target);
      if (attribute(node, "data-md-kind") === "embed" && target) embeds.push(node);
    } else if (node.tagName === "a") {
      const value = attribute(node, "href") ?? "";
      if (value && !value.includes(":") && !value.startsWith("//") && !value.startsWith("#")) href.add(value);
    }
    stack.push(...[...(node.childNodes ?? [])].reverse());
  }
  return { wiki: [...wiki], href: [...href], embeds };
}
