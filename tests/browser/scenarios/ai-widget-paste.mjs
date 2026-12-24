import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addByCommand } from "./folder-sidebar.mjs";

// An AI answer's cards pasted (0.5.2, docs/editor.md "Visual cards of an AI answer"; src/shared/visual/cards.mjs): a real paste
// event of ChatGPT's copy, its text/plain the answer (tests/unit/fixtures/paste/ai-widgets.md: a paragraph, a card, a table, a badge
// on its line, a list, a card of a button, a numbered list, a citation) and a card whose tags do not pair after it, its text/html
// nested divs of the same words.
// aiWidgetPaste: on a Markdown page and in a Gallery document, the text read (the divs aside): the file holds the card as a
//   ```gallery fence (data-language="gallery" in the document) of its HTML, the one of a button as a ```gallery-card fence of its
//   text as it was, the one it cannot read as an ```html fence (html) of its, the badge bold in its color, the table and lists as
//   Markdown's, the citation out; the page says one card was kept as a code block; on the page the first two are drawn (its
//   .doc-visual holds its words, its code hidden; the button a look alone) and the one it cannot read stays a code block, not
//   drawn; one undo takes the whole paste away. With
//   GALLERY_VISUAL_PASTE_SHOTS=<folder> pictures of each page after the paste, light and dark.

const SHOTS = process.env.GALLERY_VISUAL_PASTE_SHOTS ?? "";
const answerFile = fileURLToPath(new URL("../../unit/fixtures/paste/ai-widgets.md", import.meta.url));
// A card whose tags do not pair.
const BROKEN = "<card>\n  <row>\n  <text>没关好</text>\n</card>";
// ChatGPT's text/html beside its text: divs nested in divs, the same words, none of the card's structure.
const NESTED = "<div><div><p>周末活动安排</p></div><div><div><div>报名情况</div><div><div>手作课</div><div>已满</div></div><div>还差两位志愿者</div></div></div><div><table><tr><td>活动</td></tr></table></div></div>";

const paste = (t, text) => t.page.evaluate((text, html) => {
  const transfer = new DataTransfer();
  transfer.setData("text/plain", text);
  transfer.setData("text/html", html);
  document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
}, text, NESTED);

async function saved(t) {
  try {
    await t.settle("saved", 20000);
    return true;
  } catch {
    return false;
  }
}

// The page's toast saying a card was kept as written (it shows a moment after the paste).
async function toldKept(t) {
  try {
    await t.page.waitForFunction(() => document.querySelector(".ge-toast[data-show]")?.textContent.includes("张卡片转不了"), { timeout: 5000 });
    return t.status();
  } catch {
    return t.status();
  }
}

// On the page after the paste: the card drawn (kit's .doc-visual holds its words, its code hidden), the card it cannot
// read a code block of its text, not drawn. The kit draws a block near the window a moment after it is made.
async function drawnChecks(t, label) {
  const look = () => t.page.evaluate(() => [...document.querySelectorAll("main .doc-code")].map((block) => {
    const box = block.querySelector(":scope > .doc-visual");
    const pre = block.querySelector(":scope > pre");
    return {
      language: block.getAttribute("data-language"),
      drawn: Boolean(box) && box.childElementCount > 0,
      words: box?.textContent.replace(/\s+/g, " ").trim() ?? "",
      height: box ? Math.round(box.getBoundingClientRect().height) : 0,
      code: Boolean(pre) && pre.getClientRects().length > 0,
    };
  }));
  await t.page.evaluate(() => document.querySelector('main [data-language="gallery"]')?.scrollIntoView({ block: "center" }));
  await t.page.waitForFunction(() => document.querySelector('main [data-language="gallery"] > .doc-visual')?.childElementCount > 0, { timeout: 8000 }).catch(() => {});
  const now = await look();
  t.check(now[0]?.language === "gallery" && now[0].drawn && now[0].words.includes("报名情况") && now[0].words.includes("还差两位志愿者") && now[0].height > 40 && !now[0].code, `${label}: the card drawn on the page, its code hidden`, JSON.stringify(now));
  await t.page.evaluate(() => document.querySelector('main [data-language="gallery-card"]')?.scrollIntoView({ block: "center" }));
  await t.page.waitForFunction(() => document.querySelector('main [data-language="gallery-card"] > .doc-visual')?.childElementCount > 0, { timeout: 8000 }).catch(() => {});
  const [, button, unread] = await look();
  t.check(button?.language === "gallery-card" && /\} 立即报名$/.test(button.words) && !button.code, `${label}: the card of a button drawn too, its code hidden`, JSON.stringify(button));
  t.check(unread?.language === "html" && !unread.drawn && unread.code, `${label}: the card it cannot read a code block, not drawn`, JSON.stringify(unread));
}

async function shot(t, name) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.evaluate(() => {
    const block = document.querySelector('main [data-language="gallery"]');
    block?.scrollIntoView({ block: "start" });
    scrollBy(0, -120);
  });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

