import fs from "node:fs/promises";
import { STYLES, book, fx, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { typePinyin } from "../ime-keys.mjs";
import { badgeOf, bytesOf, cardsOf, cellXml, holding, lineOf, pasteWords, sheetXml, shot, started, textAt } from "./folder-sheet-edit.mjs";
import { clip, hashOf, keys, openBook, pause, press, selOf } from "./folder-sheet-view.mjs";

// A sheet put into a workbook from its tabs (docs/folders.md "Editing a workbook", "A sheet more": src/editor/page/sheet-view/newtab.mjs),
// each one looked for in the file itself:
// folderSheetTabsEdit: the plus after the last tab, the free name it proposes; Esc; names Excel does not take, each said why with the field
//   kept; an input method's word; Enter: shown, last, empty, typed into at once; Ctrl+Z and Ctrl+Y over what was typed and the sheet; the
//   focus gone elsewhere; another page's sheet come and gone; many tabs, the plus in sight; a workbook whose structure is protected and one
//   that is read only, no plus; (Windows) put in while another program has the file open, the workbook opened again meanwhile.
// folderSheetRename ("A sheet's name"): a right press on a tab, its menu; a tab typed over where it stands, no pixel of the tabs another at
//   100% and 125%; names refused; an input method's word; Enter, a press elsewhere, Esc; the formulas that name the sheet, its frozen rows and
//   its place with it; Ctrl+Z and Ctrl+Y; another page's; a workbook that takes none, why; (Windows) given while another program has the file
//   open, a formula typed meanwhile; and the row numbers' column down to the tabs beside the sideways scrollbar.
// folderSheetRenamed: with everything else: a cell copied, its sheet renamed, the cell pasted there and on another sheet with its look; a formula
//   that names the sheet it is typed into; all of it undone to the first parts and done again; (Windows) a sheet renamed, and its name given to
//   the other one, with cells, formulas and a paste before and after, all of it waiting for another program and the page loaded again meanwhile:
//   written in their order, back over both names and on again.

const small = (name, words) => ({ name, xml: ws(row(1, [inl("A1", words, 5), num("B1", 12.5)])) });
const newBook = () => zipBuffer(book({ sheets: [
  { name: "Sheet1", xml: ws([row(1, [inl("A1", "门店", 5), inl("B1", "销售额", 5)]), row(2, [inl("A2", "华东一店"), num("B2", 1200, 4)]), row(3, [inl("A3", "合计"), fx("B3", "SUM(B2:B2)", 1200, { style: 4 })])].join("")) },
  { name: "底稿", state: "hidden", xml: ws("") }, small("Sheet3", "说明"),
], styles: STYLES }));
const manyBook = () => zipBuffer(book({ sheets: Array.from({ length: 24 }, (_, at) => small(`${2003 + at} 年度`, `第 ${at + 1} 张`)) }));
const heldInPlace = () => zipBuffer(book({ sheets: [small("甲", "名")] }).map((part) => (part.name === "xl/workbook.xml" ? { ...part, data: String(part.data).replace(/<(bookViews|sheets)\b/, '<workbookProtection lockStructure="1"/>$&') } : part)));

/** The tabs: each its name, the one shown with a *, one on its way in brackets. */
const tabsOf = (frame) => frame.evaluate(() => [...document.querySelectorAll(".sv-tabs > *")].map((node) => (node.querySelector("input") ? "…" : node.classList.contains("sv-coming") ? `(${node.textContent})` : `${node.textContent}${node.getAttribute("aria-selected") === "true" ? "*" : ""}`)).join(" "));
/** The tab being named: its words, the part of them selected, whether the keys are there; null for none. */
const namingOf = (frame) => frame.evaluate(() => {
  const field = document.querySelector(".sv-naming input");
  return field ? { value: field.value, selected: field.value.slice(field.selectionStart, field.selectionEnd), focused: document.activeElement === field } : null;
});
const said = (frame) => frame.evaluate(() => [...document.querySelectorAll(".sv-say")].filter((node) => !node.hidden).map((node) => node.textContent).join("|"));
/** The names of the sheets the file has, a hidden one's with its state. */
const sheetsOf = async (file) => [...(await (await entriesOf(await bytesOf(file))).get("xl/workbook.xml").text()).matchAll(/<sheet name="([^"]*)"([^>]*)/g)].map(([, name, rest]) => (rest.includes("hidden") ? `${name}!` : name)).join(" ");
async function boxOf(frame, selector) {
  const outer = await (await frame.frameElement()).boundingBox();
  const own = await frame.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node || !node.getClientRects().length) return null;
    const { left, top, width, height, right } = node.getBoundingClientRect();
    return { left, top, width, height, right, wide: innerWidth };
  }, selector);
  return own && { ...own, x: outer.x + own.left + own.width / 2, y: outer.y + own.top + own.height / 2 };
}

