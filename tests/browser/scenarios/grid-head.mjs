import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A table's field headers and a new CSV (the user's of 2026-12-17, items 32 to 34: docs/render.md "A table's controls",
// docs/folders.md "A column's header", "New documents"):
//   gridHeadSort    the sort's button at a column header's right of a database (a Gallery document's 多维表格), a CSV's table and a
//                   JSONL's (its 表格): its arrow as far from the cell's right line as the kind's icon is from its left one (±0.5px,
//                   at the scales 1.25, 1.5 and 2 the page is emulated at, and in a browser whose screen is scaled 1.25 and 1.5),
//                   no fill under the pointer nor while it is pressed (its background transparent, no image), the same 22×22 to
//                   press; sorted, still none.
//   gridHeadAlign   a column centered or at the right (a number's default, a date set so) has its header so too, a CSV's and a
//                   JSONL's as a database's: its icon and name together in the middle of the cell (or at its right end), the sort's
//                   button where a database's stands; a column sorted keeps the room a database keeps for its button.
//   gridHeadRoom    a centered or right header under the pointer or sorted (the review of 2026-12-17): its icon and name whole and
//                   clear of the button and the 14px fade before it (40.5px from the line), a CSV's and a JSONL's at their measured
//                   widths (a centered name's 104px over it, so that it stays where it stood; one at the right 71px), a CSV's 100px
//                   wide and a database's at 120px moved left as far as they must; at rest centered or at the right end as before;
//                   its name pressed, nothing moves as its field opens or as the pointer goes off to the menu; sorted at the left,
//                   41px kept at its right.
//   gridHeadNewCsv  表格（CSV） from the ＋: 列 1,列 2,列 3,列 4 and three lines of empty cells (LF, as the starter always wrote), its
//                   table four columns over three empty rows (numbered 1 to 3, as a database's three empty records); typed into its
//                   first cell, written there.
//   gridHeadNewJsonl JSONL from the ＋ (the review of 2026-12-17): three records of 列 1 to 列 4 holding "", opened on 表格 at once
//                   (the top bar's 表格 on) as the CSV's table; typed into, written; opened again, still on 表格.
// GALLERY_GRID_HEAD_SHOTS=<folder> takes the pictures (at twice the scale, as the user's screen: light and dark, the whole window
// and the header's part of it: <name>-light.png, <name>-zoom-light.png…), and measures.txt, what each check of the gap measured.

const SHOTS = process.env.GALLERY_GRID_HEAD_SHOTS ?? "";
const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
// A line of measures.txt (with the pictures alone).
const noted = async (line) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await fs.appendFile(path.join(SHOTS, "measures.txt"), `${line}\n`);
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
const CITIES = ["上海", "北京", "广州"];
const ROWS = 14;
const dayOf = (at) => `2026-${String((at % 9) + 1).padStart(2, "0")}-${String((at % 27) + 1).padStart(2, "0")}`;
// 编号 (words), 城市 (a status), 金额 (a number: centered), 日期 (a date: set at the right), 备注 (words).
const CSV = `编号,城市,金额,日期,备注\n${Array.from({ length: ROWS }, (_, at) => `A${at + 101},${CITIES[at % 3]},${(at * 377) % 9000 + 100}.5,${dayOf(at)},${at % 4 ? "" : `第 ${at} 单`}`).join("\n")}\n`;
const JSONL = `${Array.from({ length: ROWS }, (_, at) => JSON.stringify({ 编号: `A${at + 101}`, 城市: CITIES[at % 3], 金额: (at * 377) % 9000 + 100.5, 日期: dayOf(at), 备注: at % 4 ? "" : `第 ${at} 单` })).join("\n")}\n`;
// A database as an Agent writes one, its columns the CSV's (金额 a number: centered; 日期 at the right), each as wide as the CSV's.
const DATABASE = `<div class="doc-database">
      <script type="application/json">
      {
        "columns": [
          { "id": "title", "name": "编号", "type": "title", "width": 120 },
          { "id": "city", "name": "城市", "type": "select", "width": 120, "options": [{ "name": "上海", "color": "blue" }, { "name": "北京", "color": "green" }, { "name": "广州", "color": "orange" }] },
          { "id": "amount", "name": "金额", "type": "number", "width": 120 },
          { "id": "day", "name": "日期", "type": "date", "width": 120, "align": "right" },
          { "id": "note", "name": "备注", "type": "text", "width": 120 }
        ],
        "views": [{ "id": "v1", "name": "全部", "layout": "table" }]
      }
      </script>
      <table>
        <thead><tr><th data-column="title">编号</th><th data-column="city">城市</th><th data-column="amount">金额</th><th data-column="day">日期</th><th data-column="note">备注</th></tr></thead>
        <tbody>
${Array.from({ length: 6 }, (_, at) => `          <tr><td>A${at + 101}</td><td>${CITIES[at % 3]}</td><td>${(at * 377) % 9000 + 100.5}</td><td>${dayOf(at)}</td><td>${at % 4 ? "" : `第 ${at} 单`}</td></tr>`).join("\n")}
        </tbody>
      </table>
    </div>`;
const pageOf = (title, body) => (text) => text.replace(/<script>[\s\S]*?<\/script>/g, "<script></script>").replace(/<main([^>]*)>[\s\S]*<\/main>/, `<main$1>
    <header class="doc-header"><h1 class="doc-title">${title}</h1></header>
    ${body}
  </main>`);

