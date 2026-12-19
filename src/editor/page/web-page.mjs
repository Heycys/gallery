import { keepView, leaveView, takeView } from "../../shared/kept-view.mjs";
import { t } from "../../shared/i18n/index.mjs";
import { pageAway } from "../../shared/net-policy.mjs";
import { NEW_KEYS } from "../../shared/renamed-storage.mjs";
import { receiptFor } from "../../shared/save-receipt.mjs";
import { cleanPick } from "../../shared/web-notes.mjs";
import { WIDTHS, createProblems, placeOf, widthOf } from "../../shared/web-view.mjs";
import { projectBase, projectOfPath } from "../../shared/workspace-address.mjs";
import { cardNode, closeCard, closeMenu, menuOpen, openCard, openMenu } from "./data-view/cards.mjs";
import { connectWorkbench } from "./session.mjs";
import { stored, keep } from "./storage.mjs";
import { createInplace } from "./web-inplace.mjs";
import { createWebNotes } from "./web-notes.mjs";
import { titleReason } from "./web-reasons.mjs";
import { foldTitle, titleAfter, titleTouches } from "./web-title.mjs";

// A local folder's plain .html, the page of Gallery's that holds it (docs/folders.md "Plain HTML"; src/server/folder-web.mjs hostPage serves it at
// /~fp-<id>/generated/<doc id>.html). The file's own page runs in a sandboxed frame on the folder's content source
// (src/server/content-source.mjs: another origin, its policy restricted unless the folder is trusted), as it is; this page
// only stands round it:
//   - the frame, made here (its address, its sandbox from the server's config), told where to scroll as it starts (hello ->
//     restore: where the reader was when the page was shown again, or when they left it and came back: kept-view.mjs);
//   - the workbench's session, connected once the frame says it is ready and back where the reader was (or 2.5 s on), so
//     that the workbench, showing it again, swaps the new page in when its frame is drawn: no white page, no jump to the
//     top. Its title is the file's <title> (else its name), its icon meta.json's (told again on the stream as it changes);
//   - the bar 这个页面要联网，可以在文件夹设置里打开「允许联网」 at the top, once the frame says the policy stopped a request to the
//     network (restricted alone), the hosts in its tip; × closes it until the page is shown again;
//   - the width the page is previewed at (MF-4): 适应窗口 or 桌面 1280, 平板 768, 手机 375, the frame that wide in the middle of the
//     stage; chosen from the workbench's top bar (the session's `bar`, a tool `width`, its menu the editor's card, as the data
//     viewer's tools open theirs), kept for each file in this browser (localStorage, NEW_KEYS.webWidths);
//   - what the page reports of itself (MF-4): the frame says a script threw, a promise was rejected, a file did not load, the
//     policy stopped a request (`problem`: shared/web-view.mjs cleanProblem, text cut short, never markup), the same one
//     once with its count, at most 50 different ones; the top bar says 这个网页有 N 处报错 (a tool `problems`), its card lists
//     them, all drawn as text; the list starts again as the frame's page does (`hello`: another page, a reload);
//   - the stream (/__gallery/events): "report <version>" another than the one it was served at (the file, a file it
//     loaded, or the folder's trust changed) has the workbench show the page again where the reader is; "icon <json>" its
//     icon changed (the sidebar's 更换图标);
//   - a link of the page to another site, pressed: opened in a tab of its own, never in the frame, and only (the frame's
//     word is the page's, which a page can say whenever it likes) for an address of the internet (shared/net-policy.mjs
//     pageAway: never this computer's, a local network's, Gallery's or the content source's: a tab there would have no
//     sandbox), with this page focused and the frame holding its focus (the reader is in the page, not in the workbench,
//     whose presses activate this page too) and an activation (window.open needs one); while the folder is restricted a
//     card first says the address, opened by its 打开 alone. A key combination the page left alone is handed to the
//     workbench (Ctrl+K, Ctrl+\) on the same terms.
//   - past 2 MB (no `edit` in its config: nothing of it changes here) the top bar's 只读, its tip why (the session's bar,
//     `readOnly`); a file of 2 MB at most has none: its words change where they stand (a double-click, below).
//   - 批注 (MF-12, ./web-notes.mjs; hi-pick, 80 of the user's 2026-12-18): the top bar's 批注 turns it on; then words dragged
//     over, let go, or an element pressed, opens a card on them at once, kept on the server; the frame finds the notes' words in
//     the page as it stands and draws their marks and numbered bubbles itself (they scroll with the page), the cards drawn here,
//     over it; the workbench's 批注 list as a Gallery document's. Off, a selection of the page's words is nothing of Gallery's.
//   - words edited where they stand (hi-inplace, ./web-inplace.mjs): a double-click on words puts the caret there, in the frame,
//     Enter or a press elsewhere saves them into the file, the page not shown again for its own write, the top bar's tools the
//     same as before it (重新载入网页 is the workbench's 「···」's, always there: hi-title). A double-click on a picture changes it (换图), the caret in a link shows its address under it (改链接).
//   - its <title> (hi-title, below): 「···」 › 修改网页标题 edits the breadcrumb where it stands (the workbench's), written here
//     (`retitle`), the page not shown again for it.
// A message counts from the frame (or a frame in it) of the content source's origin alone; this page tells the frame
// nothing but where to scroll, the words of the notes' anchors to find (never a note's text) and the reader's own words
// written into the file (retext).

