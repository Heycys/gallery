// When the page loads its editor (docs/editor.md "Starting after the page is drawn"): once the reader sees the page, not
// while it is on its way there. The editor's module evaluated (~50 ms, its styles read once) stood before DOMContentLoaded
// where the browser had it at hand, and before the first frame with it: the page was drawn later for what no reader can use
// yet. What the script below waits for:
//   - `data-doc-ready` (render/kit/ui.js: the kit's first frame, which the workbench swaps a page in on), then a frame of it
//     presented;
//   - or the reader at the page first (a press, a key): at once, and what they pressed is not lost (pressedEarly, below);
//   - or nobody looking (`document.hidden`: no frame comes), or no frame within WAIT ms of the page read: at once.
//
// A link clicked meanwhile is the editor's to follow (its folder says where it leads): left to the browser, a relative one loaded
// its bare address over the document in the workbench's frame ({"ok":false} in its place), a web address that site, and a wikilink
// went nowhere. So the script keeps the last click on a link that no part of the page took, and the editor follows it as soon as
// it can (clickedEarly, below), unless the reader pressed elsewhere since. A web address needs no editor: a tab of its own, at
// once. The browser's as before: an anchor whose element is there, a link to save, another scheme (mailto:), a web address that
// opens apart anyway (a key held, the middle button, target=_blank).

const WAIT = 600;
/** What a reader clicks to go somewhere: a link of the text, a drawing's, an image map's; a wikilink (its target in data-md-href). */
const LINKS = "main a, main area, main [data-md-href]";

/** The page's script that imports the editor (`address`: its module's, as a script's JSON string) when it is time. */
export const editorStartScript = (address) => `document.currentScript.remove(); (() => {
    const root = document.documentElement, types = ["pointerdown", "keydown"];
    let done = false, seen = null, timer = 0, clicked = null;
    const here = (href) => { try { return href.length < 2 || document.getElementById(decodeURIComponent(href.slice(1))); } catch { return null; } };
    const click = (event) => {
      const link = event.defaultPrevented || event.button > 1 ? null : event.target.closest?.("${LINKS}");
      const wiki = link?.hasAttribute("data-md-href");
      const href = wiki ? "" : (link?.getAttribute("data-ge-href") ?? link?.getAttribute("href") ?? link?.getAttribute("xlink:href"))?.trim();
      if (href === undefined || link.hasAttribute("download")) return;
      const web = /^(?:https?:)?\\/\\//i.test(href), apart = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
      if (web ? apart || link.getAttribute("target") === "_blank" : /^(?!file:)[a-z][a-z0-9+.-]*:/i.test(href) || (href[0] === "#" && here(href))) return;
      event.preventDefault();
      if (event.detail > 1) return;
      if (web && !/^(?:localhost|127\\.0\\.0\\.1|\\[::1\\])$/.test(new URL(href, location.href).hostname)) open(href, "_blank", "noopener");
      else clicked = { link, event };
    };
    const pressed = (event) => { if (clicked && !clicked.link.contains(event.target)) clicked = null; };
    const clicks = [["click", click], ["auxclick", click], ["pointerdown", pressed, true]];
    for (const each of clicks) addEventListener(...each);
    window.__galleryClicked = () => {
      for (const each of clicks) removeEventListener(...each);
      delete window.__galleryClicked;
      return clicked;
    };
    const load = () => {
      if (done) return;
      done = true;
      seen?.disconnect();
      clearTimeout(timer);
      for (const type of types) removeEventListener(type, load, true);
      document.removeEventListener("visibilitychange", unseen);
      import(${address});
    };
    const unseen = () => { if (document.hidden) load(); };
    if (document.hidden) return load();
    const drawn = () => root.hasAttribute("data-doc-ready") && (seen?.disconnect(), requestAnimationFrame(() => setTimeout(load, 0)), true);
    if (!drawn()) (seen = new MutationObserver(drawn)).observe(root, { attributes: true, attributeFilter: ["data-doc-ready"] });
    for (const type of types) addEventListener(type, load, { capture: true, passive: true });
    document.addEventListener("visibilitychange", unseen);
    const wait = () => { if (!done) timer = setTimeout(load, ${WAIT}); };
    document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", wait, { once: true }) : wait();
  })();`;

/**
 * Where the reader pressed before the page could be edited: the caret (or the words of one block) the browser left in the
 * page's read-only text, read just before the blocks are made editable (their words are new nodes then). A function that
 * puts it back in the same block once it is editable, focused, so that the press counts and what is typed next goes there;
 * null where there is none, or where the reader is elsewhere by now (a field of the workbench's holds the keys).
 */
export function pressedEarly(doc = document) {
  const selection = doc.getSelection();
  if (!selection || selection.rangeCount === 0 || !doc.hasFocus() || doc.activeElement !== doc.body) return null;
  const blockOf = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.("main [data-ge-block]") ?? null;
  const block = blockOf(selection.anchorNode);
  if (!block || blockOf(selection.focusNode) !== block) return null;
  const count = (node, offset) => {
    const range = doc.createRange();
    range.setStart(block, 0);
    range.setEnd(node, offset);
    return range.toString().length;
  };
  const from = count(selection.anchorNode, selection.anchorOffset);
  const to = count(selection.focusNode, selection.focusOffset);
  const point = (at) => {
    const walker = doc.createTreeWalker(block, 4); // NodeFilter.SHOW_TEXT
    let last = null;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (at <= text.length) return [text, at];
      at -= text.length;
      last = text;
    }
    return last ? [last, last.length] : [block, 0];
  };
  return () => {
    if (!block.isConnected || block.getAttribute("contenteditable") !== "true" || !doc.hasFocus()) return false;
    block.focus({ preventScroll: true });
    const [anchor, anchorAt] = point(from);
    const [focus, focusAt] = point(to);
    doc.getSelection().setBaseAndExtent(anchor, anchorAt, focus, focusAt);
    return true;
  };
}

/**
 * The link the reader clicked before the page could be edited (what the page's script above kept, which keeps no more from now on),
 * read just before the blocks are made editable, as pressedEarly: { keyed, follow }, or null. `follow()`, once they are, clicks
 * it again where it now stands (its block's words may be new nodes), so that the page's own rules for a link say where it goes;
 * `keyed`: with a key held or the middle button, whose meaning the workbench tells the page (session.mjs tabs).
 */
export function clickedEarly(win = window) {
  const clicked = win.__galleryClicked?.();
  if (!clicked) return null;
  const { link, event } = clicked;
  const block = link.closest("main [data-ge-block]");
  const at = block ? [...block.querySelectorAll(LINKS)].indexOf(link) : -1;
  // Its address as the file has it (the served page's href of a file of the folder is where the server hands it out).
  const written = (node) => node.getAttribute("data-md-href") ?? node.getAttribute("data-ge-href") ?? node.getAttribute("href");
  const { type, button, clientX, clientY, ctrlKey, metaKey, shiftKey, altKey } = event;
  return {
    keyed: button === 1 || ctrlKey || metaKey || shiftKey || altKey,
    follow() {
      const now = link.isConnected ? link : block?.querySelectorAll(LINKS)[at];
      if (!now || written(now) !== written(link)) return false;
      now.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: win, detail: 0, button, clientX, clientY, ctrlKey, metaKey, shiftKey, altKey }));
      return true;
    },
  };
}
