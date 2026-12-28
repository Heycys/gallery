import { localPath, workspaceStoragePrefix } from "../../shared/workspace-address.mjs";
import { keepView, leaveView, takeView } from "../../shared/kept-view.mjs";
import { goBackTo, onReaderMove, placeIn } from "../../shared/reading-place.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { receiptFor } from "../../shared/save-receipt.mjs";
import { revealText } from "./find/index.mjs";
import { dropLeft, leftOf, openEditorTabs } from "./folder-left.mjs";
import { keptPrefix, openTextPages, textLeftOf } from "./drafts.mjs";
import { followFiles } from "./assets-live.mjs";
import { followPictures } from "./pictures-live.mjs";
import { followFolderLinks, paintFolderLinks } from "./folder-links.mjs";
import { showFolderEmbeds } from "./folder-embeds.mjs";
import { createFrontBar } from "./front-bar/index.mjs";
import { relayTo, say } from "./notices.mjs";
import { connectWorkbench, unrunPage } from "./session.mjs";
import { storageOf } from "./storage.mjs";
import { createTextCards } from "./text-view/cards.mjs";
import { fallbackWords } from "./text-view/fallback.mjs";
import { tooltip } from "./tooltip.mjs";
import { addStyle, still } from "./ui.mjs";

// A local folder's document page (docs/folders.md "The page"; src/server/folder-runtime.mjs serves it at
// /~fp-<id>/generated/<doc id>.html with this module), read-only in stage P1a: no editor, the workbench's
// session alone, by which the workbench shows it as it shows a document's page and swaps a new one in when
// the file changes (its live script calls __galleryEditReload: here the session's reload, or a reload of
// its own when it is opened by itself). It answers the session's own commands (theme, keys, scroll-top:
// ./session.mjs), prepare-close (nothing waits: it writes nothing) and place (the page it replaces was
// scrolled while it loaded), and sends ready, reload and key. Shown again, it stands where the reader was,
// as a custom page does (shared/kept-view.mjs, reading-place.mjs). A file Gallery does not read (larger than
// 2 MB, or not UTF-8) is a page that says why (its main's data-folder-problem: the server writes no words
// of the UI's language), in the place its text would have; a Markdown file is no such page (A6: the text page's raw view, with its
// headings, text-view/fallback.mjs, where it was one that said so).
// Stage P1b: its links (docs/folders.md "Links": ./folder-links.mjs, the session's open, then the workbench's
// reveal-block). It answers reveal (搜索文档 opened it at a hit: find/) and reveal-block (a link or an address at a
// heading). Stage P2d: its front matter's bar, the property table read only (./front-bar/). From stage P2a-1 a Markdown document Gallery can edit is the editor's page (editor.mjs); this one is a
// document's that is read-only (a Gallery document too large to edit, a hard link, an old document; a Markdown file larger than 2 MB, not
// UTF-8 or too costly to read is the text page's raw view since A6, text-view/fallback.mjs).
// The reader's words this browser holds of it that its file may not have (its editor's crash buffers of tabs no longer open, what
// its pages could not put back: ./folder-left.mjs) on the kept card of the plain text pages (text-view/cards.mjs, read only:
// 丢掉, 复制全文, 下载成文件), GPT's cross-check S4-9c, its other half (2026-12-13).

const slug = decodeURIComponent(/^\/generated\/([^/]+)\.html$/.exec(localPath(location.pathname))?.[1] ?? "");
// Its pictures as their files are, as an editing page's (nothing where its live script keeps none: ./pictures-live.mjs).
followFiles({ slug });
followPictures({ slug });
const IDLE = { editing: false, pending: false, saving: false, offline: false, conflicts: 0, unfit: 0, changed: false };
// Nothing stands over the page as a modal.
const NO_MODALS = { open: () => [], listen() {}, closeTop: () => false };