export async function folderSheetTabsEdit(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers, "加表.xlsx", { "加表.xlsx": newBook(), "很多表.xlsx": manyBook(), "结构.xlsx": heldInPlace() });
  if (!at) return;
  const { frame, file, holds, shows } = at;
  const plus = async (where = frame) => {
    const box = await boxOf(where, ".sv-add");
    if (box) await t.page.mouse.click(box.x, box.y);
    return Boolean(box) && waitFor(t, async () => (await namingOf(where)) !== null, 3000);
  };
  const retype = async (words) => {
    await keys(t, "Control", "a");
    await t.page.keyboard.type(words);
  };
  const tabs = async (wanted, about, ms = 8000) => t.check(await waitFor(t, async () => (await tabsOf(frame)) === wanted, ms), about, await tabsOf(frame));
  const listed = async (wanted, about) => t.check(await waitFor(t, async () => (await sheetsOf(file).catch(() => "")) === wanted, 8000), about, await sheetsOf(file));
  const tab = async (name) => {
    const box = await boxOf(frame, `.sv-tab[title="${name}"]`);
    await t.page.mouse.click(box.x, box.y);
  };

  // ---------- the plus, the name proposed, Esc ----------
  await tabs("Sheet1* Sheet3", "the sheets there are, the hidden one not among them");
  const [last, own] = [await boxOf(frame, ".sv-tab:last-child"), await boxOf(frame, ".sv-add")];
  t.check(own && own.left - last.right >= 0 && own.left - last.right < 12, "a plus right after the last tab", JSON.stringify([last?.right, own?.left]));
  await press(t, frame, "1:1");
  const first = await hashOf(file);
  await shot(t, "60-plus");
  t.check(await plus(), "pressed: a tab to be named");
  t.check(JSON.stringify(await namingOf(frame)) === JSON.stringify({ value: "Sheet4", selected: "Sheet4", focused: true }), "Sheet4, all of it selected", JSON.stringify(await namingOf(frame)));
  const wide = await boxOf(frame, ".sv-naming");
  t.check(wide.width < 90, "as wide as its words", JSON.stringify(wide));
  await shot(t, "61-naming");
  await keys(t, "Escape");
  await tabs("Sheet1* Sheet3", "Esc: nothing");
  t.check((await selOf(frame)) === "1:1:1:1", "the cell chosen still is", await selOf(frame));
  await keys(t, "ArrowDown");
  t.check((await selOf(frame)) === "2:1:2:1", "and the keys are the cells' again", await selOf(frame));

  // ---------- what Excel does not take ----------
  await plus();
  await retype("一/二");
  t.check((await said(frame)) === "工作表的名字里不能有 \\ / ? * [ ] :", "said as it is typed", await said(frame));
  await shot(t, "62-refused");
  await keys(t, "Enter");
  t.check((await namingOf(frame))?.value === "一/二" && (await said(frame)) !== "", "Enter: the field stays with it, and why", `${JSON.stringify(await namingOf(frame))} ${await said(frame)}`);
  for (const [name, words] of [["sheet3", "已经有一个叫「Sheet3」的工作表了"], ["底稿", "已经有一个叫「底稿」的工作表了"], ["", "工作表要有个名字"], ["'x", "工作表的名字不能以单引号开头或结尾"], ["History", "「History」是 Excel 留给自己用的名字，换一个"], ["很".repeat(32), "工作表的名字最多 31 个字符"]]) {
    await retype(name || " ");
    await keys(t, "Enter");
    t.check((await said(frame)) === words, `${name || "(empty)"}: ${words}`, await said(frame));
  }
  await shot(t, "63-long");
  await keys(t, "Escape");
  t.check((await hashOf(file)) === first && (await said(frame)) === "", "nothing written", await said(frame));

  // ---------- an input method's word, Enter: shown, typed into ----------
  await plus();
  await keys(t, "Control", "a");
  await typePinyin(t.page, "sanyue", "三月", { frame });
  t.check((await namingOf(frame))?.value === "三月", "an input method's word", JSON.stringify(await namingOf(frame)));
  await keys(t, "Enter");
  await tabs("Sheet1 Sheet3 三月*", "Enter: a sheet, the one shown");
  await listed("Sheet1 底稿! Sheet3 三月", "last in the file");
  t.check(await waitFor(t, async () => (await selOf(frame)) === "0:0:0:0", 4000), "its first cell chosen", await selOf(frame));
  t.check(await frame.evaluate(() => document.querySelector(".sv-empty").hidden), "no word over an empty sheet that takes words");
  await shot(t, "68-new");
  await t.page.keyboard.type("项目");
  await keys(t, "Tab");
  await t.page.keyboard.type("12.5%");
  await keys(t, "Enter");
  t.check((await shows("0:0", "项目")) && (await shows("0:1", "12.50%")), "typed into at once", `${await textAt(frame, "0:0")} ${await textAt(frame, "0:1")}`);
  t.check((await holds("A1", />项目</, 4)) && (await holds("B1", /<v>0\.125<\/v>/, 4)), "in the file");
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 4000), "已保存", await badgeOf(t));
  await shot(t, "64-typed");
  await tab("Sheet1");
  await tabs("Sheet1* Sheet3 三月", "back on the first by its tab");
  t.check(await waitFor(t, async () => (await selOf(frame)) === "2:1:2:1", 4000), "where it was left", await selOf(frame));

  // ---------- taken back, and on again ----------
  for (let step = 0; step < 2; step += 1) await keys(t, "Control", "z");
  await tabs("Sheet1 Sheet3 三月*", "Ctrl+Z: gone to what is taken back");
  t.check(await waitFor(t, async () => !(await textAt(frame, "0:0")) && !(await textAt(frame, "0:1")), 6000), "the words", `${await textAt(frame, "0:0")} ${await textAt(frame, "0:1")}`);
  await shot(t, "65-empty");
  await keys(t, "Control", "z");
  await tabs("Sheet1 Sheet3*", "and the sheet: the last one there is shown");
  await listed("Sheet1 底稿! Sheet3", "gone from the file");
  for (let step = 0; step < 3; step += 1) await keys(t, "Control", "y");
  await tabs("Sheet1 Sheet3 三月*", "Ctrl+Y: the sheet again");
  t.check((await holds("A1", />项目</, 4)) && (await shows("0:1", "12.50%")), "and what was in it", await textAt(frame, "0:1"));

  // ---------- the focus gone elsewhere ----------
  await plus();
  await press(t, frame, "4:1");
  await tabs("Sheet1 Sheet3 三月*", "a cell pressed, the name not touched: nothing");
  await plus();
  await retype("四月");
  await press(t, frame, "4:1");
  await tabs("Sheet1 Sheet3 三月* 四月", "a name typed: made, the reader where they are");
  t.check((await selOf(frame)) === "4:1:4:1", "at the cell pressed", await selOf(frame));

  // ---------- another page's ----------
  const edit = (op) => frame.evaluate(async (op) => {
    const { base, slug, token } = JSON.parse(document.getElementById("gallery-data").textContent);
    const response = await fetch(`${base}/__gallery/folder/sheet-edit`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token ?? "" }, body: JSON.stringify({ slug, op }) });
    return response.json();
  }, op);
  const theirs = await edit({ kind: "add-sheet", name: "别人的", view: "another-page" });
  t.check(theirs.ok, "put in by another page", JSON.stringify(theirs));
  await tabs("Sheet1 Sheet3 三月* 四月 别人的", "its tab here too, the sheet shown as it was");
  await tab("别人的");
  await tabs("Sheet1 Sheet3 三月 四月 别人的*", "gone to");
  t.check((await edit({ kind: "step", step: theirs.back, view: "another-page" })).ok, "taken back there");
  await tabs("Sheet1* Sheet3 三月 四月", "gone here: the first sheet shown");

  // ---------- many tabs; no plus ----------
  const many = await openBook(t, waitFor, at.folder, "很多表.xlsx");
  const inSight = async () => {
    const box = await boxOf(many, ".sv-add");
    return Boolean(box) && box.left >= 0 && box.right <= box.wide;
  };
  t.check(await waitFor(t, inSight, 4000), "more tabs than there is room for: the plus in sight", JSON.stringify(await boxOf(many, ".sv-add")));
  await plus(many);
  const naming = await boxOf(many, ".sv-naming");
  t.check((await inSight()) && naming.right <= (await boxOf(many, ".sv-add")).left + 1, "the tab to be named beside it", JSON.stringify(naming));
  t.check((await namingOf(many)).value === "工作表25", "工作表25", JSON.stringify(await namingOf(many)));
  await shot(t, "66-many");
  await keys(t, "Escape");
  for (const [name, words] of [["结构.xlsx", "a workbook whose structure is protected"], ["预算.xlsx", "one with a password to change it"]]) {
    const none = await openBook(t, waitFor, at.folder, name);
    t.check(await waitFor(t, async () => (await boxOf(none, ".sv-tab")) !== null && (await boxOf(none, ".sv-add")) === null, 6000), `${words}: no plus`);
  }
  if (process.platform !== "win32") return; // (Windows alone tells who has a file open)

  // ---------- while another program has the file open ----------
  let back = await openBook(t, waitFor, at.folder, "加表.xlsx");
  await waitFor(t, async () => (await tabsOf(back)).includes("四月"), 6000);
  const other = await holding(file);
  t.check(other.locked, "open in another program");
  await plus(back);
  await retype("五月");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await tabsOf(back)).endsWith("四月 (五月)") && (await lineOf(back)) === "Excel 正开着", 6000), "a gray tab, and a mark that says why", `${await tabsOf(back)} ${await lineOf(back)}`);
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("待保存"), 6000), "待保存", await badgeOf(t));
  await shot(t, "67-held");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => !(await tabsOf(back)).includes("五月"), 4000), "Ctrl+Z: not asked for any more", await tabsOf(back));
  await keys(t, "Control", "y");
  t.check(await waitFor(t, async () => (await tabsOf(back)).endsWith("(五月)"), 4000), "Ctrl+Y: asked for again", await tabsOf(back));
  await pause(300);
  await openBook(t, waitFor, at.folder, "很多表.xlsx");
  back = await openBook(t, waitFor, at.folder, "加表.xlsx");
  t.check(await waitFor(t, async () => (await tabsOf(back)).endsWith("(五月)"), 8000), "the workbook opened again: still waiting", await tabsOf(back));
  await other.free();
  t.check(await waitFor(t, async () => (await tabsOf(back)).endsWith("四月 五月"), 10000), "let go: put in by itself", await tabsOf(back));
  await listed("Sheet1 底稿! Sheet3 三月 四月 五月", "in the file");
}

