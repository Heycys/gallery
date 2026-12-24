import fs from "node:fs/promises";
import path from "node:path";
import { headOf } from "../../../src/formats/gallery-html/index.mjs";
import { locateFiles } from "../folder-locate.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A Gallery document that is one .html of a local folder (2a of the unified folders; docs/folders.md
// "Gallery HTML"), in the real browser:
// folderGalleryHtml: a hand-written natural document listed as one by its first 8 KB before it is opened, then opened (detected
// as it is opened, nothing written; the editor's page,
// its file id on main), words typed (with the keyboard and an input method) written into their paragraph alone (the Agent's
// other blocks byte for byte), its Native ID given at that first edit and main's data-doc-id the head's, undo writing the
// words out again; a write outside to another paragraph taken in where the reader is; its history listing the versions.
// folderGalleryHtmlNew: a new Gallery document of the folder (新建 with format gallery-html), its title typed, the file a Gallery
// document with its own Native ID, its icon changed from the workbench written into its header.
// folderGalleryHtmlLook: 字体与布局 the reader's own (never the file), 保存为文档版式 writing it into the head (its author's).
// folderGalleryHtmlFiles: its files named by paths from it (../figures/x.png: the relative rule) shown, edited, copied (below).

const HAND = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>实验分析</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">实验分析</h1></header>
  <p>第一段，Agent 写的，原来的字。</p>
  <section>
    <h2>结果</h2>
    <p>效果有 <mark>明显</mark> 提升，公式 \\(r = 0.8\\) 说明相关。</p>
    <ul>
      <li><input type="checkbox" checked> 收集数据</li>
      <li><input type="checkbox"> 复核结论</li>
    </ul>
  </section>
  <p>第三段，留给外面改。</p>
</main>
</body>
</html>
`;

async function openFolder(t, { openHome, workbenchPost }, files = { "analysis.html": HAND }) {
  const root = path.join(t.root, "project");
  await fs.mkdir(root, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const list = async () => t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents, folder.id);
  return { root, folder, list };
}
// The lines of `b` that `a` has not (as git counts added lines: a multiset).
const added = (a, b) => {
  const left = new Map();
  for (const line of a.split("\n")) left.set(line, (left.get(line) ?? 0) + 1);
  return b.split("\n").filter((line) => {
    const count = left.get(line) ?? 0;
    if (count) left.set(line, count - 1);
    return !count;
  });
};
const docPage = (t, folder, doc) => `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;

