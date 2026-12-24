import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cardRegions, convertCard } from "../../../src/shared/visual/cards.mjs";
import { shownFrame, sourceFolder } from "./source-view.mjs";

// 可视化块 drawn by the kit (0.5.2, one look at a time since 0.5.4: scenarios/code-look.mjs; docs/render.md "Visual blocks",
// docs/components/code.md), on every page:
// visualLook  a Markdown page of four ```gallery blocks: each drawn in its frame after its code, no panel, no code; two of the same
//             class names each its own colour; their :root{} and body{} nothing of the page's; position: fixed held in its frame;
//             in the dark the --doc-* colours and the prefers-color-scheme rule they wrote follow; with 显示远程图片 off a picture
//             of the web not loaded; a Gallery document's visual block (a root figure.doc-figure framed as a card); the read-only
//             page (演示视图) the same, its </> showing the code in the card's place and the card again, copy beside it; the offline export of the
//             Markdown page opened in a browser: drawn there too, by its kit. With GALLERY_VISUAL_LOOK_SHOTS=<folder> pictures of
//             the Markdown page light and dark, the Gallery document's, the read-only page's code shown, the export, and the
//             picture of the web's stand-in with 显示远程图片 off light and dark (and of 卡片对话.md below).
//             The four cards of an AI answer the paste's unit is written on (tests/unit/fixtures/visual-cards/), converted as a paste
//             converts them (src/shared/visual/cards.mjs) into a Markdown page's ```gallery blocks: each drawn, nothing of them
//             taken out (no line under any), light and dark.
//             A picture of a path in a visual block (图.md, pics/dot.svg beside it): drawn through the folder's picture route the
//             page names (the server's script, server/page-pipeline.mjs picturesScript; no kit file names it), on the Markdown page
//             and its read-only page; its export names no address of the server's, the picture its alt words.

const SHOTS = process.env.GALLERY_VISUAL_LOOK_SHOTS ?? "";

const STAT = [
  "<style>",
  ".stat { display: flex; gap: 12px; }",
  ".stat > div { flex: 1; padding: 12px 16px; border-radius: 10px; background: color-mix(in srgb, var(--doc-text) 4%, transparent); }",
  ".stat b { display: block; font-size: 24px; color: var(--doc-success); }",
  ":root { --leak: 1; }",
  "body { font-size: 15px; }",
  "@media (prefers-color-scheme: dark) { .stat .dim { color: var(--doc-warning); } }",
  "</style>",
  "<div class=\"stat\" id=\"top\">",
  "  <div><b>18</b>完成</div>",
  "  <div><b>5</b>进行中</div>",
  "  <div class=\"dim\">暗时变色</div>",
  "</div>",
].join("\n");
const OTHER = "<style>.stat b { color: var(--doc-danger); }</style>\n<div class=\"stat\"><div><b>2</b>阻塞</div></div>";
const PINNED = "<style>.pin { position: fixed; top: 0; left: 0; width: 120px; height: 40px; background: var(--doc-accent); }</style>\n<div class=\"pin\">固定</div>\n<p>后面的字</p>";
const WEB = "<p>网上的图：</p>\n<img src=\"https://example.test/pic.png\" alt=\"网上的图\" width=\"80\" height=\"40\">";
const NOTE = `# 看板\n\n前文\n\n\`\`\`gallery\n${STAT}\n\`\`\`\n\n\`\`\`gallery\n${OTHER}\n\`\`\`\n\n\`\`\`gallery\n${PINNED}\n\`\`\`\n\n\`\`\`gallery\n${WEB}\n\`\`\`\n\n尾段\n`;
const FIGURE = "<figure class=\"doc-figure\"><h3>季度进度</h3><svg viewBox=\"0 0 300 20\" width=\"300\"><rect width=\"200\" height=\"16\" rx=\"8\" fill=\"var(--doc-series-1)\"/></svg><figcaption>三个季度的完成度</figcaption></figure>";
// The paste's cards converted: a Markdown page of their ```gallery blocks.
const CARDS_DIR = fileURLToPath(new URL("../../unit/fixtures/visual-cards/", import.meta.url));
const converted = fs.readdirSync(CARDS_DIR).sort().map((name) => {
  const written = fs.readFileSync(path.join(CARDS_DIR, name), "utf8");
  const region = cardRegions(written).find((each) => each.kind === "card");
  return region ? convertCard(written.slice(region.start, region.end)).html ?? "" : "";
}).filter(Boolean);
const CARDS = `# 卡片对话\n\n${converted.map((html) => "```gallery\n" + html + "\n```\n").join("\n")}`;
const DOT = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#2f80ed"/></svg>';
const PICTURED = "# 图\n\n```gallery\n<p><img src=\"pics/dot.svg\" alt=\"点\" width=\"40\" height=\"20\"></p>\n```\n";
// The picture of a path in a page's visual block: its address, whether it shows, its stand-in's words.
const pictureOf = (frame) => frame.evaluate(() => {
  const image = document.querySelector("main .doc-visual img");
  return { src: image?.getAttribute("src") ?? null, shown: Boolean(image?.complete && image.naturalWidth > 0), alt: document.querySelector("main .doc-visual .doc-visual-image--alt")?.textContent ?? null };
});
const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const GALLERY = [
  "<!doctype html>",
  "<html lang=\"zh-CN\">",
  "<head>",
  "<meta charset=\"utf-8\">",
  "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
  "<meta name=\"gallery:format\" content=\"1\">",
  "<title>卡片</title>",
  "</head>",
  "<body>",
  "<main class=\"doc-page\">",
  "  <header class=\"doc-header\"><h1 class=\"doc-title\">卡片</h1></header>",
  "  <p>前文</p>",
  `  <div class="doc-code doc-code--notitle" data-language="gallery"><div class="doc-code-title"></div><pre><code>${escapeHtml(FIGURE)}</code></pre></div>`,
  "  <p>尾段</p>",
  "</main>",
  "</body>",
  "</html>",
  "",
].join("\n");