// ---------- a file not shown ----------
// The server leaves an empty paragraph where the text would be, saying why (data-folder-problem: large or encoding, and the size).
const problem = document.querySelector("[data-folder-problem]");
if (problem) {
  const size = Number(problem.dataset.folderSize) || 0;
  problem.textContent = problem.dataset.folderProblem === "large"
    ? t("这个文件有 {0} MB，超过 2 MB，Gallery 不显示它。可以用别的程序打开它。", (size / 1_000_000).toFixed(1))
    : t("这个文件不是 UTF-8 编码，Gallery 不显示它，免得把里面的字弄乱。");
}

// ---------- a read-only Gallery document's line on top ----------
// The server leaves an empty line first in a Gallery document's page shown read only here, of two kinds:
//   data-folder-legacy  an old Gallery document (2b; doc.html and doc.json in a folder, the folder's absolute path): an Agent
//                       migrates it into a single .html (gallery migrate; the migration is the Agent's alone);
//   data-folder-banner  a Gallery document too large to edit (2a, past GALLERY_EDIT_LIMIT, the recheck's mid 4; its size): an
//                       Agent moves its embedded pictures into the assets/ beside it; or (="md-costly", md-parse-bound) a
//                       Markdown file Gallery took longer than its limit to read, or too much memory (data-folder-limit: the
//                       seconds), its text shown as it is (src/formats/markdown/bounded.mjs costlyView): words alone; or
//                       (="md-large") one whose page would weigh more than the server makes (bounded.mjs pageMost): the same.
//                       Since A6 a Markdown file is served the text page's raw view for these (src/server/folder-runtime.mjs
//                       markdownRaw); the two stay for a page made as the file changed to one (their words are text-view/fallback.mjs's);
//                       or (="held", B2's handover: data-folder-held its why, data-folder-from the view it waits on) a document
//                       Gallery edits held read only while words of its source view wait in this browser (the workbench's
//                       handover granted "read", or the editor found them as it opened: drafts.mjs documentGate): its words, and
//                       a button to the source view (the session's face), the words on the kept card below.
// One line for all (readOnlyLine): its words, and a button copying the sentence to hand the Agent (the pointer resting on it
// shows what it copies; a toast says it is copied), where there is one. The look of the approved design: a pale blue band with an info icon, its
// button no border, told apart by its fill and its words' colour; never printed.
const LINE_STYLE = `
.folder-line { display: flex; align-items: center; gap: 10px; margin: 0 0 28px; padding: 9px 10px 9px 14px; border-radius: 10px; background: light-dark(#eef4fb, #1e2834); color: var(--doc-text); font-size: 14px; line-height: 22px; }
.folder-line-icon { flex: none; display: flex; color: light-dark(#387dc9, #6ea8d8); }
.folder-line-icon svg, .folder-line-copy svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.folder-line-icon svg { width: 18px; height: 18px; }
.folder-line-words { flex: 1 1 auto; min-width: 0; }
.folder-line-copy { flex: none; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border: 0; border-radius: 6px; background: light-dark(#dbe8f8, #27384c); color: light-dark(#2c6ab0, #8db9ec); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.folder-line-copy:hover { background: light-dark(#cddff4, #2e4259); }
.folder-line-copy:focus-visible { outline: 2px solid light-dark(#387dc9, #6ea8d8); outline-offset: 1px; }
@media print { .folder-line { display: none; } }
`;
const INFO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4.5"/><path d="M12 8h.01"/></svg>';
const COPY = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
function readOnlyLine(node, { words, sentence, action = null }) {
  if (!document.querySelector("style[data-folder-line]")) {
    const style = document.createElement("style");
    style.dataset.folderLine = "";
    style.textContent = LINE_STYLE;
    document.head.append(style);
  }
  node.classList.add("folder-line");
  node.setAttribute("role", "note");
  node.setAttribute("contenteditable", "false");
  node.innerHTML = `<span class="folder-line-icon">${INFO}</span><span class="folder-line-words"></span>${sentence ? `<button type="button" class="folder-line-copy">${COPY}<span></span></button>` : ""}`;
  node.querySelector(".folder-line-words").textContent = words;
  if (action) {
    const button = Object.assign(document.createElement("button"), { type: "button", className: "folder-line-copy", textContent: action.label });
    button.addEventListener("click", action.run);
    node.append(button);
  }
  if (!sentence) return;
  const button = node.querySelector(".folder-line-copy");
  button.querySelector("span").textContent = t("复制给 Agent 的话");
  tooltip(button, `${t("会复制这句话：")}
${sentence}`);
  button.addEventListener("click", () => {
    navigator.clipboard.writeText(sentence).then(
      () => say(t("已复制，交给 Agent 就行")),
      (error) => say(t("没有复制：{0}", error?.message ?? ""), "error"),
    );
  });
}
const legacy = document.querySelector("[data-folder-legacy]");
if (legacy) {
  readOnlyLine(legacy, {
    words: t("这是旧版 Gallery 文档，现在只能看。迁移成单个 .html 后就能编辑。"),
    sentence: t("用 gallery migrate 把「{0}」迁移成单个 .html，先给我看计划。", legacy.dataset.folderLegacy ?? ""),
  });
}
const banner = document.querySelector("[data-folder-banner]");
if (banner?.dataset.folderBanner === "md-costly") {
  readOnlyLine(banner, {
    words: fallbackWords("slow", { limit: banner.dataset.folderLimit ?? "" }),
    sentence: null,
  });
} else if (banner?.dataset.folderBanner === "held") {
  const why = banner.dataset.folderHeld;
  readOnlyLine(banner, {
    words: why === "stored" ? t("源码视图还有改动没写进文件，留在这台电脑上。这里先只读，显示的是文件现在的样子；回到源码视图会把它们写进去，写进去以后这里就能编辑。")
      : why === "drafts" ? t("源码视图留下了没写进文件的字（在下面的卡片上）。为免两边的改动一起写进文件，这里先只读；回到源码视图把它们写进去，或者在卡片上丢掉，这里就能编辑。")
      : t("刚才的视图没说清文件是哪个版本，这里先只读，显示的是文件现在的样子。"),
    sentence: null,
    action: window.parent !== window ? { label: t("回到源码视图写进去"), run: () => session?.face("source") } : null,
  });
} else if (banner?.dataset.folderBanner === "md-large") {
  readOnlyLine(banner, {
    words: fallbackWords("heavy"),
    sentence: null,
  });
} else if (banner) {
  const size = ((Number(banner.dataset.folderSize) || 0) / 1_000_000).toFixed(1);
  readOnlyLine(banner, {
    words: t("这份文档有 {0} MB，太大了，Gallery 先只读打开。让 Agent 把内嵌的图片挪到旁边的 assets/ 文件夹，就能在这里编辑。", size),
    sentence: t("这份 Gallery 文档有 {0} MB，太大了，Gallery 只能只读打开。请把内嵌在里面的图片（src 里以 data: 开头的长串）存成文件，放到文档旁边的 assets/ 文件夹，改成用相对路径引用，然后运行 gallery check。", size),
  });
}

