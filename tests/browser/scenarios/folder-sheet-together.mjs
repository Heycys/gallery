import fs from "node:fs/promises";
import { claims } from "../../fixtures/xlsx/edit/together.mjs";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { badgeOf, bytesOf, cardPress, cardsOf, fieldOf, holding, lineOf, pasteWords, saidOf, shot, started, textAt } from "./folder-sheet-edit.mjs";
import { keys, openBook, pause, pointOf, press, selOf } from "./folder-sheet-view.mjs";

// The editing of a workbook with its parts on each other (docs/folders.md "Editing a workbook"; each alone: folderSheetFormula,
// folderSheetChoices, folderSheetFormat, folderSheetTabsEdit), each change looked for in the file:
// folderSheetTogether: a formula typed in a cell with a list: no list but the functions, F4 and the arrows its own, Alt+↓ the list with the
//   arrows then; a formula that does not stand, on a card with what it comes to, gone on with; one with no result written and said; the coloured
//   words of a formula exactly over the typed ones in a bold cell; bold on a formula whose result was taken away; a number format over the one a
//   formula brought; formulas filled into cells with a rule, all or none; all of it taken back and made again by Ctrl+Z and Ctrl+Y; a sheet put
//   in: what counts the sheets says 未计算 at once; the cells' menu; (Windows) all of these while another program has the file open, the
//   page loaded again meanwhile, written once it is let go; a card for another program's write, then the rule's.
// GALLERY_XLSX_SHOTS=<folder> takes the pictures, light and dark, at 1536 by 864 and 1.25.

/** The list, the functions offered, what is lit in each; null: not there. */
const open = (frame) => frame.evaluate(() => {
  const seen = (selector) => { const node = document.querySelector(selector); return node && !node.hidden && node.offsetWidth ? node : null; };
  const [list, offers] = [seen(".sv-choices"), seen(".sv-offers")];
  return {
    list: list && [...list.querySelectorAll(".sv-choices-row")].map((node) => node.textContent), lit: list?.querySelector('[aria-selected="true"]')?.textContent ?? null,
    offers: offers && [...offers.children].map((node) => node.querySelector("b").textContent), mark: Boolean(seen(".sv-choose")),
  };
});
/** How the coloured words of the open formula lie over the field's own: [the widest px they differ by, their weight, the field's]. */
const inkOver = (frame) => frame.evaluate(() => {
  const [field, ink] = [document.querySelector(".sv-field"), document.querySelector(".sv-field-ink")];
  if (!field || !ink || ink.hidden) return null;
  // the field's words laid out by its own style, beside the ink's
  const own = document.createElement("div");
  const style = getComputedStyle(field);
  for (const name of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "fontVariantNumeric", "padding", "textAlign", "whiteSpace", "overflowWrap", "lineHeight", "boxSizing"]) own.style[name] = style[name];
  Object.assign(own.style, { position: "fixed", visibility: "hidden", left: "0", top: "0", width: `${field.offsetWidth}px` });
  own.textContent = field.value;
  document.body.append(own);
  const at = (node, index) => {
    const range = document.createRange();
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let left = index;
    for (let text = walk.nextNode(); text; text = walk.nextNode()) {
      if (left < text.length) {
        range.setStart(text, left);
        range.setEnd(text, left + 1);
        const [box, base] = [range.getBoundingClientRect(), node.getBoundingClientRect()];
        return [box.left - base.left, box.top - base.top, box.right - base.left];
      }
      left -= text.length;
    }
    return null;
  };
  let most = 0;
  for (let index = 0; index < field.value.length; index += 1) at(own, index).forEach((each, which) => { most = Math.max(most, Math.abs(each - at(ink, index)[which])); });
  own.remove();
  const [a, b] = [ink.getBoundingClientRect(), field.getBoundingClientRect()];
  return { most: Math.max(most, Math.abs(a.left - b.left), Math.abs(a.top - b.top)), ink: `${getComputedStyle(ink).fontWeight} ${getComputedStyle(ink).fontStyle}`, field: `${style.fontWeight} ${style.fontStyle}`, colours: ink.querySelectorAll("span").length };
});
const state = (frame, at) => frame.evaluate((at) => {
  const node = document.querySelector(`.sv-pane .sv-cell[data-at="${at}"]`);
  return node ? { words: node.textContent, bold: node.classList.contains("b"), italic: node.classList.contains("i"), uncalculated: node.classList.contains("s-uncalculated") } : null;
}, at);
const menuRows = (frame) => frame.evaluate(() => [...document.querySelectorAll(".ge-pop")].filter((node) => node.offsetWidth).map((card) => [...card.querySelectorAll(".ge-pop-row")].map((node) => node.querySelector(".ge-pop-label")?.textContent)));
const pressRow = (frame, words) => frame.evaluate((words) => { const node = [...document.querySelectorAll(".ge-pop-row")].find((each) => each.offsetWidth && each.querySelector(".ge-pop-label")?.textContent === words); node?.click(); return Boolean(node); }, words);

