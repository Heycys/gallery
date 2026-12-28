import { STYLES, book, fx, inl, num, row, ws } from "../../fixtures/xlsx/book.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { badgeOf, cellXml, sheetXml, shot, started, textAt } from "./folder-sheet-edit.mjs";
import { hashOf, keys, openBook, pause, press, selOf, toastSays, toastText } from "./folder-sheet-view.mjs";

// A workbook's column drawn wider and narrower on its page (docs/folders.md "Editing a workbook", "A column's width": src/editor/page/
// sheet-view/widths.mjs), each width looked for in the file itself:
// folderSheetWidths: the edge under the pointer; the column following while it is held, nothing written; let go: written once, the run
//   it was in cut apart; Ctrl+Z (the sheet's part as it was, byte for byte) and Ctrl+Y; Esc, a press that moves nothing, the button let
//   go unheard; numbers to #### and back; a double click, on a column of long words too; several chosen by their letters; a frozen one held
//   to half the view; the right end of a sheet scrolled sideways; hidden columns at the edge; a merged area; an open cell; another page's
//   width, another sheet's undone; a protected sheet, said why; the page opened again as wide; scaled as a browser's zoom scales it.

const LETTERS = "ABCDEFGHIJKLMNOPQRST";
// 18 columns, the first of them and the first row frozen, G and H hidden, B14:D14 one cell.
const widthsBook = () => {
  const head = row(1, [...LETTERS.slice(0, 18)].map((letter, at) => inl(`${letter}1`, ["门店", "负责人", "销售额", "日期", "两倍", "说明"][at] ?? `指标 ${at - 5}`, 5)));
  const rows = Array.from({ length: 12 }, (_, at) => {
    const r = at + 2;
    const sales = 1234567.5 + at * 35;
    return row(r, [
      inl(`A${r}`, `华东${at + 1}店`), inl(`B${r}`, ["张敏", "李强", "王芳"][at % 3]), num(`C${r}`, sales, 4), num(`D${r}`, 46357 + at, 1), fx(`E${r}`, `C${r}*2`, sales * 2, { style: 4 }),
      inl(`F${r}`, at === 4 ? "这一格的字比别的都长，双击列边以后应该正好放得下它" : "正常"), ...[...LETTERS.slice(6, 18)].map((letter, n) => num(`${letter}${r}`, (at + 1) * (n + 3), 4)),
    ]);
  });
  const month = ws([head, ...rows, row(14, [inl("A14", "备注", 5), inl("B14", "这三列合并成了一格")])].join(""), {
    head: '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="6" width="14" customWidth="1"/><col min="7" max="8" width="9" hidden="1" outlineLevel="1" customWidth="1"/></cols>',
    tail: '<mergeCells count="1"><mergeCell ref="B14:D14"/></mergeCells>',
  });
  const sum = ws([row(1, [inl("A1", "合计"), fx("B1", "SUM(一月!C2:C13)", 14817120, { style: 4 })])].join(""));
  const form = ws([row(1, [inl("A1", "报销单", 5), num("B1", 320)])].join(""), { tail: '<sheetProtection sheet="1" objects="1" scenarios="1"/>' });
  return zipBuffer(book({ sheets: [{ name: "一月", xml: month }, { name: "汇总", xml: sum }, { name: "报销单", xml: form }], styles: STYLES }));
};