// A big title of the file's name has no words in the view (stage P2c: an edited page says it in grey, its placeholder):
// a read-only page shows the name as its title.
const untitled = document.querySelector("main .doc-header > h1.doc-title[data-ge-untitled]");
if (untitled && !untitled.textContent.trim()) untitled.textContent = untitled.getAttribute("data-ge-untitled");

// ---------- where the reader was ----------
const key = slug;
let restoring = takeView(key);
let drawn = false;
const putBack = () => { if (restoring) goBackTo(window, restoring); };
onReaderMove(window, () => { restoring = null; });
putBack();
const whenDrawn = () => {
  drawn = true;
  putBack();
};
if (document.documentElement.hasAttribute("data-doc-drawn")) whenDrawn();
else {
  const watch = new MutationObserver(() => {
    if (!document.documentElement.hasAttribute("data-doc-drawn")) return;
    watch.disconnect();
    whenDrawn();
  });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-doc-drawn"] });
}
addEventListener("pagehide", () => leaveView(key, !drawn && restoring ? restoring : placeIn(window)));
window.__galleryViewNow = () => (!drawn && restoring ? restoring : placeIn(window));

// Drawn: the kit has laid the page out (data-doc-drawn), so that a block scrolled to stays where it is put.
const drawnNow = new Promise((resolve) => {
  if (document.documentElement.hasAttribute("data-doc-drawn")) return resolve();
  const watch = new MutationObserver(() => {
    if (!document.documentElement.hasAttribute("data-doc-drawn")) return;
    watch.disconnect();
    resolve();
  });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-doc-drawn"] });
});