// A shot of the window as it is (light and dark), and of `zoom` (the page's rect) beside it.
async function shot(t, name, { zoom = null, ready = null } = {}) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }]);
    await t.sleep(450);
    if (ready) await ready();
    await t.sleep(350);
    await t.page.screenshot({ path: path.join(SHOTS, `${name}-${scheme}.png`) });
    const area = typeof zoom === "function" ? await zoom() : zoom;
    if (area) await t.page.screenshot({ path: path.join(SHOTS, `${name}-zoom-${scheme}.png`), clip: area, captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
  if (ready) await ready();
}

// The frame (of the workbench's page) whose document holds `selector` once it is ready; null when none comes in `timeout`.
async function frameWith(t, waitFor, selector, timeout = 20000, { url = "", name = "" } = {}) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (each === t.page.mainFrame() || each.isDetached() || (url && !each.url().includes(url))) continue;
      try {
        const element = await each.frameElement().catch(() => null);
        if (!element || !(await element.evaluate((node) => node.isConnected && !node.hasAttribute("data-pending")).catch(() => false))) continue;
        if (await each.evaluate(({ selector, name }) => document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(selector))
          && (!name || JSON.parse(document.getElementById("gallery-data")?.textContent ?? "{}").name === name), { selector, name })) found = each;
      } catch {}
    }
    return Boolean(found);
  }, timeout);
  return found;
}
// Where `selector`'s node of `frame` stands in the window (its rect plus the frame's place), or null.
async function boxIn(frame, selector, page) {
  const element = page && frame !== page.mainFrame?.() ? await frame.frameElement().catch(() => null) : null;
  const outer = element ? await element.boundingBox() : { x: 0, y: 0 };
  const rect = await frame.evaluate((selector) => {
    const node = document.querySelector(selector);
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  }, selector);
  return rect && { x: outer.x + rect.x, y: outer.y + rect.y, width: rect.width, height: rect.height };
}
async function hover(page, frame, selector, { dx = null } = {}) {
  const box = await boxIn(frame, selector, page);
  if (!box) return false;
  await page.mouse.move(box.x + (dx ?? box.width / 2), box.y + box.height / 2, { steps: 4 });
  return true;
}
// The header's band (its row and some of the rows under it) in the window: for a zoom.
const headZoom = (page, frame, selector) => async () => {
  const box = await boxIn(frame, `${selector}`, page);
  if (!box) return null;
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const x = Math.max(0, box.x - 340);
  const y = Math.max(0, box.y - 44);
  return { x, y, width: Math.min(760, view.width - x), height: Math.min(170, view.height - y) };
};

/**
 * What a header cell (`th`: its selector in `frame`) measures: its kind's icon's left from the cell's left (where the line before
 * it ends), the sort's arrow's right from the cell's own line at its right, the button's size, its background as it is, and
 * where the icon and the name stand (their group: from the icon's margin box to the name's end) in the cell's content box; the
 * name's end from the cell's own line at its right (`clear`), whether its words are cut short (`cut`), the group's left from the
 * cell's (`groupX`).
 */
const measure = (frame, th) => frame.evaluate((th) => {
  const cell = document.querySelector(th);
  if (!cell) return null;
  const box = cell.getBoundingClientRect();
  const style = getComputedStyle(cell);
  const type = cell.querySelector(".th-type svg")?.getBoundingClientRect();
  const typeBox = cell.querySelector(".th-type");
  const button = cell.querySelector(".th-sort-btn");
  const arrow = button?.querySelector("svg")?.getBoundingClientRect();
  const hit = button?.getBoundingClientRect();
  const nameNode = cell.querySelector(".th-name") ?? cell.querySelector(".th-input-wrap");
  const name = nameNode?.getBoundingClientRect();
  const look = button ? getComputedStyle(button) : null;
  const n = (value) => Math.round(value * 100) / 100;
  const contentLeft = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
  const contentRight = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
  const groupLeft = typeBox ? typeBox.getBoundingClientRect().left - parseFloat(getComputedStyle(typeBox).marginLeft) : null;
  return {
    left: type ? n(type.left - box.left) : null,
    right: arrow ? n(box.right - parseFloat(style.borderRightWidth) - arrow.right) : null,
    shown: Boolean(button && look.display !== "none"),
    hit: hit ? { width: n(hit.width), height: n(hit.height) } : null,
    fill: look ? { color: look.backgroundColor, image: look.backgroundImage } : null,
    justify: style.justifyContent,
    before: groupLeft === null ? null : n(groupLeft - contentLeft),
    after: name ? n(contentRight - name.right) : null,
    padRight: n(parseFloat(style.paddingRight)),
    clear: name ? n(box.right - parseFloat(style.borderRightWidth) - name.right) : null,
    cut: nameNode ? nameNode.scrollWidth > nameNode.clientWidth + 0.5 : null,
    groupX: groupLeft === null ? null : n(groupLeft - box.left),
    width: n(box.width),
  };
}, th);
// How far from a header's right line its sort's button and the fade before it reach (4.5 + 22 + 14): nothing of the name nearer.
const COVERED = 40.5;
const clear = (fill) => fill && fill.color === "rgba(0, 0, 0, 0)" && fill.image === "none";

