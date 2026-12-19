import { ASKED_EVENT, ASKED_GLOBAL, ASKED_ROUTE } from "../../shared/workspace-query.mjs";
import { postJson } from "./post.mjs";

// What the blocks of this document asked of the cards, kept for its export (docs/folders.md "Cards across folders"): the kit
// tells the page each answered query of a block of this document (ASKED_EVENT, src/render/kit/runtime/workspace.js), and the
// page, which holds the token, says it to its folder (POST ASKED_ROUTE { doc, kind, table }, checked as any write: the Host, the
// Origin, the token). The query itself is a read and keeps nothing (Astra's security review of 2026-12-12, its finding on the cards' query: a
// GET of any page wrote what a later export embeds). Each kind said once a page, a table again only when another was said
// since (the folder keeps the tables last asked last); one the server did not take said again the next time it is asked. The
// blocks query as the page loads, before this module runs: what the kit told before is read from ASKED_GLOBAL as it starts.

/** Listen for this page's document `slug` (its file id) with `token` (the page map's); returns the function that stops it. */
export function listenAsked({ slug, token }) {
  const kinds = new Set();
  let lastTable = null;
  const tell = (detail) => {
    const { doc, kind, table = null } = detail ?? {};
    if (!slug || doc !== slug || typeof kind !== "string") return;
    if (table === null ? kinds.has(kind) : table === lastTable) return;
    if (table === null) kinds.add(kind);
    else lastTable = table;
    const forget = () => (table === null ? kinds.delete(kind) : lastTable === table && (lastTable = null));
    postJson(ASKED_ROUTE, token, { doc, kind, table }).then((response) => { if (!response.ok) forget(); }, forget);
  };
  const take = (event) => tell(event.detail);
  for (const detail of Array.isArray(globalThis[ASKED_GLOBAL]) ? [...globalThis[ASKED_GLOBAL]] : []) tell(detail);
  addEventListener(ASKED_EVENT, take);
  return () => removeEventListener(ASKED_EVENT, take);
}