// A block of this page brought to the top of the window (its id; "top" the page's top: its title's heading). False when it is not there.
async function showBlock(id) {
  await drawnNow;
  restoring = null;
  if (id === "top") {
    scrollTo({ top: 0, behavior: still() ? "instant" : "smooth" });
    return true;
  }
  const block = document.querySelector(`[data-block-id="${CSS.escape(String(id))}"]`);
  if (!block) return false;
  block.scrollIntoView({ block: "start", behavior: still() ? "instant" : "smooth" });
  return true;
}

// ---------- the reader's words this browser holds of it ----------
// ./folder-left.mjs: the crash buffers of its editor's tabs no longer open (an open one's words are on its page, its own to
// send), and while none is open what its pages could not put back. On the kept card (text-view/cards.mjs, as the stream page
// shows a text's: no 找回, the file read only), its note saying the editor puts them back once the file edits here again (its
// page then sends them: autosave.mjs recover); 丢掉 takes away the keys read, each only while it holds what it held then.
// Read as the page opens, as another tab changes the storage of this document (the `storage` event: an editor tab's buffer
// written or taken away, a page that dropped them), and every 3 s while an editor tab of it is open (no lock tells when one
// closes, as a text page's does). The workbench counts the card (the session's `conflicts`, as the stream page's). The editor's
// palette and buttons put in (ui.mjs addStyle: the page has none of its own), the card's note grey as the text pages' sheet has it
// (text-view/style.mjs, whose page colors are not this page's), never printed (as the line on top).
addStyle(`
.tv-conflicts .ge-note { margin: 6px 0 0; color: var(--ge-tx2); font-weight: 400; }
@media print { .tv-conflicts { display: none; } }
`);
const local = storageOf(() => localStorage, { prefix: workspaceStoragePrefix() });
// Held read only by a handover (B2, above): the card shows the words of the source view instead (its text pages' kept words, under
// their own keys: localStorage unscoped; drafts.mjs textLeftOf), the newest a page no longer open left; once none is left of any
// page, the page is shown again (the workbench's reload, or the address without ?hold): the document view edits.
const heldBy = banner?.dataset.folderBanner === "held" ? banner.dataset.folderFrom || "source" : null;
const textLocal = storageOf(() => localStorage);
let shownLeft = null; // leftOf's answer the card shows
let leftSaid = "";
let askedLeft = 0;
let askAgain = null;
let session = null;
const leftCards = createTextCards({
  keepMine() {},
  takeTheirs() {},
  restore() {},
  drop: () => {
    if (shownLeft) dropLeft(heldBy ? textLocal : local, shownLeft.held);
    return showLeft();
  },
  lockedSaid: () => (heldBy ? t("这些是源码视图留下的字，还没写进文件。回到源码视图会把它们写进去；不要了就丢掉，这里就能编辑。") : t("这个文件现在只能看，这些改动放不回去。等它又能在 Gallery 里编辑时，打开它会自动放回去（放不回的会列出来）；也可以先复制全文，或者下载成文件。")),
  name: `${(document.title || slug).trim()}.txt`,
});
async function showLeft() {
  const mine = ++askedLeft;
  if (heldBy) return showHeld(mine);
  const open = await openEditorTabs(slug);
  if (mine !== askedLeft) return;
  shownLeft = leftOf(local, slug, open);
  const said = shownLeft ? JSON.stringify([shownLeft.at, shownLeft.text]) : "";
  if (said !== leftSaid) {
    leftSaid = said;
    leftCards.kept(shownLeft ? { key: "left", entry: { at: shownLeft.at || Date.now(), text: shownLeft.text } } : null);
    session?.update();
  }
  clearTimeout(askAgain);
  if (open.size > 0) askAgain = setTimeout(() => void showLeft(), 3000);
}
// The source view's words while the page is held (heldBy): none left of any page, shown again (once: the workbench loads the page
// that edits out of sight, this one asked nothing more meanwhile) so that it edits; asked again every 2 s (its lock: no event tells
// when a text page goes).
// (A split window's document view beside its source is never held: it follows the source, ./split-follow.mjs.)
let released = false;
async function showHeld(mine) {
  if (released) return;
  const pages = await openTextPages(globalThis.navigator?.locks).catch(() => null);
  if (mine !== askedLeft || released) return;
  const { any, left } = textLeftOf(textLocal, slug, pages);
  if (!any) {
    released = true;
    clearTimeout(askAgain);
    if (session) session.reload();
    else location.replace(location.pathname);
    return;
  }
  shownLeft = left;
  const said = left ? JSON.stringify([left.at, left.text]) : "";
  if (said !== leftSaid) {
    leftSaid = said;
    leftCards.kept(left ? { key: "left", entry: { at: left.at || Date.now(), text: left.text } } : null);
    session?.update();
  }
  clearTimeout(askAgain);
  askAgain = setTimeout(() => void showLeft(), 2000);
}
const leftPrefix = `${workspaceStoragePrefix()}gallery-edit:${slug}:`;
addEventListener("storage", (event) => {
  if (event.key === null || event.key.startsWith(leftPrefix) || (heldBy && event.key.startsWith(keptPrefix(slug)))) void showLeft();
});
void showLeft();

