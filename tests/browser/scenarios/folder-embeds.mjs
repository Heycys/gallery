import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// folderEmbeds (S10 of the Obsidian alignment, E14; docs/folders.md "Embeds of notes"): a vault's Markdown page shows its `![[笔记]]`,
// `![[笔记#小节]]` and `![[笔记#^id]]` opened, as Obsidian's reading view does: a box of a 2px line of the accent down its left
// (light rgb(152 115 247), dark rgb(138 92 245)), its title the atom's words at 16px 600 on a line of 24px, 24px in from the line,
// the note's words 24px in too, at most 4000px high (a longer note scrolled in it), its button 24 × 24 at the top right corner, 4px in,
// at .85; read only. The page itself, A in B in A and the sixth level each a line saying why; a note not there stays a link. Nothing of
// a note's that runs reaches the page (an event's attribute, a script, a javascript: address); opened, nothing written; a word typed
// on the page written alone, its embeds shown still, an undo too; the note embedded changed outside: the box follows within 2 seconds;
// its button opens the note. The same page in a plain folder: links, as before, nothing written. What a note shows is what
// Obsidian's reading view shows of it: no `^id` of a block, no `%%comment%%`, no HTML comment. A long title goes on under the
// button, never under it (1280 and 375 wide). A press in a box (its title, the note's words) moves none of the page's selection, no
// format bar comes, Ctrl+B writes nothing, a letter typed goes where the caret was.
// folderEmbedsEdit: a block holding an embed prepared after its box is shown (gallery-edit:prepare=late, as a long page prepares
// the blocks far from the window) is no script's (data-ge-lock) and takes what is typed; an embed of a section of the page itself
// follows what is typed in that section, and the page written outside.

const LONG = "一个非常长的笔记名字用来看标题会不会和右上角的按钮叠在一起再长一点再长一点再长一点再长一点";
const filler = Array.from({ length: 220 }, (_, index) => `长文的第 ${index + 1} 段。`).join("\n\n");
const FILES = {
  "首页.md": [
    "# 首页", "", "整篇：", "", "![[另一篇]]", "", "一节：", "", "![[另一篇#小节]]", "", "一块：", "", "![[另一篇#^tgt]]", "",
    "自己：", "", "![[首页]]", "", "互相：", "", "![[甲]]", "", "危险：", "", "![[危险]]", "", "很深：", "", "![[L1]]", "",
    "很长：", "", "![[长]]", "", "里面：", "", "![[内]]", "", "没有：", "", "![[没有这篇]]", "", "注释：", "", "![[带注释]]", "",
    "长名字：", "", `![[${LONG}]]`, "", "最后一段。", "",
  ].join("\n"),
  "另一篇.md": "# 另一篇\n\n另一篇的第一段。 ^tgt\n\n## 小节\n\n小节里的话。\n",
  "甲.md": "甲的话。\n\n![[乙]]\n",
  "乙.md": "乙的话。\n\n![[甲]]\n",
  "危险.md": '<div onclick="window.__embedRan = 1">危险块<script>window.__embedRan = 2</script><img src="x.png" onerror="window.__embedRan = 3"></div>\n\n<a href="javascript:window.__embedRan = 4">坏链接</a>\n',
  "L1.md": "一层\n\n![[L2]]\n", "L2.md": "二层\n\n![[L3]]\n", "L3.md": "三层\n\n![[L4]]\n", "L4.md": "四层\n\n![[L5]]\n", "L5.md": "五层\n\n![[L6]]\n", "L6.md": "六层\n",
  "长.md": `# 长\n\n${filler}\n`,
  "子/内.md": "内的话，[旁边的](旁边.md)。\n",
  "子/旁边.md": "旁边的话。\n",
  "带注释.md": "注释前。 %%这是注释%% 注释后。\n\n%%\n块注释\n%%\n\n<!-- html 注释 -->\n\n块后 ^bid\n",
  [`${LONG}.md`]: "长名字的话。\n",
};
const OPEN = 'main .doc-md-atom[data-md-kind="embed"][data-ge-embed-open]';

