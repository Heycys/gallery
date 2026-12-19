import fs from "node:fs/promises";
import path from "node:path";
import { draftNote, headOf, verdict } from "../../src/formats/gallery-html/index.mjs";

// `npm run test:fuzz -- <seed> <count> <steps> --gallery-html` (2a of the unified folders; docs/testing.md
// "Editing at random"): a Gallery document that is one .html of a local folder, written as an Agent writes an ordinary page
// (loose words, bare sections, a GFM task list, a table with a caption, a disclosure, an aside, paragraphs of words of their
// own), its page edited at random (the reader's words r1x, r2x…; Enter, Backspace, the caret moved, undo and redo, Ctrl+S or a
// pause), and between the steps writes outside, as an Agent writes the whole file: a paragraph given words of its own (e1y…), a
// paragraph taken out, words put in one, an old copy of the file from a few steps before written over it. What must hold:
//   - the file is a Gallery document throughout (its declaration, a version Gallery reads, its main.doc-page);
//   - once it has a Native ID (its first real edit gives it one) it never changes, and main's data-doc-id is the head's: an old
//     copy of the Agent's from before it had one takes it out until Gallery's next write puts it back, so the file as the Agent
//     wrote it may be without it (none at the end too when Gallery has not written since), never with another;
//   - its hint line (2b: the line right after <body> a plain browser shows of a draft) stays as written, byte for byte;
//   - every word of the reader's an old copy took out is held on a card or back in the file, once the page heard the write;
//   - at the end, every word of the reader's the page shows is in the file or on a card (those in a paragraph the Agent took out
//     whole are its to take, as fuzz.mjs counts them; the cards, past five, read after 逐条查看 lists them); with nothing held, the
//     page reads as the page opened anew on the file.

const generator = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const NAME = "report.html";
// The hint line a Gallery document Gallery makes has (2b), kept by every write.
const NOTE = draftNote("这是 Gallery 的可编辑底稿，用 Gallery 打开；分享请从 Gallery 导出。");
const FILLER = ["苹果", "梨子", "葡萄", "西瓜", "香蕉", "橙子", "柠檬", "桃子"];