session = connectWorkbench({
  slug,
  snapshot: () => ({ title: document.title, icon: null, state: { ...IDLE, conflicts: leftCards.count }, unrun: unrunPage() }),
  commands: {
    // It writes nothing: `held` while its card shows the words a closed page left in this browser (kept there, stored), else
    // `nothing`; no version it stands by (shared/save-receipt.mjs; session/guard.ts closeReport).
    "prepare-close": async () => receiptFor({ left: leftCards.count > 0, cards: leftCards.count > 0 }, null),
    place: async ({ place = null }) => {
      if (!place || typeof place !== "object" || !Number.isFinite(place.y)) return { ok: false, reason: "place" };
      restoring = place;
      putBack();
      return { ok: true };
    },
    // 搜索文档 opened the page at a hit: its words scrolled into view and marked for a moment (find/).
    reveal: async (message) => {
      await drawnNow;
      restoring = null;
      return revealText(message);
    },
    // A link (here or on another page) or an address opened the page at a heading.
    "reveal-block": async ({ block }) => ((await showBlock(block)) ? { ok: true } : { ok: false, reason: "missing" }),
  },
  modals: NO_MODALS,
});
// Its notices are the workbench's toasts (on its own, the page shows one that looks the same).
if (session) relayTo(session.notice, session.noticeRoom);

// The file changed (its live script heard it): shown again where the reader is, by the workbench when it holds the page.
window.__galleryEditReload = () => {
  keepView(key, placeIn(window));
  if (session) session.reload();
  else location.reload();
};

// ---------- links ----------
// ./folder-links.mjs (the page the editor runs on follows them the same way).
followFolderLinks({ slug, show: showBlock, open: session ? (where, tab) => session.open(where, tab) : null, openFile: session ? (where, tab) => session.open(where, tab) : null, say, tabs: () => Boolean(session?.tabs?.()) });
// A vault's document (served so, its <html> data-ge-obsidian): its links that lead to nothing paler, as the edited page draws them;
// a vault's Markdown page's embeds of notes shown opened, as its edited page shows them (./folder-embeds.mjs).
paintFolderLinks({ slug });
showFolderEmbeds({ slug });

// ---------- the front matter's bar ----------
// Its line of the properties that fit, and opened, the property table read only (./front-bar/: no grip, no 添加属性).
createFrontBar({ slug, readonly: true, say });
