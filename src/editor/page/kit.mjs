import { COMPONENTS, holdsOnPage, usedComponents } from "../../shared/components/index.mjs";
import { MATH_IGNORED_TAGS } from "../../shared/components/math.mjs";
import { noteScript, pageNonce } from "./ui.mjs";

// The kit's files on the page (docs/editor.md "The kit's files a page brings", 5a-Y). The server puts on a page the tags of
// the kit's files its blocks use (render/assets.mjs usedAssets, by the rule of shared/components/index.mjs usedComponents),
// and a page served without one has none of it. What comes onto the page later and uses one (a block made on it: from "/",
// a paste, a custom block's template, a page taking up what one that is gone left; and what a custom block writes into its
// parts) brings the same files here, by the same rule on its markup, as the server's map lists them for each of the kit's
// components (`kit`: their tags as the render puts them, src/editor/service.mjs blockKit), so that the page holds every file
// a load of it would: the pull reads the page as it is served now and shows it anew where it holds a file the page lacks
// (pull/apply.mjs kitMissing), its undo steps lost. A file is the page's whether it came with the page, by its tag's mark
// (data-doc-kit, data-doc-vendor), or as the editor loaded it since by its address (ui.mjs loadScript), by its path.

const MARKS = ["data-doc-kit", "data-doc-vendor"];
const markOf = (node) => MARKS.filter((name) => node.hasAttribute(name)).map((name) => `${name}=${node.getAttribute(name)}`)[0];
const pathOf = (node) => (node.getAttribute("src") ?? node.getAttribute("href") ?? "").split(/[?#]/)[0];

/** What of the kit (and the vendors it loads) a document `doc` holds: the marks of its tags and the paths its scripts and stylesheets load. */
export function kitLoaded(doc) {
  const loaded = new Set();
  for (const node of doc.querySelectorAll("[data-doc-kit], [data-doc-vendor], script[src], link[href]")) {
    const mark = markOf(node);
    if (mark) loaded.add(mark);
    if (pathOf(node)) loaded.add(pathOf(node));
  }
  return loaded;
}

/** Whether a tag of the kit's (`node`: an element, on a page or not) loads what `loaded` (kitLoaded) holds already: its mark, or its file by its path. */
export const kitHeld = (node, loaded) => {
  const mark = markOf(node);
  return Boolean((mark && loaded.has(mark)) || (pathOf(node) && loaded.has(pathOf(node))));
};

/** The ids (its mark's value) of the kit's tags of `tags` (elements) that `loaded` lacks. */
export const kitLacking = (tags, loaded) => tags.filter((node) => markOf(node) && !kitHeld(node, loaded)).map((node) => markOf(node).split("=")[1]);

/** A tag as the server wrote it (`html`) as an element that will run (what a template's content holds never does), the trusted page's nonce on a script. */
export function tagFrom(html, doc = document) {
  const template = doc.createElement("template");
  template.innerHTML = html;
  const written = template.content.firstElementChild;
  const tag = doc.createElement(written.localName);
  for (const { name, value } of written.attributes) tag.setAttribute(name, value);
  tag.textContent = written.textContent;
  if (written.localName === "script") {
    tag.async = false; // in the order they are put in
    if (pageNonce()) tag.nonce = pageNonce(); // the trusted page runs Gallery's scripts by its nonce alone
  }
  return tag;
}

/** A tag of the kit's whose file the page `doc` has already, by its mark or its path (a package's own tags are never). */
export const onPage = (tag, doc = tag.ownerDocument) => Boolean(markOf(tag)) && kitHeld(tag, kitLoaded(doc));

/**
 * A tag put on the page right after the last of the kit's and the packages' of its kind, as a page is served
 * (render/assets.mjs afterKitTags; `after`: the attribute a package's tags carry, installed.mjs PACKAGE_MARK); a script
 * known to loadScript by its address from now on, which then waits for it rather than loading its file again.
 */
export function putTag(tag, after = null) {
  const doc = tag.ownerDocument;
  const kind = tag.localName;
  const last = [...doc.querySelectorAll(`${kind}[data-doc-kit], ${kind}[data-doc-vendor]${after ? `, ${kind}[${after}]` : ""}`)].at(-1);
  if (last) last.after(tag);
  else (kind === "link" ? doc.head : doc.body).append(tag);
  if (kind === "script" && tag.getAttribute("src")) noteScript(tag);
}

// What a page does not write of what it shows, as the server reads a page (render/assets.mjs markupOf): its comments, and the
// text of its code samples, styles and form fields (the elements KaTeX leaves as they are) and of its scripts of JSON, at any
// depth; their tags stay. Its other scripts stay whole.
const SAMPLES = MATH_IGNORED_TAGS.filter((tag) => tag !== "script").join(", ");
const JSON_TYPE = /^application\/(?:\S+\+)?json$/;
const unread = (node) => {
  if (node.nodeType === 8) return true;
  const parent = node.parentElement;
  if (!parent) return false;
  if (parent.closest(SAMPLES)) return true;
  const script = parent.closest("script");
  return Boolean(script) && JSON_TYPE.test((script.getAttribute("type") ?? "").trim().toLowerCase());
};

/** `root`'s markup as the server reads a page's (render/assets.mjs markupOf): a copy, its comments and the words of its samples out. */
export function markupOf(root) {
  const copy = root.cloneNode(true);
  const walker = root.ownerDocument.createTreeWalker(copy, 0x80 | 0x4); // comments, texts
  const gone = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (unread(node)) gone.push(node);
  gone.forEach((node) => node.remove());
  return copy.outerHTML;
}

let listed = []; // [component id, its tags: { html, node } (node: an element of it, off the page)], as the map lists them (`kit`)
let watching = null;

// The components the map lists whose files the page lacks, by id.
function lacking(doc) {
  const loaded = kitLoaded(doc);
  return new Set(listed.filter(([, tags]) => tags.some(({ node }) => !kitHeld(node, loaded))).map(([id]) => id));
}

/**
 * The files of the kit that `root` (on the page) uses and the page lacks, put on it, in their order: those of each of the
 * kit's components the rule finds in its markup (usedComponents, the render's), as the map lists them. Returns their ids.
 */
export function bringKit(root, components = COMPONENTS) {
  if (!root?.isConnected || listed.length === 0) return [];
  const doc = root.ownerDocument;
  const wanted = lacking(doc);
  if (wanted.size === 0) return [];
  const put = [];
  for (const component of usedComponents(markupOf(root), (each) => holdsOnPage(root, each), components.filter(({ id }) => wanted.has(id)))) {
    const loaded = kitLoaded(doc);
    for (const { html, node } of listed.find(([id]) => id === component.id)[1]) {
      if (kitHeld(node, loaded)) continue;
      const element = tagFrom(html, doc);
      putTag(element);
      loaded.add(markOf(element)).add(pathOf(element));
      put.push(markOf(element).split("=")[1]);
    }
  }
  return put;
}

// What came onto the page that the file has not (yet): the blocks made on it (data-ge-new), the outermost of them.
function madeIn(records) {
  const made = new Set();
  for (const { addedNodes } of records) {
    for (const node of addedNodes) {
      if (node.nodeType !== 1 || !node.isConnected || node.closest("[data-doc-dev]")) continue;
      if (node.matches("[data-ge-new]")) made.add(node);
      else for (const inner of node.querySelectorAll("[data-ge-new]")) made.add(inner);
    }
  }
  return [...made].filter((node) => ![...made].some((other) => other !== node && other.contains(node)));
}

/**
 * From now on, what comes onto the page `doc` brings the files of the kit it uses (bringKit), `kit` being the map's: the
 * tags of each of the kit's components that asks for files, by its id.
 */
export function watchKit(kit, doc = document) {
  listed = Object.entries(kit ?? {}).filter(([, tags]) => Array.isArray(tags)).map(([id, tags]) => [id, tags.map((html) => ({ html, node: tagFrom(html, doc) }))]);
  watching?.disconnect();
  watching = null;
  if (listed.length === 0) return;
  watching = new doc.defaultView.MutationObserver((records) => {
    for (const root of madeIn(records)) bringKit(root);
  });
  watching.observe(doc.body, { childList: true, subtree: true });
}
