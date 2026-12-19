import { tableChannel } from "../drafts.mjs";

// A CSV's or JSONL's table says it is open (the split view's SV6; docs/folders.md "Editing the raw lines"): its raw lines' page (the
// text page's 原文 view, text-view/gate.mjs) reads while a table of the file is open and edits, here (the other pane of a split
// window) or in another window, so that one view writes the file at a time (shared/handover.mjs draftsGate "raw": the table goes
// first whichever opened first, as the document view does over the source). On its own channel (../drafts.mjs tableChannel), never
// the editor's. A table held read only (held.mjs: its 原文 view's words wait in this browser) answers not, so that the raw page that
// writes them may: from the moment it is let go it answers, and says so (`announce`). As it opens and as it goes it says so too, so a
// raw page asks again at once (a round of its gate is 2 s). tests/unit/doc-sessions.mjs.

/**
 * Answers "who" on the channel of document `slug` while `edits()` (the table not held read only); `page` the id it answers with (one
 * load of the page). Says it opened at once (when it edits), and that it went as the page hides. Returns { announce() (it edits
 * now: say so), stop() } or null where the browser has no BroadcastChannel.
 */
export function answerTable({ slug, edits = () => true, page = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, target = globalThis }) {
  let channel = null;
  try {
    channel = new BroadcastChannel(tableChannel(slug));
  } catch {
    return null;
  }
  let gone = false;
  const said = (message) => {
    if (gone) return;
    try {
      channel.postMessage(message);
    } catch {}
  };
  channel.addEventListener("message", (event) => {
    if (event.data?.type === "who" && edits()) said({ type: "here", page });
  });
  const announce = () => {
    if (edits()) said({ type: "here", page, fresh: true });
  };
  const stop = () => {
    if (gone) return;
    said({ type: "gone", page });
    gone = true;
    target.removeEventListener?.("pagehide", stop);
    try {
      channel.close();
    } catch {}
  };
  target.addEventListener?.("pagehide", stop);
  announce();
  return { announce, stop };
}
