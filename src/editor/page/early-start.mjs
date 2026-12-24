// When the page loads its editor (docs/editor.md "Starting after the page is drawn"): once the reader sees the page, not
// while it is on its way there. The editor's module evaluated (~50 ms, its styles read once) stood before DOMContentLoaded
// where the browser had it at hand, and before the first frame with it: the page was drawn later for what no reader can use
// yet. What the script below waits for:
//   - `data-doc-ready` (render/kit/ui.js: the kit's first frame, which the workbench swaps a page in on), then a frame of it
//     presented;
//   - or the reader at the page first (a press, a key): at once, and what they pressed is not lost (pressedEarly, below);
//   - or nobody looking (`document.hidden`: no frame comes), or no frame within WAIT ms of the page read: at once.

const WAIT = 600;

/** The page's script that imports the editor (`address`: its module's, as a script's JSON string) when it is time. */
export const editorStartScript = (address) => `document.currentScript.remove(); (() => {
    const root = document.documentElement, types = ["pointerdown", "keydown"];
    let done = false, seen = null, timer = 0;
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
