import { draftsGate } from "../../shared/handover.mjs";
import { documentKey } from "../../shared/workspace-address.mjs";
import { local } from "./storage.mjs";
import { KEPT_PREFIX, openTextPages } from "./text-view/kept.mjs";

// What this browser holds of a document's words that its file may not have, under the keys of both kinds of page that edit one:
//   - the editor's (./autosave.mjs, the page's storage scoped to its folder: shared/workspace-address.mjs workspaceStoragePrefix): a
//     tab's crash buffer (`pendingPrefix`, gallery-edit:<doc>:pending:<tab>) and the state that goes with it (`statePlace`), and the
//     list of what its pages could not put back (`lostPlace`); its tabs open now asked on its channel (openEditorTabs);
//   - the plain text page's (./text-view/kept.mjs): its kept words, gallery-text-kept:<doc>:<page>:<what> (`keptPrefix`); its pages
//     open now by their Web Locks (openTextPages).
// One place for both, so that a page about to edit a document asks whether another kind of page left words of it here first
// (draftsOf, draftsNow): the document view and the source view of one file are two pages (an editor's, a text page's), and a
// window's handover between them (the workbench's handOver) does not reach another window's: so each view weighs the other's
// drafts as it opens (B2: shared/handover.mjs draftsGate; documentGate below, text-view/gate.mjs). ./folder-left.mjs reads the editor's
// for a read-only page (its card); tests/unit/folder-left.mjs holds the keys to autosave.mjs's, tests/unit/save-receipt.mjs these.

/** Where an editor tab of document `slug` keeps its crash buffer: the key's start, its tab's id after it (autosave.mjs pendingKey). */
export const pendingPrefix = (slug) => `gallery-edit:${slug}:pending:`;
/** Where it keeps, with a commit whose answer is not known, what that page knew (autosave.mjs stateKey). */
export const statePlace = (slug, tab) => `gallery-edit:${slug}:state:${tab}`;
/** The words its pages could not put back (autosave.mjs lostKey). */
export const lostPlace = (slug) => `gallery-edit:${slug}:lost`;
/** Where a text page of document `slug` keeps the reader's words: the key's start, its page's id and what it is after it (kept.mjs). */
export const keptPrefix = (slug) => `${KEPT_PREFIX}${slug}:`;
export { openTextPages };

/**
 * The ids of the editor's tabs of document `slug` open now: asked on the editor's channel (editor.mjs openTabs, "who" answered
 * "here" with the tab's id) and waited for `wait` ms. An empty set where the browser has no BroadcastChannel (as the editor
 * takes it: every tab gone).
 */
export function openEditorTabs(slug, wait = 150) {
  let channel = null;
  try {
    channel = new BroadcastChannel(`gallery-edit:${documentKey(slug)}`);
  } catch {
    return Promise.resolve(new Set());
  }
  const open = new Set();
  // Those of them that follow (a split window's pane beside the file's source, the source writing: split-follow.mjs): open, their
  // crash buffers theirs, but writing nothing meanwhile (text-view/gate.mjs counts the others).
  open.follows = new Set();
  channel.addEventListener("message", (event) => {
    if (event.data?.type !== "here" || typeof event.data.tab !== "string") return;
    open.add(event.data.tab);
    if (event.data.follows) open.follows.add(event.data.tab);
    else open.follows.delete(event.data.tab);
  });
  channel.postMessage({ type: "who" });
  return new Promise((resolve) => setTimeout(() => {
    channel.close();
    resolve(open);
  }, wait));
}

/**
 * The channel a CSV's or JSONL's table page answers on (data-view/table-here.mjs; the split view's SV6, docs/folders.md "Editing the
 * raw lines"): its raw lines' page asks it before it edits (the raw view reads while a table of the file is open: shared/handover.mjs
 * draftsGate "raw"). A channel of its own, not the editor's `gallery-edit:<doc>`: the editor counts the tabs that answer there to tell
 * which crash buffers are left by tabs gone (editor.mjs openTabs), and a table keeps none. Messages: { type: "who" } asked, answered
 * { type: "here", page }; a table told as it opens or starts editing ({ type: "here", page, fresh: true }) and as it goes
 * ({ type: "gone", page }), so that a raw page asks again at once rather than at its next round.
 */
export const tableChannel = (slug) => `gallery-table:${documentKey(slug)}`;

/**
 * The ids of the tables of document `slug` open now that edit (data-view/table-here.mjs: a table held read only answers not): asked on
 * their channel (tableChannel) and waited for `wait` ms. An empty set where the browser has no BroadcastChannel (none counted open,
 * as openEditorTabs has it).
 */
