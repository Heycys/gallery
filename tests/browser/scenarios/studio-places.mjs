import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Where a scenario finds a document of the studio and the routes and browser keys its page uses (docs/testing.md "The folder
// studio").

const CHECKOUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * A module of the kit's sources (`file`, under src/render/kit/: "runtime/flowchart.js") for a scenario's page to import:
 * bundled here with what it imports, its text for the page to import as a blob (the page's policy set aside first:
 * page.setBypassCSP). A document's page is the trusted page, whose policy runs Gallery's scripts by the answer's nonce alone,
 * and the folder studio's dev server hands out nothing of src/render/ (src/server/request-guard.mjs devServes), so the module's
 * path is no use to the page. Resolves to { text }.
 */
export async function kitModule(t, file) {
  const made = await build({ entryPoints: [path.join(CHECKOUT, "src", "render", "kit", ...file.split("/"))], bundle: true, format: "esm", write: false, logLevel: "silent" });
  return { text: made.outputFiles[0].text };
}

/**
 * The folder studio's server started again (t.restart), first thing, for a scenario that writes into the asset folder from outside
 * (`gallery extension install`, a file put into preferences/ or extensions/) and waits for Gallery to hear it: the server watches
 * that folder from its start (src/server/watch.mjs watchGlobalPlaces), and the harness's reset between two scenarios took the
 * folder away and made it anew under the running server, which left its watch on nothing. No more needed since the reset empties
 * the folder and keeps it (harness.mjs resetFolder, 2026-12-09): kept for the scenarios that call it until they leave it out.
 */
export async function watchAssetsAnew(t) {
  await t.restart();
}

/**
 * Document `slug`'s own route `route` ("/__gallery/transfer/markdown", "/__gallery/edit/history"): { url, slug }, `slug` what a
 * body names the document by. The routes are under its folder's /~fp-<id> by its file id (the folder's runtime answers them:
 * src/server/folder-runtime.mjs).
 */
export function ownRoute(t, route, slug = "sample") {
  const page = new URL(t.url(slug));
  return { url: `${page.origin}${page.pathname.replace(/\/generated\/[^/]+$/, "")}${route}`, slug: t.fileId(slug) ?? slug };
}

/**
 * The name the outline's switch keeps document `slug` under (shared/preferences.mjs outlineOpen, its documentKey):
 * ~fp-<folder id>/<file id> (its page's slug its file id, under its folder's base).
 */
export const outlineKey = (t, slug = "sample") => `~${t.project}/${t.fileId(slug)}`;

/**
 * Browser key `key` ("gallery-edit:tab") as a page of the studio's documents keeps it: under its project's prefix
 * (shared/workspace-address.mjs workspaceStoragePrefix: gallery-project:~fp-<folder id>:).
 */
export const pageKey = (t, key) => `gallery-project:~${t.project}:${key}`;

/**
 * The browser key document `slug`'s page keeps `rest` under ("lost", "pending:<tab>"; editor/page/autosave.mjs lostKey): the
 * the page's gallery-edit:<file id>:<rest>, under its project's prefix (pageKey).
 */
export const editKey = (t, rest, slug = "sample") => pageKey(t, `gallery-edit:${t.fileId(slug) ?? slug}:${rest}`);

/**
 * The folder studio's path of document `slug`'s file, relative to the studio's folder and written with "/" (what the sidebar's rows
 * and a link from a document beside it say): harness.mjs folderDoc's <slug>/<slug>.html (docs/<slug>.html for a name the column
 * passes over, target: 5a-S), or where t.adopt put it.
 */
export const studioPath = (t, slug = "sample") => path.relative(t.studio, t.path(slug)).split(path.sep).join("/");

/**
 * The folder studio's row of document `slug` in its folder's column (studioPath: <slug>/<slug>.html), its folder's row opened first
 * where it is closed: resolves to the row's selector.
 */
export async function folderDocRow(t, slug = "sample") {
  const relative = studioPath(t, slug);
  const dir = `.row.folder-dir[data-scope="folder"][data-path="${path.posix.dirname(relative)}"]`;
  const doc = `.row.folder-doc[data-scope="folder"][data-path="${relative}"]`;
  await t.page.waitForSelector(`${dir}, ${doc}`, { timeout: 15000 });
  if (!(await t.page.$(doc))) await t.page.evaluate((dir) => document.querySelector(`${dir} .row-chevron`)?.click(), dir);
  await t.page.waitForSelector(doc, { timeout: 10000 });
  return doc;
}

/** Command `label` of document `slug`'s row's menu in the folder studio's column (folderDocRow). */
export async function docRowMenu(t, slug, label) {
  const row = await folderDocRow(t, slug);
  await t.page.evaluate((row) => { const node = document.querySelector(row); node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 120, clientY: node.getBoundingClientRect().top + 10 })); }, row);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
  await t.sleep(300);
}

/** A press on document `slug`'s row of the folder studio's column (folderDocRow). */
export async function clickDocRow(t, slug = "sample") {
  const row = await folderDocRow(t, slug);
  await t.page.evaluate((row) => document.querySelector(row).click(), row);
  await t.sleep(300);
}
