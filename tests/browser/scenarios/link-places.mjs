// How a scenario of links between documents moves a document (docs/testing.md "The folder studio"): by the folder's routes
// (docs/folders.md "Gallery's own") and the document's file id.

/** A POST of the studio's (`area` "folder", `name` its route), asked with the page's token: its answer, { status, body }. */
export function studioPost(t, area, name, body) {
  const base = `/~${t.project}`;
  return t.page.evaluate(async ({ route, body }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(route, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, { route: `${base}/__gallery/${area}/${name}`, body });
}

/**
 * Document `slug` deleted as the sidebar's 删除 deletes it: into the bin (folder/trash: the system's, the test's
 * GALLERY_SYSTEM_TRASH), its links left as they are.
 */
export const trashDoc = (t, slug) => studioPost(t, "folder", "trash", { slug: t.fileId(slug) });

/** The workbench's address of document `slug` (#<link>, a block's /<block id> after it): its file's name and the folder and page suffix (harness.mjs t.link). */
export const docHash = (t, slug, block = null) => `${t.link(slug)}${block ? `/${block}` : ""}`;