// The studio's sample document holding the database, and a folder of the CSV and the JSONL registered: the workbench on the
// document. Returns { folder }.
async function setup(t, { openHome, workbenchPost, waitFor }) {
  await t.agentEdit(pageOf("表头", `<p>多维表格的表头：</p>\n    ${DATABASE}\n    <p>后文</p>`));
  const root = path.join(t.root, "grid-head");
  await write(path.join(root, "订单.csv"), CSV);
  await write(path.join(root, "订单.jsonl"), JSONL);
  const folder = { root, id: null };
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: SHOTS ? 2 : 1 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "订单.csv"), { timeout: 10000 });
  const database = await frameWith(t, waitFor, ".doc-database-app .th[data-head]");
  return { folder, database };
}
// A file of the folder opened from the sidebar: its viewer's frame once its table's header is drawn (a JSONL's 表格 chosen).
async function openData(t, waitFor, folder, name) {
  await t.page.waitForSelector(docRow(folder, name), { timeout: 10000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
  const where = { url: `/~${folder.id}/generated/`, name };
  let frame = await frameWith(t, waitFor, ".dv-row:not(.wait), .dv-rec", 20000, where);
  if (frame && name.endsWith(".jsonl") && !(await frame.evaluate(() => Boolean(document.querySelector(".dv-head-row > .dv-th"))))) {
    await t.page.evaluate(() => document.querySelector('.tb-data [data-tool="grid"]')?.click());
    frame = await frameWith(t, waitFor, ".dv-head-row > .dv-th", 10000, where);
  }
  if (frame) await t.sleep(300);
  return frame;
}
// The workbench on the studio's document again: the database's frame once its header is drawn.
async function openDatabase(t, { openHome, waitFor }) {
  await openHome(t);
  const frame = await frameWith(t, waitFor, ".doc-database-app .th[data-head]");
  if (frame) await t.sleep(300);
  return frame;
}
// Column `key`'s table.json settings of a data file set (`set`: { align }, { width }), the header said so once the page has it.
const setColumn = (frame, key, set) => frame.evaluate(async ({ key, set }) => {
  const config = JSON.parse(document.getElementById("gallery-data").textContent);
  const response = await fetch(`${config.base}/__gallery/folder/data-table`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Gallery-Token": config.token },
    body: JSON.stringify({ slug: config.slug, column: config.table?.columns?.find((each) => (typeof key === "number" ? each.at === key : each.key === key))?.id ?? (typeof key === "number" ? { at: key } : { key }), set }),
  });
  return response.status;
}, { key, set });

// The headers of each table looked at: the database's (in the document's frame), the CSV's and the JSONL's (their viewers).
const HEADS = {
  database: { number: '.doc-database-app .th[data-head="amount"]', date: '.doc-database-app .th[data-head="day"]', text: '.doc-database-app .th[data-head="note"]' },
  csv: { number: '.dv-head-row > .dv-th[data-col="2"]', date: '.dv-head-row > .dv-th[data-col="3"]', text: '.dv-head-row > .dv-th[data-col="4"]' },
  jsonl: { number: '.dv-head-row > .dv-th[data-col="金额"]', date: '.dv-head-row > .dv-th[data-col="日期"]', text: '.dv-head-row > .dv-th[data-col="备注"]' },
};

// Every check of the sort's button of header `th` of `frame` (`label` says whose), the pointer over the header, then over the
// button, then pressing it (and the sort it made after).
async function checkSort(t, page, frame, th, label, { press = true, inset = null } = {}) {
  await hover(page, frame, th, { dx: 30 });
  await t.sleep(200);
  const over = await measure(frame, th);
  t.check(over?.shown, `${label}: the sort's button shows with the pointer over the header`, JSON.stringify(over));
  const to = inset ?? over?.left;
  await noted(`${label}: icon from the left ${to}, arrow from the right ${over?.right}, button ${over?.hit?.width}×${over?.hit?.height}`);
  t.check(over && Math.abs(to - over.right) <= 0.5, `${label}: its arrow as far from the right line as the icon (of a column at the left) from the left (±0.5px)`, JSON.stringify(over && { left: to, right: over.right }));
  t.check(over?.hit?.width === 22 && over.hit.height === 22, `${label}: 22×22 to press`, JSON.stringify(over?.hit));
  await hover(page, frame, `${th} .th-sort-btn`);
  await t.sleep(200);
  const on = await measure(frame, th);
  t.check(clear(on?.fill), `${label}: no fill under the pointer`, JSON.stringify(on?.fill));
  if (!press) return;
  await page.mouse.down();
  await t.sleep(120);
  const held = await measure(frame, th);
  await page.mouse.up();
  t.check(clear(held?.fill), `${label}: none while pressed`, JSON.stringify(held?.fill));
  await t.sleep(500);
  const sorted = await measure(frame, th);
  t.check(clear(sorted?.fill) && Math.abs(to - sorted.right) <= 0.5, `${label}: sorted, its arrow where it was, still no fill`, JSON.stringify(sorted));
}

// The last frame of the opening animation and the settled menu must put the same icons on
// the same device pixels. Layout rectangles alone miss jumps when a compositing layer goes away.
export async function gridMenuIcons(t, helpers) {
  const { decodePng } = await import("../shift-meter.mjs");
  // Compare the center of each icon's ink. Small antialiasing differences at curved
  // edges can change a few pixels even when the icon has stayed in place.
  const center = ({ width, data }, box, scale) => {
    const x0 = Math.floor(box.x * scale) - 1, x1 = Math.ceil((box.x + box.width) * scale) + 1;
    const y0 = Math.floor(box.y * scale) - 1, y1 = Math.ceil((box.y + box.height) * scale) + 1;
    const base = data[4 * (y0 * width + x0)];
    let dx = 0, dy = 0, weight = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const ink = Math.abs(data[4 * (y * width + x)] - base);
      dx += x * ink;
      dy += y * ink;
      weight += ink;
    }
    return { x: dx / weight, y: dy / weight };
  };
  const { folder } = await setup(t, helpers);
  const csv = (await openData(t, helpers.waitFor, folder, "订单.csv"))?.url();
  t.check(Boolean(csv), "the CSV opened");
  if (!csv) return;
  for (const scale of [1.25, 1.5]) {
    await t.withScale(scale, async (page) => {
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }, { name: "prefers-color-scheme", value: scale === 1.25 ? "dark" : "light" }]);
      const measureIcons = async (button, name, frame = page.mainFrame()) => {
        await page.waitForSelector(button);
        await page.hover(button);
        await frame.evaluate(() => {
          document.addEventListener("animationstart", function pause(event) {
            if (!event.target.matches(".popover")) return;
            document.removeEventListener("animationstart", pause, true);
            const animation = event.target.getAnimations().find(a => a.animationName === event.animationName);
            if (animation) {
              animation.pause();
              animation.currentTime = animation.effect.getTiming().duration - 0.01;
            }
          }, true);
        });
        await page.click(button);
        await frame.waitForSelector(".popover .menu-icon svg", { timeout: 4000 });
        await frame.waitForFunction(() => document.querySelector(".popover").getAnimations().some(a => a.playState === "paused"), { timeout: 3000 });
        const regions = await frame.evaluate(() => [...document.querySelectorAll(".popover .menu-icon svg, .popover .menu-check svg, .popover .menu-chev svg")]
          .map(icon => icon.getBoundingClientRect().toJSON()).filter(box => box.width && box.height && box.top > 1 && box.bottom < innerHeight - 1));
        if (frame !== page.mainFrame()) {
          const offset = await (await frame.frameElement()).boundingBox();
          for (const box of regions) { box.x += offset.x; box.y += offset.y; }
        }
        const shot = async () => Buffer.from(await page.screenshot({ type: "png", captureBeyondViewport: false }));
        const last = await shot();
        await frame.evaluate(() => document.querySelector(".popover").getAnimations().forEach(a => a.finish()));
        await t.sleep(300);
        const settled = await shot();
        const before = decodePng(last), after = decodePng(settled);
        const movement = Math.max(...regions.map(box => {
          const a = center(before, box, scale), b = center(after, box, scale);
          return Math.hypot(b.x - a.x, b.y - a.y);
        }));
        const line = name + " @" + scale + "×: " + regions.length + " icons, max shift " + movement.toFixed(3) + " device px";
        t.check(regions.length >= 3 && movement < 0.2, line);
        if (SHOTS) {
          await noted(line);
          await write(path.join(SHOTS, name + "-" + scale + "-last.png"), last);
          await write(path.join(SHOTS, name + "-" + scale + "-settled.png"), settled);
        }
        await page.keyboard.press("Escape");
        await frame.waitForSelector(".popover", { hidden: true, timeout: 3000 });
      };
      await measureIcons(HEADS.database.number + " .th-type", "database-type");
      await measureIcons(".doc-database-app .tool-settings", "database-settings");
      await page.goto(csv, { waitUntil: "load" });
      await measureIcons(HEADS.csv.number + " .th-type", "csv-type");
      // CSV table settings open inside the document from the workbench toolbar.
      await page.goto(t.page.url(), { waitUntil: "load" });
      await page.waitForSelector(docRow(folder, "订单.csv"));
      await page.click(docRow(folder, "订单.csv"));
      const frame = await frameWith({ page, sleep: t.sleep }, helpers.waitFor, HEADS.csv.number);
      t.check(Boolean(frame), "the CSV in the workbench");
      if (frame) await measureIcons('.tb-data [data-tool="settings"]', "csv-settings", frame);
    });
  }
}

