import { OPENED } from "../shared/session.mjs";
import { scriptJson } from "../shared/escape.mjs";
import { ATTRIBUTE } from "../shared/components/installed.mjs";
import { OPEN_EVENT } from "../shared/workspace-query.mjs";
import { dataAgain, netAnswer } from "./app-routes.mjs";

// The two scripts a document's page carries first in its head (./folder-runtime.mjs: a local folder's Gallery document): the
// live one (liveReloadScript: what its page hears of its file and of Gallery on the event stream) and the frozen one
// (versionScript: a recent version's, the baseline of a review, a block's picture). Moved here from ./routes.mjs, the old
// workspaces' runtime, when stage 5a-G took it away.

const eventsRoute = "/__gallery/events";

/**
 * What ?ahead answers for a document whose page cannot be made as no opening of it (an .html whose record does not say yet what it is:
 * its opening writes that, folder-runtime.mjs detectOpened): nothing, which goes on to the document's own page once the frame is opened
 * (src/editor/page/ahead.mjs: its mark data-ahead, "open" from the click on; src/shared/session.mjs OPENED). Its main says it is not drawn yet (the workbench's drawn, ReportView.tsx).
 */
export const notAheadPage = `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head><body><main class="doc-page"></main><script>
  (() => {
    const go = () => { const url = new URL(location.href); url.searchParams.delete("ahead"); location.replace(url); };
    if (window.frameElement?.getAttribute("data-ahead") === "") addEventListener("${OPENED}", go, { once: true });
    else go();
  })();
</script></body></html>`;

/** The files of its folder a page hears of, in either live script (`assets`: window.__galleryAssets, there already): `kind`, `next` and `ids` a line's words. */
export const filesNews = `if (kind === "asset") {
          const moved = {};
          // Each name as the server wrote it in (asset-news.mjs newsName: a space, a comma, an "=" of it encoded), read back.
          const named = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
          for (const pair of (ids ?? "").split(",")) {
            const at = pair.lastIndexOf("=");
            const file = named(pair.slice(0, at)), now = pair.slice(at + 1);
            if (at > 0 && now && assets.stamps[file] !== now) moved[file] = assets.stamps[file] = assets.moved[file] = now;
          }
          if (Object.keys(moved).length) window.dispatchEvent(new CustomEvent("doc-files-written", { detail: { files: moved } }));
          return;
        }
        if (kind === "pictures") {
          const names = (next ?? "").split(",").map((name) => { try { return decodeURIComponent(name); } catch { return name; } });
          return void window.dispatchEvent(new CustomEvent("doc-pictures-written", { detail: { names } }));
        }`;
/** A page's stream (`events`) there again after it was lost: what was said meanwhile was not heard. */
export const picturesAgain = `{
          let there = false;
          events.addEventListener?.("open", () => { if (there) window.dispatchEvent(new CustomEvent("doc-pictures-written", { detail: { names: null } })); there = true; });
        }`;

