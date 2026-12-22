import fs from "node:fs/promises";
import path from "node:path";

// tempFiles (0.5.2: the user's notes 排查记录 §3.2, §3.3 and 03 §1; docs/workbench.md "The sidebar", docs/folders.md "Files opened by
// themselves"; src/workbench/app/features/sidebar/SidebarLoose.tsx, looseFold.ts, blankMenu.tsx, src/shared/recent-files.mjs), in the
// real browser, the acceptance of 3.3 row by row:
//   - eleven files opened one after another (gallery open of eleven Markdown files in no added folder): the section 临时文件 at the
//     sidebar's foot, folded to its title; opened, the eleventh to the second (ten); the first's tab still opens it (03: it leaves the
//     list, never its record);
//   - the fifth opened again: first, still ten;
//   - 设置上限数量 (its right-click on the title: the limit shown, a submenu of numbers, the one now ticked) to 5: the newest five;
//   - folded, the title is there and the sidebar's blank menu has no 显示临时文件;
//   - 隐藏临时文件: the section gone with its title; only then the blank menu has a line under 全部折叠 / 全部展开 and 显示临时文件, which
//     brings it back with its order and its limit as they were, and the line and the row go.
// Then 3.2: files gone are not among the others but behind a row N 个找不到的文件 (a click lists them, dimmed, then 收起); three copies
// of one name (one/Demo.md, two/Demo.md, three/Demo.md) are three rows, never one, and once removed three rows behind that row.
// GALLERY_TEST_SHOTS=<folder>: pictures (light and dark, 1280×900, 2x) of the section folded, opened, its menu and with files gone.

const TEMP = '.section[data-section="temp-files"]';
const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const say = (value) => JSON.stringify(value);

async function shoot(t, name) {
  const shots = process.env.GALLERY_TEST_SHOTS;
  if (!shots) return;
  await fs.mkdir(shots, { recursive: true });
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(400);
    await t.page.screenshot({ path: path.join(shots, `temp-files-${name}-${scheme}.png`), captureBeyondViewport: false });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}

// The section as drawn: whether it is there, its title, whether it is open, its rows in order (a row's words; the row behind
// as [its words]), which rows are dimmed.
const sectionNow = (t) => t.page.evaluate((temp) => {
  const section = document.querySelector(temp);
  if (!section) return { there: false };
  const rows = [...section.querySelectorAll(".tree .row")];
  return {
    there: true,
    title: section.querySelector(".sec-label")?.textContent ?? null,
    open: section.querySelector(".sec-toggle")?.getAttribute("aria-expanded") === "true",
    last: [...document.querySelectorAll(".sb-scroll .section")].at(-1) === section,
    rows: rows.map((row) => (row.classList.contains("loose-fold") ? `[${row.querySelector(".row-title")?.textContent ?? ""}]` : row.querySelector(".row-title")?.textContent ?? "")),
    ids: rows.filter((row) => !row.classList.contains("loose-fold")).map((row) => row.dataset.id),
    dim: rows.filter((row) => row.classList.contains("entry-dim")).map((row) => row.querySelector(".row-title")?.textContent ?? ""),
  };
}, TEMP);