export async function gridHeadSort(t, helpers) {
  const { waitFor } = helpers;
  const { folder, database } = await setup(t, helpers);
  t.check(Boolean(database), "the database drawn");
  if (!database) return;
  const page = t.page;
  // The pictures: the header hovered, then the button.
  const pictures = async (frame, th, name) => {
    await hover(page, frame, th, { dx: 30 });
    await shot(t, `${name}-head-hover`, { zoom: headZoom(page, frame, th), ready: () => hover(page, frame, th, { dx: 30 }) });
    await hover(page, frame, `${th} .th-sort-btn`);
    await shot(t, `${name}-sort-button-hover`, { zoom: headZoom(page, frame, th), ready: () => hover(page, frame, `${th} .th-sort-btn`) });
  };
  await pictures(database, HEADS.database.text, "database");
  const csv = await openData(t, waitFor, folder, "订单.csv");
  t.check(Boolean(csv), "the CSV's table");
  if (csv) await pictures(csv, HEADS.csv.text, "csv");
  const jsonl = await openData(t, waitFor, folder, "订单.jsonl");
  t.check(Boolean(jsonl), "the JSONL's table");
  if (jsonl) await pictures(jsonl, HEADS.jsonl.text, "jsonl");
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });

  // At three scales the page is emulated at: each table's text column (its name at the left) and its number column (centered).
  for (const scale of [1.25, 1.5, 2]) {
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: scale });
    await t.sleep(300);
    for (const name of ["csv", "jsonl", "database"]) {
      const frame = name === "database" ? await openDatabase(t, helpers) : await openData(t, waitFor, folder, name === "csv" ? "订单.csv" : "订单.jsonl");
      if (!frame) {
        t.check(false, `${name} at ${scale}: opened`);
        continue;
      }
      await checkSort(t, page, frame, HEADS[name].text, `${name} at ${scale}, a text column`, { press: false });
      const inset = (await measure(frame, HEADS[name].text))?.left ?? null;
      await checkSort(t, page, frame, HEADS[name].number, `${name} at ${scale}, a number column (centered)`, { press: scale === 2, inset });
    }
  }
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });

  // A browser whose screen is scaled (it lays out in device pixels): the database's and the CSV's.
  const csvPage = (await openData(t, waitFor, folder, "订单.csv"))?.url();
  for (const scale of [1.25, 1.5]) {
    await t.withScale(scale, async (scaled) => {
      await scaled.waitForSelector(".doc-database-app .th[data-head]", { timeout: 15000 });
      await checkSort(t, scaled, scaled.mainFrame(), HEADS.database.text, `the database in a browser at ${scale}`, { press: false });
      if (!csvPage) return;
      await scaled.goto(csvPage, { waitUntil: "load" });
      await scaled.waitForSelector(HEADS.csv.number, { timeout: 15000 });
      await t.sleep(300);
      await checkSort(t, scaled, scaled.mainFrame(), HEADS.csv.text, `the CSV in a browser at ${scale}`, { press: false });
    });
  }

  // A narrow window, the UI in English, a column narrower than its name and the button: the arrow where a wide one's stands,
  // the name's end under it covered (the pictures), the button's tip in English.
  await page.evaluate(() => localStorage.setItem("gallery:language", "en"));
  await page.setViewport({ width: 900, height: 700, deviceScaleFactor: SHOTS ? 2 : 1 });
  await helpers.openHome(t);
  const narrow = await openData(t, waitFor, folder, "订单.csv");
  t.check(Boolean(narrow), "the CSV in a narrow window, in English");
  if (narrow) {
    t.check((await setColumn(narrow, 4, { width: 56 })) === 200, "its 备注 56px wide");
    t.check(await waitFor(t, () => narrow.evaluate((th) => Math.round(document.querySelector(th)?.getBoundingClientRect().width ?? 0) === 56, HEADS.csv.text), 6000), "drawn 56px wide");
    await checkSort(t, page, narrow, HEADS.csv.text, "a narrow column in a narrow window", { press: false });
    const tip = await narrow.evaluate((th) => document.querySelector(`${th} .th-sort-btn`)?.getAttribute("aria-label") ?? "", HEADS.csv.text);
    t.check(/sort/i.test(tip) && !/[一-鿿]/.test(tip), "its button said in English", tip);
    await hover(page, narrow, HEADS.csv.text, { dx: 8 });
    await shot(t, "csv-narrow-en-hover", { zoom: headZoom(page, narrow, HEADS.csv.text), ready: () => hover(page, narrow, HEADS.csv.text, { dx: 8 }) });
    await hover(page, narrow, `${HEADS.csv.text} .th-sort-btn`);
    await shot(t, "csv-narrow-en-sort-button-hover", { zoom: headZoom(page, narrow, HEADS.csv.text), ready: () => hover(page, narrow, `${HEADS.csv.text} .th-sort-btn`) });
  }
  await page.evaluate(() => localStorage.removeItem("gallery:language"));
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors).slice(0, 600));
}

