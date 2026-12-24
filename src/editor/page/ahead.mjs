import { OPENED } from "../../shared/session.mjs";
import { postAnswer } from "./post.mjs";

// A page loaded before its opening (docs/workbench.md "Loaded ahead"): the workbench starts a document's page as the reader presses its
// row, before the button is let go. Its frame says so (data-ahead) and so does its address (?ahead: the server makes the page as no
// opening of the document, src/server/folder-runtime.mjs editorPage). Until the press is a click the editor does not start: no session, no
// commit, nothing of an earlier page's kept words put back, nothing told to the server. A press that is no click (a drag, a menu) takes the
// frame away, and nothing happened. The click says OPENED on the page's window (src/shared/session.mjs) with the mark at "open": a page that
// is none of the document's yet goes on (src/server/page-scripts.mjs notAheadPage). The editor starts at the second OPENED, the mark taken
// off, once the page is the one shown: started at the click it held the main thread before the page could be swapped in (a page already
// there at the click was shown 250 ms after it, its editor starting first, where it had been ready at 20).

const waits = () => {
  try {
    return window.frameElement?.hasAttribute("data-ahead") === true;
  } catch {
    return false; // a frame of another origin
  }
};

/** `run()` once the page is opened and shown: now, unless it is loaded ahead. */
export function onceOpened(run) {
  if (!waits()) return run();
  const said = () => {
    if (waits()) return;
    removeEventListener(OPENED, said);
    run();
  };
  addEventListener(OPENED, said);
}

/**
 * The page is opened (called as the editor starts): one loaded ahead has the server do what opening the document does (POST
 * folder/opened), and its address is the document's from here on (what it asks for by it again is no page made ahead).
 */
export function tellOpened({ slug, token }) {
  const url = new URL(location.href);
  if (!url.searchParams.has("ahead")) return;
  url.searchParams.delete("ahead");
  history.replaceState(history.state, "", url);
  void postAnswer("/__gallery/folder/opened", token, { slug });
}
