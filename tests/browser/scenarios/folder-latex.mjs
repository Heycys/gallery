import fs from "node:fs/promises";
import path from "node:path";
import { pageLink } from "../../../src/shared/page-links.mjs";
import { locateFiles } from "../folder-locate.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// A local folder's LaTeX sources (docs/folders.md "LaTeX"; tests/unit/latex-files.mjs has the colors' tokens, the outline's readings
// and the runtime's records):
// folderLatexFile: a thesis folder (a main.tex of sections, formulas, a list, comments and Chinese; a chapter with a byte-order mark and
//   CRLF; a .bib; what a compile leaves: a .aux, a .log). The sidebar lists the .tex and the .bib with the LaTeX icon, the .log as a text
//   file, never the .aux; the .tex opens on the text surface: its words in TeX's colors and never in red (stex's false errors made calm),
//   the code's monospace, line numbers, 查找, 显示 and 大纲 in the top bar, no 只读, its facts (TEX); 大纲 lists its sections by level and
//   takes the caret to one; a section typed is saved in the file (every other byte as it was) and shows in 大纲 a moment after; Ctrl+/
//   comments the line with % and takes it off again; another program's write is shown; the search finds its words, quick open its name;
//   显示的格式 hides LaTeX (the .tex and .bib leave the column, the .log stays) and shows it again; the chapter typed in keeps its mark
//   and CRLF, and a line an input method composes is written once it ends.
// folderLatexBib: a .bib on the text surface: its entries colored, 大纲 its keys, an entry typed saved and listed, Ctrl+/ with %; a .bst
//   colored too.
// GALLERY_LATEX_SHOTS=<folder> takes the pictures (light and dark).

const SHOTS = process.env.GALLERY_LATEX_SHOTS ?? "";
const shot = async (t, name, clip = null) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(450);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), ...(clip ? { clip } : {}) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(200);
};
const write = async (file, text) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
};
const BOM = String.fromCharCode(0xfeff);

const MAIN = String.raw`\documentclass[12pt]{article}
\usepackage{amsmath}
\usepackage{ctex} % 中文支持
\title{量子退火在组合优化中的应用}
\author{张三}

\begin{document}
\maketitle

\section{引言}\label{sec:intro}
组合优化问题广泛存在于物流与调度中。本文讨论量子退火（quantum annealing）的方法，
参见 \cite{kadowaki98} 与图~\ref{fig:flow}。

\subsection{问题描述}
给定图 $G = (V, E)$，目标是最小化能量函数
\begin{equation}
  H(\sigma) = -\sum_{i<j} J_{ij}\,\sigma_i \sigma_j - \sum_i h_i \sigma_i
\end{equation}
其中 $\sigma_i \in \{-1, +1\}$。

\subsection{主要贡献}
\begin{itemize}
  \item 提出一种新的退火调度；
  \item 在 50\% 的实例上优于模拟退火； % TODO: 补充数据
  \item 给出收敛性证明。
\end{itemize}

\section{方法}
% 下面这段之后再改
\begin{align}
  T(t) &= T_0 \left(1 - \frac{t}{\tau}\right) \\
  \Gamma(t) &= \Gamma_0 \, e^{-t/\tau}
\end{align}

\end{document}
`;
const BIB = `% 参考文献
@article{kadowaki98,
  author  = {Kadowaki, Tadashi and Nishimori, Hidetoshi},
  title   = {Quantum annealing in the transverse {Ising} model},
  journal = {Physical Review E},
  volume  = 58,
  number  = 5,
  pages   = {5355--5363},
  year    = 1998,
}

@book{lamport94,
  author    = "Leslie Lamport",
  title     = {{\\LaTeX}: A Document Preparation System},
  publisher = {Addison-Wesley},
  year      = 1994,
}
`;
const BST = `% a style
ENTRY { author title year } {} { label }
FUNCTION {output.bibitem}
{ newline$ "\\\\bibitem{" write$ cite$ write$ "}" write$ }
READ
`;