/** px of the columns drawn, by their letters. */
export const widthsOf = (frame) => frame.evaluate(() => Object.fromEntries([...document.querySelectorAll(".sv-col")].filter((node) => !node.closest("[hidden]")).map((node) => [node.textContent, Math.round(node.getBoundingClientRect().width) - (node.classList.contains("after-hidden") ? 1 : 0)])));
/** The right edge of the letter `letter`: where it is in the window, and what the pointer finds there. */
export async function edgeOf(frame, letter) {
  const outer = await (await frame.frameElement()).boundingBox();
  const own = await frame.evaluate((letter) => {
    const node = [...document.querySelectorAll(".sv-col")].find((each) => each.textContent === letter && !each.closest("[hidden]"));
    if (!node) return null;
    const { right, left, top, height } = node.getBoundingClientRect();
    const [x, y] = [right - 3, top + height / 2];
    const hit = document.elementFromPoint(x, y);
    return { x, y, middle: (left + right) / 2, right, cursor: hit ? getComputedStyle(hit).cursor : "", grip: Boolean(hit?.closest(".sv-grip")) };
  }, letter);
  return own && { ...own, x: outer.x + own.x, y: outer.y + own.y, middle: outer.x + own.middle, right: outer.x + own.right };
}
/** What the file says of a column `px` wide (its font's widest digit 7 px). */
export const said = (px) => Number((Math.trunc((px * 256) / 7) / 256).toFixed(3));
/** The widths sheet `at` of the file says: "A:14 B:25.711…", runs as they are written, `h` a hidden one, its outline level. */
export const colsOf = async (file, at = 1) => [...((await sheetXml(file, at)).match(/<cols>.*?<\/cols>/s)?.[0] ?? "").matchAll(/<col ([^>]*?)\/>/g)].map(([, attrs]) => {
  const get = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1] ?? null;
  const [min, max] = [Number(get("min")), Number(get("max"))];
  return `${LETTERS[min - 1]}${max > min ? `-${LETTERS[max - 1]}` : ""}:${Number(Number(get("width")).toFixed(3))}${get("hidden") ? "h" : ""}${get("outlineLevel") ?? ""}`;
}).join(" ");

