import fs from "node:fs/promises";
import path from "node:path";
import { addByCommand } from "./folder-sidebar.mjs";
import { askedOf, doc, openToSide, opened, origin, paneFrame, pressAtEnd, shots as splitShots, state as splitState } from "./split-view-nav.mjs";

// Moving and deleting several rows of a local folder's column at once (src/workbench/app/workspace/batch.ts, features/sidebar/batchMenus.tsx,
// MovePicker.tsx, SidebarPicks.tsx, workspace/askLinks.ts; the server's src/server/folder-batch.mjs, folder-batch-across.mjs; docs/workbench.md
// "Moving several"; V7, V10, V12, V15, V16, V17, V19 of the batch files plan).
// batchMoveTrash: three rows chosen (two documents and a folder), the bar's 移动到… and 移到回收站; a chosen row's menu the batch's own
// (移动到… 3 项, 移到回收站, 复制路径, 全选, 取消选择); 移动到… a card of the folders (the place they are and the chosen folder itself grey,
// saying why), filtered by typing, Enter choosing; the links asked once, a plain web page counted apart (另有 1 个网页…), 一并更新 writing the
// document and never the page; the files moved, the open tab kept, the choice left, a toast 已把 3 项移至 归档/ with 撤销, which puts all back
// with the links; 移到回收站 asking once for two (the links, the open one 会先存好), the files in the bin (the studio's), the open one gone
// quietly, 撤销 putting them back; Delete on a chosen row alone asked first even for one (把 1 项移到回收站？).
// batchPartial: a batch held at its start (the page's fetch held, no server change): the bar 正在移动 0/4… with 停止 after 600 ms, 停止 saying
// 正在停下…; a name taken in the place meanwhile, the result a card 移好了 3 项，有 1 项没有移动 naming it and why; 重试失败的 moving it once the
// name is free; a delete held the same with one of its files gone meanwhile: 已把 1 项移到回收站，有 1 项没有删除, 撤销已完成的 putting the one back.
// batchAskAtOnce (0.5.5, the user's 「点击删除，会一直显示“正在读取...”然后停留很久，才弹出删除确认窗口」): the server's answers held (the page's fetch
// wrapped), the card there from what the sidebar knows, its line saying 正在查找链接到它们的文档…, 移到回收站 usable; the plan and the links
// answered, the lines filled in, the buttons and the focus where they were; cancelled, a late answer opens nothing; pressed before anything
// is answered, the rows gone at once and the delete sent once the plan is, its toast there with 撤销 while the links are looked for and
// saying which break once they are known; nothing linking to them said so in the same line.
// batchLooseFiles: in 全部文件 a file no document is: 移动到… (other columns grey: 没登记的文件只能在同一栏里移动) and 移到回收站 with no question, each
// with 撤销; every row chosen with .git among them: the confirm card says .git cannot be deleted; with no system bin (GALLERY_SYSTEM_TRASH=off)
// two asked once 放进 Gallery 回收区, then in Gallery's own trash.
// batchAcross: two documents moved into another folder's column by 移动到… (其他文件夹): asked about the one other document that links to them the way a move inside one
// folder asks (有 1 篇文档引用了它们，要一并更新链接吗？ 只移动文件 / 一并更新, 0.5.2), 只移动文件: the files there, that document left as it was, the open one's tab following it,
// the toast saying a move to another folder cannot be undone. acrossBatchUpdate (0.5.2): the same with 一并更新: that document's link to one of them a relative path across the
// folders, the link between the two of them (moved together) as it was, the toast saying how to change it back.
// batchMoveSplit (batch-docs, V17 of the plan): the same batches with the split view's two panes (docs/workbench.md "Moving several", "With the
// split view"; the window of split-view-nav.mjs): 甲 in the left pane and 乙 in the right one, both among the batch, words just typed in each, the
// batch moved into another folder's column by 移动到…: both pages asked to leave, the words in the files where they are now, no file left behind,
// the tabs and both panes on the new entries, the page of each shown again from the new folder, 丙 and 丁 (not chosen) where they were. Then 丙
// (not among the batch) in the left pane and 乙 in the right one, the batch of 甲 and 乙 put in the bin: only the right page asked to leave
// (the left one neither asked nor loaded again, its focus and its words kept), the right pane saying 找不到「乙」, the open one counted in the
// card, and 撤销 bringing 乙 back into its pane with its words. A move inside the column leaves no page: 丙 and 丁 moved into 归档/ with a
// page open in each pane, neither asked, neither loaded again, both still shown by the same entries.
// GALLERY_TEST_SHOTS=<folder>: pictures, light and dark: the bar, the batch menu, the picker, the links question, the toast, the undo, the
// confirm card, the progress, the partial result, the loose file's menu, the bin question, the move across.

const SHOTS = process.env.GALLERY_TEST_SHOTS ?? "";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c40000000049454e44ae426082", "hex");

const write = async (file, data) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, data); };
const exists = (file) => fs.stat(file).then(() => true, () => false);

// A picture, light and dark: the sidebar and a little beside it, or the whole window (a card in the middle). `again`: run before each
// picture (a theme's change closes a menu or the picker: it opens them again).
async function shot(t, name, { whole = false, again = null } = {}) {
  if (!SHOTS) return;
  await fs.mkdir(SHOTS, { recursive: true });
  const width = await t.page.evaluate(() => Math.ceil(document.querySelector(".sb-container")?.getBoundingClientRect().width ?? 260));
  for (const scheme of ["light", "dark"]) {
    await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await t.sleep(350);
    if (again) { await again(); await t.sleep(250); }
    const height = await t.page.evaluate(() => innerHeight);
    await t.page.screenshot({ path: path.join(SHOTS, `batch-${name}-${scheme}.png`), ...(whole ? {} : { clip: { x: 0, y: 0, width: width + 380, height } }) });
  }
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
}

async function makeFolder(t, { openHome, workbenchPost }, name, files) {
  const root = path.join(t.root, name);
  for (const [file, data] of Object.entries(files)) await write(path.join(root, ...file.split("/")), data);
  const folder = { root, id: null, state: null };
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, folder)).status === 200, `the folder ${name} registered`);
  return folder;
}

