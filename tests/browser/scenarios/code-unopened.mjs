import fs from "node:fs/promises";
import path from "node:path";
import { markdownOfSize } from "../../fixtures/formats/generate.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A code block the reader has not clicked into yet (docs/editor.md "Code blocks": its text is not editable until a press opens it),
// named by a commit about something else, then typed into: the words are in the file. Before 0.5.4 such a commit had the page take
// its code for gone from the file (docs/editor.md "Commits"), and what was typed there afterwards was never saved, nothing said.
// codeUnopenedSaves, on a Markdown page and on a Gallery document, no code block opened before its own step:
//   - a paragraph made right below it; one right above it; the paragraph below deleted, and brought back by Ctrl+Z; that paragraph
//     moved above it; the paragraph above it turned into a quote; itself moved; deleted and brought back; its title typed in; its
//     language picked; one in a quote, a paragraph made above it there;
//   - each saved, then a click in its code and a word typed at the end of its line: in the file, every other byte as it was (a
//     Gallery document's blocks), and on the page opened anew.
// codeUnopenedLater, on a Markdown of 1000 text blocks and more told to prepare none by itself ("gallery-edit:prepare": "guards",
//   docs/editor.md "Preparing later"): words typed at the end of a disclosure of 150 paragraphs, its title far above still waiting,
//   then in that title; far down, a paragraph made beside a code block, a table and a list, then words typed in that code, that
//   table's last cell and that list's last item: in the file, there alone; and the same beside others deleted and brought back.
// codeUnopenedAsked, the page's last net (docs/editor.md "A text block nothing sends"): a code block's code made one the commits know
//   nothing of (its identity and its marks taken off, as no step of the reader's does), then typed in: asked of the file, and in it. A
//   title put on a code block with none, which the file has no text block for: 未保存, framed in red and said; none of it once emptied.
// codeUnopenedRecovered, one taken up by the next page (docs/editor.md "Crash buffer"): deleted on the page and in the file by an Agent
//   as well, the commit's answer on its way or lost, brought back by Ctrl+Z, the page opened anew: its code written back as it was, line
//   breaks and signs with it, never the words of the block that stands at its number in the page opened now; the rest as it was. The
//   answer taken in first, then Ctrl+Z on the same page: the same. And moved, taken out by an Agent, brought back by 恢复我的 on its card.

// One of the cases: its code's name (let <name> = 1;), what stands in the note around it, what is done, and the note after it.
const fence = (name, info = "js") => `\`\`\`${info}\nlet ${name} = 1;\n\`\`\``;
const around = (number, name, info) => `${number}前\n\n${fence(name, info)}\n\n${number}后`;
const CASES = [
  {
    says: "a paragraph made below it", name: "one", before: around("一", "one"), after: `一前\n\n${fence("one")}\n\n一新\n\n一后`,
    async act(t) {
      await t.caret("一后", { where: "start" });
      await t.press("Enter");
      await t.press("ArrowUp");
      await t.type("一新");
    },
  },
  {
    says: "a paragraph made above it", name: "two", before: around("二", "two"), after: `二前\n\n二新\n\n${fence("two")}\n\n二后`,
    async act(t) {
      await t.caret("二前");
      await t.press("Enter");
      await t.type("二新");
    },
  },
  {
    says: "the paragraph below it deleted, Ctrl+Z", name: "three", before: around("三", "three"),
    async act(t) {
      await t.caret("三后");
      await t.press("Escape");
      await t.press("Delete");
      await t.settle();
      await t.combo("Control", "z");
    },
  },
  {
    says: "the paragraph below it moved above it", name: "four", before: around("四", "four"), after: `四前\n\n四后\n\n${fence("four")}`,
    async act(t) {
      await t.caret("四后");
      await t.press("Escape");
      await t.combo(["Control", "Shift"], "ArrowUp");
    },
  },
  {
    says: "the paragraph above it turned into a quote", name: "five", before: around("五", "five"), after: `> 五前\n\n${fence("five")}\n\n五后`,
    async act(t) {
      await t.caret("五前", { where: "start" });
      await t.type("> ");
    },
  },
  {
    says: "itself moved", name: "six", before: around("六", "six"), after: `六前\n\n六后\n\n${fence("six")}`,
    async act(t) {
      await t.caret("六前");
      await t.press("Escape");
      await t.press("ArrowDown");
      await t.combo(["Control", "Shift"], "ArrowDown");
    },
  },
  {
    says: "itself deleted, Ctrl+Z", name: "seven", before: around("七", "seven"),
    async act(t) {
      await t.caret("七前");
      await t.press("Escape");
      await t.press("ArrowDown");
      await t.press("Delete");
      await t.settle();
      await t.combo("Control", "z");
    },
  },
  {
    says: "its title typed in", name: "eight", before: around("八", "eight", 'js title="eight.js"'), after: around("八", "eight", 'js title="eight.jsx"'),
    async act(t) {
      await t.caret("eight.js");
      await t.type("x");
    },
  },
  {
    says: "its language picked", name: "nine", before: around("九", "nine"), after: around("九", "nine", "python"),
    async act(t) {
      await press(t, "nine", ".doc-code-language");
      await t.type("py");
      await t.press("Enter");
    },
  },
  {
    says: "in a quote, a paragraph made above it there", name: "ten", before: quoted(around("十", "ten")), after: quoted(`十前\n\n十新\n\n${fence("ten")}\n\n十后`),
    async act(t) {
      await t.caret("十前");
      await t.press("Enter");
      await t.type("十新");
    },
  },
];
function quoted(text) {
  return text.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n");
}

