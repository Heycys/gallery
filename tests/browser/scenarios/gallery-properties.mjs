import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A Gallery document's properties (docs/folders.md "A Gallery document's properties"): the script in its <head> shown as a
// Markdown file's front matter is, a bar under the big title opened to the same table, each change written into its head
// alone. galleryProperties: folded to a line (not its title), opened; a tag written (Enter), a box pressed, Ctrl+Z on the
// page undoing it byte for byte; a write of someone else's (an Agent's, the head alone) taken in where the page stands (no
// reload: a paragraph's mark kept, the reader's undo still there, undoing the tag merged with theirs); the page loaded again
// shows them; the big title renamed takes the properties' title along; the offline export shows the bar, opened with no
// script. A document with none offers 添加属性 beside 添加图标; the first property writes the script, the body as it was.
// GALLERY_GALLERY_PROPERTIES_SHOTS: a folder for its pictures, light and dark.

const SHOTS = process.env.GALLERY_GALLERY_PROPERTIES_SHOTS ?? "";

const NATIVE = "6c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";
const OTHER = "7d2e3f4a-5b6c-4d7e-9f8a-0b1c2d3e4f5a";
// A Gallery document written by an Agent: its head with or without properties (`props`: their YAML), two paragraphs.
const galleryDoc = ({ id = NATIVE, title = "周报", props = null } = {}) => [
  "<!doctype html>",
  '<html lang="zh-CN">',
  "<head>",
  '  <meta charset="utf-8">',
  `  <meta name="gallery:id" content="${id}">`,
  '  <meta name="gallery:format" content="1">',
  '  <meta name="viewport" content="width=device-width, initial-scale=1">',
  '  <meta name="description" content="这一周做了什么">',
  ...(props === null ? [] : ['  <script type="application/yaml" data-gallery-properties>', props, "  </script>"]),
  `  <title>${title}</title>`,
  "</head>",
  "<body>",
  `<main class="doc-page" data-doc-id="${id}">`,
  `  <header class="doc-header"><h1 class="doc-title">${title}</h1></header>`,
  "  <p>第一段，这周的事。</p>",
  "  <p>第二段，下周的打算。</p>",
  "</main>",
  "</body>",
  "</html>",
  "",
].join("\n");
const PROPS = "title: 周报\nstatus: 草稿\ntags: [周报, 本周]\ndone: false";

// A folder beside the studio's workspace holding `files`, registered; `name`'s page opened on its own (the editor started).
async function openDoc(t, { openHome, workbenchPost }, files, name) {
  const root = path.join(t.root, "gallery-props");
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) await fs.writeFile(path.join(root, file), text);
  const folder = { root, id: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const open = async (file) => {
    const doc = await t.page.evaluate(async (id, file) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === file)?.id ?? null, folder.id, file);
    await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
    await t.ready();
    return doc;
  };
  const doc = await open(name);
  return { folder, doc, root, open, file: (file = name) => fs.readFile(path.join(root, file), "utf8") };
}

