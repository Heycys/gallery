import fs from "node:fs/promises";
import path from "node:path";
import { budget } from "../../fixtures/xlsx/colors.mjs";
import { entriesOf } from "../../fixtures/xlsx/patched.mjs";
import { zipBuffer } from "../../fixtures/xlsx/zipwrite.mjs";
import { bytesOf, cellXml, fieldOf, saidOf, sheetXml, shot, started } from "./folder-sheet-edit.mjs";
import { SHEET_COLORS } from "../../../src/shared/sheet-colors.mjs";
import { addressOf, keys, openBook, pause, pointOf, press, selOf } from "./folder-sheet-view.mjs";

// The colours of a workbook on its page (docs/folders.md "Excel workbooks", "Colours"; src/editor/page/sheet-view/colours.mjs):
// folderSheetColours: a budget's grounds where the file has them, cells with nothing in them above all: an area to fill in, a merged area, a
//   row's and a column's to the edge, the frozen rows', past the last words; every word on them read in light and dark (4.5 to 1); the
//   selection, a hit of the find and the cell opened for typing on one; a cell filled in, emptied and taken back keeps it. Then colours
//   given: 底色 and 字色 of the cells' menu, their swatches in light and dark, the cell's own marked, by the pointer and by the keys; over
//   cells with words, with none, with a colour of their own, a merged area; none again; every step back and one on.
// GALLERY_XLSX_BOOKS (a folder of workbooks): each of them opened and its pictures taken too (GALLERY_XLSX_SHOTS), for a look at real ones.
const BOOKS = process.env.GALLERY_XLSX_BOOKS || "";

// What the page draws: every cell drawn (its middle on the window, not under a frozen pane or another), what is under it, its words and
// how far the two are apart (WCAG).
export const seenIn = (frame) => frame.evaluate(() => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const over = (color, under = [255, 255, 255]) => {
    canvas.globalCompositeOperation = "copy";
    canvas.fillStyle = `rgb(${under.join()})`;
    canvas.fillRect(0, 0, 1, 1);
    canvas.globalCompositeOperation = "source-over";
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  const light = (rgb) => rgb.map((part) => part / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, at) => sum + part * [0.2126, 0.7152, 0.0722][at], 0);
  const probe = Object.assign(document.createElement("i"), { style: "background:var(--sv-page)" });
  document.querySelector(".sv").append(probe);
  const ground = over(getComputedStyle(probe).backgroundColor);
  probe.remove();
  const out = {};
  for (const pane of document.querySelectorAll(".sv-pane")) {
    const under = [...pane.querySelectorAll(".sv-ground")].map((node) => ({ box: node.getBoundingClientRect(), color: getComputedStyle(node).backgroundColor }));
    for (const node of pane.querySelectorAll(".sv-cell")) {
      const box = node.getBoundingClientRect();
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      let on = null;
      for (const each of under) if (x > each.box.left && x < each.box.right && y > each.box.top && y < each.box.bottom) on = over(each.color, ground);
      const words = node.textContent.trim();
      const ink = over(getComputedStyle(node).color, on ?? ground);
      const [high, low] = [light(ink), light(on ?? ground)].sort((a, b) => b - a);
      out[node.dataset.at] = { on: on ? on.map((part) => part.toString(16).padStart(2, "0")).join("") : null, words, ink: ink.map((part) => part.toString(16).padStart(2, "0")).join(""), apart: words ? Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100 : null };
    }
  }
  return out;
});
/** Every part of workbook `file` in one text. */
const partsOf = async (file) => {
  const parts = [];
  for (const [name, entry] of await entriesOf(await bytesOf(file))) parts.push(`${name}\n${await entry.text()}`);
  return parts.sort().join("\n");
};
const inScheme = async (t, scheme, run) => {
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
  await pause(120);
  try {
    return await run();
  } finally {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
    await pause(60);
  }
};

