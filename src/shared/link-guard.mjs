// A link of a document's that names where it opens (5a-Q2, docs/editor.md "Browser side"): its own target, or the document's
// <base target> for one that has none (an Agent's page may set <base target="_top"> for all its links), read by the browser as
// it follows the link. _top and _parent take the workbench, the window around the document's frame, to the address (about:blank
// too: the workbench gone, whatever it held unsaved); a frame's or a window's name may name the workbench's; _blank with
// rel=opener gives the page it opens a hold on this one. guardTargets(window) stops that on every page the server serves of a
// document (edited, read, presented, a version of 历史版本, the review's "before", a local folder's page) and on a custom page
// (src/server/page-pipeline.mjs, as an inline script: it names nothing outside itself), whatever part of the page the link is
// in, in the text or in a card, in <main> or out of it: a click on such a link that no part of the page took (the editor's,
// 演示视图's and the kit's own handling come first, `defaultPrevented` by then) is taken here, last of all, and the link
// followed by Gallery's rule for links, never into the window it names: a web address in a tab of its own with no opener,
// an anchor of this page in this frame, another program's address (mailto:) handed on in this frame as with no target, and
// any other (about:, data:, javascript:, blob:, file:) not followed; an empty address goes nowhere (it would load the page
// again). What the browser does with no window named is left to it: no target, _self, _blank with no rel=opener (an HTML
// link's: an SVG one's _blank is taken here, its tab opened with no opener), a click with a key that opens it apart (a tab or
// window of its own, a save: Shift, Alt, ⌘ on a Mac and Ctrl elsewhere; the Windows key, which Chrome follows the target with,
// is none), a link to save (download, at this origin or a data: or blob: address: no window is opened). A link to this
// page itself with no anchor goes nowhere (it would load the page again). An exported file has none of this (the kit
// unchanged): there the page is the reader's own, and a link that takes its window takes nothing unsaved. A link the click's
// path does not hold (an SVG <use> of one: the path stops at the <use>) is the workbench's to stop (src/workbench/app/main.tsx
// guardNavigation, where the browser has the Navigation API). Every element of the page is read by the prototypes' own methods
// and getters, taken before the document's markup is, never by its properties (a form's controls name over its).
export function guardTargets(win) {
  // Read before the document's markup is (it may name elements after the document's own methods: <img name="querySelector">).
  const doc = win.document;
  const location = win.location;
  const listen = win.EventTarget.prototype.addEventListener;
  const unlisten = win.EventTarget.prototype.removeEventListener;
  const queryAll = win.Document.prototype.querySelectorAll;
  const listLength = Object.getOwnPropertyDescriptor(win.NodeList.prototype, "length").get;
  const listItem = win.NodeList.prototype.item;
  const namespaceOf = Object.getOwnPropertyDescriptor(win.Element.prototype, "namespaceURI").get;
  const hasAttribute = win.Element.prototype.hasAttribute;
  const matches = win.Element.prototype.matches;
  const attribute = win.Element.prototype.getAttribute;
  const attributeNS = win.Element.prototype.getAttributeNS;
  const baseOf = Object.getOwnPropertyDescriptor(win.Node.prototype, "baseURI").get;
  const open = win.open;
  const ElementOf = win.Element;
  const UrlOf = win.URL;
  const XLINK = "http://www.w3.org/1999/xlink";
  const LINK = "a[*|href], area[href]";
  const HTML_LINK = "a[href], area[href]";
  const HTML_NS = "http://www.w3.org/1999/xhtml";
  // The keys a click opens a link apart with, the browser's (a tab or a window of its own, a save): Shift, Alt, and the platform's
  // own for a tab (⌘ on a Mac, Ctrl elsewhere). Another (the Windows key on Windows, Ctrl on a Mac) leaves the link to its target.
  const mac = /^(?:Mac|iP)/.test(String(win.navigator?.platform ?? ""));

  // The link a click is on, the first of the event's path (in an open shadow tree of the page's too): a field or a button
  // inside it does not keep the browser from following it.
  const linkOf = (event) => {
    for (const node of event.composedPath()) {
      if (node === doc) return null;
      if (!(node instanceof ElementOf)) continue;
      if (matches.call(node, LINK)) return node;
    }
    return null;
  };
  // The window it names: its own target, or (none, or empty) the target of the document's first HTML <base> that has one, as the
  // browser reads it (a <base> inside <svg> or <math> is no HTML one: it names nothing).
  const targetOf = (link) => {
    const own = attribute.call(link, "target");
    if (own) return own;
    const bases = queryAll.call(doc, "base[target]");
    for (let index = 0, count = listLength.call(bases); index < count; index++) {
      const base = listItem.call(bases, index);
      if (namespaceOf.call(base) === HTML_NS && hasAttribute.call(base, "target")) return attribute.call(base, "target") ?? "";
    }
    return own ?? "";
  };
  // (A blank around a name makes it a window's name: none is taken off.)
  const leftToBrowser = (link, target, url) => {
    if (target === "" || /^_self$/i.test(target)) return true;
    if (/^_blank$/i.test(target) && matches.call(link, HTML_LINK) && !/(?:^|\s)opener(?:\s|$)/i.test(attribute.call(link, "rel") ?? "")) return true;
    return Boolean(url && matches.call(link, "[download]") && (url.origin === location.origin || url.protocol === "data:" || url.protocol === "blob:"));
  };

  const last = (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.shiftKey || event.altKey || (mac ? event.metaKey : event.ctrlKey)) return;
    const link = linkOf(event);
    if (!link) return;
    const written = attribute.call(link, "href") ?? attributeNS.call(link, XLINK, "href");
    let url = null;
    try {
      url = written === null || !written.trim() ? null : new UrlOf(written, baseOf.call(link));
    } catch {
      url = null;
    }
    if (leftToBrowser(link, targetOf(link), url)) return;
    event.preventDefault();
    if (!url) return;
    const bare = (address) => {
      const copy = new UrlOf(address);
      copy.hash = "";
      return copy.href;
    };
    if (bare(url.href) === bare(location.href)) {
      if (url.href.includes("#")) location.assign(url.href);
      return;
    }
    if (url.protocol === "http:" || url.protocol === "https:") open.call(win, url.href, "_blank", "noopener");
    else if (!/^(?:about|blob|data|file|filesystem|javascript):$/i.test(url.protocol)) location.assign(url.href);
  };

  // Last of all: a listener the window takes as the click starts down the page runs as it comes back up, after every other
  // (one added while a click goes is never called for it where it was added before; the window's own come first). A click whose
  // way up was stopped (stopPropagation) leaves its listener behind, taken off as the next one starts.
  let waiting = null;
  listen.call(win, "click", (event) => {
    if (waiting) unlisten.call(win, "click", waiting);
    const mine = (late) => {
      unlisten.call(win, "click", mine);
      if (waiting === mine) waiting = null;
      if (late === event) last(late);
    };
    waiting = mine;
    listen.call(win, "click", mine);
  }, true);
}

