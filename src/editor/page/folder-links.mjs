import { projectBase, projectOfPath, workspaceAddress } from "../../shared/workspace-address.mjs";
import { t, told } from "../../shared/i18n/index.mjs";
import { unresolvedSheet } from "../../shared/folder-link-sheet.mjs";
import { wikiParts } from "../../shared/wikilinks.mjs";
import { embedLinkAt, inEmbed } from "./folder-embeds.mjs";
import { folderFinder, linkIntent, startPeek } from "./links/peek.mjs";
import { failure, postAnswer } from "./post.mjs";

// The links of a local folder's document page (docs/folders.md "Links"), on its read-only page (./folder-page.mjs) and,
// from stage P2a-1, on the page the editor runs on (editor.mjs, a page whose edit map says profile "markdown"), until
// the editor's own links follow a folder's (links/, stage P2b). A web address opens in a tab of its own, mailto: as the
// browser does; a relative link, an anchor and a wikilink (a read-only atom naming its target in data-md-href) are
// asked of the folder's runtime (GET /__gallery/folder/resolve: the view names no other file) and followed: a heading of
// this page scrolled to, another document of the folder opened in the workbench at its heading, a picture of the folder
// in a tab of its own; anything else said in a notice (several documents of that name, none, out of the folder, a file
// Gallery does not open, a file of its folder when the document is opened by itself). A folder's Gallery page (2b) follows its
// relative links to other documents of the folder by the same resolution (folderLinkFollower, which links/ asks: editor.mjs).
// A wikilink of a vault's Markdown page to a note not there yet (drawn pale) makes that note where Obsidian would and opens it
// (0.5.2 双链: makeNote). Resting on any of these links brings a peek of what it leads to (./links/peek.mjs); a click with Ctrl or ⌘,
// or the middle button, opens it in a tab of the workbench's, one with Alt in the split's other side, in the desktop app and the
// browser alike (the workbench's keys said `tabs`).

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const openTab = (href) => window.open(href, "_blank", "noopener");

const SAID = {
  ambiguous: (answer) => t("有 {0} 篇同名的文档，不知道该打开哪一篇。", answer.paths?.length ?? 2),
  missing: () => t("没有找到这个链接指向的文档。"),
  reading: () => t("文件夹还在读取，稍后再试"),
  outside: () => t("这个链接指向文件夹外面，Gallery 打不开。"),
  unsafe: () => t("这个链接打不开。"),
  loose: () => t("这份文档是单独打开的，打不开它旁边的文件：先添加它所在的文件夹（gallery folder add）。"),
};

/**
 * The follower of one link of the folder's document `slug` (followFolderLinks' resolution, alone): `(query, anchor)` ({ href } or
 * { wiki }; a page block's { href, target }: its data-doc-target, 3e) asks the folder's runtime where it leads and goes there (a
 * heading of this page by `show(block)`, another document of the folder, or of another registered folder (`folder`: its
 * project id), by `open({ target, block, folder, doc })` (`doc`: its facts as the runtime answered them, its `format` too), a picture
 * in a tab of its own), or says why not by `say(text, kind)`. `(query, anchor, tab)`: `tab` the reader asked for a tab of its own (Ctrl,
 * ⌘, the middle button in a window of tabs, the desktop app's: TB3), handed to `open` as its second argument.
 * `(query, anchor, tab, from)`: `from` the document the link is of where it is not this page's (a note an embed shows on it:
 * ./folder-embeds.mjs), asked of the runtime from there; where it leads opened as from this page (a heading of this page shown).
 * Several documents a page block may name (copies of one: 3e's candidates) are offered by `choose(candidates, { block, anchor })`
 * (`anchor`: the link's element the follower was given), where there is one; else said.
 * A picture, a PDF, a sound or a video of the folder (the runtime's answer kind "other" with its `preview`: the media plan's P7) is
 * opened in the workbench's file view by `openFile({ file: its path in the folder, folder: its project id }, tab)`, where there is
 * one (a page in the workbench); else a picture in a tab of its own, as before.
 */