export async function folderSheetTogether(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers, "合用.xlsx", { "合用.xlsx": claims() });
  if (!at) return;
  const { file, folder, holds, inFile } = at;
  let { frame } = at;
  const type = (words) => t.page.keyboard.type(words);
  const until = (test, ms = 6000) => waitFor(t, async () => test(await open(frame)), ms);
  const shows = (where, wanted, ms = 8000) => waitFor(t, async () => (await textAt(frame, where)) === wanted, ms);
  const uncalculated = (where) => waitFor(t, async () => Boolean((await state(frame, where))?.uncalculated), 8000);
  const settled = () => waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 8000);
  const put = async (where, words, key = "Enter") => {
    await press(t, frame, where);
    await type(words);
    await keys(t, key);
  };

  // ---------- a list's cell and a formula ----------
  await press(t, frame, "7:2");
  t.check(await until(({ mark }) => mark), "C8 has a list");
  await type("=if");
  t.check(await until(({ list, offers }) => !list && offers?.includes("IF")), "= and a word: the functions, not the list", JSON.stringify(await open(frame)));
  await shot(t, "80-formula-in-a-list-cell");
  await keys(t, "Escape");
  for (let left = 0; left < 2; left += 1) await keys(t, "Backspace");
  await type("D2");
  await keys(t, "F4");
  t.check((await fieldOf(frame))?.value === "=$D$2", "F4 is the formula's", JSON.stringify(await fieldOf(frame)));
  await type("&");
  await keys(t, "ArrowUp");
  t.check((await fieldOf(frame))?.value === "=$D$2&C7" && !(await open(frame)).list, "and so are the arrows", `${JSON.stringify(await fieldOf(frame))} ${JSON.stringify(await open(frame))}`);
  await keys(t, "Alt", "ArrowDown");
  t.check(await until(({ list, offers }) => list?.length === 4 && !offers), "Alt+↓: the list", JSON.stringify(await open(frame)));
  await keys(t, "ArrowDown");
  await keys(t, "ArrowDown");
  t.check((await open(frame)).lit === "住宿" && (await fieldOf(frame))?.value === "=$D$2&C7", "the arrows are the list's while it is open", `${JSON.stringify(await open(frame))} ${JSON.stringify(await fieldOf(frame))}`);
  await shot(t, "81-list-over-a-formula");
  await type("&\"\"");
  t.check(await until(({ list }) => !list), "typed on: away again", JSON.stringify(await open(frame)));
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).some((words) => words.includes("只能填清单里有的") && words.includes("这个公式算出来是「100」")), 8000), "what it comes to is on no list: a card says both", JSON.stringify(await cardsOf(frame)));
  await shot(t, "82-formula-refused");
  t.check(await cardPress(frame, "接着改"), "接着改");
  t.check(await waitFor(t, async () => (await fieldOf(frame))?.value === '=$D$2&C7&""', 3000) && !(await open(frame)).list, "opened with it, no list over it", `${JSON.stringify(await fieldOf(frame))} ${JSON.stringify(await open(frame))}`);
  await keys(t, "Control", "a");
  await type('="交"&"通"');
  await keys(t, "Enter");
  t.check((await holds("C8", /<v>交通<\/v>/)) && (await cardsOf(frame)).length === 0, "one that comes to 交通: written", await inFile("C8"));
  // no result
  await put("8:2", '=INDIRECT("C2")');
  t.check((await holds("C9", /<f>INDIRECT\("C2"\)<\/f><\/c>/)) && (await waitFor(t, async () => (await saidOf(frame)).includes("公式的结果还没算出来，没有核对它合不合这里的规则：C9"), 4000)), "one with no result: written, and said", `${await inFile("C9")} ${await saidOf(frame)}`);
  t.check(await uncalculated("8:2"), "未计算 in the cell", JSON.stringify(await state(frame, "8:2")));
  await shot(t, "83-formula-not-checked");

  // ---------- a formula in a bold cell ----------
  await press(t, frame, "8:9");
  await keys(t, "Control", "b");
  await keys(t, "Control", "i");
  await type("=SUM(D2:D6)*$H$2+ROUND(J2,2)");
  t.check(await waitFor(t, async () => (await inkOver(frame))?.ink === "600 italic", 3000), "typed on at once: the field bold and italic", JSON.stringify(await inkOver(frame)));
  const ink = await inkOver(frame);
  t.check(ink && ink.most < 0.6 && ink.ink === "600 italic" && ink.ink === ink.field && ink.colours === 3, "the coloured words exactly over the typed ones", JSON.stringify(ink));
  await shot(t, "84-bold-formula");
  await keys(t, "Enter");
  t.check((await shows("8:9", "360200")) && (await state(frame, "8:9")).bold && (await state(frame, "8:9")).italic, "written, bold and italic", JSON.stringify(await state(frame, "8:9")));

  // ---------- bold on a formula that lost its result; a number format over the one brought ----------
  await put("2:3", "=INDIRECT(\"D2\")");
  t.check(await uncalculated("1:7"), "H2 reads it: 未计算 now", JSON.stringify(await state(frame, "1:7")));
  await press(t, frame, "1:7");
  await keys(t, "Control", "b");
  t.check(await waitFor(t, async () => (await state(frame, "1:7")).bold, 1000) && (await uncalculated("1:7")) && (await holds("H2", /<c r="H2" s="\d+"><f>SUM\(D2:D6\)<\/f><\/c>/)), "bold, 未计算 still", `${JSON.stringify(await state(frame, "1:7"))} ${await inFile("H2")}`);
  await shot(t, "85-bold-uncalculated");
  await put("9:9", "=B2+1");
  t.check(await shows("9:9", "2026/12/2"), "a date's format brought", await textAt(frame, "9:9"));
  await press(t, frame, "9:9");
  await settled();
  const point = await pointOf(frame, "9:9");
  await t.page.mouse.click(point.x, point.y, { button: "right" });
  t.check(await waitFor(t, async () => (await menuRows(frame)).length === 1, 3000), "the menu");
  t.check(JSON.stringify(await menuRows(frame)) === JSON.stringify([["剪切", "复制", "粘贴", "清除内容", "加粗", "斜体", "字色", "底色", "对齐", "数字格式"]]), "all its rows", JSON.stringify(await menuRows(frame)));
  await (await frame.evaluateHandle(() => [...document.querySelectorAll(".ge-pop-row")].find((node) => node.querySelector(".ge-pop-label")?.textContent === "数字格式"))).asElement().hover();
  await waitFor(t, async () => (await menuRows(frame)).length === 2, 3000);
  await shot(t, "86-menu");
  await pressRow(frame, "千分位");
  t.check(await shows("9:9", "46,358.00"), "千分位 over it", await textAt(frame, "9:9"));
  await put("9:9", "=B2+2");
  t.check(await shows("9:9", "46,359.00"), "it stays with the next formula", await textAt(frame, "9:9"));

  // ---------- filled into cells with a rule ----------
  await put("6:3", "=D6*10");
  t.check(await shows("6:3", "1400"), "D7: one that stands", await textAt(frame, "6:3"));
  await settled();
  await press(t, frame, "6:3");
  await press(t, frame, "9:3", { shift: true });
  await keys(t, "Control", "d");
  t.check(await waitFor(t, async () => /没有写进去。D8、D9、D10：只能填 1 到 5000 的数/.test(await saidOf(frame)), 6000) && (await inFile("D8")) === "", "Ctrl+D: too much, none of it written", `${await saidOf(frame)} ${await inFile("D8")}`);
  await shot(t, "87-fill-refused");
  await put("6:3", "=D6*2");
  await shows("6:3", "280");
  await settled();
  await press(t, frame, "6:3");
  await press(t, frame, "9:3", { shift: true });
  await keys(t, "Control", "d");
  t.check((await shows("9:3", "2240")) && (await holds("D10", /<f>D9\*2<\/f><v>2240<\/v>/)), "one that fits: each its own", `${await textAt(frame, "9:3")} ${await inFile("D10")}`);

  // ---------- a sheet more ----------
  t.check((await textAt(frame, "1:8")) === "2", "SHEETS() says two", await textAt(frame, "1:8"));
  const plus = async () => {
    await frame.evaluate(() => document.querySelector(".sv-add").click());
    return waitFor(t, () => frame.evaluate(() => Boolean(document.querySelector(".sv-naming input"))), 3000);
  };
  const nameIt = async (name) => {
    t.check(await plus(), "a tab to be named");
    await keys(t, "Control", "a");
    await type(name);
    await keys(t, "Enter");
  };
  const tab = async (name) => {
    await frame.evaluate((name) => document.querySelector(`.sv-tab[title="${name}"]`)?.click(), name);
    return waitFor(t, () => frame.evaluate((name) => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === name, name), 4000);
  };
  await nameIt("新表");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-tab[aria-selected=true]")?.textContent === "新表"), 6000), "the new sheet shown");
  t.check(await tab("报销"), "back");
  t.check((await uncalculated("1:8")) && (await holds("I2", /<f>_xlfn\.SHEETS\(\)<\/f><\/c>/)), "未计算 at once, not two still", `${JSON.stringify(await state(frame, "1:8"))} ${await inFile("I2")}`);
  await put("10:0", "=COUNTA(新表!A1:B9)");
  t.check(await shows("10:0", "0"), "and named in a formula", await textAt(frame, "10:0"));
  await shot(t, "88-a-sheet-more");

  // ---------- all of it back, and on again ----------
  await settled();
  const cells = () => frame.evaluate(() => JSON.stringify([...document.querySelectorAll(".sv-pane .sv-cell")].filter((node) => node.textContent || node.classList.contains("b")).map((node) => `${node.dataset.at}|${node.textContent}|${node.classList.contains("b") ? "b" : ""}${node.classList.contains("i") ? "i" : ""}`).sort()));
  const textsOf = async () => JSON.stringify(await Promise.all([...(await entriesOf(await bytesOf(file)))].map(async ([name, entry]) => [name, await entry.text()])));
  const now = [await cells(), await textsOf()];
  const sheets = () => frame.evaluate(() => document.querySelectorAll(".sv-tab").length);
  let back = 0;
  const first = JSON.stringify(await Promise.all([...(await entriesOf(claims()))].map(async ([name, entry]) => [name, await entry.text()])));
  // (Looked at without being opened: read over and over, the test itself would be the other program that has the file open.)
  const stamp = async () => { const { mtimeMs, size } = await fs.stat(file).catch(() => ({})); return `${mtimeMs} ${size}`; };
  const step = async (key) => {
    const before = await stamp();
    await keys(t, "Control", key);
    const moved = await waitFor(t, async () => ((now) => now !== before && now !== "undefined undefined")(await stamp()), 6000);
    await settled();
    return moved;
  };
  for (; back < 30 && (await textsOf()) !== first; back += 1) if (!(await step("z"))) break;
  t.check((await textsOf()) === first, `Ctrl+Z ${back} times: the file as it was at first`, `${back} ${await saidOf(frame)}`);
  t.check((await sheets()) === 2 && (await shows("1:8", "2")) && (await shows("1:7", "600")) && !(await state(frame, "1:7")).bold, "and the page with it", `${await sheets()} ${JSON.stringify(await state(frame, "1:8"))} ${JSON.stringify(await state(frame, "1:7"))}`);
  for (let at = 0; at < back; at += 1) if (!(await step("y"))) break;
  await tab("报销");
  t.check((await textsOf()) === now[1], "Ctrl+Y as often: the file as it was before them");
  t.check(await waitFor(t, async () => (await cells()) === now[0], 6000), "and the page", await cells());

  // ---------- another program's write in that row, then the rule ----------
  await press(t, frame, "3:3");
  await type("=D2*100");
  const parts = await Promise.all([...(await entriesOf(await bytesOf(file)))].map(async ([name, entry]) => ({ name, data: name.endsWith("sheet1.xml") ? (await entry.text()).replace("<v>120</v>", "<v>121</v>") : await entry.text() })));

  await fs.writeFile(file, zipBuffer(parts));
  await pause(1500);
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).some((words) => words.includes("被别的程序改过") && words.includes("=D2*100") && words.includes("121")), 8000), "another program's write in that row: a card first", JSON.stringify(await cardsOf(frame)));
  await shot(t, "89-conflict-with-a-formula");
  t.check(await cardPress(frame, "保留我的"), "保留我的");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).some((words) => words.includes("只能填 1 到 5000 的数") && words.includes("这个公式算出来是「10,000.00」") && words.includes("单笔不超过 5000")), 8000), "the rule then, on a card of its own", JSON.stringify(await cardsOf(frame)));
  t.check((await cardsOf(frame)).length === 1, "one card", String((await cardsOf(frame)).length));
  await shot(t, "90-then-the-rule");
  await cardPress(frame, "放弃");
  t.check(await waitFor(t, async () => (await cardsOf(frame)).length === 0 && /<v>121<\/v>/.test(await inFile("D4")), 4000), "let go of: the file's stands", await inFile("D4"));

  // ---------- while another program has it open, each kind ----------
  if (process.platform !== "win32") return;
  const held = await holding(file);
  t.check(held.locked, "another program has it open");
  await put("11:0", "=SUM(D2:D3)");
  t.check(await waitFor(t, async () => (await lineOf(frame)) !== "", 6000), "held", await lineOf(frame));
  await press(t, frame, "1:9");
  await keys(t, "Control", "i");
  await press(t, frame, "11:4");
  await pasteWords(frame, "也许\r\n");
  await press(t, frame, "12:2");
  await pasteWords(frame, "餐饮\t=D2+1\r\n");
  await nameIt("第二张");
  t.check(await waitFor(t, () => frame.evaluate(() => [...document.querySelectorAll(".sv-coming")].some((node) => node.textContent === "第二张")), 4000), "a sheet on its way");
  await press(t, frame, "13:0");
  await type("=第二张!A1+1");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => !(await fieldOf(frame)), 4000), "its name in a formula before it is there", `${JSON.stringify(await fieldOf(frame))} ${await saidOf(frame)}`);
  await put("13:3", "=D2*100");
  await pause(600);
  t.check((await textAt(frame, "13:0")) !== "" && (await inFile("A14")) === "", "drawn, not in the file", `${await textAt(frame, "13:0")} ${await inFile("A14")}`);
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("待保存"), 4000), "the top bar: 待保存", await badgeOf(t));
  await shot(t, "91-each-kind-held");
  const drawn = await cells();
  await t.page.reload({ waitUntil: "load" });
  frame = await openBook(t, waitFor, folder, "合用.xlsx");
  t.check(await waitFor(t, async () => (await lineOf(frame)) !== "" && (await cells()) === drawn, 10000), "loaded again: all of it stands, waiting", `${await lineOf(frame)}\n${await cells()}\n${drawn}`);
  await held.free();
  t.check(await waitFor(t, async () => (await cardsOf(frame)).length === 2, 12000), "let go: what the rules hold back on cards, the rest written", JSON.stringify(await cardsOf(frame)));
  t.check(/<f>SUM\(D2:D3\)<\/f>/.test(await inFile("A12")) && /<f>第二张!A1\+1<\/f><v>1<\/v>/.test(await inFile("A14")) && /餐饮/.test(await inFile("C13")) && /<f>D2\+1<\/f><v>101<\/v>/.test(await inFile("D13")), "the formulas, the one of the new sheet, the block", `${await inFile("A12")} ${await inFile("A14")} ${await inFile("C13")} ${await inFile("D13")}`);
  t.check((await state(frame, "1:9")).italic && (await inFile("D14")) === "" && (await inFile("E12")) === "", "the look; not what the rules hold back", `${JSON.stringify(await state(frame, "1:9"))} ${await inFile("D14")} ${await inFile("E12")}`);
  await shot(t, "92-written-the-rest-on-cards");
  t.check(await cardPress(frame, "照样写进去") && (await holds("E12", /也许/)), "照样写进去: written", await inFile("E12"));
  t.check((await selOf(frame)) !== "", "the page goes on", await selOf(frame));
}