export async function gridHeadAlign(t, helpers) {
  const { waitFor } = helpers;
  const { folder, database } = await setup(t, helpers);
  t.check(Boolean(database), "the database drawn");
  if (!database) return;
  const page = t.page;
  const csv = await openData(t, waitFor, folder, "订单.csv");
  t.check(Boolean(csv), "the CSV's table");
  if (!csv) return;
  // Its 日期 at the right, as the database's; each column as wide as the database's.
  for (const at of [0, 1, 2, 3, 4]) t.check((await setColumn(csv, at, { width: 120 })) === 200, `the CSV's column ${at} 120px wide`);
  t.check((await setColumn(csv, 3, { align: "right" })) === 200, "the CSV's 日期 set at the right");
  t.check(await waitFor(t, () => csv.evaluate((th) => document.querySelector(th)?.classList.contains("al-right"), HEADS.csv.date), 6000), "its header says so");
  const jsonl = await openData(t, waitFor, folder, "订单.jsonl");
  t.check(Boolean(jsonl), "the JSONL's table");
  if (jsonl) {
    for (const key of ["编号", "城市", "金额", "日期", "备注"]) t.check((await setColumn(jsonl, key, { width: 120 })) === 200, `the JSONL's ${key} 120px wide`);
    t.check((await setColumn(jsonl, "日期", { align: "right" })) === 200, "the JSONL's 日期 set at the right");
    t.check(await waitFor(t, () => jsonl.evaluate((th) => document.querySelector(th)?.classList.contains("al-right"), HEADS.jsonl.date), 6000), "its header says so");
  }
  const csvAgain = await openData(t, waitFor, folder, "订单.csv");
  // The pictures: the CSV's centered 金额 and its 日期 at the right, the pointer away and over 金额; the database's the same.
  if (csvAgain) {
    await page.mouse.move(640, 760);
    await shot(t, "csv-align", { zoom: headZoom(page, csvAgain, HEADS.csv.number) });
    await hover(page, csvAgain, HEADS.csv.number);
    await shot(t, "csv-align-hover", { zoom: headZoom(page, csvAgain, HEADS.csv.number), ready: () => hover(page, csvAgain, HEADS.csv.number) });
  }
  if (jsonl) {
    const again = await openData(t, waitFor, folder, "订单.jsonl");
    if (again) {
      await page.mouse.move(640, 760);
      await shot(t, "jsonl-align", { zoom: headZoom(page, again, HEADS.jsonl.number) });
    }
  }
  const db = await openDatabase(t, helpers);
  if (db) {
    await page.mouse.move(640, 760);
    await shot(t, "database-align", { zoom: headZoom(page, db, HEADS.database.number) });
    await hover(page, db, HEADS.database.number);
    await shot(t, "database-align-hover", { zoom: headZoom(page, db, HEADS.database.number), ready: () => hover(page, db, HEADS.database.number) });
  }
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  if (!db) return t.check(false, "the database again");

  // Each one measured as it stands: the database's, then the CSV's and the JSONL's, the pointer away from them.
  await page.mouse.move(640, 880);
  await t.sleep(200);
  const of = async (frame, heads) => ({ number: await measure(frame, heads.number), date: await measure(frame, heads.date), text: await measure(frame, heads.text) });
  const want = await of(db, HEADS.database);
  t.check(want.number?.justify === "center" && /end$/.test(want.date?.justify ?? "") && !/center|end$/.test(want.text?.justify ?? ""), "the database: 金额 centered, 日期 at the right, 备注 at the left", JSON.stringify(want));
  const near = (a, b) => a !== null && b !== null && Math.abs(a - b) <= 1;
  const same = (got, label) => {
    t.check(got.number?.justify === "center" && near(got.number.before, got.number.after), `${label}: 金额's header centered (its icon and name in the middle)`, JSON.stringify(got.number));
    t.check(got.date?.justify === want.date.justify && near(got.date.after, 0), `${label}: 日期's at the right end`, JSON.stringify(got.date));
    t.check(near(got.text?.before, 0) && !/center|end$/.test(got.text?.justify ?? ""), `${label}: 备注's at the left as before`, JSON.stringify(got.text));
    t.check(near(got.number.left, want.number.left) || near(got.number.before, want.number.before), `${label}: where the database's stands`, JSON.stringify({ got: got.number, want: want.number }));
  };
  t.check(near(want.number.before, want.number.after) && near(want.date.after, 0), "the database's own: centered and at the right end", JSON.stringify(want));
  const csvLast = await openData(t, waitFor, folder, "订单.csv");
  await page.mouse.move(640, 880);
  if (csvLast) same(await of(csvLast, HEADS.csv), "the CSV");
  // Sorted by 金额: the room for its button kept as a database's (its header's padding at the right).
  if (csvLast) {
    await csvLast.evaluate((th) => document.querySelector(`${th} .th-sort-btn`).click(), HEADS.csv.number);
    t.check(await waitFor(t, () => csvLast.evaluate((th) => document.querySelector(`${th} .th-sort-btn`)?.classList.contains("on"), HEADS.csv.number), 6000), "the CSV sorted by 金额");
    await t.sleep(300);
    await page.mouse.move(640, 880);
    const sorted = await measure(csvLast, HEADS.csv.number);
    await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: SHOTS ? 2 : 1 });
    await page.mouse.move(640, 760);
    await shot(t, "csv-sorted", { zoom: headZoom(page, csvLast, HEADS.csv.number) });
    const dbSorted = await openDatabase(t, helpers);
    await dbSorted.evaluate((th) => document.querySelector(`${th} .th-sort-btn`).click(), HEADS.database.number);
    await t.sleep(500);
    await page.mouse.move(640, 880);
    const wanted = await measure(dbSorted, HEADS.database.number);
    await page.mouse.move(640, 760);
    await shot(t, "database-sorted", { zoom: headZoom(page, dbSorted, HEADS.database.number) });
    await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
    t.check(sorted?.padRight === wanted?.padRight && near(sorted.before, wanted.before), "sorted: the header's room for its button and its centered name as the database's", JSON.stringify({ sorted, wanted }));
  }
  const jsonlLast = jsonl ? await openData(t, waitFor, folder, "订单.jsonl") : null;
  await page.mouse.move(640, 880);
  if (jsonlLast) same(await of(jsonlLast, HEADS.jsonl), "the JSONL");
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors).slice(0, 600));
}