function helpers(t, { waitFor }) {
  const has = (selector) => t.page.evaluate((selector) => Boolean(document.querySelector(selector)), selector);
  const section = (folder) => `.section[data-folder="${folder.id}"]`;
  const row = (folder, relative) => `${section(folder)} .row[data-path="${relative}"]`;
  const pointAt = (selector) => t.page.evaluate((selector) => {
    const node = document.querySelector(`${selector} .row-title`) ?? document.querySelector(selector);
    node.scrollIntoView({ block: "nearest" });
    const rect = node.getBoundingClientRect();
    return { x: rect.left + Math.min(12, rect.width / 2), y: rect.top + rect.height / 2 };
  }, selector);
  const click = async (selector, { button = "left" } = {}) => {
    const at = await pointAt(selector);
    await t.page.mouse.click(at.x, at.y, { button });
    await t.sleep(250);
  };
  const away = async () => { await t.page.mouse.move(900, 700); await t.sleep(150); };
  // The last menu's rows: each its words, the grey words on its right, whether it is off.
  const menuNow = () => t.page.evaluate(() => {
    const menu = [...document.querySelectorAll(".menu")].at(-1);
    return menu ? [...menu.querySelectorAll(".menu-item")].map((item) => ({ label: item.querySelector(".mi-label")?.textContent ?? "", kbd: item.querySelector(".mi-kbd")?.textContent ?? "", off: item.classList.contains("off") || item.getAttribute("aria-disabled") === "true" })) : [];
  });
  const menuOf = async (selector) => {
    await click(selector, { button: "right" });
    await t.page.waitForSelector(".menu .menu-item", { timeout: 5000 });
    return menuNow();
  };
  const choose = (label) => t.page.evaluate((label) => [...[...document.querySelectorAll(".menu")].at(-1).querySelectorAll(".menu-item")].find((item) => item.querySelector(".mi-label")?.textContent === label)?.click(), label);
  const selection = () => t.page.evaluate(async () => {
    const state = (await import("/src/workbench/app/state/selection.ts")).selectionStore.get();
    return { mode: state.mode, column: state.column, keys: state.keys, paths: state.keys.map((key) => state.facts[key]?.path) };
  });
  // Choosing: 选择多个 on the first row's menu, then a click on each of the others.
  const pick = async (folder, relatives) => {
    await menuOf(row(folder, relatives[0]));
    await choose("选择多个");
    await t.sleep(250);
    for (const relative of relatives.slice(1)) await click(row(folder, relative));
    await away();
  };
  const dialogNow = () => t.page.evaluate(() => {
    const node = document.querySelector(".dialog");
    return node ? { title: node.querySelector(".dialog-title")?.textContent ?? "", message: node.querySelector(".dialog-message")?.textContent ?? "", items: [...node.querySelectorAll(".dialog-list li")].map((item) => item.textContent), buttons: [...node.querySelectorAll(".dialog-btn")].map((button) => button.textContent) } : null;
  });
  const answer = (label) => t.page.evaluate((label) => [...document.querySelectorAll(".dialog .dialog-btn")].find((button) => button.textContent === label)?.click(), label);
  const toastNow = () => t.page.evaluate(() => {
    const toast = document.querySelector(".toast.show");
    if (!toast) return null;
    return { text: toast.querySelector(".toast-text")?.firstChild?.textContent ?? toast.querySelector("span")?.textContent ?? "", detail: toast.querySelector(".toast-detail")?.textContent ?? null, button: toast.querySelector("button")?.textContent ?? null, error: toast.classList.contains("error") };
  });
  const clickToast = (words) => t.page.evaluate((words) => [...document.querySelectorAll(".toast.show button")].find((node) => node.textContent === words)?.click(), words);
  const pickerRows = () => t.page.evaluate(() => [...document.querySelectorAll(".move-picker .menu-item")].map((node) => ({ label: node.querySelector(".mi-label")?.textContent ?? "", kind: node.dataset.kind, column: node.dataset.column, dir: node.dataset.dir, off: node.getAttribute("aria-disabled") === "true", tip: node.dataset.tip ?? null, active: node.classList.contains("active"), hint: node.querySelector(".mi-kbd")?.textContent ?? null })));
  const bar = () => t.page.evaluate(() => {
    const node = document.querySelector(".sb-picks");
    return node ? { running: node.classList.contains("running"), count: node.querySelector(".sb-picks-count")?.textContent ?? "", note: node.querySelector(".sb-picks-note")?.textContent ?? "", move: node.querySelector(".sb-picks-move") ? !node.querySelector(".sb-picks-move").disabled : null, trash: node.querySelector(".sb-picks-trash") ? !node.querySelector(".sb-picks-trash").disabled : null, stop: node.querySelector(".sb-picks-stop") ? !node.querySelector(".sb-picks-stop").disabled : null } : null;
  });
  // The page's batch-run held until release() (the page's fetch wrapped: the server untouched), so the bar's progress shows and the
  // scenario changes the disk meanwhile.
  const holdRuns = () => t.page.evaluate(() => {
    if (window.__batchHold) return;
    const real = window.fetch.bind(window);
    window.__batchHold = { on: true, held: 0, release: null };
    window.fetch = async (input, init) => {
      const url = String(typeof input === "string" ? input : input?.url ?? "");
      if (url.includes("batch-run") && window.__batchHold.on) {
        window.__batchHold.held += 1;
        await new Promise((resolve) => { window.__batchHold.release = resolve; });
      }
      return real(input, init);
    };
  });
  // The answers of a delete's plan held each until let go by its name ("plan", "links", "bin"), and how often each was asked.
  const holdAnswers = () => t.page.evaluate(() => {
    const real = window.__batchAnswers?.real ?? window.fetch.bind(window);
    const waiting = { plan: [], links: [], bin: [] };
    window.__batchAnswers = { real, asked: { plan: 0, links: 0, bin: 0, run: 0 }, let: (name) => { for (const go of waiting[name].splice(0)) go(); waiting[name].push = (go) => { go(); return 0; }; } };
    window.fetch = async (input, init) => {
      const url = String(typeof input === "string" ? input : input?.url ?? "");
      const name = url.includes("batch-plan") ? "plan" : url.includes("batch-impact") ? JSON.parse(init.body).of : url.includes("batch-run") ? "run" : null;
      if (name) window.__batchAnswers.asked[name] += 1;
      const answer = await real(input, init);
      if (name && waiting[name]) await new Promise((resolve) => { waiting[name].push(resolve); });
      return answer;
    };
  });
  const letAnswer = (name) => t.page.evaluate((name) => window.__batchAnswers.let(name), name);
  const answersAsked = () => t.page.evaluate(() => window.__batchAnswers.asked);
  const heldRuns = () => t.page.evaluate(() => window.__batchHold?.held ?? 0);
  const release = ({ keep = true } = {}) => t.page.evaluate((keep) => { window.__batchHold.on = keep; const go = window.__batchHold.release; window.__batchHold.release = null; go?.(); }, keep);
  // What the focused pane shows (state/navigation.ts: a document's slug, ~<folder id>/<file id>).
  const current = () => t.page.evaluate(async () => (await import("/src/workbench/app/state/navigation.ts")).navStore.get().current?.slug ?? "");
  const idOf = (selector) => t.page.evaluate((selector) => document.querySelector(selector)?.dataset.id ?? null, selector);
  return { has, section, row, click, away, menuOf, menuNow, choose, selection, pick, dialogNow, answer, toastNow, clickToast, pickerRows, bar, holdRuns, heldRuns, release, holdAnswers, letAnswer, answersAsked, current, idOf, waitFor };
}