const config = JSON.parse(document.getElementById("gallery-web")?.textContent ?? "{}");
const slug = config.slug;
const IDLE = { editing: false, pending: false, saving: false, offline: false, conflicts: 0, unfit: 0, changed: false };
// The session's state (D27): the page edits (`editing`) while the frame edits words in place or their write is on its way
// (`saving`) or failed (`pending`: the words still on the page, not in the file), else IDLE. So the workbench's guard and a handover
// of the file's views (更多 › 切换为源码视图; docs/workbench.md "One view writes at a time") ask prepare-close first, which saves them.
// ./web-inplace.mjs says (`changed`) as any of them turns.
function stateNow() {
  const now = live?.state();
  return now?.editing ? { ...IDLE, ...now } : IDLE;
}
const NO_MODALS = { open: () => [], listen() {}, closeTop: () => false };
/** How long prepare-close waits for the words edited in place to be saved (ms). */
const HOLD_WITHIN = 4000;
// 批注 (MF-12: ./web-notes.mjs, made below once the frame is), words edited in place (./web-inplace.mjs, with them).
let notes = null;
let live = null;
// Whether the file's <title> edits here (hi-title: 「···」 › 修改网页标题; asked below, the page's title section).
let titleEditable = false;

// ---------- where the reader is ----------
const handed = takeView(slug);
let place = { x: Math.round(Number(handed?.x) || 0), y: Math.round(Number(handed?.y) || 0) };
const viewNow = () => ({ x: place.x, y: place.y, top: null });
window.__galleryViewNow = viewNow;
addEventListener("pagehide", () => leaveView(slug, viewNow()));

// ---------- the frame ----------
const stage = document.querySelector(".web-stage");
const frame = document.createElement("iframe");
frame.className = "web-frame";
frame.setAttribute("sandbox", config.sandbox);
frame.title = config.title ?? "";
frame.src = config.src;
// The width (above): the frame as wide as it says, kept for this file in this browser.
const WIDTH_KEY = NEW_KEYS.webWidths;
const WIDTHS_KEPT = 200;
const widthsKept = () => stored(WIDTH_KEY, {}, (value) => value && typeof value === "object" && !Array.isArray(value));
let widthId = (() => {
  const kept = widthsKept()[slug];
  return typeof kept === "string" ? widthOf(kept).id : "fit";
})();
function applyWidth() {
  const { px } = widthOf(widthId);
  stage.dataset.width = widthId;
  // On the stage: the frame that wide.
  if (px) stage.style.setProperty("--web-w", `${px}px`);
  else stage.style.removeProperty("--web-w");
  notes?.redraw();
}
function setWidth(id) {
  widthId = widthOf(id).id;
  applyWidth();
  const all = widthsKept();
  delete all[slug]; // put back last: the one chosen last
  if (widthId !== "fit") all[slug] = widthId;
  const slugs = Object.keys(all);
  for (const old of slugs.slice(0, Math.max(0, slugs.length - WIDTHS_KEPT))) delete all[old];
  keep(WIDTH_KEY, all);
  session?.update();
}
applyWidth();
stage.append(frame);

// Whether `source` is the frame's window or a window in it (the policy's word comes from any frame of the page).
function inFrame(source) {
  const root = frame.contentWindow;
  const within = (win, depth) => {
    if (!win || depth > 6) return false;
    if (win === source) return true;
    try {
      for (let at = 0; at < win.length; at++) if (within(win[at], depth + 1)) return true;
    } catch {}
    return false;
  };
  return within(root, 0);
}
const tell = (message) => {
  try {
    frame.contentWindow?.postMessage({ gallery: "web-host", ...message }, config.origin);
  } catch {}
};