export function folderLinkFollower({ slug, show, open = null, openFile = null, say, choose = null, token = null }) {
  const folder = projectOfPath(location.pathname);

  // What the folder's runtime says of a link: its answer, or { ok: false, reason: "offline" }.
  async function resolved(query, from = null) {
    try {
      const response = await fetch(workspaceAddress(`/__gallery/folder/resolve?${new URLSearchParams({ from: from ?? slug, ...query })}`), { cache: "no-store" });
      return await response.json();
    } catch {
      return { ok: false, reason: "offline" };
    }
  }

  // Follow what the runtime answered of a link.
  async function follow(answer, anchor, tab) {
    if (answer?.reason === "ambiguous" && Array.isArray(answer.candidates) && answer.candidates.length && choose) {
      choose(answer.candidates, { block: answer.block ?? null, anchor });
      return;
    }
    if (!answer?.ok) {
      say((SAID[answer?.reason] ?? (() => t("这个链接没能打开。")))(answer ?? {}), "error");
      return;
    }
    if (answer.kind === "web") return void openTab(answer.href);
    if (answer.kind === "other") {
      if (answer.preview && openFile && folder) openFile({ file: answer.path, folder }, tab);
      else if (answer.picture) openTab(answer.picture);
      else say(t("Gallery 打不开这个文件：{0}", answer.path), "error");
      return;
    }
    if (answer.kind === "folder") return void say(t("这个链接指向一个文件夹：{0}", answer.path), "error");
    if (answer.kind !== "doc" || !answer.doc) return;
    if (answer.doc.id === slug) {
      // A heading of this page; "#" alone its top.
      if (answer.block ? await show(answer.block) : answer.anchor !== "missing" && (await show("top"))) return;
      say(t("这篇文档里没有这个标题。"), "error");
      return;
    }
    // Another document of the folder (or of another registered folder: `answer.folder`): the workbench opens it (at its
    // heading); a page on its own goes to it. A block or heading of it the link names that is not there (5a-L) is said as the
    // workbench says one of a link of an old workspace's (这个块已经不在了。; a Markdown document's heading as this page says
    // one of its own), the document opening at its top all the same.
    if (answer.anchor === "missing") say(answer.doc.format === "markdown" ? t("这篇文档里没有这个标题。") : t("这个块已经不在了。"));
    const into = typeof answer.folder === "string" ? answer.folder : folder;
    if (open) open({ target: answer.doc.id, block: answer.block ?? null, ...(into !== folder ? { folder: into } : {}), doc: answer.doc }, tab);
    else if (into) location.assign(`${projectBase(into)}/generated/${answer.doc.id}.html`);
  }

  // A document of this folder opened by its id (a note just made, or made meanwhile): the workbench's, else the page goes there.
  function openDoc(id, doc, tab) {
    if (open) open({ target: id, block: null, ...(doc ? { doc } : {}) }, tab);
    else if (folder) location.assign(`${projectBase(folder)}/generated/${id}.html`);
  }

  // The token a write carries (the page's map's, else the server's: GET /__gallery/workspace/info, which any page of this origin
  // may read; a read-only page has no map's), "" where none is had.
  let asked = null;
  async function tokenOf() {
    const given = typeof token === "function" ? token() : token;
    if (given) return given;
    asked ??= fetch("/__gallery/workspace/info", { cache: "no-store" }).then((response) => response.json()).then((info) => (typeof info?.token === "string" ? info.token : ""), () => "");
    const got = await asked;
    if (!got) asked = null;
    return got;
  }

  // A vault's wikilink to a note not there yet, clicked (its link drawn pale: paintFolderLinks): the note made as Obsidian makes it,
  // empty, where the folder's runtime says it goes (GET /__gallery/folder/link-place: app.json's newFileLocation, a path the link
  // writes from the vault's root; a note made meanwhile `exists`, opened, none made), then opened as the link opens a note (`tab`).
  // What the runtime refuses (a file of another ending, a name no file may have, a folder not there) is said, nothing made. False
  // where it is no vault's Markdown page, or the runtime makes none for it (an older server's, a Gallery document's): the link is
  // said missing as before.
  async function makeNote(wiki, from, tab) {
    if (document.documentElement.getAttribute("data-ge-obsidian") !== "markdown") return false;
    const name = wikiParts(wiki).target;
    if (!name) return false;
    let place = null;
    try {
      const response = await fetch(workspaceAddress(`/__gallery/folder/link-place?${new URLSearchParams({ from: from ?? slug, name })}`), { cache: "no-store" });
      place = response.status === 404 ? null : await response.json().catch(() => null);
    } catch {
      say(t("连不上本地服务"), "error");
      return true;
    }
    if (!place || (!place.ok && (place.reason === "vault" || place.reason === "missing"))) return false;
    if (place.ok && typeof place.exists === "string") {
      openDoc(place.exists, null, tab);
      return true;
    }
    if (!place.ok || typeof place.dir !== "string" || typeof place.name !== "string") {
      say(told(place) ?? t("没能新建这篇笔记。"), "error");
      return true;
    }
    const made = await postAnswer("/__gallery/folder/new", await tokenOf(), { dir: place.dir, name: place.name, format: "markdown" });
    if (!made.ok || typeof made.doc?.id !== "string") {
      say(failure(made, t("没能新建这篇笔记。")), "error");
      return true;
    }
    openDoc(made.doc.id, made.doc, tab);
    return true;
  }

  return (query, anchor = null, tab = false, from = null) => resolved(query, from).then(async (answer) => {
    if (answer?.reason === "missing" && typeof query.wiki === "string" && (await makeNote(query.wiki, from, tab))) return;
    return follow(answer, anchor, tab);
  });
}