const barState = (page) => page.evaluate(() => {
  const bar = document.querySelector(".doc-md-front");
  if (!bar) return null;
  return {
    open: bar.hasAttribute("data-open"),
    empty: bar.hasAttribute("data-md-empty"),
    after: bar.previousElementSibling?.matches("h1.doc-title") ?? false,
    line: [...bar.querySelectorAll(".doc-md-line > .doc-md-pair:not([hidden])")].map((pair) => pair.textContent),
    rows: [...bar.querySelectorAll(".doc-md-table > .doc-md-row")].map((row) => [...row.querySelectorAll(".doc-md-cell")].map((cell) => cell.textContent.trim()).join(" | ")),
  };
});
// The file's text once it is `want` and nothing of the table is on its way (true), or false after `timeout`.
async function becomes(t, file, want, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    const now = await file();
    const busy = await t.page.evaluate(() => Boolean(window.__galleryFrontBar?.busy));
    if (now === want && !busy) return true;
    if (Date.now() > end) return false;
    await t.sleep(60);
  }
}
async function written(t, file, before, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    const now = await file();
    const busy = await t.page.evaluate(() => Boolean(window.__galleryFrontBar?.busy));
    if (now !== before && !busy) return now;
    if (Date.now() > end) return now;
    await t.sleep(60);
  }
}
const cell = (page, key, col = "value") => page.evaluateHandle((key, col) => {
  const row = [...document.querySelectorAll(".doc-md-table > .doc-md-row")].find((each) => each.querySelector('.doc-md-cell[data-col="key"]')?.textContent.trim() === key);
  return row?.querySelector(`.doc-md-cell[data-col="${col}"] .doc-md-focus`) ?? row?.querySelector(`.doc-md-cell[data-col="${col}"]`) ?? null;
}, key, col);
async function clickCell(t, key, col = "value") {
  const handle = await cell(t.page, key, col);
  const box = await handle.boundingBox();
  if (!box) throw new Error(`no cell ${key} ${col}`);
  await t.page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
  await t.sleep(80);
}
async function hoverTitle(t) {
  const at = await t.page.evaluate(() => { const r = document.querySelector("main .doc-title").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; });
  await t.page.mouse.move(at.x, at.y + 30);
  await t.page.mouse.move(at.x, at.y, { steps: 4 });
  await t.sleep(400);
}
// Its pictures, light and dark (SHOTS alone).
async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), clip: { x: 160, y: 0, width: 960, height: 560 } });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
}