// A centered or right header's icon and name clear of the sort's button while it shows (the review of 2026-12-17): the CSV's and
// the JSONL's columns at the widths measured from them (the CSV's 金额 94px before, its name cut to 金 by the button), the
// database's at 120px; under the pointer and sorted. A centered one in a column wide enough stays where it stood.
export async function gridHeadRoom(t, helpers) {
  const { waitFor } = helpers;
  const { folder, database } = await setup(t, helpers);
  t.check(Boolean(database), "the database drawn");
  if (!database) return;
  const page = t.page;
  // Header `th` of `frame` under the pointer (at its middle, away from the button): `label` says whose. `still`: its
  // group where it stood at rest (±0.5px).
  const over = async (frame, th, label, { still = false, picture = "" } = {}) => {
    await page.mouse.move(640, 760);
    await t.sleep(200);
    const rest = await measure(frame, th);
    await hover(page, frame, th);
    await t.sleep(200);
    const on = await measure(frame, th);
    await noted(`${label}: ${JSON.stringify({ rest, on })}`);
    t.check(on?.shown, `${label}: the button shows`, JSON.stringify(on));
    t.check(on && on.clear >= COVERED && !on.cut, `${label}: its name whole and clear of the button and its fade (${COVERED}px from the line)`, JSON.stringify(on));
    t.check(on && rest && on.groupX >= rest.groupX - (still ? 0.5 : 1000) && on.groupX <= rest.groupX + 0.5, still ? `${label}: where it stood at rest` : `${label}: never right of where it stood`, JSON.stringify({ rest, on }));
    if (picture) await shot(t, picture, { zoom: headZoom(page, frame, th), ready: () => hover(page, frame, th) });
    return { rest, on };
  };
  // Its name pressed (the pointer over it): typed where it stands, nothing moved as the field opens, nor as the pointer goes
  // off to the menu under it; Esc.
  const renamed = async (frame, th, label) => {
    await hover(page, frame, th);
    await t.sleep(200);
    const was = await measure(frame, th);
    const name = await boxIn(frame, `${th} .th-name`, page);
    if (!name) return t.check(false, `${label}: its name`);
    await page.mouse.click(name.x + name.width / 2, name.y + name.height / 2);
    t.check(await waitFor(t, () => frame.evaluate((th) => Boolean(document.querySelector(`${th} .th-input-wrap`)), th), 6000), `${label}: its name typed where it stands`);
    await t.sleep(200);
    const typing = await measure(frame, th);
    await page.mouse.move(640, 790);
    await t.sleep(250);
    const away = await measure(frame, th);
    await noted(`${label} renamed: ${JSON.stringify({ was, typing, away })}`);
    t.check(was && typing && away && Math.abs(typing.groupX - was.groupX) <= 0.5 && Math.abs(away.groupX - was.groupX) <= 0.5, `${label}: nothing moved as its field opened and the pointer went to the menu`, JSON.stringify({ was: was?.groupX, typing: typing?.groupX, away: away?.groupX }));
    await page.keyboard.press("Escape");
    await t.sleep(300);
    await page.keyboard.press("Escape");
    await t.sleep(200);
  };
  const sortedClear = async (frame, th, label, picture = "") => {
    await frame.evaluate((th) => document.querySelector(`${th} .th-sort-btn`).click(), th);
    t.check(await waitFor(t, () => frame.evaluate((th) => document.querySelector(`${th} .th-sort-btn`)?.classList.contains("on"), th), 6000), `${label}: sorted`);
    await page.mouse.move(640, 760);
    await t.sleep(400);
    const got = await measure(frame, th);
    await noted(`${label} sorted: ${JSON.stringify(got)}`);
    t.check(got && got.clear >= COVERED && !got.cut, `${label}, sorted, the pointer away: its name whole and clear of the button and its fade`, JSON.stringify(got));
    if (picture) await shot(t, picture, { zoom: headZoom(page, frame, th) });
    return got;
  };

  // The CSV at its measured widths: 金额 centered (a number's default), 日期 set at the right.
  const csv = await openData(t, waitFor, folder, "订单.csv");
  t.check(Boolean(csv), "the CSV's table");
  if (!csv) return;
  t.check((await setColumn(csv, 3, { align: "right" })) === 200, "the CSV's 日期 set at the right");
  t.check(await waitFor(t, () => csv.evaluate((th) => document.querySelector(th)?.classList.contains("al-right"), HEADS.csv.date), 6000), "its header says so");
  const amount = await over(csv, HEADS.csv.number, "the CSV's 金额 (centered, its measured width)", { still: true, picture: "csv-center-hover-fixed" });
  t.check(amount.rest?.width >= 130 && amount.rest.width <= 134, "measured with the button's room on both sides: 132px (94 before)", JSON.stringify(amount.rest));
  t.check(amount.rest && Math.abs(amount.rest.before - amount.rest.after) <= 1, "at rest centered as before", JSON.stringify(amount.rest));
  const day = await over(csv, HEADS.csv.date, "the CSV's 日期 (at the right)", { picture: "csv-right-hover-fixed" });
  t.check(day.rest && Math.abs(day.rest.after) <= 1, "at rest at the right end as before", JSON.stringify(day.rest));
  // A centered column the reader made narrower (100px, about the least its name and the button take): it moves left as far as
  // it must, its name whole.
  t.check((await setColumn(csv, 2, { width: 100 })) === 200, "the CSV's 金额 100px wide");
  t.check(await waitFor(t, () => csv.evaluate((th) => Math.round(document.querySelector(th)?.getBoundingClientRect().width ?? 0) === 100, HEADS.csv.number), 6000), "drawn 100px wide");
  await over(csv, HEADS.csv.number, "the CSV's 金额 100px wide", { picture: "csv-narrow-center-hover-fixed" });
  t.check((await setColumn(csv, 2, { width: null })) === 200, "its width as measured again");
  t.check(await waitFor(t, () => csv.evaluate((th, was) => Math.abs((document.querySelector(th)?.getBoundingClientRect().width ?? 0) - was) <= 1, HEADS.csv.number, amount.rest?.width ?? 132), 6000), "drawn as measured");
  await renamed(csv, HEADS.csv.number, "the CSV's 金额");
  await sortedClear(csv, HEADS.csv.number, "the CSV's 金额", "csv-sorted-center-fixed");
  // Sorted by 日期 (the sort moves to it) and by a column at the left: the name's end clear too, its ellipsis or its words.
  await sortedClear(csv, HEADS.csv.date, "the CSV's 日期", "csv-sorted-right-fixed");
  const left = await sortedClear(csv, HEADS.csv.text, "the CSV's 备注 (at the left)");
  t.check(left?.padRight === 41, "sorted at the left: 41px kept at its right", JSON.stringify(left));

  // The JSONL's 金额 at its measured width.
  const jsonl = await openData(t, waitFor, folder, "订单.jsonl");
  t.check(Boolean(jsonl), "the JSONL's table");
  if (jsonl) await over(jsonl, HEADS.jsonl.number, "the JSONL's 金额 (centered, its measured width)", { still: true, picture: "jsonl-center-hover-fixed" });

  // The database's (120px): 金额 centered, 日期 at the right, under the pointer, then sorted by 日期 and by 金额 as well.
  const db = await openDatabase(t, helpers);
  t.check(Boolean(db), "the database again");
  if (!db) return;
  await over(db, HEADS.database.number, "the database's 金额 (centered, 120px)", { picture: "database-center-hover-fixed" });
  await over(db, HEADS.database.date, "the database's 日期 (at the right)", { picture: "database-right-hover-fixed" });
  await renamed(db, HEADS.database.number, "the database's 金额");
  await sortedClear(db, HEADS.database.date, "the database's 日期");
  await db.evaluate((th) => document.querySelector(`${th} .th-sort-btn`).click(), HEADS.database.date); // 降序
  await t.sleep(300);
  await db.evaluate((th) => document.querySelector(`${th} .th-sort-btn`).click(), HEADS.database.number); // a second sort (↑2)
  t.check(await waitFor(t, () => db.evaluate((th) => document.querySelector(`${th} .th-sort-btn`)?.classList.contains("has-n"), HEADS.database.number), 6000), "the database sorted by 日期 and by 金额");
  await t.sleep(300);
  await page.mouse.move(640, 760);
  const two = { amount: await measure(db, HEADS.database.number), day: await measure(db, HEADS.database.date) };
  await noted(`the database sorted twice: ${JSON.stringify(two)}`);
  for (const [key, got] of Object.entries(two)) if (got?.shown) t.check(got.clear >= COVERED && !got.cut, `the database's ${key} among its sorts: its name clear of the button`, JSON.stringify(got));
  await shot(t, "database-sorts-fixed", { zoom: headZoom(page, db, HEADS.database.date) });
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors).slice(0, 600));
}

