import { DATABASE_CLASS, databaseNames, isJsonType } from "../../shared/database.mjs";
import { SURFACE } from "../components/kit.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { HEADING, LEFT_OUT, headingText } from "./outline/read.mjs";

// 整页打开 as the page editor sees it (docs/editor.md "A database over the whole page"): which database of the page stands
// over the whole of it, as the kit's drawing says it on the database each time that changes (doc-database-full-change:
// kit/database/full.js), and a database asked to (doc-database-full on it). A database is named by a key the page and
// whoever shows it share: its block id, else "#<n>", the how-manieth database of the page it is (from 1). Kept as the page
// is shown again (editor.mjs keepWith: databaseFull), never in the file or the address; what the workbench's sidebar lists
// of the page's databases and asks of them goes by these too (databaseList, and the session's command database-full).

const databases = () => [...document.querySelectorAll(`main .${DATABASE_CLASS}`)];

// The name of a database's first view, read from the JSON it holds (its columns and views), kept for the text it was read from.
const firstViews = new WeakMap();
function firstViewName(host) {
  const script = [...host.children].find((child) => child.localName === "script" && isJsonType(child.getAttribute("type")));
  const text = script?.textContent ?? "";
  const known = firstViews.get(host);
  if (known?.text === text) return known.name;
  let name = "";
  try {
    const first = JSON.parse(text)?.views?.[0]?.name;
    if (typeof first === "string") name = first;
  } catch { /* a database whose JSON does not read: no view's name */ }
  firstViews.set(host, { text, name });
  return name;
}

/**
 * What the page tells the workbench of its databases (`databases` in the session's state; the sidebar lists them under this
 * page's row, shared/database.mjs databaseNames): [{ key, name }] in the order they stand, `key` as databaseKey gives it, `name`
 * by the heading before the database (the outline's own headings: not the title, nor one in a table, a list or a record's
 * details), else by its first view's name, else 多维表格. [] where the page has none (the one cheap query).
 */
export function databaseList() {
  // Called on each keystroke by the workbench. A live collection stays empty on
  // ordinary text edits without querying the entire document for a missing database.
  if (!document.getElementsByClassName(DATABASE_CLASS)[0]) return [];
  const found = [];
  let heading = null; // the nearest heading before it, its words read only where a database is
  for (const node of document.querySelectorAll(`main :is(${HEADING}, .${DATABASE_CLASS})`)) {
    if (!node.classList.contains(DATABASE_CLASS)) {
      if (!node.parentElement?.closest(LEFT_OUT)) heading = node;
      continue;
    }
    found.push({ host: node, heading: heading ? headingText(heading) : "", firstView: firstViewName(node) });
  }
  const names = databaseNames(found, t("多维表格"));
  return found.map(({ host }, at) => ({ key: host.getAttribute("data-block-id") || `#${at + 1}`, name: names[at] }));
}

/** The key of database `host`: its block id, else "#<n>"; null for none of the page's. */
export function databaseKey(host) {
  const id = host?.getAttribute("data-block-id");
  if (id) return id;
  const at = databases().indexOf(host);
  return at >= 0 ? `#${at + 1}` : null;
}

/** The database of the page `key` names (databaseKey's), or null. */
export function databaseByKey(key) {
  if (typeof key !== "string" || key === "") return null;
  const list = databases();
  if (key.startsWith("#")) {
    const n = Number(key.slice(1));
    return Number.isInteger(n) && n >= 1 ? list[n - 1] ?? null : null;
  }
  return list.find((host) => host.getAttribute("data-block-id") === key) ?? null;
}

// The database whose drawing stands over the whole page as the kit has it drawn (its app marked is-full: full.js), or null.
// The kit draws a page's databases before the editor's modules run, its 整页打开 working at once: one pressed in the first
// moments of a page (db-fullpage-bar's check, 2026-12-17: 文档刚打开不到一秒就点「整页打开」) said its change before anything here
// listened, and the page told the workbench none (the session's ready said full null, its top bar stayed over the frame, the
// database's head under it: two bars, for good). So what this module first knows is read of the drawing, not only heard.
const drawnFull = () => document.querySelector(`main .${DATABASE_CLASS} > .doc-database-app.is-full`)?.parentElement ?? null;
let full = drawnFull(); // the database over the whole page
const listeners = new Set();
document.addEventListener("doc-database-full-change", (event) => {
  const host = event.target;
  if (event.detail?.full === true) full = host;
  else if (full === host) full = null;
  else return;
  const key = fullKey();
  for (const heard of [...listeners]) heard(key);
});

/** The key of the database standing over the whole page, or null. */
export const fullKey = () => (full?.isConnected ? databaseKey(full) : null);

/**
 * Whether `node` is of the database standing over the whole page, its drawing there: a window over the page, which covers the
 * page's blocks and is none of them itself (the block tools find no block under it: handle/), but for a record's body it shows
 * over it (its pages, a surface of their own, whose blocks have their tools).
 */
export const overPage = (node) => Boolean(full?.isConnected && node?.closest && full.contains(node) && !node.closest(SURFACE));

/** Database `key` over the whole page (`open`), or back in it: whether a database of the page took it. */
export function setFull(key, open = true) {
  const host = databaseByKey(key);
  if (!host) return false;
  const asked = new CustomEvent("doc-database-full", { cancelable: true, detail: { open } });
  host.dispatchEvent(asked);
  return asked.defaultPrevented;
}

// What the workbench keeps over the frame's top left where its top bar gives way to a database's head (its sidebar's button
// while the sidebar is shut, and in the desktop app's window back and forward: Topbar.tsx), as far in from the frame's left as
// it says (the session's command full-room): the head of a database over the whole page starts past it (the kit's database.css,
// --doc-database-full-left); and over its top right (the desktop app's window buttons and a strip that drags the window), its
// tools ending before it (--doc-database-full-right); in a sheet the document adopts (none of it in the markup, nor in the file).
let roomSheet = null;
/** The workbench's own controls at the frame's top left reach `left` px in from its left edge, those at its right `right` px (0: none there). */
export function setFullRoom(left, right = 0) {
  try {
    if (!roomSheet) {
      roomSheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, roomSheet];
    }
    const rules = [left > 0 ? `--doc-database-full-left: ${Math.round(left)}px;` : "", right > 0 ? `--doc-database-full-right: ${Math.round(right)}px;` : ""].join(" ").trim();
    roomSheet.replaceSync(rules ? `:root { ${rules} }` : "");
  } catch { /* a browser without constructed sheets: the head at its own 12px */ }
}

/** `heard(key)` each time a database goes over the whole page (its key) or back (null); returns the way to stop. */
export function onFullChange(heard) {
  listeners.add(heard);
  return () => listeners.delete(heard);
}