export async function folderSheetRename(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers, "门店.xlsx", { "结构.xlsx": heldInPlace() });
  if (!at) return;
  const { frame, file, holds, shows } = at;
  const tabs = async (wanted, about, ms = 8000) => t.check(await waitFor(t, async () => (await tabsOf(frame)) === wanted, ms), about, await tabsOf(frame));
  const listed = async (wanted, about) => t.check(await waitFor(t, async () => (await sheetsOf(file).catch(() => "")) === wanted, 8000), about, await sheetsOf(file));
  const press2 = async (name, where = frame) => {
    const box = await boxOf(where, `.sv-tab[title="${name}"]`);
    await t.page.mouse.click(box.x, box.y, { count: 2 });
    return waitFor(t, async () => (await namingOf(where)) !== null, 3000);
  };
  const retype = async (words) => {
    await keys(t, "Control", "a");
    await t.page.keyboard.type(words);
  };
  const menu = async (name, where = frame) => {
    const box = await boxOf(where, `.sv-tab[title="${name}"]`);
    await t.page.mouse.click(box.x, box.y, { button: "right" });
    await waitFor(t, () => where.evaluate(() => document.querySelector(".ge-pop .ge-pop-row") !== null), 3000);
    return where.evaluate(() => [...document.querySelectorAll(".ge-pop .ge-pop-row")].map((node) => node.textContent.trim()).join("|"));
  };
  const choose = async (label, where = frame) => {
    const place = await where.evaluate((label) => {
      const { left, top, width, height } = [...document.querySelectorAll(".ge-pop .ge-pop-row")].find((node) => node.textContent.trim() === label).getBoundingClientRect();
      return { left: left + width / 2, top: top + height / 2 };
    }, label);
    const outer = await (await where.frameElement()).boundingBox();
    await t.page.mouse.click(outer.x + place.left, outer.y + place.top);
  };

  // ---------- no pixel another as it opens ----------
  // The tabs as they are drawn, the field's own colours of a word selected and its caret put away.
  const drawn = async () => {
    await frame.evaluate(() => {
      const field = document.querySelector(".sv-naming input");
      if (field) {
        field.setSelectionRange(0, 0);
        field.style.caretColor = "transparent";
        field.parentElement.style.background = field.parentElement.classList.contains("shown") ? "" : "transparent";
        field.parentElement.style.color = field.parentElement.classList.contains("shown") ? "" : "var(--ge-tx2)";
      }
    });
    await pause(120);
    const outer = await (await frame.frameElement()).boundingBox();
    const { left, top, width, height } = await frame.evaluate(() => { const { left, top, width, height } = document.querySelector(".sv-foot").getBoundingClientRect(); return { left, top, width, height }; });
    return t.page.screenshot({ encoding: "base64", clip: { x: outer.x + left, y: outer.y + top, width: Math.min(width, 500), height } });
  };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  for (const scale of [1, 1.25]) {
    await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: scale });
    for (const name of ["一月", "汇总"]) {
      await t.page.mouse.move(700, 300);
      let before = await drawn();
      for (let look = 0, again = null; look < 20 && again !== before; look += 1) { // (the sidebar comes to its width at the new scale)
        if (again) before = again;
        await pause(400);
        again = await drawn();
      }
      await menu(name);
      await choose("重命名");
      t.check(await waitFor(t, async () => (await namingOf(frame))?.focused === true, 3000), `${name} at ${scale}: 重命名, its tab a field`, JSON.stringify(await namingOf(frame)));
      t.check((await namingOf(frame))?.selected === name, "all of it selected", JSON.stringify(await namingOf(frame)));
      await t.page.mouse.move(700, 300);
      if (scale === 1.25) await shot(t, `70-rename-${name === "一月" ? "shown" : "other"}`);
      const open = await drawn();
      t.check(open === before, `${name} at ${scale}: the words and the tabs beside it where they were, to the pixel`, `${before.length} ${open.length}`);
      if (open !== before && process.env.GALLERY_XLSX_SHOTS) for (const [kind, data] of [["before", before], ["open", open]]) await fs.writeFile(`${process.env.GALLERY_XLSX_SHOTS}/pixel-${scale}-${name}-${kind}.png`, Buffer.from(data, "base64"));
      await keys(t, "Escape");
      await tabs("一月* 汇总", "Esc: as it was");
    }
  }

  // ---------- the menu, a double click, what Excel does not take ----------
  const words = await menu("汇总");
  t.check(words === "重命名|新建工作表", "a right press on a tab: 重命名, 新建工作表", words);
  await shot(t, "71-menu");
  await keys(t, "Escape");
  await tabs("一月* 汇总", "the sheet shown as it was");
  await press(t, frame, "3:1");
  const first = await hashOf(file);
  t.check(await press2("一月"), "pressed twice: a field");
  await retype("a:b");
  t.check((await said(frame)) === "工作表的名字里不能有 \\ / ? * [ ] :", "said as it is typed", await said(frame));
  await shot(t, "72-refused");
  for (const [name, why] of [["汇总", "已经有一个叫「汇总」的工作表了"], ["", "工作表要有个名字"], ["x'", "工作表的名字不能以单引号开头或结尾"], ["history", "「history」是 Excel 留给自己用的名字，换一个"], ["很".repeat(32), "工作表的名字最多 31 个字符"]]) {
    await retype(name || " ");
    await keys(t, "Enter");
    t.check((await said(frame)) === why && (await namingOf(frame)) !== null, `${name || "(empty)"}: ${why}`, await said(frame));
  }
  await keys(t, "Escape");
  t.check((await hashOf(file)) === first && (await said(frame)) === "", "Esc: nothing written", await said(frame));
  t.check((await selOf(frame)) === "3:1:3:1", "the cell chosen still is", await selOf(frame));
  await press2("一月");
  await keys(t, "Enter");
  await tabs("一月* 汇总", "Enter with the name as it is: nothing");
  t.check((await hashOf(file)) === first, "nothing written");

  // ---------- renamed: the formulas, what is frozen, the place ----------
  const edit = (path, body) => frame.evaluate(async (path, body) => {
    const { base, slug, token } = JSON.parse(document.getElementById("gallery-data").textContent);
    const response = await fetch(`${base}/__gallery/folder/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token ?? "" }, body: JSON.stringify({ slug, ...body }) });
    return response.json();
  }, path, body);
  await edit("sheet-freeze", { sheet: "一月", rows: 2, cols: 1 });
  const frozen = () => frame.evaluate(() => [...document.querySelectorAll(".sv-freeze")].map((node) => !node.hidden).join(" "));
  t.check(await waitFor(t, async () => (await frozen()) === "true true", 4000), "rows and columns frozen", await frozen());
  await press2("一月");
  await keys(t, "Control", "a");
  await typePinyin(t.page, "sanyue", "三月", { frame });
  t.check((await namingOf(frame))?.value === "三月", "an input method's word, the field still open", JSON.stringify(await namingOf(frame)));
  await t.page.keyboard.type(" & 四月");
  const wide = await boxOf(frame, ".sv-naming");
  t.check(wide.width > 80, "the tab as wide as its words", JSON.stringify(wide));
  await shot(t, "73-typed");
  await keys(t, "Enter");
  await tabs("三月 & 四月* 汇总", "Enter: renamed");
  await listed("三月 &amp; 四月 汇总", "in the file");
  t.check(await holds("B1", /<f>SUM\('三月 &amp; 四月'!C2:C11\)<\/f><v>/, 2), "and in the formula that names it, its result kept", cellXml(await sheetXml(file, 2), "B1"));
  t.check((await selOf(frame)) === "3:1:3:1" && (await frozen()) === "true true", "the cell chosen and the frozen rows as they were", `${await selOf(frame)} ${await frozen()}`);
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 4000), "已保存", await badgeOf(t));
  await shot(t, "74-renamed");
  await press(t, frame, "1:2");
  await t.page.keyboard.type("1300");
  await keys(t, "Enter");
  t.check((await shows("11:2", "13,675.00")) && (await holds("C2", /<v>1300<\/v>/)), "typed into at once", await textAt(frame, "11:2"));
  await keys(t, "Control", "z");
  await keys(t, "Control", "z");
  await tabs("一月* 汇总", "Ctrl+Z twice: the name again");
  t.check(await waitFor(t, async () => (await hashOf(file)) !== first && (await sheetsOf(file)) === "一月 汇总" && (await frozen()) === "true true", 6000), "in the file too, what is frozen with it", `${await sheetsOf(file)} ${await frozen()}`);
  t.check(await holds("B1", /<f>SUM\(一月!C2:C11\)<\/f>/, 2), "and the formula", cellXml(await sheetXml(file, 2), "B1"));
  await keys(t, "Control", "y");
  await tabs("三月 & 四月* 汇总", "Ctrl+Y: renamed again");

  // ---------- a press elsewhere; another page's ----------
  await press2("汇总");
  await retype("合计");
  await press(t, frame, "1:1");
  await tabs("三月 & 四月 合计*", "a cell pressed: kept, the reader where they are");
  await listed("三月 &amp; 四月 合计", "in the file");
  const theirs = await edit("sheet-edit", { op: { kind: "rename-sheet", sheet: "合计", name: "总数", view: "another-page" } });
  t.check(theirs.ok, "renamed by another page", JSON.stringify(theirs));
  await tabs("三月 & 四月 总数*", "here too, the sheet shown as it was");
  t.check((await selOf(frame)) === "1:1:1:1", "at its cell", await selOf(frame));

  // ---------- the row numbers' column beside the sideways scrollbar ----------
  const own = await boxOf(frame, ".sv-tab");
  await t.page.mouse.click(own.x, own.y);
  await tabs("三月 & 四月* 总数", "the first sheet by its tab");
  t.check(await waitFor(t, async () => (await frozen()) === "true true", 4000), "frozen as it was", await frozen());
  for (const [width, height, bar] of [[1536, 864, false], [620, 864, true], [620, 380, true]]) {
    await t.page.setViewport({ width, height, deviceScaleFactor: 1.25 });
    // What is seen just over the tabs in the numbers' column and at its right line: the column, no page's ground.
    const end = () => frame.evaluate(() => {
      const [corner, foot] = [".sv-corner", ".sv-foot"].map((each) => document.querySelector(each).getBoundingClientRect());
      const seen = [corner.left + 2, corner.right - 1].map((x) => document.elementsFromPoint(x, foot.top - 3).some((node) => node.matches(".sv-numend, .sv-rownum")));
      return { seen: seen.join(" "), bar: !document.querySelector(".scroll-rail").hidden, wide: document.querySelector(".sv-numend").getBoundingClientRect().right - corner.right };
    });
    t.check(await waitFor(t, async () => { const now = await end(); return now.seen === "true true" && now.wide === 0 && now.bar === bar; }, 4000), `${bar ? "with" : "without"} the bar, ${height} px high: the numbers' column goes down to the tabs`, JSON.stringify(await end()));
    await t.page.mouse.move(width / 2, height / 2);
    await shot(t, `80-corner-${bar ? `bar-${height}` : "none"}`);
  }
  await t.page.setViewport({ width: 1536, height: 864, deviceScaleFactor: 1.25 });

  // ---------- a workbook that takes no name ----------
  for (const [name, sheet, why] of [["结构.xlsx", "甲", "这个工作簿的结构受保护，不能重命名工作表"], ["预算.xlsx", "一", "密码"]]) {
    const none = await openBook(t, waitFor, at.folder, name);
    await waitFor(t, async () => (await boxOf(none, ".sv-add")) === null, 6000);
    t.check((await menu(sheet, none)) === "重命名", `${name}: 重命名 alone`);
    await choose("重命名", none);
    t.check((await waitFor(t, async () => (await said(none)).includes(why), 3000)) && (await namingOf(none)) === null, "why it is not", await said(none));
    await shot(t, `75-none-${sheet}`);
  }
  if (process.platform !== "win32") return; // (Windows alone tells who has a file open)

  // ---------- while another program has the file open ----------
  const back = await openBook(t, waitFor, at.folder, "门店.xlsx");
  await waitFor(t, async () => (await tabsOf(back)).includes("总数"), 6000);
  const other = await holding(file);
  t.check(other.locked, "open in another program");
  await press2("三月 & 四月", back);
  await retype("五月");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await tabsOf(back)).startsWith("五月") && (await lineOf(back)) === "Excel 正开着", 6000), "the name on the tab, and a mark that says why it waits", `${await tabsOf(back)} ${await lineOf(back)}`);
  await shot(t, "76-held");
  await press(t, back, "14:1");
  await t.page.keyboard.type("='三月 & 四月'!C2+五月!C3");
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await textAt(back, "14:1"))?.startsWith("="), 4000), "a formula that says both names waits too", `${await textAt(back, "14:1")} ${await said(back)}`);
  await other.free();
  t.check(await waitFor(t, async () => (await sheetsOf(file).catch(() => "")) === "五月 总数", 12000), "let go: written by itself", await sheetsOf(file));
  t.check(await holds("B15", /<f>'?五月'?!C2\+五月!C3<\/f>/), "the formula with the name it has", cellXml(await sheetXml(file), "B15"));
}