// The middle of the code block named `name` (null: the page's first; its part `selector`) in the window, the pointer over it; a click there.
async function press(t, name, selector) {
  const at = () => t.page.evaluate(({ name, selector }) => {
    const block = [...document.querySelectorAll("main .doc-code")].find((node) => name === null || node.textContent.includes(`let ${name} = `));
    const part = block?.querySelector(selector);
    if (!part) return null;
    const rect = part.getBoundingClientRect();
    if (rect.top < 80 || rect.bottom > innerHeight - 80) block.scrollIntoView({ block: "center" });
    const now = part.getBoundingClientRect();
    return { x: now.left + Math.min(now.width / 2, 90), y: now.top + now.height / 2 };
  }, { name, selector });
  const near = await at();
  if (!near) throw new Error(`no code block ${name} with ${selector}`);
  await t.page.mouse.move(near.x, near.y, { steps: 2 });
  await t.sleep(120);
  const { x, y } = await at();
  await t.page.mouse.click(x, y);
  await t.sleep(200);
}
// Whether the code block named `name` was opened for editing (a press on its code).
const opened = (t, name) => t.page.evaluate((name) => Boolean([...document.querySelectorAll("main .doc-code")].find((node) => node.textContent.includes(`let ${name} = `))?.querySelector('pre > code[contenteditable="true"]')), name);
// A click in its code, `word` typed at the end of its line.
async function typeIn(t, name, word) {
  await press(t, name, ":scope > pre");
  await t.press("End");
  await t.type(word);
}

// A Gallery document of the note's blocks, and its blocks as the note writes them (one reading for both kinds of page).
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function htmlOf(note) {
  const code = (info, text) => {
    const title = /title="([^"]*)"/.exec(info)?.[1];
    return `<div class="doc-code" data-language="${info.split(" ")[0]}">${title ? `<div class="doc-code-title">${title}</div>` : ""}<pre><code>${escape(text)}</code></pre></div>`;
  };
  const blocks = (text) => [...text.matchAll(/```(\S[^\n]*)\n([\s\S]*?)\n```|((?:>[^\n]*\n?)+)|# ([^\n]+)|([^\n]+)/g)].map(([, info, inner, quote, title, words]) => (
    info ? code(info, inner) : quote ? `<blockquote>\n${blocks(quote.replace(/^> ?/gm, ""))}\n</blockquote>` : title ? `<header class="doc-header"><h1 class="doc-title">${title}</h1></header>` : `<p>${words}</p>`)).join("\n");
  return blocks(note);
}
const noteOf = (t, html) => t.page.evaluate((html) => {
  const blocks = (box) => [...box.children].filter((node) => !node.matches("script, style")).map((node) => {
    if (node.matches("header")) return `# ${node.textContent.trim()}`;
    if (node.matches(".doc-code")) {
      const title = node.querySelector(":scope > .doc-code-title")?.textContent;
      return `\`\`\`${node.getAttribute("data-language")}${title ? ` title="${title}"` : ""}\n${node.querySelector("pre").textContent}\n\`\`\``;
    }
    if (node.matches("blockquote")) return blocks(node).split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n");
    return node.textContent.trim();
  }).join("\n\n");
  return `${blocks(new DOMParser().parseFromString(html, "text/html").querySelector("main"))}\n`;
}, html);