export async function batchMoveTrash(t, { openHome, waitFor, workbenchPost }) {
  const page = "<!doctype html><html><body><a href=\"../a.md\">A</a></body></html>\n";
  const folder = await makeFolder(t, { openHome, workbenchPost }, "批量", {
    "a.md": "# A\n",
    "b.md": "# B\n\n见 [A](a.md)。\n",
    "c.md": "# C\n",
    "归档/x.md": "# X\n",
    "drafts/d.md": "# D\n",
    "web/page.html": page,
  });
  if (SHOTS) await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const h = helpers(t, { waitFor });
  const { row } = h;
  await t.page.waitForSelector(row(folder, "c.md"), { timeout: 25000 });
  const bin = path.join(folder.state, "trash");

  // c.md open first (its tab stays through the move, and goes quietly with the delete).
  const cId = await h.idOf(row(folder, "c.md"));
  await h.click(row(folder, "c.md"));
  t.check(await waitFor(t, async () => (await h.current()) === cId, 10000), "c.md opened", await h.current());
  await t.sleep(600);

  // Three chosen: two documents and a folder. The bar: 移动到… and 移到回收站 there, both on.
  await h.pick(folder, ["a.md", "c.md", "drafts"]);
  const chosen = await h.selection();
  t.check(chosen.mode && JSON.stringify(chosen.paths) === JSON.stringify(["a.md", "c.md", "drafts"]), "three chosen", JSON.stringify(chosen));
  const panel = await h.bar();
  t.check(panel?.count === "已选 3 项" && panel.move === true && panel.trash === true, "the bar: 已选 3 项, 移动到… and 移到回收站 on", JSON.stringify(panel));
  await shot(t, "1-bar");

  // A chosen row's menu: the batch's.
  const menu = await h.menuOf(row(folder, "a.md"));
  t.check(JSON.stringify(menu.map((item) => item.label)) === JSON.stringify(["移动到…", "移到回收站", "复制路径", "全选", "取消选择"]), "a chosen row's menu: the batch's", JSON.stringify(menu));
  t.check(menu[0].kbd === "3 项" && menu[1].kbd === "3 项" && menu[4].kbd === "Esc", "the count grey on the right", JSON.stringify(menu));
  await shot(t, "2-menu", { again: async () => { if (!(await h.has(".menu .menu-item"))) await h.menuOf(row(folder, "a.md")); } });
  if (!(await h.has(".menu .menu-item"))) await h.menuOf(row(folder, "a.md")); // (a picture's theme change closes a menu)
  await h.choose("移动到…");

  // The picker: where they are and the chosen folder grey, saying why; 归档 there to choose.
  t.check(await waitFor(t, async () => (await h.pickerRows()).some((each) => each.dir === "归档"), 5000), "移动到…: the card, its folders read");
  const rows = await h.pickerRows();
  const at = (dir) => rows.find((each) => each.column === folder.id && each.dir === dir);
  t.check(at("")?.kind === "column" && at("")?.off && at("")?.tip === "它们已经在这里了", "the column's root grey: they are there", JSON.stringify(at("")));
  t.check(at("drafts")?.off && at("drafts")?.tip === "不能移到它自己里面", "the chosen folder grey: not into itself", JSON.stringify(at("drafts")));
  t.check(at("归档") && !at("归档").off && at("web") && !at("web").off, "归档 and web to choose", JSON.stringify(rows));
  t.check(!rows.some((each) => each.dir === "drafts/d.md"), "no documents in it, folders alone");
  if (SHOTS) {
    const picker = async () => {
      if (await h.has(".move-picker")) return;
      await h.menuOf(row(folder, "a.md"));
      await h.choose("移动到…");
      await waitFor(t, async () => (await h.pickerRows()).some((each) => each.dir === "归档"), 5000);
      await t.page.mouse.move(900, 700);
    };
    await shot(t, "3-picker", { again: picker });
    if (!(await h.has(".move-picker"))) {
      await h.menuOf(row(folder, "a.md"));
      await h.choose("移动到…");
      await waitFor(t, async () => (await h.pickerRows()).some((each) => each.dir === "归档"), 5000);
    }
    await t.page.focus(".move-picker .pop-input");
  }
  await t.page.keyboard.type("归");
  t.check(await waitFor(t, async () => { const now = await h.pickerRows(); return now.length === 1 && now[0].dir === "归档" && now[0].active; }, 5000), "typing filters: 归档 alone, the active row", JSON.stringify(await h.pickerRows()));
  await t.press("Enter");

  // The links asked once; the plain web page counted apart.
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "the links asked");
  const asked = await h.dialogNow();
  t.check(asked?.title === "有 1 篇文档引用了它们，要一并更新链接吗？", "the question: one document (the page counted apart)", JSON.stringify(asked));
  t.check(asked?.message.includes("b.md") && asked.message.includes("另有 1 个网页引用了它们") && JSON.stringify(asked.buttons) === JSON.stringify(["只移动文件", "一并更新"]), "the page named apart, no 一并更新 for it", JSON.stringify(asked));
  await shot(t, "4-ask", { whole: true });
  await h.answer("一并更新");
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "归档", "a.md"))) && (await exists(path.join(folder.root, "归档", "c.md"))) && (await exists(path.join(folder.root, "归档", "drafts", "d.md"))), 10000), "the three moved into 归档");
  t.check(!(await exists(path.join(folder.root, "a.md"))) && !(await exists(path.join(folder.root, "drafts"))), "none left where they were");
  const linked = /\]\((归档|%E5%BD%92%E6%A1%A3)\/a\.md\)/;
  t.check(await waitFor(t, async () => linked.test(await fs.readFile(path.join(folder.root, "b.md"), "utf8")), 5000), "b.md's link written", await fs.readFile(path.join(folder.root, "b.md"), "utf8"));
  t.check((await fs.readFile(path.join(folder.root, "web", "page.html"), "utf8")) === page, "the web page never written");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 3 项移至 归档/", 5000), "the toast: 已把 3 项移至 归档/", JSON.stringify(await h.toastNow()));
  const moved = await h.toastNow();
  t.check(moved?.button === "撤销" && moved.detail === null && !moved.error, "with 撤销, nothing missed (the page was said)", JSON.stringify(moved));
  t.check(!(await h.selection()).mode && !(await h.has(".sb-picks")), "the choice left");
  t.check((await h.current()) === cId, "c.md's tab kept (its id did not change)", await h.current());
  t.check(await waitFor(t, () => h.has(row(folder, "归档/c.md")), 8000), "归档 opened, c.md's row in it");
  await shot(t, "5-moved");

  // 撤销: all back, the link too.
  await h.clickToast("撤销");
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "a.md"))) && (await exists(path.join(folder.root, "c.md"))) && (await exists(path.join(folder.root, "drafts", "d.md"))), 10000), "撤销: all back");
  t.check(await waitFor(t, async () => (await fs.readFile(path.join(folder.root, "b.md"), "utf8")).includes("(a.md)"), 5000), "the link back");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已撤销移动", 5000), "the toast: 已撤销移动", JSON.stringify(await h.toastNow()));
  await shot(t, "6-undo");
  await t.page.waitForSelector(row(folder, "c.md"), { timeout: 8000 });
  await t.sleep(400);

  // 移到回收站 with two: asked once (the links, the one open), then in the bin; the open one gone quietly.
  await h.click(row(folder, "c.md"));
  t.check(await waitFor(t, async () => (await h.current()) === cId, 10000), "c.md open again");
  await t.sleep(500);
  await h.pick(folder, ["a.md", "c.md"]);
  await h.menuOf(row(folder, "a.md"));
  await h.choose("移到回收站");
  t.check(await waitFor(t, async () => (await h.dialogNow())?.items.some((item) => item.startsWith("2 篇别的文档")), 8000), "移到回收站 with two: asked once");
  const confirm = await h.dialogNow();
  t.check(confirm?.title === "把 2 项移到回收站？" && confirm.message.startsWith("2 篇文档。单项超过"), "the card: how many, what kinds, the bin", JSON.stringify(confirm));
  t.check(confirm?.items.some((item) => item.startsWith("2 篇别的文档链接到它们：")) && confirm.items.includes("1 项开着，会先存好"), "the links, the one open", JSON.stringify(confirm));
  t.check(JSON.stringify(confirm?.buttons) === JSON.stringify(["取消", "移到回收站"]), "取消, 移到回收站", JSON.stringify(confirm));
  await shot(t, "7-confirm", { whole: true });
  await h.answer("移到回收站");
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "a.md"))) && !(await exists(path.join(folder.root, "c.md"))), 10000), "both out of the folder");
  t.check(await waitFor(t, async () => (await fs.readdir(bin).catch(() => [])).length === 2, 5000), "both in the bin (the studio's)");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至回收区", 5000), "the toast: 已把 2 项移至回收区", JSON.stringify(await h.toastNow()));
  const trashed = await h.toastNow();
  t.check(trashed?.button === "撤销" && (trashed.detail ?? "").includes("这些链接会失效"), "with 撤销 and the links that break", JSON.stringify(trashed));
  t.check(await waitFor(t, async () => (await h.current()) !== cId, 5000), "the open one gone");
  await shot(t, "8-trashed");
  await t.sleep(600);
  t.check((await h.toastNow())?.text === "已把 2 项移至回收区", "no 没有找到这个页面 over it", JSON.stringify(await h.toastNow()));
  await h.clickToast("撤销");
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "a.md"))) && (await exists(path.join(folder.root, "c.md"))), 10000), "撤销: both back");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已撤销", 5000), "the toast: 已撤销", JSON.stringify(await h.toastNow()));

  // Delete on one chosen row: asked first even for one (a key is easier to press by mistake than a menu), then as a single delete.
  await t.page.waitForSelector(row(folder, "c.md"), { timeout: 8000 });
  await h.pick(folder, ["c.md"]);
  await t.page.focus(row(folder, "c.md"));
  await t.press("Delete");
  t.check(await waitFor(t, async () => (await h.dialogNow())?.title === "把 1 项移到回收站？", 5000), "Delete: asked even for one", JSON.stringify(await h.dialogNow()));
  await h.answer("移到回收站");
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "c.md"))), 10000), "Delete: c.md out of the folder");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "「c.md」已移至回收区", 5000), "its toast", JSON.stringify(await h.toastNow()));
}