async function openVault(t, { openHome, workbenchPost }, vault) {
  const root = path.join(t.root, vault ? "embeds-vault" : "embeds-plain");
  for (const [name, text] of Object.entries(FILES)) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), text);
  }
  if (vault) {
    await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
    await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  }
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${vault ? "the vault" : "the plain folder"} registered`);
  const ids = await t.page.evaluate(async (id) => {
    const level = async (dir) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=${encodeURIComponent(dir)}`)).json()).documents.map((each) => [each.path, each.id]);
    return Object.fromEntries([...(await level("")), ...(await level("子"))]);
  }, folder.id);
  const address = (name) => `${new URL(t.home()).origin}/~${folder.id}/generated/${ids[name]}.html`;
  const files = async () => Object.fromEntries(await Promise.all(Object.keys(FILES).map(async (name) => [name, await fs.readFile(path.join(root, name), "utf8")])));
  return { root, folder, ids, address, files };
}

// Each opened embed of the page's own (none of a note's): its words, its looks.
const boxes = (t) => t.page.evaluate(() => [...document.querySelectorAll('main .doc-md-atom[data-md-kind="embed"]')].filter((atom) => !atom.parentElement.closest("[data-ge-embed]")).map((atom) => {
  const style = getComputedStyle(atom);
  const box = atom.getBoundingClientRect();
  const button = atom.querySelector(':scope > [data-ge-embed="link"]');
  const body = atom.querySelector(':scope > [data-ge-embed="body"]');
  const first = body?.querySelector("[data-ge-embed-from]")?.firstElementChild ?? body?.firstElementChild;
  const at = button?.getBoundingClientRect();
  const lines = [...(body?.querySelectorAll("[data-ge-embed-note]") ?? [])].map((node) => node.textContent);
  return {
    href: atom.getAttribute("data-md-href"), open: atom.hasAttribute("data-ge-embed-open"), words: body?.innerText ?? "", lines,
    display: style.display, line: `${style.borderLeftWidth} ${style.borderLeftStyle} ${style.borderLeftColor}`, padding: style.paddingLeft, size: style.fontSize, weight: style.fontWeight, height: style.lineHeight,
    button: at && { w: at.width, h: at.height, top: Math.round(at.top - box.top), right: Math.round(box.right - at.right), opacity: getComputedStyle(button).opacity, color: getComputedStyle(button).color },
    inset: first ? Math.round(first.getBoundingClientRect().left - box.left) : null, max: body ? getComputedStyle(body).maxHeight : null, client: body?.clientHeight ?? 0, scroll: body?.scrollHeight ?? 0,
    editable: body ? body.isContentEditable : null,
  };
}));

// An opened embed's title (its atom's own words) beside its button: the right of each of its lines beside the button, the button's place.
const titleBeside = (t, href) => t.page.evaluate((href) => {
  const atom = [...document.querySelectorAll('main .doc-md-atom[data-md-kind="embed"][data-ge-embed-open]')].find((each) => each.getAttribute("data-md-href") === href && !each.parentElement.closest("[data-ge-embed]"));
  if (!atom) return null;
  atom.scrollIntoView({ block: "center" });
  const box = atom.getBoundingClientRect();
  const button = atom.querySelector(':scope > [data-ge-embed="link"]').getBoundingClientRect();
  const range = document.createRange();
  const rects = [];
  for (const node of atom.childNodes) {
    if (node.nodeType !== 3 || !node.data.trim()) continue;
    range.selectNodeContents(node);
    rects.push(...range.getClientRects());
  }
  const beside = rects.filter((rect) => (rect.top + rect.bottom) / 2 >= button.top && (rect.top + rect.bottom) / 2 <= button.bottom).map((rect) => rect.right);
  const first = atom.querySelector(':scope > [data-ge-embed="body"] [data-ge-embed-from]')?.firstElementChild?.getBoundingClientRect();
  return { lines: new Set(rects.map((rect) => Math.round(rect.top))).size, beside, buttonLeft: button.left, button: { top: Math.round(button.top - box.top), right: Math.round(box.right - button.right) }, inset: first ? Math.round(first.left - box.left) : null };
}, href);

