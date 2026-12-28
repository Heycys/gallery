import { localPath, projectBase, projectOfPath } from "../../shared/workspace-address.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { browserTarget, pageAddress, projectHash, splitDocumentHash, workbenchHash } from "../../shared/page-address.mjs";
import { expandFolderLink, isShortFolderLink, shortPageId } from "../../shared/page-links.mjs";
import { isFolderEntry, isFolderId } from "../../shared/project-id.mjs";
import { entryOfKey, parseExtensionKey } from "../../shared/extension-sidebar.mjs";
import { tell } from "./present-shell.mjs";
import { followFiles } from "./assets-live.mjs";
import { followPictures } from "./pictures-live.mjs";
import { folderLinkFollower } from "./folder-links.mjs";

// The links of a page shown in 演示视图 (?present: a registered folder's document, its address
// /~fp-<folder id>/generated/<file id>.html?present, the folder's runtime's: src/server/folder-runtime.mjs, 5a-B), which has no
// editor and whose frame the presentation holds (src/workbench/app/features/present/). A link to a document or a block of one
// goes there in the frame and stays a reader's: its page with ?present, the block found by the kit (kit/runtime/reveal.js);
// followed as it stands it would come to the document's page with the editor on it, and a web address would take the frame
// away from the presentation, so that goes to a new tab. Its links are followed by the folder's addresses, as its editing page
// follows them (folderPresentation below, 5a-D): a document that is not there leaves the presentation where it is, with a word
// through it (the workbench's notice). What the kit or the browser does with a click stays theirs: an anchor, a link to save, a
// link that opens a tab of its own (_blank: the listener below; any other target is read as none, 5a-Q), any click with a key
// held. A workbench's address that names an entry of an extension's column (#~<id>/<entry id>, one with an address) is a web
// address to the presentation: its page goes to a new tab; one with no address is said gone as a document is. 0.5.0 (5a-G): a
// workspace's presentation (by its slugs, the outline's list, /generated/<slug>.html?present) went with the workspaces; a page
// presented under no folder's address follows nothing here (its clicks the kit's and the browser's).

const own = pageAddress(location.href)?.slug ?? null;
// A file of the folder written again while it is presented: shown where it stands, as an editing page does (assets-live.mjs).
followFiles({ slug: own });
followPictures({ slug: own });
const openTab = (address) => window.open(address, "_blank", "noopener");