export async function batchAskAtOnce(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "马上问", {
    "a.md": "# A\n",
    "b.md": "# B\n\n见 [A](a.md)。\n",
    "c.md": "# C\n",
    "d.md": "# D\n",
    "资料/e.md": "# E\n",
  });
  if (SHOTS) await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const h = helpers(t, { waitFor });
  const { row } = h;
  await t.page.waitForSelector(row(folder, "d.md"), { timeout: 25000 });
  // a.md in Favorites, so that the plan has a line of its own to add to the card.
  const aId = await h.idOf(row(folder, "a.md"));
  const favorite = (change) => t.page.evaluate(async (change) => { await (await import("/src/workbench/app/workspace/api.ts")).setFavorites(change); }, change);
  await favorite({ add: [aId] });
  const card = () => t.page.evaluate(() => {
    const node = document.querySelector(".dialog");
    const button = [...node.querySelectorAll(".dialog-btn")].at(-1);
    const rect = button.getBoundingClientRect();
    return { top: Math.round(rect.top * 2) / 2, left: Math.round(rect.left * 2) / 2, off: button.disabled, focus: node.contains(document.activeElement) ? document.activeElement.textContent : null, waiting: node.querySelector(".dialog-line.waiting") !== null };
  });
  const LOOKING = "正在查找链接到它们的文档…";

  // Nothing answered yet: the card there, from what the sidebar knows.
  await h.holdAnswers();
  await h.pick(folder, ["a.md", "资料"]);
  await t.page.click(".sb-picks-trash");
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "asked while the server has answered nothing");
  const first = await h.dialogNow();
  t.check(first?.title === "把 2 项移到回收站？" && first.message.startsWith("1 篇文档、1 个文件夹") && JSON.stringify(first.items) === JSON.stringify([LOOKING]), "how many, what kinds, the links still looked for", JSON.stringify(first));
  const still = await card();
  t.check(!still.off && still.waiting, "移到回收站 usable", JSON.stringify(still));
  await shot(t, "14-at-once", { whole: true });
  // The plan: a line more (Favorites); then the links in the line that waited. The buttons and the focus stay.
  await h.letAnswer("plan");
  t.check(await waitFor(t, async () => (await h.dialogNow())?.items.length === 2, 5000), "the plan: its line there", JSON.stringify(await h.dialogNow()));
  t.check((await h.dialogNow()).items[0] === LOOKING, "the links still looked for");
  await h.letAnswer("links");
  t.check(await waitFor(t, async () => (await h.dialogNow())?.items[0] === "1 篇别的文档链接到它们：b.md", 5000), "the links, in the line that waited", JSON.stringify(await h.dialogNow()));
  await h.letAnswer("bin");
  await t.sleep(150);
  const filled = await card();
  t.check(Math.abs(filled.top - still.top) <= 1 && filled.left === still.left && filled.focus === still.focus && !filled.waiting, "the buttons and the focus where they were", JSON.stringify({ still, filled }));
  t.check((await h.dialogNow()).message.startsWith("1 篇文档、1 个文件夹（含 1 个文件）"), "what the folder holds, from the plan", JSON.stringify(await h.dialogNow()));
  await shot(t, "15-filled", { whole: true });
  await h.answer("取消");
  t.check(await waitFor(t, async () => !(await h.dialogNow()), 5000) && (await h.selection()).keys.length === 2, "取消: the choice kept");

  // Cancelled before anything is answered: a late answer opens nothing, deletes nothing.
  await h.holdAnswers();
  await t.page.click(".sb-picks-trash");
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "asked again");
  await h.answer("取消");
  for (const name of ["plan", "links", "bin"]) await h.letAnswer(name);
  await t.sleep(500);
  t.check(!(await h.dialogNow()) && (await h.answersAsked()).run === 0 && (await exists(path.join(folder.root, "a.md"))), "late answers: nothing opened, nothing deleted");

  // Pressed before anything is answered: the rows gone at once, the delete sent once the plan is there, the toast not waiting for the links.
  await h.holdAnswers();
  await t.page.click(".sb-picks-trash");
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "asked a third time");
  await h.answer("移到回收站");
  t.check(await waitFor(t, async () => !(await h.has(row(folder, "a.md"))) && !(await h.has(row(folder, "资料"))) && !(await h.has(".sb-picks")), 3000), "decided early: the rows and the choice gone at once");
  t.check((await h.answersAsked()).run === 0 && (await exists(path.join(folder.root, "a.md"))), "nothing sent before the plan is there");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "正在移到回收站…", 5000), "a plan that takes long: 正在移到回收站…", JSON.stringify(await h.toastNow()));
  await h.letAnswer("plan");
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "a.md"))) && !(await exists(path.join(folder.root, "资料"))), 10000), "both out of the folder");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至回收区", 5000), "its toast before the links are known", JSON.stringify(await h.toastNow()));
  t.check((await h.toastNow())?.button === "撤销" && (await h.toastNow()).detail === "1 项在收藏里", "with 撤销 and what the plan said", JSON.stringify(await h.toastNow()));
  await h.letAnswer("links");
  t.check(await waitFor(t, async () => ((await h.toastNow())?.detail ?? "").includes("有 1 篇文档链接到它们（b.md），这些链接会失效"), 5000), "the links that break, once known", JSON.stringify(await h.toastNow()));
  await h.clickToast("撤销");
  t.check(await waitFor(t, async () => (await exists(path.join(folder.root, "a.md"))) && (await exists(path.join(folder.root, "资料", "e.md"))), 10000), "撤销: both back");

  // Nothing links to them: said in the same line, the card no smaller.
  await h.holdAnswers();
  await t.page.waitForSelector(row(folder, "d.md"), { timeout: 8000 });
  await h.pick(folder, ["c.md", "d.md"]);
  await t.page.click(".sb-picks-trash");
  t.check(await waitFor(t, async () => (await h.dialogNow())?.items[0] === LOOKING, 8000), "two that nothing links to: looked for");
  const before = await card();
  for (const name of ["plan", "links", "bin"]) await h.letAnswer(name);
  t.check(await waitFor(t, async () => (await h.dialogNow())?.items[0] === "没有找到链接到它们的文档", 5000), "said in the same line", JSON.stringify(await h.dialogNow()));
  const after = await card();
  t.check(after.top === before.top && after.left === before.left, "the card as it was", JSON.stringify({ before, after }));
  await h.answer("取消");
  await favorite({ remove: [aId] });
}

