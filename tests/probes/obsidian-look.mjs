// Usage: node --max-old-space-size=2048 tests/probes/obsidian-look.mjs [--out <file.json>] [--compare <earlier.json>] [--expect now|target]
//          [--only measure,writings,bytes] [--reuse <earlier.json>] [--shots <folder>] [--keep]
//
// The gauge of the Obsidian alignment (an Obsidian vault shown as Gallery shows it, drawn against what Obsidian draws): what a
// segment of that work measures before and after, in one place. Not part of kit:check; writes nothing outside a temporary folder
// (and Vite's cache folder under node_modules/.cache/vite-test/, taken away after; and the checkout's generated public/kit/, made
// unless GALLERY_TEST_KIT_BUILT is set) except --out and --shots, which are asked for.
//
// The vault is made in a temporary folder from tests/fixtures/obsidian-look/vault/ (a `.obsidian` folder at its root, so the folder is
// an Obsidian one: dialect `obsidian`), with two 120 × 80 pictures made here (`pic.png` and `附件/pic.png`); an isolated server (a
// Vite as `npm run dev:local` runs it, on a port of GALLERY_TEST_PORTS or one the OS gives, its four roots in the temporary folder)
// and an installed Chrome driven by puppeteer-core (1280 × 900, scale 1, light and dark) as tests/probes/data-columns.mjs does.
// Three parts (--only picks):
//   measure   the pages `对齐样例.md` (each kind of writing once) and `复量样例.md` (fifteen callouts, a long title, a folded one…)
//             opened light and dark, and what the browser computes (getComputedStyle, getBoundingClientRect) written under the
//             number of the row of the alignment table it answers (A1 the body's size, C16 a callout's box, E1 a link's colour…): the
//             page's own words, so that a row is read against Obsidian's number of the same row; where its links to a block and to a
//             heading under a heading lead (E9, E10: the runtime's resolve, the block by its tag and words); its embeds of a note and of a
//             section shown opened (E14: the box, its title, its button, the note's words in it); then the callouts' narrow column
//             (520 wide: what a long title does to the icon), a link hovered, and the vault's settings the folder answers with (K1)
//   writings  tests/fixtures/obsidian-look/render-cases.mjs: short writings given to the Markdown view in the folder's dialect and
//             what each is drawn as (the page's tags, without Gallery's own ids), and a file moved as the folder's rename moves it
//             (L1–L3). No browser
//   bytes     the vault's files hashed before and after: only opened; each foldable callout's arrow clicked twice; the caret put
//             into eight kinds of block and moved right and left with nothing typed. A file of the vault that changes is a
//             failure (J1–J4); the CRLF and byte order mark file is one of them
// tests/fixtures/obsidian-look/baseline.json holds, for each row it has, what Gallery drew when the gauge was made (`now`) and what
// Obsidian draws (`target`), and the run says for each key of those whether the page agrees (geometry within 0.5 px, a colour
// within 1 per channel or, in oklch, 0.001 in L and C and 0.5 in H, a weight, an opacity and a count to the digit): `--expect now`
// exits 1 on a `now` that no longer holds (the first check, on the code the gauge was made for), `--expect target` on a `target`
// not reached. --compare <earlier.json> lists the keys whose value differs from an earlier run's, and the writings drawn
// otherwise: the segment's before and after.
// --reuse <earlier.json> measures nothing: the earlier run's rows and writings are judged again against baseline.json (a baseline written
// or changed, no browser).
// --shots <folder> puts a picture of each page, each scheme and each of the fifteen callouts in the folder.
import "../unit/workspace-env.mjs";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import puppeteer from "puppeteer-core";
import { findBrowser } from "../../src/transfer/browser.mjs";
import { projectRoot, viteConfigFile } from "../../src/shared/paths.mjs";
import { view } from "../../src/formats/markdown/index.mjs";
import { movesOf, relinkMarkdown } from "../../src/server/folder-relink.mjs";
import { RELINK, WRITINGS } from "../fixtures/obsidian-look/render-cases.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(here, "..", "fixtures", "obsidian-look");
const flag = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const OUT = flag("--out", null);
const COMPARE = flag("--compare", null);
const EXPECT = flag("--expect", null);
const SHOTS = flag("--shots", null);
const KEEP = process.argv.includes("--keep");
const REUSE = flag("--reuse", null);
const ONLY = new Set(String(flag("--only", "measure,writings,bytes")).split(",").map((each) => each.trim()).filter(Boolean));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.error("[probe]", ...args);
const SAMPLE = "对齐样例.md";
const RECHECK = "复量样例.md";
const SCHEMES = ["light", "dark"];

// ---------------------------------------------------------------------------------------------------------------------------
// The vault.

// A 120 × 80 picture of one colour.
function png(width, height, [r, g, b]) {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function makeVault(vault) {
  await fs.cp(path.join(FIXTURES, "vault"), vault, { recursive: true });
  await fs.mkdir(path.join(vault, "附件"), { recursive: true });
  await fs.writeFile(path.join(vault, "附件", "pic.png"), png(120, 80, [80, 140, 220]));
  await fs.writeFile(path.join(vault, "pic.png"), png(120, 80, [220, 140, 80]));
  // The one file of CRLF lines and a byte order mark: kept byte for byte by git (.gitattributes), and checked to be such here.
  const crlf = await fs.readFile(path.join(vault, "CRLF带BOM.md"));
  if (crlf[0] !== 0xef || crlf[1] !== 0xbb || crlf[2] !== 0xbf || !crlf.includes(Buffer.from("\r\n"))) throw new Error("CRLF带BOM.md lost its byte order mark or its CRLF lines: the checkout changed it");
}

async function hashDir(dir) {
  const out = {};
  const walk = async (current) => {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(file);
      else {
        const [buffer, stat] = [await fs.readFile(file), await fs.stat(file)];
        out[path.relative(dir, file).replaceAll("\\", "/")] = { sha: crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16), size: buffer.length, mtime: stat.mtimeMs };
      }
    }
  };
  await walk(dir);
  return out;
}

function changesBetween(before, after) {
  const changes = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!before[key]) changes.push(`added ${key}`);
    else if (!after[key]) changes.push(`removed ${key}`);
    else if (before[key].sha !== after[key].sha) changes.push(`bytes ${key}`);
    else if (before[key].mtime !== after[key].mtime) changes.push(`mtime-only ${key}`);
  }
  return changes;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The server and the browser.

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "gallery-obsidian-look-"));
const dirs = {
  data: path.join(temporary, "data"), home: path.join(temporary, "home"), assets: path.join(temporary, "assets"), trash: path.join(temporary, "trash"), tmp: path.join(temporary, "tmp"),
  vault: path.join(temporary, "vault"), cache: path.join(projectRoot, "node_modules", ".cache", "vite-test", path.basename(temporary)),
};

async function freePort() {
  const range = /^(\d+)-(\d+)$/.exec(process.env.GALLERY_TEST_PORTS ?? "");
  const listenOn = (port) => new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => {
      const { port: given } = server.address();
      server.close(() => resolve(given));
    });
  });
  if (!range) return listenOn(0);
  for (let port = Number(range[1]); port <= Number(range[2]); port++) if ((await listenOn(port)) !== null) return port;
  throw new Error(`No free port in GALLERY_TEST_PORTS (${process.env.GALLERY_TEST_PORTS})`);
}

// Ends a process and what it started: the server (a Vite and its workers), the browser.
function endTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill();
}