export async function folderEmbeds(t, context) {
  const { waitFor } = context;
  const vault = await openVault(t, context, true);
  const before = await vault.files();
  await t.page.goto(vault.address("首页.md"), { waitUntil: "load" });
  await t.ready();
  const shown = await waitFor(t, async () => (await t.page.$$(OPEN)).length >= 7, 15000);
  t.check(shown, "the page's embeds of notes opened", JSON.stringify((await boxes(t)).map(({ href, open }) => ({ href, open }))));
  const byHref = async () => Object.fromEntries((await boxes(t)).map((box) => [box.href, box]));

  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(300);
    const all = await byHref();
    const one = all["另一篇"];
    const accent = scheme === "dark" ? "rgb(138, 92, 245)" : "rgb(152, 115, 247)";
    t.check(one?.display === "block" && one.line === `2px solid ${accent}` && one.padding === "24px", `${scheme}: a box, a 2px line of the accent down its left, 24px in`, JSON.stringify(one));
    t.check(one?.size === "16px" && one.weight === "600" && one.height === "24px", `${scheme}: its title 16px 600 on a line of 24px`, JSON.stringify(one));
    t.check(one?.inset === 26, `${scheme}: the note's words 24px in from the line`, JSON.stringify(one));
    const icon = scheme === "dark" ? "rgb(179, 179, 179)" : "rgb(92, 92, 92)";
    t.check(one?.button && one.button.w === 24 && one.button.h === 24 && one.button.top === 4 && one.button.right === 4 && one.button.opacity === "0.85" && one.button.color === icon, `${scheme}: its button 24 × 24 at the top right, 4px in, .85`, JSON.stringify(one?.button));
    t.check(one?.max === "4000px" && one.editable === false, `${scheme}: at most 4000px high, read only`, JSON.stringify(one));
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  const all = await byHref();
  t.check(all["另一篇"]?.words.includes("另一篇的第一段。") && all["另一篇"].words.includes("小节里的话。"), "the whole note", JSON.stringify(all["另一篇"]?.words));
  t.check(all["另一篇#小节"]?.words.includes("小节里的话。") && !all["另一篇#小节"].words.includes("第一段"), "a heading's part alone", JSON.stringify(all["另一篇#小节"]?.words));
  t.check(all["另一篇#^tgt"]?.words.includes("另一篇的第一段。") && !all["另一篇#^tgt"].words.includes("小节里"), "a block alone", JSON.stringify(all["另一篇#^tgt"]?.words));
  t.check(all["首页"]?.lines.join() === "这里嵌入的是这一页自己，不再展开。", "the page itself: a line saying so", JSON.stringify(all["首页"]));
  t.check(all["甲"]?.words.includes("乙的话。") && all["甲"].lines.join() === "这里会循环嵌入，不再展开。", "A in B in A: B shown, then a line saying so", JSON.stringify(all["甲"]));
  const deep = all.L1?.words ?? "";
  t.check(["一层", "二层", "三层", "四层", "五层"].every((word) => deep.includes(word)) && !deep.includes("六层") && all.L1.lines.join() === "嵌入超过 5 层，不再展开。", "five levels, the sixth said too deep", JSON.stringify(all.L1));
  t.check(all["长"]?.client === 4000 && all["长"].scroll > 4000, "a long note's box 4000px high, scrolled in it", JSON.stringify({ client: all["长"]?.client, scroll: all["长"]?.scroll }));
  t.check(all["没有这篇"] && !all["没有这篇"].open, "a note not there: a link, as before", JSON.stringify(all["没有这篇"]));
  t.check(all["危险"]?.words.includes("危险块") && all["危险"].words.includes("坏链接"), "a note of HTML shown", JSON.stringify(all["危险"]));
  // As Obsidian's reading view: no block id's marker, no comment of either kind.
  t.check(all["另一篇#^tgt"]?.words === "另一篇的第一段。" && !all["另一篇"]?.words.includes("^tgt"), "no ^tgt in the boxes", JSON.stringify([all["另一篇#^tgt"]?.words, all["另一篇"]?.words]));
  const noted = all["带注释"]?.words ?? "";
  t.check(noted.includes("注释前。") && noted.includes("注释后。") && noted.includes("块后") && !/%%|这是注释|块注释|<!--|html 注释|\^bid/.test(noted), "a note's comments and its ^bid none of its box", JSON.stringify(noted));
  // A long title goes on under its button, never under it; the note's words from the line under it, the box as wide as ever.
  for (const width of [null, 375]) {
    if (width) {
      await t.page.setViewport({ width, height: 900 });
      await t.sleep(400);
    }
    const long = await titleBeside(t, LONG);
    t.check(long && long.lines >= 2 && long.beside.length > 0 && long.beside.every((right) => right <= long.buttonLeft) && long.button.top === 4 && long.button.right === 4 && long.inset === 26, `${width ?? "default"} wide: a long title stops before its button, ${long?.lines} lines`, JSON.stringify(long));
  }
  await t.page.setViewport({ width: 1280, height: 900 });
  await t.sleep(300);
  const ran = await t.page.evaluate(() => {
    const atom = document.querySelector('[data-md-href="危险"]');
    atom.querySelector('[data-ge-embed="body"] div')?.click();
    return { ran: window.__embedRan ?? null, scripts: document.querySelectorAll("main script").length, handlers: [...document.querySelectorAll("main *")].filter((node) => [...node.attributes].some((each) => each.name.startsWith("on"))).length, javascript: document.querySelectorAll('main [href^="javascript:" i]').length };
  });
  t.check(ran.ran === null && ran.scripts === 0 && ran.handlers === 0 && ran.javascript === 0, "nothing of a note's that runs reaches the page", JSON.stringify(ran));
  await t.sleep(2500);
  t.check(JSON.stringify(await vault.files()) === JSON.stringify(before), "opened: nothing written", "");

  // A word typed on the page: written alone, the embeds shown still; undone, still.
  await t.page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent === "最后一段。");
    host.focus();
    getSelection().collapse(host.firstChild, host.firstChild.length);
  });
  await t.page.keyboard.type("加");
  const typed = await waitFor(t, async () => (await vault.files())["首页.md"].includes("最后一段。加"), 15000);
  const files = await vault.files();
  t.check(typed && files["首页.md"] === before["首页.md"].replace("最后一段。", "最后一段。加") && files["另一篇.md"] === before["另一篇.md"], "a word typed: written alone, the embeds by their source", JSON.stringify(files["首页.md"]));
  t.check((await t.page.$$(OPEN)).length >= 7, "the embeds shown still");
  await t.combo("Control", "z");
  const undone = await waitFor(t, async () => (await vault.files())["首页.md"] === before["首页.md"], 15000);
  await t.sleep(300);
  t.check(undone && (await t.page.$$(OPEN)).length >= 7, "undone: the file as it was, the embeds shown still", JSON.stringify((await vault.files())["首页.md"]));

  // A press in a box (the note's words, its title) moves none of the page's selection: the caret stays where it was, no format bar.
  await t.page.evaluate(() => {
    const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => node.textContent === "最后一段。");
    host.focus();
    getSelection().collapse(host.firstChild, host.firstChild.length);
  });
  const where = () => t.page.evaluate(() => {
    const selection = getSelection();
    return { words: selection.anchorNode?.textContent ?? null, offset: selection.anchorOffset, collapsed: selection.isCollapsed, bar: [...document.querySelectorAll(".ge-format:not(.ge-cell-bar):not([hidden])")].some((node) => node.getBoundingClientRect().width > 0) };
  });
  const caret = await where();
  for (const [label, part] of [["the note's words", "body"], ["its title", "title"]]) {
    const point = await t.page.evaluate((part) => {
      const atom = document.querySelector('main [data-md-href="另一篇#小节"][data-ge-embed-open]');
      atom.scrollIntoView({ block: "center" });
      const range = document.createRange();
      if (part === "body") range.selectNodeContents(atom.querySelector('[data-ge-embed="body"] p').firstChild);
      else range.selectNodeContents([...atom.childNodes].find((node) => node.nodeType === 3 && node.data.trim()));
      const box = range.getBoundingClientRect();
      return { x: box.left + Math.min(20, box.width / 2), y: box.top + box.height / 2 };
    }, part);
    const url = t.page.url();
    await t.page.mouse.click(point.x, point.y);
    await t.sleep(600);
    const now = await where();
    t.check(JSON.stringify(now) === JSON.stringify(caret) && t.page.url() === url, `pressed on ${label}: the caret where it was, no format bar, the page stays`, JSON.stringify({ caret, now }));
  }
  // Ctrl+B, a letter, Backspace: each at that caret, never at the box.
  await t.combo("Control", "b");
  await t.sleep(1500);
  t.check((await vault.files())["首页.md"] === before["首页.md"], "Ctrl+B then: nothing written", JSON.stringify((await vault.files())["首页.md"]));
  await t.combo("Control", "b");
  await t.page.keyboard.type("x");
  const typedAt = await waitFor(t, async () => (await vault.files())["首页.md"] === before["首页.md"].replace("最后一段。", "最后一段。x"), 15000);
  t.check(typedAt, "a letter then: written where the caret was", JSON.stringify((await vault.files())["首页.md"]));
  await t.page.keyboard.press("Backspace");
  const back = await waitFor(t, async () => (await vault.files())["首页.md"] === before["首页.md"], 15000);
  const pressed = await byHref();
  t.check(back && pressed["另一篇#小节"]?.words.includes("小节里的话。") && !pressed["另一篇#小节"].words.includes("x") && (await t.page.$$(OPEN)).length >= 7, "Backspace then: the page as it was, the boxes as they were", JSON.stringify({ now: (await vault.files())["首页.md"], words: pressed["另一篇#小节"]?.words }));
  t.check((await vault.files())["另一篇.md"] === before["另一篇.md"], "and the note embedded not written");

  // The note changed outside: the boxes follow within 2 seconds.
  const changed = before["另一篇.md"].replace("小节里的话。", "外面改过的话。");
  await fs.writeFile(path.join(vault.root, "另一篇.md"), changed);
  const started = Date.now();
  const followed = await waitFor(t, async () => (await byHref())["另一篇#小节"]?.words.includes("外面改过的话。"), 8000);
  const took = Date.now() - started;
  t.check(followed && took <= 2000, `the note changed outside: followed in ${took}ms`, JSON.stringify((await byHref())["另一篇#小节"]?.words));

  // A link of a note shown: from that note (子/内.md's [旁边的](旁边.md) is 子/旁边.md: none at the page's folder), drawn found.
  const inner = await t.page.evaluate(() => {
    const link = document.querySelector('[data-md-href="内"] [data-ge-embed-from] a[href="旁边.md"]');
    link?.scrollIntoView({ block: "center" });
    const box = link?.getBoundingClientRect();
    return link ? { x: box.left + box.width / 2, y: box.top + box.height / 2, missing: link.hasAttribute("data-ge-missing"), opacity: getComputedStyle(link).opacity } : null;
  });
  t.check(inner && !inner.missing && inner.opacity === "1", "a link of a note shown: found from that note, drawn so", JSON.stringify(inner));
  if (inner) {
    await t.page.mouse.click(inner.x, inner.y);
    t.check(await waitFor(t, async () => t.page.url().includes(`/generated/${vault.ids["子/旁边.md"]}.html`), 10000), "and followed from it", t.page.url());
    await t.page.goto(vault.address("首页.md"), { waitUntil: "load" });
    await t.ready();
    await waitFor(t, async () => (await t.page.$$(OPEN)).length >= 7, 15000);
  }

  // Its button: the note opened.
  const button = await t.page.evaluate(() => {
    const node = document.querySelector('[data-md-href="另一篇"] > [data-ge-embed="link"]');
    node.scrollIntoView({ block: "center" });
    const box = node.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  });
  await t.page.mouse.click(button.x, button.y);
  const opened = await waitFor(t, async () => t.page.url().includes(`/generated/${vault.ids["另一篇.md"]}.html`), 10000);
  t.check(opened, "its button opens the note", t.page.url());

  // A plain folder: links, as before; nothing written.
  const plain = await openVault(t, context, false);
  const plainBefore = await plain.files();
  await t.page.goto(plain.address("首页.md"), { waitUntil: "load" });
  await t.ready();
  await t.sleep(2500);
  const plainShown = await t.page.evaluate(() => ({ opened: document.querySelectorAll("[data-ge-embed-open], [data-ge-embed]").length, words: document.querySelector("main")?.innerText.includes("![[另一篇]]") ?? false }));
  t.check(plainShown.opened === 0 && plainShown.words, "a plain folder: none opened, its words as written", JSON.stringify(plainShown));
  t.check(JSON.stringify(await plain.files()) === JSON.stringify(plainBefore), "a plain folder: nothing written");
}

