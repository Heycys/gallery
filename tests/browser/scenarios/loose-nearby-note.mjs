import fs from "node:fs/promises";
import { pageId } from "../../../src/shared/page-links.mjs";
import path from "node:path";
import { moreState, pageUnderBar, toastGone, toldTimes, toastsSeen, watchToasts } from "./doc-notices.mjs";

// FA4 of the file associations (docs/folders.md "Files opened by themselves", docs/workbench.md "The line over a file opened by
// itself"), in the real browser. looseNearbyNote: three files of a Downloads folder opened by themselves (gallery open, no
// folder added), each naming files beside it: a Markdown note (./pic.png, images/a.png, a link to ../other.md), a Gallery document
// (a picture beside it), a plain page (a sheet beside it). Each page asks, the fence refuses as before (the pictures not there,
// the sheet not applied), and the workbench says so (since 0.5.2, docs/workbench.md "A document's notices": no line over the
// page) once at the bottom, 添加所在的文件夹 on the toast, and at the foot of the top bar's ···, 添加所在的文件夹 there too;
// one that names its assets/ alone says nothing (its ··· has 添加所在的文件夹 all the same, a file opened by itself). Seen again:
// not said again. 添加所在的文件夹 from the ···: the folder in the sidebar, the note opened there (the same file id), its
// pictures shown, nothing said any more.
// GALLERY_LOOSE_NOTE_SHOTS=<folder> takes the pictures (light and dark).

const SHOTS = process.env.GALLERY_LOOSE_NOTE_SHOTS ?? "";
const shot = async (t, name) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(500);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
};
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };

const GALLERY = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>旁边的图</title>
</head>
<body>
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">旁边的图</h1></header>
  <p>一张旁边的图：</p>
  <figure class="doc-image"><img src="pic.png" alt="图"></figure>