// An editable page selects an inline atom as one character on mousedown. A
// wikilink needs a plain click to open (or one with Ctrl, ⌘ or Alt: a tab, the side), even when that selection isn't collapsed.
// Remember the down position so a drag to or across the link never opens it.
function wikiPress(event, atom) {
  if (!atom || event.button !== 0 || event.shiftKey) return null;
  event.preventDefault();
  return { atom, x: event.clientX, y: event.clientY };
}
const clickedWiki = (event, atom, press) =>
  press?.atom === atom && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 4;

/**
 * Follow the folder's links of this page (above). `slug`: the document's id; `show(block)`: this page's block of that id
 * brought to the top of the window ("top": the page's top), resolving to whether it is there; `open({ target, block })`:
 * another document of the folder opened (the workbench's; null: the page goes there itself); `say(text, kind)`: a notice;
 * `editing`: a page the editor runs on, where a click in its text is the editor's but on a folder's link (taken before
 * the editor's handler, in the window's capture), a click that ends a drag or selects, or one with Shift or Alt, left to it.
 * `tabs()`: the workbench's window opens documents in tabs of its own (the session's tabs: the desktop app's, TB3, and the browser's,
 * 0.5.2), where a link the runtime resolves clicked with Ctrl or ⌘, or by the middle button, asks it for one (`open`'s `tab` true),
 * and one clicked with Alt for the split's other side (`tab` "side"). `token`: what a write carries (a vault's note made at a
 * click: folderLinkFollower), a string or a function giving it; none, the server's.
 * Resting on a link the runtime resolves (a wikilink, an embed not opened, a page block, a relative address; one of a note an embed
 * shows opened from that note) brings a peek of it (./links/peek.mjs), whose 打开 follows it as a click does.
 */