export function openTableViews(slug, wait = 150) {
  let channel = null;
  try {
    channel = new BroadcastChannel(tableChannel(slug));
  } catch {
    return Promise.resolve(new Set());
  }
  const open = new Set();
  channel.addEventListener("message", (event) => {
    if (event.data?.type === "here" && typeof event.data.page === "string") open.add(event.data.page);
  });
  channel.postMessage({ type: "who" });
  return new Promise((resolve) => setTimeout(() => {
    channel.close();
    resolve(open);
  }, wait));
}

/**
 * The drafts of document `slug` that `storage` (storage.mjs storageOf's: get, keys) holds: { editor: [{ key, tab, open }],
 * text: [{ key, page, open }], lost } — the editor's crash buffers (`tab` the tab's id), the text pages' kept words (`page` the
 * page's id), `open` whether that tab or page is open now (`editorTabs`, openEditorTabs's; `textPages`, openTextPages's, null where
 * the browser cannot say: none counted open), and whether its pages left words they could not put back (`lost`). A key whose value
 * is gone is not listed. Read only: nothing is sent, changed or taken away.
 */
export function draftsOf(storage, slug, { editorTabs = new Set(), textPages = null } = {}) {
  const editor = [];
  const text = [];
  const buffers = pendingPrefix(slug);
  const kept = keptPrefix(slug);
  for (const key of storage.keys()) {
    if (storage.get(key) === null) continue;
    if (key.startsWith(buffers)) {
      const tab = key.slice(buffers.length);
      editor.push({ key, tab, open: editorTabs.has(tab) });
    } else if (key.startsWith(kept)) {
      const page = key.slice(kept.length).split(":")[0];
      text.push({ key, page, open: Boolean(textPages?.has(page)) });
    }
  }
  return { editor, text, lost: storage.get(lostPlace(slug)) !== null };
}

/** draftsOf as the browser says now: the editor's tabs asked (`wait` ms), the text pages' locks read (`locks`). */
export async function draftsNow(storage, slug, { wait = 150, locks = globalThis.navigator?.locks } = {}) {
  const [editorTabs, pages] = await Promise.all([openEditorTabs(slug, wait), openTextPages(locks).catch(() => null)]);
  return draftsOf(storage, slug, { editorTabs, textPages: pages ? new Set(pages) : null });
}

/**
 * The document view's gate (B2; shared/handover.mjs draftsGate "document"): whether it may write document `slug` now, by the
 * words text pages left of it in this browser (`storage`, the text pages' own: localStorage unscoped, ./storage.mjs local), which
 * of those pages are open (`locks`) and the editor's own crash buffers of it (`own`, the editor's storage scoped to its folder;
 * null: none counted). { grant: "edit" | "read", why }: "read", "drafts" where a text page no longer open left words of it (the
 * source view's: they wait for it, or for the reader to drop them on the read-only page's card); "edit", "first" where the
 * editor left words of it too (the document view puts its own back first, the source view's waiting for it).
 */
export async function documentGate(slug, { storage = local, own = null, locks = globalThis.navigator?.locks } = {}) {
  // No text page left words of it (the common case): answered at once, the locks not asked (the editor starts no later for it).
  if (draftsOf(storage, slug).text.length === 0) return { grant: "edit", why: null };
  const pages = await openTextPages(locks).catch(() => null);
  const text = draftsOf(storage, slug, { textPages: pages ? new Set(pages) : null }).text;
  return draftsGate("document", { editor: own ? draftsOf(own, slug).editor : [], text });
}

/**
 * The words text pages left of document `slug` in `storage` (theirs: unscoped), for a read-only document page's card (B2,
 * ./folder-page.mjs): { any, left } — `any`, whether any page (open or not) left some; `left`, the newest entry of a page no longer
 * open (`pages`, openTextPages's ids, null where the browser cannot say: none counted open), { text, at, held } (`held` its key
 * and what it held then, for ./folder-left.mjs dropLeft), or null.
 */
export function textLeftOf(storage, slug, pages = null) {
  const found = draftsOf(storage, slug, { textPages: pages ? new Set(pages) : null }).text;
  let left = null;
  for (const { key, open } of found) {
    if (open) continue;
    const raw = storage.get(key);
    let entry = null;
    try {
      entry = JSON.parse(raw ?? "null");
    } catch {}
    if (!entry || typeof entry.text !== "string") continue;
    const at = Number(entry.at) || 0;
    if (!left || at > left.at) left = { text: entry.text, at, held: new Map([[key, raw]]) };
  }
  return { any: found.length > 0, left };
}