export async function batchPartial(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "部分", {
    "p1.md": "# P1\n", "p2.md": "# P2\n", "p3.md": "# P3\n", "p4.md": "# P4\n",
    "归档/keep.md": "# Keep\n",
  });
  if (SHOTS) await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const h = helpers(t, { waitFor });
  const { row } = h;
  await t.page.waitForSelector(row(folder, "p4.md"), { timeout: 25000 });
  await h.holdRuns();

  // Four chosen, the bar's 移动到…, 归档 clicked: the run held, the bar's progress after 600 ms.
  await h.pick(folder, ["p1.md", "p2.md", "p3.md", "p4.md"]);
  await t.page.click(".sb-picks-move");
  t.check(await waitFor(t, async () => (await h.pickerRows()).some((each) => each.dir === "归档"), 5000), "the bar's 移动到…: the card");
  await t.page.evaluate(() => document.querySelector('.move-picker .menu-item[data-dir="归档"]').click());
  t.check(await waitFor(t, async () => (await h.heldRuns()) === 1, 5000), "the run sent (held)");
  t.check(await waitFor(t, async () => (await h.bar())?.running === true, 3000), "the progress after 600 ms");
  t.check(await waitFor(t, async () => (await h.bar())?.count === "正在移动 0/4…", 3000), "正在移动 0/4…", JSON.stringify(await h.bar()));
  t.check((await h.bar())?.stop === true, "停止 there");
  await shot(t, "9-progress");
  // Meanwhile a name taken in 归档.
  await write(path.join(folder.root, "归档", "p3.md"), "# 另一个 P3\n");
  await t.page.click(".sb-picks-stop");
  t.check(await waitFor(t, async () => (await h.bar())?.count === "正在停下…", 3000), "停止: 正在停下…", JSON.stringify(await h.bar()));
  t.check((await h.bar())?.stop === false, "停止 off while it stops");
  await h.release({ keep: false });

  // One not moved: a card naming it and why; 重试失败的 once its name is free.
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 10000), "the result: a card");
  const partial = await h.dialogNow();
  t.check(partial?.title === "移好了 3 项，有 1 项没有移动" && partial.items.length >= 1 && partial.items[0].startsWith("p3.md："), "移好了 3 项，有 1 项没有移动, p3.md named with why", JSON.stringify(partial));
  t.check(JSON.stringify(partial?.buttons) === JSON.stringify(["撤销已完成的", "重试失败的", "知道了"]), "撤销已完成的, 重试失败的, 知道了", JSON.stringify(partial));
  t.check(!(await h.has(".sb-picks")), "the bar gone with the choice");
  t.check((await exists(path.join(folder.root, "归档", "p1.md"))) && (await exists(path.join(folder.root, "p3.md"))) && (await fs.readFile(path.join(folder.root, "归档", "p3.md"), "utf8")).includes("另一个"), "three moved, p3.md where it was, the other p3.md untouched");
  await shot(t, "10-partial", { whole: true });
  await fs.rm(path.join(folder.root, "归档", "p3.md"));
  await t.sleep(300);
  await h.answer("重试失败的");
  t.check(await waitFor(t, async () => exists(path.join(folder.root, "归档", "p3.md")), 10000), "重试失败的: p3.md moved");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已移至 归档/", 5000), "its toast", JSON.stringify(await h.toastNow()));

  // A delete held the same, one of its files gone meanwhile: one done, one not; 撤销已完成的 puts the one back.
  await t.page.waitForSelector(row(folder, "归档/p1.md"), { timeout: 8000 });
  await t.page.evaluate(() => { window.__batchHold.on = true; });
  await h.pick(folder, ["归档/p1.md", "归档/p2.md"]);
  await t.page.click(".sb-picks-trash");
  t.check(await waitFor(t, async () => (await h.dialogNow())?.title === "把 2 项移到回收站？", 8000), "two: asked once", JSON.stringify(await h.dialogNow()));
  await h.answer("移到回收站");
  t.check(await waitFor(t, async () => (await h.heldRuns()) === 2, 5000), "the delete sent (held)");
  t.check(await waitFor(t, async () => (await h.bar())?.count === "正在移到回收站 0/2…", 3000), "正在移到回收站 0/2…", JSON.stringify(await h.bar()));
  await fs.rm(path.join(folder.root, "归档", "p2.md"));
  await h.release({ keep: false });
  t.check(await waitFor(t, async () => (await h.dialogNow())?.title === "已把 1 项移到回收站，有 1 项没有删除", 10000), "已把 1 项移到回收站，有 1 项没有删除", JSON.stringify(await h.dialogNow()));
  const left = await h.dialogNow();
  t.check(left?.items[0]?.startsWith("p2.md：") && left.buttons.includes("撤销已完成的"), "p2.md named; 撤销已完成的", JSON.stringify(left));
  t.check(!(await exists(path.join(folder.root, "归档", "p1.md"))), "p1.md in the bin");
  await h.answer("撤销已完成的");
  t.check(await waitFor(t, async () => exists(path.join(folder.root, "归档", "p1.md")), 10000), "撤销已完成的: p1.md back");
}