// The pasted answer's checks on a file's text (Markdown or the document's HTML), as `kind` writes them.
function answerChecks(t, label, file, answer, kind) {
  const buttonCard = answer.slice(answer.indexOf("<card>\n  <Button"), answer.indexOf("</card>", answer.indexOf("<Button")) + "</card>".length);
  if (kind === "markdown") {
    const visual = /\n```gallery\n(<style>\n\.card \{[\s\S]*?)\n```\n/.exec(file);
    t.check(Boolean(visual) && visual[1].includes("报名情况") && visual[1].includes("还差两位志愿者") && !visual[1].includes("<card"), `${label}: the card a \`\`\`gallery fence of its HTML`, file.slice(0, 1200));
    t.check(file.includes(`\n\`\`\`gallery-card\n${buttonCard}\n\`\`\`\n`), `${label}: the card of a button a \`\`\`gallery-card fence of its text as it was`, file.slice(file.indexOf("```gallery-card") - 40, file.indexOf("```gallery-card") + 200));
    t.check(file.includes(`\n\`\`\`html\n${BROKEN}\n\`\`\`\n`), `${label}: the card it cannot read an \`\`\`html fence of its text as it was`, file.slice(file.indexOf("```html") - 40, file.indexOf("```html") + 200));
    t.check(/<span style="color: [^"]+">\*\*待确认\*\*<\/span>|\*\*<span style="color: [^"]+">待确认<\/span>\*\*/.test(file), `${label}: the badge bold in its color`, file.slice(file.indexOf("待确认") - 80, file.indexOf("待确认") + 40));
    t.check(file.includes("| 手作课 | 周六 10:00 | 二楼 |") && file.includes("- 场地钥匙找前台拿") && file.includes("1. 先填表"), `${label}: the table and lists as Markdown's`, file);
  } else {
    const blocks = [...file.matchAll(/<div\b[^>]*\bclass="doc-code(?: [^"]*)?"[^>]*>/g)].map((m) => /data-language="([^"]*)"/.exec(m[0])?.[1] ?? "");
    t.check(JSON.stringify(blocks) === JSON.stringify(["gallery", "gallery-card", "html"]), `${label}: the card a code block of language gallery, the one of a button of gallery-card, the one it cannot read of html`, JSON.stringify(blocks) + file.slice(file.indexOf("doc-code") - 40, file.indexOf("doc-code") + 400));
    t.check(file.includes("&lt;Button label=") && file.includes(".card {") && file.includes("报名情况"), `${label}: the card's HTML and the other's text in them, escaped`, file.slice(file.indexOf("doc-code"), file.indexOf("doc-code") + 600));
    t.check(/<strong><span class="doc-text-orange">待确认<\/span><\/strong>|<span class="doc-text-orange"><strong>待确认<\/strong><\/span>/.test(file), `${label}: the badge bold in its color`, file.slice(file.indexOf("待确认") - 80, file.indexOf("待确认") + 40));
    t.check(file.includes("<td>周六 10:00</td>") || file.includes(">周六 10:00<"), `${label}: the table`, "");
  }
  t.check(!file.includes("chatgpt-content-reference") && !file.includes("sandbox:") && file.includes("细节见 活动说明.md 第二页。"), `${label}: the citation out, its link's words alone`, file.slice(file.indexOf("细节见") - 20, file.indexOf("细节见") + 80));
  t.check(!file.includes("<div><div>"), `${label}: nothing of the HTML beside it`);
}

export async function aiWidgetPaste(t, { openHome, workbenchPost, filledStarter }) {
  const answer = `${(await fs.readFile(answerFile, "utf8")).replace(/\r\n?/g, "\n").trimEnd()}\n\n${BROKEN}\n`;
  if (SHOTS) await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });

  // A Markdown page.
  const root = path.join(t.root, "widgets");
  await fs.mkdir(root, { recursive: true });
  const NOTE = "# 粘贴卡片\n\n粘贴之前的一段。\n";
  await fs.writeFile(path.join(root, "note.md"), NOTE);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === "note.md")?.id ?? null, folder.id);
  await t.page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
  await t.ready();
  const note = () => fs.readFile(path.join(root, "note.md"), "utf8");
  await t.caret("粘贴之前的一段", { where: "end" });
  await t.press("Enter");
  await saved(t);
  const before = await note();
  await paste(t, answer);
  const toast = await toldKept(t);
  const ok = await saved(t);
  const md = await note();
  t.check(ok, "the Markdown page saved");
  answerChecks(t, "Markdown", md, answer, "markdown");
  t.check(toast.includes("有 1 张卡片转不了，已保留为代码块。"), "the page says one card was kept as a code block", toast);
  t.check(await t.page.evaluate(() => [...document.querySelectorAll("main .doc-code")].map((block) => block.getAttribute("data-language")).join()) === "gallery,gallery-card,html", "on the page: three code blocks, gallery, gallery-card and html");
  await drawnChecks(t, "Markdown");
  await shot(t, "markdown");
  await t.combo("Control", "z");
  await saved(t);
  t.check((await note()) === before, "Markdown: one undo takes the whole paste away", await note());

  // A Gallery document.
  t.newReport("widgets", "卡片");
  await t.write(filledStarter(await t.read("widgets"), "\n    <p>粘贴之前的一段。</p>"), "widgets");
  await t.open("widgets");
  await t.caret("粘贴之前的一段", { where: "end" });
  await t.press("Enter");
  await saved(t);
  const body = async () => {
    const text = await t.read("widgets");
    return text.slice(text.indexOf("<main"), text.lastIndexOf("</main>")).replace(/ data-block-id="[^"]*"/g, "");
  };
  const was = await body();
  await paste(t, answer);
  const said = await toldKept(t);
  const done = await saved(t);
  const html = await body();
  t.check(done, "the Gallery document saved");
  answerChecks(t, "Gallery document", html, answer, "gallery");
  t.check(said.includes("有 1 张卡片转不了，已保留为代码块。"), "the document's page says so too", said);
  await drawnChecks(t, "Gallery document");
  await shot(t, "gallery");
  await t.combo("Control", "z");
  await saved(t);
  t.check((await body()).replace(/>\s+</g, "><") === was.replace(/>\s+</g, "><"), "Gallery document: one undo takes the whole paste away", (await body()).slice(0, 600));
}