// A table made from the column's ＋ › 新建其他… › `label` (named `name`): its bytes `bytes`, its table four columns 列 1 to 列 4 over
// three empty rows with 新建一行 under them, its first cell typed into written as `typed` says; its view (`view`: a JSONL's 表格, on in
// the top bar) kept once it is typed into, the file opened again from the sidebar. `shots` names its pictures.
async function newTable(t, { openHome, waitFor, workbenchPost }, { label, name, bytes, typed, shots, jsonl = false }) {
  const root = path.join(t.root, `grid-new-${jsonl ? "jsonl" : "csv"}`);
  await write(path.join(root, "a.md"), "# A\n");
  const folder = { root, id: null };
  await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: SHOTS ? 2 : 1 });
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "a folder");
  await openHome(t);
  const head = `.sec-head[data-folder="${folder.id}"]`;
  await t.page.waitForSelector(head, { timeout: 10000 });
  const plus = `${head} .row-act[aria-label="在这个文件夹里新建文档"]`;
  const file = path.join(root, name);
  const there = () => fs.stat(file).then(() => true, () => false);
  await waitFor(t, async () => {
    if (await there()) return true;
    await t.page.evaluate((selector) => document.querySelector(selector).click(), plus);
    await t.page.waitForSelector(".menu-item", { timeout: 5000 });
    await t.page.evaluate(() => [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === "新建其他…").click());
    await t.page.waitForSelector(".menu-sub .menu-item", { timeout: 5000 });
    await t.page.evaluate((label) => [...document.querySelectorAll(".menu-sub .menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label).click(), label);
    return waitFor(t, there, 6000);
  }, 25000);
  const written = await fs.readFile(file);
  t.check(written.toString("utf8") === bytes, `${name}: four columns over three empty rows, LF`, JSON.stringify(written.toString("utf8")));
  t.check(written[0] !== 0xef, "no BOM");
  const frame = await frameWith(t, waitFor, ".dv-head-row > .dv-th", 15000, { url: `/~${folder.id}/generated/` });
  t.check(Boolean(frame), jsonl ? "its table opened on 表格 at once (no view chosen)" : "its table opened");
  if (!frame) return;
  await t.page.keyboard.press("Escape"); // its sidebar row's rename box left as it is
  await t.sleep(300);
  const shape = await frame.evaluate(() => ({
    names: [...document.querySelectorAll(".dv-head-row > .dv-th .th-name")].map((node) => node.textContent),
    rows: [...document.querySelectorAll(".dv-row:not(.wait)")].map((row) => [...row.querySelectorAll(".dv-cell")].map((cell) => cell.textContent)),
    numbers: [...document.querySelectorAll(".dv-row:not(.wait) .dv-num-words")].map((node) => node.textContent.trim()),
    more: Boolean(document.querySelector(".dv-new")),
    records: Boolean(document.querySelector(".dv-rec")),
  }));
  t.check(JSON.stringify(shape.names) === JSON.stringify(["列 1", "列 2", "列 3", "列 4"]), "four columns, 列 1 to 列 4", JSON.stringify(shape.names));
  t.check(shape.rows.length === 3 && shape.rows.every((row) => row.length === 4 && row.every((words) => words === "")), "three empty rows of four cells (numbered 1 to 3, as a database's three empty records)", JSON.stringify(shape.rows));
  t.check(shape.numbers.length === 0 || JSON.stringify(shape.numbers) === JSON.stringify(["1", "2", "3"]), "numbered 1, 2, 3", JSON.stringify(shape.numbers));
  t.check(shape.more && !shape.records, "新建一行 under them, no record's line", JSON.stringify(shape));
  if (jsonl) {
    const bar = await t.page.evaluate(() => [...document.querySelectorAll(".tb-data .tb-data-view")].map((node) => ({ tool: node.getAttribute("data-tool"), on: node.classList.contains("on") })));
    t.check(bar.some((each) => each.tool === "grid" && each.on) && bar.some((each) => each.tool === "records" && !each.on), "the top bar's 表格 on, 记录 off", JSON.stringify(bar));
  }
  await t.page.mouse.move(640, 760);
  await shot(t, shots);
  // Its first cell typed into: written there, the rest as they were.
  const box = await boxIn(frame, '.dv-row[data-place="0"] .dv-cell', t.page);
  if (!box) return t.check(false, "its first cell");
  await t.page.mouse.click(box.x + 20, box.y + box.height / 2);
  await t.sleep(150);
  await t.page.keyboard.type("张三");
  await t.page.keyboard.press("Enter");
  t.check(await waitFor(t, async () => (await fs.readFile(file, "utf8")) === typed, 8000), "typed into its first cell, written there", JSON.stringify(await fs.readFile(file, "utf8")));
  if (jsonl) {
    // Opened again (another file, then this one): no longer blank, still on 表格 (the tab keeps the view it opened on).
    await t.page.evaluate((selector) => document.querySelector(selector)?.click(), docRow(folder, "a.md"));
    await t.sleep(800);
    await t.page.waitForSelector(docRow(folder, name), { timeout: 10000 });
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
    const again = await frameWith(t, waitFor, ".dv-row:not(.wait), .dv-rec", 15000, { url: `/~${folder.id}/generated/`, name });
    t.check(Boolean(again) && await again.evaluate(() => Boolean(document.querySelector(".dv-head-row > .dv-th")) && !document.querySelector(".dv-rec")), "opened again after a value was typed: still on 表格");
    await t.page.setViewport({ width: 680, height: 760, deviceScaleFactor: 1 });
    const views = await t.page.$$eval(".tb-data-views [role=tab]", tabs => tabs.map(tab => ({
      name: tab.getAttribute("aria-label"), icon: tab.querySelector("svg")?.getBoundingClientRect().width,
    })));
    t.check(views.length === 2 && views.every(view => view.name && view.icon >= 16),
      "the narrow top bar keeps both view icons and their accessible names", JSON.stringify(views));
  }
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  const errors = t.takeErrors();
  t.check(errors.length === 0, "no page error", JSON.stringify(errors).slice(0, 600));
}

export const gridHeadNewCsv = (t, helpers) => newTable(t, helpers, {
  label: "表格（CSV）",
  name: "未命名.csv",
  bytes: "列 1,列 2,列 3,列 4\n,,,\n,,,\n,,,\n",
  typed: "列 1,列 2,列 3,列 4\n张三,,,\n,,,\n,,,\n",
  shots: "csv-new-blank",
});

const BLANK = '{"列 1":"","列 2":"","列 3":"","列 4":""}\n';
export const gridHeadNewJsonl = (t, helpers) => newTable(t, helpers, {
  label: "JSONL",
  name: "未命名.jsonl",
  bytes: BLANK.repeat(3),
  typed: `{"列 1":"张三","列 2":"","列 3":"","列 4":""}\n${BLANK.repeat(2)}`,
  shots: "jsonl-new-blank",
  jsonl: true,
});
