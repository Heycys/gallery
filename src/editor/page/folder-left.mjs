import { lostPlace, pendingPrefix, statePlace } from "./drafts.mjs";

// What this browser holds of a document's words that its file may not have, read where no editor runs: a local folder's
// read-only page (./folder-page.mjs: a Markdown file past 2 MB, one too costly to read, a Gallery document too large to edit,
// a file not UTF-8, a hard link). The editor keeps them under its keys (./autosave.mjs, the page's storage scoped to its folder:
// shared/workspace-address.mjs workspaceStoragePrefix): a tab's crash buffer (`pendingKey`, gallery-edit:<doc>:pending:<tab>) and
// the state that goes with it (`stateKey`), and the list of what its pages could not put back (`lostKey`). An editor page that
// opens on the document sends the buffers again and lists the rest (recover, showLost); where the file is read only no editor
// opens, and nothing showed them until it edited again (GPT's cross-check S4-9c, its other half; the review of text-tiers,
// 2026-12-13: a Markdown file grown past 2 MB answers the commit `large`, S4-8, the reader's words left in the crash buffer).
// Read here, they are the reader's words, to copy or download, or drop; never sent (a read-only file takes no commit), never
// changed. tests/unit/folder-left.mjs holds the keys to autosave.mjs's. The keys, and which of the editor's tabs are open, are
// ./drafts.mjs's (with the text page's: both kinds of page that edit a document), named here as they were.
export { lostPlace, openEditorTabs, pendingPrefix, statePlace } from "./drafts.mjs";

// A commit's HTML of the reader's, as recover lists what the file refused of one (autosave.mjs refusedOf, commit.mjs nodeHTML
// and writtenHTML): each text's parts, each block made (its title, its HTML, what it restores, its blocks'), what a component
// wrote. Moves and deletions carry no words.
const strings = (list) => list.filter((value) => typeof value === "string" && value);
const array = (value) => (Array.isArray(value) ? value : []);
const partsHTML = (text) => strings(array(text?.parts).map((part) => part?.html)).join("\n");
const nodeHTML = (node) => strings([node?.title, node?.html, node?.restore?.source, ...array(node?.children).map(nodeHTML)]).join("\n");
const writtenHTML = (op) => op?.replace?.html ?? (op?.source && typeof op.source === "object" ? strings(Object.values(op.source)).join("\n") : null);
const requestHTML = (request) => (request && typeof request === "object"
  ? strings([...array(request.texts).map(partsHTML), ...array(request.units).map((op) => (op?.insert ? nodeHTML(op.insert) : writtenHTML(op)))])
  : []);

// The words of `html`, a line of it at a time as the editor's lost list reads them (editor.mjs showLost), a line's leading spaces
// kept (a code block's).
function wordsOf(html, doc) {
  const template = doc.createElement("template");
  return String(html).split(/\n/).map((line) => {
    template.innerHTML = line;
    return template.content.textContent.replace(/\s+$/, "");
  }).filter((line) => line.trim()).join("\n");
}

/**
 * What `storage` (the editor's, scoped to the page's folder) holds of document `slug` that its file may not have: the crash buffers
 * of its editor's tabs that are not open (`open`, openEditorTabs: an open tab's words are on its page, its own to send) and, while
 * none is open, the words its pages could not put back. { text, at, held } or null when it holds none: `text` the reader's
 * words, each piece once, oldest first; `at` the newest time (0: none known); `held` the keys read and what each held then (dropLeft).
 * A buffer that does not read as one is its text as it is (recover lists it so).
 */
export function leftOf(storage, slug, open = new Set(), doc = globalThis.document) {
  const prefix = pendingPrefix(slug);
  const held = new Map();
  const pieces = [];
  let at = 0;
  const entries = [];
  for (const key of storage.keys()) {
    if (!key.startsWith(prefix) || open.has(key.slice(prefix.length))) continue;
    const raw = storage.get(key);
    if (raw === null) continue;
    let entry = null;
    try {
      entry = JSON.parse(raw);
    } catch {}
    entries.push({ key, raw, entry: entry?.v === 2 ? entry : null, time: entry?.v === 2 ? Number(entry.time) || 0 : 0 });
  }
  entries.sort((a, b) => a.time - b.time);
  for (const { key, raw, entry, time } of entries) {
    held.set(key, raw);
    const state = statePlace(slug, key.slice(prefix.length));
    const kept = storage.get(state);
    if (kept !== null) held.set(state, kept);
    if (!entry) {
      pieces.push(raw);
      continue;
    }
    at = Math.max(at, time);
    pieces.push(...[...requestHTML(entry.sent), ...requestHTML(entry.request)].map((html) => wordsOf(html, doc)));
    for (const item of array(entry.keep)) pieces.push(typeof item?.text === "string" ? item.text : typeof item?.html === "string" ? wordsOf(item.html, doc) : "");
  }
  if (open.size === 0) {
    const raw = storage.get(lostPlace(slug));
    let list = null;
    try {
      list = JSON.parse(raw ?? "null");
    } catch {}
    if (Array.isArray(list)) {
      held.set(lostPlace(slug), raw);
      for (const item of list) {
        at = Math.max(at, Number(item?.time) || 0);
        pieces.push(typeof item?.text === "string" ? item.text : typeof item?.html === "string" ? wordsOf(item.html, doc) : "");
      }
    }
  }
  const text = [...new Set(pieces.map((piece) => piece.trim()).filter(Boolean))].join("\n\n");
  return text ? { text, at, held } : null;
}

/**
 * Dropped: the keys `held` names (leftOf's), each only while it holds what it held then (one another page wrote since is words
 * the reader has not seen: it stays). Returns how many stayed so.
 */
export function dropLeft(storage, held) {
  let stayed = 0;
  for (const [key, raw] of held) {
    if (storage.get(key) === raw) storage.remove(key);
    else if (storage.get(key) !== null) stayed += 1;
  }
  return stayed;
}