export async function batchLooseFiles(t, { openHome, waitFor, workbenchPost }) {
  const folder = await makeFolder(t, { openHome, workbenchPost }, "散文件", {
    "notes.md": "# Notes\n",
    "sub/keep.md": "# Keep\n",
    ".git/config": "[core]\n",
  });
  await write(path.join(folder.root, "pic.png"), PNG);
  await write(path.join(folder.root, "data.bin"), Buffer.from([1, 2, 3]));
  if (SHOTS) await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const h = helpers(t, { waitFor });
  const { row } = h;
  const bin = path.join(folder.state, "trash");
  await t.page.waitForSelector(row(folder, "notes.md"), { timeout: 25000 });
  const allFiles = (on) => t.page.evaluate(async (id, on) => (await import("/src/workbench/app/state/tree.ts")).setAllFiles(id, on), folder.id, on);
  await allFiles(true);
  t.check(await waitFor(t, () => h.has(row(folder, "pic.png")), 8000), "全部文件: pic.png's row");

  // A file no document is: 移动到… and 移到回收站 in its menu.
  const menu = await h.menuOf(row(folder, "pic.png"));
  const labels = menu.map((item) => item.label);
  t.check(labels.includes("复制路径") && labels.includes("移动到…") && labels.includes("移到回收站") && labels.indexOf("移到回收站") === labels.length - 1, "its menu: 移动到… and 移到回收站 last", JSON.stringify(labels));
  await shot(t, "11-loose-menu", { again: async () => { if (!(await h.has(".menu .menu-item"))) await h.menuOf(row(folder, "pic.png")); } });
  if (!(await h.has(".menu .menu-item"))) await h.menuOf(row(folder, "pic.png"));
  await h.choose("移动到…");
  t.check(await waitFor(t, async () => (await h.pickerRows()).some((each) => each.dir === "sub"), 5000), "the card");
  const rows = await h.pickerRows();
  const other = rows.find((each) => each.column !== folder.id);
  t.check(other && other.off && other.tip === "没登记的文件只能在同一栏里移动", "another column grey: only in the same column", JSON.stringify(rows));
  t.check(rows.some((each) => each.column === folder.id && each.dir === "" && each.off && each.tip === "已经在这里了"), "the root grey: it is there", JSON.stringify(rows));
  t.check(!rows.some((each) => each.dir === ".git"), "no .git to move into");
  await t.page.evaluate(() => document.querySelector('.move-picker .menu-item[data-dir="sub"]').click());
  t.check(await waitFor(t, async () => exists(path.join(folder.root, "sub", "pic.png")), 10000), "pic.png moved into sub");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已移至 sub/", 5000), "its toast", JSON.stringify(await h.toastNow()));
  await h.clickToast("撤销");
  t.check(await waitFor(t, async () => exists(path.join(folder.root, "pic.png")), 10000), "撤销: back");
  await t.page.waitForSelector(row(folder, "pic.png"), { timeout: 8000 });
  await t.sleep(300);

  // 移到回收站: no question, in the bin, 撤销.
  await h.menuOf(row(folder, "pic.png"));
  await h.choose("移到回收站");
  t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "pic.png"))), 10000), "移到回收站: out of the folder");
  t.check(!(await h.dialogNow()), "no question");
  t.check(await waitFor(t, async () => (await fs.readdir(bin, { recursive: true }).catch(() => [])).some(name => path.basename(name) === "pic.png"), 5000), "in the bin");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "「pic.png」已移至回收区", 5000), "its toast", JSON.stringify(await h.toastNow()));
  await h.clickToast("撤销");
  t.check(await waitFor(t, async () => exists(path.join(folder.root, "pic.png")), 10000), "撤销: back");
  await t.page.waitForSelector(row(folder, "pic.png"), { timeout: 8000 });

  // Every row chosen, .git among them: the card says it cannot be deleted.
  await t.page.focus(row(folder, "pic.png"));
  await t.page.keyboard.down("Control");
  await t.page.keyboard.press("a");
  await t.page.keyboard.up("Control");
  t.check((await h.selection()).keys.includes("dir:.git"), "Ctrl+A: .git among them");
  await h.menuOf(row(folder, "pic.png"));
  await h.choose("移到回收站");
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "asked");
  const confirm = await h.dialogNow();
  t.check(confirm?.items.some((item) => item.startsWith("其中 1 项不能删除：.git（版本库）")), "the card: .git cannot be deleted", JSON.stringify(confirm));
  await h.answer("取消");
  t.check((await exists(path.join(folder.root, "pic.png"))) && (await exists(path.join(folder.root, "notes.md"))), "取消: nothing moved");
  await t.press("Escape");

  // No system bin: asked once whether into Gallery's own. (The server started again without one is started again as it was at the end:
  // the scenarios after this one in the run have the studio's bin, as folderTrashRestore leaves it.)
  try {
    for (const name of ["pic.png", "data.bin"]) await fs.truncate(path.join(folder.root, name), 101 * 1024 * 1024);
    await t.restart({ env: { GALLERY_SYSTEM_TRASH: "off" } });
    await openHome(t);
    await t.page.waitForSelector(row(folder, "notes.md"), { timeout: 25000 });
    await allFiles(true);
    t.check(await waitFor(t, () => h.has(row(folder, "data.bin")), 8000), "全部文件 again");
    await h.pick(folder, ["data.bin", "pic.png"]);
    await t.page.click(".sb-picks-trash");
    t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "two: asked once");
    const noBin = await h.dialogNow();
    t.check(noBin?.message.includes("这里用不了系统回收站"), "the card says there is no system bin", JSON.stringify(noBin));
    await h.answer("移到回收站");
    t.check(await waitFor(t, async () => (await h.dialogNow())?.buttons.includes("放进 Gallery 回收区"), 8000), "the bin's question", JSON.stringify(await h.dialogNow()));
    const ask = await h.dialogNow();
    t.check(ask?.title === "系统回收站收不下这 2 项" && JSON.stringify(ask.buttons) === JSON.stringify(["不移了", "放进 Gallery 回收区"]), "系统回收站收不下这 2 项: 不移了, 放进 Gallery 回收区", JSON.stringify(ask));
    await shot(t, "12-bin-ask", { whole: true });
    await h.answer("放进 Gallery 回收区");
    t.check(await waitFor(t, async () => !(await exists(path.join(folder.root, "pic.png"))) && !(await exists(path.join(folder.root, "data.bin"))), 10000), "both out of the folder");
    t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至回收区", 5000), "the toast: 已把 2 项移至回收区", JSON.stringify(await h.toastNow()));
  } finally {
    await t.restart();
  }
}

export async function batchAcross(t, { openHome, waitFor, workbenchPost }) {
  const from = await makeFolder(t, { openHome, workbenchPost }, "来源", {
    "周报/w48.md": "# W48\n\n见 [计划](plan.md)。\n",
    "周报/plan.md": "# 计划\n",
    "other.md": "# 其他\n\n看 [W48](周报/w48.md)。\n",
  });
  const to = await makeFolder(t, { openHome, workbenchPost }, "去处", { "已有.md": "# 已有\n" });
  if (SHOTS) await t.page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 2 });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const h = helpers(t, { waitFor });
  const { row } = h;
  await t.page.waitForSelector(row(from, "周报"), { timeout: 25000 });
  await t.page.waitForSelector(row(to, "已有.md"), { timeout: 25000 });
  await h.click(row(from, "周报"));
  await t.page.waitForSelector(row(from, "周报/w48.md"), { timeout: 8000 });
  const id = await h.idOf(row(from, "周报/w48.md"));
  const doc = id.slice(id.indexOf("/") + 1);
  await h.click(row(from, "周报/w48.md"));
  t.check(await waitFor(t, async () => (await h.current()) === id, 10000), "w48 opened", await h.current());
  await t.sleep(600);

  await h.pick(from, ["周报/w48.md", "周报/plan.md"]);
  await h.menuOf(row(from, "周报/w48.md"));
  await h.choose("移动到…");
  t.check(await waitFor(t, async () => (await h.pickerRows()).some((each) => each.column === to.id), 5000), "the card: the other folder under 其他文件夹");
  t.check(await t.page.evaluate(() => [...document.querySelectorAll(".move-picker .menu-head")].some((node) => node.textContent === "其他文件夹")), "其他文件夹");
  await t.page.evaluate((id) => document.querySelector(`.move-picker .menu-item[data-column="${id}"][data-kind="column"]`).click(), to.id);
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "the links that will break asked");
  const asked = await h.dialogNow();
  t.check(asked?.title === "有 1 篇文档引用了它们，要一并更新链接吗？" && JSON.stringify(asked.buttons) === JSON.stringify(["只移动文件", "一并更新"]), "有 1 篇文档引用了它们，要一并更新链接吗？: 只移动文件, 一并更新", JSON.stringify(asked));
  t.check(asked?.message?.startsWith("other.md\n例如 other.md 里的 周报/w48.md 会改成 ") && asked.message.endsWith("/去处/w48.md"), "other.md named, one example of what is written", JSON.stringify(asked?.message));
  await shot(t, "13-across-ask", { whole: true });
  await h.answer("只移动文件");
  t.check(await waitFor(t, async () => (await exists(path.join(to.root, "w48.md"))) && (await exists(path.join(to.root, "plan.md"))), 10000), "both in the other folder");
  t.check((await fs.readFile(path.join(from.root, "other.md"), "utf8")) === "# 其他\n\n看 [W48](周报/w48.md)。\n" && (await fs.readFile(path.join(to.root, "w48.md"), "utf8")) === "# W48\n\n见 [计划](plan.md)。\n", "只移动文件: the document that links to them left as it was; the link between the two moved together still right");
  t.check(!(await exists(path.join(from.root, "周报", "w48.md"))), "none left where they were");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至 去处/", 5000), "the toast", JSON.stringify(await h.toastNow()));
  t.check(((await h.toastNow())?.detail ?? "").includes("移到另一个文件夹的不能撤销") && !(await h.toastNow())?.button, "it says a move across cannot be undone, no 撤销", JSON.stringify(await h.toastNow()));
  t.check(await waitFor(t, async () => (await h.current()) === `~${to.id}/${doc}`, 8000), "the open tab followed it", await h.current());
  await shot(t, "14-across");
}

// How many times the pages of document `id` were asked to leave, the pages gone too (paneFrame's counters).
const asksOf = (t, id) => t.page.evaluate((id) => window.__asks?.[id] ?? 0, id);
const said = (value) => JSON.stringify(value);