export async function folderGalleryHtmlRepair(t, context) {
  const manual = HAND.replace("第三段", "__REPORT_TITLE__");
  // This extra error only appears in the static script check. The function never runs in the preview.
  const script = HAND.replace("</body>", "<script>function testReport() { missingReportFunction(); }</script>\n</body>");
  // A note on a named block needs no edit of its own to the document.
  const named = HAND.replace("<p>第一段", '<p data-block-id="note0001">第一段');
  const { root, folder, list } = await openFolder(t, context, {
    "fix.html": HAND, "manual.html": manual, "script.html": script, "ime.html": HAND, "draft.html": named, "refused.html": named,
  });
  const docs = await list();
  async function open(name) {
    await t.page.goto(docPage(t, folder, docs.find(doc => doc.path === name).id), { waitUntil: "load" });
    await t.ready();
    await t.page.click("details[data-failures] summary");
    await t.page.waitForSelector("[data-check-actions] button", { visible: true });
  }
  await open("manual.html");
  await t.page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copiedIssues = text; } } });
  });
  await t.page.click("[data-check-actions] button");
  await t.page.waitForSelector("[data-copy-checks]", { visible: true });
  t.check(!await t.page.evaluate(() => window.copiedIssues), "nothing copied automatically");
  t.check((await fs.readFile(path.join(root, "manual.html"), "utf8")) === manual, "unsafe to repair, no file change");
  await t.page.click("[data-copy-checks]");
  const copied = await t.page.evaluate(() => window.copiedIssues);
  t.check(copied.includes("manual.html") && copied.includes("viewport") && copied.includes("placeholder") && !copied.includes("第三段，留给"), "click copies the file and diagnostics only");
  await t.page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("permission denied"); }; });
  await t.page.click("[data-copy-checks]");
  await t.page.waitForSelector("[data-check-actions] textarea:focus", { visible: true });
  t.check(await t.page.$eval("[data-check-actions] textarea", field => {
    const style = getComputedStyle(field);
    return field.readOnly && field.value === window.copiedIssues && field.selectionStart === 0 && field.selectionEnd === field.value.length &&
      style.borderWidth === "0px" && style.borderRadius === "8px" && style.resize === "none" && field.clientHeight >= 68;
  }), "clipboard unavailable: a borderless, selected, read-only copy of the same diagnostics");
  await open("script.html");
  await t.page.click("[data-check-actions] button");
  await t.page.waitForSelector("[data-copy-checks]", { visible: true });
  t.check((await fs.readFile(path.join(root, "script.html"), "utf8")) === script, "a script error prevents even a partial metadata repair");
  await open("fix.html");
  await t.page.click("[data-check-actions] button");
  const fixed = HAND.replace('<meta charset="utf-8">', '$&\n<meta name="viewport" content="width=device-width, initial-scale=1">');
  t.check(await context.waitFor(t, async () => await fs.readFile(path.join(root, "fix.html"), "utf8") === fixed, 10000), "repairs only the missing viewport");
  await t.page.waitForSelector("details[data-failures='0'][hidden]");
  t.check(true, "the repaired document reopens without the warning");
  await t.ready();
  await t.page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.copiedIssues = text; } } });
    const figure = document.createElement("figure");
    figure.innerHTML = '<h3>季度变化</h3><div data-doc-layout="data-missing: sales table is absent"></div>';
    document.body.append(figure);
  });
  await t.page.waitForSelector("details[data-failures] summary", { visible: true });
  await t.page.click("details[data-failures] summary");
  await t.page.click("[data-check-actions] button");
  await t.page.click("[data-copy-checks]");
  const live = await t.page.evaluate(() => window.copiedIssues);
  t.check(live.includes("fix.html") && live.includes("季度变化") && live.includes("sales table is absent"), "live-only problems include the file, figure and technical detail");
  await t.page.evaluate(() => document.querySelector("figure [data-doc-layout]").removeAttribute("data-doc-layout"));
  await t.page.waitForSelector("details[data-failures='0'][hidden]");
  t.check(!await t.page.$("[data-copy-checks]"), "the action resets as the chart recovers");

  // Delay the response to a real write. A composition and an annotation both hold input outside
  // the ordinary commit queue, and neither should be interrupted by the successful repair.
  const holdRepair = async (name) => {
    await open(name);
    await t.page.evaluate(() => {
      const fetch = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        const result = await fetch(url, options);
        if (String(url).endsWith("/workspace/check-repair")) await new Promise(resolve => { window.releaseRepair = resolve; });
        return result;
      };
    });
    await t.page.click("[data-check-actions] button");
    await t.page.waitForFunction(() => Boolean(window.releaseRepair), { timeout: 5000 });
  };
  const release = async () => {
    await t.page.evaluate(() => window.releaseRepair());
    await t.page.waitForFunction(() => document.querySelector("[data-check-actions] [role=status]")?.textContent === "已修复", { timeout: 5000 });
    await t.sleep(600);
  };
  const file = name => fs.readFile(path.join(root, name), "utf8");
  await holdRepair("ime.html");
  await t.caret("第三段", { after: "留给" });
  const client = await t.page.createCDPSession();
  try {
    await client.send("Input.imeSetComposition", { text: "zhong", selectionStart: 5, selectionEnd: 5 });
    await release();
    t.check(await t.page.evaluate(() => document.activeElement?.textContent.includes("留给zhong")), "repair preserves the active composition");
    await client.send("Input.insertText", { text: "中文" });
  } finally {
    await client.detach();
  }
  t.check(await context.waitFor(t, async () => {
    const text = await file("ime.html");
    return text.includes("留给中文外面改") && !text.includes("zhong") && text.includes('name="viewport"');
  }, 8000), "the composed words and repaired metadata both reach disk");
  await t.page.waitForSelector("details[data-failures='0'][hidden]", { timeout: 8000 });

  const note = async () => {
    await t.caret("第一段", { where: "all" });
    await t.combo(["Control", "Alt"], "KeyM");
    await t.page.waitForSelector(".ge-note-card textarea:focus", { timeout: 3000 });
  };
  const saved = async (name, text) => {
    const id = docs.find(doc => doc.path === name).id;
    const records = await fs.readFile(path.join(t.root, "data", "documents", id, "annotations.json"), "utf8").catch(() => '{"items":[]}');
    const { items } = JSON.parse(records);
    return items.length === 1 && items[0].text === text;
  };
  const rejectNotes = () => t.page.evaluate(() => {
    window.rejectNotes = true;
    window.repairAttempts = 0;
    window.notePuts = 0;
    const fetch = window.fetch.bind(window);
    window.fetch = (url, init) => {
      if (String(url).endsWith("/workspace/check-repair")) window.repairAttempts++;
      if (String(url).endsWith("/edit/annotations") && init?.method === "POST" && JSON.parse(init.body).put) {
        window.notePuts++;
        if (window.rejectNotes) return Promise.resolve(Response.json({ ok: false, reason: "write" }, { status: 500 }));
      }
      return fetch(url, init);
    };
  });
  await holdRepair("draft.html");
  await rejectNotes();
  await note();
  await t.type("尚未写完");
  await t.page.waitForSelector(".ge-toast[data-tone=error][data-show]", { timeout: 5000 });
  await release();
  t.check(await t.page.evaluate(() => document.activeElement?.value === "尚未写完"), "repair leaves the draft annotation focused");
  t.check(await t.page.evaluate(() => document.querySelector(".ge-toast[data-tone=error][data-show]")?.textContent.includes("批注没能保存")) &&
    (await file("draft.html")).includes('name="viewport"'), "the successful repair does not hide the separate annotation error");
  await t.page.evaluate(() => { window.rejectNotes = false; });
  await t.type("的批注");
  await t.press("Escape");
  t.check(await context.waitFor(t, () => saved("draft.html", "尚未写完的批注"), 5000), "the annotation can still be finished and saved");
  await t.page.waitForSelector("details[data-failures='0'][hidden]", { timeout: 8000 });

  // An existing note has left the new-note set. A rejected edit must still prevent a destructive refresh.
  await open("refused.html");
  await note();
  await t.type("初稿");
  await t.press("Escape");
  t.check(await context.waitFor(t, () => saved("refused.html", "初稿"), 5000), "the original annotation is on disk");
  await rejectNotes();
  await note();
  await t.type("还需修改");
  await t.press("Escape");
  await t.page.click("[data-check-actions] button");
  await t.page.waitForFunction(() => document.querySelector("[data-check-actions] [role=status]")?.textContent.includes("未保存"), { timeout: 5000 });
  t.check(await t.page.evaluate(() => window.repairAttempts === 0 && window.notePuts === 1) && (await file("refused.html")) === named,
    "a failed note save blocks the repair without silently replaying the edit");
  await t.page.evaluate(() => { window.rejectNotes = false; });
  await note();
  t.check(await t.page.evaluate(() => document.activeElement?.value === "初稿还需修改"), "the rejected edit is still in its card");
  await t.type("。");
  await t.press("Escape");
  await t.page.click("[data-check-actions] button");
  await t.page.waitForSelector("details[data-failures='0'][hidden]");
  t.check(await saved("refused.html", "初稿还需修改。") && (await file("refused.html")).includes('name="viewport"'), "a new edit saves the note and lets the repair proceed");
}

