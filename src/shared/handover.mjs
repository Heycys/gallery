// Which view of a document may write the reader's words (B2's handover; docs/workbench.md "One view writes at a time"): a file shown
// as a document (the editor's page) and as its source (the text page's) is one file with two kinds of page, each with drafts of
// its own in this browser (./save-receipt.mjs says how a page hands in what waited; editor/page/drafts.mjs reads both kinds of
// draft). Pure: the workbench (state/doc-sessions.ts, state/handoff.ts) and the pages (editor.mjs, text-view/gate.mjs,
// folder-page.mjs) read it alike. tests/unit/doc-sessions.mjs.

import { grantOf } from "./save-receipt.mjs";

/** The views a handover goes between: the document view, the source view of a Markdown or an HTML, the raw lines of a CSV or JSONL. */
export const HAND_VIEWS = Object.freeze(["document", "source", "raw"]);

/**
 * What the view a window goes to may do after the page it leaves answered prepare-close with receipt `receipt` (receiptOf's):
 * grantOf ("edit", "read" or "stay"), save that a page that edits nothing (`editing` false: a source view read only, a page read
 * only whose card lists what a closed page left) holds no edit right to hand over and keeps nobody back: "edit" whatever it
 * answered (its version null, a card of another page's words). What this browser holds of the file then is the next page's to
 * weigh (draftsGate). `shown` false: no page of the file was asked (none showed it): "edit".
 * @returns {"edit" | "read" | "stay"}
 */
export function handGrant(receipt, { editing = true, shown = true } = {}) {
  if (!shown || editing === false) return "edit";
  return grantOf(receipt);
}

/**
 * Why a view goes read only after a handover that granted "read": "stored", words kept in this browser only (the server away, the
 * file busy past the wait); "version", the page told no version it stands by.
 */
export const readWhy = (receipt) => (receipt?.outcome === "stored" ? "stored" : "version");

/**
 * Why a page stays where a handover granted "stay", by its outcome and reason (a page asked with `hold` keeps on it what it could
 * not hand in: editor.mjs, web-page.mjs, data-view/index.mjs): "cards" (a card stands: a conflict, a refusal; a data page's,
 * reason `cards`, kept on the page alone), "late" (the page did not answer in time, went as it was asked, or some of its words were
 * sent and not answered yet: `timeout`, `gone`, `unsure`), "waiting" (words typed for a data page's row not read yet: `waiting`),
 * "page" (a plain page's words not written, refused or the file changed under them, still on the page: `unsaved`), "lost" (words
 * in neither the file nor this browser: the browser would not keep them, `unkept`, or the editor's crash buffer refused).
 */
export function stayWhy(receipt) {
  const reason = receipt?.reason;
  if (receipt?.outcome === "held" || reason === "cards") return "cards";
  if (reason === "timeout" || reason === "gone" || reason === "unsure") return "late";
  if (reason === "waiting") return "waiting";
  if (reason === "unsaved") return "page";
  return "lost";
}

/** The hand a frame of view `view` is given (its `data-hand`, JSON) read back: { grant, why } or null where it says none that fits. */
export function handOf(value) {
  let hand = null;
  try {
    hand = typeof value === "string" ? JSON.parse(value) : value;
  } catch {}
  if (!hand || typeof hand !== "object" || (hand.grant !== "edit" && hand.grant !== "read")) return null;
  return { grant: hand.grant, why: typeof hand.why === "string" ? hand.why : null };
}

/**
 * Whether view `view` ("document": the editor's page; "source": the text page's; "raw": a CSV's or JSONL's raw lines, the text
 * page's too, `drafts.tableOpen` the number of its tables open now: openTableViews's) may write now, by the drafts of the file this
 * browser holds (`drafts`, drafts.mjs draftsOf's shape: { editor: [{ open }], text: [{ open }] }, with `editorOpen` the number of
 * the file's editor tabs open now, a buffer or none: openEditorTabs's) and the hand the window gave it
 * (`hand`, handOf's, or null: opened by its address, a reload, another window). { grant: "edit" | "read", why }:
 * - a hand of "read" reads (its why: stored, version);
 * - the source view reads while an editor tab of the file is open (`editor-open`: the document view edits it, here or in another
 *   window; the one the window is leaving goes a moment later) or one left words not written (`drafts`: the document view writes
 *   them as it opens again);
 * - the document view reads while a text page no longer open left words of the file (`drafts`: the source view writes them, or
 *   the reader drops them on the read-only page's card); a text page still open writes its own;
 * - both left words (an editor's crash buffer, open or not, and a closed text page's): the document view goes first (`edit`, why
 *   `first`): it puts its crash buffer back as it opens (merged by its base, cards where it cannot), the source view reading
 *   meanwhile; once its own are written it reads for the source view's (`drafts`), which the source view checks against its base
 *   (B3). So the source view's 回到文档视图写进去 never leads to a page that sends the reader back (the review of B2, its medium);
 * so that two sets of the reader's words that do not agree never both wait to be written at once: one view writes, the other reads.
 */
export function draftsGate(view, drafts, hand = null) {
  if (hand?.grant === "read") return { grant: "read", why: hand.why ?? "version" };
  // A CSV's or JSONL's raw lines (B4; the split view's SV6): its other view is the table, which keeps no crash buffer in the editor's
  // keys: it reads while a table of the file is open (`tableOpen`, openTableViews's count: `table-open`, here or in another window),
  // else edits. The table goes first whichever opened first, as the document view does over the source.
  if (view === "raw") return drafts?.tableOpen > 0 ? { grant: "read", why: "table-open" } : { grant: "edit", why: null };
  const editor = Array.isArray(drafts?.editor) ? drafts.editor : [];
  const text = Array.isArray(drafts?.text) ? drafts.text : [];
  if (view === "source") {
    if (drafts?.editorOpen > 0 || editor.some((entry) => entry.open)) return { grant: "read", why: "editor-open" };
    if (editor.length > 0) return { grant: "read", why: "drafts" };
    return { grant: "edit", why: null };
  }
  if (text.some((entry) => !entry.open)) return editor.length > 0 ? { grant: "edit", why: "first" } : { grant: "read", why: "drafts" };
  return { grant: "edit", why: null };
}

/** draftsGate's answer as a page marks it on its root (`data-edit-gate`): "edit", or "read:<why>". */
export const gateMark = (gate) => (gate.grant === "edit" ? "edit" : `read:${gate.why ?? "version"}`);
