import fs from "node:fs/promises";
import path from "node:path";
import { MEDIA_DIR } from "../../fixtures/media/index.mjs";
import { galleryDocument } from "../../probes/workbench-roots.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A document's first opening made shorter (0.5.4), and what that may not change:
// firstOpenEarlyPress (docs/editor.md "Starting after the page is drawn"): a page whose editor has not come yet pressed in a
// word: the caret there once it edits, what is typed next in the file at that place; a word picked by a double click then
// typed over; a press on nothing the page edits leaves the caret nowhere, as before.
// firstOpenEarlyLink (the same place): a link clicked before the editor has come, in the workbench: the document stays (the browser
// followed the bare address in its place), and the link leads where it should as soon as the page edits; nowhere where the reader
// pressed elsewhere since; a web address opens in a tab of its own at once.
// firstOpenTables (docs/render.md "Table layout internals"): a page of many tables, those far below the window laid out
// after its first frame: every one near the window laid out in it, the page not said drawn before the last is, each then as
// a layout of its own makes it, nothing in the window moved; the window sent far down while some wait: those there laid out.
// firstOpenCards (docs/render.md "Visual blocks"): a page's visual blocks near the window drawn in the first frame it shows,
// nothing under them pushed down; those far below not yet, and one in a closed toggle not either, each drawn once it is near.
// firstOpenGalleryKept (docs/render.md "Live preview"): a Gallery document's page kept and served again byte for byte, made
// again once its text, a picture it names (one in a dot folder too, of which the watcher tells nothing) or its look changes.