// The workbench's own window, where the browser has the Navigation API (src/workbench/app/main.tsx; 5a-Q2's review): a navigation
// of it that an element of another document starts (a link, an image map's area, an SVG <use> of a link, a form's button in a
// document's frame: one the guard above never saw, as an SVG <use> of a link, whose click's path stops at the <use>, or a click
// with a key Chrome follows the target with) is stopped, and an http or https address it was to open opened in a tab of its own
// with no opener instead, where a link started it (an <a>, an <area>, an SVG <use> of a link); any other address (about:blank,
// data:, javascript:) not followed, and anything else (a form's submission: its button, or the form itself, an implicit
// submission's source) never sent (the document's page has form-action 'none', which a tab opened here would go around). The
// source element is read by the workbench's own prototype getters, never by its properties: a form's controls name over its own
// (<input name="localName"> made a form read as no form: 5a-Q2's re-review sent a form's words out so). An SVG <use> starts no
// navigation but its link's: Chrome keeps <foreignObject>, and so any HTML form, out of a <use>'s tree. What the workbench does
// itself (a script's navigation: no source element), a navigation of its own document (a link of the workbench's), a change of
// its hash, going back or forward and a reload are its own. A browser without the Navigation API has the guard alone.
export function guardNavigation(win) {
  const navigation = win.navigation;
  if (!navigation || typeof navigation.addEventListener !== "function") return;
  const doc = win.document;
  const open = win.open;
  const nameOf = Object.getOwnPropertyDescriptor(win.Element.prototype, "localName").get;
  const ownerOf = Object.getOwnPropertyDescriptor(win.Node.prototype, "ownerDocument").get;
  const LINKS = new Set(["a", "area", "use"]);
  navigation.addEventListener("navigate", (event) => {
    if (!event.cancelable || event.hashChange || event.navigationType === "traverse" || event.navigationType === "reload") return;
    const source = event.sourceElement;
    if (!source || ownerOf.call(source) === doc) return;
    event.preventDefault();
    let url = null;
    try {
      url = new URL(event.destination.url);
    } catch {}
    const link = LINKS.has(nameOf.call(source)) && event.formData == null;
    if (link && url && (url.protocol === "http:" || url.protocol === "https:")) open.call(win, url.href, "_blank", "noopener");
  });
}