// 一并更新 through 移动到… (the plan 2026-12-21 cross-folder move, 0.5.2): the same two documents, the one document linking to them written as a relative path across the folders.
export async function acrossBatchUpdate(t, { openHome, waitFor, workbenchPost }) {
  const from = await makeFolder(t, { openHome, workbenchPost }, "出发", {
    "周报/w48.md": "# W48\n\n见 [计划](plan.md)。\n",
    "周报/plan.md": "# 计划\n",
    "other.md": "# 其他\n\n看 [W48](周报/w48.md)，也看 [计划](周报/plan.md)。\n",
  });
  const to = await makeFolder(t, { openHome, workbenchPost }, "到达", { "已有.md": "# 已有\n" });
  await t.page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }]);
  await openHome(t);
  const h = helpers(t, { waitFor });
  const { row } = h;
  await t.page.waitForSelector(row(from, "周报"), { timeout: 25000 });
  await t.page.waitForSelector(row(to, "已有.md"), { timeout: 25000 });
  await h.click(row(from, "周报"));
  await t.page.waitForSelector(row(from, "周报/w48.md"), { timeout: 8000 });
  await h.pick(from, ["周报/w48.md", "周报/plan.md"]);
  await h.menuOf(row(from, "周报/w48.md"));
  await h.choose("移动到…");
  t.check(await waitFor(t, async () => (await h.pickerRows()).some((each) => each.column === to.id), 5000), "the card: the other folder under 其他文件夹");
  await t.page.evaluate((id) => document.querySelector(`.move-picker .menu-item[data-column="${id}"][data-kind="column"]`).click(), to.id);
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "asked about the document that links to them");
  const asked = await h.dialogNow();
  t.check(asked?.title === "有 1 篇文档引用了它们，要一并更新链接吗？" && JSON.stringify(asked.buttons) === JSON.stringify(["只移动文件", "一并更新"]), "有 1 篇文档引用了它们，要一并更新链接吗？: 只移动文件, 一并更新 (1 篇: other.md counted once for its two links)", JSON.stringify(asked));
  await shot(t, "13b-across-update-ask", { whole: true });
  await h.answer("一并更新");
  t.check(await waitFor(t, async () => (await exists(path.join(to.root, "w48.md"))) && (await exists(path.join(to.root, "plan.md"))), 10000), "both in the other folder");
  const up = (target) => path.relative(from.root, path.join(to.root, target)).split(path.sep).join("/");
  const other = `# 其他\n\n看 [W48](${up("w48.md")})，也看 [计划](${up("plan.md")})。\n`;
  let text = null;
  await waitFor(t, async () => (text = await fs.readFile(path.join(from.root, "other.md"), "utf8")) === other, 10000);
  t.check(text === other, "一并更新: other.md's two links written as relative paths across the folders", text);
  t.check((await fs.readFile(path.join(to.root, "w48.md"), "utf8")) === "# W48\n\n见 [计划](plan.md)。\n", "the link between the two moved together as it was");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至 到达/", 8000), "the toast", JSON.stringify(await h.toastNow()));
  t.check(((await h.toastNow())?.detail ?? "").endsWith("移到另一个文件夹的不能撤销：要改回来，把它拖回原处，再选「一并更新」") && !(await h.toastNow())?.button, "it says how to change it back, no 撤销", JSON.stringify(await h.toastNow()));
  await shot(t, "14b-across-update");
}

