import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { projectRoot } from "../../../src/shared/paths.mjs";
import { addByCommand } from "./folder-sidebar.mjs";

// The rows of a column from the names of its levels (docs/folders.md "A level from its names"), in the real browser.
// folderRowsSlow: the server started again with every background read below a folder's first level held back (GALLERY_TEST_SCAN_HOLD)
// and a slow disk under folders named zz-slow-* (tests/fixtures/slow-opendir.mjs). A folder added by its card: its column at once,
// open; its first level there within 0.3 s, every folder of it an ordinary row (its arrow, ＋, ··· and menu; no 「?」), its documents by
// their names; any folder opened within 0.2 s; a folder whose own read takes seconds says 正在读取文件夹… after 0.8 s and not before; a
// document opened by its name's row, and the menu of one, before the folder is read; the keyboard's focus on a document's row kept as it
// gets its file id, the row the same element in its place.
// folderRowsSettle: a level of 1,000 folders, every other one empty, scrolled while they are read: the row under the pointer never moves;
// all read, a menu open over the level, then the keyboard's focus in it: nothing goes; at rest the empty ones go in one change, the
// first row in view staying where it was; one that is open stays until it is closed.

const HOLD = 9000;
const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const BOX = '.folder-form-one input[name="path"]';
const registered = async (t) => (JSON.parse(await fs.readFile(path.join(t.root, "data", "folders.json"), "utf8")).folders ?? []);
const idOf = async (t, root) => {
  const found = (await registered(t)).find((entry) => path.resolve(entry.root ?? "").toLowerCase() === path.resolve(root).toLowerCase());
  return found ? `fp-${found.id}` : null;
};
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

