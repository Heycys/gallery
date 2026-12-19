import fs from "node:fs/promises";
import path from "node:path";
import { addBlockIds } from "../../../src/editor/source.mjs";
import { clickDocRow, folderDocRow, ownRoute } from "./studio-places.mjs";

// A document's row of the sidebar and the places Gallery keeps a document's things in, for the scenarios (docs/testing.md "The
// folder studio's places"). A row is its file's in its folder's column, found by the file (`slug`: <slug>/<slug>.html,
// studio-places.mjs folderDocRow); `title` below is the document's title, which no row is named by.

/** Waits for document `slug`'s row. */
export async function waitDocRow(t, slug, title) {
  return void (await folderDocRow(t, slug));
}

/** A click on document `slug`'s row. */
export async function clickDocOf(t, slug, title) {
  return clickDocRow(t, slug);
}

/** The selector of document `slug`'s row. */
export async function docRowSelector(t, slug) {
  return folderDocRow(t, slug);
}

/**
 * Where Gallery keeps state `kind` ("changes", "history") of document `slug`, a path under the studio (for t.file, t.list), `rest`
 * a file in it ("state.json", "base.html"): in its data
 * folder by its file id (src/core/documents/state.mjs statePaths: data/documents/<file id>/<kind>/).
 */
export function statePath(t, kind, slug = "sample", rest = "") {
  const parts = ["data", "documents", t.fileId(slug), kind];
  return [...parts, ...(rest ? [rest] : [])].join("/");
}

/**
 * A new document as the workbench's 新建 makes one (the starter with an empty title and an empty paragraph), slug `slug`: the old
 * studio's by its workspace's create route (its slug the server's, returned), the folder studio's by its folder's new route
 * (src/server/folder-runtime.mjs newDocument) as <slug>/<slug>.html (named, so that the studio finds it by `slug`: the same starter,
 * only no draft renamed by its first title). Resolves to the slug to open it by. Run in the page of the studio's origin.
 */
export async function newBlank(t, slug = "made") {
  await fs.mkdir(path.join(t.studio, slug), { recursive: true });
  const answer = await t.page.evaluate(async (project, slug) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${project}/__gallery/folder/new`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ dir: slug, name: `${slug}.html`, format: "gallery-html" }) });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, t.project, slug);
  if (answer.status !== 200) throw new Error(`the folder's 新建 failed: ${JSON.stringify(answer)}`);
  return slug;
}

/** What the workbench's address says after its # for document `slug`: its link (t.link). */
export const hashOf = (t, slug = "sample") => t.link(slug);

/** Document `slug` shown in the workbench open in t.page by its address (location.hash = hashOf). */
export const showByHash = (t, slug = "sample") => t.page.evaluate((hash) => { location.hash = hash; }, hashOf(t, slug));

/**
 * Where a scenario puts its content into a new document's starter by a String.replace: a Gallery document's empty paragraph after
 * its header (gallery new <file>: the white space before it replaced too), or the starter's placeholder section
 * (src/render/starter/doc.html) where a file holds it. Either way the first match is the starter's place.
 */
export const STARTER_AREA = /<section class="doc-section"[^>]*data-doc-placeholder[\s\S]*?<\/section>|(?<=<\/header>)\s*<p><\/p>/;

/**
 * Document `slug`'s look as the reader chose it (更多's switches, 字体与布局 › 应用): the reader's own in Gallery's data folder
 * (src/server/folder-meta.mjs: data/documents/<file id>/meta.json's `look`), never the file (a Gallery document's author's look is its
 * <head>'s gallery:look: t.readJson, under the reader's own). null: none.
 */
export async function readerLook(t, slug = "sample") {
  try { return JSON.parse(await t.file(["data", "documents", t.fileId(slug), "meta.json"].join("/")))?.look ?? null; } catch { return null; }
}

/**
 * A POST of document `slug`'s page's own route `route` ("/__gallery/workspace/look-save"; studio-places.mjs ownRoute: the folder
 * studio's under its folder's base, the document named by its file id) with `body` and the workbench's token: { status, body }.
 * Run in a page of the studio's origin.
 */
export async function postOwn(t, route, body = {}, slug = "sample") {
  const own = ownRoute(t, route, slug);
  return t.page.evaluate(async (url, body) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, own.url, { slug: own.slug, ...body });
}

/** How a command names document `slug`: by its file's path (t.path). */
export const docArg = (t, slug = "sample") => t.path(slug);

/**
 * gallery export of document `slug` with `options` ("--original-images"), where t.exportReport puts its file (t.exported reads it):
 * (a document named by its path) --out <root>/exports/<slug>, emptied
 * first. Returns what the command printed.
 */
export async function exportWith(t, slug = "sample", ...options) {
  const out = path.join(t.root, "exports", slug);
  await fs.rm(out, { recursive: true, force: true });
  return t.gallery("export", t.path(slug), ...options, "--out", out);
}

/**
 * Document `slug` given block ids as an Agent's write gives them (src/editor/source.mjs addBlockIds, t.agentEdit).
 */
export async function giveBlockIds(t, slug = "sample") {
  await t.agentEdit((text) => addBlockIds(text).text, slug);
}

/** Command `label` of custom page `slug`'s row's menu in the sidebar's head (its right click: SidebarHead.tsx PageRow). */
export async function pageRowMenu(t, slug, label) {
  const row = `.sb-page[data-page="${slug}"]`;
  await t.page.waitForSelector(row, { timeout: 15000 });
  await t.page.evaluate((row) => {
    const node = document.querySelector(row);
    const box = node.getBoundingClientRect();
    node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: box.left + 20, clientY: box.top + box.height / 2 }));
  }, row);
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  await t.page.evaluate((label) => [...document.querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label).click(), label);
  await t.sleep(300);
}

/**
 * Where the custom pages and the sidebar's head are kept, paths under the studio (for t.file, t.list): the pages in the asset folder
 * (~/.gallery/pages/<slug>/), the head in the data folder's workbench.json, the trash the data folder's trash/
 * (src/shared/gallery-paths.mjs).
 */
export const pagePlaces = (t) => ({ pages: "assets/pages", head: "data/workbench.json", trash: "data/trash" });

export { watchAssetsAnew } from "./studio-places.mjs";