export async function folderSheetRenamed(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers, "门店.xlsx");
  if (!at) return;
  const { file, folder, holds, inFile } = at;
  let { frame } = at;
  const tabs = async (wanted, about, ms = 8000) => t.check(await waitFor(t, async () => (await tabsOf(frame)) === wanted, ms), about, await tabsOf(frame));
  const type = (words) => t.page.keyboard.type(words);
  const put = async (where, words) => { await press(t, frame, where); await type(words); await keys(t, "Enter"); };
  const saved = () => waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 10000);
  const shows = (where, wanted, ms = 8000) => waitFor(t, async () => (await textAt(frame, where)) === wanted, ms);
  const styleOf = async (ref, sheet = 1) => / s="(\d+)"/.exec(await inFile(ref, sheet))?.[1] ?? null;
  const partsOf = async () => JSON.stringify([...await Promise.all([...await entriesOf(await bytesOf(file))].map(async ([name, entry]) => [name, await entry.text()]))].sort(([a], [b]) => (a < b ? -1 : 1)));
  const bold = (where) => frame.evaluate((where) => document.querySelector(`.sv-pane .sv-cell[data-at="${where}"]`)?.classList.contains("b") ?? null, where);
  const show = async (name) => {
    const box = await boxOf(frame, `.sv-tab[title="${name}"]`);
    await t.page.mouse.click(box.x, box.y);
  };
  const rename = async (from, to) => {
    const box = await boxOf(frame, `.sv-tab[title="${from}"]`);
    await t.page.mouse.click(box.x, box.y, { count: 2 });
    await waitFor(t, async () => (await namingOf(frame)) !== null, 3000);
    await keys(t, "Control", "a");
    await type(to);
    await keys(t, "Enter");
  };
  const copy = async (where) => {
    await press(t, frame, where);
    const taken = await clip(frame);
    await pause(300);
    return (to) => press(t, frame, to).then(() => pasteWords(frame, taken.plain, taken.html));
  };
  /** Ctrl+Z, or Y, until the parts of the file are `wanted`: how often. */
  const step = async (key, wanted, most = 14) => {
    let count = 0;
    for (; count < most && (await partsOf()) !== wanted; count += 1) {
      await keys(t, "Control", key);
      await pause(250);
      await saved();
    }
    t.check((await partsOf()) === wanted, `Ctrl+${key.toUpperCase()} ${count} times`, `${count} ${await said(frame)} ${await tabsOf(frame)}`);
    return count;
  };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);

  // ---------- copied, its sheet called another name, pasted; a formula typed into it ----------
  const first = await partsOf();
  await press(t, frame, "1:2");
  await keys(t, "Control", "b");
  await waitFor(t, async () => (await styleOf("C2")) !== (await styleOf("C3")), 6000);
  const paste = await copy("1:2");
  await rename("一月", "开销 1");
  await tabs("开销 1* 汇总", "renamed");
  await paste("14:4");
  t.check((await shows("14:4", "1,200.00")) && (await bold("14:4")) === true, "copied before, pasted after: its number format, bold", `${await textAt(frame, "14:4")} ${await bold("14:4")}`);
  t.check(await waitFor(t, async () => (await styleOf("E15")) !== null && (await styleOf("E15")) === (await styleOf("C2")), 8000), "in the file by the same style", `${await inFile("E15")} ${await inFile("C2")}`);
  await put("15:4", "='开销 1'!C2*2");
  t.check((await shows("15:4", "2400")) && (await holds("E16", /<f>'开销 1'!C2\*2<\/f><v>2400<\/v>/)), "a formula that names the sheet it is in", `${await textAt(frame, "15:4")} ${await inFile("E16")}`);
  await show("汇总");
  await shows("0:0", "一月合计");
  await paste("3:1");
  t.check((await shows("3:1", "1,200.00")) && (await bold("3:1")) === true && (await waitFor(t, async () => (await styleOf("B4", 2)) === (await styleOf("C2")), 8000)), "on another sheet too", `${await textAt(frame, "3:1")} ${await inFile("B4", 2)}`);
  await saved();
  const last = await partsOf();
  const steps = await step("z", first);
  await tabs("一月* 汇总", "the name it had");
  t.check(steps === 5, "one step each", String(steps));
  await step("y", last);
  await tabs("开销 1 汇总*", "and again", 4000);
  await show("开销 1");
  await shows("15:4", "2400");
  await shot(t, "85-copied-renamed-pasted");
  if (process.platform !== "win32") return; // (Windows alone tells who has a file open)

  // ---------- renamed while another program has the file open, changes before it and after it, the page loaded again ----------
  const held = await holding(file);
  t.check(held.locked, "open in another program");
  await put("16:0", "先写的");
  t.check(await waitFor(t, async () => (await lineOf(frame)) === "Excel 正开着", 6000), "it waits", await lineOf(frame));
  await rename("开销 1", "五月");
  await tabs("五月* 汇总", "the name on its tab");
  await put("17:0", "后写的");
  await put("17:4", "='开销 1'!C3+五月!C2");
  await (await copy("1:2"))("18:4");
  await show("汇总");
  await shows("0:0", "一月合计");
  await put("4:1", "=五月!C2");
  await rename("汇总", "开销 1");
  await tabs("五月 开销 1*", "the name it had given to the other one");
  await put("5:1", "=五月!C3");
  await show("五月");
  await shows("17:0", "后写的");
  const drawn = async () => JSON.stringify([await tabsOf(frame), ...await Promise.all(["16:0", "17:0", "17:4", "18:4"].map((where) => textAt(frame, where)))]);
  const before = await drawn();
  await shot(t, "86-renamed-held");
  await t.page.reload({ waitUntil: "load" });
  frame = await openBook(t, waitFor, folder, "门店.xlsx");
  t.check(await waitFor(t, async () => (await lineOf(frame)) !== "" && (await drawn()) === before, 10000), "loaded again: all of it stands, waiting", `${await drawn()}\n${before}`);
  t.check((await sheetsOf(file)) === "开销 1 汇总" && (await inFile("A17")) === "", "none of it in the file", await sheetsOf(file));
  await held.free();
  t.check(await waitFor(t, async () => (await sheetsOf(file).catch(() => "")) === "五月 开销 1", 15000), "let go: both names", `${await sheetsOf(file)} ${JSON.stringify(await cardsOf(frame))} ${await said(frame)}`);
  t.check(await waitFor(t, async () => /五月/.test(await inFile("B6", 2)), 8000), "the last of them", await inFile("B6", 2));
  await saved();
  const cells = await Promise.all([["A17"], ["A18"], ["E18"], ["E19"], ["B1", 2], ["B5", 2], ["B6", 2]].map(([ref, sheet]) => inFile(ref, sheet)));
  const wanted = [/先写的/, /后写的/, /<f>'?五月'?!C3\+'?五月'?!C2<\/f><v>2435<\/v>/, /<v>1200<\/v>/, /<f>SUM\(五月!C2:C11\)<\/f>/, /<f>'?五月'?!C2<\/f><v>1200<\/v>/, /<f>'?五月'?!C3<\/f><v>1235<\/v>/];
  t.check(cells.every((xml, index) => wanted[index].test(xml)), "every one of them, each formula by the names of its time", cells.join("\n"));
  t.check((await styleOf("E19")) === (await styleOf("C2")) && (await bold("18:4")) === true, "the look of the cell copied while the name waited", await inFile("E19"));
  t.check((await cardsOf(frame)).length === 0, "nothing refused", JSON.stringify(await cardsOf(frame)));
  await tabs("五月* 开销 1", "the tabs");
  await shot(t, "87-renamed-written");
  const all = await partsOf();
  await press(t, frame, "1:0");
  await step("z", last);
  await tabs("开销 1* 汇总", "back over both names");
  await step("y", all);
  await tabs("五月 开销 1*", "and again", 4000);
}