export async function folderSheetColours(t, helpers) {
  const { waitFor } = helpers;
  const more = { "年度预算.xlsx": zipBuffer(budget()) };
  const others = BOOKS ? (await fs.readdir(BOOKS)).filter((name) => name.endsWith(".xlsx")) : [];
  for (const name of others) more[name] = await fs.readFile(path.join(BOOKS, name));
  const at = await started(t, helpers, "年度预算.xlsx", more);
  if (!at) return;
  const { frame, file, folder, holds, shows } = at;
  const first = await partsOf(file);
  const look = () => inScheme(t, "light", () => seenIn(frame));

  // ---------- where they are ----------
  const on = (seen, places) => places.map((place) => seen[place]?.on ?? null);
  const light = await look();
  const [title, head, input, line, column, orange] = ["203764", "d9e1f2", "fff2cc", "bfbfbf", "e2efda", "ed7d31"];
  t.check(on(light, ["2:2", "4:3", "11:0", "17:3"]).every((each) => each === input) && light["2:2"].words === "", "an area to fill in, with nothing in it, stands on its yellow", JSON.stringify(on(light, ["2:2", "4:3", "11:0", "17:3"])));
  t.check(on(light, ["2:0", "2:4", "10:2", "18:3"]).join() === `,,,${input}`, "and the cells beside it on none; the last row of it, one hidden above, the last drawn on it", JSON.stringify(on(light, ["2:0", "2:4", "10:2", "18:3"])));
  t.check(on(light, ["0:0", "0:7", "1:0", "1:5"]).join() === [title, column, head, head].join(), "the frozen rows'", JSON.stringify(on(light, ["0:0", "0:7", "1:0", "1:5"])));
  t.check(on(light, ["6:0", "6:3", "6:4", "6:7", "6:9", "7:0"]).join() === [line, "", line, line, line, ""].join(), "a row's own as far as the page goes, but for a cell with a format of its own; one the row does not claim none", JSON.stringify(on(light, ["6:0", "6:3", "6:4", "6:7", "6:9", "7:0"])));
  t.check(on(light, ["2:7", "5:7", "18:7", "24:7"]).join() === [column, "", column, column].join(), "a column's own, past the last row too", JSON.stringify(on(light, ["2:7", "5:7", "18:7", "24:7"])));
  t.check(light["8:1"]?.on === orange && !("9:2" in light), "a merged area with nothing in it on its own, drawn as one", JSON.stringify(light["8:1"]));
  const boxes = await frame.evaluate(() => document.querySelectorAll(".sv-ground").length);
  t.check(boxes < 60, "in a few boxes, not one a cell", String(boxes));
  t.check((await frame.evaluate(() => document.querySelector(".sv-status")?.textContent ?? "")).includes("8 行 × 6 列"), "the foot says what is filled in", await frame.evaluate(() => document.querySelector(".sv-status")?.textContent));

  // ---------- read, in light and dark ----------
  for (const scheme of ["light", "dark"]) {
    const seen = await inScheme(t, scheme, () => seenIn(frame));
    const words = Object.entries(seen).filter(([, cell]) => cell.apart !== null);
    const faint = words.filter(([, cell]) => cell.apart < 4.5);
    t.check(words.length >= 24 && faint.length === 0, `every word reads, ${scheme} (4.5 to 1)`, `${words.length} ${JSON.stringify(faint)}`);
    if (scheme === "dark") {
      const under = on(seen, ["0:0", "2:2", "5:0", "6:0", "8:1"]);
      t.check(under.every(Boolean) && new Set(under).size === 5 && under.every((hex) => Number.parseInt(hex.slice(2, 4), 16) < 0x80), "dark: each ground its own, none a bright board", JSON.stringify(under));
    }
  }
  t.check(light["4:5"].ink !== light["2:5"].ink && light["2:4"].ink !== light["2:1"].ink, "red words are red, a loss by its number format too", JSON.stringify([light["4:5"], light["2:4"]]));
  await shot(t, "60-colours");
  await press(t, frame, "2:0");
  await keys(t, "Control", "End");
  t.check(await waitFor(t, async () => (await addressOf(frame)) === "F8", 3000), "Ctrl+End: the last cell with something in it", await addressOf(frame));
  await keys(t, "Control", "Home");

  // ---------- a selection, a hit, the cell opened, on a ground ----------
  await press(t, frame, "2:2");
  await press(t, frame, "4:3", { shift: true });
  t.check((await selOf(frame)) === "2:2:4:3", "selected", await selOf(frame));
  t.check(await frame.evaluate(() => getComputedStyle(document.querySelector(".sv-sel.over")).borderTopWidth !== "0px"), "with a line round it");
  await shot(t, "61-selected");
  await keys(t, "Control", "f");
  await waitFor(t, () => t.page.evaluate(() => document.activeElement?.matches(".topbar .tb-find input") ?? false), 3000); // (the workbench's, the top bar's: a moment after the key)
  await t.page.keyboard.type("小计");
  t.check(await waitFor(t, () => frame.evaluate(() => document.querySelector(".sv-hit.now.over") !== null), 5000), "a hit on a ground is framed, its words as they were");
  await shot(t, "62-found");
  await keys(t, "Escape");
  await press(t, frame, "2:2");
  await t.page.keyboard.type("150");
  const under = () => frame.evaluate(() => getComputedStyle(document.querySelector(".sv-field")).backgroundColor);
  t.check((await fieldOf(frame))?.value === "150" && (await under()) === "rgb(255, 242, 204)", "typed over it: the field on the cell's ground", await under());
  await shot(t, "63-typing");
  await keys(t, "Enter");
  t.check(await holds("C3", /<c r="C3" s="3"><v>150<\/v><\/c>/), "in the file, its format as it was", cellXml(await sheetXml(file), "C3"));
  t.check((await look())["2:2"].on === input, "filled in, still on its yellow");
  await press(t, frame, "2:2");
  await keys(t, "Delete");
  t.check((await holds("C3", /<c r="C3" s="3"\/>/)) && (await look())["2:2"].on === input, "emptied, still on it");
  await press(t, frame, "10:7");
  await t.page.keyboard.type("9");
  await keys(t, "Enter");
  t.check((await holds("H11", /<v>9<\/v>/)) && (await shows("10:7", "9")) && (await look())["10:7"].on === column, "a new cell takes its column's", cellXml(await sheetXml(file), "H11"));
  for (let step = 0; step < 3; step += 1) await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await sheetXml(file).catch(() => "")).includes('<c r="C3" s="3"/>') && cellXml(await sheetXml(file).catch(() => ""), "H11") === "", 8000), "three steps back");
  const back = await look();
  t.check(on(back, ["2:2", "10:7"]).join() === [input, column].join(), "the grounds where they were", JSON.stringify(on(back, ["2:2", "10:7"])));
  t.check(await waitFor(t, async () => (await partsOf(file).catch(() => "")) === first, 3000), "every part of the file as it was, byte for byte");

  // ---------- colours given ----------
  const cards = () => frame.evaluate(() => [...document.querySelectorAll(".ge-pop")].filter((node) => node.offsetWidth).map((card) => ({
    rows: [...card.querySelectorAll(".ge-pop-row")].map((node) => `${node.querySelector(".ge-pop-label").textContent}${node.getAttribute("aria-checked") === "true" ? "*" : ""}`),
    colours: [...card.querySelectorAll(".sv-swatch")].map((node) => `${node.getAttribute("aria-label")}${node.getAttribute("aria-current") === "true" ? "*" : ""}`),
    box: (({ width, right, bottom }) => ({ width, right, bottom }))(card.getBoundingClientRect()),
  })));
  const rowOf = async (words) => (await frame.evaluateHandle((words) => [...document.querySelectorAll(".ge-pop-row, .sv-swatch")].findLast((node) => node.offsetWidth && (node.getAttribute("aria-label") ?? node.querySelector(".ge-pop-label")?.textContent) === words) ?? null, words)).asElement();
  /** The menu at `place`, its row `words` opened: the two cards. */
  const opened = async (place, words) => {
    const point = await pointOf(frame, place);
    await pause(250); // (what the cell has is asked as the keys rest on it)
    await t.page.mouse.click(point.x, point.y, { button: "right" });
    if (!(await waitFor(t, async () => (await cards()).length === 1, 3000))) return [];
    await (await rowOf(words)).hover();
    await waitFor(t, async () => (await cards()).length === 2, 3000);
    return cards();
  };
  const give = async (place, words, colour, name = "") => {
    await opened(place, words);
    if (name) await shot(t, name);
    await (await rowOf(colour))?.click();
    return waitFor(t, async () => (await cards()).length === 0, 3000);
  };
  const [blue, green, yellow, red] = ["blue", "green", "yellow", "red"].map((name) => SHEET_COLORS.find((each) => each.name === name));
  const names = SHEET_COLORS.map(({ label }) => label);
  // How the file has cell `ref`: its fill and its font's colour.
  const inFile = async (ref) => {
    const parts = await entriesOf(await bytesOf(file));
    const styles = await parts.get("xl/styles.xml").text();
    const list = (name, item) => styles.slice(styles.indexOf(`<${name} `), styles.indexOf(`</${name}>`)).match(new RegExp(`<${item}[ >].*?(?:</${item}>|/>(?=<${item}|$))`, "gs")) ?? [];
    const xf = list("cellXfs", "xf")[Number(/ s="(\d+)"/.exec(cellXml(await parts.get("xl/worksheets/sheet1.xml").text(), ref))?.[1] ?? 0)] ?? "";
    const of = (name, item, id) => /<(?:fgColor|color) rgb="FF([0-9A-F]{6})"/.exec(list(name, item)[Number(new RegExp(`${id}="(\\d+)"`).exec(xf)?.[1] ?? 0)] ?? "")?.[1].toLowerCase() ?? null;
    return { ground: of("fills", "fill", "fillId"), ink: of("fonts", "font", "fontId") };
  };
  const written = async (ref, wanted, about) => {
    let seen = null;
    t.check(await waitFor(t, async () => Object.entries(wanted).every(([key, value]) => (seen?.[key] ?? null) === value) || ((seen = await inFile(ref).catch(() => null)), false), 8000), about, JSON.stringify(seen));
  };

  await press(t, frame, "2:0");
  await press(t, frame, "3:1", { shift: true });
  const [menu, grounds] = await opened("2:1", "底色");
  t.check(JSON.stringify(menu?.rows) === JSON.stringify(["剪切", "复制", "粘贴", "清除内容", "加粗", "斜体", "字色", "底色", "对齐", "数字格式"]), "字色 and 底色 in the cells' menu", JSON.stringify(menu?.rows));
  t.check(JSON.stringify([grounds?.rows, grounds?.colours]) === JSON.stringify([["无*"], names]), "无, marked, and eight", JSON.stringify(grounds));
  t.check(grounds.box.width < 180, "the card as wide as four of them", JSON.stringify(grounds.box));
  await shot(t, "64-grounds");
  await (await rowOf("蓝色")).click();
  await pause(60);
  t.check(on(await look(), ["2:0", "2:1", "3:0", "3:1", "4:0"]).join() === `${Array(4).fill(blue.ground).join()},`, "底色 › 蓝色: at once, over the four", JSON.stringify(on(await look(), ["2:0", "2:1", "3:0", "3:1", "4:0"])));
  await written("B4", { ground: blue.ground, ink: null }, "in the file");
  t.check((await selOf(frame)) === "2:0:3:1" && await frame.evaluate(() => !document.activeElement?.closest?.(".ge-pop")), "the selection as it was, the keys back at the cells", await selOf(frame));
  t.check((await opened("2:1", "底色"))[1]?.colours.includes("蓝色*"), "the menu again: the cell's own marked", JSON.stringify(await cards()));
  await shot(t, "65-ground-current");
  await keys(t, "Escape");
  t.check((await cards()).length === 0 && (await selOf(frame)) === "2:0:3:1", "Esc closes the menu alone", await selOf(frame));
  t.check(await give("2:1", "字色", "红色", "66-inks"), "字色 › 红色");
  await pause(60);
  const both = await look();
  t.check(both["2:0"].ink === both["3:1"].ink && Number.parseInt(both["2:0"].ink.slice(0, 2), 16) > 0x90 && Number.parseInt(both["2:0"].ink.slice(2, 4), 16) < 0x60 && both["2:0"].apart >= 4.5, "red words, read on the blue", JSON.stringify([both["2:0"], both["3:1"]]));
  await written("A3", { ground: blue.ground, ink: red.ink }, "both in the file");
  await shot(t, "67-given");

  // An area to fill in and the empty cells beside it: another colour, none, and back; by the keys.
  await press(t, frame, "5:3");
  await press(t, frame, "4:2", { shift: true });
  await pause(250);
  await keys(t, "Shift", "F10");
  await waitFor(t, async () => (await cards()).length === 1, 3000);
  for (let step = 0; step < 20 && !(await frame.evaluate(() => document.querySelector(".ge-pop-row[data-active] .ge-pop-label")?.textContent === "底色")); step += 1) await keys(t, "ArrowDown");
  await keys(t, "ArrowRight");
  t.check(await waitFor(t, async () => (await cards()).length === 2, 3000), "opened by the keys", JSON.stringify(await cards()));
  t.check((await selOf(frame)) === "5:3:4:2", "the keys go by the menu, the selection as it was", await selOf(frame));
  t.check((await cards())[1]?.rows.join() === "无" && !(await cards())[1].colours.some((each) => each.endsWith("*")), "a yellow of the maker's own is none of them: none marked", JSON.stringify(await cards()));
  const active = () => frame.evaluate(() => document.querySelector(".sv-swatch[data-active]")?.getAttribute("aria-label") ?? null);
  for (let step = 0; step < 6 && (await active()) !== names[0]; step += 1) await keys(t, "ArrowDown");
  await keys(t, "ArrowDown");
  t.check((await active()) === names[4], "down a line of four", String(await active()));
  await keys(t, "ArrowLeft");
  t.check((await active()) === names[3], "and left, to the one before it", String(await active()));
  await keys(t, "Enter");
  t.check(await waitFor(t, async () => (await cards()).length === 0, 3000), "Enter chooses");
  await pause(60);
  t.check(on(await look(), ["4:2", "4:3", "5:2", "5:3"]).every((each) => each === green.ground), "four cells with nothing in them, two of them on yellow: all green at once", `${on(await look(), ["4:2", "4:3", "5:2", "5:3"])} ${await selOf(frame)} ${await saidOf(frame)}`);
  await written("D6", { ground: green.ground }, "in the file, one that was not there before");
  t.check(await give("5:3", "底色", "无"), "底色 › 无");
  await pause(60);
  t.check(on(await look(), ["4:2", "5:3"]).join() === ",", "none, its maker's yellow neither", JSON.stringify(on(await look(), ["4:2", "5:3"])));
  await written("C5", { ground: null }, "in the file");
  await keys(t, "Control", "z");
  await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => on(await look(), ["4:2", "5:2"]).join() === `${input},`, 6000), "two steps back: the maker's yellow, and none", JSON.stringify(on(await look(), ["4:2", "5:2"])));
  await keys(t, "Control", "y");
  t.check(await waitFor(t, async () => on(await look(), ["4:2", "5:2"]).every((each) => each === green.ground), 6000), "one on: green", JSON.stringify(on(await look(), ["4:2", "5:2"])));

  // A merged area; a cell with nothing in it given a colour of its words, then typed into.
  await press(t, frame, "8:1");
  t.check((await give("8:1", "底色", "黄色")) && (await waitFor(t, async () => (await look())["8:1"].on === yellow.ground, 500)), "a merged area, whole", JSON.stringify((await look())["8:1"]));
  await press(t, frame, "20:5");
  await give("20:5", "字色", "红色");
  await written("F22", { ink: red.ink }, "an empty cell's words (a row is hidden over it)");
  await pause(250);
  await t.page.keyboard.type("超支");
  const typing = () => frame.evaluate(() => { const [r, g, b] = getComputedStyle(document.querySelector(".sv-field")).color.match(/\d+/g).map(Number); return r > 0x90 && g < 0x70 && b < 0x70; });
  t.check(await waitFor(t, typing, 3000), "red as they are typed", await frame.evaluate(() => getComputedStyle(document.querySelector(".sv-field")).color));
  await keys(t, "Enter");
  t.check((await holds("F22", />超支</)) && (await look())["20:5"].ink === red.ink, "and in the cell", JSON.stringify((await look())["20:5"]));
  await press(t, frame, "0:0");
  await pause(200);
  await shot(t, "68-all-given");
  for (let step = 0; step < 6; step += 1) await keys(t, "Control", "z");
  t.check(await waitFor(t, async () => (await partsOf(file).catch(() => "")) === first, 10000), "all of it back: every part of the file as it was");
  t.check(on(await look(), ["2:0", "4:2", "8:1"]).join() === `,${input},${orange}`, "and the page", JSON.stringify(on(await look(), ["2:0", "4:2", "8:1"])));

  for (const name of others) {
    const other = await openBook(t, waitFor, folder, name);
    if (!t.check(Boolean(other), `${name} opened`)) continue;
    const count = await other.evaluate(() => document.querySelectorAll(".sv-tab").length);
    for (let tab = 0; tab < Math.min(count, 4); tab += 1) {
      await other.evaluate((tab) => document.querySelectorAll(".sv-tab")[tab].click(), tab);
      await pause(700);
      await shot(t, `book-${name.replace(/\.xlsx$/, "")}-${tab + 1}`);
    }
  }
}