// What a page shows of its visual blocks: per frame its number, its box, what is in it, the colours of its numbers, whether its
// code and panel show; and the page's own: its root's --leak, its body's font size and background, the colours of the kit's
// --doc-success, --doc-danger, --doc-warning there.
const looks = (frame) => frame.evaluate(() => {
  const colour = (value) => {
    const probe = document.createElement("span");
    probe.style.color = value;
    document.body.append(probe);
    const said = getComputedStyle(probe).color;
    probe.remove();
    return said;
  };
  const blocks = [...document.querySelectorAll("main .doc-code[data-language='gallery']")];
  return {
    theme: document.documentElement.getAttribute("data-doc-effective-theme"),
    leak: getComputedStyle(document.documentElement).getPropertyValue("--leak").trim(),
    body: { size: getComputedStyle(document.body).fontSize, ground: getComputedStyle(document.body).backgroundColor },
    tokens: { success: colour("var(--doc-success)"), danger: colour("var(--doc-danger)"), warning: colour("var(--doc-warning)") },
    blocks: blocks.map((block) => {
      const box = block.querySelector(":scope > .doc-visual");
      const rect = box?.getBoundingClientRect();
      const pin = box?.querySelector(".pin")?.getBoundingClientRect();
      return {
        n: box?.getAttribute("data-doc-visual") ?? null,
        rect: rect ? [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] : null,
        dev: Boolean(box?.hasAttribute("data-doc-dev")),
        editable: box?.getAttribute("contenteditable") ?? null,
        numbers: [...(box?.querySelectorAll(".stat b") ?? [])].map((b) => getComputedStyle(b).color),
        dim: box?.querySelector(".dim") ? getComputedStyle(box.querySelector(".dim")).color : null,
        pin: pin ? [Math.round(pin.left), Math.round(pin.top), Math.round(pin.width)] : null,
        image: box?.querySelector("img")?.getAttribute("src") ?? null,
        written: box?.querySelector("img")?.getAttribute("data-ge-src") ?? null,
        stand: box?.querySelector(".doc-visual-image--off") ? { words: box.querySelector(".doc-visual-image--off").textContent, address: box.querySelector(".doc-visual-image--off").getAttribute("title") } : null,
        figure: box?.querySelector("figure") ? { title: box.querySelector("figure h3")?.textContent ?? "", border: getComputedStyle(box.querySelector("figure")).borderTopWidth, radius: getComputedStyle(box.querySelector("figure")).borderTopLeftRadius } : null,
        pre: getComputedStyle(block.querySelector(":scope > pre")).display,
        ground: getComputedStyle(block).backgroundColor,
        source: Boolean(block.querySelector(".doc-code-source")),
        copy: Boolean(block.querySelector(".doc-code-copy")),
      };
    }),
  };
});