// The menu open now: its rows' labels ("|" a line), the kbd of each row that has one, the ticked row of a submenu.
const menuNow = (t, sub = false) => t.page.evaluate((sub) => {
  const card = [...document.querySelectorAll(sub ? ".menu.menu-sub" : ".menu.controlled:not(.menu-sub)")].at(-1);
  if (!card) return null;
  const rows = [];
  const kbd = {};
  let ticked = null;
  const walk = (node) => {
    for (const child of node.children) {
      if (child.classList.contains("menu-item")) {
        const label = child.querySelector(".mi-label")?.textContent ?? "";
        rows.push(label);
        if (child.querySelector(".mi-kbd")) kbd[label] = child.querySelector(".mi-kbd").textContent;
        if (child.querySelector(".mi-check")) ticked = label;
      } else if (child.classList.contains("menu-sep")) rows.push("|");
      else if (child.classList.contains("menu-scroll") || child.classList.contains("menu-nested")) walk(child);
    }
  };
  walk(card);
  return { rows, kbd, ticked };
}, sub);
const waitMenu = async (t) => { await t.page.waitForSelector(".menu.controlled .menu-item", { timeout: 5000 }).catch(() => {}); await t.sleep(250); };
const closeMenu = async (t) => { await t.page.keyboard.press("Escape"); await t.sleep(250); };
const pressRow = (t, label, sub = false) => t.page.evaluate((label, sub) => {
  const card = [...document.querySelectorAll(sub ? ".menu.menu-sub" : ".menu.controlled:not(.menu-sub)")].at(-1);
  const row = [...(card?.querySelectorAll(".menu-item") ?? [])].find((node) => node.querySelector(".mi-label")?.textContent === label);
  row?.click();
  return Boolean(row);
}, label, sub);
async function hoverRow(t, label) {
  const at = await t.page.evaluate((label) => {
    const card = [...document.querySelectorAll(".menu.controlled:not(.menu-sub)")].at(-1);
    const row = [...(card?.querySelectorAll(".menu-item") ?? [])].find((node) => node.querySelector(".mi-label")?.textContent === label);
    if (!row) return null;
    const box = row.getBoundingClientRect();
    return { x: box.left + 40, y: box.top + box.height / 2 };
  }, label);
  if (!at) return false;
  await t.page.mouse.move(at.x - 4, at.y);
  await t.page.mouse.move(at.x, at.y);
  await t.sleep(450);
  return true;
}
// The title's right-click (the menu of 临时文件).
async function titleMenu(t) {
  const box = await t.page.evaluate((temp) => { const rect = document.querySelector(`${temp} .sec-toggle`).getBoundingClientRect(); return { x: rect.left + 20, y: rect.top + rect.height / 2 }; }, TEMP);
  await t.page.mouse.click(box.x, box.y, { button: "right" });
  await waitMenu(t);
  return menuNow(t);
}
// The sidebar's blank right-clicked (below its last row, or else beside 设置 at its foot): the menu.
async function blankMenu(t) {
  const point = await t.page.evaluate(() => {
    const box = document.querySelector(".sb-scroll").getBoundingClientRect();
    const x = Math.round(box.left + box.width / 2);
    for (let y = Math.round(box.bottom) - 8; y > box.top + 40; y -= 6) {
      const under = document.elementFromPoint(x, y);
      if (under && under.closest(".sb-scroll") && !under.closest(".row, .sec-head, button, a, input, .sb-note")) return { x, y };
    }
    const foot = document.querySelector(".sb-foot")?.getBoundingClientRect();
    if (!foot) return null;
    const y = Math.round(foot.top + foot.height / 2);
    for (let at = Math.round(foot.right) - 3; at > foot.left + 3; at -= 3) {
      const under = document.elementFromPoint(at, y);
      if (under && under.closest(".sb-foot") && !under.closest(".row, button, a, input, [role='button']")) return { x: at, y };
    }
    return null;
  });
  if (!point) return null;
  await t.page.mouse.click(point.x, point.y, { button: "right" });
  await waitMenu(t);
  return menuNow(t);
}