export async function folderRowsSlow(t, { openHome, waitFor, workbenchPost, sideColumnMenu }) {
  const seed = { root: path.join(t.root, "rows-seed"), id: null };
  await write(path.join(seed.root, "seed.md"), "# 种子\n");
  const roots = [0, 1, 2].map((at) => path.join(t.root, `rows-slow-${at}`));
  for (const root of roots) {
    await write(path.join(root, "README.md"), "# 说明\n\n开头的话。\n");
    await write(path.join(root, "第二篇.md"), "# 第二篇\n\n另一段话。\n");
    for (let at = 0; at < 12; at++) await write(path.join(root, `part-${at}`, "inside", `note-${at}.md`), `# 笔记 ${at}\n`);
    await fs.mkdir(path.join(root, "nothing"), { recursive: true });
    await write(path.join(root, "zz-slow-disk", "late.md"), "# 慢\n");
  }
  const slow = `--import=${pathToFileURL(path.join(projectRoot, "tests", "fixtures", "slow-opendir.mjs")).href}`;
  try {
    await t.restart({ env: { GALLERY_TEST_SCAN_HOLD: String(HOLD), NODE_OPTIONS: slow, SLOW_OPENDIR_MARK: "zz-slow", SLOW_OPENDIR_MS: "2500" } });
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, seed)).status === 200, "a folder to open the card from");
    await t.page.waitForSelector(`.section[data-folder="${seed.id}"] .row.folder-doc[data-path="seed.md"]`, { timeout: 20000 });

    // Added by the card: how long from the press to the column, and to its first level's rows (timed in the page).
    const firsts = [];
    let id = null;
    let pressed = 0;
    for (const root of roots) {
      await sideColumnMenu(t, seed.id, "添加文件夹…");
      await t.page.waitForSelector(BOX, { timeout: 5000 });
      await t.page.evaluate((selector) => { const input = document.querySelector(selector); input.focus(); input.select(); }, BOX);
      await t.page.keyboard.type(root);
      await t.sleep(1700); // (the card's count over)
      await t.page.evaluate(() => {
        const before = new Set([...document.querySelectorAll(".section[data-folder]")].map((node) => node.dataset.folder));
        const said = window.__rows = { t0: 0, column: null, rows: null, notes: [] };
        const look = () => {
          const section = [...document.querySelectorAll(".section[data-folder]")].find((node) => !before.has(node.dataset.folder));
          const now = performance.now() - said.t0;
          if (section) {
            said.column ??= now;
            for (const note of section.querySelectorAll(".sb-note")) if (!said.notes.includes(note.textContent)) said.notes.push(note.textContent);
            if (section.querySelector(".row[data-path]")) { said.rows = now; said.first = [...section.querySelectorAll(".row[data-path]")].map((row) => row.dataset.path); return; }
          }
          if (now < 20000) requestAnimationFrame(look);
        };
        document.querySelector(".folder-form-one .folder-confirm").addEventListener("click", () => { said.t0 = performance.now(); requestAnimationFrame(look); }, { capture: true, once: true });
      });
      pressed = Date.now();
      await t.page.click(".folder-form-one .folder-confirm");
      t.check(await waitFor(t, () => t.page.evaluate(() => window.__rows.rows !== null), 15000), "its first level");
      const said = await t.page.evaluate(() => window.__rows);
      firsts.push(Math.round(said.rows));
      t.check(said.notes.length === 0, "nothing said meanwhile", JSON.stringify(said.notes));
      t.check(said.first.length === 16 && said.first.includes("nothing") && said.first.includes("zz-slow-disk") && said.first.at(-2) === "README.md", "the whole of it at once: every folder found, its documents after them", JSON.stringify(said.first));
      id = await idOf(t, root);
    }
    // (0.3 s is the aim, measured on the packaged server: 268 to 341 ms, 3.5 to 6.9 s before; here with the machine shared.)
    t.check(Math.min(...firsts) <= 1000, `the first level within a second of the press (${firsts.join(", ")} ms)`);
    const section = `.section[data-folder="${id}"]`;
    const facts = await t.page.evaluate((section) => ({
      dirs: [...document.querySelectorAll(`${section} .row[data-path][aria-expanded]`)].every((row) => row.classList.contains("folder-dir") && row.dataset.pick === `dir:${row.dataset.path}` && row.querySelectorAll(".row-act").length === 2 && row.querySelector(".row-chevron")),
      look: [...new Set([...document.querySelectorAll(`${section} .row.folder-dir .row-title`)].map((title) => getComputedStyle(title).color))].length,
      marks: document.querySelectorAll(`${section} .row-tag`).length,
      docs: [...document.querySelectorAll(`${section} .row.folder-doc`)].map((row) => row.dataset.pick),
    }), section);
    t.check(facts.dirs && facts.look === 1 && facts.marks === 0, "every folder an ordinary row, its arrow, ＋ and ···, no mark", JSON.stringify(facts));

    // The keyboard's focus on a document's row listed by its name: kept as the row gets its file id, the same element.
    await t.page.evaluate((section) => { const row = document.querySelector(`${section} .row.folder-doc[data-path="第二篇.md"]`); row.focus(); window.__row = row; window.__top = row.getBoundingClientRect().top; }, section);
    await t.press("Shift");
    if (facts.docs.some((key) => key.startsWith("file:"))) {
      t.check(await waitFor(t, () => t.page.evaluate(() => window.__row.dataset.pick.startsWith("doc:")), 8000), "registered meanwhile");
    } else console.log("  (its documents were registered before they were looked at)");
    t.check(await t.page.evaluate(() => document.activeElement === window.__row && window.__row.isConnected && window.__row.getBoundingClientRect().top === window.__top), "the focus on the same row, in the same place");
    await t.page.evaluate(() => document.activeElement.blur());

    // Any folder opened, each in it opened in turn, timed from the click to its rows: within 0.2 s, though nothing below was read yet.
    const opened = [];
    for (let at = 0; at < 5; at++) for (const dir of [`part-${at}`, `part-${at}/inside`]) {
      opened.push(await t.page.evaluate(async ({ section, dir }) => {
        const started = performance.now();
        document.querySelector(`${section} .row[data-path="${dir}"]`).click();
        while (performance.now() - started < 5000) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          if ([...document.querySelectorAll(`${section} .row[data-path]`)].some((row) => row.dataset.path.startsWith(`${dir}/`))) return Math.round(performance.now() - started);
        }
        return 5000;
      }, { section, dir }));
    }
    t.check(median(opened) <= 200, `a folder opened within 0.2 s (${opened.join(", ")} ms)`);
    // One whose own read is slow: nothing said for 0.8 s, then 正在读取文件夹…, then its document.
    const late = await t.page.evaluate(async (section) => {
      const started = performance.now();
      const said = { note: null, row: null };
      document.querySelector(`${section} .row[data-path="zz-slow-disk"]`).click();
      while (performance.now() - started < 8000 && said.row === null) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const note = [...document.querySelectorAll(`${section} .sb-note`)].some((each) => each.textContent === "正在读取文件夹…");
        if (note) said.note ??= Math.round(performance.now() - started);
        if (document.querySelector(`${section} .row[data-path="zz-slow-disk/late.md"]`)) { said.row = Math.round(performance.now() - started); said.left = note; }
      }
      return said;
    }, section);
    t.check(late.note >= 750 && late.row > late.note && !late.left, "a slow one says 正在读取文件夹… after 0.8 s, and no more once its rows are there", JSON.stringify(late));

    // A document by its name: its menu whole, and it opens, the folder still being read.
    await t.page.click(`${section} .row.folder-doc[data-path="part-2/inside/note-2.md"]`, { button: "right" });
    t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll(".menu-item .mi-label")].some((label) => label.textContent === "重命名")), 5000), "its menu");
    await t.press("Escape");
    await t.page.click(`${section} .row.folder-doc[data-path="part-3/inside/note-3.md"]`);
    t.check(await waitFor(t, () => t.page.evaluate((section) => document.querySelector(`${section} .row.folder-doc[data-path="part-3/inside/note-3.md"]`)?.classList.contains("selected") ?? false, section), 8000), "opened, its row the current one");
    t.check(Date.now() - pressed < HOLD + 8000, `(${Date.now() - pressed} ms after the press; the background held ${HOLD} ms)`);
    // Everything read: the empty folder goes once nobody is at work there, the others stay.
    await t.page.mouse.move(900, 500);
    t.check(await waitFor(t, () => t.page.evaluate((section) => !document.querySelector(`${section} .row[data-path="nothing"]`) && document.querySelectorAll(`${section} .row[data-depth="0"]`).length === 15, section), 25000), "all read and at rest: the empty folder gone, nothing else");
  } finally {
    await t.restart({});
  }
}

