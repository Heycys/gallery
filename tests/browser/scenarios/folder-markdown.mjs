import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's Markdown shown in full (docs/folders.md, stage P1b): its page (folderMarkdown: the front matter's
// bar, an HTML block's safe preview, badges and pictures through the media route, an Obsidian embed, a wikilink, a
// footnote, a soft line break shown as one, the icon of meta.json in the header and on its row, nothing of the file's
// scripts alive; Obsidian's callouts quotes of their types, ob-callout-shell: one of no sign no fold button, `-` folded and
// `+` open as the page opens, each folded and opened by its button, the file's bytes as they were), its links followed (folderLinks: a Markdown link to a heading of another document, a wikilink, one
// to a heading of its own page, one of several documents of a name, one out of the folder, a web address in a tab of
// its own), and 搜索文档 finding its documents (folderSearch: by their words, a hit opening the document marked).

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
// A one-pixel PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** An Obsidian vault beside the studio's workspace: a home note of every kind of thing, two notes it links to, two of one name. */
export async function makeVault(t, name = "vault") {
  const root = path.join(t.root, name);
  const long = Array.from({ length: 60 }, (_, index) => `Filler paragraph ${index + 1}.`).join("\n\n");
  await write(path.join(root, ".obsidian", "app.json"), JSON.stringify({ strictLineBreaks: false, attachmentFolderPath: "files" }));
  await write(path.join(root, "Home.md"), [
    "---", "title: 首页", "tags: [alpha, beta]", "status: draft", "owner: me", "due: 2026-12-31", "---",
    "Line one", "line two", "",
    '<p align="center"><img src="files/logo.png" width="40" onerror="window.__pwned = 1"><br><b>Centred</b></p>', "",
    "<script>window.__pwned = 2</script>", "",
    "Badges [![b](files/logo.png)](https://example.com/badge) and a footnote[^n].", "",
    "Links: [deep second](sub/Deep.md#第二部分), [[Other]], [[Same]], [own](#本页标题), [up](../outside.md), [web](https://example.com/away), [[Nowhere]], [none](none.md), [other](<Other.md>), [[logo.png]], [[nofile.pdf]], [bare](Other), [named](Deep.md).", "",
    "![[logo.png]]", "",
    "- [x] done", "- plain", "",
    long, "",
    "## 本页标题", "", "The word 独角兽 lives here.", "", long, "",
    "[^n]: The note.",
  ].join("\n"));
  await write(path.join(root, "Other.md"), "# Other\n\nOther's words.\n");
  await write(path.join(root, "sub", "Deep.md"), `# Deep\n\n## 第一部分\n\n${long}\n\n## 第二部分\n\nThe second part's words.\n\n${long}\n`);
  await write(path.join(root, "x", "Same.md"), "x");
  await write(path.join(root, "y", "Same.md"), "y");
  await fs.mkdir(path.join(root, "files"), { recursive: true });
  await fs.writeFile(path.join(root, "files", "logo.png"), PNG);
  return { root, id: null };
}

// ob-callout-shell (the user's 2026-12-17: "到底是折叠块还是引用块？…应该要统一成就是引用块，只是引用块多了一个类型选项"): a note of three
// callouts, one of no fold sign, one of `-`, one of `+`.
const CALLOUTS = "# 标注\n\n> [!tip] 不折的\n> 没有按钮。\n\n> [!faq]- 收着的\n> 收起时看不见。\n\n> [!info]+ 开着的\n> 看得见。\n";
// Each callout of the page by its type: its tag, its fold button (what it says), folded or not, its blocks shown.
const foldsIn = (frame) => frame.evaluate(() => Object.fromEntries([...document.querySelectorAll("main [data-md-callout]")].map((quote) => {
  const button = quote.querySelector(":scope > .doc-md-callout-title > .doc-md-callout-fold");
  const body = [...quote.children].filter((child) => !child.classList.contains("doc-md-callout-title"));
  return [quote.getAttribute("data-md-callout"), { tag: quote.localName, button: Boolean(button), expanded: button?.getAttribute("aria-expanded") ?? null, folded: quote.hasAttribute("data-md-folded"), shown: body.some((child) => child.getClientRects().length > 0) }];
})));

