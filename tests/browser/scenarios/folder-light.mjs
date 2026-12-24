import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";

// The rows of a very large folder's JSON, YAML, text and log files, which have no file id until they are used (docs/folders.md "Files
// used"; folderLightRows): the server started again with a folder of eight files a large one (GALLERY_TEST_LIGHT). They stand among the
// documents by name and look like any other; unfolding their folder, scrolling past, searching for their words and opening their menu
// give none an id. What is a use, each on a row of its own: opened by the keyboard (the same element, in its place, the focus and the
// choice on it), renamed from its menu, dropped into another folder, put on the 收藏 list, opened beside from a drag, opened from the
// search; two chosen and moved together. Put in order by hand, the level's own files get theirs, the order kept when the page is opened
// again; a file written there meanwhile stands where a new one stands. The other folder's files have none to the end.

const write = async (file, text) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, text); };
const exists = (file) => fs.stat(file).then(() => true, () => false);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const STAR = '.topbar .icon-btn[aria-label="收藏"]';
const SHOTS = process.env.GALLERY_LIGHT_SHOTS ?? "";

export async function folderLightRows(t, { openHome, waitFor, workbenchPost }) {
  const folder = { root: path.join(t.root, "light"), id: null, state: null };
  const files = {
    "README.md": "# 说明\n", "归档/old.md": "# 旧的\n",
    "data/config.json": "{\"name\":\"配置\"}\n", "data/five.yaml": "a: 1\n", "data/middle.md": "# 中间\n", "data/one.json": "{\"n\":1}\n", "data/run.log": "开始\n", "data/six.txt": "第六\n", "data/two.json": "{\"n\":2}\n",
    "more/alpha.json": "{\"text\":\"少见的枇杷\"}\n", "more/beta.txt": "也有枇杷\n", "more/gamma.log": "别的\n", "more/note.md": "# 笔记\n",
    "order/a.json": "[]\n", "order/b.json": "[]\n", "order/c.md": "# C\n",
  };
  for (const [file, text] of Object.entries(files)) await write(path.join(folder.root, ...file.split("/")), text);
  const section = () => `.section[data-folder="${folder.id}"]`;
  const row = (relative) => `${section()} .row[data-path="${relative}"]`;
  const boxOf = (selector) => t.page.evaluate((selector) => { const rect = document.querySelector(selector).getBoundingClientRect(); return { x: rect.left + 60, y: rect.top + rect.height / 2, top: rect.top }; }, selector);
  const paths = (dir) => t.page.evaluate((selector, dir) => [...document.querySelectorAll(`${selector} .row.folder-doc`)].map((each) => each.dataset.path).filter((each) => each.startsWith(`${dir}/`)), section(), dir);
  // Which of a folder's files have a file id, as the server's level says it: the key of each row.
  const known = (dir) => t.page.evaluate(async (id, dir) => {
    const body = await (await fetch(`/~${id}/__gallery/folder/level?view=documents&dir=${encodeURIComponent(dir)}&start=0&limit=100`)).json();
    return body.rows.filter((each) => each.key.startsWith("doc:")).map((each) => each.path);
  }, folder.id, dir);
  const has = async (file) => (await known(path.posix.dirname(file) === "." ? "" : path.posix.dirname(file))).includes(file);
  const unfold = async (dir) => {
    await t.page.click(row(dir));
    t.check(await waitFor(t, () => t.page.evaluate((selector, dir) => [...document.querySelectorAll(`${selector} .row`)].some((each) => each.dataset.path?.startsWith(`${dir}/`)), section(), dir), 8000), `${dir} unfolded`);
  };
  const menuItem = (label) => t.page.evaluate((label) => {
    const item = [...document.querySelectorAll(".menu-item")].find((each) => each.querySelector(".mi-label")?.textContent === label);
    item?.click();
    return Boolean(item);
  }, label);
  const labels = () => t.page.evaluate(() => [...document.querySelectorAll(".menu-item .mi-label")].map((label) => label.textContent));
  const drag = async (from, to, look = null) => {
    const start = await boxOf(from);
    await t.page.mouse.move(start.x, start.y);
    await t.page.mouse.down();
    await t.page.mouse.move(start.x, start.y + 8, { steps: 3 });
    await t.page.mouse.move(to.x, to.y, { steps: 10 });
    await t.sleep(250);
    const seen = look ? await look() : null;
    await t.page.mouse.up();
    await t.sleep(300);
    return seen;
  };
  const away = async () => { await t.page.mouse.move(900, 600); await t.sleep(150); };
  const shot = async (name) => { if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

  try {
    await t.restart({ env: { GALLERY_TEST_LIGHT: "8,4" } });
    await openHome(t);
    t.check((await addByCommand(t, workbenchPost, folder)).status === 200, "the folder registered");
    await openHome(t);
    t.check(await waitFor(t, () => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), row("README.md")), 10000), "its rows");
    t.check(await waitFor(t, () => has("README.md"), 10000), "its notes have their ids");

    // Unfolded: by name among the documents, looking like any other row; none got an id by it.
    await unfold("data");
    t.check(same(await paths("data"), ["data/config.json", "data/five.yaml", "data/middle.md", "data/one.json", "data/run.log", "data/six.txt", "data/two.json"]), "by name, a note among them", JSON.stringify(await paths("data")));
    t.check(same(await known("data"), ["data/middle.md"]), "none of them has a file id yet", JSON.stringify(await known("data")));
    const looks = await t.page.evaluate((selector) => [...document.querySelectorAll(`${selector} .row.folder-doc[data-path^="data/"]`)].map((each) => {
      const title = getComputedStyle(each.querySelector(".row-title"));
      return [each.getBoundingClientRect().height, title.color, title.fontSize, getComputedStyle(each).cursor, each.querySelectorAll(".row-act").length - (each.dataset.page === undefined ? 0 : 1), Boolean(each.querySelector(".row-icon"))].join(" ");
    }), section());
    t.check(new Set(looks).size === 1, "each a row like any other", JSON.stringify(looks));
    await shot("1-unfolded");

    // Its menu: at once, the whole of it; no id for looking.
    await t.page.click(row("data/config.json"), { button: "right" });
    t.check(await waitFor(t, async () => (await labels()).includes("重命名"), 3000), "its menu open");
    const asked = await labels();
    await shot("2-menu");
    await t.press("Escape");
    await away();
    t.check(same(await known("data"), ["data/middle.md"]), "the menu gave it no id");

    // Opened by the keyboard: the same element in its place, the focus kept, chosen as the one shown.
    await t.page.evaluate((selector) => { const one = document.querySelector(selector); one.focus(); window.__row = one; window.__top = one.getBoundingClientRect().top; }, row("data/one.json"));
    await t.press("Enter");
    t.check(await waitFor(t, () => t.page.evaluate(() => window.__row.isConnected && window.__row.dataset.pick?.startsWith("doc:") && window.__row.classList.contains("selected")), 10000), "opened: it has its id, the same row chosen",
      JSON.stringify(await t.page.evaluate(() => ({ there: window.__row.isConnected, pick: window.__row.dataset.pick, look: window.__row.className }))));
    t.check(await t.page.evaluate(() => window.__row.getBoundingClientRect().top === window.__top), "in its place");
    t.check(await t.page.evaluate(() => document.activeElement === window.__row || Boolean(document.activeElement?.closest?.(".report-frame, iframe"))), "the focus on it, or in its page", await t.page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120)));
    t.check(same(await known("data"), ["data/middle.md", "data/one.json"]), "that one alone", JSON.stringify(await known("data")));
    await t.page.click(row("data/one.json"), { button: "right" });
    t.check(await waitFor(t, async () => same(await labels(), asked), 3000), "its menu now: the same items as the other's, which has no id", JSON.stringify({ asked, now: await labels() }));
    await t.press("Escape");
    await away();

    // Chosen while it has none, then used elsewhere (another window opened it): still chosen, one of them.
    await t.page.click(row("data/six.txt"), { button: "right" });
    t.check(await waitFor(t, async () => (await labels()).includes("选择多个"), 3000) && await menuItem("选择多个"), "选择多个 from its menu", JSON.stringify(await labels()));
    await t.page.waitForSelector(".sb-picks", { timeout: 5000 });
    await t.page.click(row("data/two.json"));
    const chosen = () => t.page.evaluate((selector) => ({ count: document.querySelector(".sb-picks")?.dataset.count ?? null, said: document.querySelector(".sb-picks-text")?.dataset.tip ?? null, rows: [...document.querySelectorAll(`${selector} .row.picked`)].map((each) => each.dataset.path) }), section());
    t.check(await waitFor(t, async () => (await chosen()).count === "2", 3000), "two chosen", JSON.stringify(await chosen()));
    t.check((await chosen()).said === "2 篇文档", "documents, as they are", JSON.stringify(await chosen()));
    t.check(same(await known("data"), ["data/middle.md", "data/one.json"]), "choosing gives no id");
    t.check((await t.page.evaluate(async (id) => {
      const { token } = await (await fetch("/__gallery/workspace/info")).json();
      return (await fetch(`/~${id}/__gallery/folder/locate`, { method: "POST", headers: { "Content-Type": "application/json", "X-Gallery-Token": token }, body: JSON.stringify({ path: "data/two.json" }) })).status;
    }, folder.id)) === 200, "(asked for by its path)");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.pick?.startsWith("doc:"), row("data/two.json")), 8000), "one of them used elsewhere");
    t.check((await chosen()).count === "2" && same((await chosen()).rows, ["data/six.txt", "data/two.json"]), "both still chosen", JSON.stringify(await chosen()));
    // Moved together into 归档: one drag, the one with no id too.
    const archive = await boxOf(row("归档"));
    await drag(row("data/six.txt"), archive);
    t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "归档", "six.txt"))) && (await exists(path.join(folder.root, "归档", "two.json"))), 10000), "both moved");
    t.check(await waitFor(t, async () => same((await known("归档")).filter((each) => !each.endsWith(".md")), ["归档/six.txt", "归档/two.json"]), 8000), "both with their ids", JSON.stringify(await known("归档")));
    await t.page.evaluate(() => document.querySelector(".sb-picks-done")?.click());
    await t.sleep(300);

    // Renamed from its menu: the field in its row, the file renamed.
    await t.page.click(row("data/five.yaml"), { button: "right" });
    t.check(await waitFor(t, async () => (await labels()).includes("重命名"), 3000) && await menuItem("重命名"), "重命名 from its menu");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.activeElement?.matches(".row-rename") && Boolean(document.activeElement.closest(selector)), row("data/five.yaml")), 8000), "its name a field, in its row");
    await t.page.keyboard.type("第五");
    await t.press("Enter");
    t.check(await waitFor(t, () => exists(path.join(folder.root, "data", "第五.yaml")), 8000), "renamed on disk");
    t.check(await waitFor(t, () => has("data/第五.yaml"), 8000), "with its id");

    // Dropped into another folder by the mouse.
    await t.page.waitForSelector(row("data/run.log"), { timeout: 5000 });
    await drag(row("data/run.log"), await boxOf(row("归档")));
    t.check(await waitFor(t, () => exists(path.join(folder.root, "归档", "run.log")), 10000), "one dropped on a folder's row: moved");
    t.check(await waitFor(t, () => has("归档/run.log"), 8000), "with its id");

    // Put on the 收藏 list (there once something is on it).
    await unfold("more");
    await t.page.click(row("more/note.md"));
    await t.page.waitForSelector(`${STAR}[aria-pressed="false"]`, { timeout: 10000 });
    await t.page.click(STAR);
    await t.page.waitForSelector('.section[data-section="fav"] > .sec-head', { timeout: 8000 });
    await away();
    const favourites = await t.page.evaluate(() => { const box = document.querySelector('.section[data-section="fav"] > .sec-head').getBoundingClientRect(); return { x: box.left + 40, y: box.top + box.height / 2 }; });
    await drag(row("more/gamma.log"), favourites);
    t.check(await waitFor(t, () => has("more/gamma.log"), 8000), "dropped on 收藏: it has its id");
    t.check(await waitFor(t, () => t.page.evaluate(() => [...document.querySelectorAll('.row[data-scope="fav"]')].some((each) => each.textContent.includes("gamma"))), 8000), "on the list");

    // Found by its words: listed with no id; opened, it has one.
    await t.page.evaluate(() => document.querySelector(".sb-search").click());
    await t.page.waitForSelector(".search-bar input", { timeout: 5000 });
    await t.page.type(".search-bar input", "枇杷");
    const found = () => t.page.evaluate(() => [...document.querySelectorAll(".search-item")].map((item) => ({ title: item.querySelector(".t")?.textContent, path: item.dataset.path ?? null })));
    t.check(await waitFor(t, async () => (await found()).length === 2, 15000), "both found by their words", JSON.stringify(await found()));
    await shot("3-search");
    t.check(same((await known("more")).filter((each) => !each.endsWith(".md")), ["more/gamma.log"]), "listing them gave no id", JSON.stringify(await known("more")));
    await t.page.evaluate(() => [...document.querySelectorAll(".search-item")].find((item) => item.dataset.path === "more/alpha.json").click());
    t.check(await waitFor(t, () => t.page.evaluate((selector) => document.querySelector(selector)?.classList.contains("selected"), row("more/alpha.json")), 10000), "opened from the search, its row chosen");
    t.check(await has("more/alpha.json") && !(await has("more/beta.txt")), "it has its id, the other none", JSON.stringify(await known("more")));

    // Put in order by hand: the level's files get theirs; a new file stands where a new one does; kept when the page is opened again.
    await unfold("order");
    t.check(same(await known("order"), ["order/c.md"]), "none by unfolding");
    const first = await boxOf(row("order/a.json"));
    await drag(row("order/b.json"), { x: first.x, y: first.top + 4 });
    t.check(await waitFor(t, async () => same(await paths("order"), ["order/b.json", "order/a.json", "order/c.md"]), 8000), "put first", JSON.stringify(await paths("order")));
    t.check(await waitFor(t, async () => (await known("order")).length === 3, 8000), "each of the level has its id", JSON.stringify(await known("order")));
    await write(path.join(folder.root, "order", "a2.json"), "[]\n");
    await write(path.join(folder.root, "order", "zz.md"), "# 新的\n");
    t.check(await waitFor(t, async () => (await paths("order")).length === 5, 10000), "two files written there", JSON.stringify(await paths("order")));
    const placed = await paths("order");
    t.check(same(placed.filter((each) => !/a2|zz/.test(each)), ["order/b.json", "order/a.json", "order/c.md"]), "the reader's order as it was", JSON.stringify(placed));
    await openHome(t);
    t.check(await waitFor(t, async () => same(await paths("order"), placed), 10000), "opened again: the same", JSON.stringify(await paths("order")));

    // Dragged to the page's right edge: opened beside.
    t.check(!(await has("more/beta.txt")), "beta.txt has none yet");
    const at = await t.page.evaluate(() => ({ x: innerWidth - 60, y: innerHeight / 2 }));
    await drag(row("more/beta.txt"), at);
    t.check(await waitFor(t, () => has("more/beta.txt"), 8000), "let go over the page: it has its id");
    t.check(await waitFor(t, () => t.page.evaluate((selector) => { const one = document.querySelector(selector); return one?.classList.contains("selected") || one?.getAttribute("aria-current") === "page"; }, row("more/beta.txt")), 10000), "and is opened there");
    t.check(!(await has("data/config.json")), "a file only looked at has none to the end");
  } finally {
    if (folder.id) await workbenchPost(t, "folder-remove", { id: folder.id }).catch(() => {});
    await t.page.evaluate(() => { localStorage.removeItem("gallery/workbench:favorites"); localStorage.removeItem("gallery/workbench:favorites:synced"); }).catch(() => {});
    await fs.rm(path.join(t.root, "data", "favorites.json"), { force: true });
    await t.restart({});
  }
}