export async function galleryProperties(t, context) {
  const start = galleryDoc({ props: PROPS });
  const { file, root, open, folder, doc } = await openDoc(t, context, { "周报.html": start, "空白.html": galleryDoc({ id: OTHER, title: "空白" }) }, "周报.html");
  const target = path.join(root, "周报.html");
  const mark = () => t.page.evaluate(() => { document.querySelector("main p").__mark = true; });
  const marked = () => t.page.evaluate(() => document.querySelector("main p")?.__mark === true);
  await mark();
  let state = await barState(t.page);
  t.check(state && state.after && !state.open && state.line.some((pair) => pair.startsWith("status")) && !state.line.some((pair) => pair.startsWith("title")), "its properties a bar under the big title, folded to a line (not its title)", JSON.stringify(state));
  t.check(await t.page.evaluate(() => !document.querySelector("main [data-ge-block] .doc-md-front") && document.querySelectorAll(".doc-md-front").length === 1), "one bar, in no block");
  await shot(t, "1-folded");
  await t.page.click(".doc-md-front summary");
  await t.sleep(200);
  state = await barState(t.page);
  t.check(state.open && state.rows.length === 3 && state.rows[0].startsWith("status") && !state.rows.some((row) => row.startsWith("title")), "opened: a row a property, not the title", JSON.stringify(state.rows));
  await shot(t, "2-open");

  // A tag (Enter): the script's line alone.
  let before = await file();
  await clickCell(t, "tags");
  await t.type("复盘");
  await t.page.keyboard.press("Enter");
  let after = await written(t, file, before);
  t.check(after === before.replace("tags: [周报, 本周]", "tags: [周报, 本周, 复盘]"), "a tag: only its words in the file's head", after);
  // A box pressed.
  before = after;
  await (await cell(t.page, "done")).click();
  after = await written(t, file, before);
  t.check(after === before.replace("done: false", "done: true"), "a box pressed: true", after);
  const ticked = after;
  await t.sleep(300);
  t.check((await t.state()) === "saved" && (await marked()), "nothing of it for the page's autosave, no block shown anew", await t.state());
  await shot(t, "3-changed");
  // Ctrl+Z on the page: the box back, byte for byte.
  await t.page.click(".doc-md-fold");
  await t.sleep(150);
  await t.caret("第一段", { after: "这周的事" });
  await t.combo("Control", "z");
  const tagged = ticked.replace("done: true", "done: false");
  t.check(await becomes(t, file, tagged), "Ctrl+Z: the box as it was, the file byte for byte", await file());

  // Someone else's write of the head alone (an Agent's): taken in where the page stands, the bar drawn again from it, no reload.
  const pulls = await t.pulls();
  const theirs = tagged.replace("status: 草稿", "status: 已交");
  await fs.writeFile(target, theirs);
  await t.pulled(pulls);
  await t.page.waitForFunction(() => document.querySelector(".doc-md-front")?.textContent.includes("已交"), { timeout: 8000 }).catch(() => {});
  t.check(await t.page.evaluate(() => document.querySelector(".doc-md-front")?.textContent.includes("已交")), "an Agent's write of the properties: the bar drawn again from it", JSON.stringify(await barState(t.page)));
  t.check(await marked(), "taken in where the page stands: nothing shown anew (no reload)");
  // The reader's undo still there: Ctrl+Z takes the tag away, theirs kept (merged).
  await t.caret("第一段", { after: "这周的事" });
  await t.combo("Control", "z");
  const merged = theirs.replace("tags: [周报, 本周, 复盘]", "tags: [周报, 本周]");
  t.check(await becomes(t, file, merged), "Ctrl+Z after their write: the tag undone, their value kept", await file());
  t.check(await marked(), "and still no reload");

  // Loaded again: the bar as the file is.
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  state = await barState(t.page);
  t.check(state && state.line.some((pair) => pair.includes("已交")) && !state.line.some((pair) => pair.includes("复盘")), "loaded again: the bar the file's", JSON.stringify(state));

  // The big title renamed: the properties' title follows (it said the old one), the rest of the head as it was.
  before = await file();
  await t.caret("周报", { where: "end" });
  await t.type("（第 3 周）");
  await t.settle();
  after = await file();
  t.check(after.includes('<h1 class="doc-title">周报（第 3 周）</h1>') && after.includes("title: 周报（第 3 周）\nstatus: 已交"), "the big title renamed: the properties' title follows", after);
  t.check(after.replace("周报（第 3 周）</h1>", "周报</h1>").replace("title: 周报（第 3 周）", "title: 周报").replace("<title>周报（第 3 周）</title>", "<title>周报</title>") === before, "nothing else of the file", after);
  t.check(await t.page.evaluate(() => document.querySelectorAll(".doc-md-front").length === 1 && document.querySelector(".doc-md-front").previousElementSibling?.matches("h1.doc-title")), "the bar where it was");
  // The next change of the table goes by the file's properties as the rename left them: written, no card.
  await t.sleep(500);
  before = await file();
  if (!(await barState(t.page)).open) await t.page.click(".doc-md-front summary"); // (opened before the load: remembered for the tab)
  await t.sleep(200);
  await clickCell(t, "status");
  await t.page.keyboard.press("End");
  await t.type("了");
  await t.page.keyboard.press("Tab");
  after = await written(t, file, before);
  t.check(after === before.replace("status: 已交", "status: 已交了"), "a property changed after the rename: written (the bar read again)", after);
  t.check(!(await t.page.$('.ge-conflicts, [data-ge-flag="conflict"]')), "no card");
  await t.page.click(".doc-md-fold");
  await t.sleep(150);

  // The offline export: the bar under the big title, opened with no script, the YAML script running nothing.
  const exported = await t.page.evaluate(async (folder, doc) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/transfer/export`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } }) });
    return { status: response.status, text: await response.text() };
  }, folder.id, doc);
  t.check(exported.status === 200 && /<\/h1><div class="doc-md-front"/.test(exported.text), "the export: the bar under the big title", String(exported.status));  const reader = await t.page.browser().newPage();
  try {
    await reader.setJavaScriptEnabled(false);
    await reader.setViewport({ width: 1200, height: 800 });
    await reader.setContent(exported.text, { waitUntil: "load" });
    // With no script the kit's first paint is held 1.2 s (the doc-reveal animation of its base styles) before the page shows:
    // until then a click lands on nothing.
    for (let end = Date.now() + 5000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
      if (await reader.evaluate(() => getComputedStyle(document.body).visibility === "visible")) break;
    }
    const shut = await reader.evaluate(() => ({ bar: Boolean(document.querySelector(".doc-md-front")), line: document.querySelector(".doc-md-front .doc-md-line")?.textContent ?? "", table: getComputedStyle(document.querySelector(".doc-md-front dl.doc-md-props")).display }));
    await reader.click(".doc-md-front summary");
    await new Promise((resolve) => setTimeout(resolve, 200));
    const opened = await reader.evaluate(() => {
      const list = document.querySelector(".doc-md-front dl.doc-md-props");
      const box = list.getBoundingClientRect();
      return { shown: box.height > 0 && getComputedStyle(list).visibility !== "hidden", words: list.textContent };
    });
    t.check(shut.bar && shut.line.includes("已交了") && opened.shown && opened.words.includes("status") && opened.words.includes("周报"), "the offline file with no script: its bar, opened by a click to all of them", JSON.stringify({ shut, opened }));
    if (SHOTS) {
      await reader.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await reader.screenshot({ path: path.join(SHOTS, "5-export-light.png"), clip: { x: 160, y: 0, width: 960, height: 480 } });
      await reader.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await reader.screenshot({ path: path.join(SHOTS, "5-export-dark.png"), clip: { x: 160, y: 0, width: 960, height: 480 } });
    }
  } finally {
    await reader.close();
  }

  // A document with none: 添加属性 beside 添加图标; the first property writes the script into its head, the body as it was.
  await open("空白.html");
  const blank = () => fs.readFile(path.join(root, "空白.html"), "utf8");
  const bare = await blank();
  t.check(!(await t.page.$(".doc-md-front")), "none: no bar");
  await hoverTitle(t);
  const beside = await t.page.evaluate(() => {
    const first = document.querySelector(".doc-md-first");
    const add = document.querySelector(".ge-add-icon");
    if (!first || !add) return null;
    const [a, b] = [first.getBoundingClientRect(), add.getBoundingClientRect()];
    return { shown: getComputedStyle(first).opacity === "1", words: first.textContent, gap: Math.round(a.left - b.right), top: Math.round(a.top - b.top) };
  });
  t.check(beside?.shown && beside.words === "添加属性" && beside.gap >= 0 && beside.gap <= 8 && Math.abs(beside.top) <= 1, "the pointer on the title: 添加属性 on the right of 添加图标", JSON.stringify(beside));
  await shot(t, "4-first");
  await t.page.click(".doc-md-first");
  await t.sleep(150);
  await t.type("status");
  await t.page.keyboard.press("Enter");
  let now = await written(t, blank, bare);
  await t.type("草稿");
  await t.page.keyboard.press("Escape");
  now = await written(t, blank, now);
  const script = '\n  <script type="application/yaml" data-gallery-properties>\nstatus: 草稿\n  </script>';
  t.check(now === bare.replace('<meta name="description" content="这一周做了什么">', `<meta name="description" content="这一周做了什么">${script}`), "the first property: the script after its description, the rest of the file as it was", now);
  t.check(await t.page.evaluate(() => Boolean(document.querySelector(".doc-md-front .doc-md-line")) && !document.querySelector(".doc-md-first[data-shown]")), "the bar in its place, 添加属性 gone");
  // A value its head cannot hold: refused and said, nothing written.
  await t.page.click(".doc-md-front summary");
  await t.sleep(150);
  await clickCell(t, "status");
  await t.page.keyboard.press("End");
  await t.type("</script>");
  await t.page.keyboard.press("Tab");
  await t.sleep(800);
  t.check((await blank()) === now, "a value with </script: nothing written", await blank());
  const said = await t.status();
  t.check(said.includes("属性里不能写"), "and said", said);
}