const docRow = (folder, relative) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${relative}"]`;
// The frame of the folder's text page of `name` (its title), its editor drawn; null when none comes in `timeout`.
async function textFrame(t, waitFor, folder, name, timeout = 20000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector("[data-tv-editor] .cm-content")), name).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
const framesSaid = async (t) => JSON.stringify(await Promise.all(t.page.frames().map(async (each) => ({ url: each.url(), body: await each.evaluate(() => document.body?.innerHTML.slice(0, 160) ?? "").catch((error) => String(error)) }))));
const caretLine = (frame) => frame.evaluate(() => {
  const node = getSelection()?.anchorNode;
  const line = (node?.nodeType === 1 ? node : node?.parentElement)?.closest(".cm-line");
  return line ? line.textContent : null;
});
const editorText = (frame) => frame.evaluate(() => [...document.querySelectorAll(".cm-content .cm-line")].map((line) => line.textContent).join("\n"));
// The colors the words are drawn in besides the text's own, and red's (the theme's --ge-red, which no word of TeX's should take).
const coloursOf = (frame) => frame.evaluate(() => {
  const content = document.querySelector(".cm-content");
  const base = getComputedStyle(content).color;
  const probe = document.createElement("span");
  probe.style.color = "var(--ge-red)";
  content.parentElement.append(probe);
  const red = getComputedStyle(probe).color;
  probe.remove();
  const words = [];
  for (const span of content.querySelectorAll(".cm-line span")) {
    const color = getComputedStyle(span).color;
    if (color !== base && span.textContent.trim()) words.push([span.textContent.trim(), color]);
  }
  return { base, red, colors: [...new Set(words.map(([, color]) => color))], words };
});
const outlineRows = (frame) => frame.evaluate(() => [...document.querySelectorAll("[data-tv-outline]:not([hidden]) .tv-ol-row")].map((row) => [row.textContent, Number(row.dataset.level)]));
const pressCtrl = async (t, key) => {
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press(key);
  await t.page.keyboard.up("Control");
};
// The caret at the start of the line whose text is `text` (clicked into the editor's line, then Home).
const caretTo = async (t, frame, text) => {
  const box = await frame.evaluate((text) => {
    const line = [...document.querySelectorAll(".cm-content .cm-line")].find((each) => each.textContent === text);
    if (!line) return null;
    line.scrollIntoView({ block: "center" });
    const rect = line.getBoundingClientRect();
    return { x: rect.left + 4, y: rect.top + rect.height / 2 };
  }, text);
  const outer = await (await frame.frameElement())?.boundingBox();
  if (!box || !outer) return false;
  await t.page.mouse.click(outer.x + box.x, outer.y + box.y);
  await t.page.keyboard.press("Home");
  return (await caretLine(frame)) === text;
};
// Asked of the workbench until its folders are read: GET /__gallery/workspace/<route>.
const asked = (t, waitFor, route) => t.page.evaluate(async (route) => {
  for (let tries = 0; tries < 60; tries += 1) {
    const answer = await (await fetch(`/__gallery/workspace/${route}`)).json();
    if (!answer.pending && !answer.scanning) return answer;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}, route);
const folderPost = (t, folder, route, body) => t.page.evaluate(async ({ folder, route, body }) => {
  const { token } = await (await fetch("/__gallery/workspace/info")).json();
  const response = await fetch(`/~${folder}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}, { folder, route, body });

export async function folderLatexFile(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "thesis");
  const mainFile = path.join(root, "main.tex");
  const chapterFile = path.join(root, "chapters", "intro.tex");
  await write(mainFile, MAIN);
  await write(chapterFile, `${BOM}\\chapter{绪论}\r\n研究背景与动机。\r\n`);
  await write(path.join(root, "refs.bib"), BIB);
  await write(path.join(root, "main.aux"), "\\relax\n\\citation{kadowaki98}\n");
  await write(path.join(root, "main.log"), "This is pdfTeX, Version 3.141592653\n");
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "main.tex"), { timeout: 10000 });

  // The sidebar: the .tex and the .bib as LaTeX (its icon), the .log a text file, no .aux.
  const rows = () => t.page.evaluate((id) => [...document.querySelectorAll(`.section[data-folder="${id}"] .row.folder-doc`)].map((row) => [row.dataset.path, row.dataset.format]).sort(), folder.id);
  t.check(JSON.stringify(await rows()) === JSON.stringify([["main.log", "text"], ["main.tex", "latex"], ["refs.bib", "latex"]]), "the .tex and the .bib listed as LaTeX, the .log as text, no .aux", JSON.stringify(await rows()));
  const icons = await t.page.evaluate((id) => Object.fromEntries([...document.querySelectorAll(`.section[data-folder="${id}"] .row.folder-doc`)].map((row) => [row.dataset.path, row.querySelector(".row-icon svg")?.outerHTML ?? ""])), folder.id);
  t.check(icons["main.tex"].includes('d="M15 13v-1H9l3 3-3 3h6v-1"') && icons["refs.bib"] === icons["main.tex"] && icons["main.log"] !== icons["main.tex"], "LaTeX's icon (a page with a Σ), the .log its own", JSON.stringify(icons));

  // The .tex on the text surface.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "main.tex"));
  const frame = await textFrame(t, waitFor, folder, "main.tex");
  t.check(Boolean(frame), "its page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await coloursOf(frame)).colors.length >= 4, 8000), "highlighted as TeX", JSON.stringify((await coloursOf(frame)).words.slice(0, 20)));
  const seen = await coloursOf(frame);
  const colorOf = (word) => seen.words.find(([each]) => each === word)?.[1];
  const comment = seen.words.find(([each]) => each.startsWith("% 中文支持"))?.[1];
  t.check(Boolean(colorOf("\\section") && comment && colorOf("\\section") !== comment), "a command and a comment each in a color of their own", JSON.stringify([colorOf("\\section"), comment]));
  t.check(Boolean(colorOf("G")) && colorOf("G") !== colorOf("\\section"), "math's letters colored apart", JSON.stringify(colorOf("G")));
  t.check(!seen.colors.includes(seen.red), "nothing in red (no false error: Chinese in the text, 50\\% in a list, \\, in math)", JSON.stringify(seen.words.filter(([, color]) => color === seen.red)));
  t.check((await frame.evaluate(() => document.querySelector("[data-font]")?.dataset.font)) === "mono", "in the code's monospace by default");
  t.check((await frame.evaluate(() => document.querySelectorAll(".cm-lineNumbers .cm-gutterElement").length)) >= 10, "its line numbers");
  t.check((await frame.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly"))) !== "true", "edited (not read only)");
  const bar = () => t.page.evaluate(() => ({ readonly: document.querySelector(".topbar .tb-readonly")?.textContent ?? "", tools: [...document.querySelectorAll(".topbar .tb-data-tool")].map((node) => node.dataset.tool) }));
  t.check(JSON.stringify(await bar()) === JSON.stringify({ readonly: "", tools: ["search", "view", "outline"] }), "查找, 显示 and 大纲 in the top bar, no 只读", JSON.stringify(await bar()));
  await t.page.evaluate(() => document.querySelector('.topbar .icon-btn[aria-label="操作"]').click());
  await t.page.waitForSelector(".menu-item", { timeout: 5000 });
  const more = await t.page.evaluate(() => ({ items: [...document.querySelectorAll(".menu .mi-label")].map((node) => node.textContent), facts: [...document.querySelectorAll(".menu .tb-data-facts > div")].map((node) => node.textContent) }));
  t.check(more.items.includes("历史版本") && more.items.includes("在外部编辑器中打开") && /^TEX · \d+ 行 · /.test(more.facts[0] ?? "") && more.facts[1] === "LF · UTF-8", "更多: 历史版本, 在外部编辑器中打开, its facts (TEX, its lines, LF, UTF-8)", JSON.stringify(more));
  await t.press("Escape");
  await t.sleep(200);

  // 大纲: its sections by level; a row takes the caret to its line.
  await frame.focus(".cm-content");
  await t.page.evaluate(() => document.querySelector('.topbar .tb-data-tool[data-tool="outline"]').click());
  const sections = [["引言", 1], ["问题描述", 2], ["主要贡献", 2], ["方法", 1]];
  t.check(await waitFor(t, async () => JSON.stringify(await outlineRows(frame)) === JSON.stringify(sections), 6000), "大纲: its sections, by level", JSON.stringify(await outlineRows(frame)));
  await t.page.mouse.move(5, 600);
  await shot(t, "1-tex-page");
  await frame.evaluate(() => [...document.querySelectorAll(".tv-ol-row")].find((row) => row.textContent === "方法").click());
  t.check(await waitFor(t, async () => (await caretLine(frame)) === "\\section{方法}", 5000), "a row of 大纲: the caret on its line", String(await caretLine(frame)));

  // A section typed before \end{document}: saved, every other byte as it was; 大纲 lists it a moment after.
  t.check(await caretTo(t, frame, "\\end{document}"), "the caret at \\end{document}", String(await caretLine(frame)));
  await t.page.keyboard.type("\\section{结论}");
  await t.page.keyboard.press("Enter");
  const typed = MAIN.replace("\n\\end{document}\n", "\n\\section{结论}\n\\end{document}\n");
  t.check(await waitFor(t, async () => (await fs.readFile(mainFile, "utf8")) === typed, 10000), "the section typed is saved: every other byte as it was", JSON.stringify((await fs.readFile(mainFile, "utf8")).slice(-80)));
  t.check(await waitFor(t, async () => JSON.stringify(await outlineRows(frame)) === JSON.stringify([...sections, ["结论", 1]]), 6000), "大纲 follows the typing", JSON.stringify(await outlineRows(frame)));

  // Ctrl+/: the line commented with %, saved; 大纲 lets it go; again: as it was.
  t.check(await caretTo(t, frame, "\\section{方法}"), "the caret on \\section{方法}");
  await pressCtrl(t, "/");
  const commented = typed.replace("\n\\section{方法}\n", "\n% \\section{方法}\n");
  t.check(await waitFor(t, async () => (await fs.readFile(mainFile, "utf8")) === commented, 10000), "Ctrl+/ comments the line with %", JSON.stringify((await fs.readFile(mainFile, "utf8")).slice(-260)));
  t.check(await waitFor(t, async () => !(await outlineRows(frame)).some(([text]) => text === "方法"), 6000), "a commented section leaves 大纲", JSON.stringify(await outlineRows(frame)));
  await pressCtrl(t, "/");
  t.check(await waitFor(t, async () => (await fs.readFile(mainFile, "utf8")) === typed, 10000), "Ctrl+/ again takes the % off", JSON.stringify((await fs.readFile(mainFile, "utf8")).slice(-260)));

  // Another program writes it: the page follows, with nothing unsent no card.
  await t.sleep(600);
  await fs.writeFile(mainFile, `${typed}% 外部的修改\n`);
  t.check(await waitFor(t, async () => (await editorText(frame)).includes("% 外部的修改"), 12000), "another program's write is shown", (await editorText(frame)).slice(-120));
  t.check(!(await frame.evaluate(() => Boolean(document.querySelector(".tv-conflicts .ge-conflict")))), "no conflict card");
  // Two places changed by another program, one above the caret and one below (the acceptance's first finding, 2026-12-15): the caret
  // stays in its word, a key typed lands there (it jumped to the first change, the key in the title; folderTextMerged too).
  const middle = "组合优化问题广泛存在于物流与调度中。本文讨论量子退火（quantum annealing）的方法，";
  t.check(await caretTo(t, frame, middle), "the caret on a line in the middle");
  for (let step = 0; step < 4; step++) await t.page.keyboard.press("ArrowRight");
  await t.sleep(600);
  const twice = (await fs.readFile(mainFile, "utf8")).replace("\\title{量子退火在组合优化中的应用}", "\\title{量子退火在组合优化中的应用（修订）}").replace("\\section{方法}\n", "\\section{方法与实验}\n");
  await fs.writeFile(mainFile, twice);
  t.check(await waitFor(t, async () => (await editorText(frame)).includes("（修订）") && (await editorText(frame)).includes("方法与实验"), 12000), "both places shown", (await editorText(frame)).slice(0, 120));
  await t.page.keyboard.type("X");
  const landed = twice.replace("组合优化问题广泛", "组合优化X问题广泛");
  t.check(await waitFor(t, async () => (await editorText(frame)).includes("组合优化X问题广泛"), 3000), "the key typed where the caret was, not in the other program's line", await editorText(frame).then((now) => JSON.stringify(now.slice(Math.max(0, now.indexOf("X") - 30), now.indexOf("X") + 30))));
  // Saved once the server's hold of the append above passes (an edit in the 20 s after a file was seen appended to waits: "Saving").
  t.check(await waitFor(t, async () => (await fs.readFile(mainFile, "utf8")) === landed, 35000), "saved so: every other byte the other program's", await fs.readFile(mainFile, "utf8").then((now) => JSON.stringify([now.length - landed.length, now.slice(Math.max(0, now.indexOf("X") - 30), now.indexOf("X") + 30)])));
  t.check(!(await frame.evaluate(() => Boolean(document.querySelector(".tv-conflicts .ge-conflict")))), "no conflict card");

  // The search reads its words; quick open finds the chapter by its name.
  const found = await asked(t, waitFor, `search?q=${encodeURIComponent("量子退火")}`);
  t.check((found?.results ?? []).some((result) => result.doc?.path === "main.tex"), "the search finds the .tex's words", JSON.stringify(found?.results?.map((result) => result.doc?.path ?? result.slug)));
  const named = await asked(t, waitFor, `names?q=${encodeURIComponent("intro.tex")}`);
  t.check((named?.results ?? []).some((result) => result.path === "chapters/intro.tex"), "quick open finds the chapter by its name", JSON.stringify(named?.results?.map((result) => result.path)));

  // 显示的格式: LaTeX hidden, the .tex and .bib leave the column, the .log stays; shown again.
  const hidden = await folderPost(t, folder.id, "/__gallery/folder/settings", { hidden: ["latex"] });
  t.check(hidden.status === 200, "LaTeX hidden in the folder's settings", JSON.stringify(hidden));
  t.check(await waitFor(t, async () => JSON.stringify(await rows()) === JSON.stringify([["main.log", "text"]]), 8000), "hidden: the .tex and .bib leave the column, the .log stays", JSON.stringify(await rows()));
  await folderPost(t, folder.id, "/__gallery/folder/settings", { hidden: [] });
  t.check(await waitFor(t, async () => (await rows()).length === 3, 8000), "shown again", JSON.stringify(await rows()));

  // The chapter: a line typed after its last keeps its byte-order mark and CRLF.
  const port = Number(new URL(t.home()).port);
  const chapterId = (await locateFiles(port, folder.id, ["chapters/intro.tex"]))["chapters/intro.tex"];
  await t.blank();
  await t.page.goto(`${t.home()}#~${folder.id}/${pageLink({ slug: chapterId, title: "intro.tex" })}`, { waitUntil: "load" });
  const chapter = await textFrame(t, waitFor, folder, "intro.tex");
  t.check(Boolean(chapter), "the chapter opens", chapter ? "" : await framesSaid(t));
  if (chapter) {
    t.check((await editorText(chapter)) === "\\chapter{绪论}\n研究背景与动机。\n", "its text without the mark, a line each", JSON.stringify(await editorText(chapter)));
    t.check(await caretTo(t, chapter, "研究背景与动机。"), "the caret on its second line");
    await t.page.keyboard.press("End");
    await t.page.keyboard.press("Enter");
    await t.page.keyboard.type("\\section{方法}");
    t.check(await waitFor(t, async () => (await fs.readFile(chapterFile, "utf8")) === `${BOM}\\chapter{绪论}\r\n研究背景与动机。\r\n\\section{方法}\r\n`, 10000), "a line typed: written with the file's CRLF, the byte-order mark kept", JSON.stringify(await fs.readFile(chapterFile, "utf8")));
    t.check([...(await fs.readFile(chapterFile)).subarray(0, 3)].join(",") === "239,187,191", "the mark's three bytes first");
    // An input method composing a line under it (CDP's composition, as tests/browser/scenarios/folder-text.mjs folderTextIme): the
    // composed words written once it ends, with the file's CRLF.
    await t.page.keyboard.press("End");
    await t.page.keyboard.press("Enter");
    const client = await t.page.createCDPSession();
    await client.send("Input.imeSetComposition", { text: "f", selectionStart: 1, selectionEnd: 1 });
    await client.send("Input.imeSetComposition", { text: "fangfa", selectionStart: 6, selectionEnd: 6 });
    await t.sleep(300);
    t.check((await editorText(chapter)).includes("\\section{方法}\nfangfa\n"), "composing: the composition in the editor", JSON.stringify(await editorText(chapter)));
    await client.send("Input.insertText", { text: "方法说明" });
    t.check(await waitFor(t, async () => (await fs.readFile(chapterFile, "utf8")) === `${BOM}\\chapter{绪论}\r\n研究背景与动机。\r\n\\section{方法}\r\n方法说明\r\n`, 10000), "the composed words written, CRLF kept", JSON.stringify(await fs.readFile(chapterFile, "utf8")));
    await client.detach().catch(() => {});
  }
  t.check(t.takeErrors().length === 0, "no page error");
  // The sidebar with the .tex listed, for the pictures.
  if (SHOTS) {
    await openHome(t);
    await t.page.waitForSelector(docRow(folder, "main.tex"), { timeout: 10000 });
    await t.page.mouse.move(5, 600);
    const box = await t.page.evaluate(() => {
      const rect = document.querySelector(".sidebar").getBoundingClientRect();
      return { x: rect.left, y: rect.top, width: rect.width, height: Math.min(rect.height, 520) };
    });
    await shot(t, "3-sidebar", box);
  }
}

export async function folderLatexBib(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "refs");
  const bibFile = path.join(root, "refs.bib");
  await write(bibFile, BIB);
  await write(path.join(root, "plain.bst"), BST);
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "refs.bib"), { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "refs.bib"));
  const frame = await textFrame(t, waitFor, folder, "refs.bib");
  t.check(Boolean(frame), "the .bib's page shows", frame ? "" : await framesSaid(t));
  if (!frame) return;
  t.check(await waitFor(t, async () => (await coloursOf(frame)).colors.length >= 4, 8000), "highlighted as BibTeX", JSON.stringify((await coloursOf(frame)).words.slice(0, 20)));
  const seen = await coloursOf(frame);
  const colorOf = (word) => seen.words.find(([each]) => each === word)?.[1];
  t.check(new Set([colorOf("@article"), colorOf("kadowaki98"), colorOf("author"), colorOf("{Physical Review E}")]).size === 4, "its type, key, field and value each in a color of their own", JSON.stringify([colorOf("@article"), colorOf("kadowaki98"), colorOf("author"), colorOf("{Physical Review E}")]));
  t.check(!seen.colors.includes(seen.red), "nothing in red");
  t.check((await frame.evaluate(() => document.querySelector(".cm-content").getAttribute("aria-readonly"))) !== "true", "edited");

  // 大纲: its entries' keys.
  await t.page.evaluate(() => document.querySelector('.topbar .tb-data-tool[data-tool="outline"]').click());
  t.check(await waitFor(t, async () => JSON.stringify(await outlineRows(frame)) === JSON.stringify([["kadowaki98", 1], ["lamport94", 1]]), 6000), "大纲: its entries by their keys", JSON.stringify(await outlineRows(frame)));
  await t.page.mouse.move(5, 600);
  await shot(t, "2-bib-page");

  // An entry typed at its end: saved, listed.
  await frame.focus(".cm-content");
  await pressCtrl(t, "End");
  await t.page.keyboard.type("@misc{zhang2024, title = {新的条目}, year = 2024}");
  const typed = `${BIB}@misc{zhang2024, title = {新的条目}, year = 2024}`;
  t.check(await waitFor(t, async () => (await fs.readFile(bibFile, "utf8")) === typed, 10000), "an entry typed is saved: every other byte as it was", JSON.stringify((await fs.readFile(bibFile, "utf8")).slice(-80)));
  t.check(await waitFor(t, async () => (await outlineRows(frame)).some(([text]) => text === "zhang2024"), 6000), "大纲 lists it", JSON.stringify(await outlineRows(frame)));
  // Ctrl+/ as BibTeX reads it (the acceptance's second finding, 2026-12-15: a % before a field's line made BibTeX drop the rest of
  // the entry, a % before every line of it left it read): on a field's line OPT before its name (BibTeX and biber ignore the field),
  // the entry still listed, the field the comment's color; again: as it was.
  t.check(await caretTo(t, frame, "  journal = {Physical Review E},"), "the caret on a field's line");
  await pressCtrl(t, "/");
  t.check(await waitFor(t, async () => (await fs.readFile(bibFile, "utf8")) === typed.replace("  journal = {", "  OPTjournal = {"), 10000), "Ctrl+/ on a field: OPT before its name", JSON.stringify((await fs.readFile(bibFile, "utf8")).slice(0, 200)));
  t.check((await outlineRows(frame)).some(([text]) => text === "kadowaki98"), "the entry still listed", JSON.stringify(await outlineRows(frame)));
  const off = await coloursOf(frame);
  t.check(Boolean(off.words.find(([word]) => word.startsWith("OPTjournal"))) && off.words.find(([word]) => word.startsWith("OPTjournal"))?.[1] === off.words.find(([word]) => word.includes("参考文献"))?.[1], "the field off: the comment's color", JSON.stringify(off.words.slice(0, 12)));
  await pressCtrl(t, "/");
  t.check(await waitFor(t, async () => (await fs.readFile(bibFile, "utf8")) === typed, 10000), "and back");
  // On the entry's first line: the entry in @comment{…} (BibTeX reads @comment as the word alone, biber the braces), 大纲 lets it go.
  t.check(await caretTo(t, frame, "@article{kadowaki98,"), "the caret on @article");
  await pressCtrl(t, "/");
  const wrapped = typed.replace("\n@article{", "\n@comment{article{").replace("  year    = 1998,\n}\n", "  year    = 1998,\n}}\n");
  t.check(await waitFor(t, async () => (await fs.readFile(bibFile, "utf8")) === wrapped, 10000), "Ctrl+/ on an entry: it in @comment{…}", JSON.stringify((await fs.readFile(bibFile, "utf8")).slice(0, 400)));
  t.check(await waitFor(t, async () => !(await outlineRows(frame)).some(([text]) => text === "kadowaki98"), 6000), "大纲 lets it go", JSON.stringify(await outlineRows(frame)));
  await pressCtrl(t, "/");
  t.check(await waitFor(t, async () => (await fs.readFile(bibFile, "utf8")) === typed, 10000), "and back");

  // The .bst: its words colored.
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, "plain.bst"));
  const bst = await textFrame(t, waitFor, folder, "plain.bst");
  t.check(Boolean(bst), "the .bst's page shows", bst ? "" : await framesSaid(t));
  if (bst) t.check(await waitFor(t, async () => (await coloursOf(bst)).colors.length >= 3, 8000), "highlighted as a BibTeX style", JSON.stringify((await coloursOf(bst)).words.slice(0, 12)));
  t.check(t.takeErrors().length === 0, "no page error");
}