const clear = (colour) => /^rgba\(0, 0, 0, 0\)$|^transparent$/.test(colour);
const inside = (inner, outer) => inner && outer && inner[0] >= outer[0] - 1 && inner[1] >= outer[1] - 1 && inner[0] + inner[2] <= outer[0] + outer[2] + 1;

async function shoot(t, page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, name) });
}

export async function visualLook(t, { openHome, waitFor, workbenchPost }) {
  const made = await sourceFolder(t, { openHome, workbenchPost }, "visual-look", { "看板.md": NOTE, "卡片.html": GALLERY, "卡片对话.md": CARDS, "图.md": PICTURED, "pics/dot.svg": DOT });
  await waitFor(t, () => made.idOf("看板.md"), 10000);
  const id = await made.idOf("看板.md");
  const card = await made.idOf("卡片.html");
  const open = async (name, check = (frame) => frame.evaluate(() => document.querySelectorAll("main .doc-visual").length > 0)) => {
    await made.click(name);
    const frame = await shownFrame(t, waitFor, await made.idOf(name));
    t.check(Boolean(frame), `${name} shows`);
    if (!frame) return null;
    // Drawn once near the window: every block of these short pages is.
    await waitFor(t, () => check(frame).catch(() => false), 8000);
    await t.sleep(300);
    return frame;
  };

  // The Markdown page, light.
  let frame = await open("看板.md", (frame) => frame.evaluate(() => document.querySelectorAll("main .doc-visual").length === 4 && Boolean(document.querySelector("main .doc-visual .stat b"))));
  if (!frame) return;
  let now = await looks(frame);
  const [stat, other, pinned, web] = now.blocks;
  t.check(now.blocks.length === 4 && now.blocks.every((block) => block.n && block.dev && block.editable === "false") && new Set(now.blocks.map((block) => block.n)).size === 4,
    "four visual blocks drawn, each in a frame of its own number (data-doc-dev, not editable)", JSON.stringify(now.blocks));
  t.check(now.blocks.every((block) => block.pre === "none" && clear(block.ground)), "only what they draw: no code, no panel", JSON.stringify(now.blocks.map(({ pre, ground }) => ({ pre, ground }))));
  t.check(stat.numbers.length === 2 && stat.numbers.every((colour) => colour === now.tokens.success) && other.numbers.length === 1 && other.numbers[0] === now.tokens.danger,
    "the same class names, each block its own colour (--doc-success, --doc-danger)", JSON.stringify({ stat: stat.numbers, other: other.numbers, tokens: now.tokens }));
  t.check(now.leak === "" && now.body.size !== "15px", "its :root{} and body{} nothing of the page's", JSON.stringify({ leak: now.leak, body: now.body }));
  t.check(inside(pinned.pin, pinned.rect), "position: fixed held in its frame", JSON.stringify({ pin: pinned.pin, frame: pinned.rect }));
  // (Once it fails to load, the editor's page shows its grey stand-in that says so, the address kept: folder-pictures.mjs.)
  t.check(web.image === "https://example.test/pic.png" || (web.written === "https://example.test/pic.png" && web.image.startsWith("data:")), "a picture of the web asked for while the folder shows them", JSON.stringify({ image: web.image?.slice(0, 60), written: web.written }));
  const lightDim = stat.dim;
  await shoot(t, t.page, "visual-markdown-light.png");

  // Its toolbar under the pointer: </> and copy, over its top right corner.
  t.check(now.blocks.every((block) => block.source && block.copy), "each with </> and copy", JSON.stringify(now.blocks.map(({ source, copy }) => ({ source, copy }))));
  const place = await (await frame.frameElement()).boundingBox();
  await t.page.mouse.move(place.x + stat.rect[0] + stat.rect[2] / 2, place.y + stat.rect[1] + stat.rect[3] / 2, { steps: 3 });
  await t.sleep(400);
  const bar = await frame.evaluate(() => {
    const block = document.querySelector("main .doc-code[data-language='gallery']");
    const tools = block.querySelector(".doc-code-tools");
    const rect = tools.getBoundingClientRect();
    const box = block.getBoundingClientRect();
    return { shown: getComputedStyle(tools).opacity === "1", right: Math.round(box.right - rect.right), top: Math.round(rect.top - box.top), language: getComputedStyle(block.querySelector(".doc-code-language")).display };
  });
  t.check(bar.shown && bar.right <= 8 && bar.top <= 10 && bar.language === "none", "under the pointer its toolbar over its top right corner, no language in it", JSON.stringify(bar));
  await shoot(t, t.page, "visual-markdown-hover.png");
  await t.page.mouse.move(5, 5);

  // Dark: the kit's colours and the rule of prefers-color-scheme its code wrote follow.
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await waitFor(t, async () => (await looks(frame)).theme === "dark", 5000);
  await t.sleep(300);
  now = await looks(frame);
  t.check(now.theme === "dark" && now.blocks[0].numbers.every((colour) => colour === now.tokens.success) && now.blocks[1].numbers[0] === now.tokens.danger && now.blocks[0].dim === now.tokens.warning && now.blocks[0].dim !== lightDim,
    "dark: the --doc-* colours and its prefers-color-scheme rule follow", JSON.stringify({ theme: now.theme, stat: now.blocks[0], tokens: now.tokens, lightDim }));
  await shoot(t, t.page, "visual-markdown-dark.png");
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);

  // A picture of a path: through the folder's picture route the page names, shown.
  const pictured = await made.idOf("图.md");
  const route = `/~${made.folder.id}/__gallery/folder/file/${pictured}?src=pics%2Fdot.svg`;
  const picture = await open("图.md", (frame) => pictureOf(frame).then((seen) => seen.shown));
  if (picture) {
    const seen = await pictureOf(picture);
    t.check(seen.src === route && seen.shown, "a picture of a path: through the folder's picture route the page names, shown", JSON.stringify({ seen, route }));
  }

  // A Gallery document's: a root figure.doc-figure framed as a card.
  const doc = await open("卡片.html");
  if (doc) {
    const seen = await looks(doc);
    const figure = seen.blocks[0]?.figure;
    t.check(seen.blocks.length === 1 && figure?.title === "季度进度" && figure.border === "1px" && figure.radius === "12px" && seen.blocks[0].pre === "none",
      "a Gallery document's visual block drawn, its root figure framed as a card", JSON.stringify(seen.blocks));
    await shoot(t, t.page, "visual-document-light.png");
  }

  // An AI answer's cards, as the paste converts them: each drawn, nothing of them taken out.
  const cards = await open("卡片对话.md", (frame) => frame.evaluate((count) => document.querySelectorAll("main .doc-visual").length === count && [...document.querySelectorAll("main .doc-visual")].every((box) => box.childElementCount > 0), converted.length));
  if (cards) {
    const drawn = await cards.evaluate(() => [...document.querySelectorAll("main .doc-visual")].map((box) => ({ height: Math.round(box.getBoundingClientRect().height), notes: box.parentElement.querySelectorAll(":scope > .doc-visual-note").length, pictures: box.querySelectorAll(".doc-visual-image").length })));
    t.check(converted.length === 4 && drawn.length === 4 && drawn.every((each) => each.height > 40 && each.notes === 0 && each.pictures === 0), "the paste's four cards drawn, nothing of them taken out", JSON.stringify(drawn));
    // Its pictures: its read-only page, every card of it (the page's whole length), light and dark.
    if (SHOTS) {
      const whole = await t.page.browser().newPage();
      try {
        await whole.setViewport({ width: 1100, height: 900 });
        await whole.goto(new URL(`/~${made.folder.id}/generated/${await made.idOf("卡片对话.md")}.html?present`, t.page.url()).href, { waitUntil: "load" });
        for (const scheme of ["light", "dark"]) {
          await whole.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
          await waitFor(t, () => whole.evaluate((scheme) => document.querySelectorAll("main .doc-visual > *").length > 0 && document.documentElement.getAttribute("data-doc-effective-theme") === scheme, scheme).catch(() => false), 10000);
          await whole.evaluate(() => globalThis.DocCode?.colorAll?.());
          await new Promise((resolve) => setTimeout(resolve, 300));
          await whole.screenshot({ path: path.join(SHOTS, `visual-cards-${scheme}.png`), fullPage: true });
        }
      } finally {
        await whole.close();
      }
    }
  }

  // The read-only page (演示视图): drawn the same; </> shows its code and hides it again; copy beside it.
  const reader = await t.page.browser().newPage();
  try {
    await reader.setViewport({ width: 1100, height: 900 });
    await reader.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await reader.goto(new URL(`/~${made.folder.id}/generated/${id}.html?present`, t.page.url()).href, { waitUntil: "load" });
    await waitFor(t, () => reader.evaluate(() => document.querySelectorAll("main .doc-visual").length === 4 && Boolean(document.querySelector("main .doc-visual .stat b"))).catch(() => false), 10000);
    const shown = await looks(reader);
    t.check(shown.blocks.length === 4 && shown.blocks.every((block) => block.pre === "none" && block.source && block.copy) && !(await reader.evaluate(() => document.documentElement.hasAttribute("data-ge-editing"))),
      "the read-only page: drawn, </> and copy on each", JSON.stringify(shown.blocks));
    const first = "main .doc-code[data-language='gallery']";
    await reader.hover(first);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await reader.click(`${first} .doc-code-source`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const opened = await reader.evaluate((first) => {
      const block = document.querySelector(first);
      const pre = block.querySelector(":scope > pre").getBoundingClientRect();
      return { look: block.getAttribute("data-doc-visual-look"), says: block.querySelector(".doc-code-source").getAttribute("aria-label"), pre: Math.round(pre.height), card: Boolean(block.querySelector(":scope > .doc-visual")), code: block.querySelector(":scope > pre").textContent.includes(".stat b") };
    }, first);
    t.check(opened.look === "source" && opened.says === "显示可视化卡片" && opened.pre > 100 && !opened.card && opened.code, "</>: its code in its card's place", JSON.stringify(opened));
    await shoot(t, reader, "visual-readonly-source.png");
    await reader.click(`${first} .doc-code-source`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const closed = await reader.evaluate((first) => ({ look: document.querySelector(first).getAttribute("data-doc-visual-look"), card: Boolean(document.querySelector(`${first} > .doc-visual > *`)), pre: getComputedStyle(document.querySelector(`${first} > pre`)).display }), first);
    t.check(closed.look === null && closed.card && closed.pre === "none", "again: its drawing alone", JSON.stringify(closed));
    await reader.goto(new URL(`/~${made.folder.id}/generated/${pictured}.html?present`, t.page.url()).href, { waitUntil: "load" });
    await waitFor(t, () => pictureOf(reader).then((seen) => seen.shown).catch(() => false), 10000);
    const seen = await pictureOf(reader);
    t.check(seen.src === route && seen.shown, "the read-only page: its picture of a path shown the same", JSON.stringify({ seen, route }));
  } finally {
    await reader.close();
  }

  // The offline export of the Markdown page: no drawing in the file, drawn by its kit once open.
  const exportOf = (doc) => t.page.evaluate(async ({ folder, doc }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/transfer/export`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ slug: doc, options: { format: "html", content: "everything", subpages: false, folders: false, paper: "A4", scale: 1 } }) });
    return { status: response.status, text: await response.text() };
  }, { folder: made.folder.id, doc });
  const exported = await exportOf(id);
  const body = /<main[\s\S]*<\/main>/.exec(exported.text)?.[0] ?? "";
  t.check(exported.status === 200 && (body.match(/data-language="gallery"/g) ?? []).length === 4 && !/doc-visual|doc-code-source/.test(body), "the export holds the code, no drawing", `${exported.status} ${body.slice(0, 400)}`);
  const offline = await t.page.browser().newPage();
  try {
    await offline.setViewport({ width: 1100, height: 900 });
    await offline.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await offline.setContent(exported.text, { waitUntil: "load" });
    await waitFor(t, () => offline.evaluate(() => document.querySelectorAll("main .doc-visual").length === 4 && Boolean(document.querySelector("main .doc-visual .stat b"))).catch(() => false), 10000);
    const drawn = await looks(offline);
    t.check(drawn.blocks.length === 4 && drawn.blocks[0].numbers.every((colour) => colour === drawn.tokens.success) && drawn.blocks[1].numbers[0] === drawn.tokens.danger && drawn.blocks.every((block) => block.pre === "none"),
      "opened in a browser: the export's kit draws them", JSON.stringify(drawn.blocks));
    await shoot(t, offline, "visual-export-light.png");
  } finally {
    await offline.close();
  }
  // The export of the page with a picture of a path: no address of the server's in it, the picture its alt words.
  const withPicture = await exportOf(pictured);
  const apart = await t.page.browser().newPage();
  try {
    await apart.setContent(withPicture.text, { waitUntil: "load" });
    await waitFor(t, () => apart.evaluate(() => Boolean(document.querySelector("main .doc-visual > *"))).catch(() => false), 10000);
    const away = await pictureOf(apart);
    t.check(withPicture.status === 200 && !withPicture.text.includes("/__gallery/") && away.src === null && away.alt === "点", "its export: no address of the server's, the picture of a path its alt words", JSON.stringify({ status: withPicture.status, away }));
  } finally {
    await apart.close();
  }

  // 显示远程图片 off: the picture of the web not loaded (the page's main says so; the cleaning draws none of it).
  const set = await t.page.evaluate(async (folder) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch(`/~${folder}/__gallery/folder/settings`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ remoteImages: false }) });
    return response.status;
  }, made.folder.id);
  t.check(set === 200, "显示远程图片 off", String(set));
  await open("卡片.html");
  frame = await open("看板.md", (frame) => frame.evaluate(() => document.querySelector("main")?.hasAttribute("data-ge-remote-off") && document.querySelectorAll("main .doc-visual").length === 4));
  if (frame) {
    const off = await looks(frame);
    const { image, stand } = off.blocks[3] ?? {};
    t.check(!/^https?:/.test(image ?? "") && stand?.words === "网上的图" && stand.address === "https://example.test/pic.png", "the picture of the web not loaded: its alt words in its place, its address under the pointer", JSON.stringify({ image, stand, card }));
    if (SHOTS) {
      // (The page's word that the folder's settings changed, 6 seconds, gone first.)
      await new Promise((resolve) => setTimeout(resolve, 6500));
      await shoot(t, t.page, "visual-remote-off-light.png");
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
      await waitFor(t, async () => (await looks(frame)).theme === "dark", 5000);
      await shoot(t, t.page, "visual-remote-off-dark.png");
      await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    }
  }
  // The picture of the web the page asked for while the folder showed them (example.test answers nothing): the network's word on it
  // alone, any other error the page's.
  for (const text of t.takeErrors().filter((text) => !/^Failed to load resource: net::ERR_/.test(text))) t.check(false, "no page errors", text);
}