// ---------- ready: the session ----------
let session = null;
let ready = false;
function markReady() {
  if (ready) return;
  ready = true;
  document.documentElement.setAttribute("data-doc-ready", "");
  session = connectWorkbench({
    slug,
    snapshot: () => ({ title: config.title ?? document.title, icon: config.icon ?? null, state: stateNow(), bar: barOf(), annotations: notes?.count() }),
    commands: {
      // The workbench goes to another document, or switches this file's view (src/workbench/app/session/guard.ts): the notes kept
      // first, then the words being edited in place saved (3.10 of the plan: at most HOLD_WITHIN ms): in the file, `written`; not
      // (refused, no answer), given back where they are known (unstored: the page keeps none, the workbench's notice offers them as a
      // file); a write sent and not answered, perhaps in the file (`unsure`). `hold` (a handover's): the same save, nothing given back.
      "prepare-close": async ({ hold = false } = {}) => {
        await notes?.flush();
        // A title's write on its way (修改网页标题: the box gone on Enter, the reader free to leave at once) answered first, at most
        // HOLD_WITHIN ms: the page is not taken away under it, its answer the workbench's (hi-title's review).
        for (const until = Date.now() + HOLD_WITHIN; titleBusy && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 50));
        // Nothing being edited, and no words of the reader's left out of a write still offered: nothing to keep.
        if (!live?.state().editing && !live?.unsaved()) return receiptFor({}, null);
        const file = `${config.edit?.name || "page"}.txt`;
        const lost = (fields) => receiptFor({ left: true, stored: false }, null, { ok: false, ...fields });
        const done = await live.saveNow({ within: HOLD_WITHIN });
        if (done.written) return receiptFor({ waited: true }, null);
        if (typeof done.unstored === "string" && done.unstored) return hold ? lost({ reason: "unsaved" }) : lost({ reason: "unsaved", text: done.unstored, name: file });
        return lost({ reason: "unsure" });
      },
      // The words edited in place saved now (the workbench's `inplace`: also what tells it this page edits in place, guard.ts).
      inplace: async () => {
        const done = live ? await live.saveNow({ within: HOLD_WITHIN }) : { written: true };
        return { ok: true, written: done.written };
      },
      // A tool of the top bar pressed (the session's bar): `tool` its id, `anchor` its button in this frame's coordinates.
      "data-tool": async ({ tool, anchor = null }) => {
        // 批注 (W5: ./web-notes.mjs; the tool's id stays "pick"): on or off.
        if (tool === "pick" && notes) {
          if (notes.pick(!notes.picking())) {
            // Its keys (Esc, ↑ ↓) heard in the page while it picks: the frame's (its presses move no focus).
            window.focus();
            frame.focus();
          }
          return { ok: true };
        }
        // 重新载入网页 (W3; hi-title: 「···」's, the workbench's Topbar.tsx, every plain page's, never a tool of the bar's): the page
        // shown again (its scripts drawing the words anew); words being edited saved first.
        if (tool === "reload") {
          if (live?.state().editing) void live.saveNow().then((done) => (done.written ? window.__galleryEditReload() : session?.notice({ text: t("这段字还没存进文件，先存上或按 Esc 放弃"), tone: "error" })));
          else window.__galleryEditReload();
          return { ok: true };
        }
        if (tool !== "width" && tool !== "problems") return { ok: false, reason: "tool" };
        useTool(tool, anchor);
        return { ok: true };
      },
      // 修改网页标题 (hi-title): the breadcrumb's words edited (`from` the words it showed, `value` the reader's), written into the
      // file's <title>; { ok, written } or { ok: false, reason, message } (the top bar says it, its box kept).
      retitle: ({ value, from } = {}) => retitle(value, from),
      // 批注 (./web-notes.mjs): what there is read ({ refresh }), and the workbench's list, 复制批注, 全部删除 and 删除已完成.
      ...(notes ? {
        annotate: (message) => notes.command(message ?? {}),
        annotations: (message) => notes.action(message ?? {}),
      } : {}),
    },
    modals: NO_MODALS,
  });
  void askTitle();
}
frame.addEventListener("load", () => setTimeout(markReady, 400)); // a page whose script did not run (its own policy): ready once loaded
setTimeout(markReady, 2500);