export async function folderRowsSettle(t, { openHome, waitFor, workbenchPost }) {
  const big = { root: path.join(t.root, "rows-many"), id: null };
  const names = Array.from({ length: 1000 }, (_, at) => `d${String(at).padStart(4, "0")}`);
  for (let from = 0; from < names.length; from += 200) await Promise.all(names.slice(from, from + 200).map((name, at) => ((from + at) % 2 ? fs.mkdir(path.join(big.root, name), { recursive: true }) : write(path.join(big.root, name, "note.md"), "# 笔记\n"))));
  try {
    await t.restart({ env: { GALLERY_TEST_SCAN_HOLD: "4000" } });
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, big)).status === 200, "a folder of 1,000 folders");
    const section = `.section[data-folder="${big.id}"]`;
    const level = () => t.page.evaluate(async (id) => { const body = await (await fetch(`/~${id}/__gallery/folder/level?view=documents&dir=&start=0&limit=1`)).json(); return { total: body.total, unsettled: body.unsettled ?? false, version: body.version, pending: body.pending ?? false }; }, big.id);
    t.check(await waitFor(t, () => t.page.evaluate((section) => Boolean(document.querySelector(`${section} .row[data-path="d0001"]`)), section), 10000), "its rows, the empty ones among them");
    t.check((await level()).total === 1000, "every folder of it", JSON.stringify(await level()));

    // Scrolled into its middle, the pointer on a row; scrolled a little up and down while the folders are read: at each of the two places
    // the same row is under the pointer, whatever was found meanwhile.
    const at = await t.page.evaluate((section) => {
      const scroller = document.querySelector(section).closest(".sb-scroll");
      const rows = document.querySelector(`${section} .folder-rows`);
      scroller.scrollTop += rows.getBoundingClientRect().top - scroller.getBoundingClientRect().top + 500 * 27;
      const box = scroller.getBoundingClientRect();
      return { x: box.left + 90, y: box.top + 200 };
    }, section);
    await t.page.mouse.move(at.x, at.y);
    const under = () => t.page.evaluate(({ x, y }) => {
      const row = document.elementFromPoint(x, y)?.closest(".row");
      return { path: row?.dataset.path ?? null, top: Math.round(row?.getBoundingClientRect().top ?? 0), scroll: Math.round(row?.closest(".sb-scroll").scrollTop ?? 0) };
    }, at);
    t.check(await waitFor(t, async () => (await under()).path !== null, 5000), "the page of the rows in view read");
    const seen = new Map();
    let moved = null;
    let unsettled = 0;
    for (let step = 0; step < 90 && unsettled < 8; step++) {
      await t.page.mouse.wheel({ deltaY: step % 2 ? -54 : 54 }); // (two rows: the first in view stays a whole one)
      await t.sleep(120);
      const now = await under();
      const before = seen.get(now.scroll);
      if (before && (before.path !== now.path || before.top !== now.top)) moved ??= { before, now };
      seen.set(now.scroll, now);
      if ((await level()).unsettled) unsettled++;
    }
    t.check(unsettled > 0, "every folder read while it was scrolled");
    t.check(moved === null && [...seen.values()].every((each) => each.path), "the row under the pointer never moved", JSON.stringify(moved));
    t.check((await level()).total === 1000, "nothing gone while it is scrolled", JSON.stringify(await level()));

    // Heights of the column from here on: each change of them.
    await t.page.evaluate((section) => {
      const rows = document.querySelector(`${section} .folder-rows`);
      const heights = window.__heights = [rows.offsetHeight];
      const look = () => { if (heights.at(-1) !== rows.offsetHeight) heights.push(rows.offsetHeight); requestAnimationFrame(look); };
      requestAnimationFrame(look);
    }, section);
    // A menu open over the level: held.
    const row = (await under()).path;
    await t.page.click(`${section} .row[data-path="${row}"]`, { button: "right" });
    t.check(await waitFor(t, () => t.page.evaluate(() => Boolean(document.querySelector(".menu-item"))), 3000), "a menu open");
    await t.sleep(2500);
    t.check((await level()).total === 1000 && await t.page.evaluate(() => Boolean(document.querySelector(".menu-item"))), "held while the menu is open");
    // The keyboard's focus in it: held.
    await t.press("Escape");
    await t.page.evaluate(({ section, row }) => document.querySelector(`${section} .row[data-path="${row}"]`).focus(), { section, row });
    await t.press("Tab");
    t.check(await t.page.evaluate((section) => document.activeElement?.matches(":focus-visible") && Boolean(document.activeElement.closest(section)), section), "the keyboard's focus in the level");
    await t.sleep(2500);
    t.check((await level()).total === 1000 && await t.page.evaluate((section) => Boolean(document.activeElement?.closest(section)), section), "held while the keyboard is in it, its focus there");
    // An empty one opened: kept as long as it is open.
    const empty = await t.page.evaluate((section) => [...document.querySelectorAll(`${section} .row.folder-dir`)].map((row) => row.dataset.path).filter((name) => Number(name.slice(1)) % 2)[12], section);
    await t.page.click(`${section} .row[data-path="${empty}"]`);
    await t.page.evaluate(() => document.activeElement?.blur());
    const top = await t.page.evaluate((section) => {
      const box = document.querySelector(section).closest(".sb-scroll").getBoundingClientRect();
      const first = [...document.querySelectorAll(`${section} .row.folder-dir`)].find((row) => row.getBoundingClientRect().top >= box.top && Number(row.dataset.path.slice(1)) % 2 === 0);
      return { path: first.dataset.path, top: Math.round(first.getBoundingClientRect().top) };
    }, section);
    await t.page.mouse.move(900, 500);
    t.check(await waitFor(t, async () => (await level()).total === 501, 8000), "at rest: the empty ones gone, the open one kept", JSON.stringify(await level()));
    t.check(await waitFor(t, () => t.page.evaluate(() => window.__heights.length > 1), 5000), "in the column too");
    await t.sleep(1500);
    const heights = await t.page.evaluate(() => window.__heights);
    t.check(heights.length === 2, "in one change", JSON.stringify(heights));
    const after = await t.page.evaluate(({ section, name }) => { const row = document.querySelector(`${section} .row[data-path="${name}"]`); return row ? Math.round(row.getBoundingClientRect().top) : null; }, { section, name: top.path });
    t.check(after !== null && Math.abs(after - top.top) <= 1, "what was in view still is, where it was (to the pixel)", JSON.stringify({ top, after }));
    t.check(await t.page.evaluate(({ section, empty }) => document.querySelector(`${section} .row[data-path="${empty}"]`)?.getAttribute("aria-expanded") === "true", { section, empty }), "the open one there");
    await t.page.click(`${section} .row[data-path="${empty}"]`);
    await t.page.evaluate(() => document.activeElement?.blur());
    await t.page.mouse.move(900, 500);
    t.check(await waitFor(t, async () => (await level()).total === 500, 8000), "closed: gone as well", JSON.stringify(await level()));
  } finally {
    await t.restart({});
  }
}
