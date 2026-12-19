import { workspaceAddress } from "../../shared/workspace-address.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { failure, postAnswer, postJson } from "./post.mjs";
import { markPictures } from "./served.mjs";

// A local folder's Markdown page, what stage P2c gives it (docs/folders.md "The big title", "The icon and the look",
// "New documents", "Pictures pasted"; editor.mjs calls these on a page whose map's profile is "markdown"):
//   - where it shows a picture it put in: a picture icon of the state folder (assets/icon-…) by the folder's icon route,
//     any other through the media route of the document, as the server serves the file's (src/server/folder-view.mjs);
//     an embed of Obsidian's (the upload's answer said `wiki`: ![[name]]) carries data-md-wiki and its name as its alt,
//     as the view writes one, so that what the engine has of it is what the written file's view says;
//   - its icon kept beside the file, never in it (POST /__gallery/workspace/icon: meta.json);
//   - a new document's first title renames its file once: the big title left, or the page left (prepare-close, or the
//     tab gone: a request kept alive), while the server says its file still has the name 新建 gave it
//     (data-md-placeholder on the big title); POST /__gallery/folder/titled, which answers the name it has now. A folder's
//     Gallery document's (2b) the same: editor.mjs asks it of a page whose main carries data-doc-file.

const ICON_PICTURE = /^assets\/icon-[0-9a-f]{12}\.[a-z0-9]+$/;
const embeds = new Map(); // a picture's path as the .md writes it -> its name (the alt an embed shows)

/** Where a Markdown page of document `slug` shows a picture of `path` (as its file writes it, or a picture icon). */
export function folderAssetUrl(slug, path) {
  if (ICON_PICTURE.test(path)) return workspaceAddress(`/__gallery/folder/icon?value=${encodeURIComponent(path)}`);
  return workspaceAddress(`/__gallery/folder/file/${slug}?src=${encodeURIComponent(path)}${embeds.has(path) ? "&wiki=1" : ""}`);
}

/** What the folder's upload answered (POST /__gallery/edit/upload): an embed of Obsidian's remembered by its path. */
export function noteUpload(answer) {
  if (answer?.ok && answer.wiki && typeof answer.path === "string") embeds.set(answer.path, typeof answer.alt === "string" ? answer.alt : answer.path);
  return answer;
}
markPictures((path) => (embeds.has(path) ? { "data-md-wiki": "", alt: embeds.get(path) } : null));

/** The page's icon kept beside its file (meta.json): `save(value)` (null: none) resolves to whether it was. */
export function ownIcon({ slug, token, say }) {
  return {
    async save(value) {
      const answer = await postAnswer("/__gallery/workspace/icon", token, { slug, icon: value });
      if (!answer.ok) say(failure(answer, t("图标没有换成")), "error");
      return Boolean(answer.ok);
    },
  };
}

const titleOf = () => document.querySelector("main .doc-header > h1");
const wordsOf = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
const stemOf = (name) => String(name ?? "").replace(/\.(?:md|markdown|html?)$/i, "");

/**
 * A new document's file renamed once by its first title (above). Returns { leave() }: the page left (prepare-close),
 * resolving once the server answered. `told(doc)`: the server renamed it ({ id, name, path, … }).
 */
export function renameByTitle({ slug, token, told = () => {} }) {
  let waiting = Boolean(titleOf()?.hasAttribute("data-md-placeholder"));
  let running = null;
  const ask = ({ keepalive = false } = {}) => {
    const title = titleOf();
    const words = wordsOf(title);
    if (!waiting || !words) return Promise.resolve();
    if (keepalive) {
      waiting = false;
      postJson("/__gallery/folder/titled", token, { slug, title: words }, { keepalive: true }).catch(() => {});
      return Promise.resolve();
    }
    if (running) return running;
    running = postAnswer("/__gallery/folder/titled", token, { slug, title: words }).then((answer) => {
      if (!answer.ok) return; // asked again as the title is left next time
      waiting = false;
      title?.removeAttribute("data-md-placeholder");
      if (answer.doc?.name) title?.setAttribute("data-ge-untitled", stemOf(answer.doc.name));
      if (answer.renamed) told(answer.doc);
    }).finally(() => { running = null; });
    return running;
  };
  // The big title left: the caret gone from it to anywhere (a block, the window).
  document.addEventListener("focusout", (event) => {
    if (waiting && event.target === titleOf()) ask();
  }, true);
  addEventListener("pagehide", () => { if (waiting) ask({ keepalive: true }); });
  return { leave: () => ask() };
}