// A vault of `files` of its own, registered: its documents' addresses, a file's text.
async function openFiles(t, { openHome, workbenchPost }, files, name) {
  const root = path.join(t.root, name);
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
  await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
  const folder = { root, id: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${name} registered`);
  const ids = Object.fromEntries(await t.page.evaluate(async (id) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.map((each) => [each.path, each.id]), folder.id));
  const address = (file) => `${new URL(t.home()).origin}/~${folder.id}/generated/${ids[file]}.html`;
  return { root, address, text: (file) => fs.readFile(path.join(root, file), "utf8"), write: (file, text) => fs.writeFile(path.join(root, file), text) };
}

// The caret at the end of the page's own last words in the block whose own words (none of a box's) start with `start`.
const caretAtEnd = (t, start) => t.page.evaluate((start) => {
  const own = (node) => {
    const copy = node.cloneNode(true);
    for (const box of copy.querySelectorAll("[data-ge-embed]")) box.parentNode.removeChild(box);
    return copy.textContent.trim();
  };
  const host = [...document.querySelectorAll("main [data-ge-block]")].find((node) => !node.closest("[data-ge-embed]") && own(node).startsWith(start));
  if (!host) return null;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let last = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement.closest(".doc-md-atom") && node.data.trim()) last = node;
  host.focus();
  getSelection().collapse(last, last.length);
  return { lock: host.getAttribute("data-ge-lock"), editable: host.getAttribute("contenteditable") };
}, start);

export async function folderEmbedsEdit(t, context) {
  const { waitFor } = context;
  // A page that prepares its blocks later (as a long page, 1000 text blocks on, does for those far from the window): the blocks
  // holding an embed prepared after their boxes are shown, none locked, a word typed beside an embed written.
  const files = {
    "首页.md": "# 首页\n\n前文 ![[另一篇|别名]] 后文。\n\n![[另一篇#小节]]\n\n最后一段。\n",
    "另一篇.md": "# 另一篇\n\n另一篇的第一段。 ^tgt\n\n## 小节\n\n小节里的话 $x^2$。\n",
    "自己.md": "# 自己\n\n## 本节\n\n本节的话。\n\n## 看\n\n![[自己#本节]]\n",
  };
  const vault = await openFiles(t, context, files, "embeds-edit");
  await t.page.evaluate(() => localStorage.setItem("gallery-edit:prepare", "late"));
  try {
    await t.page.goto(vault.address("首页.md"), { waitUntil: "load" });
    await t.ready();
    await waitFor(t, async () => (await t.page.$$(OPEN)).length >= 2, 15000);
    await t.sleep(3000);
    const holders = await t.page.evaluate(() => [...document.querySelectorAll("main [data-ge-block]")].filter((node) => !node.closest("[data-ge-embed]") && node.querySelector('.doc-md-atom[data-md-kind="embed"]')).map((node) => ({ lock: node.getAttribute("data-ge-lock"), open: Boolean(node.querySelector("[data-ge-embed-open]")) })));
    t.check(holders.length === 2 && holders.every((each) => each.lock === null && each.open), "prepared later: no block holding an embed locked", JSON.stringify(holders));
    const caret = await caretAtEnd(t, "前文");
    t.check(caret?.lock === null, "its caret placed", JSON.stringify(caret));
    await t.page.keyboard.type("乙");
    const typed = await waitFor(t, async () => (await vault.text("首页.md")) === files["首页.md"].replace("后文。", "后文。乙"), 10000);
    t.check(typed, "prepared later: a word typed beside an embed written, alone", JSON.stringify(await vault.text("首页.md")));
    // The note's formula drawn in its box, never counted the block's own.
    const formula = await t.page.evaluate(() => document.querySelector('main [data-md-href="另一篇#小节"] [data-ge-embed="body"] .doc-math-inline')?.textContent.length > 0);
    t.check(formula && (await vault.text("另一篇.md")) === files["另一篇.md"], "the note's formula drawn in its box, the note untouched");
  } finally {
    await t.page.evaluate(() => localStorage.removeItem("gallery-edit:prepare"));
  }

  // An embed of a section of the page itself: it follows what is typed in that section, and the page written outside.
  await t.page.goto(vault.address("自己.md"), { waitUntil: "load" });
  await t.ready();
  await waitFor(t, async () => (await t.page.$$(OPEN)).length >= 1, 15000);
  const words = () => t.page.evaluate(() => document.querySelector('main [data-md-href="自己#本节"] [data-ge-embed="body"]')?.innerText ?? "");
  t.check((await words()).includes("本节的话。"), "the page's own section shown", JSON.stringify(await words()));
  await caretAtEnd(t, "本节的话");
  await t.page.keyboard.type("丙");
  const followed = await waitFor(t, async () => (await vault.text("自己.md")).includes("本节的话。丙") && (await words()).includes("本节的话。丙"), 10000);
  t.check(followed, "typed in its own section: the box follows", JSON.stringify(await words()));
  await t.sleep(1500);
  await vault.write("自己.md", "# 自己\n\n## 本节\n\n外面改过的本节。\n\n## 看\n\n![[自己#本节]]\n");
  const outside = await waitFor(t, async () => (await words()).includes("外面改过的本节。"), 10000);
  t.check(outside, "written outside: the box follows", JSON.stringify(await words()));
}