export function followFolderLinks({ slug, show, open = null, openFile = null, say, editing = false, tabs = () => false, token = null }) {
  const go = folderLinkFollower({ slug, show, open, openFile, say, token });
  // What a click's keys ask for where the link opens (`go`'s `tab`): a tab of the workbench's, its other side, or here.
  const intentOf = (event) => {
    const intent = linkIntent(event, tabs());
    return intent === true ? tabs() : intent;
  };
  startPeek({ slug, find: folderFinder(), tabs, say, open: (found, intent) => void go(found.query, found.node, intent === true ? tabs() : intent, found.from) });
  // A link of the page's (the text's, an HTML block's preview's, a badge's) an element is in, or null.
  const linkAt = (target) => target?.closest("main a[href]") ?? null;
  let pressed = null;

  // A click on a link of the page (the text's, an HTML block's preview's, a badge's) or on a wikilink: a web address
  // in a tab of its own, never in the workbench's frame; mailto: as the browser does; another scheme nowhere; any other
  // asked of the runtime (above). With a key held, a web address is the browser's. On a page being edited, a web
  // address and mailto: are the editor's, as any link of a workspace's document is.
  // In a note an embed shows opened (./folder-embeds.mjs embedLinkAt): its links asked from that note, its button opening it (its
  // atom's link, from what holds the atom), anything else there going nowhere (its box's words are no link).
  addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const press = pressed;
    pressed = null;
    const target = event.target instanceof Element ? event.target : null;
    const embedded = embedLinkAt(target);
    if (embedded?.none) return;
    const from = embedded?.from ?? null;
    const atom = embedded ? null : target?.closest("main [data-md-href]");
    const wiki = embedded?.wiki !== undefined ? embedded.wiki : atom ? atom.getAttribute("data-md-href") ?? "" : null;
    const link = wiki !== null ? null : embedded ? embedded.link : linkAt(target);
    if (wiki === null && (!link || link.hasAttribute("download"))) return;
    const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    const href = wiki !== null ? null : (link.getAttribute("data-ge-href") ?? link.getAttribute("href") ?? "").trim();
    const scheme = href === null ? null : SCHEME.exec(href)?.[1].toLowerCase();
    const web = scheme === "http" || scheme === "https" || href?.startsWith("//");
    if (editing) {
      // (A link of a note an embed shows, its button: no text of the page's, none of the editor's. A web address of it opens in a
      // tab of its own as on the read-only page, never in the page's frame; a press there leaves the page's selection as it was, or
      // selects the embed's atom (no caret of the page's): followed all the same.)
      if (!embedded && (web || scheme === "mailto")) return;
      event.stopImmediatePropagation();
      if (!embedded || !(web || scheme === "mailto")) event.preventDefault();
      if (event.shiftKey || (event.altKey && intentOf(event) !== "side") || event.detail > 1) return;
      if (atom && event.detail) {
        if (!clickedWiki(event, atom, press)) return;
      } else if (!embedded && !getSelection()?.isCollapsed) return;
    }
    const tab = intentOf(event);
    if (wiki !== null) {
      event.preventDefault();
      void go({ wiki }, null, tab, from);
      return;
    }
    if (web) {
      if (modified) return;
      event.preventDefault();
      openTab(new URL(href, location.href).href);
      return;
    }
    if (scheme === "mailto") return;
    event.preventDefault();
    if (scheme) return void say(SAID.unsafe(), "error");
    void go({ href }, null, tab, from);
  }, editing);

  // The middle button in a window of tabs: a wikilink, or a link the runtime resolves (no web address, mailto: or other scheme), opens
  // in a tab of the workbench's, its press starting no scrolling by the pointer; taken before the editor's (the window's capture).
  // Elsewhere, and on any other link, the browser's and the editor's as before.
  const middle = (event) => {
    if (event.button !== 1 || !tabs()) return null;
    const target = event.target instanceof Element ? event.target : null;
    const embedded = embedLinkAt(target);
    if (embedded?.none) return null;
    if (embedded?.wiki !== undefined) return { query: { wiki: embedded.wiki }, from: embedded.from };
    const wiki = embedded ? null : target?.closest("main [data-md-href]");
    if (wiki) return { query: { wiki: wiki.getAttribute("data-md-href") ?? "" }, from: null };
    const link = embedded ? embedded.link : linkAt(target);
    if (!link || link.hasAttribute("download")) return null;
    const href = (link.getAttribute("data-ge-href") ?? link.getAttribute("href") ?? "").trim();
    return SCHEME.test(href) || href.startsWith("//") ? null : { query: { href }, from: embedded?.from ?? null };
  };
  addEventListener("mousedown", (event) => {
    if (middle(event)) event.preventDefault();
    if (!editing) return;
    const target = event.target instanceof Element ? event.target : null;
    const atom = target?.closest("main [data-md-href]");
    pressed = atom && !embedLinkAt(target) ? wikiPress(event, atom) : null;
  }, true);
  addEventListener("auxclick", (event) => {
    const asked = middle(event);
    if (!asked) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void go(asked.query, null, true, asked.from);
  }, true);
}

/**
 * The wikilinks of a folder's Gallery document (a read-only atom naming its target in data-md-href: Obsidian's [[笔记#标题|别名]]
 * or ![[笔记]], kept so in a document made of a vault's note): a click on one goes where the folder's runtime says, as on a
 * Markdown page (above), by `follow({ wiki }, atom)` (folderLinkFollower's). Taken before the editor's handlers (the window's
 * capture). A Gallery document's own inline element is one character to the editor, which a press would select whole, so a
 * plain press on the atom puts no caret in it, as a link chip's does (links/): the click follows when it ends that press where
 * it began. One with Shift or Alt (the selection reaching it, as over any text), a double one, and one that ends a drag go nowhere.
 * In a window of tabs (`tabs()`: the desktop app's, TB3, and the browser's, 0.5.2) one with Ctrl or ⌘, and the middle button, open it
 * in a tab of the workbench's (`follow`'s third argument true), one with Alt in the split's other side ("side"). Resting on one brings
 * a peek of what it leads to (./links/peek.mjs, asked from the page's document: the editor's links give its id).
 */