// The kit's jump to block `block` of this page, a step of the history as a link #<block id> is.
const jump = (block) => dispatchEvent(new CustomEvent("doc-jump-request", { detail: { hash: `#${encodeURIComponent(block)}` } }));

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const FORMATS_PRESENTED = new Set(["gallery-html", "markdown"]);
const quoted = (value) => String(value).replace(/["\\]/g, (character) => `\\${character}`);
const PAGE = /^\/generated\/([^/]+)\.html$/;
const decoded = (text) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * The links of a registered folder's document presented (5a-D): `slug` its file id, `folder` its folder's project id (fp-…).
 * Answers `(link) => handled`: a promise where the click is taken, false where it is left as it was (to the kit or the browser).
 * A relative link, a page block (its data-doc-target: its Native ID across folders) and a file: link are the folder's to resolve
 * (./folder-links.mjs folderLinkFollower: GET /__gallery/folder/resolve, the editing page's own): a Gallery or Markdown document
 * of a registered folder shown presented in the frame (its page ?present, at its block: `go`, the frame's location), any other
 * document (a plain page, a table) in a tab of its own, a block of this page gone to by the kit's jump, the rest said by the
 * presentation's notice (`say`); a same-origin address of a folder's document page presented as it names it; any other web
 * address in a tab of its own (`open`); mailto: and the other schemes the browser's.
 */
export function folderPresentation({ slug, folder, go = (address) => location.assign(address), open = openTab, say = (text) => tell("notice", { text }) }) {
  const presented = (into, target, block) => `${projectBase(into)}/generated/${encodeURIComponent(target)}.html?present${block && block !== "top" ? `#${encodeURIComponent(block)}` : ""}`;
  const follow = folderLinkFollower({
    slug,
    say: (text) => say(text),
    show: async (block) => {
      if (block === "top") {
        scrollTo(0, 0);
        return true;
      }
      if (!document.querySelector(`[data-block-id="${quoted(block)}"]`)) return false;
      jump(block);
      return true;
    },
    open: ({ target, block, folder: into = folder, doc = null }) => {
      if (doc?.format && !FORMATS_PRESENTED.has(doc.format)) return void open(`${projectBase(into)}/generated/${encodeURIComponent(target)}.html`);
      go(presented(into, target, block));
    },
  });
  // A workbench's address of a registered folder's document (/#~fp-<folder id>/<link>[/<block id>], 5a-L: shared/page-address.mjs
  // projectHash), asked of that folder's runtime by its link (GET …/__gallery/folder/doc?id=, the workbench's own reading of one):
  // presented in the frame as a path to it is, this page's own block gone to; none found said, the presentation staying.
  const addressed = async (hash) => {
    const destination = splitDocumentHash(hash);
    let key = destination.hash;
    // Ask the local registry for the unique file. Older links carry the folder prefix instead.
    const page = shortPageId(key);
    if (page) {
      const answer = await fetch(`/__gallery/workspace/resolve?page=${page}`, { cache: "no-store" }).then((response) => response.json()).catch(() => null);
      if (!answer?.ok || !isFolderEntry(answer.entry)) return void say(t("没有找到这个页面。"));
      key = answer.entry + (key.includes("/") ? key.slice(key.indexOf("/")) : "");
    } else if (isShortFolderLink(key)) {
      const outline = await fetch("/__gallery/workspace/outline", { cache: "no-store" }).then((response) => response.json()).catch(() => null);
      key = expandFolderLink(key, Object.keys({ ...outline?.folders?.list, ...outline?.folders?.loose }));
    }
    const named = projectHash(key);
    if (!named || !isFolderId(named.project)) return void say(t("没有找到这个页面。"));
    const { project, name, block } = named;
    const answer = await fetch(`${projectBase(project)}/__gallery/folder/doc?id=${encodeURIComponent(name)}`, { cache: "no-store" }).then((response) => response.json(), () => null).catch(() => null);
    const doc = answer?.ok ? answer.doc : null;
    if (!doc?.id) return void say(t("没有找到这个页面。"));
    // A view or line request never opens an editor from a presentation. Present the document if possible.
    if (destination.hash !== hash && !FORMATS_PRESENTED.has(doc.format)) return void say(t("这个文件没有演示视图。"));
    if (doc.format && !FORMATS_PRESENTED.has(doc.format)) return void open(`${projectBase(project)}/generated/${encodeURIComponent(doc.id)}.html`);
    if (doc.id === slug && project === folder) {
      if (block) jump(block);
      else scrollTo(0, 0);
      return;
    }
    go(presented(project, doc.id, block));
  };
  // A workbench's address of an entry of an extension's column (/#~<id>/<entry id>, 5a-T), asked of the folder's runtime (GET
  // …/__gallery/folder/extensions, the columns as the workbench lists them): its page in a tab of its own, as a workspace's
  // presentation opened one; one not there, or with no address, said, the presentation staying.
  const entered = async (key) => {
    const answer = await fetch(`${projectBase(folder)}/__gallery/folder/extensions`, { cache: "no-store" }).then((response) => response.json(), () => null).catch(() => null);
    const entry = entryOfKey(answer?.ok ? answer.extensions : null, key);
    if (/^https?:/i.test(entry?.url ?? "")) open(entry.url);
    else say(t("没有找到这个页面。"));
  };
  return (link) => {
    const href = (link.getAttribute("data-ge-href") ?? link.getAttribute("href") ?? link.getAttributeNS?.("http://www.w3.org/1999/xlink", "href") ?? "").trim();
    if (!href) return false;
    const scheme = SCHEME.exec(href)?.[1].toLowerCase() ?? (href.startsWith("//") ? "//" : null);
    if (scheme === "http" || scheme === "https" || scheme === "//" || href.startsWith("/#")) {
      const url = new URL(href, location.href);
      const into = url.origin === location.origin ? projectOfPath(url.pathname) : null;
      const page = into?.startsWith("fp-") ? PAGE.exec(localPath(url.pathname))?.[1] : null;
      const hash = url.origin === location.origin ? workbenchHash(url.href) ?? "" : "";
      const named = projectHash(hash);
      if (page) go(presented(into, decoded(page), decoded(url.hash.slice(1)) || null));
      else if ((named && isFolderId(named.project)) || isShortFolderLink(hash)) return addressed(hash);
      else if (parseExtensionKey(hash)) return entered(hash);
      else open(url.href);
      return Promise.resolve();
    }
    if (scheme && scheme !== "file") return false;
    const target = link.getAttribute("data-doc-target");
    return follow({ href, ...(target ? { target } : {}) }, link);
  };
}

const project = projectOfPath(location.pathname);
const followInFolder = own && project?.startsWith("fp-") ? folderPresentation({ slug: own, folder: project }) : null;

// A click on a link of the presentation. A link's target is the browser's to follow only where it opens a tab of its own holding
// nothing of this page (_blank with no rel=opener: shared/page-address.mjs browserTarget, the editing page's rule too, 5a-Q); any
// other is read as none, the click the presentation's as any link's (a web address in a tab of its own with no opener, a document
// presented in the frame, a block of this page by the kit's jump). Another scheme (mailto:, tel:, an app's: vscode:, search-ms:)
// stays the browser's, as the editing page leaves it (links/index.mjs followOutside). An image map's area (<area href target>) is
// such a link too (5a-Q).
document.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest?.("a[*|href], area[href]");
  if (!link || link.matches("[download]") || (link.hasAttribute("target") && browserTarget(link))) return;
  if (link.matches("[*|href^='#']")) {
    // A block of this page: the kit's, which leaves one with a target to the browser (kit/runtime/reveal.js); its jump here.
    if (!link.hasAttribute("target")) return;
    event.preventDefault();
    return void dispatchEvent(new CustomEvent("doc-jump-request", { detail: { hash: link.getAttribute("href") } }));
  }
  if (followInFolder?.(link)) event.preventDefault();
});
