import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// A JSON's tree opened by level (0.5.2, 排查记录 7.1; docs/folders.md "Plain text", "A JSON's tree"): the top bar's 更多 › 展开层级
// right under 复制相对路径, its card (展开到 ＋ 数字 －; 全部展开 ⇄ 全部折叠; 应用到全部).
//   folderJsonLevels  the acceptance example {"model":{"layers":[{"name":"A"}]}}: A at level 1 shows model, ＋ to 2, 3, 4 showing
//                     layers, its item and name in turn (＋ off at 4, 全部展开 turned 全部折叠 in place), 全部折叠 and 全部展开, −
//                     back to 2, the arrow keys in the card; B opened at 1 as it was, A opened again at 2 (kept for the file);
//                     应用到全部 at 2: B and a C never opened before at 2, then A alone at 1 leaving them; an open B following
//                     another tab's 应用到全部 at once; a large file's 全部展开 stopping at LEVEL_ROWS rows (继续展开 for as many again,
//                     each level's batches of 100 as before) and drawn quickly (its time printed); every file's bytes and time as they
//                     were, its level kept in Gallery's data folder alone.
// GALLERY_JSON_LEVELS_SHOTS=<folder> takes the pictures: the card at level 2 in light and dark, the large file stopped.

const SHOTS = process.env.GALLERY_JSON_LEVELS_SHOTS ?? "";
const shot = async (t, name, { dark = false } = {}) => {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-light.png`) });
  if (!dark) return;
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
  await t.sleep(400);
  await t.page.screenshot({ path: path.join(SHOTS, `${name}-dark.png`) });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await t.sleep(300);
};

const write = async (file, data) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, data);
};
const docRow = (folder, name) => `.section[data-folder="${folder.id}"] .row.folder-doc[data-path="${name}"]`;
async function pageFrame(t, waitFor, folder, name, ready, timeout = 15000) {
  let found = null;
  await waitFor(t, async () => {
    found = null;
    for (const each of t.page.frames()) {
      if (!each.url().includes(`/~${folder.id}/generated/`) || each.isDetached()) continue;
      if (await each.evaluate((name, ready) => document.title === name && document.documentElement.hasAttribute("data-doc-ready") && Boolean(document.querySelector(ready)), name, ready).catch(() => false)) found = each;
    }
    return Boolean(found);
  }, timeout);
  return found;
}
// The tree's rows, each its key or index (the root's entries first).
const keysOf = (frame) => frame.evaluate(() => [...document.querySelectorAll("[data-jv-tree] .jv-node")].map((row) => row.querySelector(".jv-k, .jv-i")?.textContent ?? ""));
const rowCount = (frame) => frame.evaluate(() => document.querySelectorAll("[data-jv-tree] .jv-row").length);
const deeperRows = (frame) => frame.evaluate(() => [...document.querySelectorAll('[data-jv-tree] [data-act="deeper"]')].map((node) => node.closest("[data-row]")?.textContent ?? ""));
async function closeMenus(t) {
  for (let tries = 0; tries < 4 && (await t.page.evaluate(() => Boolean(document.querySelector(".menu")))); tries++) await t.press("Escape");
  await t.sleep(200);
}
// 更多 opened: its rows' labels, in order.
async function moreRows(t) {
  await closeMenus(t);
  await t.page.mouse.move(5, 600);
  await t.page.click('.topbar :is(.icon-btn[aria-label="操作"], .icon-btn[aria-label="Actions"])');
  await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
  return t.page.evaluate(() => [...document.querySelectorAll(".menu:not(.menu-sub) .menu-item .mi-label")].map((node) => node.textContent));
}
// 更多 › 展开层级 opened: true once its card shows.
async function openLevels(t) {
  const rows = await moreRows(t);
  if (!rows.includes("展开层级")) return false;
  await t.page.hover('.menu-item[data-key="json-levels"]').catch(() => {});
  await t.page.evaluate(() => document.querySelector('.menu-item[data-key="json-levels"]')?.click());
  return t.page.waitForSelector(".menu.json-levels-menu [data-json-levels]", { timeout: 5000 }).then(() => true, () => false);
}
// The card as drawn: 展开到's words and number, ＋ and − off or not, the second row's words and the third's.
const cardOf = (t) => t.page.evaluate(() => {
  const card = document.querySelector(".menu.json-levels-menu [data-json-levels]");
  if (!card) return null;
  const off = (way) => card.querySelector(`[data-json-step="${way}"]`)?.getAttribute("aria-disabled") === "true";
  return {
    words: card.querySelector(".json-level-words")?.textContent ?? null,
    number: card.querySelector("[data-json-level-number]")?.textContent ?? null,
    up: off("up") ? "off" : "on",
    down: off("down") ? "off" : "on",
    flip: card.querySelector("[data-json-level-flip]")?.textContent ?? null,
    apply: card.querySelector("[data-json-level-apply]")?.textContent ?? null,
    open: document.querySelectorAll(".menu").length,
  };
});
// The card's second row pressed once it says `words` (全部展开, 全部折叠).
const flip = async (t, waitFor, words) => {
  await waitFor(t, async () => (await cardOf(t))?.flip === words, 3000);
  await press(t, "[data-json-level-flip]");
};
const press = (t, selector) => t.page.evaluate((selector) => document.querySelector(`.menu.json-levels-menu ${selector}`)?.click(), selector);
const toastText = (t) => t.page.evaluate(() => document.querySelector(".toast.show")?.textContent ?? "");
const stateOf = async (file) => ({ hash: createHash("sha256").update(await fs.readFile(file)).digest("hex"), time: (await fs.stat(file)).mtimeMs });

const EXAMPLE = `${JSON.stringify({ model: { layers: [{ name: "A" }] } }, null, 2)}\n`;
// 200 records of 50 points each: wholly open, some 30,000 rows.
const BIG = `${JSON.stringify(Array.from({ length: 200 }, (_, id) => ({ id, points: Array.from({ length: 50 }, (_, at) => ({ x: at, y: id * at })) })), null, 2)}\n`;

export async function folderJsonLevels(t, { openHome, waitFor, workbenchPost }) {
  const root = path.join(t.root, "levels");
  const files = { "A.json": EXAMPLE, "B.json": EXAMPLE, "C.json": EXAMPLE, "大.json": BIG };
  const OLD = new Date("2026-01-02T03:04:05Z");
  for (const [name, data] of Object.entries(files)) {
    await write(path.join(root, name), data);
    await fs.utimes(path.join(root, name), OLD, OLD);
  }
  const before = Object.fromEntries(await Promise.all(Object.keys(files).map(async (name) => [name, await stateOf(path.join(root, name))])));
  const folder = { root, id: null, state: null };
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }]);
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
  await openHome(t);
  await t.page.waitForSelector(docRow(folder, "A.json"), { timeout: 10000 });
  const open = async (name) => {
    await closeMenus(t);
    await t.page.evaluate((selector) => document.querySelector(selector).click(), docRow(folder, name));
    const frame = await pageFrame(t, waitFor, folder, name, "[data-jv-tree] .jv-node");
    t.check(Boolean(frame), `${name}'s tree shows`);
    await t.sleep(300);
    return frame;
  };
  const shows = (frame, keys, ms = 5000) => waitFor(t, async () => (await keysOf(frame)).join() === keys.join(), ms);
  const card = async () => JSON.stringify(await cardOf(t));

  // ---------- A: the entry, level 1 to 4 ----------
  let a = await open("A.json");
  if (!a) return;
  t.check(await shows(a, ["model"]), "level 1 (the tree of before): model alone", JSON.stringify(await keysOf(a)));
  const rows = await moreRows(t);
  const at = rows.indexOf("复制路径");
  t.check(at >= 0 && rows[at + 1] === "展开层级", "更多: 展开层级 right under 复制路径", JSON.stringify(rows));
  t.check(await openLevels(t), "展开层级 opens its card");
  let now = await cardOf(t);
  t.check(now?.words === "展开到" && now.number === "1" && now.up === "on" && now.down === "off" && now.flip === "全部展开" && now.apply === "应用到全部", "the card: 展开到 1 (− off), 全部展开, 应用到全部", await card());
  for (const [number, keys] of [["2", ["model", "layers"]], ["3", ["model", "layers", "0"]], ["4", ["model", "layers", "0", "name"]]]) {
    await press(t, '[data-json-step="up"]');
    t.check(await shows(a, keys) && (await cardOf(t))?.number === number, `＋: level ${number} shows ${keys.at(-1)}`, `${JSON.stringify(await keysOf(a))} ${await card()}`);
  }
  now = await cardOf(t);
  t.check(now.up === "off" && now.down === "on" && now.flip === "全部折叠" && now.open >= 2, "at 4 (all open): ＋ off, 全部展开 turned 全部折叠 in place, the menu open", await card());
  await press(t, '[data-json-step="up"]');
  await t.sleep(200);
  t.check((await cardOf(t))?.number === "4", "＋ off does nothing");
  await press(t, "[data-json-level-flip]");
  t.check(await shows(a, ["model"]) && (await cardOf(t))?.flip === "全部展开" && (await cardOf(t))?.number === "1", "全部折叠: level 1, 全部展开 again", await card());
  await press(t, "[data-json-level-flip]");
  t.check(await shows(a, ["model", "layers", "0", "name"]) && (await cardOf(t))?.number === "4" && (await cardOf(t))?.flip === "全部折叠", "全部展开: everything, the number 4", await card());
  // ＋ twice at once (the page not yet answered): two levels, not the same one twice.
  await flip(t, waitFor, "全部折叠");
  await t.page.evaluate(() => {
    const up = document.querySelector('.menu.json-levels-menu [data-json-step="up"]');
    up?.click();
  });
  await t.page.evaluate(() => document.querySelector('.menu.json-levels-menu [data-json-step="up"]')?.click());
  t.check(await shows(a, ["model", "layers", "0"]) && (await cardOf(t))?.number === "3", "＋ twice at once: level 3", `${JSON.stringify(await keysOf(a))} ${await card()}`);
  await flip(t, waitFor, "全部展开");
  t.check(await shows(a, ["model", "layers", "0", "name"]), "全部展开 again");
  // The keys: − from ＋ by →, Enter.
  await t.page.focus('.menu.json-levels-menu [data-json-step="up"]');
  await t.page.keyboard.press("ArrowRight");
  t.check(await t.page.evaluate(() => document.activeElement?.dataset.jsonStep === "down"), "→ from ＋: −");
  await t.page.keyboard.press("Enter");
  t.check(await shows(a, ["model", "layers", "0"]), "Enter on −: level 3", JSON.stringify(await keysOf(a)));
  await t.page.keyboard.press("ArrowDown");
  t.check(await t.page.evaluate(() => document.activeElement?.hasAttribute("data-json-level-flip")), "↓: the second row");
  await press(t, '[data-json-step="down"]');
  t.check(await shows(a, ["model", "layers"]) && (await cardOf(t))?.number === "2", "−: level 2", await card());
  await t.page.hover('.menu.json-levels-menu [data-json-step="up"]').catch(() => {});
  await shot(t, "1-card", { dark: true });
  // The reader's arrow over the level: layers opened by hand.
  await a.evaluate(() => [...document.querySelectorAll("[data-jv-tree] .jv-node")].find((row) => row.querySelector(".jv-k")?.textContent === "layers")?.querySelector(".jv-caret")?.click());
  t.check(await shows(a, ["model", "layers", "0"]), "an arrow still opens one", JSON.stringify(await keysOf(a)));
  await closeMenus(t);

  // ---------- B as it was; A kept ----------
  const b = await open("B.json");
  if (!b) return;
  t.check(await shows(b, ["model"]), "B: level 1 still", JSON.stringify(await keysOf(b)));
  a = await open("A.json");
  if (!a) return;
  t.check(await shows(a, ["model", "layers"]), "A opened again: level 2, kept for the file (the arrow not)", JSON.stringify(await keysOf(a)));

  // ---------- 应用到全部 ----------
  t.check(await openLevels(t), "the card again");
  await press(t, "[data-json-level-apply]");
  t.check(await waitFor(t, async () => (await toastText(t)) === "所有 JSON 文件都会按这个层级展开", 6000), "应用到全部 said", await toastText(t));
  await closeMenus(t);
  for (const name of ["B.json", "C.json"]) {
    const page = await open(name);
    if (!page) return;
    t.check(await shows(page, ["model", "layers"]), `${name} opens at 2 now`, JSON.stringify(await keysOf(page)));
  }
  a = await open("A.json");
  if (!a) return;
  await openLevels(t);
  await flip(t, waitFor, "全部展开");
  await flip(t, waitFor, "全部折叠");
  t.check(await shows(a, ["model"]) && (await cardOf(t))?.number === "1", "A alone: 全部折叠 (after 全部展开)", await card());
  await closeMenus(t);
  for (const name of ["B.json", "C.json"]) {
    const page = await open(name);
    if (!page) return;
    t.check(await shows(page, ["model", "layers"]), `${name} still at 2`, JSON.stringify(await keysOf(page)));
  }
  // An open B told at once of another tab's 应用到全部 (the route as a page posts it).
  const openB = await open("B.json");
  if (!openB) return;
  await openB.evaluate(() => { window.__levelsKept = true; });
  const applied = await t.page.evaluate(async ({ project, path }) => {
    const { token } = await (await fetch("/__gallery/workspace/info")).json();
    const post = async (route, body) => (await fetch(`/~${project}${route}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify(body) })).json();
    const located = await post("/__gallery/folder/locate", { path });
    return post("/__gallery/folder/json-levels", { slug: located.doc.id, level: 3 });
  }, { project: folder.id, path: "C.json" });
  t.check(applied?.ok === true, "another tab's 应用到全部 at 3", JSON.stringify(applied));
  t.check(await shows(openB, ["model", "layers", "0"]) && await openB.evaluate(() => window.__levelsKept === true), "the open B follows at once, not made again", JSON.stringify(await keysOf(openB)));

  // ---------- a large file: a level bounded ----------
  // 200 records of { id, points: 50 of { x, y } }: level 3 (应用到全部's) opens each record and its points, some 5,300 rows of the
  // root's first 100: stopped past 2,000.
  const big = await open("大.json");
  if (!big) return;
  const first = await rowCount(big);
  t.check(first > 2000 && first < 2400 && (await deeperRows(big)).length === 1, "level 3 of the large file: stopped past 2,000 rows, one 继续展开", `${first} ${JSON.stringify(await deeperRows(big))}`);
  await openLevels(t);
  t.check((await cardOf(t))?.number === "3" && (await cardOf(t))?.flip === "全部展开", "the card: 3, 全部展开", await card());
  await flip(t, waitFor, "全部展开");
  await flip(t, waitFor, "全部折叠");
  t.check(await waitFor(t, async () => (await rowCount(big)) === 102, 5000) && (await deeperRows(big)).length === 0, "全部折叠: the root's first 100, 再显示 and 加一项, nothing stopped", String(await rowCount(big)));
  await waitFor(t, async () => (await cardOf(t))?.flip === "全部展开", 3000);
  const timing = big.evaluate(() => new Promise((resolve) => {
    const tree = document.querySelector("[data-jv-tree]");
    const at = performance.now();
    new MutationObserver((_, observer) => {
      observer.disconnect();
      requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - at)));
    }).observe(tree, { childList: true, subtree: true });
  }));
  await t.sleep(50);
  await press(t, "[data-json-level-flip]");
  const took = await timing;
  const all = await rowCount(big);
  const stop = await deeperRows(big);
  console.log(`  [folderJsonLevels] 大.json 全部展开: ${all} rows drawn in ${Math.round(took)} ms`);
  t.check(all > 2000 && all < 2400 && stop.length === 1 && /继续展开/.test(stop[0]), "全部展开 of some 30,000 rows: stopped past 2,000, one 继续展开", `${all} ${JSON.stringify(stop)}`);
  t.check(took < 1500, "drawn well within 1.5 s", String(took));
  if (SHOTS) {
    await closeMenus(t);
    await big.evaluate(() => document.querySelector('[data-jv-tree] [data-act="deeper"]')?.scrollIntoView({ block: "center" }));
    await shot(t, "2-stopped");
    await openLevels(t);
  }
  t.check((await cardOf(t))?.flip === "全部折叠" && (await cardOf(t))?.number === "4", "the card says all open: 4", await card());
  await closeMenus(t);
  t.check(await big.evaluate(() => document.querySelectorAll('[data-jv-tree] [data-act="more"]').length >= 1), "each level's batches as before (再显示)");
  await big.evaluate(() => document.querySelector('[data-jv-tree] [data-act="deeper"]')?.click());
  const more = await rowCount(big);
  t.check(more > all + 1500 && more < 4600, "继续展开: as many rows again", `${all} → ${more}`);

  // ---------- the files never touched ----------
  for (const [name, was] of Object.entries(before)) {
    const is = await stateOf(path.join(root, name));
    t.check(is.hash === was.hash && is.time === was.time, `${name}: its bytes and time as they were`, JSON.stringify({ was, is }));
  }
}