// A document of natural HTML: its fixed parts, and paragraphs of words of their own (段3 …), so that two are rarely alike.
function documentOf(random) {
  const pick = (items) => items[Math.floor(random() * items.length)];
  let count = 0;
  const words = () => `段${++count} ${pick(FILLER)}和${pick(FILLER)}，还有${pick(FILLER)}`;
  const paragraphs = (n) => Array.from({ length: n }, () => `    <p>${words()}。</p>`).join("\n");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="gallery:format" content="1">
<title>随机文档</title>
</head>
<body>
${NOTE}
<main class="doc-page" data-doc-id="draft">
  <header class="doc-header"><h1 class="doc-title">随机文档</h1></header>
  开头的散字，${words()}。
  <section>
    <h2>${words()}</h2>
${paragraphs(1 + Math.floor(random() * 3))}
    <ul>
      <li>${words()}</li>
      <li>${words()}</li>
    </ul>
  </section>
${paragraphs(1 + Math.floor(random() * 2))}
  <section>
    <h2>${words()}</h2>
    <table>
      <caption>${words()}</caption>
      <tr><th>名</th><th>值</th></tr>
      <tr><td>${words()}</td><td>1</td></tr>
    </table>
    <ul>
      <li><input type="checkbox" checked> ${words()}</li>
      <li><input type="checkbox"> ${words()}</li>
    </ul>
    <details>
      <summary>展开</summary>
      <p>${words()}。</p>
    </details>
    <aside>${words()}。</aside>
${paragraphs(1 + Math.floor(random() * 2))}
  </section>
  <p>${words()}。</p>
</main>
</body>
</html>
`;
}

// The page's text blocks, their words and nesting (fuzz-markdown.mjs's shape).
function shape() {
  const HELD = "p, h1, h2, h3, h4, h5, h6, ul, ol, div, figure, blockquote, details, hr, table, pre";
  const walk = (node) => {
    const out = [];
    for (const child of node.children) {
      if (child.closest("[data-doc-dev]") || child.matches("header, script, style, .doc-code-fold, .doc-code-tools, .ge-conflicts")) continue;
      const tag = child.localName;
      if (["p", "h1", "h2", "h3", "h4", "li", "pre", "td", "th", "summary"].includes(tag)) {
        const own = [...child.childNodes].filter((kid) => !(kid.nodeType === 1 && kid.matches(HELD))).map((kid) => kid.textContent).join("").replace(/\xa0/g, " ").replace(/\s+/g, " ").trim();
        const kids = walk(child);
        if (own || kids.length) out.push(`${tag}:${own}${kids.length ? `[${kids.join(",")}]` : ""}`);
      } else {
        const kids = walk(child);
        if (kids.length > 0) out.push(`${tag}[${kids.join(",")}]`);
      }
    }
    return out;
  };
  return walk(document.querySelector("main")).join(" ");
}

export async function galleryHtmlSession(t, seed, steps = 40) {
  const random = generator(seed);
  const pick = (items) => items[Math.floor(random() * items.length)];
  const { page } = t;
  const notes = [];
  const ops = [];
  let problem = null;

  // The folder, its document, registered; the document's page opened on its own.
  const root = path.join(t.root, `gh-fuzz-${seed}`);
  await fs.rm(root, { recursive: true, force: true });
  await fs.mkdir(root, { recursive: true });
  const target = path.join(root, NAME);
  await fs.writeFile(target, documentOf(random));
  await page.goto(t.home(), { waitUntil: "domcontentloaded" });
  const added = await page.evaluate(async (root) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const response = await fetch("/__gallery/workspace/folder-add", { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ path: root, after: "docs" }) });
    return { status: response.status, id: (await response.json().catch(() => ({}))).id ?? null };
  }, root);
  if (added.status !== 200) return { problem: `the folder not added (${added.status})`, ops, file: "", notes };
  const folder = added.id;
  const doc = await page.evaluate(async (id, name) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents?.find((each) => each.path === name)?.id ?? null, folder, NAME);
  if (!doc) return { problem: "the document not listed", ops, file: "", notes };
  const address = `${new URL(t.home()).origin}/~${folder}/generated/${doc}.html`;
  await page.goto(address, { waitUntil: "load" });
  await t.ready();

  const read = () => fs.readFile(target, "utf8");
  let nativeId = null;
  let agentWrote = null; // the file as the Agent last wrote it (writeOutside)
  let awaitingId = false; // the file the Agent's copy without the Native ID, Gallery's next write not made yet
  // The file a Gallery document, its Native ID (once given) the same, main's id the head's: none only while the file is the
  // Agent's copy that took it out (Gallery's next write puts it back).
  const sound = (html, when) => {
    if (!verdict(html).gallery) problem ??= `the file is no Gallery document ${when}`;
    if (!html.includes(`<body>\n${NOTE}\n<main`)) problem ??= `its hint line not as written ${when}`;
    const head = headOf(html);
    awaitingId = Boolean(nativeId && !head.nativeId && html === agentWrote);
    if (nativeId && head.nativeId !== nativeId && !awaitingId) problem ??= `its Native ID changed ${when}: ${nativeId} -> ${head.nativeId}`;
    if (head.nativeId) {
      nativeId ??= head.nativeId;
      if (head.mainId !== head.nativeId) problem ??= `main's data-doc-id (${head.mainId}) is not its Native ID ${when}`;
    }
  };

  let serial = 0;
  let outside = 0;
  const typed = [];
  const agentRemoved = new Set(); // the reader's words in paragraphs the Agent deleted: its choice, as fuzz.mjs's rule
  const snapshots = [];
  const focused = () => page.evaluate(() => Boolean(document.activeElement?.closest?.("main [contenteditable='true']") && !document.activeElement.closest("header")));
  const into = (roll, start) => page.evaluate((roll, start) => {
    const hosts = [...document.querySelectorAll("main [contenteditable='true']")].filter((node) => node.getClientRects().length > 0 && !node.closest("header"));
    const host = hosts[Math.floor(roll * hosts.length)];
    if (!host) return false;
    host.scrollIntoView({ block: "center" });
    host.focus();
    const range = document.createRange();
    range.selectNodeContents(host);
    range.collapse(start);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return true;
  }, roll, start);
  const combo = async (modifiers, key) => {
    for (const modifier of modifiers) await page.keyboard.down(modifier);
    await page.keyboard.press(key);
    for (const modifier of [...modifiers].reverse()) await page.keyboard.up(modifier);
  };
  const state = () => page.evaluate(() => document.documentElement.getAttribute("data-ge-save")).catch(() => null);
  const cardsText = () => page.evaluate(() => {
    [...document.querySelectorAll(".ge-conflicts[data-compact] button")].find((button) => button.textContent.includes("逐条查看"))?.click(); // six cards or more: one bar, the cards listed by 逐条查看
    const lost = (() => {
      try {
        return Object.keys(localStorage).filter((key) => key.endsWith(":lost")).map((key) => localStorage.getItem(key)).join(" ");
      } catch {
        return "";
      }
    })();
    const held = [...document.querySelectorAll("[data-ge-flag], .ge-conflict, .ge-conflicts")];
    return `${held.map((node) => node.textContent).join(" ")} ${lost}`;
  }).catch(() => "");

  // A write outside, of one of four kinds.
  const writeOutside = async () => {
    const html = await read();
    const kind = pick(["words", "words", "delete", "rewrite", "old"]);
    let next = html;
    if (kind === "words") {
      const lines = html.split("\n");
      const worded = lines.map((line, index) => ({ line, index })).filter(({ line }) => /<p\b[^>]*>段\d+/.test(line) && line.trim().endsWith("</p>"));
      for (let count = 1 + Math.floor(random() * 2); count > 0 && worded.length > 0; count--) {
        const [{ index }] = worded.splice(Math.floor(random() * worded.length), 1);
        lines[index] = lines[index].replace(/<\/p>\s*$/, ` e${++outside}y</p>`);
      }
      next = lines.join("\n");
    } else if (kind === "delete") {
      const found = [...html.matchAll(/\n[ \t]*<p\b[^>]*>段\d+[^<]*<\/p>/g)];
      if (found.length > 2) {
        const hit = pick(found);
        for (const word of typed) if (hit[0].includes(word)) agentRemoved.add(word);
        next = html.slice(0, hit.index) + html.slice(hit.index + hit[0].length);
      }
    } else if (kind === "rewrite") {
      next = html.replace(/(段\d+ )/, `$1改${++outside}y `);
    } else if (snapshots.length > 3) {
      next = snapshots[Math.max(0, snapshots.length - 2 - Math.floor(random() * 3))];
    }
    if (next === html) return `outside ${kind} (nothing)`;
    // Of the reader's words the page shows that the file holds, those the old copy takes out (fuzz-markdown.mjs's rule: a word
    // the reader took off the page itself, by an undo, is none of them).
    const shown = kind === "old" ? await page.evaluate(() => document.querySelector("main").textContent).catch(() => "") : "";
    const saved = kind === "old" ? typed.filter((word) => html.includes(word) && !next.includes(word) && shown.includes(word)) : [];
    await fs.writeFile(target, next);
    agentWrote = next;
    if (saved.length) {
      // The reader's saved words an old copy took out: on a card or back in the file, once the page heard it.
      const until = Date.now() + 10000;
      let left = saved;
      while (Date.now() < until && left.length > 0) {
        await sleep(300);
        const [cards, file] = [await cardsText(), await read()];
        left = left.filter((word) => !cards.includes(word) && !file.includes(word));
      }
      if (left.length > 0) problem ??= `an old copy took the reader's saved words out, and no card holds them: ${left.join(" ")}`;
    }
    return `outside ${kind}`;
  };

  await into(0.5, false);
  for (let step = 0; step < steps && !problem; step++) {
    const roll = random();
    let op;
    try {
      if (!(await focused())) await into(random(), false);
      if (roll < 0.38) {
        const word = ` r${++serial}x`;
        typed.push(word.trim());
        await page.keyboard.type(word);
        op = `type${word}`;
      } else if (roll < 0.46) {
        await page.keyboard.press("Enter");
        op = "Enter";
      } else if (roll < 0.53) {
        await page.keyboard.press("Backspace");
        op = "Backspace";
      } else if (roll < 0.62) {
        await into(random(), random() < 0.5);
        op = "move";
      } else if (roll < 0.66) {
        await combo(["Control"], "z");
        op = "undo";
      } else if (roll < 0.68) {
        await combo(["Control", "Shift"], "z");
        op = "redo";
      } else if (roll < 0.78) {
        await combo(["Control"], "s");
        await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")), { timeout: 4000 }).catch(() => {});
        op = "save";
      } else if (roll < 0.86) {
        await sleep(400 + Math.floor(random() * 800));
        op = "pause";
      } else {
        op = await writeOutside();
        await sleep(200 + Math.floor(random() * 1800));
      }
    } catch (error) {
      op = `${op ?? "step"} failed: ${error.message}`;
      await t.ready().catch(() => {});
    }
    ops.push(op);
    await sleep(40);
    const now = await read();
    sound(now, `after step ${step} (${op})`);
    snapshots.push(now);
    const errors = t.takeErrors();
    if (errors.length > 0) problem ??= `a page error after step ${step} (${op}): ${errors.join(" | ")}`;
  }

  // The end: everything saved or held.
  if (!problem) {
    await combo(["Control"], "s").catch(() => {});
    await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")) && !document.documentElement.hasAttribute("data-ge-behind"), { timeout: 25000 }).catch(() => {});
    await sleep(2500);
    await page.waitForFunction(() => ["saved", "held"].includes(document.documentElement.getAttribute("data-ge-save")) && !document.documentElement.hasAttribute("data-ge-behind"), { timeout: 15000 }).catch(() => {});
    const now = await state();
    const html = await read();
    sound(html, "at the end");
    if (!["saved", "held"].includes(now)) problem ??= `never saved: ${now}`;
    const cards = await cardsText();
    const onPage = await page.evaluate(() => {
      const main = document.querySelector("main").cloneNode(true);
      main.querySelectorAll(".ge-conflicts, .ge-conflict, [data-doc-dev]").forEach((node) => node.remove());
      return main.textContent;
    });
    const missing = typed.filter((word) => onPage.includes(word) && !html.includes(word) && !cards.includes(word) && !agentRemoved.has(word));
    if (missing.length > 0) problem ??= `words of the reader's on the page in neither the file nor a card (${now}): ${missing.join(" ")}`;
    if (!problem && now === "saved" && cards.trim() === "") {
      const mine = await page.evaluate(shape);
      await page.goto(address, { waitUntil: "load" });
      await t.ready();
      t.takeErrors().filter((error) => !/ERR_INCOMPLETE_CHUNKED_ENCODING|ERR_ABORTED/.test(error)).forEach((error) => { problem ??= `a page error on the page opened anew: ${error}`; });
      const theirs = await page.evaluate(shape);
      if (mine !== theirs) problem = `the page differs from the file's view\n    page: ${mine}\n    file: ${theirs}`;
    } else if (!problem) notes.push(`ended ${now}, ${await page.evaluate(() => document.querySelectorAll(".ge-conflict").length).catch(() => "?")} card(s)`);
    const errors = t.takeErrors();
    if (errors.length > 0) problem ??= `a page error at the end: ${errors.join(" | ")}`;
  }
  if (nativeId) notes.push(awaitingId ? "its Native ID given and kept (at the end the Agent's old copy without it, Gallery not having written since)" : "its Native ID given and kept");
  return { problem, ops, file: (await read()).replace(/\n/g, "⏎").slice(0, 1600), notes };
}