export async function batchMoveSplit(t, { openHome, waitFor, workbenchPost }) {
  const there = { root: path.join(t.root, "分屏去处"), id: null, state: null };
  await write(path.join(there.root, "已有.md"), "# 已有\n");
  await openHome(t);
  t.check((await addByCommand(t, workbenchPost, there)).status === 200, "the other folder registered");
  await write(path.join(t.root, "分屏批量", "归档", "旧文.md"), "# 旧文\n"); // a folder to move into
  const f = await opened(t, { openHome, waitFor, workbenchPost }, "分屏批量", {
    "甲.md": doc("甲", "甲的第一段。"), "乙.md": doc("乙", "乙的第一段。"), "丙.md": doc("丙", "丙的第一段。"), "丁.md": doc("丁", "丁的第一段。"),
  });
  if (!f) return;
  const h = helpers(t, { waitFor });
  const { row } = h;
  const folder = f.made.folder;
  await t.page.waitForSelector(row(folder, "丁.md"), { timeout: 15000 });
  const [jia, yi, bing] = [f.ids["甲.md"], f.ids["乙.md"], f.ids["丙.md"]];
  t.check(await openToSide(t, f.entries["乙.md"]), "乙 to the side");
  const b = await paneFrame(t, waitFor, "b", yi);
  if (!b) return void t.check(false, "乙 shown in b", said(await splitState(t)));
  let now = await splitState(t);
  t.check(now.other?.slug === f.entries["甲.md"] && now.current === f.entries["乙.md"], "甲 in the left pane, 乙 in the right one (the focus)", said(now));
  await t.sleep(600);

  // 甲 and 乙 chosen in the sidebar, then words just typed in each pane (the focus ends in the left one), then moved into the other folder's column.
  await h.pick(folder, ["甲.md", "乙.md"]);
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in the right page");
  await t.page.keyboard.type("，批前乙");
  t.check(await pressAtEnd(t, "a", "甲的第一段"), "a press in the left page");
  await t.page.keyboard.type("，批前甲");
  const chosen = await h.selection();
  t.check(chosen.mode && said(chosen.paths) === said(["甲.md", "乙.md"]), "the choice still there after the presses into the pages", said(chosen));
  const asked = { 甲: await asksOf(t, jia), 乙: await asksOf(t, yi) };
  await splitShots(t, "batch-split-1-chosen");
  // (the bar's button and the card's row pressed at once, so that what was just typed has hardly been saved on its own)
  await t.page.evaluate(() => document.querySelector(".sb-picks-move").click());
  t.check(await waitFor(t, async () => (await h.pickerRows()).some((each) => each.column === there.id), 5000), "移动到…: the other folder under 其他文件夹");
  await t.page.evaluate((id) => document.querySelector(`.move-picker .menu-item[data-column="${id}"][data-kind="column"]`).click(), there.id);
  const target = (name) => path.join(there.root, name);
  t.check(await waitFor(t, async () => (await exists(target("甲.md"))) && (await exists(target("乙.md"))), 15000), "both in the other folder");
  // The old places looked at once the batch's run is done, its toast the sign (workspace/batch.ts acrossRun shows it once the server
  // answered the run): across folders each file is linked at its new name, then its old name taken away (src/shared/files.mjs
  // moveNoReplace, tried again for up to 1.8 s while Windows holds the file), one item after the other, so there is a moment with
  // both new names there and 乙's old one too (main-fixes, 2026-12-16: the check made then failed now and then, "none left where
  // they were"). An old name still there after the run is the product's, and fails it.
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至 分屏去处/", 15000), "the toast: 已把 2 项移至 分屏去处/", said(await h.toastNow()));
  t.check(((await h.toastNow())?.detail ?? "").includes("移到另一个文件夹的不能撤销"), "it says a move across cannot be undone", said(await h.toastNow()));
  t.check(!(await exists(path.join(f.made.root, "甲.md"))) && !(await exists(path.join(f.made.root, "乙.md"))), "none left where they were (the run done)", said({ 甲: await exists(path.join(f.made.root, "甲.md")), 乙: await exists(path.join(f.made.root, "乙.md")), toast: await h.toastNow() }));
  t.check((await exists(path.join(f.made.root, "丙.md"))) && (await exists(path.join(f.made.root, "丁.md"))), "丙 and 丁 (not chosen) where they were");
  const wrote = { 甲: await fs.readFile(target("甲.md"), "utf8").catch(() => ""), 乙: await fs.readFile(target("乙.md"), "utf8").catch(() => "") };
  t.check(wrote.甲.includes("甲的第一段。，批前甲") && wrote.乙.includes("乙的第一段。，批前乙"), "the words just typed in each, in the files where they are now", said(wrote));
  t.check((await asksOf(t, jia)) > asked.甲 && (await asksOf(t, yi)) > asked.乙, "both pages asked to leave", said([asked, await asksOf(t, jia), await asksOf(t, yi)]));
  const entry = (id) => `~${there.id}/${id}`;
  t.check(await waitFor(t, async () => { const each = await splitState(t); return each.current === entry(jia) && each.other?.slug === entry(yi) && each.tabs.includes(entry(jia)) && each.tabs.includes(entry(yi)) && each.tabs.length === 2; }, 15000), "the tabs and both panes on the new entries", said(await splitState(t)));
  const shownAgain = async (pane, id, name) => {
    let page = null;
    t.check(await waitFor(t, async () => {
      page = await paneFrame(t, waitFor, pane, id, 2000);
      return Boolean(page) && page.url().includes(there.id);
    }, 20000), `${name} shown in pane ${pane} from the other folder`, said(await splitState(t)));
    return page;
  };
  const [again, beside] = [await shownAgain("a", jia, "甲"), await shownAgain("b", yi, "乙")];
  now = await splitState(t);
  t.check(now.focus === "a" && now.current === entry(jia), "the focus where it was", said(now));
  await splitShots(t, "batch-split-2-across");
  if (!again || !beside) return;

  // 丙 (not among the batch) in the left pane, 乙 in the right one: the batch of 甲 and 乙 in the bin.
  await t.sleep(600);
  const rowOf = (name) => row(there, name);
  await t.page.waitForSelector(rowOf("乙.md"), { timeout: 15000 });
  await t.page.evaluate((selector) => document.querySelector(selector).click(), row(folder, "丙.md"));
  const left = await paneFrame(t, waitFor, "a", bing, 20000);
  if (!left) return void t.check(false, "丙 shown in the left pane", said(await splitState(t)));
  await t.sleep(900);
  now = await splitState(t);
  t.check(now.focus === "a" && now.current === f.entries["丙.md"] && now.other?.slug === entry(yi), "丙 in the left pane, 乙 in the right one", said(now));
  const leftOrigin = await origin(left);
  t.check(await pressAtEnd(t, "b", "乙的第一段"), "a press in 乙's page");
  await t.page.keyboard.type("，删之前");
  t.check(await pressAtEnd(t, "a", "丙的第一段"), "then one in 丙's page, the caret there");
  await h.pick(there, ["乙.md", "甲.md"]);
  await h.menuOf(rowOf("乙.md"));
  await h.choose("移到回收站");
  t.check(await waitFor(t, async () => Boolean(await h.dialogNow()), 8000), "移到回收站 with two: asked once");
  const confirm = await h.dialogNow();
  t.check(confirm?.title === "把 2 项移到回收站？" && confirm.items.includes("1 项开着，会先存好"), "the card counts the one open (乙, in the right pane)", said(confirm));
  await splitShots(t, "batch-split-3-confirm");
  const before = { 乙: await asksOf(t, yi), 丙: await asksOf(t, bing) };
  await h.answer("移到回收站");
  t.check(await waitFor(t, async () => !(await exists(target("乙.md"))) && !(await exists(target("甲.md"))), 15000), "both out of the folder", said([await h.dialogNow(), await h.toastNow(), await h.bar()]));
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至回收区", 5000), "the toast: 已把 2 项移至回收区", said(await h.toastNow()));
  t.check(await waitFor(t, () => t.page.evaluate(() => document.querySelector('.report-pane[data-pane="b"] .tab-missing h1')?.textContent.includes("乙") ?? false), 10000), "the right pane: 找不到「乙」", said(await splitState(t)));
  now = await splitState(t);
  t.check(now.focus === "a" && now.current === f.entries["丙.md"] && now.other?.slug === entry(yi), "the focus still in 丙, 乙's pane kept", said(now));
  await splitShots(t, "batch-split-4-trashed");
  await h.clickToast("撤销");
  t.check(await waitFor(t, async () => (await exists(target("乙.md"))) && (await exists(target("甲.md"))), 15000), "撤销: both back");
  t.check((await fs.readFile(target("乙.md"), "utf8")).includes("乙的第一段。，批前乙，删之前"), "乙 back with its words (the page asked to leave before it went)");
  t.check((await asksOf(t, yi)) > before.乙, "乙's page was asked to leave", said([before, await asksOf(t, yi)]));
  t.check((await asksOf(t, bing)) === before.丙 && (await askedOf(left)) === 0 && (await origin(left)) === leftOrigin, "丙's page (not among the batch) never asked, nor loaded again", said([before, await asksOf(t, bing), await askedOf(left)]));
  const back = await paneFrame(t, waitFor, "b", yi, 20000);
  t.check(Boolean(back), "乙 in its pane again", said(await splitState(t)));
  now = await splitState(t);
  t.check(now.focus === "a" && now.current === f.entries["丙.md"] && (await origin(left)) === leftOrigin, "the focus still in 丙, its page not loaded again", said(now));
  // 丙 still takes what is typed (a press into it first: the card and the menu had the keyboard).
  t.check(await pressAtEnd(t, "a", "丙的第一段"), "a press in 丙's page again");
  await t.page.keyboard.type("，删后接着写");
  t.check(await waitFor(t, async () => (await f.read("丙.md")).includes("丙的第一段。，删后接着写"), 6000), "the letters typed since go into 丙", await f.read("丙.md"));

  // A move inside the column (the file ids stay): 丙 and 丁 into 归档/ with a page open in each pane, neither asked, neither loaded again.
  await t.page.waitForSelector(row(folder, "归档"), { timeout: 15000 });
  t.check(await openToSide(t, f.entries["丁.md"]), "丁 to the side");
  const fourth = await paneFrame(t, waitFor, "b", f.ids["丁.md"]);
  if (!fourth) return void t.check(false, "丁 shown in the right pane", said(await splitState(t)));
  await t.sleep(700);
  const originB = await origin(fourth);
  const counts = { 丙: await asksOf(t, bing), 丁: await asksOf(t, f.ids["丁.md"]) };
  await h.pick(folder, ["丙.md", "丁.md"]);
  await h.menuOf(row(folder, "丙.md"));
  await h.choose("移动到…");
  t.check(await waitFor(t, async () => (await h.pickerRows()).some((each) => each.dir === "归档"), 5000), "移动到…: 归档 to choose");
  await t.page.evaluate(() => document.querySelector('.move-picker .menu-item[data-dir="归档"]').click());
  t.check(await waitFor(t, async () => (await exists(path.join(f.made.root, "归档", "丙.md"))) && (await exists(path.join(f.made.root, "归档", "丁.md"))), 15000), "both into 归档/");
  t.check(await waitFor(t, async () => (await h.toastNow())?.text === "已把 2 项移至 归档/", 8000), "the toast: 已把 2 项移至 归档/", said(await h.toastNow()));
  await t.sleep(1200);
  now = await splitState(t);
  t.check(now.current === f.entries["丁.md"] && now.other?.slug === f.entries["丙.md"] && now.tabs.includes(f.entries["丙.md"]) && now.tabs.includes(f.entries["丁.md"]), "both panes on the same entries (the file ids stayed): 丁 with the focus on the right, 丙 on the left", said(now));
  t.check((await askedOf(left)) === 0 && (await origin(left)) === leftOrigin && (await origin(fourth)) === originB && (await asksOf(t, bing)) === counts.丙 && (await asksOf(t, f.ids["丁.md"])) === counts.丁, "no page asked to leave, none loaded again", said([counts, await asksOf(t, bing), await asksOf(t, f.ids["丁.md"])]));
}