// ---------- the bar: the network stopped ----------
const bar = document.querySelector(".web-bar");
const hosts = new Set();
let closed = false;
// 文件夹设置 in it opens that folder's card on 允许联网 (the session's folder-settings; the workbench places it where this was pressed), where the page
// has a workbench round it; on its own (no session to ask) the words stay words.
const barText = bar.querySelector(".web-bar-text");
const SEAM = "\u0001";
const [barBefore, barAfter = ""] = t("这个页面要联网，可以在{0}里打开「允许联网」", SEAM).split(SEAM);
barText.append(barBefore);
if (window.parent !== window && !new URLSearchParams(location.search).has("solo")) {
  const link = document.createElement("button");
  link.type = "button";
  link.className = "web-bar-link";
  link.textContent = t("文件夹设置@link");
  link.addEventListener("click", (event) => session?.folderSettings({ focus: "allow-net", at: { x: event.clientX, y: event.clientY } }));
  barText.append(link);
} else barText.append(t("文件夹设置@link"));
barText.append(barAfter);
const close = bar.querySelector(".web-bar-close");
close.setAttribute("aria-label", t("关闭"));
close.title = t("关闭");
close.addEventListener("click", () => { bar.hidden = true; closed = true; });
function blocked(uri) {
  if (config.trust === "trusted" || closed) return;
  let host = "";
  try {
    host = new URL(uri).host;
  } catch {
    return;
  }
  hosts.add(host);
  bar.title = [...hosts].join("\n");
  bar.setAttribute("data-hosts", [...hosts].join(" "));
  bar.hidden = false;
}