const docRow = (folder, rel) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${rel}"]`;
// The frame showing the folder's document `doc`, drawn, or null.
async function shownFrame(t, waitFor, folder, doc, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/~${folder.id}/generated/${doc}.html`) || frame.isDetached()) continue;
      const element = await frame.frameElement().catch(() => null);
      const shown = element && (await element.evaluate((node) => !node.hasAttribute("data-pending")).catch(() => false));
      if (shown && (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-drawn")).catch(() => false))) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const idOf = (t, folder, rel) => t.page.evaluate(async ({ id, rel }) => {
  const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
  const level = await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json();
  return level.documents.find((doc) => doc.path === rel)?.id ?? null;
}, { id: folder.id, rel });

async function openVault(t, { openHome, waitFor, workbenchPost }, beforeOpen = async () => {}) {
  const vault = await makeVault(t);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, vault)).status === 200, "the vault registered");
  await beforeOpen(vault);
  await openHome(t);
  await t.page.waitForSelector(docRow(vault, "Home.md"), { timeout: 10000 });
  const home = await idOf(t, vault, "Home.md");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(vault, "Home.md"));
  const frame = await shownFrame(t, waitFor, vault, home);
  t.check(Boolean(frame), "Home.md opened");
  return { vault, home, frame };
}

export async function folderMarkdown(t, context) {
  const { waitFor } = context;
  // Its page asks for its 批注 and is answered 200 (C3 shape-linear, 2026-12-15: answered 404 while the server kept none, each was a
  // failed request in the console, whose store held memory as Markdown pages opened).
  const notesAsked = [];
  const onResponse = (response) => { if (response.url().includes("/__gallery/edit/annotations")) notesAsked.push(`${response.request().method()} ${response.status()} ${response.url()}`); };
  t.page.on("response", onResponse);
  const failed = [];
  const onConsole = (message) => { if (message.type() === "error" && /Failed to load resource/.test(message.text())) failed.push(`${message.text()} ${message.location()?.url ?? ""}`); };
  t.page.on("console", onConsole);
  const { vault, home, frame } = await openVault(t, context, async (folder) => {
    const other = await idOf(t, folder, "Other.md");
    // Each document's own, by its file id (documents/<file id>/meta.json: stage 1b).
    await write(path.join(t.root, "data", "documents", other, "meta.json"), JSON.stringify({ version: 1, icon: "📘" }));
    await write(path.join(t.root, "data", "documents", await idOf(t, folder, "Home.md"), "meta.json"), JSON.stringify({ version: 1, icon: "/icons/airplane_blue.svg" }));
    await write(path.join(folder.root, "Callouts.md"), CALLOUTS);
  });
  if (!frame) return;
  const page = await frame.evaluate(async () => {
    const pictures = [...document.querySelectorAll("main img")];
    await Promise.all(pictures.map((img) => (img.complete ? null : new Promise((resolve) => { img.onload = img.onerror = resolve; }))));
    const bar = document.querySelector(".doc-md-front");
    const raw = document.querySelector(".doc-md-raw > pre");
    return {
      title: document.querySelector(".doc-title")?.textContent,
      icon: Boolean(document.querySelector(".doc-header > .doc-icon[data-icon]")),
      bar: bar && { open: bar.querySelector("details").open, line: bar.querySelector("summary").textContent, editable: bar.getAttribute("contenteditable"), below: bar.getBoundingClientRect().top - document.querySelector(".doc-title").getBoundingClientRect().bottom },
      centred: (() => { const p = document.querySelector(".doc-md-html p"); return p && getComputedStyle(p).textAlign; })(),
      pictures: pictures.map((img) => ({ shown: img.naturalWidth > 0, src: img.getAttribute("src"), kept: img.getAttribute("data-ge-src") })),
      handlers: document.querySelectorAll("main [onerror], main [onclick], main script").length,
      pwned: window.__pwned ?? null,
      raw: raw && { font: getComputedStyle(raw).fontFamily, text: raw.textContent },
      footnote: document.querySelector('.doc-md-atom[data-md-kind="footnote"]')?.textContent,
      task: (() => { const item = document.querySelector("main li[data-md-task]"); return item && { checked: item.hasAttribute("data-checked"), box: getComputedStyle(item, "::before").width, atom: Boolean(document.querySelector('.doc-md-atom[data-md-kind="task"]')) }; })(),
      breaks: /Line one\s*\n?line two/.test(document.querySelector("main p")?.innerText ?? "") && Boolean(document.querySelector("main p br")),
      wiki: document.querySelector(".doc-md-atom[data-md-href]") && getComputedStyle(document.querySelector(".doc-md-atom[data-md-href]")).cursor,
    };
  });
  t.check(page.title === "首页" && page.icon, "the front matter's title, the icon of meta.json in the header", JSON.stringify(page));
  t.check(page.bar && !page.bar.open && page.bar.editable === "false" && page.bar.line.includes("tags") && page.bar.line.includes("alpha") && page.bar.line.includes("beta") && !page.bar.line.includes("title") && page.bar.below < 20, "the front matter's bar right under the title, folded, its properties on its line (not its title)", JSON.stringify(page.bar));
  await frame.evaluate(() => document.querySelector(".doc-md-front summary").click());
  t.check(await frame.evaluate(() => document.querySelector(".doc-md-front details").open && document.querySelectorAll(".doc-md-table > .doc-md-row").length === 4), "opened: the property table, a row each but the title (stage P2d: folder-properties.mjs)");
  t.check(page.centred === "center" && page.handlers === 0 && page.pwned === null, "an HTML block's safe preview: laid out, nothing of its scripts alive", JSON.stringify(page));
  t.check(page.pictures.length >= 3 && page.pictures.every((picture) => picture.shown) && page.pictures.every((picture) => picture.src.includes(`/~${vault.id}/__gallery/folder/file/${home}?src=`) && picture.kept), "every picture shown through the folder's media route, the address as written kept (the preview's, a badge's, the embed's)", JSON.stringify(page.pictures));
  t.check(/mono|consol|menlo/i.test(page.raw?.font ?? "") && page.raw.text.includes("<script>"), "a block of nothing shown: its source in the code's font", JSON.stringify(page.raw));
  t.check(page.footnote === "n" && page.task?.checked && page.task.box === "16px" && !page.task.atom && page.breaks && page.wiki === "pointer", "a footnote's label, a task among plain items its item's box (the user's 2026-12-06: no atom), a soft line break as one, a wikilink a link", JSON.stringify(page));
  const rowIcon = await t.page.evaluate((selector) => Boolean(document.querySelector(`${selector} .row-icon img.page-icon, ${selector} .row-icon .page-icon`)), docRow(vault, "Other.md"));
  t.check(rowIcon, "a row of a document with an icon shows it");
  t.check(!(await fs.readdir(vault.root)).some((name) => /^doc-|^\.gallery/.test(name)), "nothing of Gallery's in the folder");
  const ofVault = () => notesAsked.filter((line) => line.includes(`/~${vault.id}/`)); // (the studio's own Gallery documents ask for theirs)
  t.check(await waitFor(t, () => ofVault().length > 0, 5000) && ofVault().every((line) => line.startsWith("GET 200 ")), "a Markdown page asks for its 批注, answered 200", JSON.stringify(ofVault()));
  t.check(!failed.some((line) => line.includes("/edit/annotations")), "no failed request of them in the console", JSON.stringify(failed));
  // Obsidian's callouts (ob-callout-shell): quotes of their types, none a disclosure; folding writes nothing.
  await t.page.waitForSelector(docRow(vault, "Callouts.md"), { timeout: 10000 });
  const notes = await idOf(t, vault, "Callouts.md");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(vault, "Callouts.md"));
  const shown = await shownFrame(t, waitFor, vault, notes);
  t.check(Boolean(shown), "Callouts.md opened");
  if (shown) {
    const file = () => fs.readFile(path.join(vault.root, "Callouts.md"), "utf8");
    let folds = await foldsIn(shown);
    t.check(await shown.evaluate(() => document.querySelectorAll("main details").length === 0 && document.querySelectorAll("main blockquote[data-md-callout]").length === 3), "three callouts, each a quote of its type, no disclosure", JSON.stringify(folds));
    t.check(folds.tip?.tag === "blockquote" && !folds.tip.button && !folds.tip.folded && folds.tip.shown, "no fold sign: no fold button, open", JSON.stringify(folds.tip));
    t.check(folds.faq?.button && folds.faq.folded && !folds.faq.shown && folds.faq.expanded === "false", "`-`: folded as the page opens, its button there", JSON.stringify(folds.faq));
    t.check(folds.info?.button && !folds.info.folded && folds.info.shown && folds.info.expanded === "true", "`+`: open as the page opens, its button there", JSON.stringify(folds.info));
    for (const type of ["faq", "info"]) await shown.evaluate((type) => document.querySelector(`main blockquote[data-md-callout="${type}"] .doc-md-callout-fold`).click(), type);
    await t.sleep(300);
    folds = await foldsIn(shown);
    t.check(!folds.faq.folded && folds.faq.shown && folds.faq.expanded === "true" && folds.info.folded && !folds.info.shown && folds.info.expanded === "false", "its button opens the `-` one and folds the `+` one", JSON.stringify(folds));
    await t.sleep(1500);
    t.check((await file()) === CALLOUTS, "folding and opening write nothing: the file's bytes as they were", await file());
  }
  t.page.off("response", onResponse);
  t.page.off("console", onConsole);
}

export async function folderLinks(t, context) {
  const { waitFor } = context;
  const { vault, home, frame } = await openVault(t, context);
  if (!frame) return;
  const deep = await idOf(t, vault, "sub/Deep.md");
  const other = await idOf(t, vault, "Other.md");
  const click = (current, selector) => current.evaluate((selector) => {
    const element = typeof selector === "string" ? document.querySelector(selector) : null;
    element?.click();
    return Boolean(element);
  }, selector);
  const linkTo = (text) => `main a[href="${text}"]`;
  const toast = () => t.page.evaluate(() => [...document.querySelectorAll(".toast")].map((node) => node.textContent).join(" | "));

  // A vault's internal links in Obsidian's look (S2: the kit's obsidian.css): a wikilink and a Markdown link to a file of the
  // vault in its accent, underlined, its lighter accent under the pointer; those that lead to nothing (a note not there, one out
  // of the folder, a file not there) at 70%, their line the accent at 30%, by a sheet of the page's own, no attribute of the page's;
  // a wikilink to a picture of the vault, a Markdown link of no .md or of its name alone found as Obsidian finds them; a web address
  // and an anchor of the page Gallery's blue, no line. A note of that name come: drawn as found.
  // Served so (vaultLook, S2's check: the page drew Gallery's blue and 100% first, then Obsidian's a moment later): the page read
  // with no script at all, from its first paint, its <html> marked and the sheet in its head.
  const bare = await t.page.browserContext().newPage();
  try {
    await bare.setJavaScriptEnabled(false);
    await bare.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await bare.goto(frame.url(), { waitUntil: "load" });
    const first = await bare.evaluate(() => {
      const of = (selector) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const style = getComputedStyle(element);
        return { color: style.color, line: style.textDecorationLine, opacity: style.opacity };
      };
      return {
        marked: document.documentElement.getAttribute("data-ge-obsidian"), sheet: Boolean(document.querySelector("head style[data-ge-folder-links]")),
        nowhere: of('main .doc-md-atom[data-md-href="Nowhere"]'), other: of('main .doc-md-atom[data-md-href="Other"]'), none: of('main a[href="none.md"]'), angle: of('main a[href="Other.md"]'),
        picture: of('main .doc-md-atom[data-md-href="logo.png"]'), nofile: of('main .doc-md-atom[data-md-href="nofile.pdf"]'), bare: of('main a[href="Other"]'), named: of('main a[href="Deep.md"]'), web: of('main a[href="https://example.com/away"]'),
      };
    });
    const purple = (each, opacity) => each?.color === "rgb(138, 92, 245)" && each.line === "underline" && each.opacity === opacity;
    t.check(first.marked === "markdown" && first.sheet && purple(first.nowhere, "0.7") && purple(first.none, "0.7") && purple(first.nofile, "0.7") && purple(first.other, "1") && purple(first.angle, "1") && purple(first.picture, "1") && purple(first.bare, "1") && purple(first.named, "1") && first.web?.color === "rgb(56, 125, 201)", "served in Obsidian's look, with no script: from the first paint, those that lead to nothing at 70%", JSON.stringify(first));
  } finally {
    await bare.close().catch(() => {});
  }
  const looks = () => frame.evaluate(() => {
    const dark = document.documentElement.getAttribute("data-doc-effective-theme") === "dark";
    const of = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      return { color: style.color, line: style.textDecorationLine, lineColor: style.textDecorationColor, opacity: style.opacity, attributes: element.getAttributeNames().sort().join() };
    };
    return {
      dark, marked: document.documentElement.getAttribute("data-ge-obsidian") === "markdown",
      other: of('main .doc-md-atom[data-md-href="Other"]'), nowhere: of('main .doc-md-atom[data-md-href="Nowhere"]'), same: of('main .doc-md-atom[data-md-href="Same"]'),
      deep: of('main a[href="sub/Deep.md#第二部分"]'), angle: of('main a[href="Other.md"]'), none: of('main a[href="none.md"]'), up: of('main a[href="../outside.md"]'),
      web: of('main a[href="https://example.com/away"]'), own: of('main a[href="#本页标题"]'),
      picture: of('main .doc-md-atom[data-md-href="logo.png"]'), nofile: of('main .doc-md-atom[data-md-href="nofile.pdf"]'), bare: of('main a[href="Other"]'), named: of('main a[href="Deep.md"]'),
    };
  });
  const accent = (dark) => (dark ? "rgb(166, 138, 249)" : "rgb(138, 92, 245)");
  const faint = (dark) => (dark ? "oklch(0.603458 0.21722 292.49 / 0.3)" : "oklch(0.653792 0.189218 293.559 / 0.3)");
  const found = (each, dark) => each && each.color === accent(dark) && each.line === "underline" && each.lineColor === accent(dark) && each.opacity === "1";
  const gone = (each, dark) => each && each.color === accent(dark) && each.line === "underline" && each.lineColor === faint(dark) && each.opacity === "0.7";
  let drawn = null;
  t.check(await waitFor(t, async () => { drawn = await looks(); return gone(drawn.nowhere, drawn.dark) && gone(drawn.none, drawn.dark) && gone(drawn.up, drawn.dark) && gone(drawn.nofile, drawn.dark); }, 8000), "a wikilink and Markdown links that lead to nothing: 70%, their line the accent at 30%", JSON.stringify(drawn));
  t.check(drawn.marked && found(drawn.other, drawn.dark) && found(drawn.same, drawn.dark) && found(drawn.deep, drawn.dark) && found(drawn.angle, drawn.dark), "a wikilink, one of several of a name and Markdown links to the vault's notes in Obsidian's accent, underlined", JSON.stringify(drawn));
  t.check(found(drawn.picture, drawn.dark) && found(drawn.bare, drawn.dark) && found(drawn.named, drawn.dark), "a wikilink to a picture of the vault, a Markdown link of no .md and one of its name alone: found, as Obsidian finds them", JSON.stringify(drawn));
  const blue = drawn.dark ? "rgb(94, 135, 201)" : "rgb(56, 125, 201)";
  t.check(drawn.web?.color === blue && drawn.web.line === "none" && drawn.own?.color === blue && drawn.own.line === "none", "a web address and an anchor of the page Gallery's blue, no line", JSON.stringify(drawn));
  t.check(drawn.nowhere.attributes === drawn.other.attributes && drawn.none.attributes === drawn.deep.attributes, "no attribute of the page's marks one that leads to nothing", JSON.stringify(drawn));
  const hovered = await frame.$('main .doc-md-atom[data-md-href="Other"]');
  await hovered?.hover();
  const under = await waitFor(t, async () => (await looks()).other?.color === (drawn.dark ? "rgb(197, 182, 252)" : "rgb(166, 138, 249)"), 3000);
  t.check(under && (await looks()).other.line === "underline", "under the pointer its lighter accent, the line kept", JSON.stringify((await looks()).other));
  // Ending a drag on the same word must not follow the wikilink.
  const box = await hovered.boundingBox();
  await hovered.dispose();
  const requests = [];
  const remember = (request) => { if (request.url().includes("/folder/resolve?")) requests.push(request.url()); };
  t.page.on("request", remember);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await t.page.mouse.move(x - 5, y);
  await t.page.mouse.down();
  await t.page.mouse.move(x + 5, y, { steps: 4 });
  await t.page.mouse.up();
  await t.page.mouse.move(2, 2);
  await fs.writeFile(path.join(vault.root, "Nowhere.md"), "# Nowhere\n");
  t.check(await waitFor(t, async () => found((await looks()).nowhere, drawn.dark), 15000), "a note of that name come: drawn as found (the folder's news, the page asking again)", JSON.stringify(await looks()));

  t.page.off("request", remember);
  t.check(!requests.some((url) => new URL(url).searchParams.get("wiki") === "Other"), "dragging over the word opens nothing");

  // A heading of its own page: scrolled to.
  await frame.evaluate(() => window.scrollTo(0, 0));
  t.check(await click(frame, linkTo("#本页标题")), "a link to a heading of its own page");
  // In view (stage P2a-1: the editor's page brings a block it goes to to the middle of the window, as a workspace's does).
  const own = await waitFor(t, () => frame.evaluate(() => {
    const heading = [...document.querySelectorAll("main h2")].find((node) => node.textContent === "本页标题");
    const top = heading?.getBoundingClientRect().top ?? -1;
    return scrollY > 300 && top >= -2 && top < innerHeight - 40;
  }), 6000);
  t.check(own, "its own heading scrolled into view");

  // Out of the folder, and several of one name: said, the page stays.
  await click(frame, linkTo("../outside.md"));
  t.check(await waitFor(t, async () => (await toast()).includes("文件夹外面"), 5000), "a link out of the folder: said", await toast());
  await click(frame, '.doc-md-atom[data-md-href="Same"]');
  t.check(await waitFor(t, async () => (await toast()).includes("同名"), 5000), "a wikilink of several documents of that name: said, nothing opened", await toast());
  t.check(t.page.frames().some((each) => each === frame && !each.isDetached()) && frame.url().includes(home), "and the page as it was");

  // A web address: a tab of its own, never the frame.
  await frame.evaluate(() => { window.__opened = []; window.open = (url) => { window.__opened.push(url); return null; }; });
  await click(frame, linkTo("https://example.com/away"));
  t.check(await frame.evaluate(() => window.__opened.join()) === "https://example.com/away", "a web address opened in a tab of its own");

  // A Markdown link to a heading of another document: it opens, at that heading (its sidebar row shown).
  await click(frame, linkTo("sub/Deep.md#第二部分"));
  const deepFrame = await shownFrame(t, waitFor, vault, deep);
  t.check(Boolean(deepFrame), "a link to another document opens it in the workbench");
  if (deepFrame) {
    const at = await waitFor(t, () => deepFrame.evaluate(() => {
      const heading = [...document.querySelectorAll("main h2")].find((node) => node.textContent === "第二部分");
      const top = heading?.getBoundingClientRect().top ?? -1;
      return scrollY > 300 && top >= -2 && top < innerHeight - 40;
    }), 8000);
    t.check(at, "at the heading its GitHub anchor names", JSON.stringify(await deepFrame.evaluate(() => ({ y: scrollY }))));
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected") ?? false, docRow(vault, "sub/Deep.md")), 6000), "its folder opened in the sidebar, its row selected");
  }

  // Navigate as soon as the page is visible and loaded. Its editor may still be restoring the view.
  const fromHome = async (selector) => {
    await t.page.goBack();
    const back = await shownFrame(t, waitFor, vault, home);
    t.check(Boolean(back), `back to Home for ${selector}`);
    if (!back) return false;
    await back.waitForFunction(() => document.readyState === "complete");
    await back.click(selector);
    return true;
  };
  if (await fromHome('.doc-md-atom[data-md-href="Other"]')) {
    t.check(Boolean(await shownFrame(t, waitFor, vault, other)), "a wikilink opens the one document of its name");
  }
  if (await fromHome(linkTo("Other"))) {
    t.check(Boolean(await shownFrame(t, waitFor, vault, other)), "a Markdown link of no .md opens the note of that name");
  }
  if (await fromHome('.doc-md-atom[data-md-href="logo.png"]')) {
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector('.report-pane .file-view[data-file="files/logo.png"][data-kind="image"]'))), 10000), "a wikilink to a picture of the vault opens its file view", await t.page.evaluate(() => decodeURIComponent(location.hash)));
  }
}

export async function folderSearch(t, context) {
  const { waitFor, openHome, workbenchPost } = context;
  const vault = await makeVault(t);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, vault)).status === 200, "the vault registered");
  await openHome(t);
  const home = await idOf(t, vault, "Home.md");
  await t.page.evaluate(() => document.querySelector(".sb-search").click());
  await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
  await t.page.type(".search-bar input", "独角兽");
  const rows = async () => t.page.evaluate(() => [...document.querySelectorAll(".search-item")].map((item) => ({
    title: item.querySelector(".t")?.textContent ?? null, snippet: item.querySelector(".search-snippet")?.textContent ?? null, sub: item.querySelector(".search-sub")?.textContent ?? null,
  })));
  t.check(await waitFor(t, async () => (await rows()).some((row) => row.title === "Home" && row.snippet?.includes("独角兽")), 15000), "a document of the folder found by its words (its index read in the background), its sidebar level never read", JSON.stringify(await rows()));
  await t.page.evaluate(() => [...document.querySelectorAll(".search-item")].find((item) => item.querySelector(".t")?.textContent === "Home").click());
  const frame = await shownFrame(t, waitFor, vault, home);
  t.check(Boolean(frame), "the hit opens it");
  if (!frame) return;
  const marked = () => frame.evaluate(() => {
    const range = CSS.highlights.get("ge-found")?.values().next().value;
    if (!range) return null;
    const rect = range.getBoundingClientRect();
    return { text: range.toString(), inView: rect.top > 0 && rect.bottom < innerHeight, scrolled: scrollY > 0 };
  });
  t.check(await waitFor(t, async () => (await marked())?.text === "独角兽", 8000), "at the hit, its words marked", JSON.stringify(await marked()));
  const shown = await marked();
  t.check(shown?.inView && shown.scrolled, "scrolled into view", JSON.stringify(shown));
  t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected") ?? false, docRow(vault, "Home.md")), 6000), "its row shown and selected in the sidebar");
}

// folderMarkdownKept (2026-12-12, docs/folders.md "A large file", docs/render.md "Live preview"): a Markdown document's page made
// once is served again for the same text (x-gallery-page: kept), byte for byte the page made but for its nonce; a picture of
// its folder written again (the watcher's news), its look changed (its meta.json: no file of the folder) and its file renamed
// each have it made again, and the page made then shows the change.
export async function folderMarkdownKept(t, context) {
  const { openHome, waitFor, workbenchPost } = context;
  const root = path.join(t.root, "kept");
  await write(path.join(root, "notes.md"), "Words of a note with no title.\n\n![p](files/pic.png)\n\n- one\n- two\n");
  await write(path.join(root, "files", "pic.png"), PNG);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  let doc = null;
  await waitFor(t, async () => Boolean((doc = await idOf(t, folder, "notes.md"))), 10000);
  t.check(Boolean(doc), "its note listed");
  if (!doc) return;
  const page = () => t.page.evaluate(async ({ id, doc }) => {
    const response = await fetch(`/~${id}/generated/${doc}.html`);
    return { status: response.status, kept: response.headers.get("x-gallery-page"), text: await response.text() };
  }, { id: folder.id, doc });
  // The page but for its nonce (fresh at every answer: docs/render.md "The trusted page").
  const bare = (text) => {
    const nonce = /\snonce="([^"]+)"/.exec(text)?.[1];
    return nonce ? text.replaceAll(nonce, "NONCE") : text;
  };
  // Asked until an answer is one kept: the one before it (`before`: a check's own, made) made the page kept (no news came
  // between), byte for byte but for its nonce.
  const keptAfter = async (label, before = null) => {
    let made = before;
    let kept = null;
    await waitFor(t, async () => {
      const answer = await page();
      if (answer.status !== 200) return false;
      if (answer.kept === "kept") kept = answer;
      else made = answer;
      return Boolean(kept);
    }, 10000);
    t.check(Boolean(made && kept), `${label}: made, then kept`, JSON.stringify({ made: made ? made.kept ?? "made" : null, kept: kept?.kept ?? null }));
    if (made && kept) t.check(bare(kept.text) === bare(made.text), `${label}: the page kept byte for byte the page made, but its nonce`);
    return { made, kept };
  };
  const first = await keptAfter("opened twice");
  if (!first.kept) return;
  t.check(first.kept.text.includes("doc-edit-map") && first.kept.text.includes('data-ge-untitled="notes"'), "the editing page, the file's name its empty title's");
  // A picture of its folder written again in place: the watcher's news drops what was kept.
  await fs.writeFile(path.join(root, "files", "pic.png"), Buffer.concat([PNG, Buffer.from("again")]));
  let again = null;
  t.check(await waitFor(t, async () => (again = await page()).kept === null, 10000), "a picture written again: made again");
  await keptAfter("after the picture", again);
  // Its look (字体与布局: its meta.json in Gallery's data folder, nothing of the folder written): another key.
  const post = (route, body) => t.page.evaluate(async ({ folder, route, body }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token, Origin: location.origin }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
  }, { folder: folder.id, route, body });
  const looked = await post("/__gallery/workspace/look", { slug: doc, field: "font", value: "serif" });
  t.check(looked.status === 200, "its look changed", JSON.stringify(looked));
  const serif = await page();
  t.check(serif.kept === null && /<html[^>]*data-doc-font="serif"/.test(serif.text), "its look changed: made again, in that look", JSON.stringify({ kept: serif.kept, html: /<html[^>]*>/.exec(serif.text)?.[0] }));
  await keptAfter("after the look", serif);
  // Its file renamed (改名): its name, its empty title's.
  const renamed = await post("/__gallery/folder/rename", { slug: doc, name: "renamed.md" });
  t.check(renamed.status === 200 && renamed.body?.renamed, "renamed", JSON.stringify(renamed));
  const after = await page();
  t.check(after.status === 200 && after.kept === null && after.text.includes('data-ge-untitled="renamed"'), "renamed: made again, its new name its empty title's", JSON.stringify({ status: after.status, kept: after.kept }));
  const last = await keptAfter("after the rename", after);
  t.check(last.kept?.text.includes('data-ge-untitled="renamed"'), "kept under its new name");
  t.check((await fs.readdir(root)).sort().join(",") === "files,renamed.md", "nothing of Gallery's in the folder", (await fs.readdir(root)).join(","));
}