// The file once it reads `expected`, or what it reads after a while.
async function becomes(t, read, expected, timeout = 6000) {
  const until = Date.now() + timeout;
  let now = await read();
  while (now !== expected && Date.now() < until) {
    await t.sleep(200);
    now = await read();
  }
  return now;
}
// The parts of two texts that differ, for a check's detail.
function differs(now, expected) {
  let from = 0;
  while (from < now.length && now[from] === expected[from]) from++;
  return JSON.stringify({ file: now.slice(Math.max(0, from - 40), from + 90), expected: expected.slice(Math.max(0, from - 40), from + 90) });
}

async function runCases(t, kind, read, original) {
  let expected = original;
  for (const [index, each] of CASES.entries()) {
    const unopened = !(await opened(t, each.name));
    await each.act(t);
    await t.settle();
    expected = expected.replace(each.before, () => each.after ?? each.before);
    const acted = await becomes(t, read, expected);
    t.check(unopened && !(await opened(t, each.name)) && acted === expected, `${kind}: ${each.says}, saved; its code never opened`, differs(acted, expected));
    expected = acted; // (one that went another way is said once)
    const word = ` w${index + 1}`;
    await typeIn(t, each.name, word);
    await t.settle();
    expected = expected.replace(`let ${each.name} = 1;`, () => `let ${each.name} = 1;${word}`);
    const typed = await becomes(t, read, expected);
    t.check(typed === expected, `${kind}: then a word typed in its code: in the file, nothing else changed`, differs(typed, expected));
    expected = typed;
  }
  // Each word on the page opened anew.
  await t.page.reload({ waitUntil: "load" });
  await t.ready();
  const shown = await t.page.evaluate(() => [...document.querySelectorAll("main .doc-code pre")].map((node) => node.textContent.trim()));
  const missing = CASES.filter((each, index) => !shown.some((text) => text.includes(`let ${each.name} = 1; w${index + 1}`))).map((each) => each.name);
  t.check(missing.length === 0, `${kind}: every word on the page opened anew`, JSON.stringify({ missing, shown }));
  t.check((await read()) === expected, `${kind}: opening it wrote nothing`);
}

const NOTE = `# 没点开过的代码\n\n${CASES.map((each) => each.before).join("\n\n")}\n`;

export async function codeUnopenedSaves(t, { openHome, workbenchPost }) {
  const root = path.join(t.root, "unopened");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "note.md");
  await fs.writeFile(file, NOTE);
  await openNote(t, { openHome, workbenchPost }, root, "note.md");
  await runCases(t, "Markdown", () => fs.readFile(file, "utf8"), NOTE);

  await t.blank();
  await t.agentEdit((text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, attributes) => `<main${attributes}>\n${htmlOf(NOTE)}\n</main>`));
  await t.open();
  const read = async () => noteOf(t, await t.read());
  t.check((await read()) === NOTE, "the same note as a Gallery document", differs(await read(), NOTE));
  await runCases(t, "Gallery document", read, NOTE);
}

// The folder at `root` registered, and its page of `name` opened by itself.
async function openNote(t, { openHome, workbenchPost }, root, name) {
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  const doc = await t.page.evaluate(async ({ id, name }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === name)?.id ?? null, { id: folder.id, name });
  const address = `${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`;
  await t.page.goto(address, { waitUntil: "load" });
  await t.ready(30000);
  return address;
}