export function followWikiAtoms(follow, tabs = () => false) {
  const atomOf = (target) => (target instanceof Element ? target.closest("main [data-md-href]") : null);
  startPeek({ find: folderFinder({ atoms: true }), tabs, open: (found, intent) => void follow(found.query, found.node, intent === true ? tabs() : intent) });
  let pressed = null; // { atom, x, y }: the atom the last plain press came down on
  addEventListener("mousedown", (event) => {
    if (event.button === 1 && tabs() && atomOf(event.target)) event.preventDefault();
    pressed = wikiPress(event, atomOf(event.target));
  }, true);
  addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    const press = pressed;
    pressed = null;
    const atom = atomOf(event.target);
    if (!atom) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const intent = linkIntent(event, tabs());
    if (event.shiftKey || (event.altKey && intent !== "side") || event.detail > 1 || (event.detail && !clickedWiki(event, atom, press))) return;
    void follow({ wiki: atom.getAttribute("data-md-href") ?? "" }, atom, intent === true ? tabs() : intent);
  }, true);
  addEventListener("auxclick", (event) => {
    const atom = event.button === 1 && tabs() ? atomOf(event.target) : null;
    if (!atom) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void follow({ wiki: atom.getAttribute("data-md-href") ?? "" }, atom, true);
  }, true);
}

// A vault's internal Markdown link, as the kit draws it (src/render/kit/styles/obsidian.css, the same selector): an address with
// no scheme that is no anchor of the page, not one of an HTML block's preview, of a badge, of a picture.
const INTERNAL = 'main a[href]:not([href*=":"], [href^="//"], [href^="#"], [href=""]):not(.doc-md-html a, .doc-md-atom a, figure a)';
const ATOM = "main .doc-md-atom[data-md-href]";
// What one question names at most: its address kept short (a server reads 16 KB of a request's head), a link of a long address
// never asked (drawn as found).
const ASKED_URL = 6000;
const ASKED_MOST = 200;
const ASKED_LONGEST = 1500;
const listOf = (value) => (Array.isArray(value) ? value.filter((each) => typeof each === "string") : []);
const readJson = (text) => {
  try {
    return JSON.parse(text ?? "");
  } catch {
    return null;
  }
};

/**
 * Obsidian's look of a vault's links that lead to nothing, on its page (docs/folders.md "Links"; the kit's styles/obsidian.css
 * draws every internal link of a vault in Obsidian's accent, underlined). The folder's runtime serves a vault's page so from its
 * first paint (src/server/folder-runtime.mjs vaultLook): its <html> marked data-ge-obsidian ("markdown" a Markdown page's, whose
 * internal Markdown links the kit draws too; "gallery" a Gallery document's, its wikilinks alone), and the links its main shows
 * that lead to nothing in a sheet of the page's own (<style data-doc-dev data-ge-folder-links>, never saved, its data-ge-asked and
 * data-ge-missing what it asked and found), which sets --doc-ob-link-opacity and --doc-ob-link-line on those, which the kit's rule
 * reads: 70%, the line the accent at 30%. Neither the view nor the page's DOM changes (a block's HTML is its source's alone; an
 * attribute the editor would take for an edit). This keeps that sheet as the page changes: the links it comes to have (a link
 * pasted, a block put back, a wikilink typed: INTERNAL on a Markdown page and its atoms, data-md-href) asked of the runtime once the
 * changes rest a moment (GET /__gallery/folder/link-status, a few at a time), all again when the folder says a file of it came, went
 * or was renamed (its stream's "links": doc-links-changed); the sheet's text the server's way (shared/folder-link-sheet.mjs), so
 * that what the server drew is never drawn again. A page whose <html> is not marked (no vault's, or a page the server could not
 * mark) is left as it is; the runtime saying the folder is a vault no more takes the mark and the sheet off.
 */