// The script removes its own element after starting, so the page's
// "导出当前视图副本" control (view copy) never copies it into an exported file. Messages are
// "report <version>" (this report's source changed; a page already showing that version ignores
// it; "other" after it: someone else's write, "other early" one told while its writer writes on, src/server/announce.mjs, "early" such a one of the service's own;
// "source": the reader's write of its source view), "notes <version>" (its 批注 changed: the page reads them again, never reloads for it),
// "changes <stamp>" (the review of the Agent's changes to it started, grew, ended, was kept or
// reverted: the page reads it again, editor/page/changes/),
// "links <stamp>" (a file of an Obsidian vault came, went or was renamed: the vault's page asks again which of its links lead to
// nothing, doc-links-changed, editor/page/folder-links.mjs paintFolderLinks; never a reload),
// "embeds <stamp>" (a note an Obsidian vault's page shows opened in it changed: the page asks again what its embeds show,
// doc-embeds-changed, editor/page/folder-embeds.mjs; never a reload),
// "look <word>" (its own look or the default look of every document was written: the look the document shows
// now, its own over the default, appearance.json of the data folder: shared/workspace-look.mjs; shared/document-look.mjs
// lookWord, "" for the default, which the page puts on its <html> at once, never reloading: the
// kit's ui.js, doc-look-request),
// "asset <new|now> <file>=<stamp>,…" (a file of its folder written again, as it is now: ./asset-news.mjs, said as
// the page connects too for every file written again while this server ran: the stamps kept in window.__galleryAssets,
// served with the ones the page names its files by, and the files whose stamp moved since told the page as
// doc-files-written, which swaps the addresses it shows them by: editor/page/assets-live.mjs; never a reload),
// "pictures <name>,…" (a picture of one of these names was made or written, those a page of the document asked about: ./page-pictures.mjs:
// the page asks again about those it shows, doc-pictures-written, editor/page/pictures-live.mjs; of all, no names given, once its stream
// is there again after it was lost; never a reload),
// "assets" (the shared kit or the editor changed), "components <stamp> <ids>" (the catalog of
// component packages and the packages that changed with it, with commas) or "settings <hidden>
// <disabled> <shown> <consents> <unlisted> <packs off> <listed>" (what settings.json says of the components, by commas, which goes to the editor and costs
// no page anything: settingsLine; its fourth list, the consents to the net, "<id>@<host>" each, goes to
// the kit, which starts an instance whose consent changed again: runtime/net.js), "data <kind>" (what the
// workspace holds changed, a kind of what a block reads of it, src/workbench/index.mjs: told to the kit as
// doc-workspace-change, which tells the instances that read that kind; never a reload). Any other message
// changes nothing: a page never reloads for a message it does not know (it once did, for any). A page shown
// again costs its reader the undo steps, the selection and
// whatever is open, so a page goes by what changed for it: it hears a package it holds an instance of,
// and no other, a page of that stamp nothing, and the 写作偏好 dialog's page (?solo) none of it, as no
// swap serves it. Said as a page connects too, for one served a moment before a change or by a server
// since stopped, with no ids: any package may have changed then, and a page holding an instance hears
// it. It waits for the page to be read, which holds the instances. A page holding none stays, and the
// editor there reads the new list by itself and keeps which packages it is now behind on
// (doc-catalog-changed, its ids null for any: components/installed/page.mjs and served.mjs). A page the editor runs on is told instead (an event with the
// version): it saves by itself and reloads once nothing waits. A page that does not edit reloads as
// the editor says (__galleryEditReload: in a workbench, a new page is swapped in once drawn), or itself.
// "again" is told as it connects to a page the workbench kept out of sight whose rest the server does not know any more, or that moved
// meanwhile (./page-rest.mjs): it shows again, as for a write. What its page blocks show (`chips`: folder-runtime.mjs chipsWord) stays in
// window.__galleryChips for that rest.
export const liveReloadScript = (slug, version, stamp, files = {}, { chips = "" } = {}) => `<script data-doc-dev>
    (() => {
      document.currentScript.remove();
      ${netAnswer}
      const assets = window.__galleryAssets = { stamps: ${scriptJson(files)}, moved: {} };
      window.__galleryChips = ${scriptJson(chips)};
      const solo = new URLSearchParams(location.search).has("solo");
      let catalog = "${stamp}";
      const holds = (ids) => document.querySelector(ids === undefined ? "[${ATTRIBUTE}]" : ids.split(",").map((id) => '[${ATTRIBUTE}="' + id + '"]').join());
      let events = null, connected = false;
      const receive = (event) => {
        const [kind, next, ids, more, consents, unlisted, packs, listed] = event.data.split(" ");
        if (kind === "notes") return void window.dispatchEvent(new CustomEvent("doc-annotations-changed", { detail: { version: next ?? "" } }));
        if (kind === "changes") return void window.dispatchEvent(new CustomEvent("doc-changes-changed", { detail: { stamp: next ?? "" } }));
        if (kind === "links") return void window.dispatchEvent(new CustomEvent("doc-links-changed", { detail: { stamp: next ?? "" } }));
        if (kind === "embeds") return void window.dispatchEvent(new CustomEvent("doc-embeds-changed", { detail: { stamp: next ?? "" } }));
        if (kind === "look") return void window.dispatchEvent(new CustomEvent("doc-look-request", { detail: { look: Object.fromEntries(new URLSearchParams(next ?? "")), from: "file" } }));
        if (kind === "settings") return void window.dispatchEvent(new CustomEvent("doc-settings-changed", { detail: { hidden: next ? next.split(",") : [], disabled: ids ? ids.split(",") : [], shown: more ? more.split(",") : [], net: consents ? consents.split(",") : [], unlisted: unlisted ? unlisted.split(",") : [], packsOff: packs ? packs.split(",") : [], listed: listed ? listed.split(",") : [] } }));
        if (kind === "data") return void window.dispatchEvent(new CustomEvent("doc-workspace-change", { detail: next ?? "" }));
        ${filesNews}
        if (kind !== "report" && kind !== "assets" && kind !== "components" && kind !== "again") return;
        if (kind === "components") {
          if (document.readyState === "loading") return void document.addEventListener("DOMContentLoaded", () => receive(event), { once: true });
          if (solo || next === catalog) return;
          catalog = next;
          if (!holds(ids)) return void window.dispatchEvent(new CustomEvent("doc-catalog-changed", { detail: { ids: ids === undefined ? null : ids.split(",").filter(Boolean) } }));
        }
        if (window.__galleryEditBusy) {
          window.dispatchEvent(new CustomEvent({ report: "doc-source-changed", assets: "doc-assets-changed", components: "doc-components-changed", again: "doc-components-changed" }[kind], { detail: { version: next ?? null, ...(kind === "report" && ids === "other" ? { other: true } : {}), ...(kind === "report" && ((ids === "other" && more === "early") || ids === "early") ? { early: true } : {}), ...(kind === "report" && ids === "source" ? { source: true } : {}) } }));
          return;
        }
        if (kind === "report" && next === "${version}") return;
        if (window.__galleryEditReload) return window.__galleryEditReload(); // in a workbench: swapped in, no reload seen
        location.reload();
      };
      // rest: a page kept out of sight shown again names its rest until a connection of it stood (one made again after that is any other's).
      const follow = (active, rest = null) => {
        if (!active) { events?.close(); events = null; return; }
        if (events) return;
        events = new EventSource("${eventsRoute}?slug=${slug}" + (connected ? "&resume=1" : "") + (rest ? "&rest=" + rest : ""));
        connected = true;
        ${dataAgain}
        ${picturesAgain}
        events.onmessage = receive;
        if (rest) {
          let stood = false;
          events.addEventListener("open", () => { stood = true; });
          events.addEventListener("error", () => { if (stood && events) { follow(false); follow(true); events.onerror(); } }); // (lost, as one made again by the browser is)
        }
      };
      // Mounted hidden editors keep drafts, but must not consume an HTTP connection each.
      window.addEventListener("doc-live-active", event => follow(event.detail !== false, event.detail?.rest));
      follow(window.frameElement?.dataset.liveActive !== "false");
      window.addEventListener("pagehide", () => follow(false), { once: true });
    })();
  </script>`;