// ---------- the top bar's tools: the width, what the page reported ----------
const problems = createProblems();
const WIDTH_NAMES = { fit: t("适应窗口"), desktop: t("桌面"), tablet: t("平板"), phone: t("手机") };
const KIND_NAMES = { script: t("脚本报错"), promise: t("未捕获的异步错误"), resource: t("资源没有加载"), csp: t("请求被拦下") };
// Its part of the session's bar: the problems' tool only while there are some (its badge the count, 99+ at most), the width;
// past 2 MB the top bar's 只读 and why (`readOnly`: it is read and noted, its words never changed here; the grey 改字's tip says the
// same, ./web-reasons.mjs targetReason "large"), none below it (its words change where they stand).
// Why it is only shown: past 2 MB, or (`held`, hi-title's review) a file in a version store's own folder (.git's: the server gives no token to edit with).
const READ_ONLY = config.held === "vcs" ? t("这个文件在版本库自己的文件夹里（例如 .git），Gallery 只能看、不改它") : t("超过 2 MB 的网页只能看和批注，Gallery 不改它的字");
const barOf = () => ({
  views: [],
  ...(config.edit ? {} : { readOnly: READ_ONLY }),
  tools: [
    // 报错 and 预览宽度 open (grey, as a menu's button is while its menu is: the user's of 2026-12-16) while their card or menu is.
    // 报错 first, at the group's left end (hi-title): the group stands at the bar's right, so the tools after it (批注, 预览宽度) stay
    // where they were when it comes or goes; the top bar's tools never move but by the 批注 button's (D24).
    ...(problems.total ? [{ id: "problems", label: t("这个网页有 {0} 处报错", problems.total), icon: "warn", badge: problems.total > 99 ? "99+" : String(problems.total), open: openTool === "problems" }] : []),
    // 批注 (W5; named so since 80 of the user's 2026-12-18, its id and icon as they were): words or an element of the page to
    // note (its frame's clicks its own again once it is off: Esc).
    ...(notes ? [{ id: "pick", label: notes.picking() ? t("批注（按 Esc 结束）") : t("批注"), icon: "pick", on: notes.picking() }] : []),
    // No 重新载入 here once words were written (hi-title, D24 of the plan): the top bar's tools the same before and after a save; the
    // page shown again by 「···」 › 重新载入网页 (the workbench's, Topbar.tsx: data-tool "reload" all the same, below), there always.
    { id: "width", label: t("预览宽度：{0}", WIDTH_NAMES[widthId]), icon: "width", on: widthId !== "fit", open: openTool === "width" },
  ],
  facts: [],
  // 「···」 › 修改网页标题 (hi-title, below): offered while the file's <title> edits here.
  ...(titleEditable ? { title: { editable: true } } : {}),
});
let openTool = null;
function useTool(tool, anchor) {
  const rect = anchor && ["left", "top", "right", "bottom"].every((side) => Number.isFinite(anchor[side]))
    ? { left: anchor.left, right: anchor.right, top: Math.max(anchor.top, -40), bottom: Math.max(anchor.bottom, 2), width: anchor.right - anchor.left, height: 0 }
    : { left: innerWidth - 48, right: innerWidth - 8, top: 0, bottom: 2, width: 40, height: 0 };
  if (openTool === tool && (menuOpen() || cardNode())) {
    closeMenu();
    closeCard();
    openTool = null;
    session?.update();
    return;
  }
  window.focus();
  openTool = tool;
  const done = () => {
    if (openTool === tool) openTool = null;
    session?.update();
    frame.focus();
  };
  if (tool === "width") {
    void openMenu(rect, [
      { title: t("预览宽度") },
      ...WIDTHS.map((width) => ({ label: WIDTH_NAMES[width.id], ...(width.px ? { hint: String(width.px) } : {}), current: width.id === widthId, run: () => setWidth(width.id) })),
    ], { label: t("预览宽度"), least: 200, icons: false, align: "end", onClose: done });
  } else if (problems.total) {
    openCard(rect, (card) => {
      card.classList.add("web-problems");
      card.setAttribute("aria-label", t("页面报错"));
      drawProblems(card);
    }, { align: "end", onClose: done });
  } else openTool = null;
  session?.update();
}
const div = (className, text) => {
  const node = document.createElement("div");
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
// The card's list: every word of the page's set as text (textContent), never as markup.
function drawProblems(card) {
  const list = problems.list;
  const head = div("web-problems-head", t("这个网页有 {0} 处报错", problems.total));
  const body = div("web-problems-list");
  for (const problem of list) {
    const row = div("web-problem");
    const top = div("web-problem-top");
    top.append(div("web-problem-kind", KIND_NAMES[problem.kind]));
    if (problem.count > 1) top.append(div("web-problem-count", `× ${problem.count}`));
    row.append(top);
    const words = problem.kind === "resource" ? `<${problem.message}>` : problem.message;
    if (words) row.append(div("web-problem-text", words));
    const place = placeOf(problem.uri, config.origin);
    if (place || problem.line) {
      const where = div("web-problem-where", `${place}${problem.line ? `:${problem.line}` : ""}`);
      where.title = where.textContent;
      row.append(where);
    }
    body.append(row);
  }
  card.replaceChildren(head, body);
  if (problems.total > list.length) card.append(div("web-problems-more", t("还有 {0} 处没有列出", problems.total - list.length)));
}
function problemsChanged() {
  if (!problems.total) {
    if (cardNode()?.classList.contains("web-problems")) closeCard();
  } else if (cardNode()?.classList.contains("web-problems")) drawProblems(cardNode());
  session?.update();
}

// ---------- the reader's own press ----------
// The frame says a link was pressed or a key typed: believed only while the reader is in the page (this page focused, its
// frame holding the focus: a press in the workbench activates this page too, never focusing the frame) and it has an activation.
const pressedHere = (within = frame) => document.hasFocus() && document.activeElement === within && navigator.userActivation?.isActive !== false;
// One press, one link: an activation that opened a tab or a card is spent (the page could say its word again and again
// while it lasts, some 5 s), until the browser says it is over; the reader's next press is a new one.
let spent = false;
function spend() {
  spent = true;
  const over = setInterval(() => {
    if (navigator.userActivation?.isActive) return;
    clearInterval(over);
    spent = false;
  }, 200);
}

// The card of a link to another site while the folder is restricted: its address, 取消 and 打开 (Esc or a press outside it: 取消).
const ask = document.querySelector(".web-ask");
ask.querySelector(".web-ask-title").textContent = t("在新标签页打开这个网址？");
ask.querySelector(".web-ask-text").textContent = t("页面里的链接要打开下面这个网址。这个文件夹没有打开「允许联网」，确认是你要去的地方再打开。");
const cancel = ask.querySelector(".web-ask-cancel");
const confirmOpen = ask.querySelector(".web-ask-open");
cancel.textContent = t("取消");
confirmOpen.textContent = t("打开");
let asked = null;
const closeAsk = () => {
  if (asked === null) return;
  asked = null;
  ask.hidden = true;
  frame.focus();
};
function askOpen(href) {
  if (asked !== null) return;
  asked = href;
  ask.querySelector(".web-ask-url").textContent = href;
  ask.hidden = false;
  cancel.focus();
}
cancel.addEventListener("click", closeAsk);
confirmOpen.addEventListener("click", () => {
  const href = asked;
  closeAsk();
  if (href) window.open(href, "_blank", "noopener,noreferrer");
});
ask.addEventListener("pointerdown", (event) => { if (event.target === ask) closeAsk(); });
addEventListener("keydown", (event) => { if (asked !== null && event.key === "Escape") { event.preventDefault(); closeAsk(); } });

// ---------- what the frame says ----------
addEventListener("message", (event) => {
  const message = event.data;
  if (event.origin !== config.origin || !message || message.gallery !== "web-frame" || !inFrame(event.source)) return;
  const top = event.source === frame.contentWindow;
  switch (message.type) {
    case "hello":
      if (top) {
        frame.style.removeProperty("background-color");
        tell({ type: "restore", x: place.x, y: place.y });
        notes?.hello(typeof message.path === "string" && message.path.length <= 4096 ? message.path : null);
        live?.hello();
        // Another page in the frame (a link of its own, a reload of it): what the last one reported is not this one's.
        if (problems.total) {
          problems.clear();
          problemsChanged();
        }
      }
      break;
    // Use the host's canvas behind a transparent page that follows dark mode. Only the top page can request
    // this, and only the two predefined colors are possible. The page's own styles are left alone.
    case "dark-canvas":
      if (top && typeof message.dark === "boolean") frame.style.backgroundColor = message.dark ? "Canvas" : "";
      break;
    case "scroll":
      if (top && Number.isFinite(message.x) && Number.isFinite(message.y)) {
        place = { x: Math.round(message.x), y: Math.round(message.y) };
      }
      break;
    case "ready":
      if (top) markReady();
      break;
    case "blocked":
      if (typeof message.uri === "string") blocked(message.uri);
      break;
    case "problem":
      // The page's own word, from the frame or a frame of it: kept as text, cut short, at most 50 different ones.
      if (problems.add(message)) problemsChanged();
      break;
    case "web": {
      // A link to another site: a tab of its own (above), the card first while restricted.
      const href = top && typeof message.href === "string" ? pageAway(message.href, [location.origin, config.origin]) : null;
      if (!href || !pressedHere() || spent || asked !== null) break;
      spend();
      if (config.trust === "trusted") window.open(href, "_blank", "noopener,noreferrer");
      else askOpen(href);
      break;
    }
    case "places":
    case "candidates":
    case "hit":
      if (top) notes?.heard(message);
      break;
    case "key":
      // A key combination for the workbench (session.mjs hears it on this window and hands it on when the workbench asked for it).
      // Ctrl/⌘+Alt+M too: never a note here (./web-notes.mjs: the frame's selection is the page's word).
      if (top && pressedHere() && typeof message.key === "string") {
        dispatchEvent(new KeyboardEvent("keydown", { key: message.key, code: String(message.code ?? ""), ctrlKey: Boolean(message.ctrlKey), metaKey: Boolean(message.metaKey), altKey: Boolean(message.altKey), shiftKey: Boolean(message.shiftKey), cancelable: true }));
      }
      break;
  }
});

// ---------- the look ----------
addEventListener("doc-theme-request", (event) => {
  const theme = event.detail?.theme;
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
});

// ---------- 批注 (MF-12: ./web-notes.mjs) ----------
const ownPath = (() => {
  try {
    return new URL(config.src, location.href).pathname;
  } catch {
    return null;
  }
})();
const editBase = projectOfPath(location.pathname);
// Words edited where they stand (hi-inplace: ./web-inplace.mjs): its private channel also carries annotation gestures.
live = config.notes && typeof config.notes.token === "string" ? createInplace({
  slug,
  base: editBase ? projectBase(editBase) : "",
  token: config.notes.token,
  editable: Boolean(config.edit),
  shown: typeof config.notes.version === "string" ? config.notes.version : "",
  frame: () => frame,
  origin: config.origin,
  // A normal postMessage from the page cannot open a file picker, move a note or take keyboard focus.
  onGesture: (message) => {
    if (!message || typeof message !== "object") return;
    if (message.type !== "picture") return notes?.heard(message);
    const pick = navigator.userActivation?.isActive !== false ? cleanPick(message) : null;
    if (!pick?.image || !live) return;
    if (notes?.picking()) {
      notes.pick(false);
      notes.putCardAway();
    }
    live.picture(pick);
  },
  // Its own write shown in place: the stream's version of it is the page's, the notes' hints told at the file's version now.
  // An address written (换图, 改链接: `keep`) leaves what 批注 took as it was (hi-pick, D34).
  onOwn: ({ sse, source, keep = false }) => {
    config.version = sse;
    if (!keep) notes?.unselect();
    notes?.reshown(source);
    void askTitle(); // the <title> asked again of the version written (hi-title)
  },
  // Editing starts (what 批注 took and a note's card the first press opened put away in the same task: D31) or ends.
  // Begun by a double-click while 批注 is on (hi-pick, D21): it ends in that same task, its box with it.
  onEditing: (on, { pick = false } = {}) => {
    if (on && pick) notes?.pick(false);
    notes?.unselect();
    if (on) notes?.putCardAway();
    notes?.redraw();
  },
  reload: () => window.__galleryEditReload(),
  changed: () => session?.update(),
  // A line the workbench says (the page shown again right after: this page's own notice would go with it).
  say: (text) => session?.notice({ text }),
}) : null;
notes = config.notes && typeof config.notes.token === "string" ? createWebNotes({
  slug,
  base: editBase ? projectBase(editBase) : "",
  token: config.notes.token,
  // The version of the file the page was served at (W2: a note's hint of where its words are is told the frame only at it).
  shown: typeof config.notes.version === "string" ? config.notes.version : "",
  frame,
  tell,
  ownPath,
  session: () => session,
  changed: () => session?.update(),
  // The page scrolls, or stopped: what else is drawn over it put away meanwhile (改链接's line).
  onScrolling: (on) => live?.scrolling(on),
  onPicking: (on) => {
    live?.picking(on);
    session?.update();
  },
}) : null;
notes?.start();
addEventListener("pagehide", () => void notes?.flush({ keepalive: true }), { once: true });

// ---------- the page's <title> (hi-title: the top bar's 「···」 › 修改网页标题; docs/folders.md "The page's title") ----------
// Whether it edits here (the bar's `title`, which offers the item) is asked of the file at the version the page shows (the title
// query: POST web-edit { action: "target", target: "title", shown }, src/formats/web-html/target.mjs webTitleTarget), once the page
// is ready and again after each write of this page's own; a file past 2 MB or in .git (no `edit` in its config) none. `retitle`
// writes the breadcrumb's words edited: the words the file has (its `before`, never the folded ones the breadcrumb shows: the
// query's last answer while the page shows the version it was of, else asked again), the reader's change put where it is in them
// (titleAfter), a change over a character reference refused here at once (titleTouches), the write held to the version the page
// shows. The workbench takes the box away on Enter and shows the new words at once (hi-title's check), opening it again with the
// reader's words where this refuses; Gallery's own
// write is not shown again (the stream's report of it held while it is on its way, as ./web-inplace.mjs holds its own: the page
// goes on as it is, its title and breadcrumb the new words), any other version's report shows the page again.
const TITLE_ROUTE = "/__gallery/folder/web-edit";
const titleToken = typeof config.edit?.token === "string" ? config.edit.token : null;
let titleHeld = null; // the stream's reports while a title's write is on its way, or null
let titleBusy = false;
let titleAsked = 0;
// The title query's last answer and the version (its source) it was asked of: retitle writes by it while the page still shows that
// version (hi-title's check: Enter to the write one round trip, not two), else asks again.
let titleKnown = null;
const shownNow = () => live?.shownNow?.() ?? (typeof config.notes?.version === "string" ? config.notes.version : "");
const titlePost = (fields) => fetch(`${editBase ? projectBase(editBase) : ""}${TITLE_ROUTE}`, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json", "X-Gallery-Token": titleToken }, body: JSON.stringify({ slug, ...fields }) })
  .then((response) => response.json())
  .catch(() => ({ ok: false, reason: "offline" }));
const titleRequest = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
const sameVersion = (version) => Boolean(version) && typeof version === "object" && !Array.isArray(version) && typeof version.source === "string";
async function askTitle() {
  if (!titleToken) return;
  const asked = ++titleAsked;
  const shown = shownNow();
  const answer = await titlePost({ action: "target", target: "title", shown });
  if (asked !== titleAsked) return;
  const editable = Boolean(answer?.ok && answer.target?.editable === true && typeof answer.target.value === "string");
  titleKnown = editable && sameVersion(answer.version) ? { shown, answer } : null;
  if (editable === titleEditable) return;
  titleEditable = editable;
  session?.update();
}
async function retitle(value, from) {
  const refuse = (reason) => ({ ok: false, reason, message: titleReason(reason) });
  if (typeof value !== "string" || typeof from !== "string" || value.length > 4096 || from.length > 4096) return refuse("operation");
  // The box's words as the breadcrumb would show them (white space folded); none, or the same, is nothing to write.
  const words = foldTitle(value);
  if (!words || words === from) return { ok: true, written: false };
  if (!titleToken) return refuse(config.held === "vcs" ? "readonly" : "large");
  if (titleBusy) return refuse("busy");
  titleBusy = true;
  try {
    // Words being edited in place saved first (pressing Gallery's own top bar saves them: D12).
    if (live?.state().editing) {
      const done = await live.saveNow();
      if (!done.written) return { ok: false, reason: "editing", message: t("这段字还没存进文件，先存上或按 Esc 放弃") };
    }
    // The title as the file has it: the last answer while the page shows the version it was of, else asked now.
    const shown = shownNow();
    const asked = titleKnown?.shown === shown ? titleKnown.answer : await titlePost({ action: "target", target: "title", shown });
    const target = asked?.ok ? asked.target : null;
    if (!target || target.editable !== true || typeof target.value !== "string" || !sameVersion(asked.version)) return refuse(target?.reason ?? asked?.reason ?? "offline");
    // A title of no words showed the file's name (the server's webPage): the box's words its new title, whole.
    const after = titleAfter(target.value, foldTitle(target.value) ? from : "", words);
    if (after === null) return refuse("before");
    if (after === target.value) return { ok: true, written: false };
    // A change over a character the file writes as a reference (&nbsp;, &copy;): refused here, as the write would be (put.mjs).
    if (titleTouches(target.value, after, target.fixed)) return refuse("entity");
    titleHeld = [];
    const answer = await titlePost({ action: "write", version: asked.version, request: titleRequest(), edits: [{ op: "title", before: target.value, after }] });
    const reports = titleHeld;
    titleHeld = null;
    if (!(answer?.ok && answer.wrote === true && sameVersion(answer.version))) {
      titleKnown = null;
      const reason = answer?.ok ? answer.conflicts?.[0]?.reason ?? "changed" : answer?.refused?.[0]?.reason ?? answer?.reason ?? "operation";
      if (reports.length) window.__galleryEditReload();
      return refuse(reason);
    }
    // In the file: the breadcrumb's words (its file's name where the title has none now), told the workbench before the answer is.
    config.title = foldTitle(after) || config.edit?.name || config.title;
    frame.title = config.title;
    const sse = typeof answer.sse === "string" && answer.sse ? answer.sse : null;
    if (!sse || reports.some((version) => version !== sse)) {
      session?.update();
      window.__galleryEditReload();
      return { ok: true, written: true };
    }
    config.version = sse;
    live?.shownAt?.(answer.version.source);
    notes?.reshown(answer.version.source);
    session?.update();
    void askTitle();
    return { ok: true, written: true };
  } finally {
    titleBusy = false;
  }
}

// ---------- the stream ----------
// Shown again where the reader is: by the workbench (it loads the page out of sight and swaps it in once drawn), or by a reload of its own alone.
window.__galleryEditReload = () => {
  keepView(slug, viewNow());
  if (session) session.reload();
  else location.reload();
};
const project = projectOfPath(location.pathname);
const base = project ? projectBase(project) : "";
const events = new EventSource(`${base}/__gallery/events?slug=${encodeURIComponent(slug)}`);
events.onmessage = (event) => {
  const text = String(event.data);
  const space = text.indexOf(" ");
  const kind = space < 0 ? text : text.slice(0, space);
  const rest = space < 0 ? "" : text.slice(space + 1);
  if (kind === "report" && rest.split(" ")[0] !== config.version) {
    // Held while a write of its own is on its way (its answer says whose it was: the title's, retitle above), or while words are
    // edited in place (D16).
    if (titleHeld) {
      titleHeld.push(rest.split(" ")[0]);
      return;
    }
    if (live?.holds(rest.split(" ")[0])) return;
    events.close();
    window.__galleryEditReload();
  } else if (kind === "notes") {
    notes?.heardVersion(rest);
  } else if (kind === "icon") {
    try {
      config.icon = JSON.parse(rest);
    } catch {
      return;
    }
    session?.update();
  }
};
addEventListener("pagehide", () => events.close(), { once: true });