export async function tempFiles(t, { openHome, waitFor }) {
  const shots = process.env.GALLERY_TEST_SHOTS || null;
  await t.page.setViewport({ width: 1280, height: 900, deviceScaleFactor: shots ? 2 : 1 });
  await openHome(t);
  const place = path.join(t.root, "temp-files", "下载");
  const names = Array.from({ length: 11 }, (_, index) => `第${String(index + 1).padStart(2, "0")}份.md`);
  const files = names.map((name) => path.join(place, name));
  const ids = [];
  for (const [index, file] of files.entries()) {
    await write(file, `# 第 ${index + 1} 份\n\n临时打开的第 ${index + 1} 份文件。\n`);
    const said = t.gallery("open", file, "--no-browser");
    const id = /#~(fp-[a-z2-7]{26})\//.exec(said)?.[1] ?? null;
    t.check(Boolean(id) && said.includes("临时文件"), `the ${index + 1}th opened by itself (gallery open), the hint naming 临时文件`, said);
    ids.push(id);
  }
  await openHome(t);

  // Folded at the sidebar's foot: its title alone.
  t.check(await waitFor(t, async () => (await sectionNow(t)).there, 15000), "临时文件 is there", say(await sectionNow(t)));
  let now = await sectionNow(t);
  t.check(now.title === "临时文件" && now.open === false && now.rows.length === 0, "folded by default: the title alone, no rows", say(now));
  t.check(now.last === true, "…the last section of the sidebar (its foot)", say(now));
  await shoot(t, "folded");
  // Folded: the blank menu has no 显示临时文件.
  let blank = await blankMenu(t);
  t.check(Boolean(blank) && !blank.rows.includes("显示临时文件"), "folded, not hidden: the sidebar's blank menu has no 显示临时文件", say(blank));
  await closeMenu(t);

  // Opened: the eleventh to the second, ten rows.
  await t.page.click(`${TEMP} .sec-toggle`);
  const expected = (order) => order.map((n) => names[n - 1]);
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows.length === 10, 8000), "opened: ten rows", say(await sectionNow(t)));
  now = await sectionNow(t);
  t.check(say(now.rows) === say(expected([11, 10, 9, 8, 7, 6, 5, 4, 3, 2])), "…the eleventh first, down to the second", say(now.rows));
  t.check(!now.ids.some((id) => id.startsWith(`~${ids[0]}/`)), "…the first off the list", say(now.ids));
  await shoot(t, "opened");
  // The first's tab still opens it (its record kept: 03).
  await t.blank();
  await t.page.goto(`${t.home().split("#")[0]}#~${ids[0]}/${ids[0].slice(3)}`, { waitUntil: "load" });
  const firstShown = await waitFor(t, async () => {
    for (const frame of t.page.frames()) {
      const text = await frame.evaluate(() => document.body?.innerText ?? "").catch(() => "");
      if (text.includes("临时打开的第 1 份文件")) return true;
    }
    return false;
  }, 20000);
  t.check(firstShown, "the first one, off the list, opens at its address all the same (its tab)");
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows.length === 10, 8000), "…the list as it was (opening it in the workbench is no reopening)", say(await sectionNow(t)));
  t.check(say((await sectionNow(t)).rows) === say(expected([11, 10, 9, 8, 7, 6, 5, 4, 3, 2])), "…same order", say((await sectionNow(t)).rows));

  // The fifth opened again: first, still ten.
  t.gallery("open", files[4], "--no-browser");
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows[0] === names[4], 10000), "the fifth opened again: first", say(await sectionNow(t)));
  now = await sectionNow(t);
  t.check(say(now.rows) === say(expected([5, 11, 10, 9, 8, 7, 6, 4, 3, 2])), "…still ten, the others in their order", say(now.rows));

  // The title's menu: 隐藏临时文件, 设置上限数量 (10 at its right); its submenu ticks 10; 5 chosen: the newest five.
  let menu = await titleMenu(t);
  t.check(say(menu?.rows) === say(["隐藏临时文件", "设置上限数量"]) && menu.kbd["设置上限数量"] === "10", "the title's right-click: 隐藏临时文件, 设置上限数量 (10)", say(menu));
  t.check(await hoverRow(t, "设置上限数量"), "设置上限数量 pointed at");
  const sub = await menuNow(t, true);
  t.check(say(sub?.rows) === say(["5 个", "10 个", "15 个", "20 个", "30 个", "50 个"]) && sub.ticked === "10 个", "…its submenu: the numbers, 10 ticked", say(sub));
  await shoot(t, "limit-menu");
  t.check(await pressRow(t, "5 个", true), "5 chosen");
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows.length === 5, 8000), "limit 5: five rows", say(await sectionNow(t)));
  t.check(say((await sectionNow(t)).rows) === say(expected([5, 11, 10, 9, 8])), "…the newest five", say((await sectionNow(t)).rows));
  menu = await titleMenu(t);
  t.check(menu?.kbd["设置上限数量"] === "5", "…the menu says 5", say(menu));

  // 隐藏临时文件: the section gone with its title; the blank menu: a line under the last row, then 显示临时文件.
  t.check(await pressRow(t, "隐藏临时文件"), "隐藏临时文件 chosen");
  t.check(await waitFor(t, async () => !(await sectionNow(t)).there, 8000), "hidden: the section and its title gone", say(await sectionNow(t)));
  blank = await blankMenu(t);
  t.check(Boolean(blank) && blank.rows.at(-1) === "显示临时文件" && blank.rows.at(-2) === "|" && /^全部(折叠|展开)$/.test(blank.rows.at(-3) ?? ""), "the blank menu: 全部折叠 or 全部展开, a line, 显示临时文件 last", say(blank));
  await shoot(t, "blank-menu");
  t.check(await pressRow(t, "显示临时文件"), "显示临时文件 chosen");
  t.check(await waitFor(t, async () => (await sectionNow(t)).there, 8000), "shown again", say(await sectionNow(t)));
  t.check(await waitFor(t, async () => say((await sectionNow(t)).rows) === say(expected([5, 11, 10, 9, 8])), 8000), "…its order as it was (open as it was left)", say(await sectionNow(t)));
  menu = await titleMenu(t);
  t.check(menu?.kbd["设置上限数量"] === "5", "…its limit as it was (5)", say(menu));
  await closeMenu(t);
  blank = await blankMenu(t);
  t.check(Boolean(blank) && !blank.rows.includes("显示临时文件") && blank.rows.at(-1) !== "|", "…the blank menu without 显示临时文件 and its line again", say(blank));
  await closeMenu(t);
  const kept = await Promise.all(files.map((file) => fs.stat(file).then(() => true, () => false)));
  t.check(kept.every(Boolean), "every file still there (the list's changes touch no file)", say(kept));

  // Limit 10 again, then three copies of one name in three folders (3.2): three rows, each its own.
  menu = await titleMenu(t);
  await hoverRow(t, "设置上限数量");
  t.check(await pressRow(t, "10 个", true), "10 chosen again");
  t.check(await waitFor(t, async () => (await t.page.evaluate(async () => (await (await fetch("/__gallery/workspace/outline")).json()).folders.recent?.limit)) === 10, 8000), "limit 10");
  const copies = ["one", "two", "three"].map((folder) => path.join(t.root, "temp-files", "副本", folder, "Demo.md"));
  for (const file of copies) {
    await write(file, "# Demo\n");
    t.gallery("open", file, "--no-browser");
  }
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows.filter((row) => row === "Demo.md").length === 3, 10000), "three files of one name: three rows", say(await sectionNow(t)));
  now = await sectionNow(t);
  t.check(say(now.rows.slice(0, 3)) === say(["Demo.md", "Demo.md", "Demo.md"]) && new Set(now.ids.slice(0, 3)).size === 3, "…first, three ids", say(now));

  // Gone: two of the eleven and the three copies (renamed away, as the notes did). Behind one row, never among the others.
  for (const file of [files[10], files[9], ...copies]) await fs.rename(file, `${file}.removed`);
  await openHome(t);
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows.some((row) => row.startsWith("[")), 15000), "files gone: a row for them", say(await sectionNow(t)));
  now = await sectionNow(t);
  t.check(say(now.rows) === say([...expected([5, 9, 8]), "[5 个找不到的文件]"]), "…the ones there in their order, the five gone behind 5 个找不到的文件", say(now.rows));
  t.check(now.dim.length === 0, "…none dimmed among them", say(now));
  await shoot(t, "missing");
  await t.page.click(`${TEMP} .row.loose-fold`);
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows.length === 9, 5000), "the row clicked: the five gone listed, and 收起", say(await sectionNow(t)));
  now = await sectionNow(t);
  t.check(say(now.rows) === say([...expected([5, 9, 8]), "Demo.md", "Demo.md", "Demo.md", names[10], names[9], "[收起]"]), "…after the others, in the list's order, each its own row", say(now.rows));
  t.check(now.dim.length === 5, "…dimmed", say(now.dim));
  await shoot(t, "missing-opened");
  await t.page.click(`${TEMP} .row.loose-fold`);
  t.check(await waitFor(t, async () => (await sectionNow(t)).rows.length === 4, 5000), "收起: behind the row again", say(await sectionNow(t)));
  t.check(t.takeErrors().length === 0, "no page error");
}