// 历史版本's view of a recent version (/generated/<slug>.html?present&version=<id>&key=<key>: versionPage),
// first in its head, before the kit's tags: the page as a reader sees it (?present's: no editor, no check
// notes, no display button), frozen. No live script: it hears nothing of the file (a version never
// changes) nor of the workspace; a block's context.fetch is answered as on any page this server serves
// (netAnswer). Nothing the page does stays: the browser's storage is read as it is, but what the page
// writes there stays in its memory (the kit's state.js: a tab chosen or a section folded on an old
// version is no reading state of the document's); a link goes nowhere but a web page of another site,
// which opens in a tab of its own (a document's would bring its page, the editor on it, into the
// dialog), and a block's workspace.open is taken, nothing done; an anchor, a download stay the kit's
// and the browser's. A local folder's pages frozen the same (folder-runtime.mjs frozenPage: a version's, ?present&version=, the
// page as it was before what is under review, ?review=, and 下载为图片's page of a block) carry it too; its 演示视图 (?present with no
// version) does not since 5a-O: it follows the document as a workspace's 演示视图 does (the live script, the reader's own storage),
// its links its own module's (editor/page/present-links.mjs, 5a-L), so no page this script is on is one whose links that
// module follows. Its blocks' context.edit, a table view's changes and workspace.setTodo write
// nothing either: no editor says the page takes edits, or answers them (the kit's kernel.js, workspace.js).
export const versionScript = `<script data-doc-dev>
    (() => {
      document.currentScript.remove();
      ${netAnswer}
      let stored = null;
      try { stored = window.localStorage; } catch {}
      const own = new Map();
      const read = (key) => {
        if (own.has(key)) return own.get(key);
        try { return stored ? stored.getItem(key) : null; } catch { return null; }
      };
      const keys = () => {
        let all = [];
        try { all = stored ? Object.keys(stored) : []; } catch {}
        return [...new Set([...all, ...own.keys()])].filter((key) => read(key) !== null);
      };
      const memory = {
        getItem: (key) => read(String(key)),
        setItem: (key, value) => void own.set(String(key), String(value)),
        removeItem: (key) => void own.set(String(key), null),
        clear: () => keys().forEach((key) => own.set(key, null)),
        key: (index) => keys()[index] ?? null,
        get length() { return keys().length; },
      };
      try { Object.defineProperty(window, "localStorage", { value: memory, configurable: true }); } catch {}
      addEventListener("${OPEN_EVENT}", (event) => event.preventDefault());
      document.addEventListener("click", (event) => {
        if (event.defaultPrevented || event.button !== 0) return;
        const link = event.target.closest?.("a[href], a[*|href]");
        const href = link?.getAttribute("href") ?? link?.getAttribute("xlink:href") ?? "";
        if (!link || href.startsWith("#") || link.hasAttribute("download")) return;
        event.preventDefault();
        let address = null;
        try { address = new URL(href, location.href); } catch {}
        if (address && /^https?:$/.test(address.protocol) && address.origin !== location.origin) window.open(address.href, "_blank", "noopener,noreferrer");
      });
    })();
  </script>`;
