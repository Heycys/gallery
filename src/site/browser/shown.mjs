// What the window shows, told to the site's page: "opened" (the file it shows now; of two side by side, the left one's) and "conflicts" (how many places in it wait for the
// visitor to choose). Nothing here asks again and again: the workbench's page says that its view changed (a MutationObserver), a document's own page that something in it did.
export const FRAME = ".report-view > iframe.report-frame:not([data-pending]):not([data-warm]):not([data-site-going])"; // (./change.mjs: one on its way out)

/** How many places of a document's page wait for the visitor to choose. */
const conflictsIn = (doc) => doc?.querySelectorAll(".ge-conflicts:not([hidden]) .ge-conflict").length ?? 0;

/**
 * `where(address)`: a promise of { file, kind } of what the workbench shows at `address` (a document's page, or the address in its own bar), null for
 * none; `emit`: the site's page's. The first frame's part (`still(frame)`) is told before the live window's (`live(frame)`).
 */
export function createShown({ where, emit }) {
  let frame = null; // the window told of: the first frame's, or the live one's
  let now = null; // what it shows, as last told
  const pageOf = () => { try { return frame?.contentDocument?.querySelector(frame.classList.contains("gallery-first") ? "iframe[data-first-page]" : FRAME) ?? null; } catch { return null; } };
  const open = (next) => {
    const another = !now || now.file !== next.file || now.kind !== next.kind;
    now = next;
    if (another) emit("opened", { file: next.file, kind: next.kind });
  };
  /** What the live window shows now, asked when its view changed. */
  let asked = "";
  const look = async (again = false) => {
    const mine = frame;
    const page = pageOf();
    let address = null;
    try { address = page ? new URL(page.src).pathname : mine.contentWindow.location.hash; } catch { return; }
    if (address === asked && !again) return;
    asked = address;
    const found = await where(address).catch(() => null);
    if (found && frame === mine && asked === address) open(found);
  };
  return {
    get now() { return now; },
    /** The first frame stands: the document in it. */
    still(element, { file, kind }) { frame = element; asked = ""; now = null; open({ file, kind }); },
    /** The live window took its place. */
    live(element) { frame = element; void look(true); },
    /** A file has another name now: what is told of it is told by that one. */
    renamed(file, to) { if (now?.file === file) now = { ...now, file: to }; },
    /** A file is not there any more, or not by that name. */
    gone(file) { if (now?.file === file) void look(true); },
    /** A page of the live window's begins: the workbench's own (`work`), or one in it. */
    enter(view, work) {
      const begin = () => {
        if (work) {
          new view.MutationObserver(() => { if (frame?.contentWindow === view) void look(); }).observe(view.document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pending", "data-warm", "src"] });
          view.addEventListener("hashchange", () => { if (frame?.contentWindow === view) void look(); });
        } else if (view.document.querySelector("main.doc-page")) {
          let held = 0;
          new view.MutationObserver(() => {
            const count = conflictsIn(view.document);
            if (count === held || !now || pageOf()?.contentWindow !== view) return;
            held = count;
            emit("conflicts", { file: now.file, count });
          }).observe(view.document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
        }
      };
      if (view.document.readyState === "loading") view.document.addEventListener("DOMContentLoaded", begin, { once: true }); else begin();
    },
  };
}