export async function folderGalleryHtml(t, context) {
  const { root, folder, list } = await openFolder(t, context);
  const file = () => fs.readFile(path.join(root, "analysis.html"), "utf8");
  const doc = (await list()).find((each) => each.path === "analysis.html");
  // Not opened yet: shown as a Gallery document by its first 8 KB (6.3: a hint; an Agent's new document seen as one in the list).
  t.check(doc?.format === "gallery-html", "listed as a Gallery document by its first 8 KB, not opened yet", JSON.stringify(doc));
  await t.page.goto(docPage(t, folder, doc.id), { waitUntil: "load" });
  await t.ready();
  t.check((await t.state()) === "saved", "the editor's page", await t.state());
  t.check((await file()) === HAND, "opening wrote nothing");
  t.check(await t.page.evaluate((id) => document.querySelector("main")?.getAttribute("data-doc-file") === id, doc.id), "its file id on main (the page's alone)");
  t.check((await list()).find((each) => each.id === doc.id)?.format === "gallery-html", "known as a Gallery document once opened");

  // Words typed: in that paragraph alone, its Native ID given, main's id the head's.
  await t.caret("第一段", { after: "原来的字" });
  await t.type("很好");
  await t.settle();
  const typed = await file();
  const id = headOf(typed).nativeId;
  t.check(/^[0-9a-f-]{36}$/.test(id ?? "") && typed.includes(`data-doc-id="${id}"`), "its Native ID given at its first edit, main's id the head's", typed.slice(0, 400));
  t.check(/<p data-block-id="[a-z0-9]{8}">第一段，Agent 写的，原来的字很好。<\/p>/.test(typed), "the words in their paragraph", typed);
  t.check(typed.includes("<p>效果有 <mark>明显</mark> 提升，公式 \\(r = 0.8\\) 说明相关。</p>") && typed.includes('<li><input type="checkbox" checked> 收集数据</li>') && typed.includes("  <p>第三段，留给外面改。</p>"), "the Agent's other blocks as written");
  const changed = added(HAND, typed);
  t.check(changed.length <= 3, `a few lines changed (${changed.length})`, changed.join("\n"));

  // An input method (as the user's Chinese one): composed, then committed, in the same paragraph.
  await t.caret("第三段", { after: "留给" });
  const client = await t.page.createCDPSession();
  await client.send("Input.imeSetComposition", { text: "w", selectionStart: 1, selectionEnd: 1 });
  await client.send("Input.insertText", { text: "外界" });
  await client.detach();
  await t.settle();
  t.check((await file()).includes(">第三段，留给外界外面改。</p>"), "composed words in as typed", await file());
  t.check(headOf(await file()).nativeId === id, "its Native ID the same");

  // Undo: the composed words out again.
  await t.combo("Control", "z");
  await t.settle();
  for (let at = Date.now(); Date.now() - at < 6000 && !(await file()).includes(">第三段，留给外面改。</p>");) await new Promise((resolve) => setTimeout(resolve, 200));
  t.check((await file()).includes(">第三段，留给外面改。</p>"), "undo: the composed words out of the file", `${await t.page.evaluate(() => document.querySelector("main").textContent.replace(/\s+/g, " "))}\n${await file()}`);

  // A write outside to another paragraph: taken in where the reader is, the reader's words kept.
  await t.caret("第一段", { after: "很好" });
  await fs.writeFile(path.join(root, "analysis.html"), (await file()).replace("效果有 <mark>明显</mark> 提升", "效果有 <mark>明显</mark> 提升（Agent 补充）"));
  await t.page.waitForFunction(() => document.querySelector("main")?.textContent.includes("Agent 补充"), { timeout: 15000 }).catch(() => {});
  t.check(await t.page.evaluate(() => document.querySelector("main").textContent.includes("Agent 补充")), "the write outside taken in");
  await t.type("！");
  await t.settle();
  const both = await file();
  t.check(both.includes("原来的字很好！") && both.includes("（Agent 补充）") && both.includes("<mark>明显</mark>"), "both in the file, the Agent's markup as written", both);

  // Its history: the versions kept by its file id.
  const versions = await t.page.evaluate(async ({ folder, doc }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/edit/history`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, action: "versions" }) });
    return (await response.json()).versions?.length ?? 0;
  }, { folder: folder.id, doc: doc.id });
  t.check(versions >= 3, `its history (${versions} versions)`);
}

export async function folderGalleryHtmlNew(t, context) {
  const { root, folder } = await openFolder(t, context, { "keep.md": "# 别的\n" });
  const made = await t.page.evaluate(async (id) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${id}/__gallery/folder/new`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token, Origin: location.origin }, body: JSON.stringify({ dir: "", format: "gallery-html" }) });
    return { status: response.status, body: await response.json() };
  }, folder.id);
  t.check(made.status === 200 && made.body.doc?.format === "gallery-html" && /\.html$/.test(made.body.doc.path), "a new Gallery document", JSON.stringify(made));
  const target = path.join(root, made.body.doc.path);
  const id = headOf(await fs.readFile(target, "utf8")).nativeId;
  t.check(/^[0-9a-f-]{36}$/.test(id ?? ""), "its own Native ID");
  await t.page.goto(docPage(t, folder, made.body.doc.id), { waitUntil: "load" });
  await t.ready();
  await t.page.click("main p");
  await t.type("新文档的第一句。");
  await t.settle();
  const text = await fs.readFile(target, "utf8");
  t.check(text.includes("新文档的第一句。") && headOf(text).nativeId === id, "its words written, its Native ID the same", text);
  // Its icon from the workbench: written into its header.
  const iconed = await t.page.evaluate(async ({ folder, doc }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/workspace/icon`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token, Origin: location.origin }, body: JSON.stringify({ slug: doc, icon: "🧪" }) });
    return response.status;
  }, { folder: folder.id, doc: made.body.doc.id });
  t.check(iconed === 200 && (await fs.readFile(target, "utf8")).includes('<div class="doc-icon">🧪</div>'), "its icon in its header", await fs.readFile(target, "utf8"));
}

export async function folderGalleryHtmlLook(t, context) {
  const { root, folder, list } = await openFolder(t, context);
  const file = () => fs.readFile(path.join(root, "analysis.html"), "utf8");
  const doc = (await list()).find((each) => each.path === "analysis.html");
  await t.page.goto(docPage(t, folder, doc.id), { waitUntil: "load" });
  await t.ready();
  const post = (route, body) => t.page.evaluate(async ({ folder, route, body }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token, Origin: location.origin }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }, { folder: folder.id, route, body });
  const looked = await post("/__gallery/workspace/look", { slug: doc.id, field: "font", value: "serif" });
  t.check(looked.status === 200 && looked.body.report.look.font === "serif", "the reader's look", JSON.stringify(looked));
  t.check((await file()) === HAND, "never in the file");
  const saved = await post("/__gallery/workspace/look-save", { slug: doc.id });
  t.check(saved.status === 200 && JSON.stringify(headOf(await file()).look) === JSON.stringify({ font: "serif" }), "保存为文档版式: its author's look in its head", await file());
  t.check(added(HAND, await file()).length === 1, "one line of the head", added(HAND, await file()).join("\n"));
  await t.page.goto(docPage(t, folder, doc.id), { waitUntil: "load" });
  await t.ready();
  t.check(await t.page.evaluate(() => document.documentElement.getAttribute("data-doc-font") === "serif"), "shown as its author's", await t.page.evaluate(() => document.documentElement.outerHTML.slice(0, 300)));
}

// Both cards change reader preferences only, leaving the file's own look intact.
const SHOTS = process.env.GALLERY_2A_SHOTS ?? "";
export async function folderGalleryHtmlLookMenu(t, context) {
  const { openHome, waitFor, workbenchPost } = context;
  const shot = async (name) => { if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
  const root = path.join(t.root, "looks-2a");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  await fs.writeFile(path.join(root, "analysis.html"), HAND);
  await fs.writeFile(path.join(root, "note.md"), "# 笔记\n\n一段 Markdown。\n");
  const folder = { root, id: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const row = (relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
  const idOf = (relative) => t.page.evaluate(async (id, relative) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents?.find((each) => each.path === relative)?.id ?? null, folder.id, relative);
  const frameOf = async (doc) => {
    let found = null;
    await waitFor(t, async () => {
      for (const frame of t.page.frames()) {
        if (!frame.url().includes(`/generated/${doc}.html`) || frame.isDetached()) continue;
        if (await frame.evaluate(() => Boolean(document.querySelector("html[data-ge-editing][data-ge-save]"))).catch(() => false)) found = frame;
      }
      return Boolean(found);
    }, 15000);
    return found;
  };
  const openLook = async () => {
    await t.page.click('.topbar .icon-btn[aria-label="操作"]');
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.page.hover('.menu-item[data-key="look"]').catch(() => {});
    await t.page.evaluate(() => [...document.querySelectorAll(".menu .menu-item")].find((node) => node.textContent.includes("字体与布局"))?.click());
    await t.page.waitForSelector(".look-menu", { timeout: 5000 });
  };
  // A Markdown note: no 保存为文档版式.
  await t.page.waitForSelector(row("note.md"), { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row("note.md"));
  t.check(Boolean(await frameOf(await idOf("note.md"))), "the note opened");
  await openLook();
  t.check(!(await t.page.$(".look-menu [data-look-save]")), "a Markdown note's card: no 保存为文档版式");
  await shot("01-before-look-menu-light");
  await t.press("Escape");
  await t.press("Escape");
  // Gallery HTML and Markdown share the same reader-only menu.
  const doc = await idOf("analysis.html");
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row("analysis.html"));
  const frame = await frameOf(doc);
  t.check(Boolean(frame), "the Gallery document opened in the workbench");
  await shot("02-gallery-doc-light");
  await openLook();
  t.check(!(await t.page.$(".look-menu [data-look-save]")), "no save-to-document action on Gallery HTML");
  await t.page.evaluate(() => [...document.querySelectorAll(".look-menu button")].find((button) => button.textContent.includes("衬线体"))?.click());
  t.check(await waitFor(t, () => frame.evaluate(() => document.documentElement.getAttribute("data-doc-font") === "serif"), 5000), "the reader's look at once");
  t.check((await fs.readFile(path.join(root, "analysis.html"), "utf8")) === HAND, "the reader's look never in the file");
  await shot("03-after-look-menu-light");
  t.check(await waitFor(t, async () => JSON.parse(await fs.readFile(path.join(t.root, "data", "documents", doc, "meta.json"), "utf8").catch(() => "{}")).look?.font === "serif", 6000), "kept in Gallery metadata");
  t.check((await fs.readFile(path.join(root, "analysis.html"), "utf8")) === HAND, "after saving the preference, the document is unchanged");
  await t.press("Escape");
  await t.press("Escape").catch(() => {});
  if (SHOTS) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await openLook();
    await shot("04-after-look-menu-dark");
    await t.press("Escape");
    await t.press("Escape").catch(() => {});
    await shot("05-gallery-doc-dark");
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  }
}

// folderGalleryHtmlFiles: a folder's Gallery document naming files by paths from it (2a, 6.4: the relative rule, src/editor/refs.mjs):
// its picture, a cell's picture and a link to a file of ../figures/ shown where the media routes serve them (the picture loaded,
// the cell not read-only); its picture's caption edited, the picture's reference written as it was; the picture block copied and
// pasted in the same document, the copy naming the same file; the link's address the file route's.
export async function folderGalleryHtmlFiles(t, context) {
  const { openBlockMenu, pngOf } = context;
  const PICS = HAND.replace("  <p>第三段，留给外面改。</p>\n", [
    "  <p>第三段，留给外面改。</p>",
    '  <figure class="doc-image"><img src="../figures/x.png" alt="上一层"><figcaption>上一层的图</figcaption></figure>',
    '  <table><tr><th>组</th><th>图</th></tr><tr><td>甲</td><td>小图 <img src="../figures/x.png" alt="小"></td></tr></table>',
    '  <p>见<a href="../figures/x.png">原图</a>。</p>',
    "",
  ].join("\n"));
  const root = path.join(t.root, "project");
  await fs.mkdir(path.join(root, "figures"), { recursive: true });
  await fs.writeFile(path.join(root, "figures", "x.png"), pngOf(40, 30));
  const { folder } = await openFolder(t, context, { "pages/pics.html": PICS });
  const target = path.join(root, "pages", "pics.html");
  const file = () => fs.readFile(target, "utf8");
  // Its file id asked for by its path: right after the folder is added the level's answer may still have it by its name alone
  // (docs/folders.md "A level from its names").
  const doc = { id: (await locateFiles(new URL(t.home()).port, folder.id, ["pages/pics.html"]))["pages/pics.html"] };
  t.check(Boolean(doc.id), "the document located");
  await t.page.goto(docPage(t, folder, doc.id), { waitUntil: "load" });
  await t.ready();
  await t.page.waitForFunction(() => [...document.querySelectorAll("main img")].every((img) => img.complete), { timeout: 10000 }).catch(() => {});
  const shown = await t.page.evaluate(() => [...document.querySelectorAll("main img")].map((img) => ({ file: img.getAttribute("data-ge-src"), loaded: img.naturalWidth === 40, route: /\/__gallery\/edit\/asset\/[a-z2-7]+\?src=\.\.%2Ffigures%2Fx\.png/.test(img.getAttribute("src")) })));
  t.check(shown.length === 2 && shown.every((img) => img.file === "../figures/x.png" && img.loaded && img.route), "its pictures of ../figures/ shown by the media route, loaded", JSON.stringify(shown));
  t.check(await t.page.evaluate(() => !document.querySelector("main td[data-ge-lock], main table [data-ge-lock]")), "the cell with a picture of the folder not read-only");
  // A link to a file of the folder: in the text as the file writes it (the editor's links/ follow it by the file route, as a
  // workspace's document's link to assets/), handed out there for saving.
  const link = await t.page.evaluate(() => [...document.querySelectorAll("main p a")].find((node) => node.textContent === "原图")?.getAttribute("href") ?? null);
  const handed = await t.page.evaluate(async ({ folder, doc }) => { const response = await fetch(`/~${folder}/__gallery/edit/file/${doc}?src=..%2Ffigures%2Fx.png`); return [response.status, response.headers.get("content-disposition")]; }, { folder: folder.id, doc: doc.id });
  t.check(link === "../figures/x.png" && handed[0] === 200 && handed[1] === "attachment", "a link to a file of the folder: its file handed out by the file route", JSON.stringify({ link, handed }));
  t.check((await file()) === PICS, "opening wrote nothing");

  // Its caption edited: the picture's reference as written.
  await t.caret("上一层的图", { after: "上一层的图" });
  await t.type("（改）");
  await t.settle();
  const edited = await file();
  t.check(/<figure class="doc-image"[^>]*><img src="\.\.\/figures\/x\.png" alt="上一层"><figcaption>上一层的图（改）<\/figcaption><\/figure>/.test(edited), "the caption written, the picture's reference as written", edited);
  t.check(edited.includes('<td>小图 <img src="../figures/x.png" alt="小"></td>') && edited.includes('<p>见<a href="../figures/x.png">原图</a>。</p>'), "the cell's picture and the link as written");

  // Copied and pasted in the same document: the copy names the same file.
  await openBlockMenu(t, "main figure.doc-image", { dy: 14 });
  await t.press("Escape");
  await t.combo("Control", "c");
  await t.sleep(200);
  await t.caret("第三段", { after: "外面改。" });
  await t.combo("Control", "v");
  await t.sleep(400);
  await t.settle();
  const pasted = await file();
  t.check((pasted.match(/<img src="\.\.\/figures\/x\.png" alt="上一层">/g) ?? []).length === 2, "the copy names the same file of ../figures/", pasted);
  t.check(await t.page.evaluate(() => !document.querySelector('[data-ge-flag="conflict"], .ge-conflicts')), "no conflict");
}

// folderGalleryHtmlTooLarge: a folder's Gallery document past the edit limit (2 MB: an inlined picture, the recheck's mid 4) opened
// read-only, a line first in it saying so with 复制给 Agent 的话; GALLERY_2A_SHOTS takes its picture, light and dark.
export async function folderGalleryHtmlTooLarge(t, context) {
  const big = HAND.replace("  <p>第三段，留给外面改。</p>\n", `  <p>第三段，留给外面改。</p>\n  <figure class="doc-image"><img src="data:image/png;base64,${"A".repeat(2_100_000)}" alt="大图"><figcaption></figcaption></figure>\n`);
  const { folder, list } = await openFolder(t, context, { "big.html": big });
  const doc = (await list()).find((each) => each.path === "big.html");
  await t.page.goto(docPage(t, folder, doc.id), { waitUntil: "load" });
  await t.page.waitForSelector("[data-folder-banner] button", { timeout: 10000 }).catch(() => {});
  const shown = await t.page.evaluate(() => ({ banner: document.querySelector("[data-folder-banner]")?.textContent ?? null, editor: Boolean(document.querySelector("[data-ge-block]")), words: document.querySelector("main")?.textContent.includes("第一段，Agent 写的") }));
  t.check(shown.banner?.includes("太大了，Gallery 先只读打开") && shown.banner.includes("复制给 Agent 的话") && !shown.editor && shown.words, "read-only, a line first in it saying so", JSON.stringify(shown));
  if (SHOTS) {
    for (const scheme of ["light", "dark"]) {
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
      await t.sleep(300);
      await t.page.screenshot({ path: path.join(SHOTS, `06-too-large-${scheme}.png`) });
    }
    await t.page.emulateMediaFeatures([]);
  }
  // In the workbench: listed large, its topbar's 只读 the one an old Gallery document has (.tb-readonly).
  t.check(doc.large === true, "listed as too large to edit", JSON.stringify(doc));
  await context.openHome(t);
  await t.page.waitForSelector('.row.folder-doc[data-path="big.html"]', { timeout: 10000 });
  await t.page.evaluate(() => document.querySelector('.row.folder-doc[data-path="big.html"]').click());
  t.check(await context.waitFor(t, () => t.page.evaluate(() => document.querySelector(".topbar .tb-readonly")?.textContent.includes("只读") ?? false), 10000), "the topbar's 只读, as an old Gallery document's");
}