async function startServer() {
  const port = await freePort();
  const env = {
    ...process.env, TEMP: dirs.tmp, TMP: dirs.tmp, TMPDIR: dirs.tmp, GALLERY_DATA_DIR: dirs.data, GALLERY_DEFAULT_WORKSPACE: dirs.home, GALLERY_ASSETS_DIR: dirs.assets, GALLERY_SYSTEM_TRASH: dirs.trash,
    GALLERY_NO_BROWSER: "1", GALLERY_NO_SYSTEM_OPEN: "1", GALLERY_NO_PACKS: "1", GALLERY_NO_DEFAULT_HOME: "1", GALLERY_NO_WELCOME: "1", GALLERY_NO_UPDATE_CHECK: "1", GALLERY_LANGUAGE: "zh", NODE_DISABLE_COMPILE_CACHE: "1", GALLERY_VITE_CACHE_DIR: dirs.cache,
  };
  const child = spawn(process.execPath, ["--max-old-space-size=2048", path.join(projectRoot, "node_modules", "vite", "bin", "vite.js"), "--config", viteConfigFile, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: projectRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  const output = [];
  child.stdout.on("data", (chunk) => output.push(String(chunk)));
  child.stderr.on("data", (chunk) => output.push(String(chunk)));
  for (let tries = 0; ; tries++) {
    if (await fetch(`http://127.0.0.1:${port}/`).then((response) => response.ok, () => false)) break;
    if (child.exitCode !== null || tries > 600) {
      endTree(child);
      throw new Error(`The server did not start:\n${output.join("")}`);
    }
    await sleep(200);
  }
  const origin = `http://127.0.0.1:${port}`;
  const info = await (await fetch(`${origin}/__gallery/workspace/info`)).json();
  return {
    port, origin, child, output,
    post: (route, body) => fetch(`${origin}/__gallery/workspace/${route}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Gallery-Token": info.token }, body: JSON.stringify(body) }).then((response) => response.json()),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// What a page is asked (run in the page). Each answers rows of the alignment table; a value is what the browser computes, as text
// ("16px", "rgb(45, 45, 45)", "oklch(…)") or a count or a flag, under the name of the thing (`h2.marginTop`, `custom.iconMask`).

function measurePage(which) {
  const round = (number) => Math.round(number * 100) / 100;
  const camel = (property) => property.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  const style = (element, properties, pseudo = null) => {
    if (!element) return null;
    const computed = getComputedStyle(element, pseudo);
    return Object.fromEntries(properties.map((property) => [camel(property), computed.getPropertyValue(property)]));
  };
  const rect = (element) => {
    const box = element.getBoundingClientRect();
    return { x: round(box.x), y: round(box.y + scrollY), w: round(box.width), h: round(box.height) };
  };
  // A short name for a long value (the mask of an icon): the same text gives the same name.
  const hashOf = (text) => {
    let hash = 5381;
    for (let index = 0; index < text.length; index++) hash = ((hash * 33) ^ text.charCodeAt(index)) >>> 0;
    return hash.toString(16);
  };
  const page = document.querySelector(".doc-page");
  const out = {};
  const textOf = (element) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const withText = (selector, text, scope = document) => [...scope.querySelectorAll(selector)].find((element) => textOf(element).includes(text)) ?? null;
  const kindOf = (element) => (element ? `${element.tagName.toLowerCase()}${element.hasAttribute("data-md-callout") ? `[callout=${element.getAttribute("data-md-callout")}]` : ""}` : null);

  // A callout (a quote of its type: its title row first, its blocks after it): its box, its title, its icon, its fold
  // button (the kit's: its width, the room after it, its chevron's turn), its words. `null` when there is none. The title's
  // box is its row's words' (the row less the room under it, padding before the first block, as the content's padding was).
  const callout = (details) => {
    if (!details) return null;
    const summary = details.querySelector(":scope > .doc-md-callout-title");
    const label = summary?.querySelector(".doc-md-callout-label");
    const box = rect(details);
    const kids = [...details.children].filter((child) => child !== summary);
    const first = kids[0];
    const last = kids.at(-1);
    const labelBox = label ? rect(label) : null;
    const rowBox = summary ? rect(summary) : null;
    const under = summary ? parseFloat(getComputedStyle(summary).paddingBottom) || 0 : 0;
    const summaryBox = rowBox && { ...rowBox, h: round(rowBox.h - under) };
    const icon = summary ? getComputedStyle(summary, "::before") : null;
    const mask = icon?.getPropertyValue("mask-image") ?? "none";
    const button = summary?.querySelector(":scope > .doc-md-callout-fold");
    const buttonStyle = button ? getComputedStyle(button) : null;
    const chevron = button ? getComputedStyle(button, "::before") : null;
    const open = !details.hasAttribute("data-md-folded");
    // (Folded, its blocks have no box: no distance to them.)
    const shown = first && first.getClientRects().length > 0 ? first : null;
    const bits = {
      type: details.getAttribute("data-md-callout"), fold: details.getAttribute("data-md-fold"), open,
      labelText: textOf(label), labelDefault: label?.getAttribute("data-md-default") ?? null, shownDefault: label && !label.textContent ? getComputedStyle(label, "::before").content : null,
      ...style(details, ["margin-top", "margin-bottom", "padding-top", "padding-right", "padding-bottom", "padding-left", "border-top-left-radius", "border-left-width", "background-color"]),
      height: box.h,
      titleFontSize: style(summary, ["font-size"])?.fontSize, titleFontWeight: style(summary, ["font-weight"])?.fontWeight, titleLineHeight: style(summary, ["line-height"])?.lineHeight, titleColor: style(summary, ["color"])?.color,
      titleGap: style(summary, ["gap"])?.gap, titleAlign: style(summary, ["align-items"])?.alignItems,
      labelRelX: labelBox ? round(labelBox.x - box.x) : null, labelRelY: labelBox ? round(labelBox.y - box.y) : null,
      iconWidth: icon?.width ?? null, iconHeight: icon?.height ?? null, iconRelX: summaryBox ? round(summaryBox.x - box.x) : null, iconRelY: summaryBox ? round(summaryBox.y - box.y) : null,
      iconBackground: icon?.backgroundColor ?? null, iconMask: mask === "none" ? "none" : `image:${hashOf(mask)}`,
      foldWidth: buttonStyle?.width ?? null, foldHeight: buttonStyle?.height ?? null,
      foldPaddingRight: buttonStyle ? `${(parseFloat(buttonStyle.paddingRight) || 0) + (parseFloat(buttonStyle.marginRight) || 0)}px` : null, foldTransform: chevron?.transform ?? null,
      contentDisplay: first ? style(first, ["display"]).display : null, contentPaddingTop: summary && kids.length ? `${under}px` : null,
      titleToFirstLine: shown && summaryBox ? round(rect(shown).y - (summaryBox.y + summaryBox.h)) : null, firstRelY: shown ? round(rect(shown).y - box.y) : null,
      lastToBottom: shown && last ? round(box.y + box.h - (rect(last).y + rect(last).h)) : null,
      paragraphMarginBottom: first ? style(first, ["margin-bottom"]).marginBottom : null, paragraphLineHeight: first ? style(first, ["line-height"]).lineHeight : null,
    };
    return bits;
  };

  // The rows both pages answer the same way: the page itself.
  out.A12 = { pageBackground: getComputedStyle(document.body).backgroundColor, htmlBackground: getComputedStyle(document.documentElement).backgroundColor };

  if (which === "sample") {
    const paragraphs = [...page.querySelectorAll(":scope > p")];
    const body = paragraphs[0];
    out.A1 = style(body, ["font-size", "font-weight", "line-height"]);
    out.A2 = style(body, ["color"]);
    out.A3 = style(body, ["margin-bottom"]);
    out.A4 = { width: rect(body).w };
    out.A6 = { fontWeight: style(page.querySelector("p strong"), ["font-weight"])?.fontWeight ?? null };
    out.A7 = {};
    out.A8 = {};
    out.A9 = {};
    for (let level = 1; level <= 6; level++) {
      const heading = page.querySelector(`:scope > h${level}`);
      out.A7[`h${level}`] = style(heading, ["font-size", "font-weight", "line-height"]);
      out.A8[`h${level}`] = style(heading, ["margin-top", "margin-bottom"]);
      out.A9[`h${level}`] = style(heading, ["letter-spacing"]);
    }
    out.A11 = { h6Color: style(page.querySelector(":scope > h6"), ["color"])?.color ?? null };
    const broken = withText(":scope > p", "段内换行的第一行", page);
    out.A13 = { brCount: broken ? broken.querySelectorAll("br").length : null };

    // Quotes.
    const quote = page.querySelector(":scope > blockquote:not([data-md-alert], [data-md-callout])");
    out.B1 = style(quote, ["border-left-width", "border-left-style", "border-left-color"]);
    out.B2 = style(quote, ["padding-top", "padding-bottom", "padding-left"]);
    out.B3 = style(quote, ["color"]);
    out.B4 = style(quote, ["margin-top", "margin-bottom"]);
    out.B5 = style(quote?.querySelector(":scope > p"), ["margin-bottom"]);
    out.B6 = style(quote?.querySelector(":scope > blockquote"), ["margin-top", "margin-bottom", "border-left-width"]);

    // Callouts of the page, by the words of their titles. What a reader of the title sees (the label, its default) and what the
    // fold marker makes of the box.
    const by = (text) => callout(withText("blockquote[data-md-callout]", text));
    const byType = (type) => callout([...document.querySelectorAll("blockquote[data-md-callout]")].find((details) => details.getAttribute("data-md-callout") === type) ?? null);
    out.C8 = { custom: by("未知类型"), badTypeTwo: byType("bad-type-two"), note: by("空标题") };
    out.C9 = { wide: by("带元数据") };
    out.C10 = { badTypeTwo: byType("bad-type-two") };
    out.C11 = { closed: by("折叠收起"), opened: by("折叠展开"), plain: by("大写类型") };
    out.C26 = { titleOnly: byType("abstract") };
    const outer = withText("blockquote[data-md-callout]", "外层");
    const outerBits = callout(outer);
    out.C29 = { outer: outerBits, inner: callout(outer?.querySelector("blockquote[data-md-callout]") ?? null) };
    // Between two paragraphs of a callout (the outer one's words and what is nested in it): the gap and the line of the words.
    out.C28 = { outer: outerBits && { paragraphMarginBottom: outerBits.paragraphMarginBottom, paragraphLineHeight: outerBits.paragraphLineHeight } };
    out.C30 = { long: by("长标题，带有") };
    const block = (text) => {
      const element = [...page.children].find((child) => textOf(child).includes(text)) ?? null;
      return { kind: kindOf(element), text: textOf(element).slice(0, 40) };
    };
    out.C36 = { block: block("带空格的类型") };
    out.C37 = { block: block("头下面是分隔线") };
    out.C15 = { labelText: textOf(withText("blockquote[data-md-callout] .doc-md-callout-label", "标题末尾块 id")) };

    // The words the page shows of the Obsidian-only forms (whether the writing is still on the page as typed).
    const all = page.innerText;
    out.visible = Object.fromEntries(["==高亮==", "#标签", "#嵌套/标签", "%%这是注释%%", "^para1", "^blockid2", "^[行内脚注内容]", "[^nope]", "块注释", "HTML 注释", "^cid", "[/]", "[?]", "$5$5", "|60", "|wide", "==🔴红色高亮==", "~波浪~", "===三个等号===", "<small>", "[[ ]]"].map((key) => [key, all.includes(key)]));
    out.D1 = { visible: out.visible["==高亮=="], markElements: page.querySelectorAll("mark, .doc-highlight-yellow").length };
    out.D4 = { visibleTag: out.visible["#标签"], visibleNested: out.visible["#嵌套/标签"] };
    // (S6: a vault's #tags Obsidian's pill: how many, their words, and the first one's look.)
    const tags = [...page.querySelectorAll('.doc-md-atom[data-md-kind="tag"]')];
    out.D4.tagCount = tags.length;
    out.D4.tagWords = tags.map((each) => each.textContent).join(" ");
    out.D4.tag = style(tags[0] ?? null, ["color", "background-color", "font-size", "line-height", "padding-top", "padding-left", "border-top-left-radius", "text-decoration-line", "border-top-width", "font-weight"]);
    out.D6 = { strikeCount: page.querySelectorAll("s, del").length };
    out.D11 = { visible: out.visible["==🔴红色高亮=="], markElements: page.querySelectorAll("mark, .doc-highlight-yellow").length };
    // (S12: a vault's inline HTML drawn as Obsidian's reading view draws it, each case by the innermost element of exactly its
    // words: before S12 the read-only atom of plain words, after it the element within; a style kept to its colour and fill.)
    const innermost = (text) => [...page.querySelectorAll("p *")].filter((element) => textOf(element) === text).at(-1) ?? null;
    const inlineHtml = (text, properties) => style(innermost(text), properties);
    out.D16 = {
      fontElement: page.querySelectorAll("font").length, smallElement: page.querySelectorAll("small").length, smallVisible: out.visible["<small>"],
      small: inlineHtml("小字", ["font-size"]), big: inlineHtml("大字", ["font-size"]), var: inlineHtml("变量", ["font-style"]),
      samp: inlineHtml("样例", ["font-family"]), tt: inlineHtml("打字机", ["font-family"]),
      font: inlineHtml("红字", ["color"]), span: inlineHtml("带样式", ["color"]), both: inlineHtml("两项", ["color", "background-color"]),
      unsafe: inlineHtml("危险", ["color", "position", "background-image"]),
      handlers: [...page.querySelectorAll("*")].filter((element) => [...element.attributes].some((attribute) => attribute.name.startsWith("on"))).length,
    };
    out.H1 = { commentVisible: out.visible["%%这是注释%%"], blockCommentVisible: out.visible["块注释"] };
    // (S4: a vault's comments shown faint, as Obsidian's live preview shows them: the one between blocks and the one amid words.)
    out.H3 = { htmlCommentVisible: out.visible["HTML 注释"], block: style(page.querySelector('.doc-md-raw[data-md-kind="comment"] > pre'), ["color"]), inline: style(page.querySelector('.doc-md-atom[data-md-kind="comment"]'), ["color"]) };
    out.H5 = { paragraphIdVisible: out.visible["^para1"], lineIdVisible: out.visible["^blockid2"] };
    out.F5 = { slashVisible: out.visible["[/]"], questionVisible: out.visible["[?]"] };
    out.G4 = { undefinedVisible: out.visible["[^nope]"] };
    out.I9 = { dollarVisible: out.visible["$5$5"] };
    delete out.visible;

    // Links: the first double link, one not found, the labels of a heading's and the Markdown ones; the external one.
    const linkLike = (element) => (element ? { tag: element.tagName.toLowerCase(), kind: element.getAttribute("data-md-kind"), text: textOf(element), ...style(element, ["color", "text-decoration-line", "opacity", "font-weight"]) } : null);
    const atoms = [...page.querySelectorAll(".doc-md-atom[data-md-kind=wikilink]")];
    const wiki = (target) => atoms.find((atom) => atom.getAttribute("data-md-href") === target) ?? null;
    out.E1 = { found: linkLike(wiki("另一篇")) };
    out.E3 = { missing: linkLike(wiki("不存在的笔记")) };
    out.E4 = { section: linkLike(wiki("另一篇#小节")) };
    out.E12 = { external: linkLike(page.querySelector('a[href^="https://"]')) };
    const anchor = (text) => [...page.querySelectorAll("a, .doc-md-atom")].find((element) => textOf(element) === text) ?? null;
    out.E26 = { found: linkLike(anchor("存在的")), missing: linkLike(anchor("找不到的")), section: linkLike(anchor("带小节")), mdLink: linkLike(anchor("md 链接")) };
    out.E23 = { emptyLink: linkLike(anchor("[[ ]]")) };

    // Pictures in the order they are written: ![[pic.png]], |60, |60x40, ![替代|50](…).
    const pictures = [...page.querySelectorAll("img")].map((image) => ({ alt: image.alt, w: round(image.getBoundingClientRect().width), h: round(image.getBoundingClientRect().height), widthAttribute: image.getAttribute("width") }));
    out.E15 = { plain: pictures[0] };
    out.E16 = { widthOnly: pictures[1], widthAndHeight: pictures[2] };
    out.E18 = { markdown: pictures[3] };
    out.E19 = style(page.querySelector("img"), ["border-top-left-radius"]);

    // Embeds of notes (E14, S10): ![[另一篇]] and ![[另一篇#小节]] shown opened, a box (its line, its room), its title (the atom's own
    // words), its button at the top right, the note's words in it (how far in, how high at most).
    const embedOf = (target) => {
      const atom = [...page.querySelectorAll(':scope > p > .doc-md-atom[data-md-kind="embed"]')].find((each) => each.getAttribute("data-md-href") === target);
      if (!atom) return null;
      const box = atom.getBoundingClientRect();
      const button = atom.querySelector(':scope > [data-ge-embed="link"]');
      const body = atom.querySelector(':scope > [data-ge-embed="body"]');
      const first = body?.querySelector("[data-ge-embed-from]")?.firstElementChild ?? null;
      const at = button?.getBoundingClientRect();
      return {
        opened: atom.hasAttribute("data-ge-embed-open"), display: getComputedStyle(atom).display,
        ...style(atom, ["border-left-width", "border-left-style", "border-left-color", "padding-left", "font-size", "font-weight", "line-height"]),
        button: at ? { w: round(at.width), h: round(at.height), top: round(at.top - box.top), right: round(box.right - at.right), ...style(button, ["opacity", "color"]) } : null,
        bodyInset: first ? round(first.getBoundingClientRect().left - box.left) : null, bodyMaxHeight: body ? getComputedStyle(body).maxHeight : null, bodyEditable: body ? body.isContentEditable : null,
      };
    };
    out.E14 = { whole: embedOf("另一篇"), section: embedOf("另一篇#小节") };

    // Lists, tasks, the table, the rule.
    const item = (text) => withText(":scope li", text, page);
    out.F5.tasks = {};
    for (const [name, text] of [["open", "未完成任务"], ["done", "已完成任务"], ["slash", "自定义状态"], ["question", "问号状态"], ["plain", "普通项"]]) {
      const li = item(text);
      out.F5.tasks[name] = li && { task: li.hasAttribute("data-md-task"), checked: li.hasAttribute("data-checked"), color: getComputedStyle(li).color, decoration: getComputedStyle(li).textDecorationLine, ...Object.fromEntries(Object.entries(style(li, ["width", "height", "border-top-left-radius", "border-top-width", "border-top-color", "background-color"], "::before")).map(([key, value]) => [`marker${key[0].toUpperCase()}${key.slice(1)}`, value])) };
    }
    out.F1 = { markerLeft: (() => { const li = item("普通项"); return li ? style(li, ["left", "top"], "::before") : null; })(), list: (() => { const li = item("普通项"); return li ? style(li.parentElement, ["padding-left", "margin-top", "margin-bottom"]) : null; })() };
    const table = page.querySelector("table");
    out.F9 = table && { table: style(table, ["border-collapse", "font-size"]), th: style(table.querySelector("th"), ["padding-top", "padding-left", "border-top-width", "border-top-color", "line-height", "font-weight", "background-color", "font-size"]), td: style(table.querySelector("td"), ["padding-top", "padding-left", "border-top-width", "line-height", "font-weight", "background-color", "font-size"]), cellHeight: rect(table.querySelector("td")).h };
    out.F10 = table && { right: style(table.querySelector("tbody tr td:nth-child(2)"), ["text-align"]).textAlign, center: style(table.querySelector("tbody tr td:nth-child(3)"), ["text-align"]).textAlign };
    out.F12 = style(page.querySelector(":scope > hr"), ["border-top-width", "border-top-color", "margin-top", "margin-bottom"]);

    // Footnotes, properties, code, maths.
    const reference = page.querySelector(".doc-md-atom[data-md-kind=footnote]");
    const superscript = page.querySelector("sup");
    // (What a reader sees of a reference is its ::before, the page's script numbering it: `shown` its words, quotes taken off.)
    const drawn = reference ? getComputedStyle(reference, "::before").content : null;
    out.G3 = { atom: style(reference, ["font-size", "color", "vertical-align"]), sup: style(superscript, ["font-size", "color", "vertical-align", "text-decoration-line"]), supText: textOf(superscript), shown: drawn && drawn !== "none" ? drawn.replace(/^"|"$/g, "") : null, number: style(reference, ["font-size", "color"], "::before") };
    out.G6 = style(page.querySelector(".doc-md-footnotes"), ["margin-top", "border-top-width", "font-size", "line-height", "color"]);
    const chip = document.querySelector(".doc-md-front .doc-md-tag");
    out.G7 = { chip: style(chip, ["font-size", "padding-left", "border-top-left-radius", "background-color", "color", "height"]) };
    out.I1 = style(page.querySelector("p code, li code"), ["font-size", "padding-top", "padding-left", "border-top-left-radius", "background-color", "color"]);
    const pre = page.querySelector(".doc-code, pre");
    const preCode = pre?.querySelector("code, pre");
    out.I2 = pre && { block: style(pre, ["border-top-left-radius", "background-color", "margin-top", "margin-bottom"]), code: style(preCode, ["font-size", "line-height", "white-space", "padding-top", "padding-left"]), language: textOf(pre.querySelector("[class*=lang], [class*=title], .doc-code-title")) };
    out.I8 = { inlineMath: page.querySelectorAll(".doc-math-inline").length };
    const maths = page.querySelector(".doc-math-block");
    out.I10 = maths && style(maths, ["font-size", "margin-top", "text-align"]);
  } else {
    // The sheet of fifteen callouts (13 types, a question's other name, a type nobody defined), one with a long title, a folded one.
    const TYPES = ["note", "abstract", "info", "todo", "tip", "success", "question", "warning", "failure", "danger", "bug", "example", "quote", "faq", "custom"];
    const all = [...document.querySelectorAll("blockquote[data-md-callout]")];
    const named = Object.fromEntries(TYPES.map((type) => [type, callout(all.find((details) => details.getAttribute("data-md-callout") === type) ?? null)]));
    out.C16 = Object.fromEntries(Object.entries(named).map(([type, bits]) => [type, bits && Object.fromEntries(["padding-top", "padding-right", "padding-bottom", "padding-left", "border-top-left-radius", "border-left-width"].map((property) => [camel(property), bits[camel(property)]]))]));
    out.C17 = Object.fromEntries(Object.entries(named).map(([type, bits]) => [type, bits && { backgroundColor: bits.backgroundColor }]));
    out.C18 = Object.fromEntries(Object.entries(named).map(([type, bits]) => [type, bits && { marginTop: bits.marginTop, marginBottom: bits.marginBottom }]));
    out.C19 = Object.fromEntries(Object.entries(named).map(([type, bits]) => [type, bits && { fontSize: bits.titleFontSize, fontWeight: bits.titleFontWeight, lineHeight: bits.titleLineHeight, color: bits.titleColor, labelRelX: bits.labelRelX, labelRelY: bits.labelRelY }]));
    out.C20 = Object.fromEntries(Object.entries(named).map(([type, bits]) => [type, bits && { width: bits.iconWidth, height: bits.iconHeight, relX: bits.iconRelX, relY: bits.iconRelY, gap: bits.titleGap }]));
    out.C22 = Object.fromEntries(Object.entries(named).map(([type, bits]) => [type, bits && { iconMask: bits.iconMask }]));
    out.C27 = { note: named.note && { titleToFirstLine: named.note.titleToFirstLine, lastToBottom: named.note.lastToBottom, height: named.note.height } };
    out.C28 = { note: named.note && { paragraphLineHeight: named.note.paragraphLineHeight } };
    const closed = callout(withText("blockquote[data-md-callout]", "收起的"));
    out.C23 = { closed: closed && { width: closed.foldWidth, height: closed.foldHeight, paddingRight: closed.foldPaddingRight } };
    out.C24 = { closed: closed && { open: closed.open, foldTransform: closed.foldTransform } };
    out.C25 = { closed: closed && { height: closed.height } };
    out.C21 = Object.fromEntries(Object.entries(named).map(([type, bits]) => [type, bits && { titleColor: bits.titleColor, iconBackground: bits.iconBackground }]));
    out.C30 = { long: callout(withText("blockquote[data-md-callout]", "这是一个很长很长的标题")) && { labelRelX: callout(withText("blockquote[data-md-callout]", "这是一个很长很长的标题")).labelRelX, height: callout(withText("blockquote[data-md-callout]", "这是一个很长很长的标题")).height } };
    const mark = page.querySelector("mark, .doc-highlight-yellow");
    out.D3 = { tag: mark ? mark.tagName.toLowerCase() : null, ...(mark ? style(mark, ["background-color", "color"]) : {}) };
    const hr = page.querySelector(":scope > hr");
    out.F12 = style(hr, ["border-top-width", "border-top-color", "margin-top", "margin-bottom"]);
    const checkboxes = [...page.querySelectorAll(":scope li[data-md-task]")];
    const marker = (li) => li && Object.fromEntries(Object.entries(style(li, ["width", "height", "border-top-left-radius", "border-top-width", "border-top-color", "background-color"], "::before")).map(([key, value]) => [`marker${key[0].toUpperCase()}${key.slice(1)}`, value]));
    out.F7 = { open: marker(checkboxes[0]), done: checkboxes[1] && { ...marker(checkboxes[1]) } };
    out.F8 = { done: checkboxes[1] && { color: getComputedStyle(checkboxes[1]).color, decoration: getComputedStyle(checkboxes[1]).textDecorationLine } };
    const plain = page.querySelector(":scope > blockquote:not([data-md-alert], [data-md-callout])");
    out.B1 = style(plain, ["border-left-width", "border-left-color"]);
  }
  return out;
}

// Where a link of the sample page leads, as a click asks (GET /__gallery/folder/resolve): the block it would scroll to, by its tag
// and its first words (another note's found in that note's page), "top", or "missing" for none (the note opened at its top). E9: a
// block's id (`[[#^para1]]`, a paragraph's own; `[[#^blockid2]]`, one on a line of its own after it; `[[另一篇#^tgt]]`; one the note
// has not), E10: a heading under a heading (`[[#标题一 H1#标题三 H3]]`, the wrong way round, `[[另一篇#另一篇#小节]]` under its big title).
async function measureJumps() {
  const folder = /^\/~([^/]+)\//.exec(location.pathname)?.[1];
  const from = /\/generated\/([^/]+)\.html$/.exec(location.pathname)?.[1];
  const pages = new Map();
  const pageOf = async (id) => {
    if (id === from) return document;
    if (!pages.has(id)) pages.set(id, new DOMParser().parseFromString(await (await fetch(`/~${folder}/generated/${id}.html`)).text(), "text/html"));
    return pages.get(id);
  };
  const led = async (wiki) => {
    const answer = await (await fetch(`/~${folder}/__gallery/folder/resolve?${new URLSearchParams({ from, wiki })}`)).json().catch(() => null);
    if (!answer?.ok) return { block: answer?.reason ?? "error" };
    if (answer.block === "top") return { block: "top" };
    if (!answer.block) return { block: answer.anchor === "missing" ? "missing" : "none" };
    const element = (await pageOf(answer.doc.id)).querySelector(`[data-block-id="${CSS.escape(answer.block)}"]`);
    return { block: element ? `${element.tagName.toLowerCase()} ${(element.textContent || "").trim().split("\n")[0].slice(0, 20)}` : "not on the page" };
  };
  return {
    E9: { paragraph: await led("#^para1"), ownLine: await led("#^blockid2"), otherNote: await led("另一篇#^tgt"), notThere: await led("另一篇#^nope") },
    E10: { nested: await led("#标题一 H1#标题三 H3"), wrongWay: await led("#标题三 H3#标题一 H1"), underTitle: await led("另一篇#另一篇#小节") },
  };
}

// The narrow column: a callout of a title of three lines, at 520 wide. (C30)
function measureNarrow() {
  const details = [...document.querySelectorAll("blockquote[data-md-callout]")].find((each) => (each.textContent || "").includes("长标题，带有"));
  const summary = details.querySelector(":scope > .doc-md-callout-title");
  const label = summary.querySelector(".doc-md-callout-label");
  // The title's box: its row less the room under it (padding before the first block).
  const row = summary.getBoundingClientRect();
  const box = { top: row.top, height: row.height - (parseFloat(getComputedStyle(summary).paddingBottom) || 0) };
  const labelBox = label.getBoundingClientRect();
  const range = document.createRange();
  range.setStart(label.firstChild, 0);
  range.setEnd(label.firstChild, 1);
  const glyph = range.getBoundingClientRect();
  const round = (number) => Math.round(number * 100) / 100;
  return { boxWidth: round(details.getBoundingClientRect().width), summaryHeight: round(box.height), labelHeight: round(labelBox.height), lines: Math.round(labelBox.height / parseFloat(getComputedStyle(summary).lineHeight)), iconHeight: getComputedStyle(summary, "::before").height, glyphTopRelative: round(glyph.top - box.top), alignItems: getComputedStyle(summary).alignItems };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Comparing a value with a number written down.

function parseColor(value) {
  const text = String(value).trim();
  let found = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(text);
  if (found) return { space: "srgb", c: [Number(found[1]), Number(found[2]), Number(found[3])], a: found[4] === undefined ? 1 : found[4].endsWith("%") ? parseFloat(found[4]) / 100 : Number(found[4]) };
  found = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(text);
  if (found) return { space: "srgb", c: [Number(found[1]) * 255, Number(found[2]) * 255, Number(found[3]) * 255], a: found[4] === undefined ? 1 : Number(found[4]) };
  found = /^#([0-9a-f]{6})$/i.exec(text);
  if (found) return { space: "srgb", c: [0, 2, 4].map((at) => parseInt(found[1].slice(at, at + 2), 16)), a: 1 };
  found = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(text);
  if (found) return { space: "oklch", c: [Number(found[1]), Number(found[2]), Number(found[3])], a: found[4] === undefined ? 1 : Number(found[4]) };
  return null;
}
const numberOf = (value) => {
  if (typeof value === "number") return value;
  const text = String(value).trim();
  return /^-?\d*\.?\d+(?:px)?$/.test(text) ? parseFloat(text) : null;
};

// Whether `got` is `want` by the rules of the gauge (see the header); `key` says which rule (a weight, an opacity and a count to the digit).
function agrees(key, got, want) {
  if (want === "$absent") return got === null || got === undefined;
  if (want === null || want === undefined) return true;
  if (got === null || got === undefined) return false;
  const colors = [parseColor(got), parseColor(want)];
  if (colors[0] && colors[1]) {
    if (colors[0].space !== colors[1].space) return false;
    const [first, second] = colors;
    if (Math.abs(first.a - second.a) > 0.005) return false;
    if (first.space === "srgb") return first.c.every((channel, index) => Math.abs(channel - second.c[index]) <= 1);
    return Math.abs(first.c[0] - second.c[0]) <= 0.001 && Math.abs(first.c[1] - second.c[1]) <= 0.001 && Math.abs(first.c[2] - second.c[2]) <= 0.5;
  }
  const numbers = [numberOf(got), numberOf(want)];
  if (numbers[0] !== null && numbers[1] !== null) {
    const exact = /[Ww]eight|[Oo]pacity|[Cc]ount|[Ll]ines|[Ee]lements/.test(key);
    const tolerance = exact ? 0 : /[Ll]etterSpacing/.test(key) ? 0.05 : 0.5;
    return Math.abs(numbers[0] - numbers[1]) <= tolerance;
  }
  return got === want;
}

function flatten(object, prefix = "", out = {}) {
  for (const [key, value] of Object.entries(object ?? {})) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flatten(value, name, out);
    else out[name] = value;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------
// The writings: the page's own tags of what the Markdown view draws (Gallery's ids and units taken away), nothing written.

const KEEP_ATTRIBUTES = new Set(["class", "href", "alt", "width", "height", "data-md-kind", "data-md-callout", "data-md-fold", "data-md-href", "data-md-task", "data-md-fn", "data-md-default", "data-checked", "data-md-meta", "data-md-highlight", "data-language", "open", "title", "style", "color", "src", "data-md-alert"]);
function simplify(node) {
  if (node.nodeType === 3) return node.data.replace(/\s+/g, " ");
  if (node.nodeType !== 1) return "";
  const tag = node.tagName.toLowerCase();
  // The page's header: its title (the first heading, when the file has one) said as `<title>`, its properties as they are; the wrapper left out.
  if (tag === "header" && node.classList.contains("doc-header")) return [...node.childNodes].map(simplify).join("");
  if (tag === "h1" && node.classList.contains("doc-title")) return node.textContent.trim() ? `<title>${node.textContent.trim()}</title>` : "";
  const attributes = [...node.attributes].filter((each) => KEEP_ATTRIBUTES.has(each.name)).map((each) => ` ${each.name}${each.value === "" ? "" : `="${each.name === "src" ? each.value.replace(/^.*[?&]src=/, "src=").replace(/&.*$/, "") : each.value}"`}`).join("");
  const inner = [...node.childNodes].map(simplify).join("");
  return ["br", "hr", "img"].includes(tag) ? `<${tag}${attributes}>` : `<${tag}${attributes}>${inner}</${tag}>`;
}

function drawn(markdown) {
  let text;
  try {
    text = view(markdown, { doc: "abcd1234", name: "note.md", dialect: { obsidian: true, wikilinks: true, breaks: true } }).text;
  } catch (error) {
    return `ERROR ${error.message}`;
  }
  const dom = new JSDOM(text);
  const root = dom.window.document.querySelector(".doc-page");
  if (!root) return "NO PAGE";
  return [...root.childNodes].map(simplify).join("").replace(/\s+/g, " ").trim();
}

function writingsPart() {
  const out = {};
  const counts = new Map();
  for (const entry of WRITINGS) {
    const at = (counts.get(entry.id) ?? 0) + 1;
    counts.set(entry.id, at);
    out[`${entry.id}#${at}`] = { md: entry.md, html: drawn(entry.md) };
  }
  const moved = movesOf([{ from: RELINK.from, to: RELINK.to }]);
  const before = [{ path: RELINK.from }, { path: "N.md" }];
  const after = [{ path: RELINK.to }, { path: "N.md" }];
  try {
    const result = relinkMarkdown(RELINK.text, { from: "N.md", to: "N.md", moved, dialect: { obsidian: true, wikilinks: true }, docsBefore: before, docsAfter: after, exists: (file) => after.some((each) => each.path === file) });
    out["L1#1"] = { md: RELINK.text, html: result.text, changes: result.changes.length };
  } catch (error) {
    out["L1#1"] = { md: RELINK.text, html: `ERROR ${error.message}` };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------

const result = { probe: "obsidian-look", at: new Date().toISOString(), commit: null, browser: null, parts: [...ONLY], items: {}, writings: null, narrow: null, hover: null, vault: null, bytes: null };
let server = null;
let browser = null;
try {
  result.commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: projectRoot, encoding: "utf8" }).stdout?.trim() || null;
  if (REUSE) Object.assign(result, JSON.parse(await fs.readFile(REUSE, "utf8")));
  else if (ONLY.has("writings")) result.writings = writingsPart();

  if (!REUSE && (ONLY.has("measure") || ONLY.has("bytes"))) {
    for (const dir of [dirs.data, dirs.home, dirs.assets, dirs.trash, dirs.tmp]) await fs.mkdir(dir, { recursive: true });
    await makeVault(dirs.vault);
    const executablePath = findBrowser();
    if (!executablePath) throw new Error("No Chrome, Edge or Chromium found. Install one, or set GALLERY_BROWSER to its executable.");
    // The kit the pages are drawn by (public/kit/, generated, not in git): made here unless the caller made it (GALLERY_TEST_KIT_BUILT, as the browser tests' harness reads it).
    if (!process.env.GALLERY_TEST_KIT_BUILT) {
      const built = spawnSync(process.execPath, [path.join(projectRoot, "src", "cli", "build-kit.mjs")], { cwd: projectRoot, encoding: "utf8" });
      if (built.status !== 0) throw new Error(`The kit did not build:\n${built.stdout}${built.stderr}`);
    }
    server = await startServer();
    browser = await puppeteer.launch({ executablePath, headless: !process.env.HEADFUL, args: ["--no-first-run", "--no-default-browser-check", "--lang=zh-CN", "--force-device-scale-factor=1", "--enable-features=IsolateSandboxedIframes"] });
    result.browser = await browser.version();
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
    await page.goto(`${server.origin}/`, { waitUntil: "load" });
    const before = await hashDir(dirs.vault);
    const added = await server.post("folder-add", { path: dirs.vault, after: "docs" });
    if (!added.id) throw new Error(`folder-add: ${JSON.stringify(added)}`);
    await sleep(1500);
    const tree = await (await fetch(`${server.origin}/~${added.id}/__gallery/folder/tree?dir=`)).json();
    const docs = Object.fromEntries((tree.documents ?? []).map((each) => [each.path, each.id]));
    const settings = await fetch(`${server.origin}/~${added.id}/__gallery/folder/settings`).then((response) => response.json(), () => null);
    result.vault = { documents: (tree.documents ?? []).map((each) => ({ path: each.path, format: each.format })), dialectOk: settings?.ok ?? null, obsidian: settings?.defaults?.obsidian ?? null };
    log("documents", Object.keys(docs).join(", "));
    const urlOf = (name) => `${server.origin}/~${added.id}/generated/${docs[name]}.html`;
    const ready = async () => {
      await page.waitForSelector("[data-doc-ready]", { timeout: 90000 }).catch(async (error) => {
        const seen = await page.evaluate(() => `${location.href} :: ${document.body?.innerText?.slice(0, 300)}`).catch(() => "(page gone)");
        throw new Error(`${error.message}; the page was ${seen}; the server said ${server.output.join("").split("\n").slice(-12).join(" | ")}`);
      });
      await page.waitForSelector("html[data-ge-editing][data-ge-save]", { timeout: 60000 }).catch(() => log("the page did not say it can be edited"));
      await sleep(600);
    };
    const put = (id, scheme, bits) => {
      result.items[id] ??= {};
      result.items[id][scheme] = { ...(result.items[id][scheme] ?? {}), ...flatten(bits) };
    };

    if (ONLY.has("measure")) {
      if (SHOTS) await fs.mkdir(SHOTS, { recursive: true });
      for (const scheme of SCHEMES) {
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
        for (const [name, which] of [[SAMPLE, "sample"], [RECHECK, "recheck"]]) {
          await page.goto(urlOf(name), { waitUntil: "load" });
          await ready();
          // (The sample's embeds of notes opened as the runtime answers the page: E14.)
          if (which === "sample") await page.waitForFunction(() => document.querySelectorAll("main [data-ge-embed-open]").length >= 2, { timeout: 10000 }).catch(() => log("the sample's embeds were not opened"));
          const measured = await page.evaluate(measurePage, which);
          for (const [id, bits] of Object.entries(measured)) put(id, scheme, bits);
          if (SHOTS) {
            await page.screenshot({ path: path.join(SHOTS, `${name.replace(/\.md$/, "")}-${scheme}-full.png`), fullPage: true });
            if (which === "recheck") {
              const count = await page.evaluate(() => document.querySelectorAll("blockquote[data-md-callout]").length);
              for (let index = 0; index < count; index++) {
                await page.evaluate((index) => document.querySelectorAll("blockquote[data-md-callout]")[index].setAttribute("data-look-shot", String(index)), index);
                const handle = await page.$(`blockquote[data-look-shot="${index}"]`);
                if (handle) await handle.screenshot({ path: path.join(SHOTS, `callout-${scheme}-${String(index).padStart(2, "0")}.png`) });
              }
            }
          }
          if (which === "sample") {
            // Where its block and heading links lead. (E9, E10)
            for (const [id, bits] of Object.entries(await page.evaluate(measureJumps))) put(id, scheme, bits);
            // A double link hovered, as a reader's pointer is on it. (E2)
            const hovered = await page.evaluate(() => {
              const atom = document.querySelector(".doc-page .doc-md-atom[data-md-kind=wikilink]");
              if (!atom) return null;
              atom.scrollIntoView({ block: "center" });
              const box = atom.getBoundingClientRect();
              return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
            });
            if (hovered) {
              await page.mouse.move(hovered.x, hovered.y);
              await sleep(300);
              const after = await page.evaluate(() => {
                const atom = document.querySelector(".doc-page .doc-md-atom[data-md-kind=wikilink]");
                const computed = getComputedStyle(atom);
                return { color: computed.color, textDecorationLine: computed.textDecorationLine, textDecorationColor: computed.textDecorationColor };
              });
              put("E2", scheme, { found: after });
              await page.mouse.move(2, 2);
            }
            // A tag hovered (S6, D4: 20% of the accent under the pointer).
            const tagAt = await page.evaluate(() => {
              const atom = document.querySelector('.doc-page .doc-md-atom[data-md-kind="tag"]');
              if (!atom) return null;
              atom.scrollIntoView({ block: "center" });
              const box = atom.getBoundingClientRect();
              return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
            });
            if (tagAt) {
              await page.mouse.move(tagAt.x, tagAt.y);
              await sleep(300);
              const fill = await page.evaluate(() => getComputedStyle(document.querySelector('.doc-page .doc-md-atom[data-md-kind="tag"]')).backgroundColor);
              put("D4", scheme, { hover: { backgroundColor: fill } });
              await page.mouse.move(2, 2);
            }
          }
        }
      }
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
      // The narrow column.
      await page.setViewport({ width: 520, height: 900, deviceScaleFactor: 1 });
      await page.goto(urlOf(SAMPLE), { waitUntil: "load" });
      await ready();
      result.narrow = await page.evaluate(measureNarrow);
      if (SHOTS) {
        await page.evaluate(() => [...document.querySelectorAll("blockquote[data-md-callout]")].find((each) => (each.textContent || "").includes("长标题，带有"))?.setAttribute("data-look-shot", "narrow"));
        const handle = await page.$('blockquote[data-look-shot="narrow"]');
        if (handle) await handle.screenshot({ path: path.join(SHOTS, "callout-narrow-long-title.png") });
      }
      await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
      put("C30", "light", { narrow: result.narrow });
      put("K1", "light", { dialectOk: result.vault.dialectOk, obsidian: result.vault.obsidian });
      put("K1", "dark", { dialectOk: result.vault.dialectOk, obsidian: result.vault.obsidian });
    }

    if (ONLY.has("bytes")) {
      const opened = await hashDir(dirs.vault);
      result.bytes = { openOnly: changesBetween(before, opened), files: {}, overall: [] };
      for (const name of [SAMPLE, RECHECK, "CRLF带BOM.md"]) {
        if (!docs[name]) continue;
        const pre = await hashDir(dirs.vault);
        await page.goto(urlOf(name), { waitUntil: "load" });
        await ready();
        const actions = [];
        // Each callout that folds: the arrow clicked twice (shut and open again, or open and shut again).
        const folds = await page.evaluate(() => [...document.querySelectorAll("blockquote[data-md-callout][data-md-fold]")].map((details, index) => { details.setAttribute("data-look-fold", String(index)); return index; }));
        for (const index of folds) {
          for (let click = 0; click < 2; click++) {
            const at = await page.evaluate((index) => {
              const details = document.querySelector(`blockquote[data-look-fold="${index}"]`);
              const summary = details.querySelector(":scope > .doc-md-callout-title");
              summary.scrollIntoView({ block: "center" });
              const button = summary.querySelector(":scope > .doc-md-callout-fold").getBoundingClientRect();
              return { x: button.x + button.width / 2, y: button.y + button.height / 2, open: !details.hasAttribute("data-md-folded") };
            }, index);
            await page.mouse.click(at.x, at.y);
            await sleep(350);
            const open = await page.evaluate((index) => !document.querySelector(`blockquote[data-look-fold="${index}"]`).hasAttribute("data-md-folded"), index);
            actions.push(`fold#${index} ${at.open}->${open}`);
          }
        }
        // The caret into eight kinds of block, nothing typed, moved right and left, then out.
        const selectors = ["blockquote[data-md-callout] .doc-md-callout-label", "blockquote[data-md-callout] > p", ".doc-page > p", ".doc-page table td", ".doc-page li", ".doc-page > blockquote:not([data-md-callout]) p", ".doc-page h2", ".doc-page pre, .doc-page .doc-code"];
        const picked = await page.evaluate((selectors) => selectors.map((selector, index) => {
          const element = [...document.querySelectorAll(selector)].find((each) => each.getClientRects().length);
          if (element) element.setAttribute("data-look-caret", String(index));
          return element ? { index, selector } : null;
        }).filter(Boolean), selectors);
        for (const { index, selector } of picked) {
          const at = await page.evaluate((index) => {
            const element = document.querySelector(`[data-look-caret="${index}"]`);
            element.scrollIntoView({ block: "center" });
            const box = element.getBoundingClientRect();
            return { x: box.left + Math.min(8, box.width / 2), y: box.top + Math.min(10, box.height / 2) };
          }, index);
          await page.mouse.click(at.x, at.y);
          await sleep(250);
          await page.keyboard.press("ArrowRight");
          await page.keyboard.press("ArrowLeft");
          await sleep(250);
          actions.push(`caret ${selector}`);
        }
        await page.keyboard.press("Escape");
        await page.mouse.click(5, 450);
        await sleep(4000); // past the autosave's wait
        await page.goto("about:blank");
        await sleep(1500);
        const post = await hashDir(dirs.vault);
        result.bytes.files[name] = { actions: actions.length, folds: folds.length, carets: picked.length, changes: changesBetween(pre, post) };
        log("bytes", name, JSON.stringify(result.bytes.files[name].changes));
      }
      result.bytes.overall = changesBetween(before, await hashDir(dirs.vault));
    }
    result.serverLog = server.output.join("").split("\n").filter((line) => /error|warn/i.test(line)).slice(-20);
  }
} catch (error) {
  result.error = String(error?.stack ?? error);
  log("ERROR", error);
  result.serverLog = server?.output.join("").split("\n").slice(-20);
  process.exitCode = 1;
} finally {
  if (browser) {
    const child = browser.process();
    await Promise.race([browser.close(), sleep(15000)]).catch(() => {});
    endTree(child);
  }
  if (server) endTree(server.child);
  await sleep(1500);
  await fs.rm(dirs.cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
}

// ---------------------------------------------------------------------------------------------------------------------------
// What was written down against what was drawn.

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

const baseline = await readJson(path.join(FIXTURES, "baseline.json"));
const report = { now: { checked: 0, ok: 0, bad: [] }, target: { checked: 0, ok: 0, bad: [] }, writingsNow: { checked: 0, ok: 0, bad: [] } };
for (const [id, row] of Object.entries(baseline.items ?? {})) {
  for (const kind of ["now", "target"]) {
    for (const [scheme, wanted] of Object.entries(row[kind] ?? {})) {
      for (const scheme2 of scheme === "both" ? SCHEMES : [scheme]) {
        const got = flatten(result.items[id]?.[scheme2]);
        for (const [key, wantedValue] of Object.entries(flatten(wanted))) {
          // "$same:C8.note.iconMask": what the page drew for another key of this scheme (a thing that must look like another).
          const [otherId, ...otherKey] = typeof wantedValue === "string" && wantedValue.startsWith("$same:") ? wantedValue.slice(6).split(".") : [];
          const want = otherId ? flatten(result.items[otherId]?.[scheme2])[otherKey.join(".")] : wantedValue;
          report[kind].checked++;
          if (agrees(key, got[key], want)) report[kind].ok++;
          else report[kind].bad.push({ id, scheme: scheme2, key, got: got[key] ?? null, [kind]: wantedValue, verdict: row.verdict });
        }
      }
    }
  }
}
if (result.writings) {
  for (const [key, row] of Object.entries(baseline.writings ?? {})) {
    if (!row.now) continue;
    report.writingsNow.checked++;
    if (result.writings[key]?.html === row.now) report.writingsNow.ok++;
    else report.writingsNow.bad.push({ key, got: result.writings[key]?.html ?? null, now: row.now });
  }
}
result.report = report;

if (COMPARE) {
  const earlier = await readJson(COMPARE);
  const changed = [];
  for (const id of new Set([...Object.keys(earlier.items ?? {}), ...Object.keys(result.items)])) {
    for (const scheme of SCHEMES) {
      const [then, now] = [flatten(earlier.items?.[id]?.[scheme]), flatten(result.items[id]?.[scheme])];
      for (const key of new Set([...Object.keys(then), ...Object.keys(now)])) {
        if (JSON.stringify(then[key] ?? null) !== JSON.stringify(now[key] ?? null)) changed.push({ id, scheme, key, then: then[key] ?? null, now: now[key] ?? null });
      }
    }
  }
  const written = [];
  for (const key of new Set([...Object.keys(earlier.writings ?? {}), ...Object.keys(result.writings ?? {})])) {
    if (earlier.writings?.[key]?.html !== result.writings?.[key]?.html) written.push({ key, then: earlier.writings?.[key]?.html ?? null, now: result.writings?.[key]?.html ?? null });
  }
  result.compared = { to: COMPARE, changed, written };
}

const outFile = OUT ?? path.join(os.tmpdir(), `obsidian-look-${result.commit ?? "run"}-${Date.now().toString(36)}.json`);
await fs.writeFile(outFile, JSON.stringify(result, null, 1));

const lines = [];
lines.push(`obsidian-look ${result.commit ?? "?"} ${result.browser ?? "no browser"}: ${Object.keys(result.items).length} rows measured, ${Object.keys(result.writings ?? {}).length} writings drawn`);
if (result.vault) lines.push(`vault: ${result.vault.documents.length} documents, dialect ${result.vault.obsidian ? "obsidian" : "not obsidian"} (settings ${result.vault.dialectOk})`);
if (result.bytes) lines.push(`bytes: opened only ${result.bytes.openOnly.length ? result.bytes.openOnly.join(", ") : "unchanged"}; ${Object.entries(result.bytes.files).map(([name, each]) => `${name} ${each.folds} folds ${each.carets} carets ${each.changes.length ? each.changes.join(", ") : "unchanged"}`).join("; ")}; overall ${result.bytes.overall.length ? result.bytes.overall.join(", ") : "unchanged"}`);
if (ONLY.has("measure")) {
  lines.push(`now: ${report.now.ok} of ${report.now.checked} agree${report.now.bad.length ? `, ${report.now.bad.length} do not` : ""}`);
  for (const bad of report.now.bad) lines.push(`  now ${bad.id} ${bad.scheme} ${bad.key}: drawn ${JSON.stringify(bad.got)}, written ${JSON.stringify(bad.now)}`);
  lines.push(`target (Obsidian's): ${report.target.ok} of ${report.target.checked} reached`);
}
if (ONLY.has("writings") && baseline.writings) {
  lines.push(`writings now: ${report.writingsNow.ok} of ${report.writingsNow.checked} drawn as written down${report.writingsNow.bad.length ? `, ${report.writingsNow.bad.length} not` : ""}`);
  for (const bad of report.writingsNow.bad) lines.push(`  writing ${bad.key}: drawn ${JSON.stringify(bad.got)}, written ${JSON.stringify(bad.now)}`);
}
if (result.compared) {
  lines.push(`against ${path.basename(COMPARE)}: ${result.compared.changed.length} values and ${result.compared.written.length} writings differ`);
  for (const each of result.compared.changed) lines.push(`  ${each.id} ${each.scheme} ${each.key}: ${JSON.stringify(each.then)} -> ${JSON.stringify(each.now)}`);
  for (const each of result.compared.written) lines.push(`  writing ${each.key}: ${each.then} -> ${each.now}`);
}
lines.push(`written to ${outFile}`);
if (result.error) lines.push(`ERROR ${result.error.split("\n")[0]}`);
console.log(lines.join("\n"));

if (!KEEP) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
else console.log(`kept ${temporary}`);
if (!process.exitCode) {
  if (result.bytes && (result.bytes.openOnly.length || result.bytes.overall.length)) process.exitCode = 1;
  if (EXPECT === "now" && report.now.bad.length) process.exitCode = 1;
  if (EXPECT === "target" && report.target.bad.length) process.exitCode = 1;
}