export function paintFolderLinks({ slug }) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const kind = root.getAttribute("data-ge-obsidian");
  if (kind === null) return;
  const markdown = kind === "markdown";
  let sheet = document.querySelector("head style[data-ge-folder-links]");
  const missing = new Map(); // "w" + a wikilink's inside, or "h" + an address -> whether it leads to nothing (a question on its way: null)
  if (sheet) {
    const asked = readJson(sheet.getAttribute("data-ge-asked"));
    const said = readJson(sheet.getAttribute("data-ge-missing"));
    const gone = new Set([...listOf(said?.wiki).map((value) => `w${value}`), ...listOf(said?.href).map((value) => `h${value}`)]);
    for (const value of listOf(asked?.wiki)) missing.set(`w${value}`, gone.has(`w${value}`));
    for (const value of listOf(asked?.href)) missing.set(`h${value}`, gone.has(`h${value}`));
  } else {
    sheet = document.createElement("style");
    sheet.dataset.docDev = "";
    sheet.setAttribute("data-ge-folder-links", "");
    document.head.append(sheet);
  }
  let stopped = false;
  let painted = sheet.textContent;

  // The page's links now: its wikilinks' and embeds' insides, its internal Markdown links' addresses.
  const linksNow = () => {
    // (Not a note's an embed shows opened, ./folder-embeds.mjs: the runtime said which of its links lead to nothing, from that note.)
    const wiki = new Set([...document.querySelectorAll(ATOM)].filter((atom) => !inEmbed(atom)).map((atom) => atom.getAttribute("data-md-href") ?? ""));
    const href = new Set(markdown ? [...document.querySelectorAll(INTERNAL)].filter((link) => !inEmbed(link)).map((link) => link.getAttribute("href") ?? "") : []);
    return { wiki: [...wiki].filter((each) => each && each.length <= ASKED_LONGEST), href: [...href].filter((each) => each && each.length <= ASKED_LONGEST) };
  };
  // The questions of `wanted` ([key, kind, value]) a few at a time, each address under ASKED_URL: [{ query, keys }].
  const questions = (wanted) => {
    const out = [];
    let last = null;
    for (const [key, kind, value] of wanted) {
      const part = `&${kind}=${encodeURIComponent(value)}`;
      if (!last || last.query.length + part.length > ASKED_URL || last.keys.length >= ASKED_MOST) out.push(last = { query: `from=${encodeURIComponent(slug)}`, keys: [] });
      last.query += part;
      last.keys.push(key);
    }
    return out;
  };
  function paint() {
    const gone = { wiki: [], href: [] };
    for (const [key, lost] of missing) if (lost) (key[0] === "w" ? gone.wiki : gone.href).push(key.slice(1));
    const text = unresolvedSheet(gone);
    if (text !== painted) sheet.textContent = painted = text;
  }
  function stop() {
    stopped = true;
    observer.disconnect();
    sheet.remove();
    root.removeAttribute("data-ge-obsidian");
  }
  async function ask(all = false) {
    if (stopped) return;
    const now = linksNow();
    const wanted = [...now.wiki.map((value) => [`w${value}`, "wiki", value]), ...now.href.map((value) => [`h${value}`, "href", value])].filter(([key]) => all || !missing.has(key));
    if (!wanted.length) return paint();
    for (const [key] of wanted) if (!missing.has(key)) missing.set(key, null);
    for (const { query, keys } of questions(wanted)) {
      const answer = await fetch(workspaceAddress(`/__gallery/folder/link-status?${query}`), { cache: "no-store" }).then((response) => response.json(), () => null).catch(() => null);
      if (stopped) return;
      if (!answer?.ok) {
        for (const key of keys) if (missing.get(key) === null) missing.delete(key); // the server away: what was drawn stays, these asked again with the next change
        continue;
      }
      if (answer.obsidian !== true) return void stop();
      const gone = new Set([...(answer.missing?.wiki ?? []).map((value) => `w${value}`), ...(answer.missing?.href ?? []).map((value) => `h${value}`)]);
      for (const key of keys) missing.set(key, gone.has(key));
    }
    paint();
  }

  // The links the page comes to have: asked once the changes rest a moment (typing changes words, never these).
  let timer = 0;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void ask(), 400);
  });
  const watch = () => {
    const main = document.querySelector("main");
    if (main) observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "data-md-href"] });
    void ask();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch, { once: true });
  else watch();
  addEventListener("doc-links-changed", () => void ask(true));
}