export async function codeUnopenedAsked(t) {
  await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, attributes) => `<main${attributes}>\n<header class="doc-header"><h1 class="doc-title">标题</h1></header>\n<p>前文</p>\n<div class="doc-code"><pre><code>let net = 1;</code></pre></div>\n<p>后文</p>\n</main>`));
  await t.open();
  const state = () => t.page.evaluate(() => ({ save: document.documentElement.getAttribute("data-ge-save"), drafts: document.documentElement.hasAttribute("data-ge-drafts"), flagged: [...document.querySelectorAll('[data-ge-flag="check"]')].map((node) => node.textContent), frames: document.querySelectorAll(".ge-flag").length }));
  await typeIn(t, "net", " a");
  await t.settle();
  t.check((await t.read()).includes("let net = 1; a"), "typed in the code: in the file");
  await t.page.evaluate(() => {
    const code = document.querySelector("main .doc-code pre > code");
    for (const name of ["data-ge-id", "data-ge-block"]) code.removeAttribute(name);
  });
  await t.type("b");
  await t.sleep(2500);
  await t.settle();
  const healed = await t.read();
  t.check(healed.includes("let net = 1; ab"), "its marks and its identity taken off, typed in again: asked of the file, and in it", healed.match(/<pre>[\s\S]*?<\/pre>/)?.[0]);
  t.check(!(await state()).drafts, "nothing left to say", JSON.stringify(await state()));

  await t.page.evaluate(() => {
    const title = document.createElement("div");
    title.className = "doc-code-title";
    for (const [name, value] of [["contenteditable", "true"], ["data-ge-new", ""], ["data-ge-kind", "codeTitle"], ["data-ge-caps", "plain"]]) title.setAttribute(name, value);
    document.querySelector("main .doc-code").prepend(title);
    title.focus();
  });
  await t.type("没有的");
  await t.page.waitForFunction(() => document.documentElement.hasAttribute("data-ge-drafts") && document.querySelector('[data-ge-flag="check"]'), { timeout: 8000 }).catch(() => {});
  await t.sleep(200);
  const held = await state();
  t.check(held.drafts && held.flagged.join() === "没有的" && held.frames === 1, "one the file has none of: not saved, framed", JSON.stringify(held));
  t.check((await t.status()).includes("没有保存"), "and said", await t.status());
  t.check(!(await t.read()).includes("没有的"), "none of it in the file");
  for (let count = 0; count < 3; count++) await t.press("Backspace");
  await t.page.waitForFunction(() => !document.documentElement.hasAttribute("data-ge-drafts") && !document.querySelector('[data-ge-flag="check"]') && document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 8000 }).catch(() => {});
  const emptied = await state();
  t.check(!emptied.drafts && emptied.flagged.length === 0 && emptied.save === "saved", "emptied: saved, no frame", JSON.stringify(emptied));
}