</main>
</body>
</html>
`;

// A picture of 160 by 100 drawn by the page (a PNG).
const pngOf = async (t, color) => Buffer.from(await t.page.evaluate((color) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 160, height: 100 });
  const context = canvas.getContext("2d");
  context.fillStyle = color;
  context.fillRect(0, 0, 160, 100);
  return canvas.toDataURL("image/png").split(",")[1];
}, color), "base64");
// The address gallery open --json gives for `file`.
const opened = (t, file) => {
  const said = t.gallery("open", file, "--no-browser", "--json");
  return JSON.parse(said.trim().split("\n").at(-1));
};
// The file id of what gallery open --json answered (its agent address names its page).
const docOf = (answer) => answer.fileId ?? /generated\/([a-z2-7]{26})\.html/.exec(answer.agentAddress)[1];
// The frame of document `doc` (its file id) once `ready` is in it, or null; `within`: only one whose address has it (a project's).
const frameOf = async (t, waitFor, doc, ready, timeout = 15000, within = "") => {
  let found = null;
  await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      if (!frame.url().includes(`/generated/${doc}.html`) || (within && !frame.url().includes(within)) || frame.isDetached()) continue;
      if (await frame.evaluate((selector) => Boolean(document.querySelector(selector)), ready).catch(() => false)) found = frame;
    }
    return Boolean(found);
  }, timeout);
  return found;
};
// The pictures of a page's main that show the file they name (the page's own stand-in for one that did not load is a data: SVG, data-ge-broken).
const shownPictures = (frame) => frame.evaluate(() => [...document.querySelectorAll("main img")].filter((image) => image.complete && image.naturalWidth > 0 && !image.hasAttribute("data-ge-broken") && !image.currentSrc.startsWith("data:")).length);
// Document `doc` (its file id) the open one: its address and its page's frame. A hash-only navigation resolves before the new report is active.
const openIs = (t, doc) => t.page.evaluate((doc) => Boolean(history.state?.slug?.endsWith("/" + doc) && document.querySelector("iframe.report-frame:not([data-pending])")?.src.includes(`/generated/${doc}.html`)), doc);
// What the open document's ··· says of it: { add (添加所在的文件夹's tip, or null: none), state (the words at its foot, or null) }.
const stateOf = async (t) => {
  const shown = await moreState(t);
  return shown ? { add: shown.items.find((item) => item.label === "添加所在的文件夹")?.tip ?? null, state: shown.state } : null;
};
const WORDS = "Gallery 只单独打开了这一个文件，它引用的旁边的文件（图片、链接、样式）没有显示。";

export async function looseNearbyNote(t, { openHome, waitFor }) {
  const place = path.join(t.root, "Downloads");
  await openHome(t);
  const blue = await pngOf(t, "#9cc3e6");
  await write(path.join(place, "note.md"), "# 笔记\n\n![旁边](./pic.png)\n\n![子目录](images/a.png)\n\n见 [别的](../other.md)。\n");
  await write(path.join(place, "pic.png"), blue);
  await write(path.join(place, "images", "a.png"), blue);
  await write(path.join(place, "g.html"), GALLERY);
  await write(path.join(place, "w.html"), '<!doctype html><html><head><meta charset="utf-8"><title>网页</title><link rel="stylesheet" href="style.css"></head><body><h1>网页</h1><p>一段字。</p></body></html>\n');
  await write(path.join(place, "style.css"), "h1 { color: rgb(102, 51, 153); }\n");
  await write(path.join(t.root, "other.md"), "# 别的\n");
  // One whose pictures are its assets/ alone, in a folder of its own.
  const clean = path.join(t.root, "Clean");
  await write(path.join(clean, "only-assets.md"), "# 只用附件\n\n![附件](assets/ok.png)\n");
  await write(path.join(clean, "assets", "ok.png"), blue);
  const foldersBefore = await t.page.evaluate(async () => Object.keys((await (await fetch("/__gallery/workspace/outline")).json()).folders?.list ?? {}).length);
  await watchToasts(t);

  // Its assets/ alone: no line.
  const only = opened(t, path.join(clean, "only-assets.md"));
  t.check(only.loose === true, "only-assets.md opened by itself", JSON.stringify(only));
  await t.page.goto(only.address, { waitUntil: "load" });
  const onlyFrame = await frameOf(t, waitFor, docOf(only), "html[data-ge-editing]");
  t.check(Boolean(onlyFrame), "its page");
  t.check(await waitFor(t, async () => (await shownPictures(onlyFrame)) === 1, 10000), "its assets/ picture shown");
  await t.sleep(1500);
  t.check(await pageUnderBar(t), "a file that names its assets/ alone: no line over its page");
  t.check((await toldTimes(t, WORDS)) === 0, "…nothing said", JSON.stringify(await toastsSeen(t)));
  const onlyState = await stateOf(t);
  t.check(onlyState?.state === null && onlyState.add === clean, "…its ···: 添加所在的文件夹 (its folder under the pointer), nothing at its foot", JSON.stringify(onlyState));

  // The Markdown note: its pictures beside it refused as before, the line over its page.
  const note = opened(t, path.join(place, "note.md"));
  const noteDoc = docOf(note);
  t.check(note.loose === true && note.folder === null, "note.md opened by itself", JSON.stringify(note));
  await t.page.goto(note.address, { waitUntil: "load" });
  const noteFrame = await frameOf(t, waitFor, noteDoc, "html[data-ge-editing]");
  t.check(Boolean(noteFrame), "its page");
  t.check(await waitFor(t, async () => (await openIs(t, noteDoc)) && (await toldTimes(t, WORDS)) === 1, 10000), "said once at the bottom", JSON.stringify(await toastsSeen(t)));
  t.check((await toastsSeen(t)).find((one) => one.text === WORDS)?.action === "添加所在的文件夹", "…添加所在的文件夹 on the toast", JSON.stringify(await toastsSeen(t)));
  await shot(t, "1-note-toast");
  t.check(await pageUnderBar(t), "…no line over its page (the page right under the top bar)");
  const noteState = await stateOf(t);
  t.check(noteState?.state === WORDS && noteState.add === place, "its ···: the words at its foot, 添加所在的文件夹 with the folder under the pointer", JSON.stringify(noteState));
  t.check((await shownPictures(noteFrame)) === 0, "its pictures beside it not shown (the fence as it was)");
  t.check(await t.page.evaluate(async (place) => !Object.values((await (await fetch("/__gallery/workspace/outline")).json()).folders?.list ?? {}).some((folder) => folder.root === place), place), "no folder added by itself");
  await shot(t, "1-note-said");
  if (SHOTS) {
    // Its ··· open: 添加所在的文件夹 after 在文件夹中显示, the words at its foot.
    await t.page.evaluate(() => document.querySelector('.report-pane .tb-right [aria-label="操作"]')?.click());
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 }).catch(() => {});
    await shot(t, "1-note-more");
    await t.press("Escape");
  }

  // The Gallery document: a picture beside it (the note's toast gone first: the same words).
  await toastGone(t, waitFor);
  const gallery = opened(t, path.join(place, "g.html"));
  await t.page.goto(gallery.address, { waitUntil: "load" });
  t.check(Boolean(await frameOf(t, waitFor, docOf(gallery), "main.doc-page")), "the Gallery document's page");
  t.check(await waitFor(t, async () => (await openIs(t, docOf(gallery))) && (await toldTimes(t, WORDS)) === 2, 10000), "a Gallery document naming a picture beside it: said", JSON.stringify(await toastsSeen(t)));
  t.check((await stateOf(t))?.state === WORDS, "…and at the foot of its ···");

  // The plain page: a sheet beside it (not applied: the fence as it was).
  await toastGone(t, waitFor);
  const web = opened(t, path.join(place, "w.html"));
  await t.page.goto(web.address, { waitUntil: "load" });
  t.check(await waitFor(t, async () => (await openIs(t, docOf(web))) && (await toldTimes(t, WORDS)) === 3, 15000), "a plain page naming a sheet beside it: said", JSON.stringify(await toastsSeen(t)));
  t.check(await waitFor(t, async () => (await stateOf(t))?.state === WORDS, 5000), "…and at the foot of its ···");
  t.check(await pageUnderBar(t), "…no line over its page");
  const webContent = () => t.page.frames().find((frame) => frame.url().includes("/w.html") && !frame.isDetached());
  t.check(await waitFor(t, () => Boolean(webContent()), 5000), "the web page was active before returning to the note");
  const webFrame = webContent();
  if (webFrame) t.check(await webFrame.evaluate(() => getComputedStyle(document.querySelector("h1")).color !== "rgb(102, 51, 153)"), "its sheet not applied");

  // Back to the note: not said again, the ··· saying it all the same; 添加所在的文件夹 from there.
  await toastGone(t, waitFor);
  await t.page.goto(note.address, { waitUntil: "load" });
  t.check(await waitFor(t, () => openIs(t, noteDoc), 10000), "the note again");
  await t.sleep(1000);
  t.check((await toldTimes(t, WORDS)) === 3, "…not said again", JSON.stringify(await toastsSeen(t)));
  t.check((await stateOf(t))?.state === WORDS, "…its ··· saying it");
  await t.page.evaluate(() => document.querySelector('.report-pane .tb-right [aria-label="操作"]')?.click());
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 }).catch(() => {});
  t.check(await t.page.evaluate(() => {
    const item = [...[...document.querySelectorAll(".menu")].at(-1)?.querySelectorAll(".menu-item") ?? []].find((one) => one.querySelector(".mi-label")?.textContent === "添加所在的文件夹");
    item?.click();
    return Boolean(item);
  }), "添加所在的文件夹 in its ···");
  const added = await waitFor(t, () => t.page.evaluate(async (place) => Object.entries((await (await fetch("/__gallery/workspace/outline")).json()).folders?.list ?? {}).find(([, folder]) => folder.root === place)?.[0] ?? null, place), 10000);
  t.check(Boolean(added), "the folder added");
  const folderId = await t.page.evaluate(async (place) => Object.entries((await (await fetch("/__gallery/workspace/outline")).json()).folders.list).find(([, folder]) => folder.root === place)[0], place);
  t.check(await t.page.evaluate(async () => Object.keys((await (await fetch("/__gallery/workspace/outline")).json()).folders?.list ?? {}).length) === foldersBefore + 1, "one folder more");
  t.check(await waitFor(t, () => t.page.evaluate((id) => Boolean(document.querySelector(`.section[data-folder="${id}"]`)), folderId), 10000), "its column in the sidebar");
  // The note in its folder now (the same file id): its pictures shown, the line gone.
  const expected = "#note-" + pageId(noteDoc);
  t.check(await waitFor(t, () => t.page.evaluate((hash, slug) => location.hash === hash && history.state?.slug === slug, expected, "~" + folderId + "/" + noteDoc), 15000), "the note's tab followed it into its folder (the note, not the folder's first)", await t.page.evaluate(() => location.hash));
  const there = await frameOf(t, waitFor, noteDoc, "html[data-ge-editing]", 20000, `/~${folderId}/`);
  t.check(Boolean(there) && there.url().includes(`/~${folderId}/`), "its page from its folder's runtime", there?.url() ?? `frames: ${t.page.frames().map((frame) => frame.url()).join(" ")}; pane: ${await t.page.evaluate(() => document.querySelector(".report-pane")?.textContent?.slice(0, 200) ?? "none")}`);
  if (!there) return;
  t.check(await waitFor(t, async () => (await shownPictures(there)) === 2, 15000), "its pictures beside it shown");
  t.check(await waitFor(t, async () => { const now = await stateOf(t); return now !== null && now.state === null && now.add === null; }, 10000), "nothing at the foot of its ··· any more, no 添加所在的文件夹 (a folder's document now)");
  t.check((await toldTimes(t, WORDS)) === 3, "…and nothing said", JSON.stringify(await toastsSeen(t)));
  await shot(t, "2-folder-added");
}