export async function folderSheetWidths(t, helpers) {
  const { waitFor } = helpers;
  const at = await started(t, helpers, "列宽.xlsx", { "列宽.xlsx": widthsBook() });
  if (!at) return;
  const { file, folder, holds } = at;
  let { frame } = at;
  const first = await sheetXml(file);
  // The file says `px` of each of these columns (letters), waited for.
  const says = (px, letters, sheet = 1) => waitFor(t, async () => {
    const runs = (await colsOf(file, sheet).catch(() => "")).split(" ").map((run) => /^(\w)(?:-(\w))?:([\d.]+)/.exec(run)).filter(Boolean);
    return [...letters].every((letter) => runs.some(([, min, max = min, width]) => letter >= min && letter <= max && Number(width) === said(px)));
  }, 8000);
  const wide = async (letter) => (await widthsOf(frame))[letter];
  const is = (letter, px, ms = 6000) => waitFor(t, async () => (await wide(letter)) === px, ms);
  const written = async (wanted, about, sheet = 1) => t.check(await waitFor(t, async () => (await colsOf(file, sheet).catch(() => "")) === wanted, 8000), about, await colsOf(file, sheet));
  // What the page was told is drawn.
  const drawnNow = () => frame.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The edge of `letter` taken and moved by `dx` in steps; let go by `t.page.mouse.up()`.
  const take = async (letter, dx, { steps = 6 } = {}) => {
    const edge = await edgeOf(frame, letter);
    if (!edge) return null;
    await t.page.mouse.move(edge.x, edge.y);
    await t.page.mouse.down();
    if (dx) await t.page.mouse.move(edge.x + dx, edge.y + 40, { steps });
    await drawnNow();
    return edge;
  };
  const draw = async (letter, dx, options) => {
    const edge = await take(letter, dx, options);
    await t.page.mouse.up();
    return Boolean(edge);
  };
  const letterPressed = async (letter, { shift = false } = {}) => {
    const edge = await edgeOf(frame, letter);
    if (shift) await t.page.keyboard.down("Shift");
    await t.page.mouse.click(edge.middle, edge.y);
    if (shift) await t.page.keyboard.up("Shift");
  };

  // ---------- the edge, the column under the pointer ----------
  t.check((await wide("B")) === 98 && (await wide("I")) === 64, "as wide as Excel shows them: 14 characters 98 px, the default 64", JSON.stringify(await widthsOf(frame)));
  const edge = await edgeOf(frame, "B");
  t.check(edge.grip && edge.cursor === "col-resize", "the cursor says the edge may be drawn", JSON.stringify(edge));
  await t.page.mouse.move(edge.x, edge.y);
  await shot(t, "50-edge");
  const before = await hashOf(file);
  await take("B", 82);
  t.check((await wide("B")) === 180 && (await wide("C")) === 98, "held: the column follows, the ones after it as wide as they were", JSON.stringify(await widthsOf(frame)));
  t.check((await hashOf(file)) === before, "nothing written yet");
  t.check(await frame.evaluate(() => getComputedStyle(document.querySelector('.sv-cell[data-at="3:3"]')).cursor === "col-resize"), "the cursor stays so wherever the pointer goes");
  await shot(t, "51-drawing");
  await t.page.mouse.up();
  await written("A:14 B:25.711 C-F:14 G-H:9h1", "let go: written, its run cut in three, the hidden ones as they were");
  t.check((await wide("B")) === 180, "as wide as it was let go", String(await wide("B")));
  t.check((await frame.evaluate(() => document.querySelectorAll(".sv-sizing, .sv-grip.on").length)) === 0, "the edge let go of");
  t.check(await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 4000), "已保存", await badgeOf(t));

  // ---------- one step back, one on ----------
  await keys(t, "Control", "z");
  t.check(await is("B", 98), "Ctrl+Z: as wide as it was", String(await wide("B")));
  t.check(await waitFor(t, async () => (await sheetXml(file).catch(() => "")) === first, 8000), "the sheet's part as it was, byte for byte");
  await keys(t, "Control", "y");
  t.check(await is("B", 180), "Ctrl+Y: again", String(await wide("B")));
  await written("A:14 B:25.711 C-F:14 G-H:9h1", "in the file too");
  // Drawn again while the undo of the last is on its way.
  await keys(t, "Control", "z");
  await draw("B", 22);
  await waitFor(t, async () => (await badgeOf(t)).includes("已保存"), 8000);
  await pause(300);
  t.check([120, 202].includes(await wide("B")) && (await says(await wide("B"), "B")), "right after an undo: the page and the file agree", `${await wide("B")} ${await colsOf(file)}`);

  // ---------- nothing of it ----------
  const now = await wide("B");
  const kept = await hashOf(file);
  await take("B", 60);
  t.check((await wide("B")) === now + 60, "drawn once more");
  await keys(t, "Escape");
  await drawnNow();
  t.check((await wide("B")) === now, "Esc, the button still held: as it was", String(await wide("B")));
  await t.page.mouse.move(900, 300);
  await drawnNow();
  t.check((await wide("B")) === now, "it follows no more");
  await t.page.mouse.up();
  await draw("B", 0);
  await pause(600);
  t.check((await hashOf(file)) === kept && (await wide("B")) === now, "Esc, and a press that moves nothing: nothing written");

  // ---------- numbers that fit no more, and do again ----------
  t.check((await textAt(frame, "1:2")) === "1,234,567.50", "a number whole", await textAt(frame, "1:2"));
  await take("C", -48);
  t.check(/^#+$/.test(await textAt(frame, "1:2")), "narrower: ####, while it is drawn", await textAt(frame, "1:2"));
  await shot(t, "52-narrow");
  await t.page.mouse.move((await edgeOf(frame, "C")).x + 40, 300, { steps: 4 });
  await drawnNow();
  t.check((await textAt(frame, "1:2")) === "1,234,567.50", "wider again: the number", await textAt(frame, "1:2"));
  await t.page.mouse.move((await edgeOf(frame, "C")).x - 400, 300, { steps: 4 });
  await drawnNow();
  t.check((await wide("C")) === 24, "no narrower than 24 px", String(await wide("C")));
  await t.page.mouse.up();
  t.check(await says(24, "C"), "written so", await colsOf(file));

  // ---------- a double click ----------
  const twice = async (letter) => {
    const place = await edgeOf(frame, letter);
    await t.page.mouse.click(place.x, place.y, { count: 2 });
  };
  await twice("C");
  t.check(await waitFor(t, async () => (await wide("C")) > 80 && (await textAt(frame, "1:2")) === "1,234,567.50", 4000), "a double click: as wide as its numbers", `${await wide("C")} ${await textAt(frame, "1:2")}`);
  await twice("F");
  const fits = () => frame.evaluate(() => { const node = document.querySelector('.sv-cell[data-at="5:5"]'); const span = node.querySelector("span"); return { cut: span.scrollWidth > span.clientWidth, spare: Math.round(node.clientWidth - 12 - span.getBoundingClientRect().width) }; });
  t.check(await waitFor(t, async () => (await wide("F")) > 200 && !(await fits()).cut, 4000), "a column of words: the longest whole", JSON.stringify({ wide: await wide("F"), ...(await fits()) }));
  t.check((await fits()).spare <= 6 && (await wide("F")) <= 600, "and no wider than that", JSON.stringify(await fits()));
  await shot(t, "53-fitted");
  t.check(await says(await wide("F"), "F"), "in the file", await colsOf(file));
  const settled = await hashOf(file);
  await twice("F");
  await pause(500);
  t.check((await hashOf(file)) === settled, "a double click more: so wide already, nothing written");
  await keys(t, "Control", "z");
  t.check(await is("F", 98), "Ctrl+Z: the double click undone", String(await wide("F")));

  // ---------- several ----------
  await letterPressed("C");
  await letterPressed("E", { shift: true });
  await take("D", 32);
  t.check((await wide("D")) === 130 && (await wide("E")) === 98, "three chosen, one of them drawn", JSON.stringify(await widthsOf(frame)));
  await t.page.mouse.up();
  t.check(await waitFor(t, async () => { const px = await widthsOf(frame); return px.C === 130 && px.D === 130 && px.E === 130 && px.F === 98; }, 4000), "let go: all three as wide", JSON.stringify(await widthsOf(frame)));
  t.check(await says(130, "CDE"), "in the file", await colsOf(file));
  t.check(/^\d+:2:\d+:4$/.test(await selOf(frame)), "still chosen", await selOf(frame));
  await shot(t, "54-several");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => { const px = await widthsOf(frame); return px.D === 98 && px.E === 98 && px.C !== 130; }, 6000), "Ctrl+Z: one step for the three", JSON.stringify(await widthsOf(frame)));

  // ---------- the frozen one, the hidden ones, the merged area, the right end ----------
  await draw("A", 900, { steps: 12 });
  const half = await frame.evaluate(() => { const scroll = document.querySelector(".sv-scroll"); return (scroll.clientWidth - document.querySelector(".sv-corner").offsetWidth) / 2; });
  t.check((await wide("A")) === Math.floor(half) && (await frame.evaluate(() => Boolean(document.querySelector(".sv-p-hf .sv-col")))), "a frozen column: half the view at most, still standing", `${await wide("A")} of ${half}`);
  await shot(t, "55-frozen");
  await keys(t, "Control", "z");
  t.check(await is("A", 98), "undone");
  t.check((await draw("F", 40)) && (await is("F", 138)), "the edge beside hidden columns: the one that shows");
  t.check(await waitFor(t, async () => / F:19\.711 G-H:9h1$/.test(await colsOf(file).catch(() => "")), 8000), "the hidden ones as they were", await colsOf(file));
  const mergedAt = () => frame.evaluate(() => Math.round(document.querySelector(".sv-merge").getBoundingClientRect().width));
  const across = await mergedAt();
  await take("D", 30);
  t.check((await mergedAt()) === across + 30, "a merged area with its column", `${across} ${await mergedAt()}`);
  await keys(t, "Escape");
  await t.page.mouse.up();
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollLeft = 1e6; });
  await pause(150);
  const end = await take("R", -30);
  const edgeNow = await edgeOf(frame, "R");
  t.check((await wide("R")) === 34 && Math.abs(edgeNow.right - (end.right - 30)) <= 1, "scrolled to the right end: the edge under the pointer", `${await wide("R")} ${end.right} ${edgeNow.right}`);
  await shot(t, "56-right-end");
  await t.page.mouse.up();
  t.check(await says(34, "R"), "a column the file said nothing of", await colsOf(file));
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollLeft = 0; });
  await pause(150);
  await keys(t, "Control", "z");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-scroll").scrollLeft > 100), 6000) && (await is("R", 64)), "undone from the other end: gone to");
  await frame.evaluate(() => { document.querySelector(".sv-scroll").scrollLeft = 0; });
  await pause(150);

  // ---------- with a cell open ----------
  await press(t, frame, "2:1");
  await t.page.keyboard.type("王小芳");
  await draw("B", 14);
  t.check((await holds("B3", /王小芳/)) && (await textAt(frame, "2:1")) === "王小芳", "the words of an open cell written first", cellXml(await sheetXml(file), "B3"));
  t.check((await is("B", now + 14)) && (await says(now + 14, "B")), "and the width", await colsOf(file));

  // ---------- another page's; another sheet's undone ----------
  const edit = (op) => frame.evaluate(async (op) => {
    const { base, slug, token } = JSON.parse(document.getElementById("gallery-data").textContent);
    const response = await fetch(`${base}/__gallery/folder/sheet-edit`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token ?? "" }, body: JSON.stringify({ slug, op }) });
    return response.json();
  }, op);
  const { version } = await frame.evaluate(async () => {
    const { base, slug } = JSON.parse(document.getElementById("gallery-data").textContent);
    return (await fetch(`${base}/__gallery/folder/sheet-rows?${new URLSearchParams({ slug, sheet: "0", from: "0", to: "9", c0: "0", c1: "9", view: "another-page" })}`)).json();
  });
  const theirs = await edit({ kind: "widths", request: "theirs-1", sheet: "一月", version, columns: [{ c: 4, px: 222 }], view: "another-page" });
  t.check(theirs.ok, "another page draws E", JSON.stringify(theirs).slice(0, 300));
  t.check(await is("E", 222, 8000), "as wide here", String(await wide("E")));
  await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "汇总").click());
  t.check(await waitFor(t, async () => (await textAt(frame, "0:0")) === "合计", 6000), "汇总");
  await draw("B", 26);
  t.check(await is("B", 90), "a sheet with no <cols>", String(await wide("B")));
  await written("B:12.855", "one made for it", 2);
  await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "一月").click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "门店", 6000);
  await frame.evaluate(() => document.querySelector(".sv-scroll").focus());
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await textAt(frame, "0:0")) === "合计" && (await wide("B")) === 64, 8000), "Ctrl+Z from another sheet: shown where it is undone", `${await textAt(frame, "0:0")} ${await wide("B")}`);
  await written("", "none in the file again", 2);

  // ---------- a protected sheet ----------
  await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "报销单").click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "报销单", 6000);
  await draw("A", 50);
  t.check(await waitFor(t, () => toastSays(t, "这个工作表受保护，不让改列宽"), 5000), "a protected sheet: said why", await toastText(t));
  t.check(await is("A", 64), "as it was", String(await wide("A")));
  await shot(t, "57-protected");
  await frame.evaluate(() => [...document.querySelectorAll(".sv-tab")].find((node) => node.textContent === "一月").click());
  await waitFor(t, async () => (await textAt(frame, "0:0")) === "门店", 6000);

  // ---------- opened again; a page zoomed ----------
  const left = await widthsOf(frame);
  await openBook(t, waitFor, folder, "门店.xlsx");
  frame = await openBook(t, waitFor, folder, "列宽.xlsx");
  t.check(Boolean(frame) && JSON.stringify(await widthsOf(frame)) === JSON.stringify(left), "opened again: as wide", `${JSON.stringify(left)} ${JSON.stringify(frame && (await widthsOf(frame)))}`);
  await t.page.setViewport({ width: 1229, height: 691, deviceScaleFactor: 1.5625 });
  await pause(400);
  const zoomed = await wide("D");
  await take("D", 41);
  t.check((await wide("D")) === zoomed + 41, "zoomed: the edge under the pointer", `${zoomed} ${await wide("D")}`);
  await shot(t, "58-zoomed");
  await t.page.mouse.up();
  t.check(await says(zoomed + 41, "D"), "written", await colsOf(file));
}