export async function codeUnopenedRecovered(t) {
  const code = "if (a &lt; b) {\n  go();\n\n  end();\n}";
  const block = `<div class="doc-code" data-language="js"><pre><code>${code}</code></pre></div>\n`;
  const whole = ["前文", code, "后文", "尾段"];
  // What the file holds: its paragraphs and its code, in order.
  const held = async () => [...(await t.read()).match(/<main[\s\S]*<\/main>/)[0].matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>|<p[^>]*>([^<]*)<\/p>/g)].map(([, lines, words]) => lines ?? words);
  const typeOn = async () => {
    await press(t, null, ":scope > pre");
    await t.press("End");
    await t.type(" // 再写");
    await t.settle();
    const now = await held();
    t.check(now.some((words) => words.includes(" // 再写") && words.replace(" // 再写", "") === code), "typed in then: in the file", JSON.stringify(now));
  };
  for (const how of ["taken in", "on its way", "lost"]) {
    await t.blank();
    await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, attributes) => `<main${attributes}>\n<header class="doc-header"><h1 class="doc-title">标题（${how}）</h1></header>\n<p>前文</p>\n${block}<p>后文</p>\n<p>尾段</p>\n</main>`));
    await t.open();
    await t.offline();
    await t.caret("前文");
    await t.press("Escape");
    await t.press("ArrowDown");
    await t.press("Delete");
    await t.agentEdit((text) => text.replace(/<div class="doc-code"[\s\S]*?<\/pre><\/div>\n/, ""));
    t.check((await held()).join() === "前文,后文,尾段", `the answer ${how}: the code deleted on the page, and in the file by an Agent`, JSON.stringify(await held()));
    if (how === "taken in") { // the page knows the file has none of it before Ctrl+Z: no page opened anew
      await t.offline(false);
      await t.combo("Control", "s");
      await t.settle();
      await t.combo("Control", "z");
      const now = await becomes(t, async () => JSON.stringify(await held()), JSON.stringify(whole));
      t.check(now === JSON.stringify(whole), "brought back by Ctrl+Z: its code as it was", now);
      await typeOn();
      continue;
    }
    if (how === "lost") await t.loseAnswer();
    else await t.hold();
    await t.combo("Control", "s");
    if (how === "lost") {
      await t.page.waitForFunction(() => document.documentElement.getAttribute("data-ge-save") === "offline", { timeout: 8000 });
      await t.offline(); // (not sent again by this page)
    } else await t.held();
    await t.combo("Control", "z");
    await t.sleep(600);
    const back = await t.page.evaluate(() => Boolean(document.querySelector("main .doc-code pre[data-ge-code]")));
    t.check(back && !(await held()).includes(code), "brought back by Ctrl+Z, never opened, not in the file yet", JSON.stringify({ back, held: await held() }));
    await t.page.reload({ waitUntil: "load" });
    const until = Date.now() + 10000;
    while (JSON.stringify(await held()) !== JSON.stringify(whole) && Date.now() < until) await t.sleep(200);
    t.check(JSON.stringify(await held()) === JSON.stringify(whole), "the page opened anew writes it back, its code as it was, the rest as it was", JSON.stringify(await held()));
    await t.page.waitForFunction(() => document.querySelector("main .doc-code pre")?.textContent.includes("end();") && document.documentElement.getAttribute("data-ge-save") === "saved", { timeout: 15000 }).catch(() => {});
    const shown = await t.page.evaluate(() => ({ save: document.documentElement.getAttribute("data-ge-save"), code: document.querySelector("main .doc-code pre")?.textContent, panels: document.querySelectorAll(".ge-conflict").length, left: Object.keys(localStorage).filter((key) => /:(pending|lost):/.test(key)) }));
    t.check(shown.save === "saved" && shown.code?.includes("go();") && shown.panels === 0 && shown.left.length === 0, "and shows it: saved, no card, nothing left behind", JSON.stringify(shown));
    await typeOn();
  }

  // Moved by the reader, taken out by an Agent's write from the copy it had read before, and kept: 恢复我的 on its card.
  await t.blank();
  await t.agentEdit((text) => text.replace(/<main([^>]*)>[\s\S]*<\/main>/, (_, attributes) => `<main${attributes}>\n<header class="doc-header"><h1 class="doc-title">标题（卡片）</h1></header>\n<p>前文</p>\n${block}<p>后文</p>\n<p>尾段</p>\n</main>`));
  const copy = await t.read();
  await t.open();
  await t.caret("前文");
  await t.press("Escape");
  await t.press("ArrowDown");
  await t.combo(["Control", "Shift"], "ArrowDown");
  await t.settle();
  const moved = JSON.stringify(["前文", "后文", code, "尾段"]);
  t.check(JSON.stringify(await held()) === moved, "moved, saved", JSON.stringify(await held()));
  await t.agentEdit(() => copy.replace(block, ""));
  await t.page.waitForSelector(".ge-conflict", { timeout: 10000 });
  await t.page.evaluate(() => [...document.querySelectorAll(".ge-conflict button")].find((node) => node.textContent.trim() === "恢复我的").click());
  const kept = await becomes(t, async () => JSON.stringify(await held()), moved);
  t.check(kept === moved, "taken out by an Agent, 恢复我的: its code as it was, where the reader moved it", kept);
  await t.settle();
  await typeOn();
}

