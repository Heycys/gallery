import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The spellings of a formula in a Markdown file (0.5.5; docs/folders.md "The page" *A formula's spellings*): `\(x\)`, `` $`x`$ ``, `\[ x \]`,
// `$$x$$` alone on its line, `$$` beside its TeX, a ```math fence, an environment by itself.
// folderMathForms  a plain folder's note of them, in a heading, a list, a quote, a table, a fold and a container of colons too, with what is no
//                  formula (a price, `\(foo\)`, `\[1\]`, a shell's `$$`) and a `$$` never closed over the end of the note, and the same note in a
//                  vault: each drawn by KaTeX, the others the words they are, all after the `$$` there, not a byte changed by opening it.
//                  Beside the same formula written `$x$` and `$$` alone on its lines: drawn alike. An inline one, a block and a fence changed
//                  in the formula's panel, one emptied (an inline one: gone), a word beside one typed, a paragraph put after a block, one deleted by its menu, Enter
//                  before a `$$` of words: that place alone, in the file's own spelling, and Ctrl+Z each back byte for byte. A `$$` closed by another program while the
//                  reader types under it: a formula, the words typed there still.

const SHOTS = process.env.GALLERY_MATH_SHOTS ?? "";
async function shot(t, name, { fullPage = false } = {}) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`), fullPage });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
}

const NOTE = String.raw`# 梯度下降的推导 \(\nabla f\)

设学习率为 \(\eta\)，第 $${"`"}t${"`"}$ 步的参数写作 $\theta_t$，更新的写法是：

\[
\theta_{t+1} = \theta_t - \eta \nabla f(\theta_t)
\]

损失函数写在一行里：
$$L(\theta) = \frac{1}{n} \sum_{i=1}^{n} (y_i - \hat{y}_i)^2$$

$$ \nabla L = -\frac{2}{n} X^\top (y - X\theta)
$$

${"```"}math
\eta_t = \frac{\eta_0}{1 + kt}
${"```"}

\begin{align}
a &= b + c \\
d &= e - f
\end{align}

- 收敛的条件是 \( 0 < \eta < 2/L \)。
  $$
  L = \lambda_{\max} $$
- 第二条。

> 引用里的：
> \[ E = mc^2 \]

::: tip 换个写法
$$p = mv$$
:::

| 量 | 记法 |
| - | - |
| 步长 | \(\eta_0\) |

不是公式的：价格 $5，正则 \(foo\)，参考 \[1\]，进程号 $$。

$$
x = 1

最后一段正文。
`;

// Each beside the same formula in Gallery's own spelling.
const BESIDE = String.raw`# 两种写法

$$
E = mc^2
$$

$$E = mc^2$$

\[ E = mc^2 \]

${"```"}math
E = mc^2
${"```"}

一样的 $x^2$ 和 \(x^2\) 和 $${"`"}x^2${"`"}$ 完。
`;

export async function folderMathForms(t, { openHome, workbenchPost, waitFor, openBlockMenu, clickControl }) {
  const { page } = t;
  await page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });
  const made = async (name, files, { vault = false } = {}) => {
    const root = path.join(await fs.mkdtemp(path.join(t.root, "math-")), name);
    await fs.mkdir(root, { recursive: true });
    if (vault) {
      await fs.mkdir(path.join(root, ".obsidian"), { recursive: true });
      await fs.writeFile(path.join(root, ".obsidian", "app.json"), "{}\n");
    }
    for (const [relative, text] of Object.entries(files)) await fs.writeFile(path.join(root, relative), text);
    const folder = { root, id: null };
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `${name} registered`);
    const open = async (relative) => {
      const doc = await page.evaluate(async ({ id, relative }) => (await (await fetch(`/~${id}/__gallery/folder/tree?dir=`)).json()).documents.find((each) => each.path === relative)?.id ?? null, { id: folder.id, relative });
      await page.goto(`${new URL(t.home()).origin}/~${folder.id}/generated/${doc}.html`, { waitUntil: "load" });
      await t.ready();
      await page.waitForFunction(() => document.querySelector("main .doc-math-block .katex"), { timeout: 10000 }).catch(() => {});
    };
    return { open, read: (relative) => fs.readFile(path.join(root, relative), "utf8"), write: (relative, text) => fs.writeFile(path.join(root, relative), text) };
  };
  const folder = await made("推导", { "note.md": NOTE, "两种写法.md": BESIDE });
  const vault = await made("库", { "note.md": NOTE }, { vault: true });
  const read = () => folder.read("note.md");
  const swapped = (from, to) => NOTE.replace(from, () => to); // (a "$$" of "to" no pattern of replace's)
  const written = async (expected, label) => {
    await waitFor(t, async () => (await read()) === expected, 10000);
    const now = await read();
    t.check(now === expected, label, JSON.stringify(now));
  };
  const undo = async (label) => {
    await t.combo("Control", "z");
    await t.settle();
    await written(NOTE, `${label}: Ctrl+Z, every byte as it was`);
  };
  // Each formula of the page in order: its kind, its TeX as KaTeX was given it, whether it is drawn, how it looks.
  const formulas = () => page.evaluate(() => [...document.querySelectorAll("main :is(.doc-math-inline, .doc-math-block)")].map((node) => {
    const drawn = node.querySelector(".katex");
    const box = node.getBoundingClientRect();
    return {
      kind: node.matches(".doc-math-block") ? "block" : "inline",
      tex: node.querySelector("annotation")?.textContent ?? node.textContent,
      drawn: Boolean(drawn) && !node.querySelector(".katex-error, .doc-math-invalid"),
      height: Math.round(box.height), size: drawn ? getComputedStyle(drawn).fontSize : null, align: getComputedStyle(node).textAlign, color: drawn ? getComputedStyle(drawn).color : null,
    };
  }));
  const tally = (all) => all.map((each) => each.kind[0]).join("");
  const words = () => page.evaluate(() => document.querySelector("main").innerText);
  const cards = () => page.evaluate(() => document.querySelectorAll(".ge-conflict").length);

  // ---------- drawn ----------
  for (const [place, name] of [[vault, "in a vault"], [folder, "in a plain folder"]]) {
    await place.open("note.md");
    const all = await formulas();
    // (The heading's, η, t and θ; five blocks; the item's inline one and its block, the quote's, the container's, the cell's.)
    t.check(tally(all) === "iiiibbbbbibbbi" && all.every((each) => each.drawn), `${name}: each spelling a formula, drawn`, JSON.stringify(all.map((each) => [each.kind, each.tex, each.drawn])));
    const text = await words();
    t.check(text.includes("价格 $5，正则 (foo)，参考 [1]，进程号 $$。"), `${name}: what is no formula, the words it is`, text);
    t.check(/\$\$\s+x = 1/.test(text) && text.includes("最后一段正文。"), `${name}: a $$ never closed, words, the rest of the note there`, text);
    t.check((await page.evaluate(() => document.querySelectorAll("main .doc-md-raw, main .doc-code").length)) === 0, `${name}: no read-only block, no code block`);
    t.check((await place.read("note.md")) === NOTE, `${name}: opened, not a byte of the file changed`);
    await shot(t, place === vault ? "note-vault" : "note-plain", { fullPage: true });
  }
  await folder.open("两种写法.md");
  const beside = await formulas();
  const alike = (some) => some.every((each) => ["tex", "height", "size", "align", "color"].every((key) => each[key] === some[0][key]));
  t.check(tally(beside) === "bbbbiii" && alike(beside.slice(0, 4)) && alike(beside.slice(4)), "drawn as the same formula in Gallery's own spelling beside it", JSON.stringify(beside));
  await shot(t, "beside");

  // ---------- changed in the formula's panel ----------
  await folder.open("note.md");
  const formula = async (tex) => {
    await page.evaluate((tex) => {
      for (const node of document.querySelectorAll("[data-math-target]")) node.removeAttribute("data-math-target");
      const node = [...document.querySelectorAll("main :is(.doc-math-inline, .doc-math-block)")].find((each) => each.querySelector("annotation")?.textContent.trim() === tex);
      node.setAttribute("data-math-target", "");
      node.scrollIntoView({ block: "center" });
    }, tex);
    await clickControl(t, "main [data-math-target]");
    await page.waitForSelector(".ge-fx-input", { visible: true, timeout: 5000 });
    await t.sleep(100);
    t.check((await page.evaluate(() => document.querySelector(".ge-fx-input").value.trim())) === tex, `the panel holds its TeX alone: ${tex}`, await page.evaluate(() => document.querySelector(".ge-fx-input").value));
  };
  const change = async (tex, typed, { all = false } = {}) => {
    await formula(tex);
    if (all) await t.combo("Control", "a");
    else await t.combo("Control", "End");
    if (typed) await t.type(typed);
    else await t.press("Backspace");
    await t.combo("Control", "Enter");
    await t.sleep(150);
    await t.settle();
  };
  await change("\\eta", "_0 + 1");
  await written(swapped("\\(\\eta\\)，", "\\(\\eta_0 + 1\\)，"), "an inline one between \\( and \\): its TeX alone, its own marks");
  await undo("an inline one");
  await change("t", "+1");
  await written(swapped("$`t`$", "$`t+1`$"), "one in GitHub's $` `$: in them");
  await undo("one in $` `$");
  await change("t", "", { all: true });
  await written(swapped("第 $`t`$ 步", "第 步"), "one emptied amid words: gone, one of the two spaces beside it with it");
  t.check((await cards()) === 0 && (await formulas()).every((each) => each.drawn), "and no card, no empty one left");
  await undo("one emptied amid words");
  await change("0 < \\eta < 2/L", "_0");
  await written(swapped("\\( 0 < \\eta < 2/L \\)", "\\( 0 < \\eta < 2/L_0 \\)"), "one with a space inside its marks: the spaces stay");
  await undo("one with a space inside its marks");
  await change("p = mv", "^2");
  await written(swapped("$$p = mv$$", "$$p = mv^2$$"), "a block on one line, in a container of colons: on its line");
  await undo("a block on one line");
  await change("E = mc^2", " + 1");
  await written(swapped("> \\[ E = mc^2 \\]", "> \\[ E = mc^2 + 1 \\]"), "a block between \\[ and \\] in a quote");
  await undo("a block in a quote");
  await change("\\eta_t = \\frac{\\eta_0}{1 + kt}", "^2");
  await written(swapped("{1 + kt}\n", "{1 + kt}^2\n"), "a ```math fence: its line alone");
  await undo("a fence");
  await change("L = \\lambda_{\\max}", " + 1");
  await written(swapped("  L = \\lambda_{\\max} $$", "  L = \\lambda_{\\max} + 1 $$"), "a block whose closing $$ stands beside its TeX, in an item");
  await undo("a block in an item");
  await change("p = mv", "", { all: true });
  await written(swapped("$$p = mv$$", "$$\n\n$$"), "one emptied: an empty formula between $$ alone");
  await undo("one emptied");

  // ---------- what stands beside one ----------
  await t.caret("设学习率为", { after: "设学习率为" });
  await t.type("常数");
  await t.settle();
  await written(swapped("设学习率为 \\(", "设学习率为常数 \\("), "words typed beside one: those alone");
  await undo("words beside one");
  await t.caret("损失函数写在一行里：", { where: "end" });
  await page.keyboard.press("Enter");
  await t.type("见下式。");
  await t.settle();
  await written(swapped("损失函数写在一行里：\n$$L", "损失函数写在一行里：\n\n见下式。\n$$L"), "a paragraph put between it and the words right over it: as close over it as those stood");
  await t.combo("Control", "z");
  await t.settle();
  await undo("a paragraph over a block");
  await page.evaluate(() => {
    for (const node of document.querySelectorAll("[data-math-target]")) node.removeAttribute("data-math-target");
    [...document.querySelectorAll("main .doc-math-block")].find((each) => each.querySelector("annotation")?.textContent.includes("nabla L")).setAttribute("data-math-target", "");
  });
  await openBlockMenu(t, "main [data-math-target]");
  await shot(t, "menu");
  await page.evaluate(() => [...document.querySelectorAll(".ge-pop-row")].find((row) => row.getClientRects().length > 0 && row.textContent.startsWith("删除")).click());
  await t.sleep(300);
  await t.settle();
  await written(swapped("$$ \\nabla L = -\\frac{2}{n} X^\\top (y - X\\theta)\n$$\n\n", ""), "a block deleted by its menu: both its marks and its TeX");
  await undo("a block deleted");
  await t.caret("不是公式的：", { after: "进程号 " });
  await page.keyboard.press("Enter");
  await t.settle();
  await written(swapped("进程号 $$。", "进程号\n\n\\$\\$。"), "Enter before a $$ of words: escaped at its line's head, where other programs would read a formula on from it");
  t.check((await words()).includes("\n$$。"), "and the words it was on the page", await words());
  await undo("Enter before a $$");
  t.check((await cards()) === 0, "no card");
  await formula("L(\\theta) = \\frac{1}{n} \\sum_{i=1}^{n} (y_i - \\hat{y}_i)^2");
  await shot(t, "panel");
  await t.press("Escape");
  await t.sleep(150);
  t.check((await read()) === NOTE, "opened and left: not a byte changed");

  // ---------- another program closes one while the reader types under it ----------
  await folder.open("note.md");
  await t.caret("最后一段正文。", { where: "end" });
  await t.type("读");
  await folder.write("note.md", (await read()).replace("$$\nx = 1\n\n", () => "$$\nx = 1\n$$\n\n"));
  await t.type("者写的");
  const closed = swapped("$$\nx = 1\n\n最后一段正文。", "$$\nx = 1\n$$\n\n最后一段正文。读者写的");
  await waitFor(t, async () => (await read()) === closed && (await formulas()).length === 15, 15000);
  t.check((await read()) === closed, "closed by another program while the reader types under it: the words typed there still", await read());
  t.check((await formulas()).length === 15 && (await formulas()).at(-1).drawn && (await words()).includes("最后一段正文。读者写的") && (await cards()) === 0, "and a formula now, no card", JSON.stringify((await formulas()).map((each) => each.tex)));
}