const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const idOf = (t, folder, rel) => t.page.evaluate(async ({ id, rel }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((doc) => doc.path === rel)?.id ?? null, { id: folder.id, rel });
const addressOf = (t, folder, doc) => `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;

async function folderOf(t, { openHome, waitFor, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [rel, text] of Object.entries(files)) await write(path.join(root, rel), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const ids = {};
  for (const rel of Object.keys(files).filter((rel) => /^[^/]+\.(?:md|html)$/.test(rel))) {
    await waitFor(t, async () => Boolean((ids[rel] = await idOf(t, folder, rel))), 10000);
    t.check(Boolean(ids[rel]), `${rel} listed`);
  }
  return { folder, ids };
}

export async function firstOpenEarlyPress(t, context) {
  const original = "# Early\n\nThe first paragraph of the page.\n\nA second one: alpha bravo charlie delta echo.\n\nThe last words.\n";
  const { folder, ids } = await folderOf(t, context, "early", { "early.md": original });
  if (!ids["early.md"]) return;
  const file = path.join(folder.root, "early.md");
  // In a context of its own (this one's memory may hold the editor's module, which no interception reaches), the module held on
  // its way until `release()`.
  const apart = await t.page.browser().createBrowserContext();
  const page = await apart.newPage();
  await page.setViewport({ width: 1100, height: 800 });
  let waiting = [];
  let held = true;
  const hold = (request) => (held && /\/src\/editor\/page\/editor\.mjs/.test(request.url()) ? waiting.push(request) : request.continue());
  const release = async () => {
    held = false;
    for (const request of waiting.splice(0)) await request.continue();
  };
  await page.setRequestInterception(true);
  page.on("request", hold);
  const wordAt = (word) => page.evaluate((word) => {
    const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const at = node.data.indexOf(word);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      const box = range.getBoundingClientRect();
      return { left: box.left, x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
    return null;
  }, word);
  const editing = async () => {
    await release();
    await page.waitForSelector("html[data-ge-editing][data-ge-save]", { timeout: 15000 });
    await t.sleep(150);
  };
  const type = async (words) => {
    await page.keyboard.type(words);
    await t.sleep(200);
    await page.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 });
    await t.sleep(100);
  };
  const opened = async () => {
    held = true;
    await page.bringToFront();
    await page.goto(addressOf(t, folder, ids["early.md"]), { waitUntil: "load" });
    await page.waitForSelector("[data-doc-ready]", { timeout: 15000 });
  };
  const caret = () => page.evaluate(() => {
    const selection = getSelection();
    const host = document.activeElement?.closest?.("[data-ge-block]");
    return { editing: document.documentElement.hasAttribute("data-ge-editing"), in: host?.textContent ?? null, picked: selection.toString(), before: selection.anchorNode?.nodeType === 3 ? selection.anchorNode.data.slice(0, selection.anchorOffset) : null };
  });
  try {
    await opened();
    const bravo = await wordAt("bravo");
    await page.mouse.click(bravo.left + 1, bravo.y);
    const early = await caret();
    t.check(!early.editing && early.in === null, "pressed before the page edits", JSON.stringify(early));
    await editing();
    const after = await caret();
    t.check(after.in?.startsWith("A second one") && after.before?.endsWith("alpha "), "once it edits, the caret is where the press was", JSON.stringify(after));
    await type("QJX");
    t.check((await fs.readFile(file, "utf8")) === original.replace("alpha bravo", "alpha QJXbravo"), "typed: in the file there", (await fs.readFile(file, "utf8")).slice(40, 120));

    await opened();
    const charlie = await wordAt("charlie");
    await page.mouse.click(charlie.x, charlie.y, { count: 2 });
    t.check((await caret()).picked.trim() === "charlie", "a word picked before the page edits", JSON.stringify(await caret()));
    await editing();
    const picked = await caret();
    t.check(picked.in?.startsWith("A second one") && picked.picked.trim() === "charlie", "still picked once it edits", JSON.stringify(picked));
    await type("QKX");
    const typed = await fs.readFile(file, "utf8");
    t.check(typed.includes("QKX") && !typed.includes("charlie") && typed.includes("alpha QJXbravo") && typed.includes("delta echo."), "typed over", typed.slice(40, 130));

    await opened();
    await editing();
    const none = await caret();
    t.check(none.editing && none.in === null && none.picked === "", "no press: no block focused", JSON.stringify(none));
  } finally {
    await release().catch(() => {});
    await apart.close().catch(() => {});
    await t.page.bringToFront();
  }
}

export async function firstOpenEarlyLink(t, context) {
  const { waitFor } = context;
  const { folder, ids } = await folderOf(t, context, "early-link", {
    ".obsidian/app.json": "{}",
    "README.md": "# 说明\n\n季度的数在 [季度报告](docs/report.pdf) 里，也看 [笔记](笔记.md)、[[笔记|双链]] 和 [网站](https://site.invalid/a)。\n\n另外一段话。\n",
    "笔记.md": "# 笔记\n\n笔记的一段话。\n",
    "page.html": galleryDocument(3, 4 * 1024).replace("</main>", '<p data-block-id="earlylk1">See <a href="笔记.md">the note</a>.</p>\n</main>'),
    "docs/report.pdf": await fs.readFile(path.join(MEDIA_DIR, "pdf", "outline-3pages.pdf")),
  });
  if (!ids["README.md"] || !ids["page.html"] || !ids["笔记.md"]) return;
  // The editor's module held on its way until `release()`, in a context of its own each time (a browser's memory may hold the module,
  // which no interception reaches).
  let apart = null;
  let page = null;
  let waiting = [];
  let held = true;
  const release = async () => {
    held = false;
    for (const request of waiting.splice(0)) await request.continue();
  };
  const fresh = async () => {
    await release().catch(() => {});
    await apart?.close().catch(() => {});
    apart = await t.page.browser().createBrowserContext();
    page = await apart.newPage();
    await page.setViewport({ width: 1200, height: 800 });
    held = true;
    await page.setRequestInterception(true);
    page.on("request", (request) => (held && /\/src\/editor\/page\/editor\.mjs/.test(request.url()) ? waiting.push(request) : request.continue()));
  };
  const hash = () => page.evaluate(() => decodeURIComponent(location.hash.slice(1)));
  // The document's frame in the workbench, shown, its editor not there yet.
  const opened = async (name) => {
    await fresh();
    await page.goto(`${new URL(t.home()).origin}/#~${folder.id}/${ids[name]}`, { waitUntil: "load" });
    let frame = null;
    await waitFor(t, async () => {
      const node = await page.$("iframe.report-frame:not([data-pending]):not([data-warm])");
      frame = await node?.contentFrame();
      return Boolean(frame?.url().includes(`/generated/${ids[name]}`) && (await frame.evaluate(() => document.documentElement.hasAttribute("data-doc-ready"))));
    }, 20000);
    t.check(Boolean(frame) && !(await frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing"))), `${name} shown, not edited yet`);
    await t.sleep(200);
    return frame;
  };
  const click = async (frame, words, options = {}) => {
    const box = await frame.evaluate((words) => {
      const link = [...document.querySelectorAll("main a, main [data-md-href], main p")].find((node) => node.textContent === words);
      link.scrollIntoView({ block: "center" });
      const { left, top, width, height } = link.getBoundingClientRect();
      return { x: left + Math.min(width / 2, 30), y: top + height / 2 };
    }, words);
    const around = await (await frame.frameElement()).boundingBox();
    await page.mouse.click(around.x + box.x, around.y + box.y, options);
  };
  const stays = async (frame, address, label) => {
    await t.sleep(400);
    t.check((await hash()) === address && !frame.isDetached() && (await frame.evaluate(() => Boolean(document.querySelector("main")))), `${label}: the document still there`, await hash());
  };
  const edits = (frame) => waitFor(t, () => frame.evaluate(() => document.documentElement.hasAttribute("data-ge-editing")), 15000);
  try {
    let frame = await opened("README.md");
    const readme = await hash();
    await click(frame, "季度报告");
    await stays(frame, readme, "the PDF's link clicked early");
    await release();
    t.check(await waitFor(t, async () => (await hash()) === `~${folder.id}?file=docs/report.pdf`, 15000), "…once the page edits: the PDF opened", await hash());
    t.check(await waitFor(t, () => page.evaluate(() => Boolean(document.querySelector('.file-view[data-file="docs/report.pdf"][data-kind="pdf"]'))), 10000), "…its file view");

    const leadsToNote = async (name, words) => {
      frame = await opened(name);
      const at = await hash();
      await click(frame, words);
      await stays(frame, at, `${name}, ${words}`);
      await release();
      t.check(await waitFor(t, async () => /^笔记-/.test(await hash()), 15000), `${name}, ${words}: the note opened once the page edits`, await hash());
    };
    await leadsToNote("README.md", "双链");
    await leadsToNote("page.html", "the note");

    frame = await opened("README.md");
    await click(frame, "笔记");
    await click(frame, "另外一段话。");
    await release();
    t.check(await edits(frame), "a link clicked, then other words pressed: the page edits");
    await stays(frame, readme, "…");
    t.check(await frame.evaluate(() => document.activeElement?.textContent === "另外一段话。"), "…the caret where the last press was");

    frame = await opened("README.md");
    await page.keyboard.down("Control");
    await click(frame, "笔记");
    await page.keyboard.up("Control");
    await stays(frame, readme, "with Ctrl");
    const tabs = () => page.evaluate(() => [...document.querySelectorAll(".topbar .doc-tab .doc-tab-name")].map((node) => node.textContent));
    await release();
    t.check(await waitFor(t, async () => (await tabs()).length === 2, 15000), "with Ctrl: a tab of the workbench's once the page edits", JSON.stringify(await tabs()));
    t.check((await apart.pages()).length === 1, "…none of the browser's", String((await apart.pages()).length));

    frame = await opened("README.md");
    const tab = new Promise((resolve) => { apart.once("targetcreated", resolve); setTimeout(() => resolve(null), 5000); });
    await click(frame, "网站");
    t.check(Boolean(await tab), "a web address: a tab of the browser's at once, before the page edits");
    await stays(frame, readme, "the web address");
    await release();
    t.check(await edits(frame), "…the page edits");
    await t.sleep(300);
    t.check((await apart.pages()).length === 2, "…no second tab once it does", String((await apart.pages()).length));
  } finally {
    await release().catch(() => {});
    await apart?.close().catch(() => {});
    await t.page.bringToFront();
  }
}

export async function firstOpenTables(t, context) {
  const words = ["alpha", "bravo charlie", "delta echo foxtrot golf", "1,204", "a longer cell that takes more of the width than the others do"];
  const table = (n) => `| Name ${n} | Kind | Notes | Count | Words |\n| --- | --- | --- | ---: | --- |\n${Array.from({ length: 8 }, (_, row) => `| ${words.map((word, at) => `${word}${at === 3 ? "" : ` ${n}.${row}`}`).join(" | ")} |`).join("\n")}`;
  const text = `# Tables\n\n${Array.from({ length: 60 }, (_, n) => `## Part ${n}\n\nWords before table ${n}.\n\n${table(n)}`).join("\n\n")}\n\nThe page's last words.\n`;
  const { folder, ids } = await folderOf(t, context, "tables", { "tables.md": text });
  if (!ids["tables.md"]) return;
  const { page } = t;
  // What stands as the page shows, each frame from there: how many tables are laid out, which of those in sight or near are
  // not, whether the page is said drawn, and where what is in the window stands.
  const script = await page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    const laid = (table) => Boolean(table.querySelector(":scope > colgroup[data-doc-columns]"));
    window.__frames = [];
    const look = () => {
      const tables = [...document.querySelectorAll("main table.doc-table")];
      const near = tables.filter((table) => table.getBoundingClientRect().top < innerHeight * 1.5);
      window.__frames.push({
        laid: tables.filter(laid).length, all: tables.length, near: near.filter((table) => !laid(table)).length, drawn: document.documentElement.hasAttribute("data-doc-drawn"),
        places: [...document.querySelectorAll("main > *")].slice(0, 10).map((node) => { const box = node.getBoundingClientRect(); return [box.left, box.top + scrollY, box.width, box.height].map((value) => Math.round(value)).join(","); }).join(" "),
      });
    };
    new MutationObserver((_, observer) => {
      if (!document.documentElement.hasAttribute("data-doc-ready")) return;
      observer.disconnect();
      let left = 240;
      // Looked at as each frame's callbacks are done: what is painted then.
      const frame = () => { const { port1, port2 } = new MessageChannel(); port1.onmessage = look; port2.postMessage(0); if (--left > 0) requestAnimationFrame(frame); };
      frame();
      window.__go?.();
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-doc-ready"], childList: true });
  });
  // Every table as a layout of its own makes it: its columns' widths and its height the same when it is laid out again.
  const settled = () => page.evaluate(() => [...document.querySelectorAll("main table.doc-table")].filter((table) => {
    const read = () => `${[...table.querySelectorAll(":scope > colgroup > col")].map((col) => col.style.width).join(" ")} ${table.getBoundingClientRect().height}`;
    const before = read();
    DocTables.layout(table);
    return read() !== before;
  }).length);
  try {
    await page.goto(addressOf(t, folder, ids["tables.md"]), { waitUntil: "load" });
    await page.waitForSelector("html[data-doc-drawn]", { timeout: 20000 });
    await t.ready(30000);
    const frames = await page.evaluate(() => window.__frames);
    const first = frames[0];
    t.check(first?.all === 60 && first.near === 0, "in the first frame every table in sight or near is laid out", JSON.stringify({ ...first, places: undefined }));
    t.check(first?.laid < 60, "…those far below are not yet", String(first?.laid));
    t.check(frames.every((frame) => !frame.drawn || frame.laid === frame.all), "the page is not said drawn before the last is laid out", JSON.stringify(frames.find((frame) => frame.drawn && frame.laid !== frame.all) ?? null));
    t.check(frames.every((frame) => frame.near === 0), "no frame shows one near the window that is not laid out");
    t.check(frames.every((frame) => frame.places === first.places), "nothing in the window moves", JSON.stringify([first.places, frames.find((frame) => frame.places !== first.places)?.places ?? null]));
    t.check((await settled()) === 0, "each is as a layout of its own makes it", String(await settled()));

    // The window sent far down in the very frame the page shows in: what it comes to is laid out there.
    const down = await page.evaluateOnNewDocument(() => { window.__go = () => scrollTo(0, document.documentElement.scrollHeight * 0.7); });
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("html[data-doc-drawn]", { timeout: 20000 });
    await t.ready(30000);
    const later = await page.evaluate(() => window.__frames);
    t.check(later.slice(1).every((frame) => frame.near === 0), "sent down: every table above and near is laid out", JSON.stringify(later.find((frame, at) => at > 0 && frame.near > 0) ? later.map((frame) => frame.near) : null));
    t.check((await settled()) === 0, "…and each as a layout of its own makes it");
    await page.removeScriptToEvaluateOnNewDocument(down.identifier);
  } finally {
    await page.removeScriptToEvaluateOnNewDocument(script.identifier).catch(() => {});
  }
}

export async function firstOpenCards(t, context) {
  const card = (n) => `\`\`\`gallery-card\n<card><title>第 ${n} 张</title>${Array.from({ length: 5 }, (_, row) => `<row><text>第 ${row + 1} 行</text><spacer/><badge color="success">好</badge></row>`).join("")}</card>\n\`\`\``;
  const text = `# 卡片\n\n开头一段。\n\n${card(1)}\n\n第一张下面的一段。\n\n<details>\n<summary>收着的</summary>\n\n${card(0)}\n\n</details>\n\n${card(2)}\n\n第二张下面的一段。\n\n${Array.from({ length: 60 }, (_, n) => `第 ${n} 段，把后面的推远。`).join("\n\n")}\n\n${card(3)}\n\n最后一段。\n`;
  const { folder, ids } = await folderOf(t, context, "cards", { "cards.md": text });
  if (!ids["cards.md"]) return;
  const { page } = t;
  const script = await page.evaluateOnNewDocument(() => {
    if (window !== window.top) return;
    window.__frames = [];
    const drawn = (title) => [...document.querySelectorAll("main .doc-visual .title")].some((node) => node.textContent === title);
    const look = () => {
      window.__frames.push({
        drawn: [0, 1, 2, 3].filter((n) => drawn(`第 ${n} 张`)).join(" "),
        places: [...document.querySelectorAll("main > *")].slice(0, 7).map((node) => { const box = node.getBoundingClientRect(); return [box.top + scrollY, box.height].map((value) => Math.round(value)).join(","); }).join(" "),
      });
    };
    new MutationObserver((_, observer) => {
      if (!document.documentElement.hasAttribute("data-doc-ready")) return;
      observer.disconnect();
      let left = 120;
      // What each frame paints: read once its callbacks are done, before an observer's word of it comes (a ResizeObserver's, which
      // is told of a node made in the frame before that frame is painted).
      const frame = () => {
        const probe = document.createElement("i");
        const sized = new ResizeObserver(() => { sized.disconnect(); probe.remove(); look(); });
        document.documentElement.append(probe);
        sized.observe(probe);
        if (--left > 0) requestAnimationFrame(frame);
      };
      frame();
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-doc-ready"], childList: true });
  });
  try {
    for (let round = 1; round <= 3; round++) {
      await page.goto(addressOf(t, folder, ids["cards.md"]), { waitUntil: "load" });
      await page.waitForSelector("[data-doc-ready]", { timeout: 20000 });
      await t.ready(30000);
      await t.sleep(400);
      const frames = await page.evaluate(() => window.__frames);
      const first = frames[0];
      t.check(first?.drawn === "1 2", `${round}: in the first frame the cards near the window are drawn, the closed toggle's and the far one not`, JSON.stringify(first ?? null));
      const moved = frames.find((frame) => frame.places !== first?.places);
      t.check(frames.length > 5 && !moved, `${round}: nothing in the window moves from there`, JSON.stringify([first?.places, moved?.places]));
    }
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    t.check(await context.waitFor(t, () => page.evaluate(() => [...document.querySelectorAll("main .doc-visual .title")].some((node) => node.textContent === "第 3 张")), 5000), "the far one drawn once the page is there");
  } finally {
    await page.removeScriptToEvaluateOnNewDocument(script.identifier).catch(() => {});
  }
}

export async function firstOpenGalleryKept(t, context) {
  const { waitFor } = context;
  const pictured = galleryDocument(7, 6 * 1024).replace("</main>", '<p data-block-id="pictures1">Pictures: <img src="files/pic.png" alt="a"> <img src=".hidden/dot.png" alt="b"></p>\n</main>');
  t.check(pictured.includes("files/pic.png"), "the document names two pictures");
  const { folder, ids } = await folderOf(t, context, "gallery-kept", { "kept.html": pictured, "files/pic.png": PNG, ".hidden/dot.png": PNG });
  const doc = ids["kept.html"];
  if (!doc) return;
  const page = () => t.page.evaluate(async (address) => {
    const response = await fetch(address);
    return { status: response.status, kept: response.headers.get("x-gallery-page"), text: await response.text() };
  }, `/~${folder.id}/generated/${doc}.html`);
  const bare = (text) => {
    const nonce = /\snonce="([^"]+)"/.exec(text)?.[1];
    return nonce ? text.replaceAll(nonce, "NONCE") : text;
  };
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
    t.check(Boolean(made && kept), `${label}: made, then kept`, JSON.stringify({ made: Boolean(made), kept: Boolean(kept) }));
    if (made && kept) t.check(bare(kept.text) === bare(made.text), `${label}: the page kept byte for byte the page made, but its nonce`);
    return kept;
  };
  const madeAnew = async (label) => {
    let again = null;
    t.check(await waitFor(t, async () => (again = await page()).kept === null, 10000), `${label}: made again`);
    await keptAfter(label, again);
    return again;
  };
  const first = await keptAfter("opened twice");
  if (!first) return;
  t.check(first.text.includes("doc-edit-map"), "the editing page");
  await fs.writeFile(path.join(folder.root, "files", "pic.png"), Buffer.concat([PNG, Buffer.from("again")]));
  await madeAnew("a picture written again");
  // No news of it comes (a dot folder): the page looks at the file itself.
  await fs.writeFile(path.join(folder.root, ".hidden", "dot.png"), Buffer.concat([PNG, Buffer.from("again")]));
  const dotted = await page();
  t.check(dotted.kept === null, "a picture of a dot folder written again: made again, at once");
  await keptAfter("after it", dotted);
  await fs.rm(path.join(folder.root, ".hidden", "dot.png"));
  const gone = await page();
  t.check(gone.kept === null, "…and taken away: made again, at once");
  await keptAfter("after that", gone);
  const file = path.join(folder.root, "kept.html");
  await fs.writeFile(file, (await fs.readFile(file, "utf8")).replace("Pictures:", "Two pictures:"));
  const worded = await page();
  t.check(worded.kept === null && worded.text.includes("Two pictures:"), "its text written: made of the text the file has now", String(worded.kept));
  await keptAfter("after its text", worded);
  const looked = await t.page.evaluate(async ({ folder, doc }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    return (await fetch(`/~${folder}/__gallery/workspace/look`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, field: "font", value: "serif" }) })).status;
  }, { folder: folder.id, doc });
  const serif = await page();
  t.check(looked === 200 && serif.kept === null && /<html[^>]*data-doc-font="serif"/.test(serif.text), "its look changed: made again, in that look", JSON.stringify({ looked, kept: serif.kept, html: /<html[^>]*>/.exec(serif.text)?.[0] }));
}
