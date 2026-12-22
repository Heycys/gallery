import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The three round trips of a disclosure (0.5.2, notes 6.5, the plan's 4.1; docs/folders.md "Converting" and "The page" *A
// disclosure*), through the server and the page: the sample of 2.3 (评测明细: a table and a titled code block in it, 结论 after it)
// and one in a 提示块.
// markdownRoundtrip052  转换为 › Gallery 文档 (the folder's convert) of the .md: nothing lost, asked nothing; the Gallery document's
//                       disclosure holds the table and the titled code, 结论 outside; converted back: the same bytes. The Gallery
//                       document exported as Markdown (the transfer's markdown, 导出 and 复制页面内容's) and opened as a .md: its
//                       disclosure an editable one (no read-only block), its table and its titled code in it, 结论 outside and shown
//                       with it closed. Copied and pasted on the pages (the page's own copy of the selected block, the paste's
//                       handler): the .md's disclosure pasted on another .md is the same lines; on the Gallery document the editor's
//                       disclosure, its table and code in it; the Gallery document's pasted on a .md the same lines.

const FOLD = [
  "<details><summary>评测明细</summary>",
  "",
  "| 模型 | 分数 |",
  "| --- | --- |",
  "| A | 91 |",
  "",
  '```python title="demo.py"',
  'print("hello")',
  "```",
  "",
  "</details>",
].join("\n");
const NOTE = `# 报告\n\n${FOLD}\n\n结论：A 更好。\n\n> [!WARNING]\n> <details><summary>提示里</summary>\n>\n> 里面的字。\n>\n> </details>\n`;
const PASTE = "# 粘贴\n\n开头。\n";

export async function markdownRoundtrip052(t, { openHome, waitFor, workbenchPost }) {
  const { page } = t;
  const root = path.join(t.root, "roundtrip");
  await fs.mkdir(root, { recursive: true });
  const files = { "评测.md": NOTE, "转换.md": NOTE, "粘贴.md": PASTE };
  for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(root, name), text);
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const post = (route, body) => page.evaluate(async ({ folder, route, body }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
    return { status: response.status, ...(await response.json().catch(() => ({}))) };
  }, { folder: folder.id, route, body });
  const idOf = (name) => page.evaluate(async ({ folder, name }) => (await (await fetch(`/~${folder}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, { folder: folder.id, name });
  const open = async (name) => {
    await waitFor(t, async () => Boolean(await idOf(name)), 10000);
    await page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${await idOf(name)}.html`, { waitUntil: "load" });
    await t.ready();
  };
  const read = (name) => fs.readFile(path.join(root, name), "utf8");
  // The page's disclosures: title, open, whether its content shows, its table, its code's title, a read-only block anywhere, 结论 shown.
  const shown = () => page.evaluate(() => {
    const visible = (node) => Boolean(node) && node.getClientRects().length > 0 && node.getBoundingClientRect().height > 0;
    const conclusion = [...document.querySelectorAll("main p")].find((node) => node.textContent.startsWith("结论"));
    return {
      raw: document.querySelectorAll("main .doc-md-raw").length,
      conclusion: Boolean(conclusion) && !conclusion.closest("details") && visible(conclusion),
      details: [...document.querySelectorAll("main details.doc-details")].map((node) => ({
        title: node.querySelector(":scope > summary .doc-details-summary-label")?.textContent ?? null,
        open: node.open,
        table: Boolean(node.querySelector(".doc-details-content table")),
        code: node.querySelector(".doc-details-content .doc-code > .doc-code-title")?.textContent ?? null,
        inCallout: Boolean(node.closest(".doc-callout")),
      })),
    };
  });
  const sampleShown = (now) => now.raw === 0 && now.conclusion && now.details.length === 2 && now.details[0].title === "评测明细" && !now.details[0].open && now.details[0].table
    && now.details[0].code === "demo.py" && now.details[1].title === "提示里" && now.details[1].inCallout;

  // ---------- 2: converted and converted back ----------
  const there = await post("folder/convert", { slug: await idOf("转换.md"), to: "gallery-html" });
  t.check(there.ok && !there.ask && there.lossless !== false, "转换为 Gallery 文档: nothing lost, asked nothing", JSON.stringify(there).slice(0, 400));
  const html = await read("转换.html").catch(() => "");
  t.check(/<details class="doc-details"[^>]*><summary><span class="doc-details-summary-label">评测明细<\/span><\/summary><div class="doc-details-content">/.test(html.replace(/>\s+</g, "><"))
    && /<div class="doc-details-content">[\s\S]*<table[\s\S]*demo\.py[\s\S]*<\/details>[\s\S]*结论：A 更好。/.test(html) && !html.includes("doc-md-raw"),
  "the Gallery document: its disclosure holding the table and the titled code, 结论 after it, no read-only block", html.slice(html.indexOf("<main"), html.indexOf("</main>")).slice(0, 1500));
  await open("转换.html");
  let now = await shown();
  t.check(sampleShown(now), "the Gallery document's page: the disclosure closed, its table and titled code, the one in the 提示块, 结论 outside and shown", JSON.stringify(now));
  const back = await post("folder/convert", { slug: await idOf("转换.html"), to: "markdown" });
  t.check(back.ok && !back.ask, "converted back into Markdown: asked nothing", JSON.stringify(back).slice(0, 400));
  t.check((await read("转换.md").catch(() => "")) === NOTE, "the same bytes", JSON.stringify(await read("转换.md").catch(() => "")));

  // ---------- 1: a Gallery document exported as Markdown, opened ----------
  t.check((await post("folder/convert", { slug: await idOf("转换.md"), to: "gallery-html" })).ok, "converted once more, for the export");
  const exported = await post("transfer/markdown", { slug: await idOf("转换.html") });
  t.check(exported.ok && typeof exported.text === "string", "its Markdown", JSON.stringify(exported).slice(0, 300));
  await fs.writeFile(path.join(root, "导出.md"), exported.text ?? "");
  t.check((exported.text ?? "").includes(`${FOLD}\n\n结论：A 更好。`), "its disclosure as GitHub's <details>, blank lines around its blocks", JSON.stringify(exported.text));
  await openHome(t);
  await open("导出.md");
  now = await shown();
  t.check(sampleShown(now), "opened as a .md: an editable disclosure, its table and titled code in it, 结论 outside and shown with it closed", JSON.stringify(now));

  // ---------- 3: copied and pasted ----------
  // The disclosure whose title is `title` selected (the caret in its title, Esc), copied by the page's own copy.
  const copy = async (title) => {
    await t.caret(title);
    await t.press("Escape");
    await t.sleep(200);
    const picked = await page.evaluate((title) => window.__gallerySelected().map((node) => (node.matches("details") ? `details:${node.querySelector(".doc-details-summary-label")?.textContent}` : node.localName)), title);
    t.check(picked.length === 1 && picked[0] === `details:${title}`, `${title}: the disclosure selected`, JSON.stringify(picked));
    return page.evaluate(() => {
      const transfer = new DataTransfer();
      document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: transfer, bubbles: true, cancelable: true }));
      return Object.fromEntries([...transfer.types].map((type) => [type, transfer.getData(type)]));
    });
  };
  // Pasted after the paragraph `after` (Enter at its end).
  const paste = async (after, types) => {
    await t.caret(after, { where: "end" });
    await t.press("Enter");
    await page.evaluate((types) => {
      const transfer = new DataTransfer();
      for (const [type, value] of Object.entries(types)) transfer.setData(type, value);
      document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
    }, types);
    await t.settle();
  };
  await openHome(t);
  await open("评测.md");
  const fromMarkdown = await copy("评测明细");
  t.check(Boolean(fromMarkdown["application/x-gallery-blocks"]), "the .md's disclosure copied as the page's own", Object.keys(fromMarkdown).join());
  t.check(fromMarkdown["text/plain"] === FOLD, "its Markdown: the same lines", JSON.stringify(fromMarkdown["text/plain"]));
  await openHome(t);
  await open("粘贴.md");
  await paste("开头。", fromMarkdown);
  t.check((await read("粘贴.md")) === `${PASTE}\n${FOLD}\n`, "pasted on another .md: the same lines", JSON.stringify(await read("粘贴.md")));
  now = await shown();
  t.check(now.raw === 0 && now.details.length === 1 && now.details[0].table && now.details[0].code === "demo.py", "the page: the disclosure, its table and code", JSON.stringify(now));

  // The .md's pasted on the Gallery document, after 结论.
  await openHome(t);
  await open("转换.html");
  await paste("结论：A 更好。", fromMarkdown);
  const pastedHtml = (await read("转换.html")).replace(/>\s+</g, "><");
  const tail = pastedHtml.slice(pastedHtml.indexOf("结论：A 更好。"));
  t.check(/^结论：A 更好。<\/p><details class="doc-details"[^>]*><summary><span class="doc-details-summary-label">评测明细<\/span><\/summary><div class="doc-details-content">.*<table.*demo\.py.*<\/div><\/details>/.test(tail),
    "pasted on the Gallery document: the editor's disclosure, its table and titled code in it, after 结论", tail.slice(0, 1200));

  // The Gallery document's pasted on a .md.
  const fromGallery = await copy("评测明细");
  await openHome(t);
  await open("粘贴.md");
  await paste("开头。", fromGallery);
  t.check((await read("粘贴.md")) === `${PASTE}\n${FOLD}\n\n${FOLD}\n`, "the Gallery document's pasted on a .md: the same lines", JSON.stringify(await read("粘贴.md")));
  t.check((await page.evaluate(() => document.querySelectorAll(".ge-conflict").length)) === 0, "no card");
}