export async function codeUnopenedLater(t, { openHome, workbenchPost }) {
  const root = path.join(t.root, "unopened-long");
  await fs.mkdir(root, { recursive: true });
  const file = path.join(root, "long.md");
  const part = (tail) => `码前${tail}\n\n${fence(`far${tail}`)}\n\n码后${tail}\n\n| 列 | 值 |\n| --- | --- |\n| 表${tail} | 格${tail} |\n\n表后${tail}\n\n- 项${tail}一\n- 项${tail}二\n\n项后${tail}`;
  const long = `<details open>\n<summary>远题</summary>\n\n${Array.from({ length: 150 }, (_, index) => `折叠里第${index + 1}段`).join("\n\n")}\n\n</details>`;
  const original = `${markdownOfSize(120 * 1024).trimEnd()}\n\n${part("A")}\n\n${long}\n\n${part("B")}\n`;
  await fs.writeFile(file, original);
  await openHome(t);
  await t.page.evaluate(() => localStorage.setItem("gallery-edit:prepare", "guards"));
  const address = await openNote(t, { openHome, workbenchPost }, root, "long.md");
  const read = () => fs.readFile(file, "utf8");
  const waiting = () => t.page.evaluate(() => window.__galleryOverlays?.()?.later?.left ?? null);
  try {
    let expected = original;
    const change = async (from, to, label) => {
      await t.settle();
      if (!expected.includes(from)) throw new Error(`the note has no ${JSON.stringify(from)}`);
      expected = expected.replace(from, () => to);
      const now = await becomes(t, read, expected, 10000);
      t.check(now === expected, label, differs(now, expected));
      expected = now;
    };
    t.check((await waiting()) > 800, "a long page, most of its blocks waiting", String(await waiting()));
    // The disclosure's last paragraph: its title, which that commit names the disclosure of, is far above and waits (a structural step prepares
    // every block of the page first, so this goes before them).
    await t.caret("折叠里第150段");
    await t.type("字");
    await change("折叠里第150段", "折叠里第150段字", "typed at the end of the long disclosure");
    const title = await t.page.evaluate(() => [...document.querySelectorAll("main summary [data-ge-block]")].find((node) => node.textContent.includes("远题"))?.getAttribute("contenteditable") ?? null);
    t.check((await waiting()) > 300 && title !== "true", "its title still waiting, and other blocks", JSON.stringify({ waiting: await waiting(), title }));
    await t.caret("远题");
    await t.type("字");
    await change("远题", "远题字", "then typed in its title");
    // A paragraph made after the code, after the table and after the list: each beside one never opened, or not prepared yet.
    for (const [before, made] of [["码后A", "码新"], ["表后A", "表新"], ["项后A", "项新"]]) {
      await t.caret(before, { where: "start" });
      await t.press("Enter");
      await t.press("ArrowUp");
      await t.type(made);
      await change(before, `${made}\n\n${before}`, `${made}: made`);
    }
    const typed = async (tail) => {
      await typeIn(t, `far${tail}`, " w");
      await change(`let far${tail} = 1;`, `let far${tail} = 1; w`, `typed in the code ${tail}`);
      await t.caret(`格${tail}`);
      await t.type("字");
      await change(`格${tail}`, `格${tail}字`, `typed in the table's cell ${tail}`);
      await t.caret(`项${tail}二`);
      await t.type("字");
      await change(`项${tail}二`, `项${tail}二字`, `typed in the list's item ${tail}`);
    };
    await typed("A");
    // The other three: the paragraph beside each deleted, saved, brought back.
    for (const beside of ["码后B", "表后B", "项后B"]) {
      await t.caret(beside);
      await t.press("Escape");
      await t.press("Delete");
      await t.settle();
      t.check(!(await becomes(t, read, null, 400)).includes(beside), `${beside}: deleted`);
      await t.combo("Control", "z");
      await change(beside, beside, `${beside}: brought back`);
    }
    await typed("B");
    await t.page.goto(address, { waitUntil: "load" });
    await t.ready(30000);
    const shown = await t.page.evaluate(() => document.querySelector("main").textContent);
    t.check(["let farA = 1; w", "let farB = 1; w", "格A字", "格B字", "项A二字", "项B二字", "远题字"].every((words) => shown.includes(words)), "all of it on the page opened anew");
  } finally {
    await t.page.evaluate(() => localStorage.removeItem("gallery-edit:prepare")).catch(() => {});
  }
}
